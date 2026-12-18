using System.Collections.Concurrent;
using System.Text.Json;
using Azure.Messaging.ServiceBus;
using Microsoft.AspNetCore.SignalR;
using Microsoft.EntityFrameworkCore;
using ShopEase.Api.Data;
using ShopEase.Api.Hubs;

namespace ShopEase.Api.Messaging;

public interface IEventPublisher
{
    // False when no transport is configured; callers must leave events persisted as Pending.
    bool IsEnabled => true;

    Task PublishAsync(EventRecord message, CancellationToken cancellationToken);
}

public sealed class DisabledEventPublisher : IEventPublisher
{
    public bool IsEnabled => false;

    public Task PublishAsync(EventRecord message, CancellationToken cancellationToken) => Task.CompletedTask;
}

public interface IEventProcessor
{
    Task ProcessAsync(Guid eventId, CancellationToken cancellationToken);
}

public sealed class ResilienceSimulationService(IConfiguration configuration)
{
    private int _serviceBusFailure;
    private int _functionFailure;
    private int _gatewayFailure;
    private int _maxAttempts = configuration.GetValue("Resilience:MaxRetryAttempts", 3);
    private int _retryDelayMilliseconds = configuration.GetValue("Resilience:RetryDelaySeconds", 2) * 1000;
    private int _circuitThreshold = configuration.GetValue("Resilience:CircuitBreakerThreshold", 3);
    private int _circuitDurationSeconds = configuration.GetValue("Resilience:CircuitBreakerDurationSeconds", 30);
    private int _dlqEnabled = 1;
    private readonly ConcurrentDictionary<string, CircuitState> _circuits = new();
    public bool ServiceBusFailure { get => Volatile.Read(ref _serviceBusFailure) == 1; set => Volatile.Write(ref _serviceBusFailure, value ? 1 : 0); }
    public bool FunctionFailure { get => Volatile.Read(ref _functionFailure) == 1; set => Volatile.Write(ref _functionFailure, value ? 1 : 0); }
    public bool GatewayFailure { get => Volatile.Read(ref _gatewayFailure) == 1; set => Volatile.Write(ref _gatewayFailure, value ? 1 : 0); }
    public int MaxAttempts => Volatile.Read(ref _maxAttempts);
    public int RetryDelayMilliseconds => Volatile.Read(ref _retryDelayMilliseconds);
    public bool DlqEnabled => Volatile.Read(ref _dlqEnabled) == 1;
    public string CircuitStatus => _circuits.Values.Any(x => x.Status == "Open") ? "Open" :
        _circuits.Values.Any(x => x.Status == "Half Open") ? "Half Open" : "Closed";

    public void Configure(int maxAttempts, int retryDelayMilliseconds, int circuitThreshold, int circuitDurationSeconds, bool dlqEnabled)
    {
        Volatile.Write(ref _maxAttempts, Math.Clamp(maxAttempts, 1, 10));
        Volatile.Write(ref _retryDelayMilliseconds, Math.Clamp(retryDelayMilliseconds, 0, 300000));
        Volatile.Write(ref _circuitThreshold, Math.Clamp(circuitThreshold, 1, 100));
        Volatile.Write(ref _circuitDurationSeconds, Math.Clamp(circuitDurationSeconds, 1, 3600));
        Volatile.Write(ref _dlqEnabled, dlqEnabled ? 1 : 0);
    }

    public bool TryEnter(string category)
    {
        var state = _circuits.GetOrAdd(category, _ => new CircuitState());
        lock (state)
        {
            if (state.Status == "Open")
            {
                if (DateTimeOffset.UtcNow - state.OpenedAt < TimeSpan.FromSeconds(Volatile.Read(ref _circuitDurationSeconds)))
                    return false;
                state.Status = "Half Open";
            }
            if (state.Status == "Half Open")
            {
                if (state.ProbeInProgress) return false;
                state.ProbeInProgress = true;
            }
            return true;
        }
    }

