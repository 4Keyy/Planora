using System.Collections.Concurrent;
using System.Security.Claims;
using System.Text;
using System.Text.Json;
using Microsoft.AspNetCore.Http.Connections;
using Microsoft.AspNetCore.SignalR;
using Planora.BuildingBlocks.Infrastructure.Logging;

// No application database, user credentials or external endpoints. Hold the server
// open until a loopback client has actually read the first part of the response.
var builder = WebApplication.CreateBuilder();
builder.WebHost.UseUrls("http://127.0.0.1:0");
builder.Logging.ClearProviders();
var logs = new CaptureLogger();
builder.Services.AddSingleton<ILogger<HttpLoggingMiddleware>>(logs);
builder.Services.AddSignalR();
await using var app = builder.Build();
var aborted = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
var release = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
var flushed = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);
var replaced = 0;
var originalStream = new object();

app.Use(async (context, next) =>
{
    var original = context.Response.Body;
    context.Items[originalStream] = original;
    try
    {
        await next(context);
    }
    catch (InvalidOperationException failure) when (failure.Message == "fixture failure")
    {
        if (original != context.Response.Body) Interlocked.Exchange(ref replaced, 1);
        context.Response.StatusCode = 409;
        await context.Response.WriteAsync("caught");
    }
});
app.UseMiddleware<HttpLoggingMiddleware>();
app.Use(async (context, next) =>
{
    if (context.Items[originalStream] != context.Response.Body) Interlocked.Exchange(ref replaced, 1);
    var claim = context.Request.Path == "/raw" ? "sub" : ClaimTypes.NameIdentifier;
    context.User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(claim, "fixture-user")], "fixture"));
    await next(context);
});
app.MapGet("/raw", () => "ok");
app.MapGet("/mapped", () => "ok");
app.MapGet("/fail", (HttpContext _) => Task.FromException(new InvalidOperationException("fixture failure")));
app.MapGet("/large", async context =>
{
    var block = Enumerable.Repeat((byte)77, 65536).ToArray();
    context.Response.ContentLength = block.Length * 128;
    var token = context.RequestAborted;
    await context.Response.Body.WriteAsync(block, token);
    await context.Response.Body.FlushAsync(token);
    flushed.TrySetResult();
    await release.Task.WaitAsync(token);
    for (var i = 1; i < 128; i++) await context.Response.Body.WriteAsync(block, token);
});
app.MapGet("/abort", async context =>
{
    var token = context.RequestAborted;
    context.Response.ContentType = "text/event-stream";
    await context.Response.WriteAsync("data: live\n\n", token);
    await context.Response.Body.FlushAsync(token);
    using var registration = token.Register(() => aborted.TrySetResult());
    await Task.Delay(Timeout.Infinite, token);
});
app.MapHub<ProbeHub>("/hub", options => options.Transports = HttpTransportType.ServerSentEvents);
await app.StartAsync();

using var handler = new SocketsHttpHandler { UseProxy = false, MaxResponseDrainSize = 0 };
using var client = new HttpClient(handler) { BaseAddress = new Uri(app.Urls.Single()) };
var failures = 0;
async Task CheckAsync(string name, Func<CancellationToken, Task<bool>> run)
{
    using var timeout = new CancellationTokenSource(TimeSpan.FromSeconds(5));
    try
    {
        if (await run(timeout.Token))
        {
            Console.WriteLine($"PASS {name}");
            return;
        }
        Console.Error.WriteLine($"FAIL {name}");
    }
    catch (Exception error)
    {
        Console.Error.WriteLine($"FAIL {name} ({error.GetType().Name})");
    }
    failures++;
}

await CheckAsync("raw and mapped subject after authentication", async token =>
{
    await client.GetStringAsync("/raw", token);
    await client.GetStringAsync("/mapped", token);
    return logs.Entries.Count(entry => entry is (true, "fixture-user")) == 2 &&
           logs.Entries.Count(entry => entry is (false, "Anonymous")) == 2;
});

