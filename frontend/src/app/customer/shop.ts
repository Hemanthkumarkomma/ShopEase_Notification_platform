import { Component, inject } from '@angular/core';
import { AsyncPipe, CurrencyPipe, NgFor, NgIf } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { CartService, OrderService, PaymentService, ProductService, ToastService } from '../core/services';
import { Order, Product } from '../core/models';
import { environment } from '../../environments/environment';

@Component({
  standalone: true, imports: [NgIf, NgFor, CurrencyPipe, RouterLink, LucideAngularModule],
  template: `
    <div class="page">
      <section class="shop-hero"><div><span class="eyebrow">BEST DEALS <span>•</span> GREAT QUALITY</span><h1>Discover amazing<br><span>products.</span></h1><p>Shop the latest and best products at unbeatable prices.</p><a class="btn primary" href="#products">Shop Now <lucide-icon name="arrow-right" size="17" /></a></div><div class="hero-art" aria-hidden="true"><div class="hero-circle"></div><lucide-icon name="shopping-cart" size="120" /><span class="hero-tag"><lucide-icon name="shopping-bag" size="35" /></span></div></section>
      <div class="section-header" id="products"><div><span class="eyebrow">CURATED FOR YOU</span><h2>Our Products</h2><p *ngIf="query">Search results for “{{query}}”</p></div><a routerLink="/products">View All <span>→</span></a></div>
      <div class="product-grid">
        <article class="card product-card" *ngFor="let product of filteredProducts; trackBy: trackProduct">
          <div class="product-visual" [style.background]="product.color"><span class="stock">In Stock</span><img *ngIf="productImage(product) as image; else productIcon" [src]="image" [alt]="product.name" loading="lazy"><ng-template #productIcon><lucide-icon [name]="product.icon" size="76" strokeWidth="1.25" /></ng-template></div>
          <div class="product-body"><div class="product-category">EVERYDAY ESSENTIALS</div><h3>{{product.name}}</h3><div class="product-price">{{product.price | currency:'INR':'symbol':'1.0-0'}}</div><div class="rating">★★★★★ <span>4.8 (120)</span></div><button class="btn primary full" (click)="add(product)"><lucide-icon name="shopping-cart" size="16" /> Add to Cart</button></div>
        </article>
      </div>
      <div class="empty" *ngIf="loaded && !filteredProducts.length"><lucide-icon name="search" size="34" /><h3>No products found</h3><p>Try a different search term.</p><a routerLink="/products" class="btn secondary">View all products</a></div>
    </div>`
})
export class ProductsComponent {
  private readonly products = inject(ProductService); private readonly route = inject(ActivatedRoute);
  private readonly cart = inject(CartService); private readonly toast = inject(ToastService);
  all: Product[] = []; query = ''; loaded = false;
  constructor() {
    this.products.getProducts().subscribe(products => { this.all = products; this.loaded = true; });
    this.route.queryParamMap.subscribe(params => this.query = params.get('q') || '');
  }
  get filteredProducts(): Product[] { return this.all.filter(p => p.name.toLowerCase().includes(this.query.toLowerCase())); }
  productImage(product: Product): string | undefined {
    const images: Record<string, string> = {
      smartphone: 'smartphone', laptop: 'laptop', headphones: 'headphones',
      footprints: 'shoes', watch: 'smartwatch', backpack: 'backpack'
    };
    const image = images[product.icon];
    return image ? `assets/products/${image}.png` : undefined;
  }
  add(product: Product): void { this.cart.add(product); this.toast.show(`${product.name} added to cart`, 'success'); }
  trackProduct(_index: number, product: Product): string { return product.id; }
}

@Component({
  standalone: true, imports: [NgIf, NgFor, AsyncPipe, CurrencyPipe, RouterLink, LucideAngularModule],
  template: `
    <div class="page"><div class="page-heading"><div><span class="eyebrow">YOUR SHOPPING BAG</span><h1>Your Cart</h1><p>Review your items before placing your order.</p></div><a routerLink="/products">Continue Shopping →</a></div>
      <div *ngIf="(cart.items$ | async)?.length; else emptyCart" class="cart-layout">
        <div class="card cart-list"><article class="cart-item" *ngFor="let item of cart.items">
          <div class="cart-image" [style.background]="item.product.color"><lucide-icon [name]="item.product.icon" size="44" strokeWidth="1.4" /></div>
          <div class="cart-name"><h3>{{item.product.name}}</h3><strong>{{item.product.price | currency:'INR':'symbol':'1.0-0'}}</strong><small>In stock · Ready to ship</small></div>
          <div class="quantity"><button aria-label="Decrease quantity" (click)="cart.change(item.product.id,-1)"><lucide-icon name="minus" size="16" /></button><span>{{item.quantity}}</span><button aria-label="Increase quantity" (click)="cart.change(item.product.id,1)"><lucide-icon name="plus" size="16" /></button></div>
          <button class="icon-button danger" [attr.aria-label]="'Remove ' + item.product.name" (click)="cart.remove(item.product.id)"><lucide-icon name="trash-2" size="18" /></button>
        </article></div>
        <aside class="card summary"><h2>Order Summary</h2><div class="summary-row"><span>Subtotal</span><strong>{{cart.subtotal | currency:'INR':'symbol':'1.0-0'}}</strong></div><div class="summary-row"><span>Delivery</span><strong>{{cart.delivery ? (cart.delivery | currency:'INR':'symbol':'1.0-0') : 'Free'}}</strong></div><div class="summary-row total"><span>Total</span><strong>{{cart.total | currency:'INR':'symbol':'1.0-0'}}</strong></div><button class="btn primary full" (click)="checkout()"><lucide-icon name="shopping-cart" size="17" /> Place Order</button><p class="secure"><lucide-icon name="shield-check" size="15" /> Secure checkout</p></aside>
      </div>
      <ng-template #emptyCart><div class="card empty"><lucide-icon name="shopping-cart" size="42" /><h2>Your cart is empty</h2><p>Find something you love and add it to your bag.</p><a routerLink="/products" class="btn primary">Explore products</a></div></ng-template>
    </div>`
})
export class CartComponent {
  readonly cart = inject(CartService); private readonly orders = inject(OrderService); private readonly router = inject(Router);
  checkout(): void {
    if (!this.cart.count) return;
    if (!environment.mock) {
      this.orders.createFromCart().subscribe(order => {
        void this.router.navigate(['/payment'], { queryParams: { orderId: order.id } });
      });
      return;
    }
    const order = this.orders.create(this.cart.total, this.cart.items.map(item => ({ ...item })));
    void this.router.navigate(['/payment'], { queryParams: { orderId: order.id } });
  }
}

