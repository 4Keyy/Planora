using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Mvc.ApplicationParts;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.AspNetCore.Mvc.Infrastructure;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.DependencyInjection;
using Planora.BuildingBlocks.Infrastructure.Configuration;
using Swashbuckle.AspNetCore.Swagger;
using Swashbuckle.AspNetCore.SwaggerGen;

namespace Planora.UnitTests.Services.Infrastructure;

/// <summary>
/// Pins existing OpenAPI component names and checks that literal underscores
/// remain part of each type's identity in the registered schema generator.
/// </summary>
public sealed class PlanoraSwaggerSchemaIdTests
{
    [Theory]
    [InlineData(typeof(Auth.Api.Program), "Auth", "v1.0.0")]
    [InlineData(typeof(Category.Api.Program), "Category", "v1")]
    [InlineData(typeof(Collaboration.Api.Program), "Collaboration", "v1")]
    [InlineData(typeof(Messaging.Api.Program), "Messaging", "v1")]
    [InlineData(typeof(Realtime.Api.Program), "Realtime", "v1")]
    [InlineData(typeof(Todo.Api.Program), "Todo", "v1")]
    [Trait("TestType", "Contract")]
    public void SwaggerCli_UsesOnlyTheServicesHttpContract(Type api, string name, string version)
    {
        // Swashbuckle CLI discovers the exact type and public static method by convention.
        var factory = Assert.Single(api.Assembly.GetTypes(), type => type.Name == "SwaggerHostFactory");
        var create = factory.GetMethod("CreateHost", Type.EmptyTypes);
        Assert.NotNull(create);
        Assert.True(create.IsStatic);
        Assert.Equal(typeof(IHost), create.ReturnType);
        using var host = Assert.IsAssignableFrom<IHost>(create.Invoke(null, null));
        Assert.False(host.Services.GetRequiredService<IHostApplicationLifetime>().ApplicationStarted.IsCancellationRequested);
        Assert.Null(host.Services.GetService<Microsoft.AspNetCore.Hosting.Server.IServer>());
        Assert.Null(host.Services.GetService<StackExchange.Redis.IConnectionMultiplexer>());
        Assert.Null(host.Services.GetService<Microsoft.EntityFrameworkCore.DbContext>());

        var actions = host.Services.GetRequiredService<IActionDescriptorCollectionProvider>()
            .ActionDescriptors.Items.OfType<ControllerActionDescriptor>().ToArray();
        Assert.Contains(actions, action => action.ControllerTypeInfo.Assembly == api.Assembly);
        // Every service also exposes the shared, admin-only system information endpoint.
        var shared = Assert.Single(actions, action => action.ControllerTypeInfo.Assembly != api.Assembly);
        Assert.Equal(typeof(Planora.BuildingBlocks.Infrastructure.Services.SystemInfoController), shared.ControllerTypeInfo.AsType());
        Assert.Equal("GetSystemInfo", shared.ActionName);
        var document = host.Services.GetRequiredService<ISwaggerProvider>().GetSwagger("v1");
        Assert.Equal($"Planora {name} API", document.Info.Title);
        Assert.Equal(version, document.Info.Version);
        Assert.Contains("/system/info", document.Paths.Keys);
        Assert.True(document.Paths.Count > 1);
        Assert.All(document.Paths.Values.SelectMany(path => path.Operations.Values),
            operation => Assert.NotEmpty(operation.Responses));
    }

    [Fact]
    [Trait("TestType", "Contract")]
    [Trait("TestType", "Regression")]
    public void SanitizeSchemaId_PreservesPlainFullName()
    {
        var id = InvokeSanitize("Planora.Auth.Application.Common.DTOs.UserDto");
        Assert.Equal("Planora.Auth.Application.Common.DTOs.UserDto", id);
    }

    [Fact]
    [Trait("TestType", "Contract")]
    [Trait("TestType", "Regression")]
    public void SanitizeSchemaId_ReplacesGenericBrackets()
    {
        var id = InvokeSanitize("Planora.Common.PagedResult<Planora.Auth.UserDto>");
        Assert.Equal("Planora.Common.PagedResult_Planora.Auth.UserDto", id);
        Assert.DoesNotContain("<", id);
        Assert.DoesNotContain(">", id);
    }

