using System.Text;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Identity;
using Microsoft.EntityFrameworkCore;
using Microsoft.IdentityModel.Tokens;
using Microsoft.OpenApi.Models;
using ShopEase.Api;
using ShopEase.Api.Authentication;
using ShopEase.Api.Data;
using ShopEase.Api.Hubs;
using ShopEase.Api.Messaging;
using ShopEase.Api.Middleware;

var builder = WebApplication.CreateBuilder(args);

var promotionArgs = args.Where(arg => arg.StartsWith("--promote-admin=", StringComparison.Ordinal)).ToArray();
if (args.Contains("--promote-admin") || promotionArgs.Length > 1)
    throw new InvalidOperationException("Use --promote-admin=<email> exactly once.");
if (promotionArgs.Length > 0 && !builder.Environment.IsDevelopment())
    throw new InvalidOperationException("Admin promotion is available only in the Development environment.");
var promotionEmail = promotionArgs.SingleOrDefault()?["--promote-admin=".Length..].Trim();
if (promotionArgs.Length > 0 && string.IsNullOrWhiteSpace(promotionEmail))
    throw new InvalidOperationException("An account email is required for admin promotion.");

var resetArgs = args.Where(arg => arg.StartsWith("--reset-admin-password=", StringComparison.Ordinal)).ToArray();
if (args.Contains("--reset-admin-password") || resetArgs.Length > 1)
    throw new InvalidOperationException("Use --reset-admin-password=<email> exactly once.");
if (resetArgs.Length > 0 && !builder.Environment.IsDevelopment())
    throw new InvalidOperationException("Admin password reset is available only in the Development environment.");
if (resetArgs.Length > 0 && promotionArgs.Length > 0)
    throw new InvalidOperationException("Run Admin promotion and password reset as separate commands.");
var resetEmail = resetArgs.SingleOrDefault()?["--reset-admin-password=".Length..].Trim();
if (resetArgs.Length > 0 && string.IsNullOrWhiteSpace(resetEmail))
    throw new InvalidOperationException("An account email is required for Admin password reset.");

// ==========================================================
// Configuration
// ==========================================================

var jwt = builder.Configuration.GetSection("Jwt");

var signingKey = jwt["Key"]
    ?? throw new InvalidOperationException(
        "Jwt:Key must be configured.");

if (string.IsNullOrWhiteSpace(signingKey) || Encoding.UTF8.GetByteCount(signingKey) < 32)
{
    throw new InvalidOperationException(
        "Jwt:Key must contain at least 32 UTF-8 bytes for HS256. Configure it using User Secrets or a secret provider.");
}


// ==========================================================
// Database Configuration
// ==========================================================

// Reads:
// ConnectionStrings:ShopEase
//
// Example:
// Server=(localdb)\\MSSQLLocalDB;
// Database=ShopEaseDb;
// Trusted_Connection=True;
// TrustServerCertificate=True

var connectionString = builder.Configuration
    .GetConnectionString("ShopEase");

if (string.IsNullOrWhiteSpace(connectionString))
{
    throw new InvalidOperationException(
        "ConnectionStrings:ShopEase is missing from configuration.");
}


// ==========================================================
// Entity Framework Core
// ==========================================================

builder.Services.AddDbContext<ShopEaseDbContext>(options =>
    options.UseSqlServer(connectionString));


// ==========================================================
// Controllers
// ==========================================================

builder.Services
    .AddControllers()
    .AddJsonOptions(options =>
    {
        options.JsonSerializerOptions.Converters.Add(
            new JsonStringEnumConverter());
    });


// ==========================================================
// SignalR
// ==========================================================

builder.Services.AddSignalR();


// ==========================================================
// CORS
// ==========================================================

builder.Services.AddCors(options =>
    options.AddPolicy(AngularCors.PolicyName, AngularCors.CreatePolicy(builder.Configuration, builder.Environment.IsDevelopment())));


// ==========================================================
// JWT Authentication
// ==========================================================

