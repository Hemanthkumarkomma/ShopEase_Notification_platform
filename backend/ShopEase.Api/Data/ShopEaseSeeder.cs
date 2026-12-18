using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;

namespace ShopEase.Api.Data;

public sealed class ShopEaseSeeder(ShopEaseDbContext db, IConfiguration configuration, PasswordHasher<User> passwordHasher)
{
    public async Task SeedAsync(CancellationToken cancellationToken = default)
    {
        if (!await db.Products.AnyAsync(cancellationToken))
        {
            db.Products.AddRange(
                new Product { Name = "Smartphone", Price = 25000m, Icon = "smartphone", Color = "#dce9ff" },
                new Product { Name = "Laptop", Price = 65000m, Icon = "laptop", Color = "#e5eaff" },
                new Product { Name = "Headphones", Price = 2000m, Icon = "headphones", Color = "#e5f4ff" },
                new Product { Name = "Shoes", Price = 3000m, Icon = "footprints", Color = "#fff0e4" },
                new Product { Name = "Smartwatch", Price = 8000m, Icon = "watch", Color = "#e8e9ff" },
                new Product { Name = "Backpack", Price = 4000m, Icon = "backpack", Color = "#e0f2f4" });
        }

        await SeedUserAsync("ShopEase Customer", "customer@shopease.com", "+919876543210", "Customer", "DemoAccounts:CustomerPassword", cancellationToken);
        await SeedUserAsync("ShopEase Admin", "admin@shopease.com", "+919876543211", "Admin", "DemoAccounts:AdminPassword", cancellationToken);
        await db.SaveChangesAsync(cancellationToken);
    }

    private async Task SeedUserAsync(string name, string email, string phone, string role, string passwordKey, CancellationToken cancellationToken)
    {
        if (await db.Users.AnyAsync(x => x.Email == email, cancellationToken)) return;
        var password = configuration[passwordKey];
        if (string.IsNullOrWhiteSpace(password))
            throw new InvalidOperationException($"{passwordKey} must be configured for development seeding.");
        var user = new User { FullName = name, Email = email, PhoneNumber = phone, PasswordHash = "", Role = role };
        user.PasswordHash = passwordHasher.HashPassword(user, password);
        db.Users.Add(user);
    }
}
