using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using ShopEase.Api.Data;
using ShopEase.Api.Hubs;
using ShopEase.Api.Messaging;

namespace ShopEase.Api.Controllers;

[ApiController]
[Authorize(Roles = "Admin")]
[Route("api/admin")]
public sealed class AdminController(
    ShopEaseDbContext db,
    EventQueueService eventQueue,
    IEventPublisher publisher,
    ResilienceSimulationService simulation,
    ConnectionTracker connections,
    IConfiguration configuration) : ControllerBase
{
    [HttpGet("events")]
    public async Task<ActionResult<IReadOnlyList<AdminEventResponse>>> Events(
        [FromQuery] string? search, [FromQuery] string? status, [FromQuery] string? type,
        [FromQuery] int skip = 0, [FromQuery] int take = 100, CancellationToken cancellationToken = default)
    {
        var query = db.Events.AsNoTracking().Include(x => x.Attempts).AsQueryable();
        if (!string.IsNullOrWhiteSpace(search)) query = query.Where(x => x.EventId.ToString().Contains(search) || x.EventType.Contains(search));
        if (!string.IsNullOrWhiteSpace(status)) query = query.Where(x => x.Status == status);
        if (!string.IsNullOrWhiteSpace(type)) query = query.Where(x => x.EventType == type);
        var events = await query.OrderByDescending(x => x.CreatedAt).Skip(Math.Max(skip, 0))
            .Take(Math.Clamp(take, 1, 500)).ToListAsync(cancellationToken);
        return Ok(events.Select(ToAdminResponse).ToArray());
    }

    [HttpGet("events/{eventId:guid}")]
    public async Task<ActionResult<AdminEventResponse>> Event(Guid eventId, CancellationToken cancellationToken)
    {
        var item = await db.Events.AsNoTracking().Include(x => x.Attempts)
            .SingleOrDefaultAsync(x => x.EventId == eventId, cancellationToken);
        return item is null ? NotFound() : Ok(ToAdminResponse(item));
    }

    [HttpGet("events/dlq")]
    public async Task<ActionResult<IReadOnlyList<AdminEventResponse>>> Dlq(CancellationToken cancellationToken) =>
        Ok((await db.Events.AsNoTracking().Include(x => x.Attempts).Where(x => x.Status == "DLQ")
            .OrderByDescending(x => x.CreatedAt).ToListAsync(cancellationToken)).Select(ToAdminResponse).ToArray());

    [HttpPost("events/{eventId:guid}/retry")]
    public async Task<IActionResult> Retry(Guid eventId, CancellationToken cancellationToken)
    {
        var item = await db.Events.SingleOrDefaultAsync(x => x.EventId == eventId, cancellationToken);
        if (item is null) return NotFound();
        item.Status = "Pending";
        item.RetryCount = 0;
        item.ErrorMessage = null;
        item.NextAttemptAt = null;
        item.ProcessedAt = null;
        await db.SaveChangesAsync(cancellationToken);
        await eventQueue.TryPublishAsync(item, cancellationToken);
        return Accepted();
    }

    [HttpPost("events/{eventId:guid}/dlq")]
    public async Task<IActionResult> MoveToDlq(Guid eventId, CancellationToken cancellationToken)
    {
        var item = await db.Events.SingleOrDefaultAsync(x => x.EventId == eventId, cancellationToken);
        if (item is null) return NotFound();
        item.Status = "DLQ";
        item.NextAttemptAt = null;
        item.ErrorMessage ??= "Moved to dead-letter queue by an administrator.";
        await db.SaveChangesAsync(cancellationToken);
        return NoContent();
    }

    [HttpPost("events/{eventId:guid}/resolve")]
    public async Task<IActionResult> ResolveDlq(Guid eventId, CancellationToken cancellationToken)
    {
        var item = await db.Events.SingleOrDefaultAsync(x => x.EventId == eventId && x.Status == "DLQ", cancellationToken);
        if (item is null) return NotFound();
        item.Status = "Resolved";
        item.ProcessedAt = DateTimeOffset.UtcNow;
        item.NextAttemptAt = null;
        await db.SaveChangesAsync(cancellationToken);
        return NoContent();
    }

    [HttpGet("monitoring/health")]
    public async Task<IActionResult> Health(CancellationToken cancellationToken)
    {
        var database = await db.Database.CanConnectAsync(cancellationToken);
        var busConfigured = !string.IsNullOrWhiteSpace(configuration["AzureServiceBus:ConnectionString"]);
        var checkedAt = DateTimeOffset.UtcNow;
        if (database)
        {
            db.SystemHealthLogs.AddRange(
                HealthLog("API", "Healthy", checkedAt),
                HealthLog("SQL Server", "Healthy", checkedAt),
                HealthLog("Service Bus", simulation.ServiceBusFailure || !busConfigured ? "Unavailable" : "Configured", checkedAt),
                HealthLog("Azure Function", simulation.FunctionFailure ? "Degraded" : "Healthy", checkedAt),
                HealthLog("SignalR", connections.Count > 0 ? "Connected" : "Healthy", checkedAt));
            await db.SaveChangesAsync(cancellationToken);
        }
        return Ok(new
        {
            api = "Healthy",
            database = database ? "Healthy" : "Unavailable",
            serviceBus = simulation.ServiceBusFailure || !busConfigured ? "Unavailable" : "Configured",
            function = simulation.FunctionFailure ? "Degraded" : "Healthy",
            circuitBreaker = simulation.CircuitStatus,
            signalR = connections.Count > 0 ? "Connected" : "Healthy",
            signalRConnections = connections.Count,
            checkedAt
        });
    }

    [HttpGet("monitoring/statistics")]
    public async Task<IActionResult> Statistics(CancellationToken cancellationToken)
    {
        var query = db.Events.AsNoTracking();
        var total = await query.CountAsync(cancellationToken);
        var statusCounts = await query.GroupBy(x => x.Status).Select(x => new { Status = x.Key, Count = x.Count() }).ToListAsync(cancellationToken);
        var average = await query.Where(x => x.ProcessingTimeMs != null).Select(x => (double?)x.ProcessingTimeMs).AverageAsync(cancellationToken);
        return Ok(new
        {
            totalEvents = total,
            pending = statusCounts.FirstOrDefault(x => x.Status == "Pending")?.Count ?? 0,
            processing = statusCounts.FirstOrDefault(x => x.Status == "Processing")?.Count ?? 0,
            sent = statusCounts.FirstOrDefault(x => x.Status == "Sent")?.Count ?? 0,
            failed = statusCounts.FirstOrDefault(x => x.Status == "Failed")?.Count ?? 0,
            dlq = statusCounts.FirstOrDefault(x => x.Status == "DLQ")?.Count ?? 0,
            retryCount = await db.RetryAttempts.CountAsync(cancellationToken),
            averageProcessingTimeMs = average ?? 0
        });
    }

    [HttpGet("monitoring/recent-events")]
    public async Task<ActionResult<IReadOnlyList<AdminEventResponse>>> RecentEvents(CancellationToken cancellationToken) =>
        Ok((await db.Events.AsNoTracking().Include(x => x.Attempts).OrderByDescending(x => x.CreatedAt).Take(10).ToListAsync(cancellationToken))
            .Select(ToAdminResponse).ToArray());

    [HttpPost("events/generate-test-events")]
    public async Task<IActionResult> Generate([FromBody] GenerateEventsRequest? request, CancellationToken cancellationToken)
    {
        var count = Math.Clamp(request?.Count ?? 100, 1, 500);
        var userId = CurrentUserId();
        var now = DateTimeOffset.UtcNow;
        var records = Enumerable.Range(1, count).Select(i => new EventRecord
        {
            UserId = userId,
            EventType = i % 2 == 0 ? "OrderUpdate" : "PaymentSuccess",
            CorrelationId = HttpContext.TraceIdentifier,
            Payload = JsonSerializer.Serialize(new { message = $"Generated demo event {i} of {count}." }),
            CreatedAt = now.AddTicks(i)
        }).ToArray();
        db.Events.AddRange(records);
        await db.SaveChangesAsync(cancellationToken);
        return Accepted(new { count, eventIds = records.Select(x => x.EventId) });
    }

    [HttpPost("monitoring/simulate/service-bus-failure")]
    public async Task<IActionResult> SimulateServiceBusFailure([FromQuery] bool enabled = true, CancellationToken cancellationToken = default)
    {
        simulation.ServiceBusFailure = enabled;
        if (enabled)
        {
            _ = Task.Run(async () =>
            {
                await Task.Delay(TimeSpan.FromSeconds(15), CancellationToken.None);
                simulation.ServiceBusFailure = false;
            }, CancellationToken.None);
            await eventQueue.CreateAsync(CurrentUserId(), "ServiceBusFailure",
                new { message = "Service Bus is temporarily unavailable; the event remains persisted for recovery." },
                HttpContext.TraceIdentifier, cancellationToken);
        }
        return Ok(new { enabled, service = "Service Bus" });
    }

    [HttpPost("monitoring/simulate/function-failure")]
    public async Task<IActionResult> SimulateFunctionFailure([FromQuery] bool enabled = true, CancellationToken cancellationToken = default)
    {
        simulation.FunctionFailure = enabled;
        if (enabled)
        {
            _ = Task.Run(async () =>
            {
                await Task.Delay(TimeSpan.FromSeconds(15), CancellationToken.None);
                simulation.FunctionFailure = false;
            }, CancellationToken.None);
            await eventQueue.CreateAsync(CurrentUserId(), "FunctionFailure",
                new { message = "Notification processor failure was simulated." },
                HttpContext.TraceIdentifier, cancellationToken);
        }
        return Ok(new { enabled, service = "Azure Function" });
    }

    [HttpPost("monitoring/simulate/signalr-disconnect")]
    public IActionResult SimulateSignalRDisconnect() =>
        Ok(new { message = "SignalR disconnect simulation is client-driven; persistent events remain available through the notifications API." });

    [HttpPost("monitoring/duplicate-event")]
    public async Task<IActionResult> Duplicate(CancellationToken cancellationToken)
    {
        var item = await db.Events.OrderByDescending(x => x.CreatedAt).FirstOrDefaultAsync(cancellationToken);
        if (item is null) return NotFound(new { message = "Create an event before duplicating one." });
        await publisher.PublishAsync(item, cancellationToken);
        return Ok(new { eventId = item.EventId, message = "Duplicate delivery requested; event identity remains unchanged." });
    }

    [HttpPost("monitoring/send-to-dlq")]
    public async Task<IActionResult> SendToDlq(CancellationToken cancellationToken)
    {
        var userId = CurrentUserId();
        var item = new EventRecord
        {
            UserId = userId,
            EventType = "DemoDlqEvent",
            CorrelationId = HttpContext.TraceIdentifier,
            Payload = "{}",
            Status = "DLQ",
            RetryCount = configuration.GetValue("Resilience:MaxRetryAttempts", 3),
            ErrorMessage = "Sent to DLQ by the resilience demo."
        };
        db.Events.Add(item);
        await db.SaveChangesAsync(cancellationToken);
        return Accepted(new { eventId = item.EventId });
    }

    [HttpGet("settings")]
    public async Task<ActionResult<AdminSettings>> GetSettings(CancellationToken cancellationToken)
    {
        var setting = await db.SystemSettings.AsNoTracking().SingleOrDefaultAsync(x => x.Name == "resilience", cancellationToken);
        return Ok(setting is null ? DefaultSettings() : JsonSerializer.Deserialize<AdminSettings>(setting.Value) ?? DefaultSettings());
    }

    [HttpPut("settings")]
    public async Task<IActionResult> SaveSettings(AdminSettings settings, CancellationToken cancellationToken)
    {
        if (settings.MaxAttempts is < 1 or > 10 || settings.RetryDelay < 0 || settings.Timeout < 1 ||
            settings.CircuitThreshold < 1 || settings.CircuitDuration < 1 || settings.Retention < 1)
            return BadRequest(new { message = "One or more resilience settings are outside the allowed range." });
        var item = await db.SystemSettings.SingleOrDefaultAsync(x => x.Name == "resilience", cancellationToken);
        if (item is null)
            db.SystemSettings.Add(new SystemSetting { Name = "resilience", Value = JsonSerializer.Serialize(settings) });
        else
        {
            item.Value = JsonSerializer.Serialize(settings);
            item.UpdatedAt = DateTimeOffset.UtcNow;
        }
        simulation.Configure(settings.MaxAttempts, settings.RetryDelay, settings.CircuitThreshold, settings.CircuitDuration, settings.DlqEnabled);
        await db.SaveChangesAsync(cancellationToken);
        return NoContent();
    }

    private Guid CurrentUserId() =>
        Guid.TryParse(User.FindFirstValue("userId") ?? User.FindFirstValue(ClaimTypes.NameIdentifier), out var id)
            ? id
            : throw new UnauthorizedAccessException("The access token does not contain a valid user ID.");

    private static AdminSettings DefaultSettings() => new(3, 1000, 10000, 3, 30, true, true, 30);
    private static SystemHealthLog HealthLog(string component, string status, DateTimeOffset checkedAt) =>
        new() { Component = component, Status = status, CheckedAt = checkedAt };
    private static AdminEventResponse ToAdminResponse(EventRecord item) => new(item.EventId, item.EventType, item.UserId,
        item.CreatedAt, item.Status, item.RetryCount, item.ProcessingTimeMs, item.ErrorMessage, item.CorrelationId,
        item.Attempts.OrderBy(x => x.AttemptNumber).Select(x => new RetryAttemptResponse(x.AttemptNumber, x.StartedAt,
            x.Status, x.Error, x.DurationMs)).ToArray());
}

public sealed record GenerateEventsRequest(int Count = 100);
public sealed record RetryAttemptResponse(int Attempt, DateTimeOffset StartedAt, string Status, string? Error, long DurationMs);
public sealed record AdminEventResponse(Guid EventId, string EventType, Guid UserId, DateTimeOffset CreatedAt, string Status,
    int RetryCount, long? ProcessingTimeMs, string? ErrorMessage, string CorrelationId, IReadOnlyList<RetryAttemptResponse> Attempts);
public sealed record AdminSettings(int MaxAttempts, int RetryDelay, int Timeout, int CircuitThreshold,
    int CircuitDuration, bool DlqEnabled, bool AutoReconnect, int Retention);
