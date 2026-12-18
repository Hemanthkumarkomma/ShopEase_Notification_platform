using System.Security.Claims;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using ShopEase.Api.Data;

namespace ShopEase.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/cart")]
public sealed class CartController(ShopEaseDbContext db) : ControllerBase
{
    [HttpGet]
    public async Task<ActionResult<CartResponse>> Get(CancellationToken cancellationToken)
    {
        var items = await db.CartItems.AsNoTracking().Include(x => x.Product)
            .Where(x => x.UserId == CurrentUserId()).ToListAsync(cancellationToken);
        return Ok(ToResponse(items));
    }

    [HttpPost("items")]
    public async Task<ActionResult<CartResponse>> Add(CartItemRequest request, CancellationToken cancellationToken)
    {
        var userId = CurrentUserId();
        var product = await db.Products.SingleOrDefaultAsync(x => x.Id == request.ProductId && x.Active, cancellationToken);
        if (product is null) return NotFound(new { message = "Product not found." });
        if (!await db.Carts.AnyAsync(x => x.UserId == userId, cancellationToken))
            db.Carts.Add(new Cart { UserId = userId });
        var item = await db.CartItems.SingleOrDefaultAsync(x => x.UserId == userId && x.ProductId == product.Id, cancellationToken);
        if (item is null)
            db.CartItems.Add(new CartItem { UserId = userId, ProductId = product.Id, Quantity = request.Quantity });
        else
            item.Quantity = checked(item.Quantity + request.Quantity);
        var cart = await db.Carts.SingleOrDefaultAsync(x => x.UserId == userId, cancellationToken);
        if (cart is not null) cart.UpdatedAt = DateTimeOffset.UtcNow;
        await db.SaveChangesAsync(cancellationToken);
        return Ok(await GetCartAsync(userId, cancellationToken));
    }

    [HttpPut("items/{id:guid}")]
    public async Task<ActionResult<CartResponse>> Update(Guid id, CartItemUpdateRequest request, CancellationToken cancellationToken)
    {
        var item = await db.CartItems.SingleOrDefaultAsync(x => x.Id == id && x.UserId == CurrentUserId(), cancellationToken);
        if (item is null) return NotFound();
        item.Quantity = request.Quantity;
        await db.SaveChangesAsync(cancellationToken);
        return Ok(await GetCartAsync(item.UserId, cancellationToken));
    }

    [HttpDelete("items/{id:guid}")]
    public async Task<ActionResult<CartResponse>> Remove(Guid id, CancellationToken cancellationToken)
    {
        var item = await db.CartItems.SingleOrDefaultAsync(x => x.Id == id && x.UserId == CurrentUserId(), cancellationToken);
        if (item is null) return NotFound();
        var userId = item.UserId;
        db.CartItems.Remove(item);
        await db.SaveChangesAsync(cancellationToken);
        return Ok(await GetCartAsync(userId, cancellationToken));
    }

    [HttpDelete]
    public async Task<IActionResult> Clear(CancellationToken cancellationToken)
    {
        await db.CartItems.Where(x => x.UserId == CurrentUserId()).ExecuteDeleteAsync(cancellationToken);
        return NoContent();
    }

    private async Task<CartResponse> GetCartAsync(Guid userId, CancellationToken cancellationToken) =>
        ToResponse(await db.CartItems.AsNoTracking().Include(x => x.Product)
            .Where(x => x.UserId == userId).ToListAsync(cancellationToken));

    private static CartResponse ToResponse(List<CartItem> items)
    {
        var subtotal = items.Sum(x => x.Product.Price * x.Quantity);
        var delivery = subtotal == 0 || subtotal >= 1000 ? 0 : 99;
        return new CartResponse(items.Select(x => new CartItemResponse(x.Id, x.Product.Id, x.Product.Name, x.Product.Price,
            x.Product.Icon, x.Product.Color, x.Quantity)).ToArray(), subtotal, delivery, subtotal + delivery);
    }

    private Guid CurrentUserId() =>
        Guid.TryParse(User.FindFirstValue("userId") ?? User.FindFirstValue(ClaimTypes.NameIdentifier), out var id)
            ? id
            : throw new UnauthorizedAccessException("The access token does not contain a valid user ID.");
}

public sealed record CartItemRequest(
    [param: System.ComponentModel.DataAnnotations.Required] Guid ProductId,
    [param: System.ComponentModel.DataAnnotations.Range(1, 50)] int Quantity = 1);
public sealed record CartItemUpdateRequest([param: System.ComponentModel.DataAnnotations.Range(1, 50)] int Quantity);
public sealed record CartItemResponse(Guid Id, Guid ProductId, string Name, decimal Price, string Icon, string Color, int Quantity);
public sealed record CartResponse(IReadOnlyList<CartItemResponse> Items, decimal Subtotal, decimal Delivery, decimal Total);
