using Planora.Auth.Application.Common.Interfaces;
using Planora.Auth.Domain.Entities;
using Planora.Auth.Domain.Repositories;
using System.Security.Cryptography;

namespace Planora.Auth.Infrastructure.Services.Security;

public sealed class RecoveryCodeService : IRecoveryCodeService
{
    private const int CodeCount = 10;
    private const string Alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

    private readonly IAuthUnitOfWork _unitOfWork;
    private readonly IPasswordHasher _passwordHasher;
    private readonly ILogger<RecoveryCodeService> _logger;

    public RecoveryCodeService(
        IAuthUnitOfWork unitOfWork,
        IPasswordHasher passwordHasher,
        ILogger<RecoveryCodeService> logger)
    {
        _unitOfWork = unitOfWork;
        _passwordHasher = passwordHasher;
        _logger = logger;
    }

    public async Task<IReadOnlyList<string>?> TryConfirmWithRecoveryCodesAsync(
        Guid userId,
        string verifiedSecret,
        CancellationToken cancellationToken = default)
    {
        // Complete the expensive work before taking the user's transaction lock.
        var plaintext = new List<string>(CodeCount);
        var codes = new List<UserRecoveryCode>(CodeCount);
        while (plaintext.Count < CodeCount)
        {
            cancellationToken.ThrowIfCancellationRequested();
            var code = GenerateCode();
            if (plaintext.Contains(code)) continue;
            plaintext.Add(code);
            codes.Add(new UserRecoveryCode(userId, _passwordHasher.HashPassword(code)));
        }

        if (await _unitOfWork.TryConfirmTwoFactorAsync(userId, verifiedSecret, codes, cancellationToken) is null)
            return null;

        _logger.LogInformation("Generated {Count} recovery codes for user {UserId}", CodeCount, userId);

        return plaintext.AsReadOnly();
    }

    public async Task<bool> ValidateAndConsumeCodeAsync(
        Guid userId,
        string code,
        CancellationToken cancellationToken = default)
    {
        if (string.IsNullOrWhiteSpace(code))
            return false;

        var unused = await _unitOfWork.RecoveryCodes.GetUnusedByUserIdAsync(userId, cancellationToken);
        var normalizedCode = code.ToUpperInvariant();

        foreach (var rc in unused)
        {
            cancellationToken.ThrowIfCancellationRequested();
            if (!_passwordHasher.VerifyPassword(normalizedCode, rc.CodeHash))
                continue;

            if (!await _unitOfWork.RecoveryCodes.TryConsumeAsync(userId, rc.Id, rc.CodeHash, cancellationToken))
                return false;

            _logger.LogWarning("Recovery code consumed for user {UserId}", userId);
            return true;
        }

        return false;
    }

    private static string GenerateCode()
    {
        var chars = new char[10];
        for (var i = 0; i < chars.Length; i++)
            chars[i] = Alphabet[RandomNumberGenerator.GetInt32(Alphabet.Length)];

        return $"{new string(chars, 0, 5)}-{new string(chars, 5, 5)}";
    }
}