builder.Services
    .AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
    .AddJwtBearer(options =>
    {
        options.TokenValidationParameters =
            new TokenValidationParameters
            {
                ValidateIssuer = true,
                ValidateAudience = true,
                ValidateLifetime = true,
                ValidateIssuerSigningKey = true,

                ValidIssuer = jwt["Issuer"],
                ValidAudience = jwt["Audience"],

                IssuerSigningKey =
                    new SymmetricSecurityKey(
                        Encoding.UTF8.GetBytes(signingKey)),

                ClockSkew = TimeSpan.FromSeconds(30),

                RoleClaimType =
                    System.Security.Claims.ClaimTypes.Role
            };

        // SignalR JWT authentication
        options.Events = new JwtBearerEvents
        {
            OnMessageReceived = context =>
            {
                var token =
                    context.Request.Query["access_token"];

                if (!string.IsNullOrEmpty(token) &&
                    context.HttpContext.Request.Path
                        .StartsWithSegments("/hubs/notifications"))
                {
                    context.Token = token;
                }

                return Task.CompletedTask;
            }
        };
    });


// ==========================================================
// Authorization
// ==========================================================

builder.Services.AddAuthorization();


// ==========================================================
// Swagger
// ==========================================================

builder.Services.AddEndpointsApiExplorer();

builder.Services.AddSwaggerGen(options =>
{
    options.SwaggerDoc(
        "v1",
        new OpenApiInfo
        {
            Title = "ShopEase API",
            Version = "v1",
            Description =
                "ShopEase e-commerce and resilient notification API."
        });

    options.AddSecurityDefinition(
        "Bearer",
        new OpenApiSecurityScheme
        {
            Name = "Authorization",
            Type = SecuritySchemeType.Http,
            Scheme = "bearer",
            BearerFormat = "JWT",
            In = ParameterLocation.Header,
            Description =
                "Enter the JWT access token."
        });

    options.AddSecurityRequirement(
        new OpenApiSecurityRequirement
        {
            [
                new OpenApiSecurityScheme
                {
                    Reference = new OpenApiReference
                    {
                        Type = ReferenceType.SecurityScheme,
                        Id = "Bearer"
                    }
                }
            ] = []
        });
});


// ==========================================================
// Application Services
// ==========================================================

builder.Services.AddScoped<PasswordHasher<User>>();

builder.Services.AddScoped<RefreshTokenService>();

builder.Services.AddScoped<IJwtService, JwtService>();

builder.Services.AddScoped<IAuthService, AuthService>();

builder.Services.AddScoped<AdminProvisioner>();

builder.Services.AddScoped<IEventProcessor, EventProcessor>();

builder.Services.AddScoped<EventQueueService>();

builder.Services.AddScoped<ShopEaseSeeder>();


// ==========================================================
// Singleton Services
// ==========================================================

builder.Services.AddSingleton<ResilienceSimulationService>();

builder.Services.AddSingleton<ConnectionTracker>();


// ==========================================================
// Azure Service Bus / Local Event Processing
// ==========================================================

var serviceBusConnection =
    builder.Configuration["AzureServiceBus:ConnectionString"];

var serviceBusConfigured = !string.IsNullOrWhiteSpace(serviceBusConnection);

var useLocalSimulation = builder.Environment.IsDevelopment() &&
    builder.Configuration.GetValue("AzureServiceBus:UseLocalSimulation", false);

if (serviceBusConfigured)
{
    // Real Azure Service Bus. The outbox publisher also drains events persisted while delivery was disabled.
    builder.Services.AddSingleton<IEventPublisher, EventPublisher>();
    builder.Services.AddHostedService<EventOutboxPublisher>();
}
else if (useLocalSimulation)
{
    // Opt-in local simulation: in-process processing with the admin failure simulation toggles.
    builder.Services.AddSingleton<IEventPublisher, DevelopmentEventPublisher>();
    builder.Services.AddHostedService<LocalEventWorker>();
}
else
{
    // No transport: events are persisted as Pending for later delivery.
    builder.Services.AddSingleton<IEventPublisher, DisabledEventPublisher>();
}


