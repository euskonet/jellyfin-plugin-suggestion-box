using System.Security.Cryptography;
using System.Text;
using Microsoft.AspNetCore.Builder;
using Microsoft.AspNetCore.Hosting;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging;
using Microsoft.Net.Http.Headers;

namespace Jellyfin.Plugin.SuggestionBox.Services;

/// <summary>
/// Adds the client script to index.html while it is being served. Nothing on disk changes.
/// </summary>
public sealed class ScriptInjectionFilter(ILogger<ScriptInjectionFilter> logger) : IStartupFilter
{
    // Relative to /web/, so it also works with a base URL or behind a reverse proxy.
    private static readonly string _tag = $"<script defer src=\"../SuggestionBox/client.js?v={Resources.Version}\"></script>";

    public Action<IApplicationBuilder> Configure(Action<IApplicationBuilder> next) => app =>
    {
        app.Use(InvokeAsync);
        next(app);
    };

    private static bool IsIndex(HttpRequest request)
    {
        var path = request.Path.Value;
        return HttpMethods.IsGet(request.Method)
            && path is not null
            && (path.EndsWith("/web/", StringComparison.OrdinalIgnoreCase)
                || path.EndsWith("/web/index.html", StringComparison.OrdinalIgnoreCase));
    }

    private async Task InvokeAsync(HttpContext context, RequestDelegate next)
    {
        if (!IsIndex(context.Request))
        {
            await next(context).ConfigureAwait(false);
            return;
        }

        // Ask for the whole page, uncompressed: the browser may hold a copy without the script.
        var headers = context.Request.Headers;
        var knownTags = headers.IfNoneMatch.ToString();
        headers.Remove(HeaderNames.AcceptEncoding);
        headers.Remove(HeaderNames.IfNoneMatch);
        headers.Remove(HeaderNames.IfModifiedSince);
        headers.Remove(HeaderNames.Range);
        headers.Remove(HeaderNames.IfRange);

        var original = context.Response.Body;
        using var buffer = new MemoryStream();
        context.Response.Body = buffer;
        try
        {
            await next(context).ConfigureAwait(false);
        }
        finally
        {
            context.Response.Body = original;
        }

        var body = buffer.ToArray();
        var response = context.Response;
        if (response.StatusCode == StatusCodes.Status200OK
            && response.ContentType?.StartsWith("text/html", StringComparison.OrdinalIgnoreCase) == true
            && !response.Headers.ContainsKey(HeaderNames.ContentEncoding))
        {
            var html = Encoding.UTF8.GetString(body);
            var position = html.LastIndexOf("</body>", StringComparison.OrdinalIgnoreCase);
            if (position < 0)
            {
                logger.LogWarning("index.html has no </body>; the suggestion link will not be shown");
            }
            else
            {
                body = Encoding.UTF8.GetBytes(html.Insert(position, _tag));
                var etag = $"\"{Convert.ToHexString(SHA256.HashData(body))[..32]}\"";
                response.Headers.Remove(HeaderNames.LastModified);
                response.Headers.Remove(HeaderNames.AcceptRanges);
                response.Headers.ETag = etag;
                response.Headers.CacheControl = "no-cache";
                if (knownTags.Contains(etag, StringComparison.Ordinal))
                {
                    response.StatusCode = StatusCodes.Status304NotModified;
                    response.ContentLength = null;
                    return;
                }

                response.ContentLength = body.Length;
            }
        }

        if (body.Length > 0)
        {
            await original.WriteAsync(body, context.RequestAborted).ConfigureAwait(false);
        }
    }
}