    public void RecordSuccess(string category)
    {
        if (!_circuits.TryGetValue(category, out var state)) return;
        lock (state)
        {
            state.Failures = 0;
            state.Status = "Closed";
            state.ProbeInProgress = false;
        }
    }

    public void RecordFailure(string category)
    {
        var state = _circuits.GetOrAdd(category, _ => new CircuitState());
        lock (state)
        {
            state.Failures++;
            state.ProbeInProgress = false;
            if (state.Failures >= Volatile.Read(ref _circuitThreshold))
            {
                state.Status = "Open";
                state.OpenedAt = DateTimeOffset.UtcNow;
            }
        }
    }

    private sealed class CircuitState
    {
        public int Failures { get; set; }
        public string Status { get; set; } = "Closed";
        public DateTimeOffset OpenedAt { get; set; }
        public bool ProbeInProgress { get; set; }
    }
}

public sealed class DevelopmentEventPublisher(ResilienceSimulationService simulation) : IEventPublisher
{
    public Task PublishAsync(EventRecord message, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        if (simulation.ServiceBusFailure)
            throw new IOException("The simulated Service Bus is unavailable.");
        return Task.CompletedTask;
    }
}

public sealed class EventPublisher : IEventPublisher, IAsyncDisposable
{
    private readonly ServiceBusClient _client;
    private readonly ServiceBusSender _sender;

    public EventPublisher(IConfiguration configuration)
    {
        var connection = configuration["AzureServiceBus:ConnectionString"]
            ?? throw new InvalidOperationException("AzureServiceBus:ConnectionString must be configured.");
        var topic = configuration["AzureServiceBus:TopicName"] ?? "shopease-events";
        var timeoutSeconds = Math.Clamp(configuration.GetValue("Resilience:TimeoutSeconds", 10), 1, 120);
        _client = new ServiceBusClient(connection, new ServiceBusClientOptions
        {
            RetryOptions = new ServiceBusRetryOptions
            {
                MaxRetries = 3,
                Delay = TimeSpan.FromSeconds(1),
                MaxDelay = TimeSpan.FromSeconds(10),
                Mode = ServiceBusRetryMode.Exponential,
                TryTimeout = TimeSpan.FromSeconds(timeoutSeconds)
            }
        });
        _sender = _client.CreateSender(topic);
    }

    public Task PublishAsync(EventRecord message, CancellationToken cancellationToken)
    {
        var serviceBusMessage = new ServiceBusMessage(JsonSerializer.Serialize(message))
        {
            MessageId = message.EventId.ToString(),
            CorrelationId = message.CorrelationId,
            Subject = message.EventType,
            ContentType = "application/json"
        };
        serviceBusMessage.ApplicationProperties["eventId"] = message.EventId.ToString();
        return _sender.SendMessageAsync(serviceBusMessage, cancellationToken);
    }

    public async ValueTask DisposeAsync()
    {
        await _sender.DisposeAsync();
        await _client.DisposeAsync();
    }
}

