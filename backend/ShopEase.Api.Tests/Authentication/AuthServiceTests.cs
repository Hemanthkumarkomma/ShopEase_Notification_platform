using Microsoft.AspNetCore.Identity;
using System.IdentityModel.Tokens.Jwt;
using System.Diagnostics;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Net;
using System.Net.Http.Json;
using System.Net.Http.Headers;
using System.Net.Sockets;
using Microsoft.IdentityModel.Tokens;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.FileProviders;
using Microsoft.Extensions.Hosting;
using ShopEase.Api.Authentication;
using ShopEase.Api.Controllers;
using ShopEase.Api.Data;
using Xunit;

namespace ShopEase.Api.Tests.Authentication;

public sealed class AuthServiceTests
{
    [Theory]
    [InlineData(true)]
    [InlineData(false)]
    public async Task Registration_enforces_development_role_policy_and_reports_real_email_conflicts(bool allowAdmin)
    {
        await using var harness = await AuthHarness.CreateAsync(useMigrations: true);
        using var listener = new TcpListener(IPAddress.Loopback, 0);
        listener.Start();
        var port = ((IPEndPoint)listener.LocalEndpoint).Port;
        listener.Stop();
        var start = new ProcessStartInfo("dotnet")
        {
            UseShellExecute = false, RedirectStandardOutput = true, RedirectStandardError = true
        };
        start.ArgumentList.Add(typeof(Program).Assembly.Location);
        start.ArgumentList.Add("--urls");
        start.ArgumentList.Add($"http://127.0.0.1:{port}");
        start.Environment["ASPNETCORE_ENVIRONMENT"] = "Development";
        start.Environment["DOTNET_ENVIRONMENT"] = "Development";
        start.Environment["ConnectionStrings__ShopEase"] = harness.Db.Database.GetConnectionString();
        start.Environment["Jwt__Key"] = harness.SigningKey;
        start.Environment["Jwt__Issuer"] = "ShopEase.Tests";
        start.Environment["Jwt__Audience"] = "ShopEase.Tests.Client";
        start.Environment["Registration__AllowAdminRegistration"] = allowAdmin.ToString();
        start.Environment["AzureServiceBus__ConnectionString"] = "";
        var password = Convert.ToBase64String(RandomNumberGenerator.GetBytes(24));
        start.Environment["DemoAccounts__CustomerPassword"] = password;
        start.Environment["DemoAccounts__AdminPassword"] = password;
        using var process = Process.Start(start) ?? throw new InvalidOperationException("Could not start the test API.");
        var output = process.StandardOutput.ReadToEndAsync();
        var errors = process.StandardError.ReadToEndAsync();
        using var client = new HttpClient { BaseAddress = new Uri($"http://127.0.0.1:{port}"), Timeout = TimeSpan.FromSeconds(10) };
        try
        {
            var ready = false;
            for (var attempt = 0; attempt < 100 && !process.HasExited; attempt++)
            {
                try
                {
                    using var probe = await client.GetAsync("/api/products");
                    if (probe.IsSuccessStatusCode) { ready = true; break; }
                }
                catch (HttpRequestException) when (!process.HasExited) { }
                await Task.Delay(200);
            }
            Assert.True(ready, "The isolated test API did not become ready.");
            using var swagger = await client.GetAsync("/swagger/index.html");
            Assert.Equal(HttpStatusCode.OK, swagger.StatusCode);
            foreach (var role in new string?[] { "admin", "Owner", "", null })
            {
                using var rejected = await client.PostAsJsonAsync("/api/auth/register",
                    new { fullName = "Test User", email = "public@example.com", phoneNumber = "+15550100123", password, role });
                Assert.Equal(HttpStatusCode.BadRequest, rejected.StatusCode);
                var problem = await rejected.Content.ReadAsStringAsync();
                Assert.Contains("Role", problem);
                Assert.False(await harness.Db.Users.AnyAsync(user => user.Email == "public@example.com"));
            }
            using var accepted = await client.PostAsJsonAsync("/api/auth/register",
                new { fullName = "Test Customer", email = "public@example.com", phoneNumber = "+15550100123", password, role = "Customer" });
            Assert.Equal(HttpStatusCode.Created, accepted.StatusCode);
            Assert.Equal("Customer", (await accepted.Content.ReadFromJsonAsync<UserResponse>())?.Role);
            using var customerLogin = await client.PostAsJsonAsync("/api/auth/login",
                new { email = "public@example.com", password });
            Assert.Equal(HttpStatusCode.OK, customerLogin.StatusCode);
            var customerTokens = await customerLogin.Content.ReadFromJsonAsync<TokenResponse>();
            Assert.NotNull(customerTokens);
            Assert.Equal("Customer", new JwtSecurityTokenHandler().ReadJwtToken(customerTokens.AccessToken)
                .Claims.Single(claim => claim.Type == ClaimTypes.Role).Value);
            client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", customerTokens.AccessToken);
            using var customerAdmin = await client.GetAsync("/api/admin/monitoring/health");
            Assert.Equal(HttpStatusCode.Forbidden, customerAdmin.StatusCode);
            using var customerEvents = await client.GetAsync("/api/admin/events");
            Assert.Equal(HttpStatusCode.Forbidden, customerEvents.StatusCode);
            client.DefaultRequestHeaders.Authorization = null;
            using var duplicate = await client.PostAsJsonAsync("/api/auth/register",
                new { fullName = "Duplicate", email = "PUBLIC@example.com", phoneNumber = "+15550100123", password, role = "Customer" });
            Assert.Equal(HttpStatusCode.Conflict, duplicate.StatusCode);
            Assert.Contains("already exists", await duplicate.Content.ReadAsStringAsync());

            using var admin = await client.PostAsJsonAsync("/api/auth/register",
                new { fullName = "Test Admin", email = "public-admin@example.com", phoneNumber = "+15550100124", password, role = "Admin" });
            Assert.Equal(allowAdmin ? HttpStatusCode.Created : HttpStatusCode.Forbidden, admin.StatusCode);
            var storedAdmin = await harness.Db.Users.SingleOrDefaultAsync(user => user.Email == "public-admin@example.com");
            if (allowAdmin)
            {
                Assert.NotNull(storedAdmin);
                Assert.Equal("Admin", storedAdmin.Role);
                Assert.Equal(PasswordVerificationResult.Success,
                    harness.PasswordHasher.VerifyHashedPassword(storedAdmin, storedAdmin.PasswordHash, password));
                using var login = await client.PostAsJsonAsync("/api/auth/login", new { email = storedAdmin.Email, password });
                Assert.Equal(HttpStatusCode.OK, login.StatusCode);
                var tokens = await login.Content.ReadFromJsonAsync<TokenResponse>();
                Assert.NotNull(tokens);
                Assert.Equal("Admin", tokens.Role);
                Assert.Equal("Admin", new JwtSecurityTokenHandler().ReadJwtToken(tokens.AccessToken)
                    .Claims.Single(claim => claim.Type == ClaimTypes.Role).Value);
                client.DefaultRequestHeaders.Authorization = new AuthenticationHeaderValue("Bearer", tokens.AccessToken);
                using var adminHealth = await client.GetAsync("/api/admin/monitoring/health");
                Assert.Equal(HttpStatusCode.OK, adminHealth.StatusCode);
                using var healthJson = System.Text.Json.JsonDocument.Parse(await adminHealth.Content.ReadAsStringAsync());
                Assert.Equal("Unavailable", healthJson.RootElement.GetProperty("serviceBus").GetString());
                using var adminStatistics = await client.GetAsync("/api/admin/monitoring/statistics");
                Assert.Equal(HttpStatusCode.OK, adminStatistics.StatusCode);
                using var adminEvents = await client.GetAsync("/api/admin/events");
                Assert.Equal(HttpStatusCode.OK, adminEvents.StatusCode);
                client.DefaultRequestHeaders.Authorization = null;
                await Task.Delay(TimeSpan.FromSeconds(3));
                Assert.Equal(2, await harness.Db.Events.AsNoTracking().CountAsync(item => item.EventType == "UserRegistered" && item.Status == "Pending"));
                using var conflictingRole = await client.PostAsJsonAsync("/api/auth/register",
                    new { fullName = "Test Admin", email = "PUBLIC@example.com", phoneNumber = "+15550100124", password, role = "Admin" });
                Assert.Equal(HttpStatusCode.Conflict, conflictingRole.StatusCode);
                Assert.Equal("Customer", (await harness.Db.Users.AsNoTracking().SingleAsync(user => user.Email == "public@example.com")).Role);
            }
            else Assert.Null(storedAdmin);
        }
        finally
        {
            if (!process.HasExited) process.Kill(entireProcessTree: true);
            await process.WaitForExitAsync();
            var diagnostics = $"{await output}\n{await errors}";
            Assert.DoesNotContain("Unhandled exception", diagnostics);
            Assert.Contains("Event delivery is disabled because AzureServiceBus:ConnectionString is not configured", diagnostics);
            Assert.DoesNotContain("simulated Service Bus is unavailable", diagnostics);
        }
    }

