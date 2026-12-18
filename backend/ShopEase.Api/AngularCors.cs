using Microsoft.AspNetCore.Cors.Infrastructure;

namespace ShopEase.Api;

public static class AngularCors
{
    public const string PolicyName = "AllowAngularClient";

    public static CorsPolicy CreatePolicy(IConfiguration configuration, bool isDevelopment)
    {
        var origins = configuration.GetSection("Cors:Origins").Get<string[]>() ?? ["http://localhost:4200"];
        if (isDevelopment && !origins.Contains("http://localhost:4200", StringComparer.OrdinalIgnoreCase))
            origins = [.. origins, "http://localhost:4200"];

        return new CorsPolicyBuilder()
            .WithOrigins(origins)
            .AllowAnyHeader()
            .AllowAnyMethod()
            .AllowCredentials()
            .Build();
    }
}