@Component({
  standalone: true, imports: [NgIf, FormsModule, CurrencyPipe, RouterLink, LucideAngularModule],
  template: `
    <div class="page narrow-page"><div class="page-heading"><div><span class="eyebrow">SECURE CHECKOUT</span><h1>Payment</h1><p>Choose your payment method to complete your order.</p></div></div>
      <div *ngIf="order; else noOrder" class="payment-layout"><section class="card payment-card">
        <div class="payment-summary"><div><small>ORDER ID</small><strong>{{order.id}}</strong></div><div><small>AMOUNT TO PAY</small><strong>{{order.amount | currency:'INR':'symbol':'1.0-0'}}</strong></div><lucide-icon name="credit-card" size="48" /></div>
        <h3>Payment Method</h3><div class="radio-list"><label><input type="radio" name="method" [(ngModel)]="method" value="card"> Credit / Debit Card</label><label><input type="radio" name="method" [(ngModel)]="method" value="upi"> UPI</label><label><input type="radio" name="method" [(ngModel)]="method" value="bank"> Net Banking</label></div>
        <div class="demo-box"><h3>Test Mode <span>(For Demo)</span></h3><p>Select an outcome to simulate the payment gateway.</p><div class="radio-list"><label><input type="radio" name="result" [(ngModel)]="result" value="success"> Payment Success</label><label><input type="radio" name="result" [(ngModel)]="result" value="failure"> Payment Failure</label><label><input type="radio" name="result" [(ngModel)]="result" value="timeout"> Payment Timeout</label><label><input type="radio" name="result" [(ngModel)]="result" value="gateway"> Gateway Unavailable</label></div></div>
        <p *ngIf="message" [class]="success ? 'form-success' : 'form-error'" role="status">{{message}}</p>
        <button *ngIf="!success" class="btn primary full" (click)="pay()" [disabled]="loading"><lucide-icon name="lock-keyhole" size="17" /> {{loading ? 'Processing payment...' : 'Pay ' + (order.amount | currency:'INR':'symbol':'1.0-0')}}</button>
        <a *ngIf="success" class="btn primary full" [routerLink]="['/orders', order.id]">Track your order <lucide-icon name="arrow-right" size="17" /></a>
      </section><aside class="card payment-aside"><span class="round-icon large"><lucide-icon name="shield-check" size="30" /></span><h3>Safe & secure</h3><p>Your payment is simulated. No real payment details are collected.</p><hr><strong>Need help?</strong><p>Your order status and notifications are available in your account.</p></aside></div>
      <ng-template #noOrder><div class="card empty"><lucide-icon name="credit-card" size="38" /><h2>No order to pay for</h2><p>Start by adding products to your cart.</p><a routerLink="/products" class="btn primary">Browse products</a></div></ng-template>
    </div>`
})
export class PaymentComponent {
  private readonly route = inject(ActivatedRoute); private readonly orders = inject(OrderService);
  private readonly payments = inject(PaymentService); private readonly cart = inject(CartService); private readonly toast = inject(ToastService);
  constructor() { this.orders.load(); }
  get order(): Order | undefined { return this.orders.find(this.route.snapshot.queryParamMap.get('orderId') || ''); }
  method = 'card'; result: 'success' | 'failure' | 'timeout' | 'gateway' = 'success';
  loading = false; success = false; message = '';
  pay(): void {
    if (!this.order || this.loading) return;
    this.loading = true; this.message = '';
    const result = this.result;
    this.payments.pay(this.order, result, this.method).subscribe({
      next: message => { this.loading = false; this.message = message; this.success = message === 'Payment successful'; if (this.success) this.cart.clear(); this.toast.show(message, this.success ? 'success' : 'error'); },
      error: () => { this.loading = false; this.message = 'Unable to process payment. Please retry.'; }
    });
  }
}
