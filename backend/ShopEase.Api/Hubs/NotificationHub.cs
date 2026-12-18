using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.SignalR;

namespace ShopEase.Api.Hubs;

[Authorize]
public sealed class NotificationHub(ILogger<NotificationHub> logger, ConnectionTracker tracker) : Hub
{
    public override async Task OnConnectedAsync()
    {
        var userId = Context.User?.FindFirstValue("userId") ?? Context.User?.FindFirstValue(ClaimTypes.NameIdentifier);
        if (!Guid.TryParse(userId, out var id))
        {
            Context.Abort();
            return;
        }

        await Groups.AddToGroupAsync(Context.ConnectionId, $"user:{id}");
        tracker.Connected();
        logger.LogInformation("SignalR connected for UserId={UserId}", id);
        await base.OnConnectedAsync();
    }

    public override async Task OnDisconnectedAsync(Exception? exception)
    {
        tracker.Disconnected();
        await base.OnDisconnectedAsync(exception);
    }
}

public sealed class ConnectionTracker
{
    private int _connections;
    public int Count => Math.Max(0, Volatile.Read(ref _connections));
    public void Connected() => Interlocked.Increment(ref _connections);
    public void Disconnected() => Interlocked.Decrement(ref _connections);
}
