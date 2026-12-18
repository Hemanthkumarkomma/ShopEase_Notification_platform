using System.Collections.Concurrent;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using ShopEase.Api.Data;
using ShopEase.Api.Messaging;
using Xunit;

namespace ShopEase.Api.Tests.Messaging;

public sealed class LocalEventWorkerTests
{
    [Fact]
    public async Task Should_log_processor_failures_and_continue_polling_without_stopping_the_host()
    {
        await using var harness = await WorkerHarness.CreateAsync(1, blockUntilCancelled: false);
        await harness.Worker.StartAsync(CancellationToken.None);

        await harness.Logger.Failure.Task.WaitAsync(TimeSpan.FromSeconds(15));
        await harness.Probe.Retried.Task.WaitAsync(TimeSpan.FromSeconds(15));
        Assert.False(harness.Worker.ExecuteTask!.IsCompleted);
        Assert.Contains(harness.Logger.Errors, error => error is InvalidOperationException);
        Assert.True(harness.Probe.Calls >= 2);

        await harness.Worker.StopAsync(CancellationToken.None);
    }

    [Fact]
    public async Task Should_await_processing_and_queued_work_on_shutdown_without_leaking_permits()
    {
        await using var harness = await WorkerHarness.CreateAsync(8, blockUntilCancelled: true);
        await harness.Worker.StartAsync(CancellationToken.None);
        await harness.Probe.Started.Task.WaitAsync(TimeSpan.FromSeconds(15));

        await harness.Worker.StopAsync(CancellationToken.None).WaitAsync(TimeSpan.FromSeconds(10));

        Assert.True(harness.Worker.ExecuteTask!.IsCompleted);
        Assert.Equal(0, harness.Probe.Active);
        Assert.InRange(harness.Probe.MaximumActive, 1, 2);
        Assert.Empty(harness.Logger.Errors);
    }

    private sealed class ProcessorProbe(bool blockUntilCancelled)
    {
        private int _calls;
        private int _active;
        private int _maximumActive;
        public int Calls => Volatile.Read(ref _calls);
        public int Active => Volatile.Read(ref _active);
        public int MaximumActive => Volatile.Read(ref _maximumActive);
        public TaskCompletionSource Started { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public TaskCompletionSource Retried { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public async Task ProcessAsync(CancellationToken cancellationToken)
        {
            var call = Interlocked.Increment(ref _calls);
            if (!blockUntilCancelled)
            {
                if (call == 1) throw new InvalidOperationException("Simulated processor database failure.");
                Retried.TrySetResult();
                return;
            }

            var active = Interlocked.Increment(ref _active);
            InterlockedExtensions.Max(ref _maximumActive, active);
            Started.TrySetResult();
            try { await Task.Delay(Timeout.InfiniteTimeSpan, cancellationToken); }
            finally { Interlocked.Decrement(ref _active); }
        }
    }

    private static class InterlockedExtensions
    {
        public static void Max(ref int location, int value)
        {
            int current;
            do
            {
                current = Volatile.Read(ref location);
                if (current >= value) return;
            } while (Interlocked.CompareExchange(ref location, value, current) != current);
        }
    }

    private sealed class ProbeProcessor(ProcessorProbe probe) : IEventProcessor
    {
        public Task ProcessAsync(Guid eventId, CancellationToken cancellationToken) => probe.ProcessAsync(cancellationToken);
    }

    private sealed class WorkerLogger : ILogger<LocalEventWorker>
    {
        public ConcurrentQueue<Exception> Errors { get; } = new();
        public TaskCompletionSource Failure { get; } = new(TaskCreationOptions.RunContinuationsAsynchronously);
        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;
        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception,
            Func<TState, Exception?, string> formatter)
        {
            if (logLevel < LogLevel.Error || exception is null) return;
            Errors.Enqueue(exception);
            Failure.TrySetResult();
        }
    }

    private sealed class WorkerHarness : IAsyncDisposable
    {
        private readonly ServiceProvider _services;
        public LocalEventWorker Worker { get; }
        public ProcessorProbe Probe { get; }
        public WorkerLogger Logger { get; } = new();

        private WorkerHarness(ServiceProvider services, ProcessorProbe probe)
        {
            _services = services;
            Probe = probe;
            Worker = new LocalEventWorker(services.GetRequiredService<IServiceScopeFactory>(), Logger);
        }

        public static async Task<WorkerHarness> CreateAsync(int events, bool blockUntilCancelled)
        {
            var connection = new SqlConnectionStringBuilder(
                Environment.GetEnvironmentVariable("SHOPEASE_TEST_CONNECTION_STRING")
                    ?? "Server=(localdb)\\MSSQLLocalDB;Trusted_Connection=True;TrustServerCertificate=True")
            {
                InitialCatalog = $"ShopEaseWorkerTests_{Guid.NewGuid():N}"
            }.ConnectionString;
            var probe = new ProcessorProbe(blockUntilCancelled);
            var services = new ServiceCollection()
                .AddDbContext<ShopEaseDbContext>(options => options.UseSqlServer(connection))
                .AddSingleton(probe)
                .AddScoped<IEventProcessor, ProbeProcessor>()
                .BuildServiceProvider();
            await using var scope = services.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<ShopEaseDbContext>();
            await db.Database.EnsureCreatedAsync();
            for (var i = 0; i < events; i++)
                db.Events.Add(new EventRecord
                {
                    EventType = "UserRegistered", UserId = Guid.NewGuid(), Payload = "{}", CorrelationId = Guid.NewGuid().ToString()
                });
            await db.SaveChangesAsync();
            return new WorkerHarness(services, probe);
        }

        public async ValueTask DisposeAsync()
        {
            await Worker.StopAsync(CancellationToken.None);
            Worker.Dispose();
            await using (var scope = _services.CreateAsyncScope())
                await scope.ServiceProvider.GetRequiredService<ShopEaseDbContext>().Database.EnsureDeletedAsync();
            await _services.DisposeAsync();
        }
    }
}
