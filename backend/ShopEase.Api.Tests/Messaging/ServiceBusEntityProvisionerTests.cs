using Azure;
using Azure.Messaging.ServiceBus;
using Azure.Messaging.ServiceBus.Administration;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;
using ShopEase.Api.Messaging;
using Xunit;

namespace ShopEase.Api.Tests.Messaging;

public sealed class ServiceBusEntityProvisionerTests
{
    private static readonly NullLogger Logger = NullLogger.Instance;

    [Fact]
    public async Task Creates_topic_before_subscription_when_both_are_missing()
    {
        var client = new FakeAdministrationClient();

        await ServiceBusEntityProvisioner.EnsureEntitiesAsync(client, "events", "notifications", Logger, default);

        Assert.Equal(["check-topic:events", "create-topic:events", "check-subscription:events/notifications",
            "create-subscription:events/notifications"], client.Calls);
    }

    [Fact]
    public async Task Existing_entities_are_not_recreated()
    {
        var client = new FakeAdministrationClient { TopicExists = true, SubscriptionExists = true };

        await ServiceBusEntityProvisioner.EnsureEntitiesAsync(client, "events", "notifications", Logger, default);

        Assert.Equal(["check-topic:events", "check-subscription:events/notifications"], client.Calls);
    }

    [Fact]
    public async Task Concurrent_creation_is_accepted_only_after_confirming_entity_exists()
    {
        var client = new FakeAdministrationClient { RaceOnTopic = true, RaceOnSubscription = true };

        await ServiceBusEntityProvisioner.EnsureEntitiesAsync(client, "events", "notifications", Logger, default);

        Assert.Equal(["check-topic:events", "create-topic:events", "check-topic:events",
            "check-subscription:events/notifications", "create-subscription:events/notifications",
            "check-subscription:events/notifications"], client.Calls);
    }

    [Fact]
    public async Task Topic_failure_prevents_subscription_creation()
    {
        var client = new FakeAdministrationClient { FailTopic = true };

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            ServiceBusEntityProvisioner.EnsureEntitiesAsync(client, "events", "notifications", Logger, default));
        Assert.Equal(["check-topic:events", "create-topic:events"], client.Calls);
    }

    [Theory]
    [InlineData(null)]
    [InlineData("")]
    [InlineData("  ")]
    public async Task Empty_connection_string_skips_provisioning(string? connectionString)
    {
        var config = new ConfigurationBuilder().AddInMemoryCollection(
            new Dictionary<string, string?> { ["AzureServiceBus:ConnectionString"] = connectionString }).Build();

        await ServiceBusEntityProvisioner.ProvisionAsync(config, Logger, default);
    }

    [Fact]
    public void Emulator_administration_uses_management_port_without_changing_credentials()
    {
        const string connection = "Endpoint=sb://localhost:5672;SharedAccessKeyName=RootManageSharedAccessKey;SharedAccessKey=emulator;UseDevelopmentEmulator=true";
        var result = ServiceBusEntityProvisioner.GetAdministrationConnectionString(connection);

        Assert.StartsWith("Endpoint=sb://localhost:5300/", result);
        Assert.Contains("SharedAccessKey=emulator", result);
        Assert.Contains("UseDevelopmentEmulator=true", result);
    }

    [Fact]
    public void Cloud_connection_string_is_not_changed()
    {
        const string connection = "Endpoint=sb://example.servicebus.windows.net/;SharedAccessKeyName=test;SharedAccessKey=test";
        Assert.Equal(connection, ServiceBusEntityProvisioner.GetAdministrationConnectionString(connection));
    }

    private sealed class FakeAdministrationClient : ServiceBusAdministrationClient
    {
        public List<string> Calls { get; } = [];
        public bool TopicExists { get; set; }
        public bool SubscriptionExists { get; set; }
        public bool RaceOnTopic { get; init; }
        public bool RaceOnSubscription { get; init; }
        public bool FailTopic { get; init; }

        public override Task<Response<bool>> TopicExistsAsync(string name, CancellationToken cancellationToken = default)
        {
            Calls.Add($"check-topic:{name}");
            return Task.FromResult(Response.FromValue(TopicExists, null!));
        }

        public override Task<Response<TopicProperties>> CreateTopicAsync(string name, CancellationToken cancellationToken = default)
        {
            Calls.Add($"create-topic:{name}");
            if (FailTopic) throw new InvalidOperationException("Topic creation failed.");
            TopicExists = true;
            if (RaceOnTopic) throw new ServiceBusException("Already exists.", ServiceBusFailureReason.MessagingEntityAlreadyExists);
            return Task.FromResult(Response.FromValue<TopicProperties>(null!, null!));
        }

        public override Task<Response<bool>> SubscriptionExistsAsync(
            string topicName, string subscriptionName, CancellationToken cancellationToken = default)
        {
            Calls.Add($"check-subscription:{topicName}/{subscriptionName}");
            return Task.FromResult(Response.FromValue(SubscriptionExists, null!));
        }

        public override Task<Response<SubscriptionProperties>> CreateSubscriptionAsync(
            string topicName, string subscriptionName, CancellationToken cancellationToken = default)
        {
            Calls.Add($"create-subscription:{topicName}/{subscriptionName}");
            SubscriptionExists = true;
            if (RaceOnSubscription) throw new RequestFailedException(409, "Already exists.");
            return Task.FromResult(Response.FromValue<SubscriptionProperties>(null!, null!));
        }
    }
}
