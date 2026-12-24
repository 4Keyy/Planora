using System.Globalization;
using AutoMapper;
using Planora.Auth.Api.Configuration;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using Microsoft.Extensions.DependencyInjection;
using Planora.Auth.Application.Common.DTOs;
using Planora.Auth.Application.Features.Users.Handlers.GetUsers;
using Planora.Auth.Application.Features.Users.Queries.GetUsers;
using Planora.Auth.Domain.Entities;
using Planora.Auth.Domain.Enums;
using Planora.Auth.Domain.Repositories;
using Planora.Auth.Domain.ValueObjects;
using Microsoft.Extensions.Logging;
using Moq;

namespace Planora.UnitTests.Services.AuthApi.Users.Handlers;

public class GetUsersQueryHandlerTests
{
    [Theory]
    [InlineData("2026-03-01", "2026-03-01T23:59:59.9999999Z")]
    [InlineData("2026-03-01T00:00:00", "2026-03-01T00:00:00Z")]
    [InlineData("2026-03-01T00:00:00Z", "2026-03-01T00:00:00Z")]
    [InlineData("2026-03-01T03:00:00+03:00", "2026-03-01T00:00:00Z")]
    [InlineData("2026-03-01T12:34:56", "2026-03-01T12:34:56Z")]
    public async Task Handle_DistinguishesCalendarEndFromExactQueryTimestamp(string raw, string expectedUtc)
    {
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddMvcCore(options => options.ModelBinderProviders.Insert(0, new UserDateBinderProvider()));
        using var provider = services.BuildServiceProvider();
        var http = new DefaultHttpContext { RequestServices = provider };
        http.Request.QueryString = QueryString.Create("createdTo", raw);
        var values = new QueryStringValueProvider(BindingSource.Query, http.Request.Query, CultureInfo.InvariantCulture);
        var metadata = provider.GetRequiredService<IModelMetadataProvider>().GetMetadataForType(typeof(GetUsersQuery));
        var binding = new BindingInfo { BindingSource = BindingSource.Query };
        var binder = provider.GetRequiredService<IModelBinderFactory>().CreateBinder(
            new ModelBinderFactoryContext { Metadata = metadata, BindingInfo = binding });
        var context = DefaultModelBindingContext.CreateBindingContext(
            new ActionContext { HttpContext = http }, values, metadata, binding, string.Empty);
        await binder.BindModelAsync(context);
        Assert.Equal(0, context.ModelState.ErrorCount);
        var query = Assert.IsType<GetUsersQuery>(context.Result.Model);
        var expected = DateTime.Parse(expectedUtc, CultureInfo.InvariantCulture, DateTimeStyles.RoundtripKind);
        var repository = new Mock<IUserRepository>();
        repository.Setup(x => x.GetPagedAsync(It.Is<UserListFilter>(f =>
                f.CreatedTo == expected && f.CreatedTo.Value.Kind == DateTimeKind.Utc), default))
            .ReturnsAsync((Array.Empty<User>(), 0));
        var handler = new GetUsersQueryHandler(repository.Object, CreateMapper(), Mock.Of<ILogger<GetUsersQueryHandler>>());

        var result = await handler.Handle(query, default);

        Assert.True(result.IsSuccess);
        repository.VerifyAll();
    }

    [Theory]
    [InlineData("active", UserStatus.Active)]
    [InlineData(" InACtive ", UserStatus.Inactive)]
    [InlineData("LOCKED", UserStatus.Locked)]
    [InlineData("pendingverification", UserStatus.PendingVerification)]
    public async Task Handle_UsesCalendarDatesAndCaseInsensitiveStatus(string status, UserStatus expected)
    {
        var day = new DateTime(2024, 2, 29);
        var repository = new Mock<IUserRepository>();
        UserListFilter? sent = null;
        repository.Setup(x => x.GetPagedAsync(It.IsAny<UserListFilter>(), It.IsAny<CancellationToken>()))
            .Callback<UserListFilter, CancellationToken>((filter, _) => sent = filter)
            .ReturnsAsync((Array.Empty<User>(), 0));
        var handler = new GetUsersQueryHandler(repository.Object, CreateMapper(), Mock.Of<ILogger<GetUsersQueryHandler>>());

        var result = await handler.Handle(new GetUsersQuery { Status = status, CreatedFrom = day, CreatedTo = day }, default);

        Assert.True(result.IsSuccess);
        Assert.Equal(expected, sent!.Status);
        Assert.Equal(DateTimeKind.Utc, sent.CreatedFrom!.Value.Kind);
        Assert.Equal(day, sent.CreatedFrom);
        Assert.Equal(DateTimeKind.Utc, sent.CreatedTo!.Value.Kind);
        Assert.Equal(day.AddDays(1).AddTicks(-1), sent.CreatedTo);
    }