    [Fact]
    [Trait("TestType", "Contract")]
    [Trait("TestType", "Regression")]
    public void SanitizeSchemaId_ReplacesNestedGenericSeparator()
    {
        var id = InvokeSanitize("System.Collections.Generic.Dictionary<System.String,System.Int32>");
        Assert.Equal("System.Collections.Generic.Dictionary_System.String_System.Int32", id);
        Assert.DoesNotContain(",", id);
    }

    [Fact]
    [Trait("TestType", "Contract")]
    [Trait("TestType", "Regression")]
    public void SanitizeSchemaId_CollapsesReflectionAssemblyQualifiedNoise()
    {
        // The reflection FullName Swashbuckle hands the delegate for a closed
        // generic looks like the following — backtick, square brackets, commas,
        // spaces, and equals all need to be collapsed to a URI-reference-safe id.
        const string input =
            "Planora.BuildingBlocks.Application.Pagination.PagedResult`1[[" +
            "Planora.Auth.Application.Features.Friendships.Queries.GetFriends.FriendDto, " +
            "Planora.Auth.Application, Version=1.0.0.0, Culture=neutral, " +
            "PublicKeyToken=null]]";

        var id = InvokeSanitize(input);

        // Every illegal char gone:
        foreach (var ch in new[] { '`', '[', ']', ',', ' ', '=' })
        {
            Assert.False(id.Contains(ch), $"id should not contain '{ch}': {id}");
        }
        Assert.Equal(
            "Planora.BuildingBlocks.Application.Pagination.PagedResult_1_" +
            "Planora.Auth.Application.Features.Friendships.Queries.GetFriends.FriendDto_" +
            "Planora.Auth.Application_Version_1.0.0.0_Culture_neutral_PublicKeyToken_null", id);
    }

    [Fact]
    [Trait("TestType", "Contract")]
    [Trait("TestType", "Regression")]
    public void SanitizeSchemaId_NormalisesNestedTypePlusSeparator()
    {
        // CLR FullName for a nested type uses '+' between outer and nested.
        var id = InvokeSanitize("Planora.Outer+Inner");
        Assert.Equal("Planora.Outer.Inner", id);
    }

    [Fact]
    [Trait("TestType", "Contract")]
    public void SanitizeSchemaId_TolesNullAndEmpty()
    {
        Assert.Equal(string.Empty, InvokeSanitize(null));
        Assert.Equal(string.Empty, InvokeSanitize(string.Empty));
    }

    [Fact]
    [Trait("TestType", "Contract")]
    [Trait("TestType", "Regression")]
    public void SanitizeSchemaId_IsDeterministic()
    {
        const string input = "Planora.Common.PagedResult<Planora.Auth.UserDto>";
        Assert.Equal(InvokeSanitize(input), InvokeSanitize(input));
    }

    [Fact]
    [Trait("TestType", "Contract")]
    [Trait("TestType", "Regression")]
    public void SanitizeSchemaId_DistinguishesGenericArguments()
    {
        // Two CLR types that share short-name `Result` are distinguished by their
        // type arguments. The sanitiser must not collapse them.
        var a = InvokeSanitize("Planora.BuildingBlocks.Domain.Result<Planora.Auth.UserDto>");
        var b = InvokeSanitize("Planora.BuildingBlocks.Domain.Result<Planora.Todo.TodoDto>");
        Assert.NotEqual(a, b);
    }

    [Fact]
    [Trait("TestType", "Contract")]
    [Trait("TestType", "Regression")]
    public void SanitizeSchemaId_OnlyTouchesIllegalCharacters()
    {
        var id = InvokeSanitize("Planora_Foo.Bar_v2.Baz3");
        Assert.Equal("Planora_Foo.Bar_v2.Baz3", id);
    }