// ==========================================================
// Build Application
// ==========================================================

var app = builder.Build();

if (!serviceBusConfigured && useLocalSimulation)
{
    app.Logger.LogInformation("Azure Service Bus is not configured. Using local event simulation (AzureServiceBus:UseLocalSimulation=true).");
}
else if (!serviceBusConfigured)
{
    app.Logger.LogWarning(
        "Event delivery is disabled because AzureServiceBus:ConnectionString is not configured. " +
        "Events are saved with status Pending and will be published once a connection string is configured.");
}


// ==========================================================
// Middleware
// ==========================================================

app.UseMiddleware<CorrelationIdMiddleware>();

app.UseMiddleware<ExceptionHandlingMiddleware>();


// ==========================================================
// Swagger
// ==========================================================

app.UseSwagger();

app.UseSwaggerUI();


// ==========================================================
// CORS
// ==========================================================

app.UseRouting();

app.UseCors(AngularCors.PolicyName);


// ==========================================================
// Authentication & Authorization
// ==========================================================

app.UseAuthentication();

app.UseAuthorization();


// ==========================================================
// Controllers
// ==========================================================

app.MapControllers();


// ==========================================================
// SignalR Notification Hub
// ==========================================================

app.MapHub<NotificationHub>(
        "/hubs/notifications")
   .RequireAuthorization();


// ==========================================================
// Database Migration + Seed
// ==========================================================

if (app.Environment.IsDevelopment())
{
    await using var scope =
        app.Services.CreateAsyncScope();

    var db =
        scope.ServiceProvider
            .GetRequiredService<ShopEaseDbContext>();

    // Automatically applies pending EF Core migrations
    await db.Database.MigrateAsync();

    if (resetEmail is not null)
    {
        var password = builder.Configuration["AdminProvisioning:Password"]
            ?? throw new InvalidOperationException("Set AdminProvisioning__Password for this command, then remove it from the environment.");
        await scope.ServiceProvider.GetRequiredService<AdminProvisioner>().ResetPasswordAsync(resetEmail, password);
        Console.WriteLine("Admin password updated and refresh sessions revoked. Sign in with the new password.");
        return;
    }

    if (promotionEmail is not null)
    {
        var changed = await scope.ServiceProvider.GetRequiredService<AdminProvisioner>()
            .PromoteAsync(promotionEmail);
        Console.WriteLine(changed
            ? "Account promoted to Admin. Sign out and sign in again to receive a new token."
            : "Account is already an Admin.");
        return;
    }

    // Seed default users/data
    await scope.ServiceProvider
        .GetRequiredService<ShopEaseSeeder>()
        .SeedAsync();

    // Load saved resilience configuration
    var settings =
        await db.SystemSettings
            .AsNoTracking()
            .SingleOrDefaultAsync(
                x => x.Name == "resilience");

    if (settings is not null)
    {
        var savedSettings =
            System.Text.Json.JsonSerializer
                .Deserialize<
                    ShopEase.Api.Controllers.AdminSettings>(
                    settings.Value);

        if (savedSettings is not null)
        {
            scope.ServiceProvider
                .GetRequiredService<
                    ResilienceSimulationService>()
                .Configure(
                    savedSettings.MaxAttempts,
                    savedSettings.RetryDelay,
                    savedSettings.CircuitThreshold,
                    savedSettings.CircuitDuration,
                    savedSettings.DlqEnabled);
        }
    }
}

if (serviceBusConfigured)
{
    try
    {
        await ServiceBusEntityProvisioner.ProvisionAsync(
            builder.Configuration, app.Logger, app.Lifetime.ApplicationStopping);
    }
    catch (Exception exception)
    {
        app.Logger.LogCritical(exception,
            "Service Bus entity provisioning failed. The application will not start, and pending events will not be published.");
        Environment.ExitCode = 1;
        await app.DisposeAsync();
        return;
    }
}


// ==========================================================
// Run Application
// ==========================================================

app.Run();

public partial class Program { }