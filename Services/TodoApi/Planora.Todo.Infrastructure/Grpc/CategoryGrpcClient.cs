using Planora.GrpcContracts;
using Grpc.Core;
using Planora.Todo.Application.Exceptions;
using Planora.Todo.Application.Interfaces;
using Microsoft.Extensions.Logging;

namespace Planora.Todo.Infrastructure.Grpc;

/// <summary>
/// gRPC client wrapper for calling Category API to fetch category information.
/// </summary>
public sealed class CategoryGrpcClient : ICategoryGrpcClient
{
    private readonly CategoryService.CategoryServiceClient _client;
    private readonly ILogger<CategoryGrpcClient> _logger;

    public CategoryGrpcClient(
        CategoryService.CategoryServiceClient client,
        ILogger<CategoryGrpcClient> logger)
    {
        _client = client ?? throw new ArgumentNullException(nameof(client));
        _logger = logger ?? throw new ArgumentNullException(nameof(logger));
    }

    public async Task<IReadOnlyDictionary<CategoryLookup, CategoryInfo>> GetCategoryInfosAsync(
        IReadOnlyCollection<CategoryLookup> keys, CancellationToken cancellationToken)
    {
        cancellationToken.ThrowIfCancellationRequested();
        var result = new Dictionary<CategoryLookup, CategoryInfo>();
        var valid = keys.Where(key => key.UserId != Guid.Empty && key.CategoryId != Guid.Empty).Distinct();
        foreach (var chunk in valid.Chunk(100))
        {
            cancellationToken.ThrowIfCancellationRequested();
            var requested = chunk.ToHashSet();
            var request = new GetCategoryLabelsRequest();
            request.Lookups.AddRange(chunk.Select(key => new GetCategoryByIdRequest
            {
                UserId = key.UserId.ToString(),
                CategoryId = key.CategoryId.ToString()
            }));

            try
            {
                var response = await _client.GetCategoryLabelsAsync(request, cancellationToken: cancellationToken);
                foreach (var category in response.Categories)
                {
                    if (!Guid.TryParse(category.UserId, out var owner) || !Guid.TryParse(category.Id, out var id))
                        continue;

                    var key = new CategoryLookup(owner, id);
                    if (requested.Contains(key))
                        result.TryAdd(key, new CategoryInfo(id, owner, category.Name,
                            string.IsNullOrEmpty(category.Color) ? null : category.Color,
                            string.IsNullOrEmpty(category.Icon) ? null : category.Icon));
                }
            }
            catch (RpcException ex) when (ex.StatusCode == StatusCode.Unimplemented)
            {
                // Older Category servers have only the single-key RPC. Do not retry
                // throttling, permission errors, timeouts or other failures this way.
                foreach (var key in chunk)
                {
                    cancellationToken.ThrowIfCancellationRequested();
                    var info = await GetCategoryInfoAsync(key.CategoryId, key.UserId, cancellationToken);
                    if (info != null) result.TryAdd(key, info);
                }
            }
            catch (RpcException ex) when (ex.StatusCode == StatusCode.Cancelled && cancellationToken.IsCancellationRequested)
            {
                throw new OperationCanceledException("Category lookup cancelled", ex, cancellationToken);
            }
        }

        return result;
    }

    /// <summary>
    /// Fetches category name, color, and icon for a given category ID.
    /// </summary>
    /// <param name="categoryId">The category ID to fetch information for.</param>
    /// <param name="userId">The user ID the category must belong to.</param>
    /// <param name="cancellationToken">Cancellation token.</param>
    /// <returns>Category information, or null if not found for that user.</returns>
    public async Task<CategoryInfo?> GetCategoryInfoAsync(
        Guid categoryId,
        Guid userId,
        CancellationToken cancellationToken)
    {
        try
        {
            _logger.LogDebug(
                "Requesting category info for CategoryId {CategoryId} scoped to user {UserId}",
                categoryId,
                userId);
            
            var request = new GetCategoryByIdRequest
            {
                CategoryId = categoryId.ToString(),
                UserId = userId.ToString()
            };

            var response = await _client.GetCategoryByIdAsync(request, cancellationToken: cancellationToken);

            if (response?.Category == null || string.IsNullOrWhiteSpace(response.Category.Id))
            {
                _logger.LogWarning(
                    "Category {CategoryId} returned an empty response for user {UserId}",
                    categoryId,
                    userId);
                return null;
            }

            if (!Guid.TryParse(response.Category.Id, out var responseCategoryId) ||
                !Guid.TryParse(response.Category.UserId, out var responseUserId))
            {
                _logger.LogWarning(
                    "Category lookup returned invalid identifiers for category {CategoryId} and user {UserId}",
                    categoryId, userId);
                return null;
            }

            if (responseCategoryId != categoryId || responseUserId != userId)
            {
                _logger.LogWarning(
                    "Category lookup returned a different identity for category {CategoryId} and user {UserId}",
                    categoryId, userId);
                return null;
            }

            return new CategoryInfo(
                responseCategoryId,
                responseUserId,
                response.Category.Name,
                string.IsNullOrEmpty(response.Category.Color) ? null : response.Category.Color,
                string.IsNullOrEmpty(response.Category.Icon) ? null : response.Category.Icon);
        }
        catch (RpcException ex) when (ex.StatusCode == StatusCode.Cancelled && cancellationToken.IsCancellationRequested)
        {
            throw new OperationCanceledException("Category lookup cancelled", ex, cancellationToken);
        }
        catch (RpcException ex) when (ex.StatusCode == StatusCode.NotFound)
        {
            _logger.LogWarning(
                "Category {CategoryId} not found for user {UserId}",
                categoryId,
                userId);
            return null;
        }
        catch (RpcException ex) when (ex.StatusCode == StatusCode.PermissionDenied || ex.StatusCode == StatusCode.Unauthenticated)
        {
            _logger.LogWarning(
                ex,
                "Category {CategoryId} is not accessible to user {UserId}: Status={Status}",
                categoryId,
                userId,
                ex.StatusCode);
            return null;
        }
        catch (RpcException ex) when (ex.StatusCode == StatusCode.Unavailable || ex.StatusCode == StatusCode.DeadlineExceeded)
        {
            _logger.LogWarning(
                ex,
                "Category API unavailable while fetching category {CategoryId} for user {UserId}: Status={Status}",
                categoryId,
                userId,
                ex.StatusCode);
            throw new ExternalServiceUnavailableException("CategoryApi", "GetCategoryById", ex);
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception ex)
        {
            _logger.LogError(
                ex,
                "Unexpected error fetching category {CategoryId} for user {UserId}: {ExceptionType}",
                categoryId,
                userId,
                ex.GetType().Name);
            throw;
        }
    }
}
