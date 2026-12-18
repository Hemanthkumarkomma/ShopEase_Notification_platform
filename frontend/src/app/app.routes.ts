import { inject } from '@angular/core';
import { CanActivateFn, Router, Routes } from '@angular/router';
import { AuthService } from './core/services';

const authGuard: CanActivateFn = () => {
  const auth = inject(AuthService); const router = inject(Router);
  if (!auth.isAuthenticated) return router.createUrlTree(['/login']);
  return auth.user?.role === 'customer' ? true : router.createUrlTree([auth.user?.role === 'admin' ? '/admin/dashboard' : '/login']);
};
const adminGuard: CanActivateFn = () => {
  const auth = inject(AuthService); const router = inject(Router);
  if (!auth.isAuthenticated) return router.createUrlTree(['/admin/login']);
  return auth.user?.role === 'admin' ? true : router.createUrlTree([auth.user ? '/home' : '/admin/login']);
};

export const routes: Routes = [
  { path: 'login', loadComponent: () => import('./customer/auth').then(m => m.LoginComponent) },
  { path: 'register', loadComponent: () => import('./customer/auth').then(m => m.RegisterComponent) },
  { path: 'admin/login', loadComponent: () => import('./customer/auth').then(m => m.LoginComponent), data: { admin: true } },
  {
    path: '', canActivate: [authGuard], loadComponent: () => import('./shared/layout').then(m => m.CustomerLayoutComponent),
    children: [
      { path: 'home', loadComponent: () => import('./customer/shop').then(m => m.ProductsComponent) },
      { path: 'products', loadComponent: () => import('./customer/shop').then(m => m.ProductsComponent) },
      { path: 'cart', loadComponent: () => import('./customer/shop').then(m => m.CartComponent) },
      { path: 'payment', loadComponent: () => import('./customer/shop').then(m => m.PaymentComponent) },
      { path: 'orders', loadComponent: () => import('./customer/account').then(m => m.OrdersComponent) },
      { path: 'orders/:id', loadComponent: () => import('./customer/account').then(m => m.OrderTrackingComponent) },
      { path: 'notifications', loadComponent: () => import('./customer/account').then(m => m.NotificationsComponent) },
      { path: 'profile', loadComponent: () => import('./customer/account').then(m => m.ProfileComponent) }
    ]
  },
  {
    path: 'admin', canActivate: [adminGuard], loadComponent: () => import('./shared/layout').then(m => m.AdminLayoutComponent),
    children: [
      { path: 'dashboard', loadComponent: () => import('./admin/pages').then(m => m.DashboardComponent) },
      { path: 'events', loadComponent: () => import('./admin/pages').then(m => m.EventsComponent) },
      { path: 'monitoring', loadComponent: () => import('./admin/pages').then(m => m.MonitoringComponent) },
      { path: 'retry-details', loadComponent: () => import('./admin/pages').then(m => m.RetryDetailsComponent) },
      { path: 'settings', loadComponent: () => import('./admin/pages').then(m => m.SettingsComponent) }
    ]
  },
  { path: '**', redirectTo: 'login' }
];
