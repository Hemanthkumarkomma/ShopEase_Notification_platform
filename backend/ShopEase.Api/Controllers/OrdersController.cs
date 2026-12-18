using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using ShopEase.Api.Data;
using ShopEase.Api.Messaging;

namespace ShopEase.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/orders")]
public sealed class OrdersController(ShopEaseDbContext db, EventQueueService events) : ControllerBase
{
    [HttpPost]
    public async Task<ActionResult<OrderResponse>> Create(CancellationToken cancellationToken)
    {
        var userId = CurrentUserId();
        var cart = await db.CartItems.Include(x => x.Product).Where(x => x.UserId == userId).ToListAsync(cancellationToken);
        if (cart.Count == 0) return BadRequest(new { message = "Your cart is empty." });

        var subtotal = cart.Sum(x => x.Product.Price * x.Quantity);
        var delivery = subtotal == 0 || subtotal >= 1000 ? 0 : 99;
        var order = new Order
        {
            UserId = userId,
            Subtotal = subtotal,
            Delivery = delivery,
            Total = subtotal + delivery,
            Status = "Pending",
            Items = cart.Select(x => new OrderItem
            {
                ProductId = x.ProductId,
                ProductName = x.Product.Name,
                UnitPrice = x.Product.Price,
                Quantity = x.Quantity
            }).ToList()
        };
        db.Orders.Add(order);
        db.CartItems.RemoveRange(cart);
        await db.SaveChangesAsync(cancellationToken);
        await events.CreateAsync(userId, "OrderCreated", new { orderId = order.Id, message = $"Order {order.Id} was placed." },
            HttpContext.TraceIdentifier, cancellationToken);
        return CreatedAtAction(nameof(Get), new { id = order.Id }, ToResponse(order));
    }

    [HttpGet]
    public async Task<ActionResult<IReadOnlyList<OrderResponse>>> GetAll(CancellationToken cancellationToken)
    {
        var orders = await db.Orders.AsNoTracking().Include(x => x.Items)
            .Where(x => x.UserId == CurrentUserId()).OrderByDescending(x => x.CreatedAt).ToListAsync(cancellationToken);
        return Ok(orders.Select(ToResponse).ToArray());
    }

    [HttpGet("{id:guid}")]
    public async Task<ActionResult<OrderResponse>> Get(Guid id, CancellationToken cancellationToken)
    {
        var order = await db.Orders.AsNoTracking().Include(x => x.Items)
            .SingleOrDefaultAsync(x => x.Id == id && x.UserId == CurrentUserId(), cancellationToken);
        return order is null ? NotFound() : Ok(ToResponse(order));
    }

    private Guid CurrentUserId() =>
        Guid.TryParse(User.FindFirstValue("userId") ?? User.FindFirstValue(ClaimTypes.NameIdentifier), out var id)
            ? id
            : throw new UnauthorizedAccessException("The access token does not contain a valid user ID.");

    private static OrderResponse ToResponse(Order order) => new(order.Id, order.CreatedAt, order.Subtotal, order.Delivery,
        order.Total, order.PaymentStatus, order.Status,
        order.Items.Select(x => new OrderLineResponse(x.ProductId, x.ProductName, x.UnitPrice, x.Quantity)).ToArray());
}

public sealed record OrderLineResponse(Guid ProductId, string ProductName, decimal UnitPrice, int Quantity);
public sealed record OrderResponse(Guid Id, DateTimeOffset CreatedAt, decimal Subtotal, decimal Delivery, decimal Total,
    string PaymentStatus, string Status, IReadOnlyList<OrderLineResponse> Items);
