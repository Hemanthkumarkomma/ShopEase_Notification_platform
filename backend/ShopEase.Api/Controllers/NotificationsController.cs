using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using ShopEase.Api.Data;

namespace ShopEase.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/notifications")]
public sealed class NotificationsController(ShopEaseDbContext db) : ControllerBase
{
    [HttpGet]
    public async Task<ActionResult<IReadOnlyList<NotificationResponse>>> Get(
        [FromQuery] int skip = 0, [FromQuery] int take = 50, CancellationToken cancellationToken = default)
    {
        var notifications = await db.Notifications.AsNoTracking().Where(x => x.UserId == CurrentUserId())
            .OrderByDescending(x => x.CreatedAt).Skip(Math.Max(skip, 0)).Take(Math.Clamp(take, 1, 100))
            .ToListAsync(cancellationToken);
        return Ok(notifications.Select(ToResponse).ToArray());
    }

    [HttpGet("unread")]
    public async Task<ActionResult<IReadOnlyList<NotificationResponse>>> Unread(CancellationToken cancellationToken)
    {
        var notifications = await db.Notifications.AsNoTracking()
            .Where(x => x.UserId == CurrentUserId() && !x.IsRead).OrderByDescending(x => x.CreatedAt)
            .Take(100).ToListAsync(cancellationToken);
        return Ok(notifications.Select(ToResponse).ToArray());
    }

    [HttpGet("unread-count")]
    public async Task<ActionResult<object>> UnreadCount(CancellationToken cancellationToken) =>
        Ok(new { count = await db.Notifications.CountAsync(x => x.UserId == CurrentUserId() && !x.IsRead, cancellationToken) });

    [HttpGet("since")]
    public async Task<ActionResult<IReadOnlyList<NotificationResponse>>> Since([FromQuery] DateTimeOffset timestamp, CancellationToken cancellationToken)
    {
        var notifications = await db.Notifications.AsNoTracking()
            .Where(x => x.UserId == CurrentUserId() && x.CreatedAt > timestamp)
            .OrderBy(x => x.CreatedAt).Take(200).ToListAsync(cancellationToken);
        return Ok(notifications.Select(ToResponse).ToArray());
    }

    [HttpPut("{id:guid}/read")]
    public async Task<IActionResult> MarkRead(Guid id, CancellationToken cancellationToken)
    {
        var affected = await db.Notifications.Where(x => x.Id == id && x.UserId == CurrentUserId())
            .ExecuteUpdateAsync(setters => setters.SetProperty(x => x.IsRead, true), cancellationToken);
        return affected == 0 ? NotFound() : NoContent();
    }

    [HttpPut("read-all")]
    public async Task<IActionResult> MarkAllRead(CancellationToken cancellationToken)
    {
        await db.Notifications.Where(x => x.UserId == CurrentUserId() && !x.IsRead)
            .ExecuteUpdateAsync(setters => setters.SetProperty(x => x.IsRead, true), cancellationToken);
        return NoContent();
    }

    [HttpGet("preferences")]
    public async Task<ActionResult<IReadOnlyList<PreferenceResponse>>> Preferences(CancellationToken cancellationToken)
    {
        var userId = CurrentUserId();
        var saved = await db.NotificationPreferences.AsNoTracking().Where(x => x.UserId == userId).ToDictionaryAsync(x => x.Category, x => x.Enabled, cancellationToken);
        return Ok(new[]
        {
            new PreferenceResponse("Payment", saved.GetValueOrDefault("Payment", true)),
            new PreferenceResponse("Orders", saved.GetValueOrDefault("Orders", true)),
            new PreferenceResponse("Promotional", saved.GetValueOrDefault("Promotional", false)),
            new PreferenceResponse("System", saved.GetValueOrDefault("System", true))
        });
    }

    [HttpPut("preferences")]
    public async Task<IActionResult> SavePreferences(PreferenceUpdateRequest request, CancellationToken cancellationToken)
    {
        var supported = new HashSet<string>(["Payment", "Orders", "Promotional", "System"], StringComparer.OrdinalIgnoreCase);
        if (request.Preferences.Any(x => !supported.Contains(x.Category)))
            return BadRequest(new { message = "One or more notification categories are not supported." });
        var userId = CurrentUserId();
        foreach (var preference in request.Preferences)
        {
            var category = preference.Category;
            var saved = await db.NotificationPreferences.SingleOrDefaultAsync(
                x => x.UserId == userId && x.Category == category, cancellationToken);
            if (saved is null)
                db.NotificationPreferences.Add(new NotificationPreference { UserId = userId, Category = category, Enabled = preference.Enabled });
            else
            {
                saved.Enabled = preference.Enabled;
                saved.UpdatedAt = DateTimeOffset.UtcNow;
            }
        }
        await db.SaveChangesAsync(cancellationToken);
        return NoContent();
    }

    private Guid CurrentUserId() =>
        Guid.TryParse(User.FindFirstValue("userId") ?? User.FindFirstValue(ClaimTypes.NameIdentifier), out var id)
            ? id
            : throw new UnauthorizedAccessException("The access token does not contain a valid user ID.");

    private static NotificationResponse ToResponse(Notification x) =>
        new(x.Id, x.EventId, x.Title, x.Message, x.CreatedAt, x.Type, x.IsRead, x.Status, x.RetryCount, x.FailureReason);
}

public sealed record NotificationResponse(Guid Id, Guid EventId, string Title, string Message, DateTimeOffset Timestamp,
    string Category, bool Read, string Status, int RetryCount, string? FailureReason);
public sealed record PreferenceResponse(string Category, bool Enabled);
public sealed record PreferenceUpdateRequest(IReadOnlyList<PreferenceResponse> Preferences);
