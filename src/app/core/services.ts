import { Injectable, inject } from '@angular/core';
import { BehaviorSubject, Observable, Subject, delay, of, tap, throwError } from 'rxjs';
import { HubConnection, HubConnectionBuilder } from '@microsoft/signalr';
import { environment } from '../../environments/environment';
import { CartItem, ConnectionStatus, EventModel, NotificationModel, Order, ProcessingStatus, Product, RetryAttempt, Settings, SystemHealth, User } from './models';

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
  private readUser(): User | null {
    try { return JSON.parse(sessionStorage.getItem('shopease-user') || localStorage.getItem('shopease-user') || 'null') as User | null; }
    catch { return null; }
  }
  private readonly subject = new BehaviorSubject<User | null>(this.readUser());
  readonly user$ = this.subject.asObservable();
  get user(): User | null { return this.subject.value; }
  login(email: string, password: string, role: User['role'], remember: boolean): Observable<User> {
    const normalized = email.trim().toLowerCase();
    if (!password || (role === 'admin' && normalized !== 'admin@shopease.com') || (role === 'customer' && normalized === 'admin@shopease.com')) {
      return throwError(() => new Error('Please check your email, password and selected account type.'));
    }
    const user: User = { name: role === 'admin' ? 'Admin' : 'ShopEase Customer', email: normalized, phone: '', role };
    sessionStorage.removeItem('shopease-user'); localStorage.removeItem('shopease-user');
    (remember ? localStorage : sessionStorage).setItem('shopease-user', JSON.stringify(user));
    this.subject.next(user);
    return of(user).pipe(delay(500));
  }
  register(user: Omit<User, 'role'>): Observable<void> {
    if (user.email.toLowerCase() === 'admin@shopease.com') return throwError(() => new Error('This email cannot be registered as a customer.'));
    return of(void 0).pipe(delay(600));
  }
  update(user: User): void {
    this.subject.next(user);
    const storage = localStorage.getItem('shopease-user') ? localStorage : sessionStorage;
    storage.setItem('shopease-user', JSON.stringify(user));
  }
  logout(): void { sessionStorage.removeItem('shopease-user'); localStorage.removeItem('shopease-user'); this.subject.next(null); }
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
  getProducts(): Observable<Product[]> { return of(this.products).pipe(delay(200)); }
}

@Injectable({ providedIn: 'root' })
export class CartService {
  private readonly subject = new BehaviorSubject<CartItem[]>([]);
  readonly items$ = this.subject.asObservable();
  get items(): CartItem[] { return this.subject.value; }
  get count(): number { return this.items.reduce((sum, item) => sum + item.quantity, 0); }
  get subtotal(): number { return this.items.reduce((sum, item) => sum + item.product.price * item.quantity, 0); }
  get delivery(): number { return !this.subtotal || this.subtotal >= 1000 ? 0 : 99; }
  get total(): number { return this.subtotal + this.delivery; }
  add(product: Product): void {
    const found = this.items.find(item => item.product.id === product.id);
    this.subject.next(found ? this.items.map(item => item === found ? { ...item, quantity: item.quantity + 1 } : item) : [...this.items, { product, quantity: 1 }]);
  }
  change(productId: string, amount: number): void {
    this.subject.next(this.items.map(item => item.product.id === productId ? { ...item, quantity: item.quantity + amount } : item).filter(item => item.quantity > 0));
  }
  remove(productId: string): void { this.subject.next(this.items.filter(item => item.product.id !== productId)); }
  clear(): void { this.subject.next([]); }
}