    [Fact]
    public async Task Handle_NormalizesCalendarEndWithoutOverflowAtLastDate()
    {
        var day = DateTime.MaxValue.Date;
        var repository = new Mock<IUserRepository>();
        repository.Setup(x => x.GetPagedAsync(It.Is<UserListFilter>(f =>
                f.CreatedTo == DateTime.MaxValue && f.CreatedTo.Value.Kind == DateTimeKind.Utc), default))
            .ReturnsAsync((Array.Empty<User>(), 0));
        var handler = new GetUsersQueryHandler(repository.Object, CreateMapper(), Mock.Of<ILogger<GetUsersQueryHandler>>());

        var result = await handler.Handle(new GetUsersQuery { CreatedTo = day }, default);

        Assert.True(result.IsSuccess);
        repository.VerifyAll();
    }

    [Fact]
    public async Task Handle_PreservesExplicitUtcMidnight()
    {
        var end = new DateTime(2026, 3, 1, 0, 0, 0, DateTimeKind.Utc);
        var repository = new Mock<IUserRepository>();
        repository.Setup(x => x.GetPagedAsync(It.Is<UserListFilter>(f => f.CreatedTo == end), default))
            .ReturnsAsync((Array.Empty<User>(), 0));
        var handler = new GetUsersQueryHandler(repository.Object, CreateMapper(), Mock.Of<ILogger<GetUsersQueryHandler>>());

        var result = await handler.Handle(new GetUsersQuery { CreatedTo = end }, default);

        Assert.True(result.IsSuccess);
        repository.VerifyAll();
    }

