# API quick reference

Swagger/OpenAPI is served at `/swagger` by the ShopEase API.

| Area | Routes | Access |
|---|---|---|
| Authentication | `POST /api/auth/register`, `login`, `refresh-token`, `logout`; `GET/PUT /api/auth/me` | Public registration/login; JWT otherwise |
| Products | `GET /api/products`, `GET /api/products/{id}`, `POST/PUT/DELETE /api/products/{id}` | Reads public; writes Admin |
| Cart | `GET/POST /api/cart`, `PUT/DELETE /api/cart/items/{id}`, `DELETE /api/cart` | Customer JWT |
| Orders | `POST /api/orders`, `GET /api/orders`, `GET /api/orders/{id}` | Customer JWT |
| Payments | `POST /api/payments`, `GET /api/payments/{id}`, `POST /api/payments/{id}/retry` | Customer JWT; POST requires `Idempotency-Key` |
| Notifications | `/api/notifications`, `/unread`, `/unread-count`, `/since`, `/{id}/read`, `/read-all`, `/preferences` | Customer JWT |
| Admin events | `GET /api/admin/events`, `/events/{eventId}`, `/events/dlq`; retry, DLQ, resolve actions | Admin JWT |
| Monitoring | `/api/admin/monitoring/health`, `/statistics`, `/recent-events`; simulation endpoints | Admin JWT |

Payment totals are derived from the order in SQL Server. `Idempotency-Key` is scoped to the authenticated user and stored with a unique database constraint. Event IDs are unique, and notification creation is protected by a unique `(EventId, UserId)` index.

The internal `POST /api/internal/notifications/{id}/broadcast` endpoint is not a user API; it requires the configured `X-Function-Key` shared with the Azure Function.
