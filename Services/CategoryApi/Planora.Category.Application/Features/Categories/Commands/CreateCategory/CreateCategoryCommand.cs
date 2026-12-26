using Planora.Category.Application.DTOs;

namespace Planora.Category.Application.Features.Categories.Commands.CreateCategory
{
    public sealed record CreateCategoryCommand(
        Guid? UserId,
        string Name,
        string? Description,
        string? Color,
        string? Icon,
        int DisplayOrder = 0) : ICommand<Result<CategoryDto>>
    {
        // HTTP binds this command from JSON. Only the authenticated RPC adapter can
        // supply an explicit owner through the factory, never the public UserId field.
        internal Guid? ServiceOwnerId { get; private init; }

        public static CreateCategoryCommand FromService(Guid ownerId, string name)
        {
            ArgumentOutOfRangeException.ThrowIfEqual(ownerId, Guid.Empty);
            return new CreateCategoryCommand(ownerId, name, null, null, null) { ServiceOwnerId = ownerId };
        }
    }
}
