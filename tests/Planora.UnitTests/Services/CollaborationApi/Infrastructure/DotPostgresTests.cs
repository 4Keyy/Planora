using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Migrations;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Npgsql;
using Planora.BuildingBlocks.Infrastructure.Middleware;
using Planora.Collaboration.Api.Controllers;
using Planora.Collaboration.Application;
using Planora.Collaboration.Application.DTOs;
using Planora.Collaboration.Application.Services;
using Planora.Collaboration.Domain.Entities;
using Planora.Collaboration.Infrastructure;
using Planora.Collaboration.Infrastructure.Persistence;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;

namespace Planora.UnitTests.Services.CollaborationApi.Infrastructure;

public sealed class DotPostgresTests
{
    [PostgresFact]
    public async Task SignedCommentsAndQuotesKeepTheRequesterAcrossWritesAndReads()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new CollaborationDbContext(database.Options<CollaborationDbContext>());
        using var key = ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var user = Guid.NewGuid();
        var task = Guid.NewGuid();
        var path = $"/api/v1/comments/{task}";
        await using var app = await StartAsync(db, task, user, key.ExportSubjectPublicKeyInfoPem());
        using var client = new HttpClient { BaseAddress = new Uri(app.Urls.Single()) };
        var csrf = Guid.NewGuid().ToString("N");
        client.DefaultRequestHeaders.Add("Cookie", $"XSRF-TOKEN={csrf}");
        client.DefaultRequestHeaders.Add("X-CSRF-Token", csrf);

        const string body = """{"content":"Готово ✓","format":"markdown-v1"}""";
        using var missingProof = await client.PostAsJsonAsync($"{path}/agents/dot", new { content = "Ordinary message" });
        Assert.Equal(HttpStatusCode.Forbidden, missingProof.StatusCode);
        using var wrongShape = await SendSignedAsync(Guid.NewGuid(), """{"content":"Test","extra":true}""");
        Assert.Equal(HttpStatusCode.BadRequest, wrongShape.StatusCode);
        var requestId = Guid.NewGuid();
        using var created = await SendSignedAsync(requestId, body);
        Assert.Equal(HttpStatusCode.Created, created.StatusCode);
        var post = (await created.Content.ReadFromJsonAsync<CommentDto>())!;
        var agent = new AgentAttribution("planora.dot", "Dot", true, user, "Ada");
        Assert.Equal(agent, post.Agent);
        Assert.Equal(user, post.AuthorId);
        Assert.Equal("Готово ✓", post.Content);
        Assert.True(post.IsOwn);

        var deliveries = await db.OutboxMessages.CountAsync();
        Assert.True(deliveries > 0);
        using var duplicate = await SendSignedAsync(requestId, body);
        Assert.Equal(HttpStatusCode.Conflict, duplicate.StatusCode);
        Assert.Equal(deliveries, await db.OutboxMessages.CountAsync());

        var edit = JsonSerializer.Serialize(new { content = "Updated", format = post.Format, expectedRevision = post.Revision });
        using var edited = await SendSignedAsync(Guid.NewGuid(), edit, post.Id);
        Assert.Equal(HttpStatusCode.OK, edited.StatusCode);
        var updated = (await edited.Content.ReadFromJsonAsync<CommentDto>())!;
        Assert.Equal(agent, updated.Agent);
        Assert.Equal(post.Revision + 1, updated.Revision);
        using var stale = await SendSignedAsync(Guid.NewGuid(), edit, post.Id);
        Assert.Equal(HttpStatusCode.Conflict, stale.StatusCode);
        using var unsigned = await client.PutAsJsonAsync($"{path}/{post.Id}",
            new { content = "Ordinary edit", format = post.Format, expectedRevision = updated.Revision });
        Assert.Equal(HttpStatusCode.Forbidden, unsigned.StatusCode);

        using var response = await client.PostAsJsonAsync(path,
            new { content = "Thanks", replyTo = new { type = "comment", id = post.Id } });
        Assert.Equal(HttpStatusCode.Created, response.StatusCode);
        var reply = (await response.Content.ReadFromJsonAsync<CommentDto>())!;
        Assert.Null(reply.Agent);
        Assert.Equal("Dot (Ada)", reply.ReplyToAuthorName);
        Assert.Null(reply.ReplyToAuthorAvatarUrl);
        using var revised = await client.PutAsJsonAsync($"{path}/{reply.Id}", new { content = "Thanks again" });
        Assert.Equal(HttpStatusCode.OK, revised.StatusCode);
        var revisedReply = (await revised.Content.ReadFromJsonAsync<CommentDto>())!;
        Assert.Equal(reply.ReplyToAuthorName, revisedReply.ReplyToAuthorName);
        Assert.Null(revisedReply.ReplyToAuthorAvatarUrl);

        var list = await client.GetFromJsonAsync<JsonElement>(path);
        var rows = list.GetProperty("items").Deserialize<CommentDto[]>(JsonSerializerOptions.Web)!.ToDictionary(c => c.Id);
        Assert.Equal(2, rows.Count);
        Assert.Equal(agent, rows[post.Id].Agent);
        Assert.Equal("Updated", rows[post.Id].Content);
        Assert.Equal(reply.ReplyToAuthorName, rows[reply.Id].ReplyToAuthorName);
        Assert.Null(rows[reply.Id].ReplyToAuthorAvatarUrl);
        Assert.Equal(requestId, (await db.Comments.AsNoTracking().SingleAsync(c => c.Id == post.Id)).DotRequestId);

