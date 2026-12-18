using System.Diagnostics;
using System.Text.Json;
using Azure.Messaging.ServiceBus;
using Microsoft.Azure.Functions.Worker;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging;
using ShopEase.Functions.Data;

namespace ShopEase.Functions.Functions;

public sealed class NotificationProcessorFunction(
    FunctionDbContext db,
    IHttpClientFactory clients,
    IConfiguration configuration,
    ILogger<NotificationProcessorFunction> logger)
{
    [Function(nameof(NotificationProcessorFunction))]
    public async Task Run(
        [ServiceBusTrigger("%ServiceBusTopic%", "%ServiceBusSubscription%", Connection = "AzureServiceBusConnection", AutoCompleteMessages = false)]
        ServiceBusReceivedMessage message,
        ServiceBusMessageActions messageActions,
        CancellationToken cancellationToken)
    {
        var stopwatch = Stopwatch.StartNew();
        Guid eventId = Guid.Empty;
        try
        {
            var envelope = JsonSerializer.Deserialize<FunctionEvent>(message.Body.ToString())
                ?? throw new InvalidDataException("The event message is empty or invalid.");
            eventId = envelope.EventId;
            var item = await db.Events.SingleOrDefaultAsync(x => x.EventId == eventId, cancellationToken)
                ?? throw new InvalidDataException($"Event {eventId} is not present in the event store.");
            var duplicate = await db.Notifications.AnyAsync(x => x.EventId == item.EventId && x.UserId == item.UserId, cancellationToken);
            var category = Category(item.EventType);
            var preference = await db.NotificationPreferences.AsNoTracking().SingleOrDefaultAsync(
                x => x.UserId == item.UserId && x.Category == category, cancellationToken);
            if (!duplicate && preference?.Enabled != false)
            {
                var payload = JsonSerializer.Deserialize<Dictionary<string, JsonElement>>(item.Payload) ?? [];
                var text = payload.TryGetValue("message", out var messageValue) && messageValue.ValueKind == JsonValueKind.String
                    ? messageValue.GetString()!
                    : $"{item.EventType} has been processed.";
                db.Notifications.Add(new FunctionNotification
                {
                    Id = Guid.NewGuid(),
                    EventId = item.EventId,
                    UserId = item.UserId,
                    Type = category,
                    Title = item.EventType,
                    Message = text,
                    Status = "Sent",
                    IsRead = false,
                    CreatedAt = DateTimeOffset.UtcNow,
                    SentAt = DateTimeOffset.UtcNow,
                    CorrelationId = item.CorrelationId
                });
            }
            item.Status = "Sent";
            item.ProcessedAt = DateTimeOffset.UtcNow;
            item.ErrorMessage = null;
            item.ProcessingTimeMs = stopwatch.ElapsedMilliseconds;
            await db.SaveChangesAsync(cancellationToken);

            var notification = await db.Notifications.AsNoTracking().SingleOrDefaultAsync(
                x => x.EventId == item.EventId && x.UserId == item.UserId, cancellationToken);
            if (notification is not null)
                await BroadcastAsync(notification, cancellationToken);
            await messageActions.CompleteMessageAsync(message, cancellationToken);
            logger.LogInformation("Notification event processed. EventId={EventId} CorrelationId={CorrelationId}",
                eventId, item.CorrelationId);
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            stopwatch.Stop();
            logger.LogError(exception, "Function event processing failed. EventId={EventId} MessageId={MessageId}",
                eventId, message.MessageId);
            if (eventId != Guid.Empty)
            {
                var item = await db.Events.SingleOrDefaultAsync(x => x.EventId == eventId, cancellationToken);
                if (item is not null)
                {
                    item.RetryCount++;
                    item.ErrorMessage = exception.Message;
                    item.ProcessingTimeMs = stopwatch.ElapsedMilliseconds;
                    var attempt = new FunctionRetryAttempt
                    {
                        Id = Guid.NewGuid(),
                        EventRecordId = item.Id,
                        AttemptNumber = item.RetryCount,
                        StartedAt = DateTimeOffset.UtcNow.AddMilliseconds(-stopwatch.ElapsedMilliseconds),
                        CompletedAt = DateTimeOffset.UtcNow,
                        Status = message.DeliveryCount >= 3 ? "DLQ" : "Failed",
                        Error = exception.Message,
                        DurationMs = stopwatch.ElapsedMilliseconds
                    };
                    db.RetryAttempts.Add(attempt);
                    item.Status = message.DeliveryCount >= 3 ? "DLQ" : "Failed";
                    item.NextAttemptAt = item.Status == "DLQ" ? null : DateTimeOffset.UtcNow.AddSeconds(Math.Min(60, Math.Pow(2, message.DeliveryCount)));
                    await db.SaveChangesAsync(cancellationToken);
                }
            }

            if (message.DeliveryCount >= 3)
                await messageActions.DeadLetterMessageAsync(message, propertiesToModify: null,
                    deadLetterReason: "RetryLimitExceeded", deadLetterErrorDescription: exception.Message,
                    cancellationToken: cancellationToken);
            else
                await messageActions.AbandonMessageAsync(message, propertiesToModify: null, cancellationToken: cancellationToken);
        }
    }

    private async Task BroadcastAsync(FunctionNotification notification, CancellationToken cancellationToken)
    {
        var baseUrl = configuration["ShopEaseApi:BaseUrl"];
        var functionKey = configuration["ShopEaseApi:FunctionKey"];
        if (string.IsNullOrWhiteSpace(baseUrl) || string.IsNullOrWhiteSpace(functionKey)) return;
        using var request = new HttpRequestMessage(HttpMethod.Post,
            $"{baseUrl.TrimEnd('/')}/api/internal/notifications/{notification.Id}/broadcast");
        request.Headers.Add("X-Function-Key", functionKey);
        using var response = await clients.CreateClient().SendAsync(request, cancellationToken);
        response.EnsureSuccessStatusCode();
    }

    private static string Category(string eventType) =>
        eventType.Contains("Payment", StringComparison.OrdinalIgnoreCase) ? "Payment" :
        eventType.Contains("Order", StringComparison.OrdinalIgnoreCase) ? "Orders" : "System";

    private sealed record FunctionEvent(Guid Id, Guid EventId, string EventType, Guid UserId, string CorrelationId,
        string Payload, string Status, int RetryCount, DateTimeOffset CreatedAt);
}
