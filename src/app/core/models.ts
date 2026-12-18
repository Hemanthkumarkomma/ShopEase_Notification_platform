export type ProcessingStatus = 'Pending' | 'Processing' | 'Sent' | 'Failed' | 'DLQ';
export type ConnectionStatus = 'Connected' | 'Connecting' | 'Reconnecting' | 'Disconnected' | 'Failed';
export type NotificationCategory = 'Payment' | 'Orders' | 'System';
export interface Product { id: string; name: string; price: number; icon: string; color: string; }
export interface CartItem { product: Product; quantity: number; }
export interface User { name: string; email: string; phone: string; role: 'customer' | 'admin'; }
export interface EventModel { eventId: string; eventType: string; userId: string; timestamp: string; payload: Record<string, unknown>; processingStatus: ProcessingStatus; retryCount: number; correlationId: string; processingTime?: number; error?: string; }
export interface PaymentEvent extends EventModel { payload: { orderId: string; amount: number }; }
export interface OrderEvent extends EventModel { payload: { orderId: string }; }
export interface RegistrationEvent extends EventModel { payload: { email: string }; }
export interface NotificationModel { id: string; eventId: string; title: string; message: string; timestamp: string; category: NotificationCategory; read: boolean; status: string; }
export interface RetryAttempt { attempt: number; reason: string; timestamp: string; }
export interface SystemHealth { name: string; status: 'Healthy' | 'Unhealthy' | 'Connected' | 'Disconnected'; }
export interface Order { id: string; date: string; amount: number; paymentStatus: string; status: string; notificationStatus: string; items?: CartItem[]; }
export interface Settings { maxAttempts: number; retryDelay: number; timeout: number; circuitThreshold: number; circuitDuration: number; dlqEnabled: boolean; autoReconnect: boolean; retention: number; }
