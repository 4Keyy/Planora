using Planora.Auth.Application.Features.Users.Queries.GetUsers;
using Planora.Auth.Application.Features.Users.Validators.GetUsers;

namespace Planora.UnitTests.Services.AuthApi.Users.Validators;

public sealed class GetUsersQueryValidatorTests
{
    [Theory]
    [InlineData("active", true)]
    [InlineData(" PendingVerification ", true)]
    [InlineData("", true)]
    [InlineData("not-a-status", false)]
    [InlineData("999", false)]
    [InlineData("Active,Locked", false)]
    public void Validate_StatusMustBeOneKnownValueOrEmpty(string status, bool valid)
    {
        var result = new GetUsersQueryValidator().Validate(new GetUsersQuery { Status = status });

        Assert.Equal(valid, result.IsValid);
        if (!valid)
            Assert.Equal(nameof(GetUsersQuery.Status), Assert.Single(result.Errors).PropertyName);
    }

    [Fact]
    public void Validate_CalendarEndIncludesTheEntireDay()
    {
        var day = new DateTime(2024, 2, 29);
        var validator = new GetUsersQueryValidator();

        Assert.True(validator.Validate(new GetUsersQuery { CreatedFrom = day, CreatedTo = day }).IsValid);
        Assert.True(validator.Validate(new GetUsersQuery { CreatedFrom = day.AddHours(12), CreatedTo = day }).IsValid);
        Assert.True(validator.Validate(new GetUsersQuery { CreatedFrom = day.AddDays(1).AddTicks(-1), CreatedTo = day }).IsValid);
        Assert.False(validator.Validate(new GetUsersQuery { CreatedFrom = day.AddDays(1), CreatedTo = day }).IsValid);
        var midnight = DateTime.SpecifyKind(day, DateTimeKind.Utc);
        Assert.False(validator.Validate(new GetUsersQuery { CreatedFrom = midnight, CreatedTo = midnight }).IsValid);
    }

    [Fact]
    [Trait("TestType", "Unit")]
    [Trait("TestType", "Regression")]
    public void Validate_ShouldAcceptDefaultPaginationAndAscendingDateRange()
    {
        var validator = new GetUsersQueryValidator();

        var result = validator.Validate(new GetUsersQuery
        {
            CreatedFrom = DateTime.UtcNow.AddDays(-7),
            CreatedTo = DateTime.UtcNow
        });

        Assert.True(result.IsValid);
    }

    [Fact]
    [Trait("TestType", "Unit")]
    [Trait("TestType", "Regression")]
    public void Validate_ShouldRejectInvertedCreatedRange()
    {
        var validator = new GetUsersQueryValidator();

        var result = validator.Validate(new GetUsersQuery
        {
            CreatedFrom = DateTime.UtcNow,
            CreatedTo = DateTime.UtcNow.AddDays(-1)
        });

        Assert.False(result.IsValid);
        Assert.Contains(result.Errors, error =>
            error.PropertyName == nameof(GetUsersQuery.CreatedFrom) &&
            error.ErrorMessage == "CreatedFrom must be earlier than CreatedTo");
    }
}