        async Task<HttpResponseMessage> SendSignedAsync(Guid request, string json, Guid? id = null)
        {
            var at = DateTimeOffset.UtcNow.ToUnixTimeSeconds();
            var payload = $"planora.dot.v1\n{user}\n{task}\n{id?.ToString() ?? "-"}\n{request}\n{at}\n{json}";
            var signature = key.SignData(Encoding.UTF8.GetBytes(payload), HashAlgorithmName.SHA256,
                DSASignatureFormat.IeeeP1363FixedFieldConcatenation);
            using var message = new HttpRequestMessage(id.HasValue ? HttpMethod.Put : HttpMethod.Post,
                id.HasValue ? $"{path}/{id}/agents/dot" : $"{path}/agents/dot");
            message.Content = new StringContent(json, Encoding.UTF8, "application/json");
            message.Headers.Add("X-Planora-Dot", $"{request}.{at}.{Convert.ToBase64String(signature)}");
            return await client.SendAsync(message);
        }
    }

    private static async Task<WebApplication> StartAsync(CollaborationDbContext db, Guid task, Guid user, string publicKey)
    {
        await CollaborationDatabaseStartup.EnsureReadyAsync(db, NullLogger.Instance, CancellationToken.None);
        var builder = WebApplication.CreateBuilder(new WebApplicationOptions { EnvironmentName = "Testing" });
        builder.Configuration.Sources.Clear();
        builder.Configuration.AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["ConnectionStrings:CollaborationDatabase"] = db.Database.GetConnectionString(),
            ["AgentComments:DotPublicKey"] = publicKey
        });
        builder.Logging.ClearProviders();
        builder.WebHost.UseUrls("http://127.0.0.1:0");
        var services = builder.Services;
        services.AddControllers().AddApplicationPart(typeof(CommentsController).Assembly);
        services.AddCollaborationApplication();
        services.AddCollaborationInfrastructure(builder.Configuration);
        services.RemoveAll<IHostedService>();
        var access = new Mock<ITaskAccessService>();
        access.Setup(s => s.CheckCommentAccessAsync(task, user, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new TaskAccessResult(true, true, user, [user], string.Empty, null));
        services.AddSingleton(access.Object);
        var profiles = new Mock<IUserService>();
        profiles.Setup(s => s.GetUserProfilesAsync(It.IsAny<IEnumerable<Guid>>(), It.IsAny<CancellationToken>()))
            .ReturnsAsync(new Dictionary<Guid, UserProfile> { [user] = new("Ada", "/ada.png") });
        services.AddSingleton(profiles.Object);
        var app = builder.Build();
        app.UseEnhancedGlobalExceptionHandling();
        app.UseRouting();
        app.Use((context, next) =>
        {
            context.User = new ClaimsPrincipal(new ClaimsIdentity(
                [new Claim("sub", user.ToString()), new Claim("firstName", "Ada")], "Test"));
            return next(context);
        });
        app.UseAuthorization();
        app.UseCsrfProtection();
        app.MapControllers();
        await app.StartAsync();
        return app;
    }

    [PostgresFact]
    public async Task VerifiedPostsSurviveRestartsAndCannotLoseTheirAttribution()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new CollaborationDbContext(database.Options<CollaborationDbContext>());
        var migrator = db.GetService<IMigrator>();
        const string previous = "20261231093818_AddCommentFormat";
        await migrator.MigrateAsync();
        var task = Guid.NewGuid();
        var author = Guid.NewGuid();
        var requestId = Guid.NewGuid();
        db.Comments.Add(Comment.Create(task, author, "Ada", "One"));
        db.Comments.Add(Comment.Create(task, author, "Ada", "Two"));
        await db.SaveChangesAsync();
        await migrator.MigrateAsync(previous);
        await migrator.MigrateAsync();
        Assert.Equal(2, await db.Comments.CountAsync(c => c.DotRequestId == null));
        var agent = Comment.Create(task, author, "Ada", "Verified");
        agent.AttributeToDot(requestId);
        db.Comments.Add(agent);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        var duplicate = Comment.Create(task, author, "Ada", "Duplicate");
        duplicate.AttributeToDot(requestId);
        db.Comments.Add(duplicate);
        var rejected = await Assert.ThrowsAsync<DbUpdateException>(() => db.SaveChangesAsync());
        Assert.Equal(PostgresErrorCodes.UniqueViolation, ((PostgresException)rejected.InnerException!).SqlState);
        var blocked = await Assert.ThrowsAsync<PostgresException>(() => migrator.MigrateAsync(previous));
        Assert.Equal(PostgresErrorCodes.CheckViolation, blocked.SqlState);
        await using var fresh = new CollaborationDbContext(database.Options<CollaborationDbContext>());
        Assert.Equal(agent.Id, (await fresh.Comments.SingleAsync(c => c.DotRequestId == requestId)).Id);
    }
}
