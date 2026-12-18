using System.Text.Json;
using ShopEase.Api.Data;

namespace ShopEase.Api.Messaging;

public sealed class EventQueueService(
    ShopEaseDbContext db,
    IEventPublisher publisher,
    ILogger<EventQueueService> logger)
{
    public async Task<EventRecord> CreateAsync(
        Guid userId,
        string eventType,
        object payload,
        string correlationId,
        CancellationToken cancellationToken)
    {
        var record = new EventRecord
        {
            EventType = eventType,
            UserId = userId,
            CorrelationId = correlationId,
            Payload = JsonSerializer.Serialize(payload)
        };
        db.Events.Add(record);
        await db.SaveChangesAsync(cancellationToken);
        await TryPublishAsync(record, cancellationToken);
        return record;
    }

    public async Task TryPublishAsync(EventRecord record, CancellationToken cancellationToken)
    {
        if (!publisher.IsEnabled)
        {
            logger.LogDebug("Event delivery is disabled; event stored as Pending. EventId={EventId}", record.EventId);
            return;
        }

        try
        {
            await publisher.PublishAsync(record, cancellationToken);
            logger.LogInformation("Event published. EventId={EventId} CorrelationId={CorrelationId} EventType={EventType}",
                record.EventId, record.CorrelationId, record.EventType);
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            logger.LogWarning(exception, "Event persisted for later delivery. EventId={EventId} CorrelationId={CorrelationId}",
                record.EventId, record.CorrelationId);
        }
    }
}