public sealed class EventProcessor(
    ShopEaseDbContext db,
    IHubContext<NotificationHub> hub,
    ResilienceSimulationService simulation,
    ILogger<EventProcessor> logger) : IEventProcessor
{
    public async Task ProcessAsync(Guid eventId, CancellationToken cancellationToken)
    {
        var record = await db.Events.Include(x => x.Attempts).SingleOrDefaultAsync(x => x.EventId == eventId, cancellationToken);
        if (record is null || record.Status is "Sent" or "DLQ" or "Processing" || record.NextAttemptAt > DateTimeOffset.UtcNow) return;
        var category = Category(record.EventType);
        if (!simulation.TryEnter(category)) return;

        var started = DateTimeOffset.UtcNow;
        var attempt = new RetryAttempt
        {
            EventRecordId = record.Id,
            AttemptNumber = record.RetryCount + 1,
            StartedAt = started,
            CompletedAt = started,
            Status = "Processing"
        };
        record.Status = "Processing";
        db.RetryAttempts.Add(attempt);
        await db.SaveChangesAsync(cancellationToken);

        try
        {
            if (simulation.FunctionFailure)
                throw new IOException("The simulated notification function is unavailable.");

            var existing = await db.Notifications.AnyAsync(x => x.EventId == record.EventId && x.UserId == record.UserId, cancellationToken);
            var preference = await db.NotificationPreferences.AsNoTracking().SingleOrDefaultAsync(
                x => x.UserId == record.UserId && x.Category == category, cancellationToken);
            if (!existing && preference?.Enabled != false)
            {
                var payload = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(record.Payload) ?? [];
                var message = payload.TryGetValue("message", out var messageValue) && messageValue.ValueKind == JsonValueKind.String
                    ? messageValue.GetString()!
                    : $"{record.EventType} has been processed.";
                var amount = payload.TryGetValue("amount", out var amountValue) && amountValue.TryGetDecimal(out var decimalAmount)
                    ? $" Your payment of ₹{decimalAmount:N0} was successful."
                    : string.Empty;
                db.Notifications.Add(new Notification
                {
                    EventId = record.EventId,
                    UserId = record.UserId,
                    Type = category,
                    Title = record.EventType,
                    Message = string.IsNullOrWhiteSpace(message) ? $"{record.EventType} has been processed.{amount}" : message,
                    Status = "Sent",
                    SentAt = DateTimeOffset.UtcNow,
                    CorrelationId = record.CorrelationId
                });
            }

            record.Status = "Sent";
            record.ErrorMessage = null;
            record.ProcessedAt = DateTimeOffset.UtcNow;
            record.NextAttemptAt = null;
            record.ProcessingTimeMs = (long)(DateTimeOffset.UtcNow - started).TotalMilliseconds;
            attempt.Status = "Succeeded";
            await db.SaveChangesAsync(cancellationToken);
            simulation.RecordSuccess(category);
            try
            {
                var notification = await db.Notifications.AsNoTracking()
                    .SingleOrDefaultAsync(x => x.EventId == record.EventId && x.UserId == record.UserId, cancellationToken);
                if (notification is not null)
                    await hub.Clients.Group($"user:{record.UserId}").SendAsync("Notification", new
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
            }
            catch (Exception exception)
            {
                logger.LogWarning(exception, "SignalR delivery failed for EventId={EventId}; notification remains persisted", eventId);
            }
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            var completed = DateTimeOffset.UtcNow;
            record.RetryCount++;
            record.ErrorMessage = exception.Message;
            record.ProcessingTimeMs = (long)(completed - started).TotalMilliseconds;
            simulation.RecordFailure(category);
            var maximumAttempts = simulation.MaxAttempts;
            var jitter = 0.8 + Random.Shared.NextDouble() * 0.4;
            var delaySeconds = Math.Max(0, simulation.RetryDelayMilliseconds) / 1000d *
                Math.Pow(2, Math.Max(0, record.RetryCount - 1)) * jitter;
            record.Status = record.RetryCount >= maximumAttempts && simulation.DlqEnabled ? "DLQ" : "Failed";
            record.NextAttemptAt = record.Status == "DLQ" ? null : completed.AddSeconds(Math.Min(delaySeconds, 600));
            attempt.CompletedAt = completed;
            attempt.Status = record.Status;
            attempt.Error = exception.Message;
            attempt.DurationMs = record.ProcessingTimeMs.Value;
            logger.LogError(exception, "Event processing failed. EventId={EventId} CorrelationId={CorrelationId} RetryCount={RetryCount} Status={Status}",
                eventId, record.CorrelationId, record.RetryCount, record.Status);
            await db.SaveChangesAsync(cancellationToken);
        }
    }

    private static string Category(string eventType) =>
        eventType.Contains("Payment", StringComparison.OrdinalIgnoreCase) ? "Payment" :
        eventType.Contains("Order", StringComparison.OrdinalIgnoreCase) ? "Orders" : "System";
}

public sealed class LocalEventWorker(
    IServiceScopeFactory scopeFactory,
    ILogger<LocalEventWorker> logger) : BackgroundService
{
    private static readonly ConcurrentDictionary<string, SemaphoreSlim> CategoryLimits = new();
    private readonly SemaphoreSlim _totalLimit = new(4, 4);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(1));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                List<(Guid Id, string Category)> pending;
                await using (var scope = scopeFactory.CreateAsyncScope())
                {
                    var db = scope.ServiceProvider.GetRequiredService<ShopEaseDbContext>();
                    var rows = await db.Events.AsNoTracking()
                        .Where(x => (x.Status == "Pending" || x.Status == "Failed") &&
                            (x.NextAttemptAt == null || x.NextAttemptAt <= DateTimeOffset.UtcNow))
                        .OrderBy(x => x.CreatedAt)
                        .Select(x => new { x.EventId, x.EventType })
                        .Take(20).ToListAsync(stoppingToken);
                    pending = rows.Select(x => (x.EventId, CategoryFor(x.EventType))).ToList();
                }

                await Task.WhenAll(pending.Select(item => ProcessBoundedAsync(item.Id, item.Category, stoppingToken)));
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception exception)
            {
                logger.LogError(exception, "Local event worker poll failed.");
            }
        }
    }

    private async Task ProcessBoundedAsync(Guid eventId, string category, CancellationToken cancellationToken)
    {
        var categoryLimit = CategoryLimits.GetOrAdd(category, _ => new SemaphoreSlim(2, 2));
        try
        {
            await _totalLimit.WaitAsync(cancellationToken);
            try
            {
                await categoryLimit.WaitAsync(cancellationToken);
                try
                {
                    await using var scope = scopeFactory.CreateAsyncScope();
                    await scope.ServiceProvider.GetRequiredService<IEventProcessor>().ProcessAsync(eventId, cancellationToken);
                }
                finally { categoryLimit.Release(); }
            }
            finally { _totalLimit.Release(); }
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
        }
        catch (Exception exception)
        {
            logger.LogError(exception, "Local event processing failed for EventId={EventId}.", eventId);
        }
    }

    private static string CategoryFor(string eventType) =>
        eventType.Contains("Payment", StringComparison.OrdinalIgnoreCase) ? "Payment" :
        eventType.Contains("Order", StringComparison.OrdinalIgnoreCase) ? "Orders" : "Other";
}