    [Fact]
    public async Task Should_store_normalized_customer_account_with_hashed_password_and_registration_event()
    {
        await using var harness = await AuthHarness.CreateAsync();

        var user = await harness.Auth.RegisterAsync(
            "  Alex Customer  ", "  ALEX@example.com ", "+1 555 0100", "correct-horse-battery", "Customer", CancellationToken.None);

        Assert.Equal("Alex Customer", user.FullName);
        Assert.Equal("alex@example.com", user.Email);
        Assert.Equal("Customer", user.Role);
        Assert.NotEqual("correct-horse-battery", user.PasswordHash);
        Assert.Equal(PasswordVerificationResult.Success,
            harness.PasswordHasher.VerifyHashedPassword(user, user.PasswordHash, "correct-horse-battery"));
        Assert.Equal("UserRegistered", await harness.Db.Events.Select(item => item.EventType).SingleAsync());
    }

    [Fact]
    public async Task Should_reject_duplicate_email_without_creating_another_user()
    {
        await using var harness = await AuthHarness.CreateAsync();
        await harness.Auth.RegisterAsync("Alex Customer", "alex@example.com", "+1 555 0100",
            "correct-horse-battery", "Customer", CancellationToken.None);

        await Assert.ThrowsAsync<ConflictException>(() => harness.Auth.RegisterAsync(
            "Another Customer", " ALEX@EXAMPLE.COM ", "+1 555 0101", "another-secure-password", "Customer", CancellationToken.None));

        Assert.Equal(1, await harness.Db.Users.CountAsync());
        Assert.Equal(1, await harness.Db.Events.CountAsync());
    }

