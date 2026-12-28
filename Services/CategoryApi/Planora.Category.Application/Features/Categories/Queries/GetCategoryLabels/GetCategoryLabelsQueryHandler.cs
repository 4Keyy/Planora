using Planora.Category.Application.DTOs;
using Planora.Category.Domain.Repositories;

namespace Planora.Category.Application.Features.Categories.Queries.GetCategoryLabels;

public sealed class GetCategoryLabelsQueryHandler(
    ICategoryRepository repository,
    IMapper mapper,
    ILogger<GetCategoryLabelsQueryHandler> logger)
    : IRequestHandler<GetCategoryLabelsQuery, Result<IReadOnlyList<CategoryDto>>>
{
    public async Task<Result<IReadOnlyList<CategoryDto>>> Handle(
        GetCategoryLabelsQuery request, CancellationToken cancellationToken)
    {
        try
        {
            var rows = await repository.GetByOwnerAndCategoryIdsAsync(request.Keys, cancellationToken);
            return Result.Success<IReadOnlyList<CategoryDto>>(rows.Select(row => mapper.Map<CategoryDto>(row)).ToList());
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            throw;
        }
        catch (Exception ex)
        {
            logger.LogError(ex, "Failed to load category labels");
            return Result.Failure<IReadOnlyList<CategoryDto>>("QUERY_FAILED", "Failed to load category labels.");
        }
    }
}
