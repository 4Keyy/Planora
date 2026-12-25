using System.Globalization;
using System.Text.Json;
using Microsoft.AspNetCore.WebUtilities;

namespace Planora.Realtime.Api.Controllers;

/// <summary>Only a position in the recipient's log. Authority always comes from the JWT.</summary>
internal static class NotificationCursor
{
    public const string Header = "X-Next-Cursor";

    public static string Encode(DateTime time, Guid id) =>
        WebEncoders.Base64UrlEncode(JsonSerializer.SerializeToUtf8Bytes(new
        {
            v = 1,
            occurredOnUtc = time.ToString("O", CultureInfo.InvariantCulture),
            id
        }));

    public static bool TryDecode(string? token, out DateTime time, out Guid id)
    {
        time = default;
        id = default;
        if (token is not { Length: > 0 and <= 256 } ||
            token.Any(c => !char.IsAsciiLetterOrDigit(c) && c is not '-' and not '_'))
            return false;
        try
        {
            using var json = JsonDocument.Parse(WebEncoders.Base64UrlDecode(token));
            var root = json.RootElement;
            return root.ValueKind == JsonValueKind.Object && root.EnumerateObject().Count() == 3 &&
                root.TryGetProperty("v", out var version) && version.ValueKind == JsonValueKind.Number &&
                version.TryGetInt32(out var v) && v == 1 &&
                root.TryGetProperty("occurredOnUtc", out var stamp) && stamp.ValueKind == JsonValueKind.String &&
                DateTime.TryParseExact(stamp.GetString(), "O", CultureInfo.InvariantCulture,
                    DateTimeStyles.RoundtripKind, out time) && time.Kind == DateTimeKind.Utc &&
                root.TryGetProperty("id", out var key) && key.ValueKind == JsonValueKind.String &&
                key.TryGetGuid(out id) && id != Guid.Empty;
        }
        // GetString can fail on an unpaired surrogate even after the JSON parsed.
        catch (Exception ex) when (ex is FormatException or JsonException or InvalidOperationException)
        {
            return false;
        }
    }
}
