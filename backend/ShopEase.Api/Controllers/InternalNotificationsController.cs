using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using ShopEase.Api.Data;
using ShopEase.Api.Hubs;

namespace ShopEase.Api.Controllers;

[ApiController]
[AllowAnonymous]
[Route("api/internal/notifications")]
public sealed class InternalNotificationsController(
    ShopEaseDbContext db,
    IHubContext<NotificationHub> hub,
    IConfiguration configuration) : ControllerBase
{
    [HttpPost("{id:guid}/broadcast")]
    public async Task<IActionResult> Broadcast(Guid id, CancellationToken cancellationToken)
    {
        var expected = configuration["Function:SharedKey"];
        var provided = Request.Headers["X-Function-Key"].FirstOrDefault();
        if (string.IsNullOrWhiteSpace(expected))
            return StatusCode(StatusCodes.Status503ServiceUnavailable, new { message = "Function broadcast is not configured." });
        if (string.IsNullOrEmpty(provided) ||
            !CryptographicOperations.FixedTimeEquals(Encoding.UTF8.GetBytes(expected), Encoding.UTF8.GetBytes(provided)))
            return Unauthorized();

        var notification = await db.Notifications.AsNoTracking().SingleOrDefaultAsync(x => x.Id == id, cancellationToken);
        if (notification is null) return NotFound();
        await hub.Clients.Group($"user:{notification.UserId}").SendAsync("Notification", new
        {
            id = notification.Id,
            eventId = notification.EventId,
            title = notification.Title,
            message = notification.Message,
            timestamp = notification.CreatedAt,
            category = notification.Type,
            read = notification.IsRead,
            status = notification.Status
        }, cancellationToken);
        return NoContent();
    }
}
