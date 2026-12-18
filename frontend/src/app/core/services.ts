import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { BehaviorSubject, Observable, Subject, catchError, delay, map, of, tap, throwError } from 'rxjs';
import { HubConnection, HubConnectionBuilder } from '@microsoft/signalr';
import { environment } from '../../environments/environment';
import { CartItem, ConnectionStatus, EventModel, EventStatistics, NotificationModel, Order, ProcessingStatus, Product, RegisterRequest, RetryAttempt, Settings, SystemHealth, User } from './models';
import { TokenService, TokenResponse } from './token.service';

const now = () => new Date().toISOString();
const id = (prefix: string) => `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

@Injectable({ providedIn: 'root' })
export class ToastService {
  private readonly subject = new BehaviorSubject<{ id: string; message: string; type: string }[]>([]);
  readonly messages$ = this.subject.asObservable();
  show(message: string, type = 'info'): void {
    const item = { id: id('toast'), message, type };
    this.subject.next([...this.subject.value, item]);
    setTimeout(() => this.dismiss(item.id), 4500);
  }
  dismiss(key: string): void { this.subject.next(this.subject.value.filter(item => item.id !== key)); }
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly tokens = inject(TokenService);
  private readUser(): User | null {
    if (!this.tokens.hasValidAccessToken()) return null;
    const role = this.tokens.role();
    if (!role) return null;
    try {
      const user = JSON.parse(sessionStorage.getItem('shopease-user') || localStorage.getItem('shopease-user') || 'null') as User | null;
      return user ? { ...user, role } : null;
    }
    catch { return null; }
  }
  private readonly subject = new BehaviorSubject<User | null>(this.readUser());
  private readonly http = inject(HttpClient);
  private readonly toast = inject(ToastService);
  readonly user$ = this.subject.asObservable();
  get user(): User | null {
    const user = this.subject.value;
    const role = this.tokens.role();
    return user && role ? { ...user, role } : null;
  }
  get isAuthenticated(): boolean { return !!this.user && this.tokens.hasValidAccessToken(); }
  login(email: string, password: string, remember: boolean): Observable<User> {
    const normalized = email.trim().toLowerCase();
    return this.http.post<TokenResponse>(`${environment.apiUrl}/auth/login`, {
      email: normalized, password
    }).pipe(
      tap(response => this.tokens.save(response, remember)),
      map(response => {
        const role = this.tokens.role();
        if (role !== 'admin' && role !== 'customer') {
          this.tokens.clear();
          throw new Error('The account has an unsupported role.');
        }
        const user: User = { name: response.fullName, email: response.email, phone: '', role };
        localStorage.removeItem('shopease-user');
        sessionStorage.removeItem('shopease-user');
        (remember ? localStorage : sessionStorage).setItem('shopease-user', JSON.stringify(user));
        this.subject.next(user);
        return user;
      }),
      catchError((error: unknown) => throwError(() => new Error(error instanceof Error && !(error instanceof HttpErrorResponse) ? error.message : this.errorMessage(error, 'Unable to sign in.'))))
    );
  }
  register(user: User, password: string): Observable<void> {
    const request: RegisterRequest = {
      fullName: user.name, email: user.email, phoneNumber: user.phone, password,
      role: user.role === 'admin' ? 'Admin' : 'Customer'
    };
    return this.http.post(`${environment.apiUrl}/auth/register`, request).pipe(
      map(() => undefined),
      catchError((error: unknown) => throwError(() => new Error(this.errorMessage(error, 'Unable to create your account.', true))))
    );
  }
  updateProfile(user: User): Observable<void> {
    return this.http.put(`${environment.apiUrl}/auth/me`, {
      fullName: user.name, email: user.email, phoneNumber: user.phone
    }).pipe(map(() => undefined));
  }
  update(user: User): void {
    this.subject.next(user);
    const storage = localStorage.getItem('shopease-user') ? localStorage : sessionStorage;
    storage.setItem('shopease-user', JSON.stringify(user));
  }
  logout(): void {
    const refreshToken = this.tokens.refreshToken();
    if (refreshToken) this.http.post(`${environment.apiUrl}/auth/logout`, { refreshToken }).subscribe({
      error: () => this.toast.show('Signed out locally, but the server could not revoke the session.', 'warning')
    });
    sessionStorage.removeItem('shopease-user'); localStorage.removeItem('shopease-user');
    this.tokens.clear();
    this.subject.next(null);
  }
  private errorMessage(error: unknown, fallback: string, registration = false): string {
    if (!(error instanceof HttpErrorResponse)) return fallback;
    if (error.status === 400 || (registration && (error.status === 403 || error.status === 409))) {
      const body: unknown = error.error;
      if (body && typeof body === 'object') {
        const details = body as { message?: unknown; detail?: unknown; errors?: unknown };
        if (details.errors && typeof details.errors === 'object') {
          for (const messages of Object.values(details.errors)) {
            if (Array.isArray(messages)) {
              const message = messages.find(item => typeof item === 'string' && item.trim().length > 0 && item.length <= 300);
              if (typeof message === 'string') return message;
            }
          }
        }
        for (const message of [details.message, registration ? details.detail : undefined]) {
          if (typeof message === 'string' && message.trim() && message.length <= 300) return message;
        }
      }
      if (error.status === 400) return 'Please check the details you entered.';
    }
    if (error.status === 401) return 'Invalid email or password.';
    if (error.status === 403) return 'You do not have permission to access this account.';
    if (error.status >= 500) return 'Server error. Please try again later.';
    if (error.status === 409) return 'An account already exists for this email.';
    if (error.status === 0) return 'Unable to reach the server or the browser blocked the request. Check the API and CORS configuration.';
    return fallback;
  }
}

@Injectable({ providedIn: 'root' })
export class ProductService {
  private readonly products: Product[] = [
    { id: 'phone', name: 'Smartphone', price: 25000, icon: 'smartphone', color: '#dce9ff' },
    { id: 'laptop', name: 'Laptop', price: 65000, icon: 'laptop', color: '#e5eaff' },
    { id: 'headphones', name: 'Headphones', price: 2000, icon: 'headphones', color: '#e5f4ff' },
    { id: 'shoes', name: 'Shoes', price: 3000, icon: 'footprints', color: '#fff0e4' },
    { id: 'watch', name: 'Smartwatch', price: 8000, icon: 'watch', color: '#e8e9ff' },
    { id: 'backpack', name: 'Backpack', price: 4000, icon: 'backpack', color: '#e0f2f4' }
  ];
  private readonly http = inject(HttpClient);
  getProducts(): Observable<Product[]> {
    return environment.mock
      ? of(this.products).pipe(delay(200))
      : this.http.get<Product[]>(`${environment.apiUrl}/products`);
  }
}

@Injectable({ providedIn: 'root' })
export class CartService {
  private readonly subject = new BehaviorSubject<CartItem[]>([]);
  private readonly http = inject(HttpClient);
  private readonly toast = inject(ToastService);
  readonly items$ = this.subject.asObservable();
  get items(): CartItem[] { return this.subject.value; }
  get count(): number { return this.items.reduce((sum, item) => sum + item.quantity, 0); }
  get subtotal(): number { return this.items.reduce((sum, item) => sum + item.product.price * item.quantity, 0); }
  get delivery(): number { return !this.subtotal || this.subtotal >= 1000 ? 0 : 99; }
  get total(): number { return this.subtotal + this.delivery; }
  load(): void {
    if (environment.mock) return;
    this.http.get<CartApiResponse>(`${environment.apiUrl}/cart`).subscribe({
      next: cart => this.replace(cart),
      error: () => this.toast.show('Unable to load your cart.', 'error')
    });
  }
  add(product: Product): void {
    if (!environment.mock) {
      this.http.post<CartApiResponse>(`${environment.apiUrl}/cart/items`, { productId: product.id, quantity: 1 }).subscribe({
        next: cart => this.replace(cart),
        error: () => this.toast.show('Unable to add this product to your cart.', 'error')
      });
      return;
    }
    const found = this.items.find(item => item.product.id === product.id);
    this.subject.next(found ? this.items.map(item => item === found ? { ...item, quantity: item.quantity + 1 } : item) : [...this.items, { product, quantity: 1 }]);
  }
  change(productId: string, amount: number): void {
    if (!environment.mock) {
      const item = this.items.find(cartItem => cartItem.product.id === productId);
      if (!item?.cartItemId) return;
      const quantity = item.quantity + amount;
      if (quantity <= 0) { this.remove(productId); return; }
      this.http.put<CartApiResponse>(`${environment.apiUrl}/cart/items/${item.cartItemId}`, { quantity }).subscribe({
        next: cart => this.replace(cart),
        error: () => this.toast.show('Unable to update the cart quantity.', 'error')
      });
      return;
    }
    this.subject.next(this.items.map(item => item.product.id === productId ? { ...item, quantity: item.quantity + amount } : item).filter(item => item.quantity > 0));
  }
  remove(productId: string): void {
    if (!environment.mock) {
      const item = this.items.find(cartItem => cartItem.product.id === productId);
      if (!item?.cartItemId) return;
      this.http.delete<CartApiResponse>(`${environment.apiUrl}/cart/items/${item.cartItemId}`).subscribe({
        next: cart => this.replace(cart),
        error: () => this.toast.show('Unable to remove the item from your cart.', 'error')
      });
      return;
    }
    this.subject.next(this.items.filter(item => item.product.id !== productId));
  }
  clear(): void {
    if (!environment.mock) {
      this.http.delete(`${environment.apiUrl}/cart`).subscribe({
        next: () => this.subject.next([]),
        error: () => this.toast.show('Unable to clear your cart.', 'error')
      });
      return;
    }
    this.subject.next([]);
  }
  private replace(cart: CartApiResponse): void {
    this.subject.next(cart.items.map(item => ({
      cartItemId: item.id,
      product: { id: item.productId, name: item.name, price: item.price, icon: item.icon, color: item.color },
      quantity: item.quantity
    })));
  }
}

interface CartApiResponse { items: { id: string; productId: string; name: string; price: number; icon: string; color: string; quantity: number }[]; }

@Injectable({ providedIn: 'root' })
export class NotificationService {
  private readonly seed: NotificationModel[] = [
    { id: 'n1', eventId: 'EVT-001', title: 'Payment Successful', message: 'Your payment of ₹90,000 was successful.', timestamp: '2026-11-20T10:32:00', category: 'Payment', read: false, status: 'Sent' },
    { id: 'n2', eventId: 'EVT-002', title: 'Order Shipped', message: 'Order #ORD-1001 has been shipped.', timestamp: '2026-11-20T10:40:00', category: 'Orders', read: false, status: 'Sent' },
    { id: 'n3', eventId: 'EVT-003', title: 'Payment Failed', message: 'Payment service unavailable. Retry attempts: 3', timestamp: '2026-11-20T10:47:00', category: 'Payment', read: false, status: 'Failed' },
    { id: 'n4', eventId: 'EVT-004', title: 'Welcome to ShopEase!', message: 'Thanks for joining us.', timestamp: '2026-11-20T09:00:00', category: 'System', read: true, status: 'Sent' }
  ];
  private readonly subject = new BehaviorSubject<NotificationModel[]>(environment.mock ? this.seed : []);
  private readonly processed = new Set((environment.mock ? this.seed : []).map(n => n.eventId));
  private readonly http = inject(HttpClient);
  private readonly toast = inject(ToastService);
  readonly notifications$ = this.subject.asObservable();
  readonly preferences = [
    { label: 'Payment notifications', description: 'Payment confirmations and updates', enabled: true },
    { label: 'Order notifications', description: 'Shipping and delivery updates', enabled: true },
    { label: 'Promotional notifications', description: 'Offers and recommendations', enabled: false },
    { label: 'System notifications', description: 'Important account updates', enabled: true }
  ];
  private readonly preferencesSubject = new BehaviorSubject(this.preferences.map(preference => ({ ...preference })));
  readonly preferences$ = this.preferencesSubject.asObservable();
  get notifications(): NotificationModel[] { return this.subject.value; }
  get unreadCount(): number { return this.notifications.filter(n => !n.read).length; }
  load(): void {
    if (environment.mock) return;
    this.http.get<NotificationModel[]>(`${environment.apiUrl}/notifications`).subscribe({
      next: items => {
        this.processed.clear();
        items.forEach(item => this.processed.add(item.eventId));
        this.subject.next(items);
      },
      error: () => this.toast.show('Unable to load notifications.', 'error')
    });
  }
  loadPreferences(): void {
    if (environment.mock) return;
    this.http.get<{ category: string; enabled: boolean }[]>(`${environment.apiUrl}/notifications/preferences`).subscribe({
      next: values => {
        values.forEach(value => {
          const index = value.category === 'Payment' ? 0 : value.category === 'Orders' ? 1 :
            value.category === 'Promotional' ? 2 : 3;
          this.preferences[index].enabled = value.enabled;
        });
        this.preferencesSubject.next(this.preferences.map(preference => ({ ...preference })));
      },
      error: () => this.toast.show('Unable to load notification preferences.', 'error')
    });
  }
  savePreferences(): Observable<void> {
    if (environment.mock) return of(void 0);
    const categories = ['Payment', 'Orders', 'Promotional', 'System'];
    return this.http.put<void>(`${environment.apiUrl}/notifications/preferences`, {
      preferences: this.preferences.map((preference, index) => ({ category: categories[index], enabled: preference.enabled }))
    });
  }
  add(notification: NotificationModel): boolean {
    if (this.processed.has(notification.eventId)) return false;
    this.processed.add(notification.eventId);
    const preferenceIndex = notification.category === 'Payment' ? 0 : notification.category === 'Orders' ? 1 : 3;
    if (!this.preferences[preferenceIndex].enabled) return true;
    this.subject.next([notification, ...this.notifications]);
    return true;
  }
  markRead(key: string): void {
    if (!environment.mock) {
      this.http.put(`${environment.apiUrl}/notifications/${key}/read`, {}).subscribe({
        next: () => this.subject.next(this.notifications.map(n => n.id === key ? { ...n, read: true } : n)),
        error: () => this.toast.show('Unable to mark the notification as read.', 'error')
      });
      return;
    }
    this.subject.next(this.notifications.map(n => n.id === key ? { ...n, read: true } : n));
  }
  markAllRead(): void {
    if (!environment.mock) {
      this.http.put(`${environment.apiUrl}/notifications/read-all`, {}).subscribe({
        next: () => this.subject.next(this.notifications.map(n => ({ ...n, read: true }))),
        error: () => this.toast.show('Unable to mark notifications as read.', 'error')
      });
      return;
    }
    this.subject.next(this.notifications.map(n => ({ ...n, read: true })));
  }
  getMissedNotifications(lastReceivedTimestamp: string): Observable<NotificationModel[]> {
    if (environment.mock) return of(this.notifications.filter(n => n.timestamp > lastReceivedTimestamp)).pipe(delay(250));
    return this.http.get<NotificationModel[]>(`${environment.apiUrl}/notifications/since`, {
      params: { timestamp: lastReceivedTimestamp }
    });
  }
}

@Injectable({ providedIn: 'root' })
export class SignalRService {
  private readonly notifications = inject(NotificationService);
  private readonly toast = inject(ToastService);
  private readonly admin = inject(AdminService);
  private readonly tokens = inject(TokenService);
  private readonly state = new BehaviorSubject<ConnectionStatus>('Disconnected');
  private readonly incoming = new Subject<NotificationModel>();
  private readonly errors = new Subject<string>();
  private connection?: HubConnection;
  private lastReceived = localStorage.getItem('shopease-last-notification') || new Date(0).toISOString();
  private missed: NotificationModel[] = [];
  readonly state$ = this.state.asObservable();
  onNotification(): Observable<NotificationModel> { return this.incoming.asObservable(); }
  onConnectionStateChanged(): Observable<ConnectionStatus> { return this.state$; }
  onError(): Observable<string> { return this.errors.asObservable(); }
  getConnectionStatus(): ConnectionStatus { return this.state.value; }
  async connect(): Promise<void> {
    if (!environment.mock && !this.tokens.hasValidAccessToken()) return;
    if (this.state.value === 'Connected' || this.state.value === 'Connecting') return;
    this.state.next('Connecting');
    if (environment.mock) { this.state.next('Connected'); this.admin.setHealth('SignalR', 'Connected'); return; }
    const builder = new HubConnectionBuilder().withUrl(environment.signalRUrl, {
      accessTokenFactory: () => this.tokens.accessToken() || ''
    });
    this.connection = (this.admin.settings.autoReconnect ? builder.withAutomaticReconnect() : builder).build();
    this.connection.on('Notification', (n: NotificationModel) => this.receive(n));
    this.connection.onreconnecting(() => this.state.next('Reconnecting'));
    this.connection.onreconnected(() => { this.state.next('Connected'); this.admin.setHealth('SignalR', 'Connected'); this.syncMissed(); });
    this.connection.onclose(() => { this.state.next('Disconnected'); this.admin.setHealth('SignalR', 'Disconnected'); });
    try { await this.connection.start(); this.state.next('Connected'); this.admin.setHealth('SignalR', 'Connected'); this.syncMissed(); }
    catch (error) { this.state.next('Failed'); this.errors.next(String(error)); this.toast.show('SignalR connection failed', 'error'); }
  }
  async disconnect(): Promise<void> {
    if (this.connection) await this.connection.stop();
    this.state.next('Disconnected');
    this.admin.setHealth('SignalR', 'Disconnected');
    this.toast.show('SignalR disconnected', 'warning');
  }
  async reconnect(): Promise<void> {
    this.state.next('Reconnecting');
    if (environment.mock) {
      await new Promise(resolve => setTimeout(resolve, 900));
      this.state.next('Connected'); this.admin.setHealth('SignalR', 'Connected'); this.syncMissed();
    } else {
      this.state.next('Disconnected'); await this.connect();
      if (this.getConnectionStatus() === 'Connected') this.syncMissed();
    }
  }
  receive(n: NotificationModel): void {
    if (this.state.value !== 'Connected') { this.missed.push(n); return; }
    if (this.notifications.add(n)) {
      this.lastReceived = n.timestamp;
      localStorage.setItem('shopease-last-notification', n.timestamp);
      this.incoming.next(n);
    }
    else this.toast.show('Duplicate event ignored', 'warning');
  }
  private syncMissed(): void {
    if (!environment.mock) this.notifications.load();
    this.notifications.getMissedNotifications(this.lastReceived).subscribe({
      next: items => items.forEach(item => {
        if (this.notifications.add(item)) {
          this.lastReceived = item.timestamp;
          localStorage.setItem('shopease-last-notification', item.timestamp);
        }
      }),
      error: error => this.errors.next(String(error))
    });
    const queued = this.missed.splice(0); queued.forEach(n => this.receive(n));
    this.toast.show('SignalR reconnected', 'success');
  }
}

@Injectable({ providedIn: 'root' })
export class EventService {
  private readonly signalr = inject(SignalRService);
  private readonly toast = inject(ToastService);
  private readonly http = inject(HttpClient);
  private readonly subject = new BehaviorSubject<EventModel[]>(environment.mock ? [
    this.seed('EVT-001', 'Payment Success', 'Sent', 0),
    this.seed('EVT-002', 'Order Shipped', 'Sent', 0),
    this.seed('EVT-003', 'Payment Failed', 'Failed', 3, 'Connection failed'),
    this.seed('EVT-004', 'User Registered', 'Sent', 0)
  ] : []);
  readonly events$ = this.subject.asObservable();
  get events(): EventModel[] { return this.subject.value; }
  refresh(): void {
    if (environment.mock) return;
    this.http.get<AdminEventApi[]>(`${environment.apiUrl}/admin/events`).subscribe({
      next: items => this.subject.next(items.map(item => this.toEvent(item))),
      error: () => this.toast.show('Unable to load event data.', 'error')
    });
  }
  loadEvent(eventId: string): void {
    if (environment.mock) return;
    this.http.get<AdminEventApi>(`${environment.apiUrl}/admin/events/${eventId}`).subscribe({
      next: item => this.subject.next([this.toEvent(item), ...this.events.filter(event => event.eventId !== eventId)]),
      error: () => this.toast.show('Unable to load the selected event.', 'error')
    });
  }
  private toEvent(item: AdminEventApi): EventModel {
    return {
      eventId: item.eventId, eventType: item.eventType, userId: item.userId, timestamp: item.createdAt,
      payload: {}, processingStatus: item.status as ProcessingStatus, retryCount: item.retryCount,
      correlationId: item.correlationId, processingTime: item.processingTimeMs ?? undefined,
      error: item.errorMessage || undefined,
      attempts: item.attempts?.map(attempt => ({
        attempt: attempt.attempt, reason: attempt.error || attempt.status, timestamp: attempt.startedAt
      }))
    };
  }
  private seed(eventId: string, eventType: string, processingStatus: ProcessingStatus, retryCount: number, error = ''): EventModel {
    return { eventId, eventType, userId: 'customer@shopease.com', timestamp: '2026-11-20T10:30:00', payload: {}, processingStatus, retryCount, correlationId: `COR-${eventId}`, processingTime: 230, error };
  }
  create(eventType: string, payload: Record<string, unknown> = {}, status: ProcessingStatus = 'Pending'): EventModel {
    const eventId = id('EVT');
    const event: EventModel = { eventId, eventType, userId: 'customer@shopease.com', timestamp: now(), payload, processingStatus: status, retryCount: 0, correlationId: id('COR') };
    this.subject.next([event, ...this.events]); return event;
  }
  update(eventId: string, patch: Partial<EventModel>): void {
    this.subject.next(this.events.map(event => event.eventId === eventId ? { ...event, ...patch } : event));
  }
  notify(event: EventModel): void {
    const category = event.eventType.includes('Payment') ? 'Payment' : event.eventType.includes('Order') ? 'Orders' : 'System';
    const message = typeof event.payload['message'] === 'string' ? event.payload['message'] : `${event.eventType} has been processed.`;
    this.signalr.receive({ id: id('N'), eventId: event.eventId, title: event.eventType, message, timestamp: now(), category, read: false, status: event.processingStatus });
  }
  retry(event: EventModel): void {
    if (!environment.mock) {
      this.http.post(`${environment.apiUrl}/admin/events/${event.eventId}/retry`, {}).subscribe({
        next: () => { this.toast.show(`${event.eventId} queued for retry`, 'success'); this.refresh(); },
        error: () => this.toast.show('Unable to retry this event.', 'error')
      });
      return;
    }
    this.update(event.eventId, { processingStatus: 'Processing', retryCount: event.retryCount + 1, error: '' });
    setTimeout(() => {
      this.update(event.eventId, { processingStatus: 'Sent' });
      this.notify({ ...event, processingStatus: 'Sent', retryCount: event.retryCount + 1 });
      this.toast.show(`${event.eventId} retried successfully`, 'success');
    }, 1000);
  }
  toDlq(event: EventModel): void {
    if (!environment.mock) {
      this.http.post(`${environment.apiUrl}/admin/events/${event.eventId}/dlq`, {}).subscribe({
        next: () => { this.toast.show(`${event.eventId} moved to DLQ`, 'warning'); this.refresh(); },
        error: () => this.toast.show('Unable to move this event to the DLQ.', 'error')
      });
      return;
    }
    this.update(event.eventId, { processingStatus: 'DLQ' });
    this.toast.show(`${event.eventId} moved to DLQ`, 'warning');
  }
}

@Injectable({ providedIn: 'root' })
export class OrderService {
  private readonly subject = new BehaviorSubject<Order[]>(environment.mock ? [
    { id: 'ORD-1001', date: '2026-11-20T10:30:00', amount: 90000, paymentStatus: 'Successful', status: 'Shipped', notificationStatus: 'Sent' },
    { id: 'ORD-1002', date: '2026-11-19T13:15:00', amount: 25000, paymentStatus: 'Pending', status: 'Processing', notificationStatus: 'Pending' },
    { id: 'ORD-1003', date: '2026-11-18T10:45:00', amount: 2000, paymentStatus: 'Failed', status: 'Failed', notificationStatus: 'Sent' }
  ] : []);
  private readonly http = inject(HttpClient);
  private readonly toast = inject(ToastService);
  readonly orders$ = this.subject.asObservable();
  get orders(): Order[] { return this.subject.value; }
  load(): void {
    if (environment.mock) return;
    this.http.get<OrderApi[]>(`${environment.apiUrl}/orders`).subscribe({
      next: orders => this.subject.next(orders.map(order => this.toOrder(order))),
      error: () => this.toast.show('Unable to load your orders.', 'error')
    });
  }
  createFromCart(): Observable<Order> {
    return this.http.post<OrderApi>(`${environment.apiUrl}/orders`, {}).pipe(
      map(order => {
        const created = this.toOrder(order);
        this.subject.next([created, ...this.orders]);
        return created;
      }),
      catchError(error => {
        this.toast.show(error instanceof HttpErrorResponse && error.error?.message ? error.error.message : 'Unable to place your order.', 'error');
        return throwError(() => error);
      })
    );
  }
  create(amount: number, items: CartItem[]): Order {
    const order: Order = { id: `ORD-${1004 + this.orders.length - 3}`, date: now(), amount, items, paymentStatus: 'Pending', status: 'Processing', notificationStatus: 'Pending' };
    this.subject.next([order, ...this.orders]); return order;
  }
  update(idValue: string, patch: Partial<Order>): void { this.subject.next(this.orders.map(o => o.id === idValue ? { ...o, ...patch } : o)); }
  find(idValue: string): Order | undefined { return this.orders.find(order => order.id === idValue); }
  private toOrder(order: OrderApi): Order {
    return {
      id: order.id,
      date: order.createdAt,
      amount: order.total,
      paymentStatus: order.paymentStatus === 'Success' ? 'Successful' : order.paymentStatus,
      status: order.status,
      notificationStatus: 'Pending',
      items: order.items.map(item => ({
        product: { id: item.productId, name: item.productName, price: item.unitPrice, icon: 'box', color: '#e5f4ff' },
        quantity: item.quantity
      }))
    };
  }
}

interface OrderApi {
  id: string; createdAt: string; total: number; paymentStatus: string; status: string;
  items: { productId: string; productName: string; unitPrice: number; quantity: number }[];
}
interface AdminEventApi {
  eventId: string; eventType: string; userId: string; createdAt: string; status: string; retryCount: number;
  processingTimeMs: number | null; errorMessage: string | null; correlationId: string;
  attempts?: { attempt: number; startedAt: string; status: string; error: string | null; durationMs: number }[];
}
interface HealthApi { api: SystemHealth['status']; database: SystemHealth['status']; serviceBus: SystemHealth['status']; function: SystemHealth['status']; signalR: SystemHealth['status']; circuitBreaker: 'Closed' | 'Open' | 'Half Open'; }

@Injectable({ providedIn: 'root' })
export class PaymentService {
  private readonly events = inject(EventService);
  private readonly orders = inject(OrderService);
  private readonly http = inject(HttpClient);
  pay(order: Order, result: 'success' | 'failure' | 'timeout' | 'gateway', method = 'card'): Observable<string> {
    if (!environment.mock) {
      return this.http.post<PaymentApi>(`${environment.apiUrl}/payments`, {
        orderId: order.id, method, scenario: result
      }, { headers: { 'Idempotency-Key': crypto.randomUUID() } }).pipe(
        tap(payment => {
          const successful = payment.status === 'Success';
          this.orders.update(order.id, {
            paymentStatus: successful ? 'Successful' : payment.status,
            status: successful ? 'Confirmed' : 'PaymentFailed',
            notificationStatus: 'Pending'
          });
          this.events.refresh();
        }),
        map(payment => payment.status === 'Success'
          ? 'Payment successful'
          : payment.failureReason || `Payment ${payment.status.toLowerCase()}. Please retry.`)
      );
    }
    if (result !== 'success') {
      const error = result === 'timeout' ? 'Request timed out. Please retry.' : result === 'gateway' ? 'Payment gateway unavailable. Please try again later.' : 'Payment failed. Please try again.';
      return of(error).pipe(delay(1200), tap(() => {
        const event = this.events.create('Payment Failed', { orderId: order.id, message: error }, 'Failed');
        this.events.notify(event); this.orders.update(order.id, { paymentStatus: 'Failed', notificationStatus: 'Sent' });
      }));
    }
    return of('Payment successful').pipe(delay(1200), tap(() => {
      const event = this.events.create('Payment Success', { orderId: order.id, amount: order.amount, message: `Your payment of ₹${order.amount.toLocaleString('en-IN')} was successful.` }, 'Sent');
      this.events.notify(event); this.orders.update(order.id, { paymentStatus: 'Successful', status: 'Confirmed', notificationStatus: 'Sent' });
    }));
  }
}
interface PaymentApi { status: string; failureReason: string | null; }

@Injectable({ providedIn: 'root' })
export class AdminService {
  private readonly healthSubject = new BehaviorSubject<SystemHealth[]>(environment.mock ? [
    { name: 'API', status: 'Healthy' }, { name: 'SQL Server', status: 'Healthy' },
    { name: 'Service Bus', status: 'Healthy' }, { name: 'Azure Function', status: 'Healthy' }, { name: 'SignalR', status: 'Connected' }
  ] : []);
  private readonly http = inject(HttpClient);
  private readonly toast = inject(ToastService);
  readonly health$ = this.healthSubject.asObservable();
  private readonly settingsSubject = new BehaviorSubject<Settings>({ maxAttempts: 3, retryDelay: 1000, timeout: 5000, circuitThreshold: 3, circuitDuration: 10, dlqEnabled: true, autoReconnect: true, retention: 30 });
  readonly settings$ = this.settingsSubject.asObservable();
  private readonly statisticsSubject = new BehaviorSubject<EventStatistics>({
    totalEvents: 0, pending: 0, processing: 0, sent: 0, failed: 0, dlq: 0, retryCount: 0, averageProcessingTimeMs: 0
  });
  readonly statistics$ = this.statisticsSubject.asObservable();
  statisticsAvailable = environment.mock;
  private readonly circuitSubject = new BehaviorSubject<'Closed' | 'Open' | 'Half Open'>('Closed');
  readonly circuit$ = this.circuitSubject.asObservable();
  get settings(): Settings { return this.settingsSubject.value; }
  get statistics(): EventStatistics { return this.statisticsSubject.value; }
  refreshHealth(): void {
    if (environment.mock) return;
    this.http.get<HealthApi>(`${environment.apiUrl}/admin/monitoring/health`).subscribe({
      next: health => {
        this.healthSubject.next([
          { name: 'API', status: health.api },
          { name: 'SQL Server', status: health.database },
          { name: 'Service Bus', status: health.serviceBus },
          { name: 'Azure Function', status: health.function },
          { name: 'SignalR', status: health.signalR }
        ]);
        this.circuitSubject.next(health.circuitBreaker);
      },
      error: () => { this.healthSubject.next([]); this.toast.show('Unable to retrieve system health.', 'error'); }
    });
  }
  refreshStatistics(): void {
    if (environment.mock) return;
    this.http.get<EventStatistics>(`${environment.apiUrl}/admin/monitoring/statistics`).subscribe({
      next: statistics => { this.statisticsSubject.next(statistics); this.statisticsAvailable = true; },
      error: () => { this.statisticsAvailable = false; this.toast.show('Unable to retrieve event statistics.', 'error'); }
    });
  }
  loadSettings(): void {
    if (environment.mock) return;
    this.http.get<Settings>(`${environment.apiUrl}/admin/settings`).subscribe({
      next: settings => this.settingsSubject.next(settings),
      error: () => this.toast.show('Unable to load resilience settings.', 'error')
    });
  }
  save(settings: Settings): Observable<void> {
    if (environment.mock) {
      this.settingsSubject.next({ ...settings });
      return of(void 0);
    }
    return this.http.put<void>(`${environment.apiUrl}/admin/settings`, settings).pipe(
      tap(() => this.settingsSubject.next({ ...settings }))
    );
  }
  setHealth(name: string, status: SystemHealth['status']): void {
    this.healthSubject.next(this.healthSubject.value.map(item => item.name === name ? { ...item, status } : item));
  }
}

@Injectable({ providedIn: 'root' })
export class ResilienceService {
  private readonly events = inject(EventService);
  private readonly admin = inject(AdminService);
  private readonly signalr = inject(SignalRService);
  private readonly toast = inject(ToastService);
  private readonly http = inject(HttpClient);
  private readonly circuitSubject = new BehaviorSubject<'Closed' | 'Open' | 'Half Open'>('Closed');
  readonly circuit$ = environment.mock ? this.circuitSubject.asObservable() : this.admin.circuit$;
  private readonly activitySubject = new BehaviorSubject<string[]>(environment.mock ? ['Workers ready. Circuit breaker closed.'] : []);
  readonly activity$ = this.activitySubject.asObservable();
  private log(message: string): void { this.activitySubject.next([message, ...this.activitySubject.value].slice(0, 12)); }
  fail(name: 'Service Bus' | 'Azure Function'): void {
    if (!environment.mock) {
      const path = name === 'Service Bus' ? 'service-bus-failure' : 'function-failure';
      this.http.post(`${environment.apiUrl}/admin/monitoring/simulate/${path}`, {}).subscribe({
        next: () => {
          this.toast.show(`${name} failure simulated; events remain recoverable.`, 'warning');
          this.log(`${name} failure requested from the server.`);
          this.admin.refreshHealth();
          this.events.refresh();
        },
        error: () => this.toast.show(`Unable to simulate ${name} failure.`, 'error')
      });
      return;
    }
    const settings = this.admin.settings;
    this.admin.setHealth(name, 'Unhealthy');
    const event = this.events.create(`${name} Failure`, { message: `${name} unavailable. Fallback notification delivered.` }, 'Failed');
    this.events.notify(event); this.toast.show(`${name} unavailable`, 'error');
    this.log(`${name} unavailable. Request timed out after ${settings.timeout} ms; fallback delivered.`);
    const retryDelay = Math.max(100, settings.retryDelay);
    for (let attempt = 1; attempt <= settings.maxAttempts; attempt++) {
      setTimeout(() => {
        this.events.update(event.eventId, { retryCount: attempt, processingStatus: 'Failed', error: 'Service unavailable' });
        this.log(`Attempt ${attempt} failed; ${name} is unavailable.`);
        if (attempt === settings.circuitThreshold) { this.circuitSubject.next('Open'); this.log('Circuit opened after repeated failures.'); }
        if (attempt === settings.maxAttempts) {
          if (settings.dlqEnabled) this.events.toDlq(event);
          setTimeout(() => {
            this.circuitSubject.next('Half Open'); this.log('Circuit half open. Testing recovery.');
            setTimeout(() => {
              this.admin.setHealth(name, 'Healthy'); this.circuitSubject.next('Closed');
              this.log(`${name} recovered. Circuit closed.`);
            }, 1000);
          }, Math.max(1000, settings.circuitDuration * 1000));
        }
      }, attempt * retryDelay);
    }
  }
  duplicate(): void {
    if (!environment.mock) {
      this.http.post<{ message: string }>(`${environment.apiUrl}/admin/monitoring/duplicate-event`, {}).subscribe({
        next: result => { this.log(result.message); this.toast.show(result.message, 'info'); this.events.refresh(); },
        error: () => this.toast.show('Unable to submit a duplicate event.', 'error')
      });
      return;
    }
    const event = this.events.events.find(e => e.eventId === 'EVT-003');
    if (event) { this.events.notify(event); this.log('EVT-003 duplicate detected and ignored.'); }
  }
  dlq(): void {
    if (!environment.mock) {
      this.http.post<{ eventId: string }>(`${environment.apiUrl}/admin/monitoring/send-to-dlq`, {}).subscribe({
        next: result => { this.log(`${result.eventId} moved to dead-letter queue.`); this.toast.show('Event moved to DLQ.', 'warning'); this.events.refresh(); this.admin.refreshStatistics(); },
        error: () => this.toast.show('Unable to send an event to DLQ.', 'error')
      });
      return;
    }
    const event = this.events.create('Delivery Failed', {}, 'Failed'); this.events.toDlq(event); this.log(`${event.eventId} moved to dead-letter queue.`);
  }
  async disconnect(): Promise<void> {
    if (!environment.mock) {
      this.http.post(`${environment.apiUrl}/admin/monitoring/simulate/signalr-disconnect`, {}).subscribe({
        error: () => this.toast.show('Unable to record the SignalR simulation.', 'error')
      });
    }
    await this.signalr.disconnect(); this.admin.setHealth('SignalR', 'Disconnected'); this.log('SignalR disconnected; messages will be queued.');
    if (this.admin.settings.autoReconnect) setTimeout(() => { void this.signalr.reconnect().then(() => { this.admin.setHealth('SignalR', 'Connected'); this.log('SignalR reconnected; missed messages synchronized.'); }); }, 3000);
    else this.log('Automatic reconnect is disabled. Reconnect from the notifications page.');
  }
  generate(): void {
    if (!environment.mock) {
      this.http.post(`${environment.apiUrl}/admin/events/generate-test-events`, { count: 100 }).subscribe({
        next: () => {
          this.log('100 events accepted by the server for asynchronous processing.');
          this.toast.show('100 events queued for processing.', 'success');
          this.events.refresh();
          this.admin.refreshStatistics();
        },
        error: () => this.toast.show('Unable to generate test events.', 'error')
      });
      return;
    }
    this.log('100 events queued across 4 isolated workers.');
    for (let i = 0; i < 100; i++) {
      const event = this.events.create(i % 2 ? 'Order Update' : 'Payment Success', { message: `Simulated event ${i + 1} processed.` });
      setTimeout(() => this.events.update(event.eventId, { processingStatus: 'Processing' }), 100 + (i % 4) * 150);
      setTimeout(() => {
        if (i % 10 === 0) {
          this.events.update(event.eventId, { processingStatus: 'Failed', retryCount: 1, error: 'Worker timeout' });
          setTimeout(() => {
            if (i % 20 === 0 && this.admin.settings.dlqEnabled) this.events.toDlq(event);
            else { this.events.update(event.eventId, { processingStatus: 'Sent', retryCount: 2, error: '' }); this.events.notify({ ...event, processingStatus: 'Sent' }); }
          }, 1200);
        } else { this.events.update(event.eventId, { processingStatus: 'Sent' }); this.events.notify({ ...event, processingStatus: 'Sent' }); }
      }, 700 + (i % 4) * 200);
    }
  }
  attempts(event: EventModel): RetryAttempt[] {
    if (!environment.mock && event.attempts) return event.attempts;
    const reasons = ['Timeout', 'Service Unavailable', 'Connection Failed'];
    return Array.from({ length: event.retryCount }, (_, index) => ({ attempt: index + 1, reason: reasons[index % reasons.length], timestamp: `2026-11-20T10:${45 + index}:00` }));
  }
}
