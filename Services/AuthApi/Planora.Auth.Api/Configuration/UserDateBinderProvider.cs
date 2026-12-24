using System.Globalization;
using Microsoft.AspNetCore.Mvc.ModelBinding;
using Microsoft.AspNetCore.Mvc.ModelBinding.Binders;
using Planora.Auth.Application.Features.Users.Queries.GetUsers;

namespace Planora.Auth.Api.Configuration;

/// <summary>Preserve the distinction between an inclusive calendar end and an exact instant.</summary>
public sealed class UserDateBinderProvider : IModelBinderProvider
{
    public IModelBinder? GetBinder(ModelBinderProviderContext context)
    {
        if (context.Metadata.ContainerType != typeof(GetUsersQuery) ||
            context.Metadata.PropertyName != nameof(GetUsersQuery.CreatedTo))
            return null;

        return new CreatedToBinder(context.Services.GetRequiredService<ILoggerFactory>());
    }

    // Keep an ISO calendar date distinct from an explicit midnight without an offset.
    private sealed class CreatedToBinder(ILoggerFactory loggerFactory) : IModelBinder
    {
        public Task BindModelAsync(ModelBindingContext bindingContext)
        {
            var raw = bindingContext.ValueProvider.GetValue(bindingContext.ModelName).FirstValue;
            var styles = DateTimeStyles.AllowWhiteSpaces | DateTimeStyles.AdjustToUniversal;
            if (!DateOnly.TryParseExact(raw?.Trim(), "yyyy-MM-dd", CultureInfo.InvariantCulture, DateTimeStyles.None, out _))
                styles |= DateTimeStyles.AssumeUniversal;

            return new DateTimeModelBinder(styles, loggerFactory).BindModelAsync(bindingContext);
        }
    }
}
