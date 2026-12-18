using Azure;
using Azure.Messaging.ServiceBus;
using Azure.Messaging.ServiceBus.Administration;

namespace ShopEase.Api.Messaging;

public static class ServiceBusEntityProvisioner
{
    public static async Task ProvisionAsync(
        IConfiguration configuration, ILogger logger, CancellationToken cancellationToken)
    {
        var connectionString = configuration["AzureServiceBus:ConnectionString"];
        if (string.IsNullOrWhiteSpace(connectionString))
        {
            logger.LogInformation("Service Bus entity provisioning skipped: no connection string is configured.");
            return;
        }

        var adminConnectionString = configuration["AzureServiceBus:AdministrationConnectionString"];
        if (string.IsNullOrWhiteSpace(adminConnectionString))
            adminConnectionString = GetAdministrationConnectionString(connectionString);

        var client = new ServiceBusAdministrationClient(adminConnectionString);
        var topic = configuration["AzureServiceBus:TopicName"] ?? "shopease-events";
        var subscription = configuration["AzureServiceBus:SubscriptionName"] ?? "notification-processor";
        await EnsureEntitiesAsync(client, topic, subscription, logger, cancellationToken);
    }

    public static async Task EnsureEntitiesAsync(
        ServiceBusAdministrationClient client, string topic, string subscription,
        ILogger logger, CancellationToken cancellationToken)
    {
        await CreateTopicIfNotExistsAsync(client, topic, logger, cancellationToken);
        await CreateSubscriptionIfNotExistsAsync(client, topic, subscription, logger, cancellationToken);
    }

    public static string GetAdministrationConnectionString(string connectionString)
    {
        var properties = ServiceBusConnectionStringProperties.Parse(connectionString);
        var parts = connectionString.Split(';');
        var useEmulator = parts.Any(part =>
        {
            var separator = part.IndexOf('=');
            return separator >= 0
                && part[..separator].Trim().Equals("UseDevelopmentEmulator", StringComparison.OrdinalIgnoreCase)
                && part[(separator + 1)..].Trim().Equals("true", StringComparison.OrdinalIgnoreCase);
        });
        if (!useEmulator)
            return connectionString;

        var endpoint = new UriBuilder(properties.Endpoint) { Port = 5300 }.Uri.AbsoluteUri;
        for (var i = 0; i < parts.Length; i++)
        {
            var separator = parts[i].IndexOf('=');
            if (separator >= 0 && parts[i][..separator].Trim().Equals("Endpoint", StringComparison.OrdinalIgnoreCase))
            {
                parts[i] = $"Endpoint={endpoint}";
                return string.Join(';', parts);
            }
        }

        throw new FormatException("The Service Bus connection string does not contain an Endpoint.");
    }

    public static async Task CreateTopicIfNotExistsAsync(
        ServiceBusAdministrationClient client, string topic, ILogger logger, CancellationToken cancellationToken)
    {
        if ((await client.TopicExistsAsync(topic, cancellationToken)).Value)
            return;

        try
        {
            await client.CreateTopicAsync(topic, cancellationToken);
            logger.LogInformation("Created Service Bus topic {Topic}.", topic);
        }
        catch (Exception exception) when (
            exception is RequestFailedException { Status: 409 } ||
            exception is ServiceBusException { Reason: ServiceBusFailureReason.MessagingEntityAlreadyExists })
        {
            if (!(await client.TopicExistsAsync(topic, cancellationToken)).Value)
                throw;
            logger.LogInformation("Service Bus topic {Topic} was created concurrently.", topic);
        }
    }

    public static async Task CreateSubscriptionIfNotExistsAsync(
        ServiceBusAdministrationClient client, string topic, string subscription,
        ILogger logger, CancellationToken cancellationToken)
    {
        if ((await client.SubscriptionExistsAsync(topic, subscription, cancellationToken)).Value)
            return;

        try
        {
            await client.CreateSubscriptionAsync(topic, subscription, cancellationToken);
            logger.LogInformation("Created Service Bus subscription {Subscription} on topic {Topic}.", subscription, topic);
        }
        catch (Exception exception) when (
            exception is RequestFailedException { Status: 409 } ||
            exception is ServiceBusException { Reason: ServiceBusFailureReason.MessagingEntityAlreadyExists })
        {
            if (!(await client.SubscriptionExistsAsync(topic, subscription, cancellationToken)).Value)
                throw;
            logger.LogInformation("Service Bus subscription {Subscription} on topic {Topic} was created concurrently.",
                subscription, topic);
        }
    }
}
