using Microsoft.AspNetCore.Mvc;
using ShopEase.Api.Authentication;

namespace ShopEase.Api.Middleware;

public sealed class ExceptionHandlingMiddleware(RequestDelegate next, ILogger<ExceptionHandlingMiddleware> logger, IWebHostEnvironment environment)
{
    public async Task InvokeAsync(HttpContext context)
    {
        try
        {
            await next(context);
        }
        catch (ConflictException exception)
        {
            await WriteError(context, StatusCodes.Status409Conflict, "Conflict", exception.Message);
        }
        catch (ForbiddenException exception)
        {
            await WriteError(context, StatusCodes.Status403Forbidden, "Forbidden", exception.Message);
        }
        catch (KeyNotFoundException exception)
        {
            await WriteError(context, StatusCodes.Status404NotFound, "Not Found", exception.Message);
        }
        catch (ArgumentException exception)
        {
            await WriteError(context, StatusCodes.Status400BadRequest, "Bad Request", exception.Message);
        }
        catch (Exception exception)
        {
            logger.LogError(exception, "Unhandled request failure. CorrelationId={CorrelationId}", context.TraceIdentifier);
            await WriteError(context, StatusCodes.Status500InternalServerError, "Internal Server Error",
                environment.IsDevelopment() ? exception.Message : "An unexpected error occurred.");
        }
    }

    private static async Task WriteError(HttpContext context, int status, string title, string detail)
    {
        if (context.Response.HasStarted) return;
        context.Response.Clear();
        context.Response.StatusCode = status;
        await context.Response.WriteAsJsonAsync(new ProblemDetails
        {
            Status = status,
            Title = title,
            Detail = detail,
            Extensions = { ["correlationId"] = context.TraceIdentifier }
        });
    }
}
