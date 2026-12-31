using Grpc.Core;
using Planora.GrpcContracts;
using Planora.Todo.Application.Exceptions;
using Planora.Todo.Application.Interfaces;
using Planora.Todo.Infrastructure.Grpc;
using Planora.Todo.Infrastructure.Services;
using Microsoft.Extensions.Logging;
using Moq;

namespace Planora.UnitTests.Services.TodoApi.Infrastructure;

public class TodoGrpcClientTests
{
    [Fact]
    public async Task Batch_ValidatesOwnerAndRequestedKeysEvenWhenServerReturnsExtraRows()
    {
        var owner = Guid.NewGuid();
        var id = Guid.NewGuid();
        var missing = Guid.NewGuid();
        var client = CreateCategoryClient(value =>
        {
            var request = Assert.IsType<GetCategoryLabelsRequest>(value);
            Assert.All(request.Lookups, lookup => Assert.Equal(owner.ToString(), lookup.UserId));
            Assert.Equal(new[] { id.ToString(), missing.ToString() }, request.Lookups.Select(lookup => lookup.CategoryId));
            return new GetUserCategoriesResponse
            {
                Categories =
                {
                    new CategoryModel { Id = missing.ToString(), UserId = Guid.NewGuid().ToString(), Name = "Foreign" },
                    new CategoryModel { Id = Guid.NewGuid().ToString(), UserId = owner.ToString(), Name = "Extra" },
                    new CategoryModel { Id = "bad", UserId = owner.ToString(), Name = "Invalid" },
                    new CategoryModel { Id = missing.ToString(), UserId = "bad", Name = "Invalid owner" },
                    new CategoryModel { Id = id.ToString(), UserId = owner.ToString(), Name = "Right" }
                }
            };
        });

        var result = await client.GetCategoryInfosAsync([new(owner, id), new(owner, id), default, new(owner, missing)], CancellationToken.None);

        var info = Assert.Single(result).Value;
        Assert.Equal(id, info.Id);
        Assert.Equal(owner, info.UserId);
        Assert.Equal("Right", info.Name);
        Assert.Null(info.Color);
        Assert.Null(info.Icon);
    }

    [Fact]
    public async Task Batch_BoundsEachCallAndNeverSendsAnEmptyFilter()
    {
        var owner = Guid.NewGuid();
        var ids = Enumerable.Range(0, 101).Select(_ => new CategoryLookup(owner, Guid.NewGuid())).ToArray();
        var sizes = new List<int>();
        var client = CreateCategoryClient(value =>
        {
            var request = Assert.IsType<GetCategoryLabelsRequest>(value);
            sizes.Add(request.Lookups.Count);
            var response = new GetUserCategoriesResponse();
            response.Categories.AddRange(request.Lookups.Select(key =>
                new CategoryModel { Id = key.CategoryId, UserId = key.UserId, Name = "Work", Color = "#123456", Icon = "folder" }));
            return response;
        });

        Assert.Empty(await client.GetCategoryInfosAsync([], CancellationToken.None));
        Assert.Empty(await client.GetCategoryInfosAsync([new(owner, Guid.Empty)], CancellationToken.None));
        Assert.Empty(await client.GetCategoryInfosAsync([new(Guid.Empty, Guid.NewGuid())], CancellationToken.None));
        var result = await client.GetCategoryInfosAsync(ids, CancellationToken.None);

        Assert.Equal(new[] { 100, 1 }, sizes);
        Assert.Equal(ids.Length, result.Count);
        Assert.All(ids, id =>
        {
            Assert.Equal("#123456", result[id].Color);
            Assert.Equal("folder", result[id].Icon);
        });
    }

