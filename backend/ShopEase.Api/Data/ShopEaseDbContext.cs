using Microsoft.EntityFrameworkCore;

namespace ShopEase.Api.Data;

public sealed class ShopEaseDbContext(DbContextOptions<ShopEaseDbContext> options) : DbContext(options)
{
    public DbSet<User> Users => Set<User>();
    public DbSet<RefreshToken> RefreshTokens => Set<RefreshToken>();
    public DbSet<Product> Products => Set<Product>();
    public DbSet<Cart> Carts => Set<Cart>();
    public DbSet<CartItem> CartItems => Set<CartItem>();
    public DbSet<Order> Orders => Set<Order>();
    public DbSet<OrderItem> OrderItems => Set<OrderItem>();
    public DbSet<PaymentTransaction> PaymentTransactions => Set<PaymentTransaction>();
    public DbSet<EventRecord> Events => Set<EventRecord>();
    public DbSet<Notification> Notifications => Set<Notification>();
    public DbSet<RetryAttempt> RetryAttempts => Set<RetryAttempt>();
    public DbSet<IdempotencyRecord> IdempotencyRecords => Set<IdempotencyRecord>();
    public DbSet<WebhookLog> WebhookLogs => Set<WebhookLog>();
    public DbSet<SystemHealthLog> SystemHealthLogs => Set<SystemHealthLog>();
    public DbSet<SystemSetting> SystemSettings => Set<SystemSetting>();
    public DbSet<NotificationPreference> NotificationPreferences => Set<NotificationPreference>();

    protected override void OnModelCreating(ModelBuilder model)
    {
        model.Entity<User>().Property(x => x.Email).HasMaxLength(320);
        model.Entity<User>().HasIndex(x => x.Email).IsUnique();
        model.Entity<RefreshToken>().Property(x => x.TokenHash).HasMaxLength(64);
        model.Entity<RefreshToken>().HasIndex(x => x.TokenHash).IsUnique();
        model.Entity<CartItem>().HasIndex(x => new { x.UserId, x.ProductId }).IsUnique();
        model.Entity<Cart>().HasIndex(x => x.UserId).IsUnique();
        model.Entity<Cart>().HasOne(x => x.User).WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
        model.Entity<CartItem>().HasOne(x => x.Product).WithMany().HasForeignKey(x => x.ProductId).OnDelete(DeleteBehavior.Restrict);
        model.Entity<PaymentTransaction>().Property(x => x.IdempotencyKey).HasMaxLength(128);
        model.Entity<PaymentTransaction>().HasIndex(x => new { x.UserId, x.IdempotencyKey }).IsUnique();
        model.Entity<PaymentTransaction>().HasOne(x => x.Order).WithMany().HasForeignKey(x => x.OrderId).OnDelete(DeleteBehavior.Restrict);
        model.Entity<EventRecord>().HasIndex(x => x.EventId).IsUnique();
        model.Entity<EventRecord>().HasIndex(x => new { x.Status, x.NextAttemptAt });
        model.Entity<Notification>().HasIndex(x => new { x.EventId, x.UserId }).IsUnique();
        model.Entity<Notification>().HasIndex(x => new { x.UserId, x.CreatedAt });
        model.Entity<IdempotencyRecord>().Property(x => x.Key).HasMaxLength(128);
        model.Entity<IdempotencyRecord>().Property(x => x.Scope).HasMaxLength(64);
        model.Entity<IdempotencyRecord>().HasIndex(x => new { x.UserId, x.Scope, x.Key }).IsUnique();
        model.Entity<WebhookLog>().HasIndex(x => new { x.Provider, x.EventId }).IsUnique();
        model.Entity<SystemSetting>().HasIndex(x => x.Name).IsUnique();
        model.Entity<NotificationPreference>().HasIndex(x => new { x.UserId, x.Category }).IsUnique();
        model.Entity<NotificationPreference>().HasOne<User>().WithMany().HasForeignKey(x => x.UserId).OnDelete(DeleteBehavior.Cascade);
        model.Entity<Order>().HasMany(x => x.Items).WithOne().HasForeignKey(x => x.OrderId);
        model.Entity<EventRecord>().HasMany(x => x.Attempts).WithOne().HasForeignKey(x => x.EventRecordId);
        foreach (var property in model.Model.GetEntityTypes().SelectMany(t => t.GetProperties()).Where(p => p.ClrType == typeof(decimal)))
            property.SetPrecision(18);
        foreach (var property in model.Model.GetEntityTypes().SelectMany(t => t.GetProperties()).Where(p => p.ClrType == typeof(decimal)))
            property.SetScale(2);
    }
}
