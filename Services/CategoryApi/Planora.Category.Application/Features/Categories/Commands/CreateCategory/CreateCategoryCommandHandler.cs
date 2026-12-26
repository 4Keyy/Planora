using Planora.BuildingBlocks.Application.Context;
using Planora.BuildingBlocks.Application.Services;
using Planora.Category.Application.DTOs;
using static Planora.BuildingBlocks.Application.Services.BusinessEvents;

namespace Planora.Category.Application.Features.Categories.Commands.CreateCategory
{
    public sealed class CreateCategoryCommandHandler : IRequestHandler<CreateCategoryCommand, Result<CategoryDto>>
    {
        private readonly IRepository<Domain.Entities.Category> _repository;
        private readonly IUnitOfWork _unitOfWork;
        private readonly IMapper _mapper;
        private readonly ILogger<CreateCategoryCommandHandler> _logger;
        private readonly ICurrentUserContext _currentUserContext;
        private readonly IBusinessEventLogger? _businessLogger;

        public CreateCategoryCommandHandler(
            IRepository<Domain.Entities.Category> repository,
            IUnitOfWork unitOfWork,
            IMapper mapper,
            ILogger<CreateCategoryCommandHandler> logger,
            ICurrentUserContext currentUserContext,
            IBusinessEventLogger? businessLogger = null)
        {
            _repository = repository;
            _unitOfWork = unitOfWork;
            _mapper = mapper;
            _logger = logger;
            _currentUserContext = currentUserContext;
            _businessLogger = businessLogger;
        }

        public async Task<Result<CategoryDto>> Handle(CreateCategoryCommand request, CancellationToken cancellationToken)
        {
            try
            {
                var userId = request.ServiceOwnerId ?? _currentUserContext.UserId;
                if (request.ServiceOwnerId.HasValue && _currentUserContext.IsAuthenticated &&
                    _currentUserContext.UserId != userId)
                {
                    return Result.Failure<CategoryDto>("FORBIDDEN", "Access denied");
                }

                var category = Domain.Entities.Category.Create(
                    userId,
                    request.Name,
                    request.Description,
                    request.Color ?? "#000000",
                    request.Icon,
                    request.DisplayOrder);

                await _repository.AddAsync(category, cancellationToken);
                await _unitOfWork.SaveChangesAsync(cancellationToken);

                var dto = _mapper.Map<CategoryDto>(category);
                if (_businessLogger is not null)
                {
                    var existingCategoryCount = await TryCountUserCategoriesAsync(userId, cancellationToken);
                    if (existingCategoryCount <= 1)
                    {
                        _businessLogger.LogBusinessEvent(
                            FirstCategoryCreated,
                            $"User {userId} created their first category",
                            new { CategoryId = category.Id },
                            userId.ToString());
                    }
                }

                _logger.LogInformation("Category created: {CategoryId}", category.Id);
                return Result.Success(dto);
            }
            catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
            {
                throw;
            }
            catch (Exception ex)
            {
                _logger.LogError(ex, "Failed to create category");
                // Do not surface ex.Message to the client (can leak internal/DB detail) — log it, return a safe message.
                return Result.Failure<CategoryDto>("CREATE_FAILED", "Failed to create the category.");
            }
        }

        private async Task<int> TryCountUserCategoriesAsync(Guid userId, CancellationToken cancellationToken)
        {
            try
            {
                return await _repository.CountAsync(
                    category => category.UserId == userId && !category.IsDeleted,
                    cancellationToken);
            }
            catch (Exception ex)
            {
                _logger.LogDebug(ex, "Could not count categories for first-category analytics event");
                return int.MaxValue;
            }
        }
    }
}
