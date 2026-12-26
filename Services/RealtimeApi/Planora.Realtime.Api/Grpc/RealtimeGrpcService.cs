using Grpc.Core;
using Planora.GrpcContracts;
using Planora.Realtime.Application.Interfaces;

namespace Planora.Realtime.Api.Grpc;

public class RealtimeGrpcService : RealtimeService.RealtimeServiceBase
{
    private readonly INotificationService _notificationService;
    private readonly ILogger<RealtimeGrpcService> _logger;

    public RealtimeGrpcService(INotificationService notificationService, ILogger<RealtimeGrpcService> logger)
    {
        _notificationService = notificationService;
        _logger = logger;
    }

    public override async Task<SendNotificationResponse> SendNotification(SendNotificationRequest request, ServerCallContext context)
    {
        await DeliverAsync(nameof(SendNotification), () => _notificationService.SendNotificationAsync(
            request.UserId, request.Message, request.Type, context.CancellationToken), context.CancellationToken);

        return new SendNotificationResponse
        {
            Success = true
        };
    }

    public override async Task<BroadcastNotificationResponse> BroadcastNotification(BroadcastNotificationRequest request, ServerCallContext context)
    {
        await DeliverAsync(nameof(BroadcastNotification), () => _notificationService.SendToAllAsync(
            request.Message, request.Type, context.CancellationToken), context.CancellationToken);

        return new BroadcastNotificationResponse
        {
            Success = true
        };
    }

    private async Task DeliverAsync(string operation, Func<Task> send, CancellationToken cancellationToken)
    {
        try
        {
            await send();
        }
        catch (OperationCanceledException) when (cancellationToken.IsCancellationRequested)
        {
            _logger.LogDebug("Notification RPC {Operation} cancelled", operation);
            throw;
        }
        catch (Exception failure)
        {
            // A transport error may quote the submitted message. Keep the error class only.
            _logger.LogError("Notification RPC {Operation} failed with {ErrorType}", operation, failure.GetType().Name);
            throw;
        }
        _logger.LogInformation("Notification RPC {Operation} completed", operation);
    }
}
