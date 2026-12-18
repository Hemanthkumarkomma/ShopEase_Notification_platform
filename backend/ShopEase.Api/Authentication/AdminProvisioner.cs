using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using ShopEase.Api.Data;

namespace ShopEase.Api.Authentication;

public sealed class AdminProvisioner(ShopEaseDbContext db, PasswordHasher<User> hasher, IHostEnvironment environment)
{
    public async Task<bool> PromoteAsync(string email, CancellationToken cancellationToken = default)
    {
        RequireDevelopment();
        var normalized = email.Trim().ToLowerInvariant();
        var user = await db.Users.SingleOrDefaultAsync(x => x.Email == normalized, cancellationToken)
            ?? throw new InvalidOperationException("Account not found. Register the account before promoting it.");
        if (user.Role == "Admin") return false;

        user.Role = "Admin";
        user.UpdatedAt = DateTimeOffset.UtcNow;
        await db.SaveChangesAsync(cancellationToken);
        return true;
    }

    public async Task ResetPasswordAsync(string email, string password, CancellationToken cancellationToken = default)
    {
        RequireDevelopment();
        if (string.IsNullOrWhiteSpace(password) || password.Length is < 8 or > 128)
            throw new ArgumentException("The new password must contain 8 to 128 characters.", nameof(password));
        var normalized = email.Trim().ToLowerInvariant();
        await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
        var user = await db.Users.SingleOrDefaultAsync(x => x.Email == normalized, cancellationToken)
            ?? throw new InvalidOperationException("Admin account not found.");
        if (user.Role != "Admin")
            throw new InvalidOperationException("The account is not an Admin. Promote it explicitly before resetting its Admin password.");
        user.PasswordHash = hasher.HashPassword(user, password);
        user.UpdatedAt = DateTimeOffset.UtcNow;
        await db.RefreshTokens.Where(x => x.UserId == user.Id && x.RevokedAt == null)
            .ExecuteUpdateAsync(setters => setters.SetProperty(x => x.RevokedAt, DateTimeOffset.UtcNow), cancellationToken);
        await db.SaveChangesAsync(cancellationToken);
        await transaction.CommitAsync(cancellationToken);
    }

    private void RequireDevelopment()
    {
        if (!environment.IsDevelopment())
            throw new InvalidOperationException("Admin maintenance commands are available only in the Development environment.");
    }
}
