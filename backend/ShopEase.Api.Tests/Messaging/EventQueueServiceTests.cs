using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using ShopEase.Api.Data;
using ShopEase.Api.Messaging;
using Xunit;

namespace ShopEase.Api.Tests.Messaging;

public sealed class EventQueueServiceTests
{
    [Fact]
    public async Task Should_persist_event_as_pending_without_publishing_or_warning_when_delivery_is_disabled()
    {
        var connection = new SqlConnectionStringBuilder(
            Environment.GetEnvironmentVariable("SHOPEASE_TEST_CONNECTION_STRING")
                ?? "Server=(localdb)\\MSSQLLocalDB;Trusted_Connection=True;TrustServerCertificate=True")
        {
            InitialCatalog = $"ShopEaseQueueTests_{Guid.NewGuid():N}"
        }.ConnectionString;
        await using var db = new ShopEaseDbContext(
            new DbContextOptionsBuilder<ShopEaseDbContext>().UseSqlServer(connection).Options);
        await db.Database.EnsureCreatedAsync();
        try
        {
            var publisher = new ThrowingDisabledPublisher();
            var logger = new RecordingLogger();
            var service = new EventQueueService(db, publisher, logger);

            var record = await service.CreateAsync(Guid.NewGuid(), "OrderPlaced", new { message = "hi" }, "corr-1", CancellationToken.None);
            await service.TryPublishAsync(record, CancellationToken.None);

            var stored = await db.Events.AsNoTracking().SingleAsync(x => x.EventId == record.EventId);
            Assert.Equal("Pending", stored.Status);
            Assert.Equal(0, stored.RetryCount);
            Assert.Equal(0, publisher.Calls);
            Assert.DoesNotContain(logger.Levels, level => level >= LogLevel.Warning);
        }
        finally
        {
            await db.Database.EnsureDeletedAsync();
        }
    }

    private sealed class ThrowingDisabledPublisher : IEventPublisher
    {
        public int Calls { get; private set; }
        public bool IsEnabled => false;

        public Task PublishAsync(EventRecord message, CancellationToken cancellationToken)
        {
            Calls++;
            throw new IOException("Publisher must not be called while delivery is disabled.");
        }
    }

    private sealed class RecordingLogger : ILogger<EventQueueService>
    {
        public List<LogLevel> Levels { get; } = [];
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception,
            Func<TState, Exception?, string> formatter) => Levels.Add(logLevel);
    }
}
