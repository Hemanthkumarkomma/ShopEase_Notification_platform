import { Component, Input, inject } from '@angular/core';
import { AsyncPipe, DatePipe, NgFor, NgIf, SlicePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { LucideAngularModule } from 'lucide-angular';
import { AuthService, CartService, NotificationService, SignalRService } from '../core/services';

@Component({
  selector: 'app-notification-center', standalone: true,
  imports: [NgIf, NgFor, AsyncPipe, SlicePipe, DatePipe, RouterLink, LucideAngularModule],
  template: `
    <div class="bell-wrap">
      <button class="top-icon" aria-label="Open notifications" [attr.aria-expanded]="open" (click)="open = !open">
        <lucide-icon name="bell" size="22" /><span *ngIf="notifications.unreadCount" class="count">{{notifications.unreadCount}}</span>
      </button>
      <section *ngIf="open" class="notification-popover" aria-label="Recent notifications">
        <div class="popover-heading"><strong>Notifications</strong><a [routerLink]="admin ? '/admin/events' : '/notifications'" (click)="open=false">{{admin ? 'View Events' : 'View All'}} <span>→</span></a></div>
        <div *ngFor="let item of (notifications.notifications$ | async | slice:0:4)" class="popover-item">
          <span class="round-icon" [class.red]="item.status === 'Failed'"><lucide-icon [name]="item.category === 'Orders' ? 'truck' : item.status === 'Failed' ? 'x-circle' : 'check'" size="17" /></span>
          <span><strong>{{item.title}}</strong><small>{{item.timestamp | date:'MMM d, h:mm a'}}</small></span>
        </div>
        <p *ngIf="!notifications.notifications.length" class="muted">No notifications yet.</p>
      </section>
    </div>`
})
export class NotificationCenterComponent {
  @Input() admin = false;
  readonly notifications = inject(NotificationService);
  open = false;
}

@Component({
  selector: 'app-navbar', standalone: true,
  imports: [NgIf, FormsModule, RouterLink, LucideAngularModule, NotificationCenterComponent],
  template: `
    <header class="topbar">
      <button class="top-icon mobile-menu" aria-label="Toggle navigation" (click)="toggle()"><lucide-icon name="menu" /></button>
      <a class="brand top-brand" [routerLink]="admin ? '/admin/dashboard' : '/home'"><span class="brand-mark"><lucide-icon name="shopping-bag" size="21" /></span> Shop<span>Ease</span><small *ngIf="admin">Admin Panel</small></a>
      <form *ngIf="!admin" class="top-search" (ngSubmit)="search()"><lucide-icon name="search" size="18" /><input name="search" [(ngModel)]="query" placeholder="Search products..." aria-label="Search products" /></form>
      <div class="top-actions">
        <a *ngIf="!admin" class="top-icon" routerLink="/cart" aria-label="View cart"><lucide-icon name="shopping-cart" size="21" /><span *ngIf="cart.count" class="count">{{cart.count}}</span></a>
        <app-notification-center [admin]="admin" />
        <a class="avatar" [routerLink]="admin ? '/admin/settings' : '/profile'" [attr.aria-label]="admin ? 'Admin settings' : 'Profile'">{{auth.user?.name?.charAt(0) || 'U'}}</a>
      </div>
    </header>`
})
export class NavbarComponent {
  @Input() admin = false;
  @Input() toggle: () => void = () => {};
  readonly auth = inject(AuthService); readonly cart = inject(CartService);
  private readonly router = inject(Router);
  query = '';
  search(): void { void this.router.navigate(['/products'], { queryParams: { q: this.query } }); }
}

@Component({
  selector: 'app-sidebar', standalone: true,
  imports: [NgFor, RouterLink, RouterLinkActive, LucideAngularModule],
  template: `
    <aside class="sidebar" [class.open]="open">
      <div class="side-label">{{admin ? 'MANAGEMENT' : 'MAIN MENU'}}</div>
      <nav aria-label="Main navigation">
        <a *ngFor="let link of links; trackBy: trackLink" [routerLink]="link.path" routerLinkActive="active" (click)="close()">
          <lucide-icon [name]="link.icon" size="19" /><span>{{link.label}}</span>
        </a>
        <button class="sidebar-link" (click)="logout()"><lucide-icon name="log-out" size="19" /><span>Logout</span></button>
      </nav>
      <div class="sidebar-promo"><div class="promo-icon"><lucide-icon [name]="admin ? 'shield-check' : 'shopping-bag'" size="35" /></div><strong>{{admin ? 'Built for resilience' : 'Shop smart.'}}<br>{{admin ? 'Made for you.' : 'Live better.'}}</strong><small>{{admin ? 'Monitor every event' : 'Everything you love, in one place'}}</small></div>
    </aside>`
})
export class SidebarComponent {
  @Input() admin = false;
  @Input() open = false;
  @Input() close: () => void = () => {};
  private readonly auth = inject(AuthService); private readonly router = inject(Router);
  trackLink(_index: number, link: { path: string }): string { return link.path; }
  get links(): { label: string; path: string; icon: string }[] {
    return this.admin ? [
      { label: 'Admin Dashboard', path: '/admin/dashboard', icon: 'layout-grid' }, { label: 'Events', path: '/admin/events', icon: 'list' },
      { label: 'Monitoring', path: '/admin/monitoring', icon: 'activity' }, { label: 'Settings', path: '/admin/settings', icon: 'settings' }
    ] : [
      { label: 'Home', path: '/home', icon: 'home' }, { label: 'Products', path: '/products', icon: 'layout-grid' },
      { label: 'Orders', path: '/orders', icon: 'package' }, { label: 'Notifications', path: '/notifications', icon: 'bell' },
      { label: 'Profile', path: '/profile', icon: 'user-round' }
    ];
  }
  logout(): void { this.auth.logout(); void this.router.navigate([this.admin ? '/admin/login' : '/login']); }
}

@Component({
  standalone: true, imports: [NavbarComponent, SidebarComponent, RouterOutlet],
  template: `<app-navbar [toggle]="toggle" /><div class="app-shell"><app-sidebar [open]="open" [close]="close" /><main class="content"><router-outlet /></main></div>`
})
export class CustomerLayoutComponent { open = false; toggle = () => this.open = !this.open; close = () => this.open = false; }

@Component({
  standalone: true, imports: [NavbarComponent, SidebarComponent, RouterOutlet],
  template: `<app-navbar [admin]="true" [toggle]="toggle" /><div class="app-shell"><app-sidebar [admin]="true" [open]="open" [close]="close" /><main class="content"><router-outlet /></main></div>`
})
export class AdminLayoutComponent { open = false; toggle = () => this.open = !this.open; close = () => this.open = false; }
