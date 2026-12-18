# Database

The API's `ShopEaseDbContext` uses SQL Server and the `ShopEaseDb` database. EF Core migrations are the schema source of truth and are applied during Development startup. LocalDB connection settings are in `backend/ShopEase.Api/appsettings.Development.json`.

For a SQL Server login with permission to create databases, the optional `scripts/create-database.sql` creates the empty database. Then use:

```powershell
dotnet ef database update --project backend\ShopEase.Api\ShopEase.Api.csproj --startup-project backend\ShopEase.Api\ShopEase.Api.csproj
```

Never put production credentials in this directory. Configure connection strings through environment variables or a secret provider.