@Injectable({ providedIn: 'root' })
export class NotificationService {
  private readonly seed: NotificationModel[] = [
    { id: 'n1', eventId: 'EVT-001', title: 'Payment Successful', message: 'Your payment of ₹90,000 was successful.', timestamp: '2026-11-20T10:32:00', category: 'Payment', read: false, status: 'Sent' },
    { id: 'n2', eventId: 'EVT-002', title: 'Order Shipped', message: 'Order #ORD-1001 has been shipped.', timestamp: '2026-11-20T10:40:00', category: 'Orders', read: false, status: 'Sent' },
    { id: 'n3', eventId: 'EVT-003', title: 'Payment Failed', message: 'Payment service unavailable. Retry attempts: 3', timestamp: '2026-11-20T10:47:00', category: 'Payment', read: false, status: 'Failed' },
    { id: 'n4', eventId: 'EVT-004', title: 'Welcome to ShopEase!', message: 'Thanks for joining us.', timestamp: '2026-11-20T09:00:00', category: 'System', read: true, status: 'Sent' }
  ];
  private readonly subject = new BehaviorSubject<NotificationModel[]>(this.seed);
  private readonly processed = new Set(this.seed.map(n => n.eventId));
  readonly notifications$ = this.subject.asObservable();
  readonly preferences = [
    { label: 'Payment notifications', description: 'Payment confirmations and updates', enabled: true },
    { label: 'Order notifications', description: 'Shipping and delivery updates', enabled: true },
    { label: 'Promotional notifications', description: 'Offers and recommendations', enabled: false },
    { label: 'System notifications', description: 'Important account updates', enabled: true }
  ];
  get notifications(): NotificationModel[] { return this.subject.value; }
  get unreadCount(): number { return this.notifications.filter(n => !n.read).length; }
  add(notification: NotificationModel): boolean {
    if (this.processed.has(notification.eventId)) return false;
    this.processed.add(notification.eventId);
    const preferenceIndex = notification.category === 'Payment' ? 0 : notification.category === 'Orders' ? 1 : 3;
    if (!this.preferences[preferenceIndex].enabled) return true;
    this.subject.next([notification, ...this.notifications]);
    return true;
  }
  markRead(key: string): void { this.subject.next(this.notifications.map(n => n.id === key ? { ...n, read: true } : n)); }
  markAllRead(): void { this.subject.next(this.notifications.map(n => ({ ...n, read: true }))); }
  getMissedNotifications(lastReceivedTimestamp: string): Observable<NotificationModel[]> {
    return of(this.notifications.filter(n => n.timestamp > lastReceivedTimestamp)).pipe(delay(250));
  }
}

@Injectable({ providedIn: 'root' })
export class SignalRService {
  private readonly notifications = inject(NotificationService);
  private readonly toast = inject(ToastService);
  private readonly admin = inject(AdminService);
  private readonly state = new BehaviorSubject<ConnectionStatus>('Disconnected');
  private readonly incoming = new Subject<NotificationModel>();
  private readonly errors = new Subject<string>();
  private connection?: HubConnection;
  private lastReceived = now();
  private missed: NotificationModel[] = [];
  readonly state$ = this.state.asObservable();
  onNotification(): Observable<NotificationModel> { return this.incoming.asObservable(); }
  onConnectionStateChanged(): Observable<ConnectionStatus> { return this.state$; }
  onError(): Observable<string> { return this.errors.asObservable(); }
  getConnectionStatus(): ConnectionStatus { return this.state.value; }
  async connect(): Promise<void> {
    if (this.state.value === 'Connected' || this.state.value === 'Connecting') return;
    this.state.next('Connecting');
    if (environment.mock) { this.state.next('Connected'); this.admin.setHealth('SignalR', 'Connected'); return; }
    const builder = new HubConnectionBuilder().withUrl(environment.signalRUrl);
    this.connection = (this.admin.settings.autoReconnect ? builder.withAutomaticReconnect() : builder).build();
    this.connection.on('Notification', (n: NotificationModel) => this.receive(n));
    this.connection.onreconnecting(() => this.state.next('Reconnecting'));
    this.connection.onreconnected(() => { this.state.next('Connected'); this.admin.setHealth('SignalR', 'Connected'); this.syncMissed(); });
    this.connection.onclose(() => { this.state.next('Disconnected'); this.admin.setHealth('SignalR', 'Disconnected'); });
    try { await this.connection.start(); this.state.next('Connected'); this.admin.setHealth('SignalR', 'Connected'); }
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
    if (this.notifications.add(n)) { this.lastReceived = n.timestamp; this.incoming.next(n); }
    else this.toast.show('Duplicate event ignored', 'warning');
  }
  private syncMissed(): void {
    this.notifications.getMissedNotifications(this.lastReceived).subscribe(items => items.forEach(item => this.notifications.add(item)));
    const queued = this.missed.splice(0); queued.forEach(n => this.receive(n));
    this.toast.show('SignalR reconnected', 'success');
  }
}

@Injectable({ providedIn: 'root' })
export class EventService {
  private readonly signalr = inject(SignalRService);
  private readonly toast = inject(ToastService);
  private readonly subject = new BehaviorSubject<EventModel[]>([
    this.seed('EVT-001', 'Payment Success', 'Sent', 0),
    this.seed('EVT-002', 'Order Shipped', 'Sent', 0),
    this.seed('EVT-003', 'Payment Failed', 'Failed', 3, 'Connection failed'),
    this.seed('EVT-004', 'User Registered', 'Sent', 0)
  ]);
  readonly events$ = this.subject.asObservable();
  get events(): EventModel[] { return this.subject.value; }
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
    this.update(event.eventId, { processingStatus: 'Processing', retryCount: event.retryCount + 1, error: '' });
    setTimeout(() => {
      this.update(event.eventId, { processingStatus: 'Sent' });
      this.notify({ ...event, processingStatus: 'Sent', retryCount: event.retryCount + 1 });
      this.toast.show(`${event.eventId} retried successfully`, 'success');
    }, 1000);
  }
  toDlq(event: EventModel): void { this.update(event.eventId, { processingStatus: 'DLQ' }); this.toast.show(`${event.eventId} moved to DLQ`, 'warning'); }
}