    [Fact]
    public async Task Handle_PropagatesRequestCancellation()
    {
        using var cancellation = new CancellationTokenSource();
        var repository = new Mock<IUserRepository>();
        repository.Setup(x => x.GetPagedAsync(It.IsAny<UserListFilter>(), cancellation.Token))
            .Callback(() => cancellation.Cancel())
            .ThrowsAsync(new OperationCanceledException(cancellation.Token));
        var handler = new GetUsersQueryHandler(repository.Object, CreateMapper(), Mock.Of<ILogger<GetUsersQueryHandler>>());

        var error = await Assert.ThrowsAnyAsync<OperationCanceledException>(() =>
            handler.Handle(new GetUsersQuery(), cancellation.Token));

        Assert.Equal(cancellation.Token, error.CancellationToken);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    [Trait("TestType", "Regression")]
    public async Task Handle_ShouldTranslateQueryIntoFilterAndPageResult()
    {
        UserListFilter? captured = null;
        var users = new[]
        {
            CreateUser("alice@example.com", "Alice", "Zephyr"),
            CreateUser("alex@example.com", "Alex", "Anderson")
        };
        var repository = new Mock<IUserRepository>();
        repository
            .Setup(x => x.GetPagedAsync(It.IsAny<UserListFilter>(), It.IsAny<CancellationToken>()))
            .Callback<UserListFilter, CancellationToken>((f, _) => captured = f)
            .ReturnsAsync(((IReadOnlyList<User>)users.ToList(), 5));

        var handler = new GetUsersQueryHandler(repository.Object, CreateMapper(), Mock.Of<ILogger<GetUsersQueryHandler>>());

        var result = await handler.Handle(
            new GetUsersQuery
            {
                Status = "Active",
                SearchTerm = "al",
                OrderBy = "email",
                Ascending = true,
                PageNumber = 2,
                PageSize = 2
            },
            CancellationToken.None);

        Assert.True(result.IsSuccess);
        // The filter handed to the repository mirrors the query (DB does the work now).
        Assert.NotNull(captured);
        Assert.Equal(UserStatus.Active, captured!.Status);
        Assert.Equal("al", captured.SearchTerm);
        Assert.Equal("email", captured.OrderBy);
        Assert.True(captured.Ascending);
        Assert.Equal(2, captured.PageNumber);
        Assert.Equal(2, captured.PageSize);
        // The repository's TotalCount is surfaced, and items are mapped to DTOs.
        Assert.Equal(5, result.Value!.TotalCount);
        Assert.Equal(2, result.Value.Items.Count);
        Assert.Equal("alice@example.com", result.Value.Items.First().Email);
    }

    [Fact]
    [Trait("TestType", "Functional")]
    [Trait("TestType", "Module")]
    public async Task Handle_ShouldLeaveStatusNullWhenBlank()
    {
        UserListFilter? captured = null;
        var repository = new Mock<IUserRepository>();
        repository
            .Setup(x => x.GetPagedAsync(It.IsAny<UserListFilter>(), It.IsAny<CancellationToken>()))
            .Callback<UserListFilter, CancellationToken>((f, _) => captured = f)
            .ReturnsAsync(((IReadOnlyList<User>)new List<User>(), 0));
        var handler = new GetUsersQueryHandler(repository.Object, CreateMapper(), Mock.Of<ILogger<GetUsersQueryHandler>>());

        var result = await handler.Handle(new GetUsersQuery { Status = "   " }, CancellationToken.None);

        Assert.True(result.IsSuccess);
        Assert.NotNull(captured);
        Assert.Null(captured!.Status);
    }

    [Fact]
    public async Task Handle_InvalidStatusNeverReadsUnfilteredUsers()
    {
        var repository = new Mock<IUserRepository>();
        var handler = new GetUsersQueryHandler(repository.Object, CreateMapper(), Mock.Of<ILogger<GetUsersQueryHandler>>());

        var result = await handler.Handle(new GetUsersQuery { Status = "not-a-status" }, default);

        repository.VerifyNoOtherCalls();
        Assert.True(result.IsFailure);
        Assert.Equal("INVALID_USER_STATUS", result.Error!.Code);
    }

    [Fact]
    [Trait("TestType", "Resilience")]
    [Trait("TestType", "Regression")]
    public async Task Handle_ShouldReturnFailureWhenRepositoryThrows()
    {
        var repository = new Mock<IUserRepository>();
        repository
            .Setup(x => x.GetPagedAsync(It.IsAny<UserListFilter>(), It.IsAny<CancellationToken>()))
            .ThrowsAsync(new InvalidOperationException("database unavailable"));
        var handler = new GetUsersQueryHandler(
            repository.Object,
            CreateMapper(),
            Mock.Of<ILogger<GetUsersQueryHandler>>());

        var result = await handler.Handle(new GetUsersQuery(), CancellationToken.None);

        Assert.True(result.IsFailure);
        Assert.Equal("GET_USERS_ERROR", result.Error!.Code);
    }

    private static IMapper CreateMapper()
    {
        var mapper = new Mock<IMapper>();
        mapper
            .Setup(x => x.Map<List<UserListDto>>(It.IsAny<List<User>>()))
            .Returns((List<User> source) => source.Select(user => new UserListDto
            {
                Id = user.Id,
                Email = user.Email.Value,
                FirstName = user.FirstName,
                LastName = user.LastName,
                Status = user.Status.ToString(),
                LastLoginAt = user.LastLoginAt,
                CreatedAt = user.CreatedAt
            }).ToList());

        return mapper.Object;
    }

    private static User CreateUser(string email, string firstName, string lastName)
    {
        var user = User.Create(Email.Create(email), "hashed-password", firstName, lastName);
        user.ClearDomainEvents();
        return user;
    }
}
