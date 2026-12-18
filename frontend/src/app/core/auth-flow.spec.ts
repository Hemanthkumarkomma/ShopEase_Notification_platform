import { importProvidersFrom } from '@angular/core';
import { fakeAsync, TestBed, tick } from '@angular/core/testing';
import { FormControl } from '@angular/forms';
import { CheckCircle2, LucideAngularModule, ShieldCheck, UserRound } from 'lucide-angular';
import { HttpClient, provideHttpClient, withInterceptors } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { provideRouter } from '@angular/router';
import { HubConnection, HubConnectionBuilder } from '@microsoft/signalr';
import { Router } from '@angular/router';
import { LoginComponent, RegisterComponent, RoleSelectorComponent } from '../customer/auth';
import { environment } from '../../environments/environment';
import { authInterceptor } from './auth.interceptor';
import { AuthService, SignalRService } from './services';
import { TokenResponse, TokenService } from './token.service';

describe('ShopEase authentication flow', () => {
  const originalMock = environment.mock;
  const token = (exp: number) => `header.${btoa(JSON.stringify({ exp, role: 'Customer' }))}.signature`;
  const response: TokenResponse = {
    accessToken: token(Math.floor(Date.now() / 1000) + 900), refreshToken: 'test-refresh',
    expiresAt: new Date(Date.now() + 900000).toISOString(), userId: 'test-user',
    fullName: 'Test Customer', email: 'test@example.com', role: 'Customer'
  };
  let http: HttpTestingController;

  beforeEach(() => {
    localStorage.clear(); sessionStorage.clear();
    environment.mock = false;
    TestBed.configureTestingModule({ providers: [
      provideRouter([]), provideHttpClient(withInterceptors([authInterceptor])), provideHttpClientTesting(),
      importProvidersFrom(LucideAngularModule.pick({ CheckCircle2, ShieldCheck, UserRound }))
    ] });
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => {
    http.verify();
    localStorage.clear(); sessionStorage.clear();
    environment.mock = originalMock;
  });

  it('sends only email/password and stores the token before publishing the database role', () => {
    const auth = TestBed.inject(AuthService);
    auth.login(' TEST@example.com ', 'Test@12345', false).subscribe(user => {
      expect(user.role).toBe('customer');
      expect(auth.isAuthenticated).toBeTrue();
      expect(TestBed.inject(TokenService).accessToken()).toBe(response.accessToken);
      expect(sessionStorage.getItem('shopease-user')).toContain('customer');
    });
    const request = http.expectOne(`${environment.apiUrl}/auth/login`);
    expect(request.request.body).toEqual({ email: 'test@example.com', password: 'Test@12345' });
    expect(request.request.headers.has('Authorization')).toBeFalse();
    request.flush(response);
  });

  it('uses the JWT role rather than the selected login tab or a conflicting response role', () => {
    const adminToken = `header.${btoa(JSON.stringify({
      exp: Math.floor(Date.now() / 1000) + 900,
      'http://schemas.microsoft.com/ws/2008/06/identity/claims/role': 'Admin'
    }))}.signature`;
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const component = TestBed.runInInjectionContext(() => new LoginComponent());
    component.form.patchValue({ email: 'test@example.com', password: 'Test@12345', role: 'customer' });
    component.submit();
    http.expectOne(`${environment.apiUrl}/auth/login`).flush({ ...response, accessToken: adminToken });
    expect(TestBed.inject(AuthService).user?.role).toBe('admin');
    expect(navigate).toHaveBeenCalledWith(['/admin/dashboard']);
  });

  it('restores the JWT role instead of a modified stored user role', () => {
    const customerToken = `header.${btoa(JSON.stringify({
      exp: Math.floor(Date.now() / 1000) + 900, role: 'Customer'
    }))}.signature`;
    TestBed.inject(TokenService).save({ ...response, accessToken: customerToken }, true);
    localStorage.setItem('shopease-user', JSON.stringify({ name: 'Test', email: 'test@example.com', phone: '', role: 'admin' }));
    expect(TestBed.inject(AuthService).user?.role).toBe('customer');
  });

  it('restores an Admin from a remembered token and clears the session on logout', () => {
    const adminToken = `header.${btoa(JSON.stringify({
      exp: Math.floor(Date.now() / 1000) + 900,
      'http://schemas.microsoft.com/ws/2008/06/identity/claims/role': 'Admin'
    }))}.signature`;
    const tokens = TestBed.inject(TokenService);
    tokens.save({ ...response, accessToken: adminToken, role: 'Admin' }, true);
    localStorage.setItem('shopease-user', JSON.stringify({ name: 'Admin', email: 'admin@shopease.com', phone: '', role: 'customer' }));
    const auth = TestBed.inject(AuthService);
    expect(auth.isAuthenticated).toBeTrue();
    expect(auth.user?.role).toBe('admin');
    auth.logout();
    http.expectOne(`${environment.apiUrl}/auth/logout`).flush(null);
    expect(auth.user).toBeNull();
    expect(tokens.accessToken()).toBeNull();
    expect(localStorage.getItem('shopease-user')).toBeNull();
  });

  it('rejects missing or unsupported JWT roles even when the response claims Admin', () => {
    let message = '';
    for (const role of [undefined, 'Unknown']) {
      TestBed.inject(AuthService).login('test@example.com', 'password', false).subscribe({
        error: (error: Error) => message = error.message
      });
      http.expectOne(`${environment.apiUrl}/auth/login`).flush({
        ...response, role: 'Admin',
        accessToken: `header.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 900, role }))}.signature`
      });
      expect(message).toContain('unsupported role');
      expect(TestBed.inject(TokenService).accessToken()).toBeNull();
      expect(TestBed.inject(AuthService).isAuthenticated).toBeFalse();
    }
  });

  it('sends the selected Customer role using the backend registration DTO', () => {
    TestBed.inject(AuthService).register({ name: 'Test', email: 'test@example.com', phone: '+15550100123', role: 'customer' }, 'Test@12345').subscribe();
    const request = http.expectOne(`${environment.apiUrl}/auth/register`);
    expect(request.request.body).toEqual({
      fullName: 'Test', email: 'test@example.com', phoneNumber: '+15550100123', password: 'Test@12345', role: 'Customer'
    });
    request.flush({});
  });

  it('shows backend validation details for invalid registration data', () => {
    let message = '';
    TestBed.inject(AuthService).register({ name: 'Test', email: 'test@example.com', phone: 'bad', role: 'customer' }, 'Test@12345')
      .subscribe({ error: (error: Error) => message = error.message });
    http.expectOne(`${environment.apiUrl}/auth/register`).flush(
      { errors: { PhoneNumber: ['Enter a valid phone number.'] } },
      { status: 400, statusText: 'Bad Request' });
    expect(message).toBe('Enter a valid phone number.');
  });

  it('surfaces backend rejection when Admin registration is disabled without downgrading the role', () => {
    let message = '';
    TestBed.inject(AuthService).register({ name: 'Test', email: 'test@example.com', phone: '+15550100123', role: 'admin' }, 'Test@12345')
      .subscribe({ error: (error: Error) => message = error.message });
    const request = http.expectOne(`${environment.apiUrl}/auth/register`);
    expect(request.request.body.role).toBe('Admin');
    request.flush({ detail: 'Admin registration is not available in this environment.' },
      { status: 403, statusText: 'Forbidden' });
    expect(message).toBe('Admin registration is not available in this environment.');
  });

  it('submits the selected Admin role and reports success in the enabled development flow', fakeAsync(() => {
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const component = TestBed.runInInjectionContext(() => new RegisterComponent());
    component.form.patchValue({
      name: 'Test Admin', email: 'admin@example.com', phone: '+15550100123',
      password: 'Test@12345', confirmPassword: 'Test@12345', role: 'admin'
    });
    component.submit();
    const request = http.expectOne(`${environment.apiUrl}/auth/register`);
    expect(request.request.body.role).toBe('Admin');
    expect(request.request.body.password).toBe('Test@12345');
    request.flush({ role: 'Admin' });
    expect(component.error).toBe('');
    expect(component.loading).toBeFalse();
    expect(component.success).toBeTrue();
    tick(1200);
    expect(navigate).toHaveBeenCalledWith(['/login']);
    tick(4500);
  }));

  it('shows the backend duplicate-email explanation without hiding the conflict', () => {
    const component = TestBed.runInInjectionContext(() => new RegisterComponent());
    component.form.patchValue({
      name: 'Test Admin', email: 'admin@example.com', phone: '+15550100123',
      password: 'Test@12345', confirmPassword: 'Test@12345', role: 'admin'
    });
    component.submit();
    const detail = 'An account already exists for this email. Sign in with its existing password or use a different email.';
    http.expectOne(`${environment.apiUrl}/auth/register`).flush({ detail }, { status: 409, statusText: 'Conflict' });
    expect(component.error).toBe(detail);
    expect(component.loading).toBeFalse();
    expect(component.success).toBeFalse();
  });

  it('registers a Customer only once and redirects to login after success', fakeAsync(() => {
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const component = TestBed.runInInjectionContext(() => new RegisterComponent());
    component.form.patchValue({
      name: 'Test Customer', email: 'customer@example.com', phone: '+15550100123',
      password: 'Test@12345', confirmPassword: 'Test@12345'
    });
    component.submit();
    component.submit();
    const request = http.expectOne(`${environment.apiUrl}/auth/register`);
    expect(request.request.body.role).toBe('Customer');
    request.flush({});
    component.submit();
    http.expectNone(`${environment.apiUrl}/auth/register`);
    expect(component.success).toBeTrue();
    tick(1200);
    expect(navigate).toHaveBeenCalledWith(['/login']);
    tick(4500);
  }));

  it('uses native labelled radio cards that update the shared form control', () => {
    const fixture = TestBed.createComponent(RoleSelectorComponent);
    const control = new FormControl<'customer' | 'admin'>('customer', { nonNullable: true });
    fixture.componentRef.setInput('control', control);
    fixture.detectChanges();
    const element: HTMLElement = fixture.nativeElement;
    const radios = element.querySelectorAll<HTMLInputElement>('input[type=radio]');
    expect(element.querySelector('legend')?.textContent).toBe('Select Role');
    expect(radios[0].checked).toBeTrue();
    radios[1].click();
    fixture.detectChanges();
    expect(control.value).toBe('admin');
    expect(radios[1].checked).toBeTrue();
    expect(radios[0].checked).toBeFalse();
    expect(radios[1].closest('label')?.textContent).toContain('Manage & Monitor');
  });

  it('never restores a cached Admin profile when the JWT has no role', () => {
    TestBed.inject(TokenService).save({
      ...response, accessToken: `header.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 900 }))}.signature`
    }, true);
    localStorage.setItem('shopease-user', JSON.stringify({ name: 'Admin', role: 'admin' }));
    expect(TestBed.inject(AuthService).user).toBeNull();
    expect(TestBed.inject(AuthService).isAuthenticated).toBeFalse();
  });

  it('uses a refreshed JWT role instead of a stale in-memory Admin profile', () => {
    const tokens = TestBed.inject(TokenService);
    tokens.save({ ...response, accessToken: `header.${btoa(JSON.stringify({
      exp: Math.floor(Date.now() / 1000) + 900, role: 'Admin'
    }))}.signature` }, true);
    localStorage.setItem('shopease-user', JSON.stringify({ name: 'Admin', role: 'admin' }));
    const auth = TestBed.inject(AuthService);
    expect(auth.user?.role).toBe('admin');
    tokens.update(response);
    expect(auth.user?.role).toBe('customer');
  });

  it('explains that network failures may also be caused by a browser CORS block', () => {
    let message = '';
    TestBed.inject(AuthService).login('test@example.com', 'password', false)
      .subscribe({ error: (error: Error) => message = error.message });
    http.expectOne(`${environment.apiUrl}/auth/login`).error(new ProgressEvent('error'));
    expect(message).toContain('CORS');
  });

  it('keeps the Admin tab presentational and routes by the returned Customer role', () => {
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const component = TestBed.runInInjectionContext(() => new LoginComponent());
    component.form.patchValue({ email: 'test@example.com', password: 'Test@12345', role: 'admin' });
    component.submit();
    const request = http.expectOne(`${environment.apiUrl}/auth/login`);
    expect(request.request.body).toEqual({ email: 'test@example.com', password: 'Test@12345' });
    request.flush(response);
    expect(navigate).toHaveBeenCalledWith(['/home']);
    expect(component.loading).toBeFalse();
  });

  it('prevents duplicate submissions and resets loading after an API failure', () => {
    const component = TestBed.runInInjectionContext(() => new LoginComponent());
    component.form.patchValue({ email: 'test@example.com', password: 'wrong-password' });
    component.submit();
    component.submit();
    expect(component.loading).toBeTrue();
    http.expectOne(`${environment.apiUrl}/auth/login`).flush({}, { status: 401, statusText: 'Unauthorized' });
    expect(component.loading).toBeFalse();
    expect(component.error).toBe('Invalid email or password.');
  });

  it('shows a navigation error rather than leaving login loading', async () => {
    spyOn(TestBed.inject(Router), 'navigate').and.rejectWith(new Error('Lazy route failed'));
    const component = TestBed.runInInjectionContext(() => new LoginComponent());
    component.form.patchValue({ email: 'test@example.com', password: 'Test@12345' });
    component.submit();
    http.expectOne(`${environment.apiUrl}/auth/login`).flush(response);
    await Promise.resolve();
    await Promise.resolve();
    expect(component.loading).toBeFalse();
    expect(component.error).toContain('page could not be loaded');
  });

  it('shares one refresh for simultaneous protected 401s and retries each request once', () => {
    const tokens = TestBed.inject(TokenService);
    tokens.save(response, false);
    const client = TestBed.inject(HttpClient);
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    client.get(`${environment.apiUrl}/cart`).subscribe();
    client.get(`${environment.apiUrl}/notifications`).subscribe();
    http.expectOne(`${environment.apiUrl}/cart`).flush({}, { status: 401, statusText: 'Unauthorized' });
    http.expectOne(`${environment.apiUrl}/notifications`).flush({}, { status: 401, statusText: 'Unauthorized' });
    const refreshed = { ...response, accessToken: 'refreshed-access', refreshToken: 'rotated-refresh' };
    http.expectOne(`${environment.apiUrl}/auth/refresh-token`).flush(refreshed);
    for (const path of ['cart', 'notifications']) {
      const request = http.expectOne(`${environment.apiUrl}/${path}`);
      expect(request.request.headers.get('Authorization')).toBe('Bearer refreshed-access');
      request.flush({});
    }
    expect(tokens.refreshToken()).toBe('rotated-refresh');
    expect(navigate).not.toHaveBeenCalled();
  });

  it('ends a rejected shared refresh once without a refresh or redirect loop', () => {
    const tokens = TestBed.inject(TokenService);
    tokens.save(response, false);
    const client = TestBed.inject(HttpClient);
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    let failures = 0;
    for (const path of ['cart', 'notifications']) {
      client.get(`${environment.apiUrl}/${path}`).subscribe({ error: () => failures++ });
      http.expectOne(`${environment.apiUrl}/${path}`).flush({}, { status: 401, statusText: 'Unauthorized' });
    }
    http.expectOne(`${environment.apiUrl}/auth/refresh-token`).flush({}, { status: 401, statusText: 'Unauthorized' });
    expect(failures).toBe(2);
    expect(tokens.accessToken()).toBeNull();
    expect(navigate).toHaveBeenCalledOnceWith(['/login']);
  });

  it('does not refresh or clear a valid session when a retried endpoint rejects authorization', () => {
    const tokens = TestBed.inject(TokenService);
    tokens.save(response, false);
    let rejected = false;
    TestBed.inject(HttpClient).get(`${environment.apiUrl}/cart`).subscribe({ error: () => rejected = true });
    http.expectOne(`${environment.apiUrl}/cart`).flush({}, { status: 401, statusText: 'Unauthorized' });
    http.expectOne(`${environment.apiUrl}/auth/refresh-token`).flush({ ...response, refreshToken: 'rotated' });
    http.expectOne(`${environment.apiUrl}/cart`).flush({}, { status: 401, statusText: 'Unauthorized' });
    expect(rejected).toBeTrue();
    expect(tokens.refreshToken()).toBe('rotated');
    http.expectNone(`${environment.apiUrl}/auth/refresh-token`);
  });

  it('cannot restore tokens when a refresh completes after logout', () => {
    const tokens = TestBed.inject(TokenService);
    tokens.save(response, true);
    const auth = TestBed.inject(AuthService);
    TestBed.inject(HttpClient).get(`${environment.apiUrl}/cart`).subscribe({ error: () => {} });
    http.expectOne(`${environment.apiUrl}/cart`).flush({}, { status: 401, statusText: 'Unauthorized' });
    const refresh = http.expectOne(`${environment.apiUrl}/auth/refresh-token`);
    auth.logout();
    http.expectOne(`${environment.apiUrl}/auth/logout`).flush({}, { status: 401, statusText: 'Unauthorized' });
    refresh.flush({ ...response, refreshToken: 'late-refresh' });
    expect(tokens.accessToken()).toBeNull();
    expect(tokens.refreshToken()).toBeNull();
    expect(auth.user).toBeNull();
    http.expectNone(`${environment.apiUrl}/auth/refresh-token`);
    http.expectNone(`${environment.apiUrl}/cart`);
  });

  for (const [status, message] of [
    [400, 'Please check the details you entered.'],
    [401, 'Invalid email or password.'],
    [403, 'You do not have permission to access this account.'],
    [500, 'Server error. Please try again later.']
  ] as const) {
    it(`shows a safe message for HTTP ${status}`, () => {
      TestBed.inject(AuthService).login('test@example.com', 'Test@12345', false).subscribe({
        next: () => fail('Login must fail'),
        error: (error: Error) => expect(error.message).toBe(message)
      });
      http.expectOne(`${environment.apiUrl}/auth/login`).flush(
        { detail: 'Internal diagnostic that must not be displayed' }, { status, statusText: 'Error' });
    });
  }

  it('adds bearer tokens to cart requests but not authentication or external requests', () => {
    TestBed.inject(TokenService).save(response, true);
    const client = TestBed.inject(HttpClient);
    client.get(`${environment.apiUrl}/cart`).subscribe();
    const cart = http.expectOne(`${environment.apiUrl}/cart`);
    expect(cart.request.headers.get('Authorization')).toBe(`Bearer ${response.accessToken}`);
    cart.flush({});
    for (const url of [`${environment.apiUrl}/auth/login`, `${environment.apiUrl}/auth/register`,
      `${environment.apiUrl}/auth/refresh-token`, 'https://example.invalid/resource']) {
      client.post(url, {}).subscribe();
      const request = http.expectOne(url);
      expect(request.request.headers.has('Authorization')).toBeFalse();
      request.flush({});
    }
  });

  it('does not restore a stored user without a valid unexpired JWT', () => {
    localStorage.setItem('shopease-user', JSON.stringify({ name: 'Test', role: 'customer' }));
    expect(TestBed.inject(AuthService).user).toBeNull();
    const tokens = TestBed.inject(TokenService);
    tokens.save({ ...response, accessToken: token(Math.floor(Date.now() / 1000) - 1) }, true);
    expect(tokens.hasValidAccessToken()).toBeFalse();
    tokens.save({ ...response, accessToken: 'malformed' }, true);
    expect(tokens.hasValidAccessToken()).toBeFalse();
  });

  it('does not construct a protected SignalR connection before authentication', async () => {
    const build = spyOn(HubConnectionBuilder.prototype, 'build');
    const signalr = TestBed.inject(SignalRService);
    await signalr.connect();
    expect(build).not.toHaveBeenCalled();
    expect(signalr.getConnectionStatus()).toBe('Disconnected');
  });

  it('starts SignalR after login and reads the current token through accessTokenFactory', async () => {
    const tokens = TestBed.inject(TokenService);
    tokens.save(response, false);
    const connection = jasmine.createSpyObj<HubConnection>('connection', [
      'on', 'onreconnecting', 'onreconnected', 'onclose', 'start', 'stop'
    ]);
    connection.start.and.resolveTo();
    connection.stop.and.resolveTo();
    spyOn(HubConnectionBuilder.prototype, 'build').and.returnValue(connection);
    const withUrl = spyOn(HubConnectionBuilder.prototype, 'withUrl').and.callThrough();
    const signalr = TestBed.inject(SignalRService);
    await signalr.connect();
    expect(connection.start).toHaveBeenCalled();
    expect(signalr.getConnectionStatus()).toBe('Connected');
    const options = withUrl.calls.mostRecent().args[1];
    if (!options || typeof options === 'number' || !options.accessTokenFactory) {
      fail('SignalR token factory missing');
      return;
    }
    expect(options.accessTokenFactory()).toBe(response.accessToken);
    const refreshed = token(Math.floor(Date.now() / 1000) + 1800);
    tokens.update({ ...response, accessToken: refreshed });
    expect(options.accessTokenFactory()).toBe(refreshed);
    http.expectOne(`${environment.apiUrl}/notifications`).flush([]);
    http.expectOne(request => request.url === `${environment.apiUrl}/notifications/since`).flush([]);
    await signalr.disconnect();
  });
});
