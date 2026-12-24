namespace Planora.Auth.Application.Common.Security;

internal static class AccountChangeNotification
{
    // Called only after commit. A disconnected browser must not suppress a security notice.
    public static async Task<AccountChangeReceipt> SendAsync(
        Guid userId, Func<CancellationToken, Task> send, ILogger logger)
    {
        using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
        try
        {
            await send(timeout.Token);
            return new AccountChangeReceipt(NotificationFailed: false);
        }
        catch (Exception ex)
        {
            // Provider exception text can include recipients. Report only the error type.
            logger.LogWarning("Account change committed but notification failed for {UserId} ({ErrorType})",
                userId, ex.GetType().Name);
            return new AccountChangeReceipt(NotificationFailed: true);
        }
    }
}