    [Fact]
    public async Task Batch_CallerCancellationStopsFurtherCalls()
    {
        using var caller = new CancellationTokenSource();
        var calls = 0;
        var client = CreateCategoryClient(_ =>
        {
            calls++;
            caller.Cancel();
            return new RpcException(new Status(StatusCode.Cancelled, "cancelled"));
        });

        var error = await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            client.GetCategoryInfosAsync([new(Guid.NewGuid(), Guid.NewGuid())], caller.Token));
        Assert.Equal(caller.Token, error.CancellationToken);
        await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            client.GetCategoryInfosAsync([new(Guid.NewGuid(), Guid.NewGuid())], caller.Token));
        Assert.Equal(1, calls);
    }

    [Fact]
    public async Task Batch_LegacyFallbackRetainsTheOwnerOfEachKey()
    {
        var keys = new[] { new CategoryLookup(Guid.NewGuid(), Guid.NewGuid()), new CategoryLookup(Guid.NewGuid(), Guid.NewGuid()) };
        var client = CreateCategoryClient(value =>
        {
            if (value is GetCategoryLabelsRequest)
                return new RpcException(new Status(StatusCode.Unimplemented, "legacy server"));
            var item = Assert.IsType<GetCategoryByIdRequest>(value);
            return new GetCategoryByIdResponse
            {
                Category = new CategoryModel { Id = item.CategoryId, UserId = item.UserId, Name = "Work" }
            };
        });

        var result = await client.GetCategoryInfosAsync(keys, CancellationToken.None);

        Assert.All(keys, key => Assert.Equal(key.UserId, result[key].UserId));
    }

    [Theory]
    [InlineData(StatusCode.Cancelled)]
    [InlineData(StatusCode.Unavailable)]
    [InlineData(StatusCode.ResourceExhausted)]
    [InlineData(StatusCode.PermissionDenied)]
    public async Task Batch_FailuresDoNotTriggerSingleItemRetries(StatusCode code)
    {
        var calls = 0;
        var client = CreateCategoryClient(_ =>
        {
            calls++;
            return new RpcException(new Status(code, "failed"));
        });

        var error = await Assert.ThrowsAsync<RpcException>(() =>
            client.GetCategoryInfosAsync([new(Guid.NewGuid(), Guid.NewGuid())], CancellationToken.None));

        Assert.Equal(code, error.StatusCode);
        Assert.Equal(1, calls);
    }

    [Fact]
    public async Task CategoryGrpcClient_ShouldMapValidResponseAndNormalizeEmptyOptionalFields()
    {
        var categoryId = Guid.NewGuid();
        var userId = Guid.NewGuid();
        var logger = new Mock<ILogger<CategoryGrpcClient>>();
        var client = CreateCategoryClient(_ => new GetCategoryByIdResponse
        {
            Category = new CategoryModel
            {
                Id = categoryId.ToString(),
                UserId = userId.ToString(),
                Name = "Work",
                Color = "",
                Icon = "briefcase"
            }
        }, logger.Object);

        var info = await client.GetCategoryInfoAsync(categoryId, userId, CancellationToken.None);

        Assert.NotNull(info);
        Assert.Equal(categoryId, info!.Id);
        Assert.Equal(userId, info.UserId);
        Assert.Equal("Work", info.Name);
        Assert.Null(info.Color);
        Assert.Equal("briefcase", info.Icon);
        Assert.DoesNotContain(logger.Invocations, call => call.Method.Name == "Log" &&
            call.Arguments[2].ToString()!.Contains(info.Name, StringComparison.Ordinal));
    }

    [Fact]
    public async Task CategoryGrpcClient_ShouldReturnNullForEmptyInvalidMismatchedAndForbiddenResponses()
    {
        var categoryId = Guid.NewGuid();
        var userId = Guid.NewGuid();

        var empty = await CreateCategoryClient(_ => new GetCategoryByIdResponse())
            .GetCategoryInfoAsync(categoryId, userId, CancellationToken.None);
        Assert.Null(empty);

        var invalid = await CreateCategoryClient(_ => new GetCategoryByIdResponse
        {
            Category = new CategoryModel { Id = "not-a-guid", UserId = userId.ToString(), Name = "Broken" }
        }).GetCategoryInfoAsync(categoryId, userId, CancellationToken.None);
        Assert.Null(invalid);

        var mismatchedUser = await CreateCategoryClient(_ => new GetCategoryByIdResponse
        {
            Category = new CategoryModel
            {
                Id = categoryId.ToString(),
                UserId = Guid.NewGuid().ToString(),
                Name = "Foreign"
            }
        }).GetCategoryInfoAsync(categoryId, userId, CancellationToken.None);
        Assert.Null(mismatchedUser);

        var differentCategory = await CreateCategoryClient(_ => new GetCategoryByIdResponse
        {
            Category = new CategoryModel { Id = Guid.NewGuid().ToString(), UserId = userId.ToString(), Name = "Another" }
        }).GetCategoryInfoAsync(categoryId, userId, CancellationToken.None);
        Assert.Null(differentCategory);

        var forbidden = await CreateCategoryClient(_ => new RpcException(new Status(StatusCode.PermissionDenied, "denied")))
            .GetCategoryInfoAsync(categoryId, userId, CancellationToken.None);
        Assert.Null(forbidden);

        var notFound = await CreateCategoryClient(_ => new RpcException(new Status(StatusCode.NotFound, "missing")))
            .GetCategoryInfoAsync(categoryId, userId, CancellationToken.None);
        Assert.Null(notFound);
    }

    [Fact]
    public async Task CategoryGrpcClient_ShouldThrowForUnavailableCancelledAndUnexpectedFailures()
    {
        var categoryId = Guid.NewGuid();
        var userId = Guid.NewGuid();

        await Assert.ThrowsAsync<ExternalServiceUnavailableException>(() =>
            CreateCategoryClient(_ => new RpcException(new Status(StatusCode.Unavailable, "down")))
                .GetCategoryInfoAsync(categoryId, userId, CancellationToken.None));

        await Assert.ThrowsAsync<OperationCanceledException>(() =>
            CreateCategoryClient(_ => new OperationCanceledException("cancelled"))
                .GetCategoryInfoAsync(categoryId, userId, CancellationToken.None));

        await Assert.ThrowsAsync<InvalidOperationException>(() =>
            CreateCategoryClient(_ => new InvalidOperationException("unexpected"))
                .GetCategoryInfoAsync(categoryId, userId, CancellationToken.None));
    }

    [Fact]
    public async Task CategoryGrpcClient_ShouldDistinguishCallerCancellationFromRemoteCancellation()
    {
        using var caller = new CancellationTokenSource();
        var rpc = new RpcException(new Status(StatusCode.Cancelled, "cancelled"));
        var client = CreateCategoryClient(_ =>
        {
            caller.Cancel();
            return rpc;
        });

        var error = await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            client.GetCategoryInfoAsync(Guid.NewGuid(), Guid.NewGuid(), caller.Token));
        Assert.Equal(caller.Token, error.CancellationToken);
        Assert.Same(rpc, error.InnerException);

        var remote = await Assert.ThrowsAsync<RpcException>(() =>
            CreateCategoryClient(_ => rpc).GetCategoryInfoAsync(Guid.NewGuid(), Guid.NewGuid(), CancellationToken.None));
        Assert.Equal(StatusCode.Cancelled, remote.StatusCode);
    }

    [Fact]
    public async Task FriendshipGrpcService_ShouldReturnDistinctValidFriendIdsAndFriendshipStatus()
    {
        var userId = Guid.NewGuid();
        var friendId = Guid.NewGuid();
        var service = CreateFriendshipService(request =>
        {
            if (request is GetFriendIdsRequest)
            {
                var response = new GetFriendIdsResponse();
                response.FriendIds.Add(friendId.ToString());
                response.FriendIds.Add("not-a-guid");
                response.FriendIds.Add(friendId.ToString());
                return response;
            }

            Assert.True(Assert.IsType<AreFriendsRequest>(request).CheckAccessEpoch);
            return new AreFriendsResponse { AreFriends = true, AccessEpochChecked = true };
        });

        var friendIds = await service.GetFriendIdsAsync(userId, CancellationToken.None);
        var areFriends = await service.AreFriendsAsync(userId, friendId, CancellationToken.None);

        Assert.Single(friendIds);
        Assert.Equal(friendId, friendIds[0]);
        Assert.True(areFriends);
    }

    [Fact]
    public async Task FriendshipGrpcService_ShouldFailClosedWhenAuthGrpcIsUnavailableOrUnexpectedlyFails()
    {
        var userId = Guid.NewGuid();
        var friendId = Guid.NewGuid();

        await Assert.ThrowsAsync<ExternalServiceUnavailableException>(() =>
            CreateFriendshipService(_ => new RpcException(new Status(StatusCode.DeadlineExceeded, "timeout")))
                .GetFriendIdsAsync(userId, CancellationToken.None));

        await Assert.ThrowsAsync<ExternalServiceUnavailableException>(() =>
            CreateFriendshipService(_ => new InvalidOperationException("broken channel"))
                .GetFriendIdsAsync(userId, CancellationToken.None));

        await Assert.ThrowsAsync<OperationCanceledException>(() =>
            CreateFriendshipService(_ => new OperationCanceledException("cancelled"))
                .GetFriendIdsAsync(userId, CancellationToken.None));

        await Assert.ThrowsAsync<ExternalServiceUnavailableException>(() =>
            CreateFriendshipService(_ => new RpcException(new Status(StatusCode.Internal, "internal")))
                .AreFriendsAsync(userId, friendId, CancellationToken.None));

        await Assert.ThrowsAsync<ExternalServiceUnavailableException>(() =>
            CreateFriendshipService(_ => new InvalidOperationException("broken channel"))
                .AreFriendsAsync(userId, friendId, CancellationToken.None));

        await Assert.ThrowsAsync<OperationCanceledException>(() =>
            CreateFriendshipService(_ => new OperationCanceledException("cancelled"))
                .AreFriendsAsync(userId, friendId, CancellationToken.None));
    }

    [Fact]
    public void GrpcWrappers_ShouldRejectNullConstructorDependencies()
    {
        Assert.Throws<ArgumentNullException>(() =>
            new CategoryGrpcClient(null!, Mock.Of<ILogger<CategoryGrpcClient>>()));
        Assert.Throws<ArgumentNullException>(() =>
            new CategoryGrpcClient(new CategoryService.CategoryServiceClient(new UnaryCallInvoker(_ => new GetCategoryByIdResponse())), null!));
        Assert.Throws<ArgumentNullException>(() =>
            new FriendshipGrpcService(null!, Mock.Of<ILogger<FriendshipGrpcService>>()));
        Assert.Throws<ArgumentNullException>(() =>
            new FriendshipGrpcService(new AuthService.AuthServiceClient(new UnaryCallInvoker(_ => new GetFriendIdsResponse())), null!));
    }

    private static CategoryGrpcClient CreateCategoryClient(Func<object, object> handler, ILogger<CategoryGrpcClient>? logger = null)
        => new(
            new CategoryService.CategoryServiceClient(new UnaryCallInvoker(handler)),
            logger ?? Mock.Of<ILogger<CategoryGrpcClient>>());

    private static FriendshipGrpcService CreateFriendshipService(Func<object, object> handler)
        => new(
            new AuthService.AuthServiceClient(new UnaryCallInvoker(handler)),
            Mock.Of<ILogger<FriendshipGrpcService>>());

    private sealed class UnaryCallInvoker(Func<object, object> handler) : CallInvoker
    {
        public override AsyncUnaryCall<TResponse> AsyncUnaryCall<TRequest, TResponse>(
            Method<TRequest, TResponse> method,
            string? host,
            CallOptions options,
            TRequest request)
        {
            var result = handler(request!);
            var task = result switch
            {
                TResponse response => Task.FromResult(response),
                Exception exception => Task.FromException<TResponse>(exception),
                Task<TResponse> responseTask => responseTask,
                _ => Task.FromException<TResponse>(new InvalidOperationException("Unsupported fake gRPC response"))
            };

            return new AsyncUnaryCall<TResponse>(
                task,
                Task.FromResult(new Metadata()),
                () => Status.DefaultSuccess,
                () => new Metadata(),
                () => { });
        }

        public override TResponse BlockingUnaryCall<TRequest, TResponse>(
            Method<TRequest, TResponse> method,
            string? host,
            CallOptions options,
            TRequest request)
            => throw new NotSupportedException();

        public override AsyncClientStreamingCall<TRequest, TResponse> AsyncClientStreamingCall<TRequest, TResponse>(
            Method<TRequest, TResponse> method,
            string? host,
            CallOptions options)
            => throw new NotSupportedException();

        public override AsyncServerStreamingCall<TResponse> AsyncServerStreamingCall<TRequest, TResponse>(
            Method<TRequest, TResponse> method,
            string? host,
            CallOptions options,
            TRequest request)
            => throw new NotSupportedException();

        public override AsyncDuplexStreamingCall<TRequest, TResponse> AsyncDuplexStreamingCall<TRequest, TResponse>(
            Method<TRequest, TResponse> method,
            string? host,
            CallOptions options)
            => throw new NotSupportedException();
    }
}
