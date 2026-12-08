using System.Text.Json.Serialization;
using Planora.Category.Application.DTOs;

namespace Planora.Category.Application.Features.Categories.Commands.UpdateCategory
{
    public sealed record UpdateCategoryCommand(
        Guid CategoryId,
        string? Name = null,
        string? Description = null,
        string? Color = null,
        string? Icon = null,
        int? DisplayOrder = null) : ICommand<Result<CategoryDto>>
    {
        // Bind JSON through the init properties so an omitted icon never calls its setter.
        [JsonConstructor]
        private UpdateCategoryCommand() : this(Guid.Empty) { }

        internal bool HasIcon { get; private init; } = Icon is not null;

        public string? Icon
        {
            get;
            init
            {
                field = value;
                HasIcon = true;
            }
        } = Icon;
    }
}
