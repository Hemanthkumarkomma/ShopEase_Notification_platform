using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using ShopEase.Api.Authentication;
using ShopEase.Api.Data;

namespace ShopEase.Api.Controllers;

[ApiController]
[Route("api/auth")]
[Produces("application/json")]
public sealed class AuthController(IAuthService auth, ShopEaseDbContext db) : ControllerBase
{
    [HttpPost("register")]
    [AllowAnonymous]
    [ProducesResponseType(typeof(UserResponse), StatusCodes.Status201Created)]
    [ProducesResponseType(typeof(ValidationProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status403Forbidden)]
    [ProducesResponseType(StatusCodes.Status409Conflict)]
    public async Task<ActionResult<UserResponse>> Register(RegisterRequest request, CancellationToken cancellationToken)
    {
        var user = await auth.RegisterAsync(request.FullName, request.Email, request.PhoneNumber, request.Password, request.Role, cancellationToken);
        return CreatedAtAction(nameof(Me), null, new UserResponse(user.Id, user.FullName, user.Email, user.PhoneNumber, user.Role));
    }

    [HttpPost("login")]
    [AllowAnonymous]
    [ProducesResponseType(typeof(TokenResponse), StatusCodes.Status200OK)]
    [ProducesResponseType(typeof(ValidationProblemDetails), StatusCodes.Status400BadRequest)]
    [ProducesResponseType(StatusCodes.Status401Unauthorized)]
    public async Task<ActionResult<TokenResponse>> Login(LoginRequest request, CancellationToken cancellationToken)
    {
        var response = await auth.LoginAsync(request.Email, request.Password, cancellationToken);
        if (response is null)
            return Unauthorized(new { message = "Invalid email or password." });
        return Ok(response);
    }

    [HttpPost("refresh-token")]
    [AllowAnonymous]
    public async Task<ActionResult<TokenResponse>> Refresh(RefreshTokenRequest request, CancellationToken cancellationToken)
    {
        var response = await auth.RefreshAsync(request.RefreshToken, cancellationToken);
        return response is null ? Unauthorized(new { message = "Refresh token is invalid or expired." }) : Ok(response);
    }

    [HttpPost("logout")]
    [Authorize]
    public async Task<IActionResult> Logout(LogoutRequest request, CancellationToken cancellationToken)
    {
        var userId = CurrentUserId();
        await auth.LogoutAsync(userId, request.RefreshToken, cancellationToken);
        return NoContent();
    }

    [HttpGet("me")]
    [Authorize]
    [ProducesResponseType(typeof(UserResponse), StatusCodes.Status200OK)]
    public async Task<ActionResult<UserResponse>> Me(CancellationToken cancellationToken)
    {
        var user = await db.Users.AsNoTracking().SingleOrDefaultAsync(x => x.Id == CurrentUserId(), cancellationToken);
        return user is null ? NotFound() : Ok(new UserResponse(user.Id, user.FullName, user.Email, user.PhoneNumber, user.Role));
    }

    [HttpPut("me")]
    [Authorize]
    public async Task<ActionResult<UserResponse>> UpdateMe(ProfileUpdateRequest request, CancellationToken cancellationToken)
    {
        var user = await db.Users.SingleOrDefaultAsync(x => x.Id == CurrentUserId(), cancellationToken);
        if (user is null) return NotFound();
        var email = request.Email.Trim().ToLowerInvariant();
        if (await db.Users.AnyAsync(x => x.Id != user.Id && x.Email == email, cancellationToken))
            return Conflict(new { message = "An account already exists for this email." });
        user.FullName = request.FullName.Trim();
        user.Email = email;
        user.PhoneNumber = request.PhoneNumber.Trim();
        user.UpdatedAt = DateTimeOffset.UtcNow;
        await db.SaveChangesAsync(cancellationToken);
        return Ok(new UserResponse(user.Id, user.FullName, user.Email, user.PhoneNumber, user.Role));
    }

    private Guid CurrentUserId() =>
        Guid.TryParse(User.FindFirstValue("userId") ?? User.FindFirstValue(ClaimTypes.NameIdentifier), out var id)
            ? id
            : throw new UnauthorizedAccessException("The access token does not contain a valid user ID.");
}

public sealed record RegisterRequest(
    [param: System.ComponentModel.DataAnnotations.Required, System.ComponentModel.DataAnnotations.StringLength(120, MinimumLength = 2)] string FullName,
    [param: System.ComponentModel.DataAnnotations.Required, System.ComponentModel.DataAnnotations.EmailAddress, System.ComponentModel.DataAnnotations.StringLength(320)] string Email,
    [param: System.ComponentModel.DataAnnotations.Required, System.ComponentModel.DataAnnotations.Phone, System.ComponentModel.DataAnnotations.StringLength(24)] string PhoneNumber,
    [param: System.ComponentModel.DataAnnotations.Required, System.ComponentModel.DataAnnotations.MinLength(8), System.ComponentModel.DataAnnotations.StringLength(128)] string Password,
    [param: System.ComponentModel.DataAnnotations.Required, System.ComponentModel.DataAnnotations.RegularExpression("^(Customer|Admin)$",
        ErrorMessage = "Select Customer or Admin.")] string Role = "Customer");
public sealed record LoginRequest(
    [param: System.ComponentModel.DataAnnotations.Required, System.ComponentModel.DataAnnotations.EmailAddress] string Email,
    [param: System.ComponentModel.DataAnnotations.Required] string Password);
public sealed record RefreshTokenRequest([param: System.ComponentModel.DataAnnotations.Required] string RefreshToken);
public sealed record LogoutRequest([param: System.ComponentModel.DataAnnotations.Required] string RefreshToken);
public sealed record UserResponse(Guid UserId, string FullName, string Email, string Phone, string Role);
public sealed record ProfileUpdateRequest(
    [param: System.ComponentModel.DataAnnotations.Required, System.ComponentModel.DataAnnotations.StringLength(120, MinimumLength = 2)] string FullName,
    [param: System.ComponentModel.DataAnnotations.Required, System.ComponentModel.DataAnnotations.EmailAddress] string Email,
    [param: System.ComponentModel.DataAnnotations.Required, System.ComponentModel.DataAnnotations.Phone] string PhoneNumber);
