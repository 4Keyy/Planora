using Planora.Category.Application.DTOs;

namespace Planora.Category.Application.Features.Categories.Queries.GetCategoryLabels;

public sealed record GetCategoryLabelsQuery(IReadOnlySet<(Guid UserId, Guid CategoryId)> Keys)
    : IQuery<Result<IReadOnlyList<CategoryDto>>>;
