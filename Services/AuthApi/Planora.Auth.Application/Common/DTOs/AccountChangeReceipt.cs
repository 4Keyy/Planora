namespace Planora.Auth.Application.Common.DTOs;

/// <summary>The account change committed. The flag only describes the follow-up mail attempt.</summary>
public sealed record AccountChangeReceipt(bool NotificationFailed);
