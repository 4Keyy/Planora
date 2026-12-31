using System.Data.Common;
using System.Net;
using System.Net.Http.Json;
using System.Security.Claims;
using System.Text.Json;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Diagnostics;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.DependencyInjection.Extensions;
using Microsoft.Extensions.Hosting;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Moq;
using Planora.BuildingBlocks.Application.Context;
using Planora.BuildingBlocks.Application.Messaging.Events;
using Planora.BuildingBlocks.Infrastructure.Inbox;
using Planora.BuildingBlocks.Infrastructure.Middleware;
using Planora.Collaboration.Api.Controllers;
using Planora.Collaboration.Application;
using Planora.Collaboration.Application.Features.IntegrationEvents;
using Planora.Collaboration.Application.Services;
using Planora.Collaboration.Domain.Entities;
using Planora.Collaboration.Domain.Enums;
using Planora.Collaboration.Infrastructure;
using Planora.Collaboration.Infrastructure.Persistence;
using Planora.Collaboration.Infrastructure.Persistence.Repositories;
using Planora.UnitTests.BuildingBlocks.Retention.Postgres;

namespace Planora.UnitTests.Services.CollaborationApi.Infrastructure;

[Trait("TestType", "Integration")]
public sealed class CommentQuotePostgresTests
{
    [PostgresFact]
    public async Task MarkdownRevision_OnlyOneWriterWinsAndQuotedDestinationsRemainPrivate()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new CollaborationDbContext(database.Options<CollaborationDbContext>());
        var task = Guid.NewGuid();
        var user = Guid.NewGuid();
        await using var app = await StartAsync(db, task, user);
        using var client = new HttpClient { BaseAddress = new Uri(app.Urls.Single()) };
        var path = $"/api/v1/comments/{task}";
        const string format = Comment.MarkdownV1;
        using var original = await client.PostAsJsonAsync(path, new { content = "    **a**\r\n  ", format });
        Assert.Equal(HttpStatusCode.Created, original.StatusCode);
        var dto = await original.Content.ReadFromJsonAsync<JsonElement>();
        Assert.Equal("    **a**\n  ", dto.GetProperty("content").GetString());
        Assert.Equal(format, dto.GetProperty("format").GetString());
        Assert.Equal(0, dto.GetProperty("revision").GetInt32());
        var id = dto.GetProperty("id").GetGuid();
        var writes = await Task.WhenAll(new[] { "one", "two" }.Select(value =>
            client.PutAsJsonAsync($"{path}/{id}", new
            {
                content = $"[Open](https://example.test/?q={value})", format, expectedRevision = 0
            })));
        try
        {
            Assert.Single(writes, result => result.StatusCode == HttpStatusCode.OK);
            Assert.Single(writes, result => result.StatusCode == HttpStatusCode.Conflict);
        }
        finally
        {
            foreach (var response in writes) response.Dispose();
        }
        using var legacy = await client.PutAsJsonAsync($"{path}/{id}", new { content = "old client" });
        Assert.Equal(HttpStatusCode.Conflict, legacy.StatusCode);
        using var reply = await client.PostAsJsonAsync(path, new { content = "reply", replyTo = new { type = "comment", id } });
        Assert.Equal(HttpStatusCode.Created, reply.StatusCode);
        var rows = await db.Comments.AsNoTracking().ToArrayAsync();
        Assert.Equal(1, Assert.Single(rows, row => row.Id == id).Revision);
        Assert.Null(Assert.Single(rows, row => row.ReplyToId == id).ReplyToPreview);
        Assert.DoesNotContain("example.test", await reply.Content.ReadAsStringAsync());
    }

    [PostgresFact]
    public async Task SubtaskDeletion_RejectsStaleHttpReplyAndReplayedActivityButKeepsTheParentOpen()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new CollaborationDbContext(database.Options<CollaborationDbContext>());
        var parent = Guid.NewGuid();
        var child = Guid.NewGuid();
        var sibling = Guid.NewGuid();
        var user = Guid.NewGuid();
        await using var app = await StartAsync(db, parent, user);
        using var client = new HttpClient { BaseAddress = new Uri(app.Urls.Single()) };
        var path = $"/api/v1/comments/{parent}";
        var activity = new TaskActivityIntegrationEvent(parent, user, "Editor",
            TaskActivityType.SubtaskCompleted, "Shared title", child);
        await ApplyAsync(activity);
        await ApplyAsync(new TaskActivityIntegrationEvent(parent, user, "Editor",
            TaskActivityType.SubtaskCompleted, "Shared title", sibling));

        var access = Mock.Get(app.Services.GetRequiredService<ITaskAccessService>());
        access.Setup(s => s.GetSubtaskBriefAsync(parent, child, It.IsAny<CancellationToken>()))
            .Returns(async (Guid _, Guid _, CancellationToken token) =>
            {
                var snapshot = new SubtaskBrief(true, "Shared title", user);
                await using var scope = app.Services.CreateAsyncScope();
                await scope.ServiceProvider.GetRequiredService<SubtaskDeletedEventConsumer>()
                    .HandleAsync(new SubtaskDeletedIntegrationEvent(parent, child, user, "Renamed"), token);
                return snapshot;
            });
        using var response = await client.PostAsJsonAsync(path, new
        {
            content = "Stale reply",
            replyTo = new { type = "subtask", id = child }
        });
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.Empty(await db.OutboxMessages.ToListAsync());
        await ApplyAsync(activity);
        using var ordinary = await client.PostAsJsonAsync(path, new { content = "Shared title" });
        Assert.Equal(HttpStatusCode.Created, ordinary.StatusCode);

        var stored = await db.Comments.AsNoTracking().ToListAsync();
        Assert.Equal(3, stored.Count);
        Assert.True(Assert.Single(stored, row => row.SourceSubtaskId == child).IsDeleted);
        var page = await client.GetFromJsonAsync<JsonElement>(path);
        var items = page.GetProperty("items").EnumerateArray().ToArray();
        Assert.Equal(2, items.Length);
        var system = Assert.Single(items, row => row.GetProperty("isSystemComment").GetBoolean());
        Assert.Equal(sibling, system.GetProperty("sourceSubtaskId").GetGuid());
        Assert.Contains(items, row => row.GetProperty("content").GetString() == "Shared title");

        async Task ApplyAsync(TaskActivityIntegrationEvent evt)
        {
            await using var scope = app.Services.CreateAsyncScope();
            await scope.ServiceProvider.GetRequiredService<TaskActivityEventConsumer>()
                .HandleAsync(evt, CancellationToken.None);
        }
    }

    [PostgresFact]
    public async Task AccountDeletion_CancelBeforeCommit_RollsBackReceiptAndQuoteThenRetriesInFreshScope()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new CollaborationDbContext(database.Options<CollaborationDbContext>());
        var task = Guid.NewGuid();
        var author = Guid.NewGuid();
        var user = Guid.NewGuid();
        await using var app = await StartAsync(db, task, user);
        var original = Comment.Create(task, author, "Former author", "Original");
        var reply = Comment.CreateReply(task, user, "Editor", "Preserve", ReplyTargetType.Comment,
            original.Id, author, original.AuthorName, original.Content);
        db.Comments.AddRange(original, reply);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();

        using var stop = new CancellationTokenSource();
        var options = new DbContextOptionsBuilder<CollaborationDbContext>(database.Options<CollaborationDbContext>())
            .AddInterceptors(new CancelBeforeCommit(stop)).Options;
        await using (var cleanup = new CollaborationDbContext(options))
        {
            var repository = new CommentRepository(cleanup);
            await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
                repository.EraseAccountCommentsAsync(author, stop.Token));
        }
        Assert.True(stop.IsCancellationRequested);
        Assert.Empty(await db.InboxMessages.AsNoTracking().ToListAsync());
        Assert.False((await db.Comments.AsNoTracking().SingleAsync(c => c.Id == original.Id)).IsDeleted);
        var intact = await db.Comments.AsNoTracking().SingleAsync(c => c.Id == reply.Id);
        Assert.Equal(original.Content, intact.ReplyToPreview);
        Assert.Equal(author, intact.ReplyToAuthorId);

        await DeliverAsync(app, author);
        Assert.Single(await db.InboxMessages.AsNoTracking().ToListAsync());
        Assert.True((await db.Comments.AsNoTracking().SingleAsync(c => c.Id == original.Id)).IsDeleted);
        var detached = await db.Comments.AsNoTracking().SingleAsync(c => c.Id == reply.Id);
        Assert.Equal(reply.Content, detached.Content);
        Assert.Null(detached.ReplyToAuthorName);
        Assert.Null(detached.ReplyToAuthorId);
        Assert.Null(detached.ReplyToPreview);
        Assert.False(detached.IsReply);
    }

    private sealed class CancelBeforeCommit(CancellationTokenSource stop) : DbTransactionInterceptor
    {
        public override ValueTask<InterceptionResult> TransactionCommittingAsync(DbTransaction transaction,
            TransactionEventData eventData, InterceptionResult result, CancellationToken cancellationToken = default)
        {
            stop.Cancel();
            cancellationToken.ThrowIfCancellationRequested();
            return ValueTask.FromResult(result);
        }
    }

    [PostgresFact]
    public async Task Reply_AccountDeletionAfterTargetLookup_RejectsStaleQuoteAndItsEvents()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new CollaborationDbContext(database.Options<CollaborationDbContext>());
        var task = Guid.NewGuid();
        var user = Guid.NewGuid();
        var erased = Guid.NewGuid();
        await using var app = await StartAsync(db, task, user);
        using var client = new HttpClient { BaseAddress = new Uri(app.Urls.Single()) };
        var original = Comment.Create(task, erased, "Former author", "Erased text");
        db.Comments.Add(original);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();

        // The handler has read the live target and is waiting for its author's profile.
        var profiles = Mock.Get(app.Services.GetRequiredService<IUserService>());
        profiles.Setup(s => s.GetUserProfilesAsync(It.IsAny<IEnumerable<Guid>>(), It.IsAny<CancellationToken>()))
            .Returns(async (IEnumerable<Guid> ids, CancellationToken _) =>
            {
                Assert.Equal(erased, Assert.Single(ids));
                await DeliverAsync(app, erased);
                return new Dictionary<Guid, UserProfile>();
            });

        using var response = await client.PostAsJsonAsync($"/api/v1/comments/{task}", new
        {
            content = "In flight",
            replyTo = new { type = "comment", id = original.Id }
        });

        Assert.True(await db.Comments.IgnoreQueryFilters().AnyAsync(c => c.Id == original.Id && c.IsDeleted));
        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.DoesNotContain("Erased text", await response.Content.ReadAsStringAsync(), StringComparison.Ordinal);
        Assert.Equal(original.Id, Assert.Single(await db.Comments.IgnoreQueryFilters().ToListAsync()).Id);
        Assert.Empty(await db.OutboxMessages.ToListAsync());
    }

    [PostgresFact]
    public async Task Reply_AccountDeletionAfterSubtaskLookup_RejectsStaleQuoteAndItsEvents()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new CollaborationDbContext(database.Options<CollaborationDbContext>());
        var task = Guid.NewGuid();
        var subtask = Guid.NewGuid();
        var user = Guid.NewGuid();
        var erased = Guid.NewGuid();
        await using var app = await StartAsync(db, task, user);
        using var client = new HttpClient { BaseAddress = new Uri(app.Urls.Single()) };
        var access = Mock.Get(app.Services.GetRequiredService<ITaskAccessService>());
        access.Setup(s => s.GetSubtaskBriefAsync(task, subtask, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new SubtaskBrief(true, "Erased title", erased));
        var profiles = Mock.Get(app.Services.GetRequiredService<IUserService>());
        profiles.Setup(s => s.GetUserProfilesAsync(It.IsAny<IEnumerable<Guid>>(), It.IsAny<CancellationToken>()))
            .Returns(async (IEnumerable<Guid> ids, CancellationToken token) =>
            {
                Assert.Equal(erased, Assert.Single(ids));
                await DeliverAsync(app, erased, token);
                return new Dictionary<Guid, UserProfile>();
            });

        var path = $"/api/v1/comments/{task}";
        using var response = await client.PostAsJsonAsync(path, new
        {
            content = "In flight",
            replyTo = new { type = "subtask", id = subtask }
        });

        Assert.Equal(HttpStatusCode.NotFound, response.StatusCode);
        Assert.DoesNotContain("Erased title", await response.Content.ReadAsStringAsync(), StringComparison.Ordinal);
        Assert.Empty(await db.Comments.IgnoreQueryFilters().ToListAsync());
        Assert.Empty(await db.OutboxMessages.ToListAsync());
        using var ordinary = await client.PostAsJsonAsync(path, new { content = "Different author" });
        Assert.Equal(HttpStatusCode.Created, ordinary.StatusCode);
    }

    [PostgresFact]
    public async Task Reply_RequiresAnIdentifiableSubtaskAuthorButAllowsAMissingProfile()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new CollaborationDbContext(database.Options<CollaborationDbContext>());
        var task = Guid.NewGuid();
        var subtask = Guid.NewGuid();
        var user = Guid.NewGuid();
        var other = Guid.NewGuid();
        await using var app = await StartAsync(db, task, user);
        using var client = new HttpClient { BaseAddress = new Uri(app.Urls.Single()) };
        var access = Mock.Get(app.Services.GetRequiredService<ITaskAccessService>());
        access.SetupSequence(s => s.GetSubtaskBriefAsync(task, subtask, It.IsAny<CancellationToken>()))
            .ReturnsAsync(new SubtaskBrief(true, "Unverifiable", Guid.Empty))
            .ReturnsAsync(new SubtaskBrief(true, "Live target", other));
        var request = new { content = "In flight", replyTo = new { type = "subtask", id = subtask } };
        var path = $"/api/v1/comments/{task}";

        using var rejected = await client.PostAsJsonAsync(path, request);
        Assert.Equal(HttpStatusCode.NotFound, rejected.StatusCode);
        Assert.Empty(await db.OutboxMessages.ToListAsync());
        using var accepted = await client.PostAsJsonAsync(path, request);
        Assert.Equal(HttpStatusCode.Created, accepted.StatusCode);
        var saved = await db.Comments.IgnoreQueryFilters().SingleAsync();
        Assert.Equal(other, saved.ReplyToAuthorId);
        Assert.Equal("Live target", saved.ReplyToPreview);
        Assert.Null(saved.ReplyToAuthorName);
    }

    [PostgresFact]
    public async Task AccountDeletion_DuringAccessCheck_RejectsLateMessageAndItsEvents()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new CollaborationDbContext(database.Options<CollaborationDbContext>());
        var task = Guid.NewGuid();
        var user = Guid.NewGuid();
        var owner = Guid.NewGuid();
        await using var app = await StartAsync(db, task, user);
        using var client = new HttpClient { BaseAddress = new Uri(app.Urls.Single()) };
        var access = Mock.Get(app.Services.GetRequiredService<ITaskAccessService>());
        access.Setup(s => s.CheckCommentAccessAsync(task, user, It.IsAny<CancellationToken>()))
            .Returns(async (Guid _, Guid _, CancellationToken token) =>
            {
                await DeliverAsync(app, user, token);
                return new TaskAccessResult(true, true, owner, [owner, user], string.Empty, null);
            });

        using var response = await client.PostAsJsonAsync($"/api/v1/comments/{task}", new { content = "Late message" });
        Assert.Equal(HttpStatusCode.Unauthorized, response.StatusCode);
        Assert.Empty(await db.Comments.IgnoreQueryFilters().ToListAsync());
        Assert.Empty(await db.OutboxMessages.ToListAsync());
    }

    [PostgresFact]
    public Task AccountDeletion_WaitsForInFlightReplyAndDetachesItsQuote()
        => CheckConcurrentErasureAsync(ReplyTargetType.Comment);

    [PostgresFact]
    public Task AccountDeletion_WaitsForInFlightSubtaskReplyAndDetachesItsQuote()
        => CheckConcurrentErasureAsync(ReplyTargetType.Subtask);

    private static async Task CheckConcurrentErasureAsync(ReplyTargetType target)
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var observer = new CollaborationDbContext(database.Options<CollaborationDbContext>());
        var task = Guid.NewGuid();
        var user = Guid.NewGuid();
        var erased = Guid.NewGuid();
        await using var app = await StartAsync(observer, task, user);
        var original = Comment.Create(task, erased, "Former author", "Erased text");
        if (target == ReplyTargetType.Comment)
        {
            observer.Comments.Add(original);
            await observer.SaveChangesAsync();
            observer.ChangeTracker.Clear();
        }

        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(20));
        var token = timeout.Token;
        await using var writer = new CollaborationDbContext(new DbContextOptionsBuilder<CollaborationDbContext>()
            .UseNpgsql(database.ConnectionString).Options);
        var reply = Comment.CreateReply(task, user, "Editor", "Keep my reply", target,
            original.Id, erased, original.AuthorName, original.Content);
        await using var transaction = await writer.Database.BeginTransactionAsync(token);
        await new CommentRepository(writer).AddAsync(reply, token);
        await writer.SaveChangesAsync(token);
        var pid = await writer.Database.SqlQueryRaw<int>("""SELECT pg_backend_pid() AS "Value" """).SingleAsync(token);
        var cleanup = DeliverAsync(app, erased, token);
        try
        {
            while (!await observer.Database.SqlQuery<bool>($"""
                SELECT EXISTS (SELECT 1 FROM pg_catalog.pg_stat_activity
                    WHERE datname = current_database() AND {pid} = ANY(pg_catalog.pg_blocking_pids(pid))) AS "Value"
                """).SingleAsync(token))
            {
                Assert.False(cleanup.IsCompleted);
                await Task.Delay(25, token);
            }
            await transaction.CommitAsync(token);
        }
        finally
        {
            if (writer.Database.CurrentTransaction is not null)
                await transaction.RollbackAsync(CancellationToken.None);
            await cleanup;
        }

        var saved = await observer.Comments.AsNoTracking().SingleAsync(c => c.Id == reply.Id, token);
        Assert.Equal("Keep my reply", saved.Content);
        Assert.False(saved.IsDeleted);
        Assert.False(saved.IsReply);
        Assert.Null(saved.ReplyToPreview);
        if (target == ReplyTargetType.Comment)
            Assert.True(await observer.Comments.IgnoreQueryFilters().AnyAsync(c => c.Id == original.Id && c.IsDeleted, token));
    }

    [PostgresFact]
    public async Task AccountDeletion_DetachesQuotesAtomicallyWithoutEditingOtherPeoplesMessages()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new CollaborationDbContext(database.Options<CollaborationDbContext>());
        var task = Guid.NewGuid();
        var user = Guid.NewGuid();
        var erased = Guid.NewGuid();
        await using var app = await StartAsync(db, task, user);
        using var client = new HttpClient { BaseAddress = new Uri(app.Urls.Single()) };
        var target = Comment.Create(task, erased, "Same name", "Original text");
        var old = Comment.Create(task, erased, "Same name", "Old text");
        old.MarkAsDeleted(erased);
        var other = Comment.Create(task, user, "Same name", "Keep this quote");
        other.MarkAsDeleted(user);
        var reply = Quote(target, erased);
        var legacy = Quote(old, Guid.Empty);
        var unaffected = Quote(other, user);
        var hidden = Quote(target, erased);
        hidden.MarkAsDeleted(user);
        var subtask = Comment.CreateReply(task, user, "Editor", "About a task", ReplyTargetType.Subtask,
            Guid.NewGuid(), erased, "Same name", "Task title");
        subtask.MarkReplyTargetDeleted();
        db.Comments.AddRange(target, old, other, reply, legacy, unaffected, hidden, subtask);
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();

        var before = await ReadAsync();
        Assert.Equal("Original text", before[reply.Id].GetProperty("replyToPreview").GetString());
        Assert.True(before[legacy.Id].GetProperty("replyToDeleted").GetBoolean());
        await db.Database.ExecuteSqlRawAsync("""
            ALTER TABLE collaboration.comments ADD CONSTRAINT reject_cleanup
            CHECK ("Content" <> 'About a task' OR "ReplyToPreview" IS NOT NULL) NOT VALID
            """);
        await Assert.ThrowsAsync<DbUpdateException>(() => DeliverAsync(app, erased));
        Assert.Empty(await db.InboxMessages.ToListAsync());
        Assert.True(await db.Comments.AsNoTracking().AnyAsync(c => c.Id == target.Id && !c.IsDeleted));
        Assert.Equal(3, await db.Comments.IgnoreQueryFilters().CountAsync(c => c.ReplyToAuthorId == erased));
        await db.Database.ExecuteSqlRawAsync("ALTER TABLE collaboration.comments DROP CONSTRAINT reject_cleanup");

        await DeliverAsync(app, erased);
        var firstReceipt = await db.InboxMessages.AsNoTracking().SingleAsync();
        Assert.Equal(InboxMessageStatus.Processed, firstReceipt.Status);
        Assert.NotNull(firstReceipt.ProcessedOn);
        Assert.NotEqual(erased, firstReceipt.Id);
        Assert.Equal(firstReceipt.Id.ToString(), firstReceipt.MessageId);
        Assert.Equal("{}", firstReceipt.Content);
        await DeliverAsync(app, erased);
        Assert.Equal(firstReceipt.ProcessedOn, (await db.InboxMessages.AsNoTracking().SingleAsync()).ProcessedOn);
        var after = await ReadAsync();
        Assert.DoesNotContain(target.Id, after.Keys);
        // The deleted target is unrelated to the erased account. Preserve the
        // snapshot in storage, while withholding the deleted text on the wire.
        Assert.False(after[unaffected.Id].TryGetProperty("replyToPreview", out var exposed) &&
            exposed.ValueKind != JsonValueKind.Null);
        Assert.True(after[unaffected.Id].GetProperty("replyToDeleted").GetBoolean());
        var stored = await db.Comments.IgnoreQueryFilters().AsNoTracking().ToDictionaryAsync(c => c.Id);
        Assert.True(stored[target.Id].IsDeleted);
        Assert.True(stored[hidden.Id].IsDeleted);
        Assert.Equal("Keep this quote", stored[unaffected.Id].ReplyToPreview);
        foreach (var original in new[] { reply, legacy, hidden, subtask })
        {
            var row = stored[original.Id];
            Assert.Equal(original.Content, row.Content);
            Assert.Equal(original.AuthorId, row.AuthorId);
            Assert.Null(row.ReplyToType);
            Assert.Null(row.ReplyToId);
            Assert.Null(row.ReplyToAuthorId);
            Assert.Null(row.ReplyToAuthorName);
            Assert.Null(row.ReplyToPreview);
            Assert.False(row.ReplyToDeleted);
            if (row.IsDeleted) continue;
            Assert.Equal(original.UpdatedAt, row.UpdatedAt);
            foreach (var field in new[] { "replyToType", "replyToId", "replyToAuthorId",
                         "replyToAuthorName", "replyToAuthorAvatarUrl", "replyToPreview" })
                Assert.False(after[row.Id].TryGetProperty(field, out var value) && value.ValueKind != JsonValueKind.Null);
        }

        Comment Quote(Comment source, Guid owner) => Comment.CreateReply(task, user, "Editor", "My message",
            ReplyTargetType.Comment, source.Id, owner, source.AuthorName, source.Content);

        async Task<Dictionary<Guid, JsonElement>> ReadAsync() =>
            (await client.GetFromJsonAsync<JsonElement>($"/api/v1/comments/{task}"))
            .GetProperty("items").EnumerateArray().ToDictionary(c => c.GetProperty("id").GetGuid());
    }

    [PostgresFact]
    public async Task AccountDeletion_ClearsSnapshotEvenWhenOriginalWasAlreadyPurged()
    {
        await using var database = await TemporaryDatabase.CreateAsync();
        await using var db = new CollaborationDbContext(database.Options<CollaborationDbContext>());
        var task = Guid.NewGuid();
        var user = Guid.NewGuid();
        var erased = Guid.NewGuid();
        await using var app = await StartAsync(db, task, user);
        db.Comments.Add(Comment.CreateReply(task, user, "Editor", "Survives", ReplyTargetType.Comment,
            Guid.NewGuid(), erased, "Deleted author", "Purged content"));
        await db.SaveChangesAsync();
        db.ChangeTracker.Clear();
        await DeliverAsync(app, erased);
        var row = await db.Comments.AsNoTracking().SingleAsync();
        Assert.False(row.IsReply);
        Assert.Null(row.ReplyToPreview);
        Assert.Equal("Survives", row.Content);
    }

    private static async Task DeliverAsync(WebApplication app, Guid erased, CancellationToken token = default)
    {
        await using var scope = app.Services.CreateAsyncScope();
        await scope.ServiceProvider.GetRequiredService<UserDeletedEventConsumer>()
            .HandleAsync(new UserDeletedIntegrationEvent(erased, "synthetic@example.test"), token);
    }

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
