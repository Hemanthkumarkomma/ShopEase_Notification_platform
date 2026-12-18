# ShopEase

ShopEase is an Angular storefront backed by an ASP.NET Core API, SQL Server, and an event-driven notification pipeline. Local development can use a SQL-backed event outbox and hosted processor; production can publish persisted events to Azure Service Bus for the isolated Azure Functions processor. Notifications are stored in SQL Server and delivered to connected clients through SignalR.

## Architecture

```text
Angular 19
   | JWT-authenticated REST + SignalR
ASP.NET Core 10 API ---- SQL Server / EF Core migrations
   |                         ^
   +-- local outbox worker --+
   |
   +-- Azure Service Bus --> ShopEase.Functions --> persistent notifications
                                                     |
                                                     +--> SignalR user group
```

See [architecture notes](docs/architecture/overview.md) and [API notes](docs/api/README.md).

## Requirements

- Node.js 22 LTS (Angular CLI 19); npm
- .NET 10 SDK
- SQL Server or SQL Server LocalDB on Windows
- Azure Functions Core Tools v4 only when running the Functions project
- Azure Service Bus credentials only for production-style message delivery

The reference images remain under `Assets/`.

## Run locally

1. Ensure the `MSSQLLocalDB` instance is installed and running. The `ShopEase` connection string is in `backend/ShopEase.Api/appsettings.json`.
2. Configure local-only JWT and seed-account secrets with .NET User Secrets:

   ```powershell
   $bytes = New-Object byte[] 48
   $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create()
   $rng.GetBytes($bytes)
   dotnet user-secrets set "Jwt:Key" ([Convert]::ToBase64String($bytes)) --project backend\ShopEase.Api\ShopEase.Api.csproj
   dotnet user-secrets set "DemoAccounts:CustomerPassword" (Read-Host "Customer seed password") --project backend\ShopEase.Api\ShopEase.Api.csproj
   dotnet user-secrets set "DemoAccounts:AdminPassword" (Read-Host "Admin seed password") --project backend\ShopEase.Api\ShopEase.Api.csproj
   ```

3. Start the API. On first startup, EF Core applies migrations and seeds products and development accounts:

   ```powershell
   dotnet run --project backend\ShopEase.Api\ShopEase.Api.csproj --launch-profile http
   ```

   API: `http://localhost:5214`; Swagger UI: `http://localhost:5214/swagger`.
3. In another terminal, start Angular:

   ```powershell
   npm install --prefix frontend
   npm start --prefix frontend
   ```

   Open `http://localhost:4200`.

### Development accounts

| Role | Email |
|---|---|
| Customer | `customer@shopease.com` |
| Admin | `admin@shopease.com` |

Choose local passwords at the User Secrets prompts. The API requires these secrets for development seeding; no signing key or seed password is committed to the repository.

Register and Login both offer accessible Customer/Admin role cards. In Development, `Registration:AllowAdminRegistration` is enabled in `appsettings.Development.json`: selecting Admin sends `role: "Admin"` and creates an Admin using the same PasswordHasher as Customer registration. Customer sends `role: "Customer"`; omitting the field remains compatible with existing clients. Unsupported roles return HTTP 400. Admin registration requires BOTH the Development environment and the explicit setting; otherwise it returns HTTP 403, even if the setting is enabled in Production. Do not expose this development configuration publicly.

The Login selection is presentational: the authenticated JWT role, never the selected card or cached profile role, determines navigation and access. Both auth endpoints use the same `ConnectionStrings:ShopEase` database and normalize email addresses.

To create a new development Admin, open Register, select Admin, enter a unique email and your chosen password, then submit. Sign in with exactly those credentials. An existing email must still return HTTP 409: registration never overwrites an account, changes its role, or resets its password.

To grant Admin access to an existing Customer in a local Development database without creating a duplicate, stop the API, then run:

```powershell
dotnet run --project backend\ShopEase.Api\ShopEase.Api.csproj --launch-profile http -- --promote-admin=admin@shopease.com
```

This local, development-only command changes the existing account's database role and does not change its password. It never runs through a public API. The command exits without starting the web server; restart the API if needed, then sign out and log in again to obtain an Admin JWT. If the account does not exist, the command fails rather than creating or elevating another user. Development seeding creates `admin@shopease.com` only if it is absent; it does not promote or reset existing accounts.

For an existing `admin@shopease.com` account, use its original password: changing `DemoAccounts:AdminPassword` does not reset an existing database password. Selecting Admin on Login cannot fix a wrong password, a missing account, or an account created in another database. Confirm the API uses the intended `ConnectionStrings:ShopEase` database; no authentication checks should be bypassed. The current User entity has no active/inactive flag.

If the existing development Admin password is unknown, explicitly reset only that account through the local Development-only command. Stop the API first. The password is read from environment configuration, never a command-line password argument or committed configuration:

```powershell
$securePassword = Read-Host "New development Admin password" -AsSecureString
$env:AdminProvisioning__Password = (New-Object System.Net.NetworkCredential('', $securePassword)).Password
try {
    dotnet run --project backend\ShopEase.Api\ShopEase.Api.csproj --launch-profile http -- --reset-admin-password=admin@shopease.com
} finally {
    Remove-Item Env:\AdminProvisioning__Password
}
```

The reset requires an existing Admin account, preserves its role, hashes the new password, and revokes that account's refresh sessions atomically. It neither creates missing users nor promotes Customers. Existing access JWTs expire according to their normal lifetime (15 minutes by default). Restart the API and sign in again. No reset or promotion endpoint is exposed publicly.

