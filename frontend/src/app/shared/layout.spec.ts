import { Component, importProvidersFrom } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { Router, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { of } from 'rxjs';
import { Activity, ArrowRight, Bell, Check, CheckCircle2, Database, Home, LayoutGrid, List, LogOut, LucideAngularModule, Menu, Package, RotateCw, Search, Settings, ShieldCheck, ShoppingBag, ShoppingCart, Truck, UserRound, XCircle, Zap } from 'lucide-angular';
import { AdminService, AuthService, ProductService } from '../core/services';
import { routes } from '../app.routes';
import { SidebarComponent } from './layout';

@Component({ standalone: true, template: '<h1>Admin Dashboard</h1>' })
class TestDashboardComponent {}

describe('ShopEase routed layouts', () => {
  const user = { name: 'Test Customer', email: 'test@example.com', phone: '', role: 'customer' as 'customer' | 'admin' };

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [
      provideRouter(routes), provideHttpClient(),
      { provide: AuthService, useValue: { user, isAuthenticated: true } },
      { provide: ProductService, useValue: { getProducts: () => of([]) } },
      importProvidersFrom(LucideAngularModule.pick({
        Activity, ArrowRight, Bell, Check, CheckCircle2, Database, Home, LayoutGrid, List, LogOut, Menu, Package, RotateCw,
        Search, Settings, ShieldCheck, ShoppingBag, ShoppingCart, Truck, UserRound, XCircle, Zap
      }))
    ] });
    user.role = 'customer';
  });

  it('retains existing sidebar link elements across change detection for both account types', () => {
    const fixture = TestBed.createComponent(SidebarComponent);
    for (const admin of [false, true]) {
      fixture.componentRef.setInput('admin', admin);
      fixture.detectChanges();
      const before = Array.from(fixture.nativeElement.querySelectorAll('nav a'));
      fixture.detectChanges();
      const after = Array.from(fixture.nativeElement.querySelectorAll('nav a'));
      expect(before.length).toBe(admin ? 4 : 5);
      after.forEach((element, index) => expect(element).toBe(before[index]));
    }
  });

  it('renders the real Customer home route and settles with an active navigation link', async () => {
    const harness = await RouterTestingHarness.create('/home');
    await harness.fixture.whenStable();
    expect(harness.routeNativeElement?.querySelector('h1')?.textContent).toContain('Discover amazing');
    expect(harness.routeNativeElement?.querySelector('.sidebar a.active')?.getAttribute('href')).toBe('/home');
    await harness.navigateByUrl('/products');
    await harness.fixture.whenStable();
    expect(harness.routeNativeElement?.querySelector('.sidebar a[href="/products"]')?.classList.contains('active')).toBeTrue();
  });

  for (const path of ['/admin/dashboard', '/admin/monitoring']) {
  it(`redirects a customer who enters ${path} to the customer home`, async () => {
    const harness = await RouterTestingHarness.create(path);
    await harness.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/home');
    expect(harness.routeNativeElement?.querySelector('.sidebar a[href="/admin/monitoring"]')).toBeNull();
  });
  }

  it('redirects an admin away from customer pages to the admin dashboard', async () => {
    user.role = 'admin';
    TestBed.inject(Router).resetConfig(routes.map(route => route.path === 'admin' ? {
      ...route, children: route.children?.map(child => child.path === 'dashboard'
        ? { ...child, loadComponent: undefined, component: TestDashboardComponent } : child)
    } : route));
    const harness = await RouterTestingHarness.create('/home');
    await harness.fixture.whenStable();
    expect(TestBed.inject(Router).url).toBe('/admin/dashboard');
    expect(harness.routeNativeElement?.querySelector('h1')?.textContent).toContain('Admin Dashboard');
    expect(harness.routeNativeElement?.querySelector('.sidebar a[href="/admin/monitoring"]')).not.toBeNull();
  });

  it('renders the matching local product image on the customer home', async () => {
    spyOn(TestBed.inject(ProductService), 'getProducts').and.returnValue(of([
      { id: 'phone', name: 'Smartphone', price: 25000, icon: 'smartphone', color: '#fff' }
    ]));
    const harness = await RouterTestingHarness.create('/home');
    await harness.fixture.whenStable();
    const image = harness.routeNativeElement?.querySelector('.product-visual img');
    expect(image?.getAttribute('src')).toBe('assets/products/smartphone.png');
    expect(image?.getAttribute('alt')).toBe('Smartphone');
  });

  it('renders the real Admin layout without repeatedly recreating active navigation', async () => {
    user.role = 'admin';
    spyOn(TestBed.inject(AdminService), 'loadSettings');
    const harness = await RouterTestingHarness.create('/admin/settings');
    await harness.fixture.whenStable();
    const links = harness.routeNativeElement?.querySelectorAll('.sidebar a');
    expect(links?.length).toBe(4);
    expect(harness.routeNativeElement?.querySelector('.sidebar a.active')?.getAttribute('href')).toBe('/admin/settings');
    harness.detectChanges();
    await harness.fixture.whenStable();
    expect(harness.routeNativeElement?.querySelector('.sidebar a')).toBe(links?.[0]);
  });
});
