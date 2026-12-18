import { Component, Input, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { AsyncPipe, CurrencyPipe, DatePipe, NgFor, NgIf, SlicePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { switchMap } from 'rxjs';
import { AuthService, NotificationService, OrderService, SignalRService, ToastService } from '../core/services';
import { Order } from '../core/models';

@Component({
  standalone: true, imports: [NgIf, NgFor, FormsModule, CurrencyPipe, DatePipe, RouterLink, LucideAngularModule],
  template: `
    <div class="page"><div class="page-heading"><div><span class="eyebrow">YOUR PURCHASES</span><h1>My Orders</h1><p>Keep track of all your orders in one place.</p></div><a routerLink="/products" class="btn secondary">Continue shopping <lucide-icon name="arrow-right" size="16" /></a></div>
      <div class="card table-card"><div class="table-toolbar"><div class="search-field"><lucide-icon name="search" size="18" /><input [(ngModel)]="query" placeholder="Search order ID" aria-label="Search orders"></div><select [(ngModel)]="filter" aria-label="Filter orders"><option value="">All statuses</option><option>Processing</option><option>Confirmed</option><option>Shipped</option><option>Failed</option></select></div>
        <div class="table-scroll"><table><thead><tr><th>ORDER ID</th><th>DATE</th><th>AMOUNT</th><th>PAYMENT</th><th>ORDER STATUS</th><th>NOTIFICATION</th><th>ACTION</th></tr></thead><tbody><tr *ngFor="let order of filtered"><td><strong>{{order.id}}</strong></td><td>{{order.date | date:'MMM d, y'}}</td><td>{{order.amount | currency:'INR':'symbol':'1.0-0'}}</td><td><span class="badge" [class]="order.paymentStatus.toLowerCase()">{{order.paymentStatus}}</span></td><td><span class="badge" [class]="order.status.toLowerCase()">{{order.status}}</span></td><td>{{order.notificationStatus}}</td><td><a [routerLink]="['/orders',order.id]">View Details →</a></td></tr></tbody></table></div>
        <div class="empty compact" *ngIf="!filtered.length">No orders match your filters.</div>
      </div>
    </div>`
})
export class OrdersComponent {
  private readonly orders = inject(OrderService); query = ''; filter = '';
  constructor() { this.orders.load(); }
  get filtered(): Order[] { return this.orders.orders.filter(o => o.id.toLowerCase().includes(this.query.toLowerCase()) && (!this.filter || o.status === this.filter)); }
}

@Component({
  selector: 'app-order-timeline', standalone: true, imports: [NgFor, LucideAngularModule],
  template: `<div class="timeline"><div class="timeline-step" *ngFor="let step of steps; let i = index" [class.complete]="i < current" [class.current]="i === current"><span class="timeline-dot"><lucide-icon [name]="i < current ? 'check' : 'circle'" size="14" /></span><div><strong>{{step}}</strong><small>{{i < current ? 'Completed' : i === current ? 'In progress' : 'Pending'}}</small></div></div></div>`
})
export class OrderTimelineComponent {
  @Input() status = 'Processing';
  readonly steps = ['Order Placed', 'Payment Successful', 'Order Confirmed', 'Shipped', 'Delivered'];
  get current(): number { return this.status === 'Delivered' ? 4 : this.status === 'Shipped' ? 3 : this.status === 'Confirmed' ? 2 : 0; }
}

@Component({
  standalone: true, imports: [NgIf, DatePipe, CurrencyPipe, RouterLink, LucideAngularModule, OrderTimelineComponent],
  template: `
    <div class="page narrow-page"><div class="page-heading"><div><span class="eyebrow">YOUR ORDER</span><h1>Order Tracking</h1><p>Follow your order from checkout to your door.</p></div><a routerLink="/orders">← Back to orders</a></div>
      <section class="card tracking-card" *ngIf="order; else missing"><div class="tracking-title"><div><span class="badge shipped">Order #{{order.id}}</span><p>Placed on: {{order.date | date:'d MMM y, h:mm a'}}</p></div><span class="badge" [class]="order.status.toLowerCase()">{{order.status}}</span></div>
        <div class="tracking-body"><app-order-timeline [status]="order.status" /><div class="tracking-art"><div class="truck-illustration"><lucide-icon name="truck" size="105" strokeWidth="1.1" /></div><h3>On its way to you</h3><p>We’ll keep you informed at every step.</p><div class="order-detail"><span>Order total</span><strong>{{order.amount | currency:'INR':'symbol':'1.0-0'}}</strong></div><a class="btn secondary" routerLink="/orders">View Order Details</a></div></div>
        <p *ngIf="order.paymentStatus === 'Failed'" class="form-error">Payment failed. Please return to your orders to review its status.</p>
      </section>
      <ng-template #missing><div class="card empty"><h2>Order not found</h2><p>We could not find that order.</p><a routerLink="/orders" class="btn secondary">View orders</a></div></ng-template>
    </div>`
})
export class OrderTrackingComponent {
  private readonly route = inject(ActivatedRoute); private readonly orders = inject(OrderService);
  constructor() { this.orders.load(); }
  get order(): Order | undefined { return this.orders.find(this.route.snapshot.paramMap.get('id') || ''); }
}

@Component({
  standalone: true, imports: [NgIf, NgFor, AsyncPipe, DatePipe, SlicePipe, LucideAngularModule],
  template: `
    <div class="page narrow-page"><div class="page-heading"><div><span class="eyebrow">STAY IN THE LOOP</span><h1>Notifications</h1><p>Updates about your orders and account, all in one place.</p></div><button class="btn secondary" (click)="notifications.markAllRead()">Mark all as read</button></div>
      <div class="connection"><span class="status-dot" [class.offline]="(signalr.state$ | async) !== 'Connected'"></span> SignalR {{signalr.state$ | async}} <button *ngIf="(signalr.state$ | async) === 'Disconnected' || (signalr.state$ | async) === 'Failed'" class="link-button" (click)="reconnect()">Reconnect</button></div>
      <div class="tabs"><button *ngFor="let tab of tabs" [class.active]="filter === tab" (click)="filter = tab; limit = 5">{{tab}}</button></div>
      <div class="notification-list"><article class="card notification-card" *ngFor="let item of filtered | slice:0:limit" [class.unread]="!item.read">
        <span class="round-icon" [class.red]="item.status === 'Failed'" [class.purple]="item.category === 'System'" [class.blue]="item.category === 'Orders'"><lucide-icon [name]="item.status === 'Failed' ? 'x-circle' : item.category === 'Orders' ? 'truck' : item.category === 'System' ? 'gift' : 'check'" size="20" /></span>
        <div class="notification-copy"><div class="notification-title"><h3>{{item.title}}</h3><time>{{item.timestamp | date:'MMM d, h:mm a'}}</time></div><p>{{item.message}}</p><div class="notification-meta"><span>{{item.category}} · {{item.status}}</span><span *ngIf="!item.read" class="unread-label">Unread</span></div></div>
        <button *ngIf="!item.read" class="link-button" (click)="notifications.markRead(item.id)">Mark as read</button>
      </article></div>
      <div *ngIf="!filtered.length" class="card empty compact">No notifications in this category.</div>
      <button *ngIf="limit < filtered.length" class="btn secondary load-more" (click)="limit = limit + 5"><lucide-icon name="arrow-down" size="16" /> Load More</button>
    </div>`
})
export class NotificationsComponent {
  readonly notifications = inject(NotificationService); readonly signalr = inject(SignalRService);
  readonly tabs = ['All', 'Payment', 'Orders', 'System']; filter = 'All'; limit = 5;
  get filtered() { return this.notifications.notifications.filter(n => this.filter === 'All' || n.category === this.filter); }
  reconnect(): void { void this.signalr.reconnect(); }
}

@Component({
  standalone: true, imports: [NgIf, NgFor, FormsModule, LucideAngularModule],
  template: `
    <div class="page narrow-page"><div class="page-heading"><div><span class="eyebrow">ACCOUNT SETTINGS</span><h1>My Profile</h1><p>Manage your personal information and preferences.</p></div></div>
      <div class="profile-layout"><section class="card profile-card"><div class="profile-header"><span class="profile-avatar">{{name.charAt(0) || 'U'}}</span><div><h2>{{name}}</h2><p>{{email}}</p><span class="badge successful">Active account</span></div></div>
        <h3>Personal information</h3><div class="form-grid"><div><label for="profile-name">Full Name</label><input id="profile-name" [(ngModel)]="name"></div><div><label for="profile-email">Email Address</label><input id="profile-email" [(ngModel)]="email" type="email"></div><div><label for="profile-phone">Phone Number</label><input id="profile-phone" [(ngModel)]="phone" type="tel"></div></div>
        <p *ngIf="error" class="form-error">{{error}}</p><button class="btn primary" (click)="save()">Save Changes</button><button class="btn text-danger" (click)="logout()"><lucide-icon name="log-out" size="17" /> Logout</button>
      </section><section class="card preferences"><h2>Notification preferences</h2><p>Choose which updates you receive.</p><label *ngFor="let preference of preferences" class="preference"><span><strong>{{preference.label}}</strong><small>{{preference.description}}</small></span><input type="checkbox" class="switch" [(ngModel)]="preference.enabled"></label></section></div>
    </div>`
})
export class ProfileComponent {
  private readonly auth = inject(AuthService); private readonly toast = inject(ToastService); private readonly router = inject(Router); private readonly notifications = inject(NotificationService);
  name = this.auth.user?.name || ''; email = this.auth.user?.email || ''; phone = this.auth.user?.phone || ''; error = '';
  preferences = this.notifications.preferences.map(preference => ({ ...preference }));
  constructor() {
    this.notifications.preferences$.pipe(takeUntilDestroyed()).subscribe(preferences => this.preferences = preferences);
    this.notifications.loadPreferences();
  }
  save(): void {
    if (!this.name.trim() || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(this.email)) { this.error = 'Enter a name and a valid email address.'; return; }
    this.notifications.preferences.forEach((preference, index) => preference.enabled = this.preferences[index].enabled);
    const user = this.auth.user;
    if (!user) return;
    this.auth.updateProfile({ ...user, name: this.name, email: this.email, phone: this.phone }).pipe(
      switchMap(() => this.notifications.savePreferences())
    ).subscribe({
      next: () => { this.auth.update({ ...user, name: this.name, email: this.email, phone: this.phone }); this.error = ''; this.toast.show('Profile changes saved.', 'success'); },
      error: () => { this.error = 'Unable to save profile changes. Please try again.'; }
    });
  }
  logout(): void { this.auth.logout(); void this.router.navigate(['/login']); }
}