To test Customer access, register `customer@shopease.com` through the public registration page with a password of your choice if it is not already seeded; otherwise use its existing password. Login opens `/home`, with Customer navigation and no Dashboard or Monitoring links. Manually opening `/admin/dashboard` or `/admin/monitoring` redirects to `/home`; Customer tokens receive HTTP 403 from `/api/admin/*`.

To test Admin access, log in with `admin@shopease.com` and the password used when that account was first created. It must open `/admin/dashboard`, with Dashboard and Monitoring navigation. Open `/admin/monitoring`, then refresh the browser: the valid stored JWT must retain Admin access. Repeat with Remember me unchecked to exercise session storage. Selecting Customer on Login must still route this authenticated Admin to the Admin dashboard.

## Database and migrations

The API uses SQL Server via `ShopEaseDbContext`; it does not use an in-memory database. Migrations are under `backend/ShopEase.Api/Data/Migrations`. To create a migration:

```powershell
dotnet ef migrations add MigrationName --project backend\ShopEase.Api\ShopEase.Api.csproj --startup-project backend\ShopEase.Api\ShopEase.Api.csproj --output-dir Data\Migrations
dotnet ef database update --project backend\ShopEase.Api\ShopEase.Api.csproj --startup-project backend\ShopEase.Api\ShopEase.Api.csproj
```

The connection string is configurable as `ConnectionStrings__ShopEase`. SQL setup notes and an optional database creation script are in `database/`.

## Authentication and Swagger

Register with `POST /api/auth/register`, then log in with `POST /api/auth/login`. Access tokens are JWTs issued and validated by ASP.NET Core; refresh tokens are stored hashed and rotated. Use Swagger's **Authorize** control with the access token to call protected endpoints. Customer tokens receive `403` from admin endpoints.

Angular attaches access tokens through its HTTP interceptor and attempts refresh after a `401`. Admin self-registration is available only in the explicitly enabled Development configuration, never Production.

## Azure Service Bus and Functions

With an empty `AzureServiceBus:ConnectionString`, the API starts without Service Bus and logs one warning that event delivery is disabled. Events are still saved to the `Events` table with status `Pending`; no publish is attempted and no notifications are created until delivery is enabled. Authentication, dashboards, monitoring and SignalR connections do not require Service Bus. Setting a nonempty connection string (in any environment) enables the real `EventPublisher` and the outbox publisher, which also publishes the stored `Pending` backlog. To process events in-process without Azure in Development, set `AzureServiceBus__UseLocalSimulation=true` (enables the SQL-backed local worker and the admin failure-simulation toggles). For production-style delivery, configure:

- API: `AzureServiceBus__ConnectionString`, `AzureServiceBus__TopicName`, `AzureServiceBus__SubscriptionName`
- Function app: `AzureServiceBusConnection`, `ServiceBusTopic`, `ServiceBusSubscription`
- Both API and Function: a matching `Function__SharedKey` / `ShopEaseApi__FunctionKey` for the internal SignalR broadcast callback
- Function app: `ConnectionStrings__DefaultConnection`, `ShopEaseApi__BaseUrl`

Copy `backend/ShopEase.Functions/local.settings.example.json` to `local.settings.json` for local Functions development and supply secrets locally. The real local event path does not require the Function host.

Before starting the outbox publisher, the API checks and creates the configured topic and subscription if missing. The Service Bus credentials must have management permissions. A provisioning failure is logged and prevents API startup, leaving pending events untouched. The emulator requires a version with administration support and its management port (default `5300`) exposed; the API derives that endpoint from the messaging connection string. If the management endpoint uses a different host or port, set `AzureServiceBus__AdministrationConnectionString` to its full connection string. Ensure the Function app topic and subscription match the API settings.

## Resilience demonstrations

As an Admin, open **Monitoring** to invoke backend scenarios:

- Service Bus/function failure toggles with persisted event recovery
- Duplicate event delivery (the original event identity and unique notification key prevent duplicates)
- Direct DLQ insertion and administrative retry/resolve
- Asynchronous test event generation (1–500; the UI requests 100)
- Client SignalR disconnect/reconnect with missed notification recovery from SQL Server

Retry attempts are stored in SQL Server. Local processing has bounded concurrency and separate per-category concurrency limits. A configurable per-category circuit breaker pauses delivery during repeated failures; retry delay uses exponential backoff with jitter.

## Test and build

```powershell
npm run build --prefix frontend
npm test --prefix frontend -- --browsers=ChromeHeadless
dotnet build ShopEase.sln
dotnet test ShopEase.sln
```

The Angular Karma tests require a compatible local Chrome installation. Backend authentication tests use SQL Server LocalDB by default and create/delete isolated `ShopEaseAuthTests_*` databases. To use another SQL Server instance, set `SHOPEASE_TEST_CONNECTION_STRING`; tests still override its database name with an isolated test database.

## Configuration and production notes

- Development-only values are in `appsettings.Development.json`; production JWT signing keys and SQL/Service Bus credentials must come from a secret manager or environment configuration.
- API production startup requires `Jwt:Key`, `ConnectionStrings:ShopEase`, and Azure Service Bus configuration. The Functions project separately uses `ConnectionStrings:DefaultConnection`.
- CORS origins are configured under `Cors:Origins`; do not use wildcard origins with credentials.
- Payment scenarios are simulations and do not contact a payment gateway.
- Use HTTPS, managed identity/Key Vault, SQL backups, Service Bus topic/subscription provisioning, retention policies, and production observability before deployment.
- The root `src/` directory is retained as found; the runnable Angular application is `frontend/`.