    [Theory]
    [InlineData("Example.A__B", "Example.A__B")]
    [InlineData("Example.Item_", "Example.Item_")]
    [InlineData("Example.Outer+__Item__", "Example.Outer.__Item__")]
    [InlineData("Example.Page<Example.Item_>", "Example.Page_Example.Item_")]
    [InlineData("Example.Page`1[[Example.Item_, Example]]", "Example.Page_1_Example.Item__Example")]
    [Trait("TestType", "Regression")]
    public void SanitizeSchemaId_PreservesLiteralUnderscores(string input, string expected)
    {
        Assert.Equal(expected, InvokeSanitize(input));
    }

    private sealed record A_B(int First);
    private sealed record A__B(int Second);
    private sealed record Item(int Third);
    private sealed record Item_(int Fourth);

    [Theory]
    [InlineData(typeof(A_B), typeof(A__B))]
    [InlineData(typeof(Item), typeof(Item_))]
    [Trait("TestType", "Contract")]
    [Trait("TestType", "Regression")]
    public void SchemaGenerator_ResolvesBothTypesRegardlessOfRegistrationOrder(Type first, Type second)
    {
        using var provider = new ServiceCollection()
            .AddLogging()
            .AddPlanoraSwaggerGen("Schema contracts", "Test document")
            .BuildServiceProvider();
        var generator = provider.GetRequiredService<ISchemaGenerator>();

        foreach (var order in new[] { new[] { first, second }, new[] { second, first } })
        {
            var repository = new SchemaRepository();
            foreach (var type in order)
            {
                var schema = generator.GenerateSchema(type, repository);
                var expectedId = type.FullName!.Replace('+', '.');
                Assert.Equal(expectedId, schema.Reference.Id);
                Assert.Contains(expectedId, repository.Schemas.Keys);
            }
            Assert.Equal(2, repository.Schemas.Count);
        }
    }

    [Theory]
    [InlineData(typeof(Auth.Api.Program))]
    [InlineData(typeof(Category.Api.Program))]
    [InlineData(typeof(Collaboration.Api.Program))]
    [InlineData(typeof(Messaging.Api.Program))]
    [InlineData(typeof(Realtime.Api.Program))]
    [InlineData(typeof(Todo.Api.Program))]
    [Trait("TestType", "Contract")]
    [Trait("TestType", "Regression")]
    public void SwaggerV1_AssignsDistinctComponentIdsPerService(Type api)
    {
        // Discover one service's controllers without running its startup or opening a port.
        var builder = WebApplication.CreateEmptyBuilder(new WebApplicationOptions
        {
            ApplicationName = api.Assembly.GetName().Name,
            EnvironmentName = "Testing"
        });
        builder.Services.AddControllers().ConfigureApplicationPartManager(parts =>
        {
            parts.ApplicationParts.Clear();
            parts.ApplicationParts.Add(new AssemblyPart(api.Assembly));
        });
        builder.Services.AddPlanoraSwaggerGen("Schema contracts", "Test document");

        // Observe the registered selector before the component dictionary deduplicates keys.
        var idsByType = new Dictionary<Type, string>();
        builder.Services.PostConfigure<SchemaGeneratorOptions>(options =>
        {
            var selectId = options.SchemaIdSelector;
            options.SchemaIdSelector = type => idsByType[type] = selectId(type);
        });

        using var provider = builder.Services.BuildServiceProvider();
        var document = provider.GetRequiredService<ISwaggerProvider>().GetSwagger("v1");

        Assert.NotEmpty(document.Paths);
        Assert.NotEmpty(idsByType);
        Assert.Distinct(idsByType.Values);
        Assert.Equal(idsByType.Values.Order(StringComparer.Ordinal),
            document.Components.Schemas.Keys.Order(StringComparer.Ordinal));
    }

    private static string InvokeSanitize(string? fullName)
    {
        // SanitizeSchemaId is `internal` — call through reflection so the test
        // does not require InternalsVisibleTo to be configured for the
        // BuildingBlocks.Infrastructure assembly.
        var method = typeof(PlanoraSwaggerExtensions).GetMethod(
            "SanitizeSchemaId",
            System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Static)
            ?? throw new InvalidOperationException("SanitizeSchemaId not found");
        return (string)method.Invoke(null, new object?[] { fullName })!;
    }
}
