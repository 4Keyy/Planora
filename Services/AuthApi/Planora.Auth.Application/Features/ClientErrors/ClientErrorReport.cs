namespace Planora.Auth.Application.Features.ClientErrors;

/// <summary>
/// A failure the web client saw — an uncaught error, an unhandled rejection, or a crash an error
/// boundary caught — reported so it reaches the service logs. The client strips tokens before
/// sending (<c>describeError</c>) and omits the Authorization header. All fields are untrusted.
/// </summary>
public sealed record ClientErrorReport
{
    /// <summary>
    /// <c>error</c>, <c>unhandledrejection</c>, <c>boundary</c>, <c>segment</c>, or <c>contract</c> —
    /// a response that did not have the shape the client reads.
    /// </summary>
    public string Kind { get; init; } = string.Empty;

    /// <summary>The error's name, e.g. <c>TypeError</c>.</summary>
    public string? Name { get; init; }

    public string Message { get; init; } = string.Empty;

    public string? Stack { get; init; }

    /// <summary>The digest Next.js shows on its error screens, linking the report to a server log.</summary>
    public string? Digest { get; init; }

    /// <summary>The page's path, without its query or fragment.</summary>
    public string Route { get; init; } = string.Empty;

    public DateTimeOffset? OccurredAt { get; init; }
}
