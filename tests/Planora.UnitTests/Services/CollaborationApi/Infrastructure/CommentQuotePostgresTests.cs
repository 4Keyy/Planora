using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Planora.BuildingBlocks.Application.Context;
using Planora.BuildingBlocks.Infrastructure.Middleware;
using Planora.Collaboration.Api.Controllers;
using Planora.Collaboration.Application;
using Planora.Collaboration.Application.Services;
using Planora.Collaboration.Domain.Entities;
using Planora.Collaboration.Infrastructure;
using Planora.Collaboration.Infrastructure.Persistence;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;

namespace Planora.UnitTests.Services.CollaborationApi.Infrastructure;

[Trait("TestType", "Integration")]
public sealed class CommentQuotePostgresTests
{
    [PostgresFact]
    public Task FullName_OrdinaryCommentStoresBothHundredCharacterNames() =>
        CheckNameAsync(quote: false);

    [PostgresFact]
    public Task FullName_ReplyKeepsTheQuotedAuthorsNewNameAndTheOriginalSnapshot() =>
        CheckNameAsync(quote: true);

    private static async Task CheckNameAsync(bool quote)
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new CollaborationDbContext(database.Options<CollaborationDbContext>());
        var task = Guid.NewGuid();
        var user = Guid.NewGuid();
        var author = Guid.NewGuid();
        var fullName = new string('Я', 100) + " " + new string('Z', 100);
        var original = Comment.Create(task, author, "Earlier name", "Original");
        var actorName = quote ? "Editor" : fullName;
        await using var app = await StartAsync(db, task, user, actorName,
            new Dictionary<Guid, UserProfile> { [author] = new(fullName, null) });
        db.Comments.Add(original);
        await db.SaveChangesAsync();
        using var client = new HttpClient { BaseAddress = new Uri(app.Urls.Single()) };
        var path = $"/api/v1/comments/{task}";
        using var response = await client.PostAsJsonAsync(path, new
        {
            content = "New message",
            replyTo = quote ? new { type = "comment", id = original.Id } : null
        });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var created = await response.Content.ReadFromJsonAsync<JsonElement>();
        var id = created.GetProperty("id").GetGuid();
        Assert.Equal(fullName, created.GetProperty(quote ? "replyToAuthorName" : "authorName").GetString());
        var rows = await db.Comments.AsNoTracking().ToDictionaryAsync(c => c.Id);
        Assert.Equal("Earlier name", rows[original.Id].AuthorName);
        Assert.Equal(actorName, rows[id].AuthorName);
        Assert.Equal(quote ? fullName : null, rows[id].ReplyToAuthorName);
        var list = await client.GetFromJsonAsync<JsonElement>(path);
        var item = list.GetProperty("items").EnumerateArray().Single(c => c.GetProperty("id").GetGuid() == id);
        Assert.Equal(fullName, item.GetProperty(quote ? "replyToAuthorName" : "authorName").GetString());
        var events = await db.OutboxMessages.CountAsync();
        Assert.True(events > 0);

        // A failed append cannot leave a message or outgoing events behind.
        await db.Database.ExecuteSqlRawAsync("""
            ALTER TABLE collaboration."OutboxMessages" ADD CONSTRAINT reject_new_events CHECK (false) NOT VALID
            """);
        using var failure = await client.PostAsJsonAsync(path, new { content = "Rejected" });
        Assert.Equal(HttpStatusCode.InternalServerError, failure.StatusCode);
        Assert.Equal(2, await db.Comments.CountAsync());
        Assert.Equal(events, await db.OutboxMessages.CountAsync());
    }

    [PostgresFact]
    public async Task ReplyPreview_PreservesUnicodeAcrossStoredSnapshotAndEditedLiveQuote()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new CollaborationDbContext(database.Options<CollaborationDbContext>());
        var task = Guid.NewGuid();
        var user = Guid.NewGuid();
        await using var app = await StartAsync(db, task, user);
        using var client = new HttpClient { BaseAddress = new Uri(app.Urls.Single()) };
        var path = $"/api/v1/comments/{task}";
        var prefix = new string('a', 298);
        using var original = await client.PostAsJsonAsync(path, new { content = prefix + "😀x" });
        Assert.Equal(HttpStatusCode.Created, original.StatusCode);
        var target = (await original.Content.ReadFromJsonAsync<JsonElement>()).GetProperty("id").GetGuid();

        using var response = await client.PostAsJsonAsync(path, new
        {
            content = "A reply",
            replyTo = new { type = "comment", id = target }
        });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var reply = await response.Content.ReadFromJsonAsync<JsonElement>();
        var id = reply.GetProperty("id").GetGuid();
        var expected = prefix + "…";
        Assert.Equal(expected, reply.GetProperty("replyToPreview").GetString());
        Assert.Equal(expected, await ReadPreviewAsync());
        var edited = new string('b', 297) + "😀";
        using var update = await client.PutAsJsonAsync($"{path}/{target}", new { content = edited + "xy" });
        Assert.Equal(HttpStatusCode.OK, update.StatusCode);
        Assert.Equal(edited + "…", await ReadPreviewAsync());
        var saved = await db.Comments.AsNoTracking().SingleAsync(c => c.Id == id);
        Assert.Equal(expected, saved.ReplyToPreview);
        Assert.True(await db.OutboxMessages.AnyAsync());

        async Task<string?> ReadPreviewAsync()
        {
            var list = await client.GetFromJsonAsync<JsonElement>(path);
            return list.GetProperty("items").EnumerateArray().Single(c => c.GetProperty("id").GetGuid() == id)
                .GetProperty("replyToPreview").GetString();
        }
    }

    private static async Task<WebApplication> StartAsync(CollaborationDbContext db, Guid task, Guid user,
        string actorName = "Editor", Dictionary<Guid, UserProfile>? names = null)
    {
        var connection = db.Database.GetConnectionString();
        await CollaborationDatabaseStartup.EnsureReadyAsync(db, NullLogger.Instance, CancellationToken.None);
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Testing" });
        builder.Configuration.Sources.Clear();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["ConnectionStrings:CollaborationDatabase"] = connection
        });
        builder.Logging.ClearProviders();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        var services = builder.Services;
        services.AddControllers().AddApplicationPart(typeof(CommentsController).Assembly);
        services.AddCollaborationApplication();
        services.AddCollaborationInfrastructure(builder.Configuration);
        // Keep real persistence and request handling. Do not start retention or the broker publisher.
        services.RemoveAll<IHostedService>();
        var actor = new Mock<ICurrentUserContext>();
        actor.SetupGet(c => c.UserId).Returns(user);
        actor.SetupGet(c => c.Name).Returns(actorName);
        services.AddSingleton(actor.Object);
        var access = new Mock<ITaskAccessService>();
        access.Setup(s => s.CheckCommentAccessAsync(task, user, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new TaskAccessResult(true, true, user, [user], string.Empty, null));
        services.AddSingleton(access.Object);
        var profiles = new Mock<IUserService>();
        profiles.Setup(s => s.GetUserProfilesAsync(It.IsAny<IEnumerable<Guid>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(names ?? new Dictionary<Guid, UserProfile>());
        services.AddSingleton(profiles.Object);
        var app = builder.Build();
        app.UseEnhancedGlobalExceptionHandling();
        app.UseRouting();
        app.Use((context, next) =>
        {
            context.User = new ClaimsPrincipal(new ClaimsIdentity("Test"));
            return next(context);
        });
        app.UseAuthorization();
        app.MapControllers();
        await app.StartAsync();
        return app;
    }
}
