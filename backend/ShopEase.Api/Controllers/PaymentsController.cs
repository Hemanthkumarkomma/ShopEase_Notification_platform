using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using ShopEase.Api.Data;
using ShopEase.Api.Messaging;

namespace ShopEase.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/payments")]
public sealed class PaymentsController(
    ShopEaseDbContext db,
    EventQueueService events,
    ResilienceSimulationService simulation,
    IConfiguration configuration,
    ILogger<PaymentsController> logger) : ControllerBase
{
    [HttpPost]
    public async Task<ActionResult<PaymentResponse>> Pay(
        PaymentRequest request,
        [FromHeader(Name = "Idempotency-Key")] string? idempotencyKey,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(idempotencyKey) || idempotencyKey.Length > 128)
            return BadRequest(new { message = "A valid Idempotency-Key header is required." });
        var userId = CurrentUserId();
        var existing = await db.PaymentTransactions.AsNoTracking()
            .SingleOrDefaultAsync(x => x.UserId == userId && x.IdempotencyKey == idempotencyKey, cancellationToken);
        if (existing is not null) return Ok(ToResponse(existing));

        var order = await db.Orders.SingleOrDefaultAsync(x => x.Id == request.OrderId && x.UserId == userId, cancellationToken);
        if (order is null) return NotFound(new { message = "Order not found." });
        if (order.PaymentStatus == "Success") return Conflict(new { message = "This order has already been paid." });

        var scenario = request.Scenario.Trim().ToLowerInvariant();
        var timeoutSeconds = Math.Clamp(configuration.GetValue("Resilience:TimeoutSeconds", 10), 1, 120);
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(timeoutSeconds));
        if (scenario == "timeout")
        {
            try { await Task.Delay(TimeSpan.FromSeconds(timeoutSeconds), timeout.Token); }
            catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested) { }
        }

        var status = scenario switch
        {
            "failure" => "Failed",
            "timeout" => "Timeout",
            "gateway" => "GatewayUnavailable",
            "success" when simulation.GatewayFailure => "GatewayUnavailable",
            "success" => "Success",
            _ => "Failed"
        };
        var failure = status == "Success" ? null : status switch
        {
            "Timeout" => "Payment gateway request timed out.",
            "GatewayUnavailable" => "Payment gateway is unavailable.",
            _ => "Payment was declined."
        };

        var transaction = new PaymentTransaction
        {
            OrderId = order.Id,
            UserId = userId,
            IdempotencyKey = idempotencyKey,
            Method = request.Method,
            Status = status,
            Amount = order.Total,
            FailureReason = failure
        };
        db.PaymentTransactions.Add(transaction);
        db.IdempotencyRecords.Add(new IdempotencyRecord
        {
            UserId = userId,
            Scope = "payment",
            Key = Hash(idempotencyKey),
            ResourceId = transaction.Id
        });
        order.PaymentStatus = status;
        order.Status = status == "Success" ? "Confirmed" : "PaymentFailed";
        order.UpdatedAt = DateTimeOffset.UtcNow;

        try { await db.SaveChangesAsync(cancellationToken); }
        catch (DbUpdateException exception)
        {
            db.ChangeTracker.Clear();
            var duplicate = await db.PaymentTransactions.AsNoTracking()
                .SingleOrDefaultAsync(x => x.UserId == userId && x.IdempotencyKey == idempotencyKey, cancellationToken);
            if (duplicate is not null) return Ok(ToResponse(duplicate));
            logger.LogError(exception, "Payment persistence failed for OrderId={OrderId}", order.Id);
            throw;
        }

        var eventType = status == "Success" ? "PaymentSuccess" : status == "Timeout" ? "PaymentTimeout" : "PaymentFailure";
        await events.CreateAsync(userId, eventType,
            new { orderId = order.Id, paymentId = transaction.Id, amount = transaction.Amount, message = failure ?? $"Your payment of ₹{transaction.Amount:N0} was successful." },
            HttpContext.TraceIdentifier, cancellationToken);
        return Ok(ToResponse(transaction));
    }

    [HttpGet("{id:guid}")]
    public async Task<ActionResult<PaymentResponse>> Get(Guid id, CancellationToken cancellationToken)
    {
        var transaction = await db.PaymentTransactions.AsNoTracking()
            .SingleOrDefaultAsync(x => x.Id == id && x.UserId == CurrentUserId(), cancellationToken);
        return transaction is null ? NotFound() : Ok(ToResponse(transaction));
    }

    [HttpPost("{id:guid}/retry")]
    public async Task<ActionResult<PaymentResponse>> Retry(
        Guid id,
        [FromHeader(Name = "Idempotency-Key")] string? idempotencyKey,
        CancellationToken cancellationToken)
    {
        var transaction = await db.PaymentTransactions.AsNoTracking()
            .SingleOrDefaultAsync(x => x.Id == id && x.UserId == CurrentUserId(), cancellationToken);
        if (transaction is null) return NotFound();
        if (string.IsNullOrWhiteSpace(idempotencyKey)) return BadRequest(new { message = "A new Idempotency-Key header is required." });
        return await Pay(new PaymentRequest(transaction.OrderId, transaction.Method), idempotencyKey, cancellationToken);
    }

    private Guid CurrentUserId() =>
        Guid.TryParse(User.FindFirstValue("userId") ?? User.FindFirstValue(ClaimTypes.NameIdentifier), out var id)
            ? id
            : throw new UnauthorizedAccessException("The access token does not contain a valid user ID.");

    private static string Hash(string value) => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(value)));
    private static PaymentResponse ToResponse(PaymentTransaction x) =>
        new(x.Id, x.OrderId, x.Amount, x.Method, x.Status, x.CreatedAt, x.FailureReason);
}

public sealed record PaymentRequest(
    [param: System.ComponentModel.DataAnnotations.Required] Guid OrderId,
    [param: System.ComponentModel.DataAnnotations.Required, System.ComponentModel.DataAnnotations.StringLength(32)] string Method,
    string Scenario = "success");
public sealed record PaymentResponse(Guid Id, Guid OrderId, decimal Amount, string Method, string Status,
    DateTimeOffset CreatedAt, string? FailureReason);
