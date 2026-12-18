using Microsoft.AspNetCore.Cors.Infrastructure;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;
using ShopEase.Api;
using Xunit;

namespace ShopEase.Api.Tests.Authentication;

public sealed class CorsPolicyTests
{
    [Theory]
    [InlineData("/api/auth/register")]
    [InlineData("/api/auth/login")]
    public void Allows_angular_preflight_without_authentication(string path)
    {
        var context = new DefaultHttpContext();
        context.Request.Path = path;
        context.Request.Method = HttpMethods.Options;
        context.Request.Headers.Origin = "http://localhost:4200";
        context.Request.Headers.AccessControlRequestMethod = "POST";
        context.Request.Headers.AccessControlRequestHeaders = "content-type,authorization";
        var service = new CorsService(Options.Create(new CorsOptions()), NullLoggerFactory.Instance);
        var policy = AngularCors.CreatePolicy(new ConfigurationBuilder().Build(), true);

        var result = service.EvaluatePolicy(context, policy);
        service.ApplyResult(result, context.Response);

        Assert.True(result.IsOriginAllowed);
        Assert.Equal("http://localhost:4200", context.Response.Headers.AccessControlAllowOrigin.ToString());
        Assert.Contains("POST", context.Response.Headers.AccessControlAllowMethods.ToString());
        Assert.Contains("content-type", context.Response.Headers.AccessControlAllowHeaders.ToString());
        Assert.Contains("authorization", context.Response.Headers.AccessControlAllowHeaders.ToString());
    }

    [Fact]
    public void Rejects_unconfigured_origins_and_preserves_development_origin()
    {
        var configuration = new ConfigurationBuilder().AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Cors:Origins:0"] = "https://configured.example"
        }).Build();
        var policy = AngularCors.CreatePolicy(configuration, true);
        var service = new CorsService(Options.Create(new CorsOptions()), NullLoggerFactory.Instance);
        var context = new DefaultHttpContext();
        context.Request.Headers.Origin = "https://untrusted.example";

        Assert.False(service.EvaluatePolicy(context, policy).IsOriginAllowed);
        context.Request.Headers.Origin = "http://localhost:4200";
        Assert.True(service.EvaluatePolicy(context, policy).IsOriginAllowed);
        context.Request.Headers.Origin = "https://configured.example";
        Assert.True(service.EvaluatePolicy(context, policy).IsOriginAllowed);
    }
}