    [Fact]
    public async Task Should_issue_tokens_only_for_valid_credentials()
    {
        await using var harness = await AuthHarness.CreateAsync();
        await harness.Auth.RegisterAsync("Alex Customer", "alex@example.com", "+1 555 0100",
            "correct-horse-battery", "Customer", CancellationToken.None);

        Assert.Null(await harness.Auth.LoginAsync("alex@example.com", "wrong-password", CancellationToken.None));
        var response = await harness.Auth.LoginAsync(" ALEX@example.com ", "correct-horse-battery", CancellationToken.None);

        Assert.NotNull(response);
        Assert.Equal("Customer", response.Role);
        Assert.False(string.IsNullOrWhiteSpace(response.AccessToken));
        Assert.False(string.IsNullOrWhiteSpace(response.RefreshToken));
        Assert.Equal(response.UserId, (await harness.Db.RefreshTokens.SingleAsync()).UserId);
        var principal = new JwtSecurityTokenHandler().ValidateToken(response.AccessToken, new TokenValidationParameters
        {
            ValidIssuer = "ShopEase.Tests",
            ValidAudience = "ShopEase.Tests.Client",
            IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(harness.SigningKey)),
            ValidateIssuer = true,
            ValidateAudience = true,
            ValidateLifetime = true,
            ValidateIssuerSigningKey = true
        }, out _);
        Assert.Equal(response.UserId.ToString(), principal.FindFirstValue(ClaimTypes.NameIdentifier));
        Assert.Equal("alex@example.com", principal.FindFirstValue(ClaimTypes.Email));
        Assert.True(principal.IsInRole("Customer"));
        Assert.False(principal.IsInRole("Admin"));
    }

    [Fact]
    public async Task Should_authenticate_an_admin_using_the_database_role()
    {
        await using var harness = await AuthHarness.CreateAsync();
        var password = Convert.ToBase64String(RandomNumberGenerator.GetBytes(24));
        var admin = await harness.Auth.RegisterAsync("Test Admin", "admin@example.com", "+15550100123",
            password, "Admin", CancellationToken.None);

        var response = await harness.Auth.LoginAsync(admin.Email, password, CancellationToken.None);

        Assert.NotNull(response);
        Assert.Equal("Admin", response.Role);
        Assert.Equal(admin.Id, response.UserId);
        var jwt = new JwtSecurityTokenHandler().ReadJwtToken(response.AccessToken);
        Assert.Equal("Admin", jwt.Claims.Single(claim => claim.Type == ClaimTypes.Role).Value);
        Assert.Null(await harness.Auth.LoginAsync(admin.Email, "wrong-password", CancellationToken.None));

        var refreshed = await harness.Auth.RefreshAsync(response.RefreshToken, CancellationToken.None);
        Assert.NotNull(refreshed);
        Assert.Equal("Admin", refreshed.Role);
        Assert.Equal("Admin", new JwtSecurityTokenHandler().ReadJwtToken(refreshed.AccessToken)
            .Claims.Single(claim => claim.Type == ClaimTypes.Role).Value);
    }

    [Fact]
    public async Task Should_promote_only_the_existing_account_and_issue_its_database_role()
    {
        await using var harness = await AuthHarness.CreateAsync();
        var user = await harness.Auth.RegisterAsync("Test Admin", "admin@shopease.com", "+15550100123",
            "correct-horse-battery", "Customer", CancellationToken.None);
        var customer = await harness.Auth.RegisterAsync("Test Customer", "customer@gmail.com", "+15550100124",
            "correct-horse-battery", "Customer", CancellationToken.None);
        var originalHash = user.PasswordHash;
        var provisioner = harness.Provisioner;

        Assert.True(await provisioner.PromoteAsync(" ADMIN@SHOPEASE.COM "));
        Assert.False(await provisioner.PromoteAsync(user.Email));
        Assert.Equal("Admin", (await harness.Db.Users.SingleAsync(x => x.Id == user.Id)).Role);
        Assert.Equal("Customer", (await harness.Db.Users.SingleAsync(x => x.Id == customer.Id)).Role);
        Assert.Equal(originalHash, user.PasswordHash);
        var response = await harness.Auth.LoginAsync(user.Email, "correct-horse-battery", CancellationToken.None);
        Assert.NotNull(response);
        Assert.Equal("Admin", response.Role);
        var jwt = new JwtSecurityTokenHandler().ReadJwtToken(response.AccessToken);
        Assert.Equal("Admin", jwt.Claims.Single(claim => claim.Type == ClaimTypes.Role).Value);
    }

    [Fact]
    public async Task Should_not_create_an_account_when_promotion_target_is_missing()
    {
        await using var harness = await AuthHarness.CreateAsync();
        var provisioner = harness.Provisioner;
        await Assert.ThrowsAsync<InvalidOperationException>(() => provisioner.PromoteAsync("missing@example.com"));
        Assert.Empty(await harness.Db.Users.ToListAsync());
    }

    [Fact]
    public async Task Development_promotion_command_updates_only_the_existing_account()
    {
        await using var harness = await AuthHarness.CreateAsync(useMigrations: true);
        var user = await harness.Auth.RegisterAsync("Test Admin", "admin@shopease.com", "+15550100123",
            "correct-horse-battery", "Customer", CancellationToken.None);
        var start = new ProcessStartInfo("dotnet")
        {
            UseShellExecute = false,
            RedirectStandardOutput = true,
            RedirectStandardError = true
        };
        start.ArgumentList.Add(typeof(Program).Assembly.Location);
        start.ArgumentList.Add("--promote-admin=admin@shopease.com");
        start.Environment["ASPNETCORE_ENVIRONMENT"] = "Development";
        start.Environment["DOTNET_ENVIRONMENT"] = "Development";
        start.Environment["ConnectionStrings__ShopEase"] = harness.Db.Database.GetConnectionString();
        start.Environment["Jwt__Key"] = harness.SigningKey;
        using var process = Process.Start(start) ?? throw new InvalidOperationException("Could not start the promotion command.");
        var output = process.StandardOutput.ReadToEndAsync();
        var errors = process.StandardError.ReadToEndAsync();
        await process.WaitForExitAsync();
        Assert.True(process.ExitCode == 0, $"Promotion failed: {await output} {await errors}");
        harness.Db.ChangeTracker.Clear();
        Assert.Equal("Admin", (await harness.Db.Users.SingleAsync(x => x.Id == user.Id)).Role);
    }

    [Fact]
    public async Task Should_rotate_refresh_tokens_and_reject_reuse_or_revocation()
    {
        await using var harness = await AuthHarness.CreateAsync();
        var user = await harness.Auth.RegisterAsync("Alex Customer", "alex@example.com", "+1 555 0100",
            "correct-horse-battery", "Customer", CancellationToken.None);
        var original = await harness.Auth.LoginAsync(user.Email, "correct-horse-battery", CancellationToken.None);
        Assert.NotNull(original);

        var rotated = await harness.Auth.RefreshAsync(original.RefreshToken, CancellationToken.None);

        Assert.NotNull(rotated);
        Assert.NotEqual(original.RefreshToken, rotated.RefreshToken);
        Assert.Null(await harness.Auth.RefreshAsync(original.RefreshToken, CancellationToken.None));
        await harness.Auth.LogoutAsync(user.Id, rotated.RefreshToken, CancellationToken.None);
        Assert.Null(await harness.Auth.RefreshAsync(rotated.RefreshToken, CancellationToken.None));
    }

    [Theory]
    [InlineData("Development", false)]
    [InlineData("Production", true)]
    [InlineData("Staging", true)]
    public async Task Should_never_register_admin_without_both_development_and_explicit_opt_in(string environmentName, bool allowAdmin)
    {
        await using var harness = await AuthHarness.CreateAsync(environmentName: environmentName, allowAdmin: allowAdmin);
        await Assert.ThrowsAsync<ForbiddenException>(() => harness.Auth.RegisterAsync(
            "Test Admin", "admin@example.com", "+15550100123", "correct-horse-battery", "Admin", CancellationToken.None));
        Assert.Empty(await harness.Db.Users.ToListAsync());
        var customer = await harness.Auth.RegisterAsync(
            "Test Customer", "customer@example.com", "+15550100124", "correct-horse-battery", "Customer", CancellationToken.None);
        Assert.Equal("Customer", customer.Role);
    }

    [Fact]
    public async Task Should_reset_only_the_existing_admin_password_and_revoke_its_refresh_sessions()
    {
        await using var harness = await AuthHarness.CreateAsync();
        var oldPassword = Convert.ToBase64String(RandomNumberGenerator.GetBytes(24));
        var newPassword = Convert.ToBase64String(RandomNumberGenerator.GetBytes(24));
        var admin = await harness.Auth.RegisterAsync("Test Admin", "admin@example.com", "+15550100123",
            oldPassword, "Admin", CancellationToken.None);
        var customer = await harness.Auth.RegisterAsync("Test Customer", "customer@example.com", "+15550100124",
            oldPassword, "Customer", CancellationToken.None);
        var customerHash = customer.PasswordHash;
        var oldTokens = await harness.Auth.LoginAsync(admin.Email, oldPassword, CancellationToken.None);
        var customerTokens = await harness.Auth.LoginAsync(customer.Email, oldPassword, CancellationToken.None);
        Assert.NotNull(oldTokens);
        Assert.NotNull(customerTokens);
        await harness.Provisioner.ResetPasswordAsync(" ADMIN@EXAMPLE.COM ", newPassword);
        Assert.Null(await harness.Auth.LoginAsync(admin.Email, oldPassword, CancellationToken.None));
        var login = await harness.Auth.LoginAsync(admin.Email, newPassword, CancellationToken.None);
        Assert.NotNull(login);
        Assert.Equal("Admin", login.Role);
        Assert.NotEqual(newPassword, admin.PasswordHash);
        Assert.Null(await harness.Auth.RefreshAsync(oldTokens.RefreshToken, CancellationToken.None));
        Assert.NotNull(await harness.Auth.RefreshAsync(customerTokens.RefreshToken, CancellationToken.None));
        Assert.Equal(customerHash, customer.PasswordHash);
        Assert.Equal(2, await harness.Db.Users.CountAsync());
    }

    [Fact]
    public async Task Should_not_reset_missing_users_customers_or_invalid_passwords()
    {
        await using var harness = await AuthHarness.CreateAsync();
        var customer = await harness.Auth.RegisterAsync("Test Customer", "customer@example.com", "+15550100124",
            "correct-horse-battery", "Customer", CancellationToken.None);
        var originalHash = customer.PasswordHash;
        await Assert.ThrowsAsync<InvalidOperationException>(() => harness.Provisioner.ResetPasswordAsync("missing@example.com", "another-password"));
        await Assert.ThrowsAsync<InvalidOperationException>(() => harness.Provisioner.ResetPasswordAsync(customer.Email, "another-password"));
        await Assert.ThrowsAsync<ArgumentException>(() => harness.Provisioner.ResetPasswordAsync(customer.Email, "short"));
        Assert.Equal(originalHash, customer.PasswordHash);
        Assert.Equal("Customer", customer.Role);
        Assert.Equal(1, await harness.Db.Users.CountAsync());
    }

    [Fact]
    public async Task Should_reject_admin_maintenance_outside_development()
    {
        await using var harness = await AuthHarness.CreateAsync(environmentName: "Production");
        await Assert.ThrowsAsync<InvalidOperationException>(() => harness.Provisioner.PromoteAsync("admin@example.com"));
        await Assert.ThrowsAsync<InvalidOperationException>(() => harness.Provisioner.ResetPasswordAsync("admin@example.com", "another-password"));
        Assert.Empty(await harness.Db.Users.ToListAsync());
    }

    private sealed class TestEnvironment : IHostEnvironment
    {
        public string EnvironmentName { get; set; } = "Development";
        public string ApplicationName { get; set; } = "ShopEase.Api.Tests";
        public string ContentRootPath { get; set; } = "";
        public IFileProvider ContentRootFileProvider { get; set; } = new NullFileProvider();
    }

    private sealed class AuthHarness : IAsyncDisposable
    {
        public ShopEaseDbContext Db { get; }
        public PasswordHasher<User> PasswordHasher { get; } = new();
        public AuthService Auth { get; }
        public string SigningKey { get; }
        public AdminProvisioner Provisioner { get; }

        private AuthHarness(ShopEaseDbContext db, IConfiguration configuration, IHostEnvironment environment)
        {
            Db = db;
            SigningKey = configuration["Jwt:Key"]!;
            var refreshTokens = new RefreshTokenService(db, configuration);
            Auth = new AuthService(db, PasswordHasher, new JwtService(configuration, refreshTokens), refreshTokens, environment, configuration);
            Provisioner = new AdminProvisioner(db, PasswordHasher, environment);
        }

        public static async Task<AuthHarness> CreateAsync(bool useMigrations = false, string environmentName = "Development", bool allowAdmin = true)
        {
            var configuredConnection = Environment.GetEnvironmentVariable("SHOPEASE_TEST_CONNECTION_STRING")
                ?? "Server=(localdb)\\MSSQLLocalDB;Trusted_Connection=True;TrustServerCertificate=True";
            var connectionString = new SqlConnectionStringBuilder(configuredConnection)
            {
                InitialCatalog = $"ShopEaseAuthTests_{Guid.NewGuid():N}"
            }.ConnectionString;
            var db = new ShopEaseDbContext(new DbContextOptionsBuilder<ShopEaseDbContext>()
                .UseSqlServer(connectionString).Options);
            if (useMigrations) await db.Database.MigrateAsync();
            else await db.Database.EnsureCreatedAsync();
            var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Jwt:Key"] = Convert.ToBase64String(RandomNumberGenerator.GetBytes(48)),
                ["Jwt:Issuer"] = "ShopEase.Tests",
                ["Jwt:Audience"] = "ShopEase.Tests.Client",
                ["Jwt:AccessTokenMinutes"] = "15",
                ["Jwt:RefreshTokenDays"] = "7",
                ["Registration:AllowAdminRegistration"] = allowAdmin.ToString()
            }).Build();
            return new AuthHarness(db, configuration, new TestEnvironment { EnvironmentName = environmentName });
        }

        public async ValueTask DisposeAsync()
        {
            await Db.Database.EnsureDeletedAsync();
            await Db.DisposeAsync();
        }
    }
}
