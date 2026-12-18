import { fakeAsync, TestBed, tick, flushMicrotasks, discardPeriodicTasks } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { CartService, EventService, NotificationService, OrderService, PaymentService, ResilienceService, SignalRService } from './services';
import { NotificationModel, Product } from './models';

describe('ShopEase mock services', () => {
  const product: Product = { id: 'phone', name: 'Smartphone', price: 25000, icon: 'smartphone', color: '#fff' };
  beforeEach(() => TestBed.configureTestingModule({ providers: [provideHttpClient()] }));

  it('calculates cart totals as quantities change and removes empty items', () => {
    const cart = TestBed.inject(CartService);
    cart.add(product); cart.add(product);
    expect(cart.count).toBe(2);
    expect(cart.total).toBe(50000);
    cart.change(product.id, -1);
    expect(cart.subtotal).toBe(25000);
    cart.change(product.id, -1);
    expect(cart.items.length).toBe(0);
    expect(cart.total).toBe(0);
  });

  it('ignores a repeated event ID while retaining the first notification', () => {
    const notifications = TestBed.inject(NotificationService);
    const notification: NotificationModel = { id: 'new', eventId: 'unique', title: 'Update', message: 'Delivered', timestamp: new Date().toISOString(), category: 'Orders', read: false, status: 'Sent' };
    const before = notifications.notifications.length;
    expect(notifications.add(notification)).toBeTrue();
    expect(notifications.add({ ...notification, id: 'duplicate' })).toBeFalse();
    expect(notifications.notifications.length).toBe(before + 1);
    notifications.markRead('new');
    expect(notifications.notifications[0].read).toBeTrue();
  });

  it('creates a payment event only after the successful payment completes', fakeAsync(() => {
    const signalr = TestBed.inject(SignalRService);
    void signalr.connect();
    flushMicrotasks();
    const orders = TestBed.inject(OrderService);
    const events = TestBed.inject(EventService);
    const order = orders.create(25000, [{ product, quantity: 1 }]);
    const before = events.events.length;
    TestBed.inject(PaymentService).pay(order, 'success').subscribe();
    expect(events.events.length).toBe(before);
    tick(1200);
    expect(events.events.length).toBe(before + 1);
    expect(events.events[0].eventType).toBe('Payment Success');
    expect(orders.find(order.id)?.paymentStatus).toBe('Successful');
    discardPeriodicTasks();
  }));

  it('marks a timeout as a failed payment rather than a success', fakeAsync(() => {
    const orders = TestBed.inject(OrderService);
    const order = orders.create(25000, [{ product, quantity: 1 }]);
    let message = '';
    TestBed.inject(PaymentService).pay(order, 'timeout').subscribe(value => message = value);
    tick(1200);
    expect(message).toContain('timed out');
    expect(orders.find(order.id)?.paymentStatus).toBe('Failed');
    expect(TestBed.inject(EventService).events[0].eventType).toBe('Payment Failed');
  }));

  it('queues notifications while disconnected and delivers them once after reconnecting', fakeAsync(() => {
    const signalr = TestBed.inject(SignalRService);
    const notifications = TestBed.inject(NotificationService);
    void signalr.connect(); flushMicrotasks();
    void signalr.disconnect(); flushMicrotasks();
    const notification: NotificationModel = { id: 'offline', eventId: 'offline-event', title: 'Offline', message: 'Missed update', timestamp: new Date().toISOString(), category: 'Orders', read: false, status: 'Sent' };
    signalr.receive(notification);
    expect(notifications.notifications.some(n => n.id === 'offline')).toBeFalse();
    void signalr.reconnect(); tick(900); flushMicrotasks(); tick(250);
    expect(notifications.notifications.filter(n => n.eventId === 'offline-event').length).toBe(1);
    tick(5000);
  }));

  it('processes a batch without blocking other workers on failures', fakeAsync(() => {
    void TestBed.inject(SignalRService).connect(); flushMicrotasks();
    const events = TestBed.inject(EventService);
    TestBed.inject(ResilienceService).generate();
    expect(events.events.length).toBe(104);
    tick(2600);
    expect(events.events.filter(e => e.processingStatus === 'Sent').length).toBeGreaterThan(90);
    expect(events.events.filter(e => e.processingStatus === 'DLQ').length).toBe(5);
    tick(5000);
  }));
});
