# ShopEase architecture

## Components

- **Angular (`frontend/`)** owns the customer/admin routes, reactive forms, route guards, API services, JWT interceptor, and auto-reconnecting SignalR client.
- **ASP.NET Core (`backend/ShopEase.Api/`)** owns authentication, authorization, price calculations, idempotency, SQL persistence, Swagger, monitoring, and the notification hub.
- **SQL Server** is the durable source of truth for users, refresh tokens, products, carts, orders, payments, events, retries, notifications, idempotency, settings, and health records.
- **Development worker** polls the event table, processes pending messages with bounded and category-isolated concurrency, and persists retry results.
- **Azure Service Bus** is the production event transport. The API's publisher sends outbox records to a topic; the separate Functions app consumes a configured subscription.
- **Azure Functions** validates and processes the event, uses the database's unique `(EventId, UserId)` notification index for deduplication, and calls the API's function-key-protected broadcast endpoint.
- **SignalR** groups authenticated connections by `user:{userId}`. A notification remains in SQL if a connection is unavailable.

## Authentication flow

Registration hashes passwords with ASP.NET Core Identity's `PasswordHasher<User>` and always assigns `Customer`. Login issues a signed JWT with subject, user ID, email, role, and JTI claims plus a random refresh token. Only a hash of the refresh token is stored. Refresh atomically revokes the old token and issues a new pair; logout revokes the supplied token. The API independently enforces `[Authorize]` and `[Authorize(Roles = "Admin")]`.

## Event and notification flow

Business operations first commit their event record to SQL Server. In Development, the hosted processor reads the local outbox. Outside Development, an outbox publisher sends pending messages to Service Bus; the Functions processor consumes them. Notifications are persisted before SignalR delivery. A unique event index and unique notification key make repeat delivery idempotent.

## Retry, circuit breaker, fallback, and bulkhead

Transient processing failures create `RetryAttempt` rows and use bounded exponential backoff with jitter. Exhausted events become `DLQ`; an Admin can inspect, retry, or resolve them. Per-category circuit breakers move through Closed/Open/Half Open; a failed half-open probe reopens the circuit. The local worker caps total concurrency and independently limits Payment, Order, and other event categories. If publication fails, the event remains durable and is retried by the outbox path.

## SignalR recovery

Each user is assigned to their own hub group after JWT validation. Angular reconnects automatically and asks `GET /api/notifications/since` for persisted notifications after the last received timestamp. SignalR is delivery acceleration only; SQL Server is the persistent notification source.
