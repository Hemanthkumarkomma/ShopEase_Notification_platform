using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using ShopEase.Api.Data;

namespace ShopEase.Api.Authentication;

public sealed record TokenResponse(string AccessToken, string RefreshToken, DateTimeOffset ExpiresAt, Guid UserId, string FullName, string Email, string Role);

public interface IAuthService
{
    Task<User> RegisterAsync(string fullName, string email, string phoneNumber, string password, string role, CancellationToken cancellationToken);
    Task<TokenResponse?> LoginAsync(string email, string password, CancellationToken cancellationToken);
    Task<TokenResponse?> RefreshAsync(string token, CancellationToken cancellationToken);
    Task LogoutAsync(Guid userId, string token, CancellationToken cancellationToken);
}

public interface IJwtService
{
    TokenResponse Issue(User user);
}

public sealed class JwtService(IConfiguration configuration, RefreshTokenService refreshTokens) : IJwtService
{
    public TokenResponse Issue(User user)
    {
        var jwt = configuration.GetSection("Jwt");
        var key = jwt["Key"] ?? throw new InvalidOperationException("Jwt:Key must be configured.");
        var expiresAt = DateTimeOffset.UtcNow.AddMinutes(jwt.GetValue("AccessTokenMinutes", 15));
        var claims = new[]
        {
            new Claim(JwtRegisteredClaimNames.Sub, user.Id.ToString()),
            new Claim(ClaimTypes.NameIdentifier, user.Id.ToString()),
            new Claim("userId", user.Id.ToString()),
            new Claim(JwtRegisteredClaimNames.Email, user.Email),
            new Claim(ClaimTypes.Role, user.Role),
            new Claim(JwtRegisteredClaimNames.Jti, Guid.NewGuid().ToString())
        };
        var jwtToken = new JwtSecurityToken(jwt["Issuer"], jwt["Audience"], claims,
            expires: expiresAt.UtcDateTime,
            signingCredentials: new SigningCredentials(new SymmetricSecurityKey(Encoding.UTF8.GetBytes(key)), SecurityAlgorithms.HmacSha256));
        var refresh = refreshTokens.Create(user);
        return new TokenResponse(new JwtSecurityTokenHandler().WriteToken(jwtToken), refresh, expiresAt,
            user.Id, user.FullName, user.Email, user.Role);
    }
}

public sealed class RefreshTokenService(ShopEaseDbContext db, IConfiguration configuration)
{
    public string Create(User user)
    {
        var token = Convert.ToBase64String(RandomNumberGenerator.GetBytes(64));
        db.RefreshTokens.Add(new RefreshToken
        {
            UserId = user.Id,
            TokenHash = Hash(token),
            ExpiresAt = DateTimeOffset.UtcNow.AddDays(configuration.GetSection("Jwt").GetValue("RefreshTokenDays", 7))
        });
        return token;
    }

    public Task RevokeAsync(Guid userId, string token, CancellationToken cancellationToken) =>
        db.RefreshTokens.Where(x => x.UserId == userId && x.TokenHash == Hash(token) && x.RevokedAt == null)
            .ExecuteUpdateAsync(setters => setters.SetProperty(x => x.RevokedAt, DateTimeOffset.UtcNow), cancellationToken);

    public static string Hash(string token) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(token)));
}

public sealed class AuthService(ShopEaseDbContext db, PasswordHasher<User> hasher, IJwtService jwtService,
    RefreshTokenService refreshTokens, IHostEnvironment environment, IConfiguration configuration) : IAuthService
{
    public async Task<User> RegisterAsync(string fullName, string email, string phoneNumber, string password, string role, CancellationToken ct)
    {
        if (role is not ("Customer" or "Admin"))
            throw new ArgumentException("Select Customer or Admin.", nameof(role));
        if (role == "Admin" && (!environment.IsDevelopment() || !configuration.GetValue<bool>("Registration:AllowAdminRegistration")))
            throw new ForbiddenException("Admin registration is not available in this environment.");
        var normalized = email.Trim().ToLowerInvariant();
        if (await db.Users.AnyAsync(x => x.Email == normalized, ct))
            throw DuplicateEmail();
        var user = new User { FullName = fullName.Trim(), Email = normalized, PhoneNumber = phoneNumber.Trim(), PasswordHash = "", Role = role };
        user.PasswordHash = hasher.HashPassword(user, password);
        db.Users.Add(user);
        db.Events.Add(new EventRecord { EventType = "UserRegistered", UserId = user.Id, CorrelationId = Guid.NewGuid().ToString(), Payload = "{}" });
        try { await db.SaveChangesAsync(ct); }
        catch (DbUpdateException ex)
        {
            if (await db.Users.AsNoTracking().AnyAsync(x => x.Email == normalized, ct))
                throw DuplicateEmail();
            throw new InvalidOperationException("The account could not be created.", ex);
        }
        return user;
    }

    private static ConflictException DuplicateEmail() =>
        new("An account already exists for this email. Sign in with its existing password or use a different email.");

    public async Task<TokenResponse?> LoginAsync(string email, string password, CancellationToken ct)
    {
        var user = await db.Users.SingleOrDefaultAsync(x => x.Email == email.Trim().ToLowerInvariant(), ct);
        if (user is null || hasher.VerifyHashedPassword(user, user.PasswordHash, password) == PasswordVerificationResult.Failed)
            return null;
        var response = jwtService.Issue(user);
        await db.SaveChangesAsync(ct);
        return response;
    }

    public async Task<TokenResponse?> RefreshAsync(string token, CancellationToken ct)
    {
        var hash = RefreshTokenService.Hash(token);
        var now = DateTimeOffset.UtcNow;
        await using var tx = await db.Database.BeginTransactionAsync(ct);
        var affected = await db.RefreshTokens.Where(x => x.TokenHash == hash && x.RevokedAt == null && x.ExpiresAt > now)
            .ExecuteUpdateAsync(setters => setters.SetProperty(x => x.RevokedAt, now), ct);
        if (affected != 1) return null;
        var record = await db.RefreshTokens.Include(x => x.User).SingleAsync(x => x.TokenHash == hash, ct);
        var response = jwtService.Issue(record.User);
        await db.SaveChangesAsync(ct);
        await tx.CommitAsync(ct);
        return response;
    }

    public async Task LogoutAsync(Guid userId, string token, CancellationToken ct)
    {
        await refreshTokens.RevokeAsync(userId, token, ct);
    }
}

public sealed class ConflictException(string message) : Exception(message);
public sealed class ForbiddenException(string message) : Exception(message);