public sealed class EventOutboxPublisher(
    IServiceScopeFactory scopeFactory,
    IEventPublisher publisher,
    IConfiguration configuration,
    ILogger<EventOutboxPublisher> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(2));
        while (await timer.WaitForNextTickAsync(stoppingToken))
        {
            try
            {
                await using var scope = scopeFactory.CreateAsyncScope();
                var db = scope.ServiceProvider.GetRequiredService<ShopEaseDbContext>();
                var items = await db.Events.Where(x => x.Status == "Pending" &&
                        (x.NextAttemptAt == null || x.NextAttemptAt <= DateTimeOffset.UtcNow))
                    .OrderBy(x => x.CreatedAt).Take(20).ToListAsync(stoppingToken);
                foreach (var item in items)
                {
                    try
                    {
                        item.Status = "Processing";
                        await db.SaveChangesAsync(stoppingToken);
                        await publisher.PublishAsync(item, stoppingToken);
                    }
                    catch (Exception exception) when (exception is not OperationCanceledException)
                    {
                        item.RetryCount++;
                        item.ErrorMessage = exception.Message;
                        var max = Math.Clamp(configuration.GetValue("Resilience:MaxRetryAttempts", 3), 1, 10);
                        item.Status = item.RetryCount >= max ? "DLQ" : "Pending";
                        item.NextAttemptAt = item.Status == "DLQ" ? null : DateTimeOffset.UtcNow.AddSeconds(Math.Min(60, Math.Pow(2, item.RetryCount)));
                        logger.LogError(exception, "Outbox publish failed for EventId={EventId}", item.EventId);
                        await db.SaveChangesAsync(stoppingToken);
                    }
                }
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested) { break; }
            catch (Exception exception) { logger.LogError(exception, "Outbox publisher poll failed."); }
        }
    }
}