@Injectable({ providedIn: 'root' })
export class OrderService {
  private readonly subject = new BehaviorSubject<Order[]>([
    { id: 'ORD-1001', date: '2026-11-20T10:30:00', amount: 90000, paymentStatus: 'Successful', status: 'Shipped', notificationStatus: 'Sent' },
    { id: 'ORD-1002', date: '2026-11-19T13:15:00', amount: 25000, paymentStatus: 'Pending', status: 'Processing', notificationStatus: 'Pending' },
    { id: 'ORD-1003', date: '2026-11-18T10:45:00', amount: 2000, paymentStatus: 'Failed', status: 'Failed', notificationStatus: 'Sent' }
  ]);
  readonly orders$ = this.subject.asObservable();
  get orders(): Order[] { return this.subject.value; }
  create(amount: number, items: CartItem[]): Order {
    const order: Order = { id: `ORD-${1004 + this.orders.length - 3}`, date: now(), amount, items, paymentStatus: 'Pending', status: 'Processing', notificationStatus: 'Pending' };
    this.subject.next([order, ...this.orders]); return order;
  }
  update(idValue: string, patch: Partial<Order>): void { this.subject.next(this.orders.map(o => o.id === idValue ? { ...o, ...patch } : o)); }
  find(idValue: string): Order | undefined { return this.orders.find(order => order.id === idValue); }
}

@Injectable({ providedIn: 'root' })
export class PaymentService {
  private readonly events = inject(EventService);
  private readonly orders = inject(OrderService);
  pay(order: Order, result: 'success' | 'failure' | 'timeout' | 'gateway'): Observable<string> {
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

@Injectable({ providedIn: 'root' })
export class AdminService {
  private readonly healthSubject = new BehaviorSubject<SystemHealth[]>([
    { name: 'API', status: 'Healthy' }, { name: 'SQL Server', status: 'Healthy' },
    { name: 'Service Bus', status: 'Healthy' }, { name: 'Azure Function', status: 'Healthy' }, { name: 'SignalR', status: 'Connected' }
  ]);
  readonly health$ = this.healthSubject.asObservable();
  private readonly settingsSubject = new BehaviorSubject<Settings>({ maxAttempts: 3, retryDelay: 1000, timeout: 5000, circuitThreshold: 3, circuitDuration: 10, dlqEnabled: true, autoReconnect: true, retention: 30 });
  readonly settings$ = this.settingsSubject.asObservable();
  get settings(): Settings { return this.settingsSubject.value; }
  save(settings: Settings): void { this.settingsSubject.next({ ...settings }); }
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
  private readonly circuitSubject = new BehaviorSubject<'Closed' | 'Open' | 'Half Open'>('Closed');
  readonly circuit$ = this.circuitSubject.asObservable();
  private readonly activitySubject = new BehaviorSubject<string[]>(['Workers ready. Circuit breaker closed.']);
  readonly activity$ = this.activitySubject.asObservable();
  private log(message: string): void { this.activitySubject.next([message, ...this.activitySubject.value].slice(0, 12)); }
  fail(name: 'Service Bus' | 'Azure Function'): void {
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
    const event = this.events.events.find(e => e.eventId === 'EVT-003');
    if (event) { this.events.notify(event); this.log('EVT-003 duplicate detected and ignored.'); }
  }
  dlq(): void { const event = this.events.create('Delivery Failed', {}, 'Failed'); this.events.toDlq(event); this.log(`${event.eventId} moved to dead-letter queue.`); }
  async disconnect(): Promise<void> {
    await this.signalr.disconnect(); this.admin.setHealth('SignalR', 'Disconnected'); this.log('SignalR disconnected; messages will be queued.');
    if (this.admin.settings.autoReconnect) setTimeout(() => { void this.signalr.reconnect().then(() => { this.admin.setHealth('SignalR', 'Connected'); this.log('SignalR reconnected; missed messages synchronized.'); }); }, 3000);
    else this.log('Automatic reconnect is disabled. Reconnect from the notifications page.');
  }
  generate(): void {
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
    const reasons = ['Timeout', 'Service Unavailable', 'Connection Failed'];
    return Array.from({ length: event.retryCount }, (_, index) => ({ attempt: index + 1, reason: reasons[index % reasons.length], timestamp: `2026-11-20T10:${45 + index}:00` }));
  }
}
