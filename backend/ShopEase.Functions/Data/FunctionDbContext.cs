using Microsoft.EntityFrameworkCore;

namespace ShopEase.Functions.Data;

public sealed class FunctionDbContext(DbContextOptions<FunctionDbContext> options) : DbContext(options)
{
    public DbSet<FunctionEvent> Events => Set<FunctionEvent>();
    public DbSet<FunctionNotification> Notifications => Set<FunctionNotification>();
    public DbSet<FunctionRetryAttempt> RetryAttempts => Set<FunctionRetryAttempt>();
    public DbSet<FunctionNotificationPreference> NotificationPreferences => Set<FunctionNotificationPreference>();

    protected override void OnModelCreating(ModelBuilder model)
    {
        model.Entity<FunctionEvent>().ToTable("Events").HasKey(x => x.Id);
        model.Entity<FunctionNotification>().ToTable("Notifications").HasKey(x => x.Id);
        model.Entity<FunctionNotification>().HasIndex(x => new { x.EventId, x.UserId }).IsUnique();
        model.Entity<FunctionRetryAttempt>().ToTable("RetryAttempts").HasKey(x => x.Id);
        model.Entity<FunctionNotificationPreference>().ToTable("NotificationPreferences").HasKey(x => x.Id);
    }
}

public sealed class FunctionEvent
{
    public Guid Id { get; set; }
    public Guid EventId { get; set; }
    public required string EventType { get; set; }
    public Guid UserId { get; set; }
    public required string CorrelationId { get; set; }
    public required string Payload { get; set; }
    public required string Status { get; set; }
    public int RetryCount { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset? ProcessedAt { get; set; }
    public DateTimeOffset? NextAttemptAt { get; set; }
    public string? ErrorMessage { get; set; }
    public long? ProcessingTimeMs { get; set; }
}

public sealed class FunctionNotification
{
    public Guid Id { get; set; }
    public Guid EventId { get; set; }
    public Guid UserId { get; set; }
    public required string Type { get; set; }
    public required string Title { get; set; }
    public required string Message { get; set; }
    public required string Status { get; set; }
    public bool IsRead { get; set; }
    public DateTimeOffset CreatedAt { get; set; }
    public DateTimeOffset? SentAt { get; set; }
    public required string CorrelationId { get; set; }
    public string? FailureReason { get; set; }
    public int RetryCount { get; set; }
}

public sealed class FunctionRetryAttempt
{
    public Guid Id { get; set; }
    public Guid EventRecordId { get; set; }
    public int AttemptNumber { get; set; }
    public DateTimeOffset StartedAt { get; set; }
    public DateTimeOffset CompletedAt { get; set; }
    public required string Status { get; set; }
    public string? Error { get; set; }
    public long DurationMs { get; set; }
}

public sealed class FunctionNotificationPreference
{
    public Guid Id { get; set; }
    public Guid UserId { get; set; }
    public required string Category { get; set; }
    public bool Enabled { get; set; }
    public DateTimeOffset UpdatedAt { get; set; }
}