await CheckAsync("outer error response", async token =>
{
    using var response = await client.GetAsync("/fail", token);
    return (int)response.StatusCode == 409 && await response.Content.ReadAsStringAsync(token) == "caught";
});

await CheckAsync("first block before completion and full 8 MiB payload", async token =>
{
    var request = client.GetAsync("/large", HttpCompletionOption.ResponseHeadersRead, token);
    try
    {
        await flushed.Task.WaitAsync(token);
        using var response = await request;
        await using var stream = await response.Content.ReadAsStreamAsync(token);
        var block = new byte[65536];
        for (var i = 0; i < 128; i++)
        {
            await stream.ReadExactlyAsync(block, token);
            if (block.AsSpan().ContainsAnyExcept((byte)77)) return false;
            if (i == 0) release.TrySetResult();
        }
        return await stream.ReadAsync(block, token) == 0;
    }
    finally
    {
        release.TrySetResult();
    }
});

await CheckAsync("client disconnect reaches the streaming endpoint", async token =>
{
    using (var response = await client.GetAsync("/abort", HttpCompletionOption.ResponseHeadersRead, token))
    {
        using var reader = new StreamReader(await response.Content.ReadAsStreamAsync(token));
        if (await reader.ReadLineAsync(token) != "data: live") return false;
    }
    await aborted.Task.WaitAsync(token);
    return true;
});

await CheckAsync("SignalR SSE handshake and first invocation", async token =>
{
    using var registration = await client.PostAsync("/hub/negotiate?negotiateVersion=1", null, token);
    registration.EnsureSuccessStatusCode();
    using var doc = JsonDocument.Parse(await registration.Content.ReadAsStringAsync(token));
    var url = "/hub?id=" + Uri.EscapeDataString(doc.RootElement.GetProperty("connectionToken").GetString()!);
    using var request = new HttpRequestMessage(HttpMethod.Get, url);
    request.Headers.Accept.ParseAdd("text/event-stream");
    using var response = await client.SendAsync(request, HttpCompletionOption.ResponseHeadersRead, token);
    if (response.Content.Headers.ContentType?.MediaType != "text/event-stream") return false;
    using var reader = new StreamReader(await response.Content.ReadAsStreamAsync(token));
    using var content = new StringContent("{\"protocol\":\"json\",\"version\":1}\u001e", Encoding.UTF8, "text/plain");
    using var handshake = await client.PostAsync(url, content, token);
    handshake.EnsureSuccessStatusCode();
    while (await reader.ReadLineAsync(token) is { } line)
    {
        if (!line.StartsWith("data:", StringComparison.Ordinal)) continue;
        foreach (var frame in line[5..].Trim().Split('\u001e', StringSplitOptions.RemoveEmptyEntries))
        {
            using var message = JsonDocument.Parse(frame);
            var root = message.RootElement;
            if (root.TryGetProperty("target", out var target) && target.GetString() == "probe")
                return root.GetProperty("arguments")[0].GetString() == "payload";
        }
    }
    return false;
});

await CheckAsync("original response stream", _ => Task.FromResult(Volatile.Read(ref replaced) == 0));
await app.StopAsync(TimeSpan.FromSeconds(3));
return failures;

public sealed class ProbeHub : Hub
{
    public override Task OnConnectedAsync() => Clients.Caller.SendAsync("probe", "payload");
}

internal sealed class CaptureLogger : ILogger<HttpLoggingMiddleware>
{
    public ConcurrentQueue<(bool Response, string? Subject)> Entries { get; } = new();
    public IDisposable? BeginScope<T>(T state) where T : notnull => null;
    public bool IsEnabled(LogLevel level) => true;

    public void Log<T>(LogLevel level, EventId id, T state, Exception? error, Func<T, Exception?, string> format)
    {
        if (state is not IEnumerable<KeyValuePair<string, object?>> entries) return;
        var values = entries.ToDictionary();
        if (values.TryGetValue("UserId", out var user))
            Entries.Enqueue((values.ContainsKey("ResponseSize"), user?.ToString()));
    }
}
