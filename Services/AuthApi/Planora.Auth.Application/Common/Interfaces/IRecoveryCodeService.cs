namespace Planora.Auth.Application.Common.Interfaces
{
    public interface IRecoveryCodeService
    {
        Task<IReadOnlyList<string>?> TryConfirmWithRecoveryCodesAsync(
            Guid userId,
            string verifiedSecret,
            CancellationToken cancellationToken = default);

        Task<bool> ValidateAndConsumeCodeAsync(
            Guid userId,
            string code,
            CancellationToken cancellationToken = default);
    }
}
