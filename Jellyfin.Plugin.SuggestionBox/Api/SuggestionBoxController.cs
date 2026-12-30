using System.ComponentModel.DataAnnotations;
using System.Net.Mime;
using System.Security.Claims;
using Jellyfin.Plugin.SuggestionBox.Data;
using Jellyfin.Plugin.SuggestionBox.Services;
using MediaBrowser.Common.Api;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using MimeKit;

namespace Jellyfin.Plugin.SuggestionBox.Api;

public sealed record SuggestionRequest
{
    /// <summary>Gets the key of a search result.</summary>
    [MaxLength(64)]
    public string? Key { get; init; }

    /// <summary>Gets the plain text to send when no result fits.</summary>
    [MaxLength(200)]
    public string? Text { get; init; }

    [MaxLength(200)]
    public string? Artist { get; init; }

    public SuggestionKind Kind { get; init; }
}

public sealed record StatusRequest(SuggestionStatus Status);

/// <summary>The settings as the browser sees them. A password can come in but never goes out.</summary>
public sealed record SettingsDto
{
    public bool EmailEnabled { get; init; }

    [MaxLength(255)]
    public string SmtpHost { get; init; } = string.Empty;

    [Range(1, 65535)]
    public int SmtpPort { get; init; }

    public SmtpSecurity SmtpSecurity { get; init; }

    [MaxLength(320)]
    public string SmtpUser { get; init; } = string.Empty;

    /// <summary>Gets the new password; null keeps the saved one and an empty text deletes it.</summary>
    [MaxLength(1000)]
    public string? NewPassword { get; init; }

    public bool HasPassword { get; init; }

    [MaxLength(320)]
    public string MailFrom { get; init; } = string.Empty;

    [MaxLength(2000)]
    public string MailTo { get; init; } = string.Empty;

    public string MailLanguage { get; init; } = "en";

    [Range(0, 1000)]
    public int DailyLimit { get; init; }
}

[ApiController]
[Route("SuggestionBox")]
[Produces(MediaTypeNames.Application.Json)]
public class SuggestionBoxController(SettingsStore settings, SuggestionStore store, SearchService search, Mailer mailer) : ControllerBase
{
    private const string AdminOnly = Policies.RequiresElevation;

    // The page loads the script and its texts before anyone signs in; neither holds private data.
    [HttpGet("client.js")]
    [AllowAnonymous]
    public ActionResult GetScript()
    {
        Response.Headers.CacheControl = "public, max-age=86400";
        return File(Resources.Open("client.js"), "text/javascript; charset=utf-8");
    }

    [HttpGet("Texts/{culture}")]
    [AllowAnonymous]
    public ActionResult<IReadOnlyDictionary<string, string>> GetTexts([MaxLength(20)] string culture)
    {
        Response.Headers.CacheControl = "public, max-age=86400";
        return Ok(Resources.Texts(culture));
    }

    [HttpGet("Search")]
    [Authorize]
    public async Task<ActionResult> Search(
        [FromQuery, Required] SuggestionKind kind,
        [FromQuery, Required, MaxLength(200)] string query,
        [FromQuery, MaxLength(200)] string? artist,
        [FromQuery, RegularExpression("^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,4})?$")] string? language,
        CancellationToken cancellationToken)
    {
        if (!TryGetUser(out var userId, out _))
        {
            return Forbid();
        }

        if (!Enum.IsDefined(kind) || string.IsNullOrWhiteSpace(query))
        {
            return BadRequest();
        }

        var hits = await search.SearchAsync(userId, kind, query.Trim(), artist?.Trim(), language, cancellationToken).ConfigureAwait(false);
        return Ok(hits.Select(h => new { h.Key, h.Title, h.Artist, h.Year, h.Overview, h.ImageUrl, h.Source }));
    }

    [HttpPost("Suggestions")]
    [Authorize]
    public ActionResult Suggest([FromBody, Required] SuggestionRequest request)
    {
        if (!TryGetUser(out var userId, out var userName))
        {
            return Forbid();
        }

        var suggestion = new Suggestion
        {
            Id = Guid.NewGuid(),
            CreatedAt = DateTime.UtcNow,
            UserId = userId,
            UserName = userName,
            Notice = settings.Current.EmailEnabled ? NoticeState.Sending : NoticeState.Off
        };

        if (request.Key is not null)
        {
            if (search.GetShown(userId, request.Key) is not { } hit)
            {
                return Failure(StatusCodes.Status410Gone, "expired");
            }

            suggestion = suggestion with
            {
                Kind = hit.Kind,
                Title = hit.Title,
                Artist = hit.Artist,
                Year = hit.Year,
                ImageUrl = hit.ImageUrl,
                ProviderIds = hit.ProviderIds
            };
        }
        else
        {
            var text = CleanLine(request.Text);
            if (text.Length == 0 || !Enum.IsDefined(request.Kind))
            {
                return BadRequest();
            }

            var artist = request.Kind == SuggestionKind.Music ? CleanLine(request.Artist) : string.Empty;
            suggestion = suggestion with { Kind = request.Kind, Title = text, Artist = artist.Length == 0 ? null : artist };
        }

        switch (store.Add(suggestion, settings.Current.DailyLimit))
        {
            case AddResult.Duplicate:
                return Failure(StatusCodes.Status409Conflict, "duplicate");
            case AddResult.LimitReached:
                return Failure(StatusCodes.Status429TooManyRequests, "limit");
        }

        // Saved. The user does not have to wait for the mail server.
        if (suggestion.Notice == NoticeState.Sending)
        {
            _ = Task.Run(() => mailer.NotifyAsync(suggestion));
        }

        return NoContent();
    }

    [HttpGet("Suggestions")]
    [Authorize(Policy = AdminOnly)]
    public ActionResult GetSuggestions() => Ok(store.GetAll().Select(s => new
    {
        s.Id,
        s.CreatedAt,
        s.UserName,
        s.Kind,
        s.Title,
        s.Artist,
        s.Year,
        s.ImageUrl,
        s.Status,
        s.Notice,
        s.NoticeError,
        Link = Links.For(s)
    }));

    [HttpPost("Suggestions/{id}/Status")]
    [Authorize(Policy = AdminOnly)]
    public ActionResult SetStatus(Guid id, [FromBody, Required] StatusRequest request)
    {
        if (!Enum.IsDefined(request.Status))
        {
            return BadRequest();
        }

        return store.Update(id, s => s with { Status = request.Status }) is null ? NotFound() : NoContent();
    }

    [HttpPost("Suggestions/{id}/Notify")]
    [Authorize(Policy = AdminOnly)]
    public async Task<ActionResult> Resend(Guid id)
    {
        if (store.Get(id) is not { } suggestion)
        {
            return NotFound();
        }

        await mailer.NotifyAsync(suggestion).ConfigureAwait(false);
        return NoContent();
    }

    [HttpDelete("Suggestions/{id}")]
    [Authorize(Policy = AdminOnly)]
    public ActionResult Delete(Guid id) => store.Remove(id) ? NoContent() : NotFound();

    [HttpGet("Settings")]
    [Authorize(Policy = AdminOnly)]
    public ActionResult GetSettings()
    {
        var s = settings.Current;
        return Ok(new
        {
            Settings = new SettingsDto
            {
                EmailEnabled = s.EmailEnabled,
                SmtpHost = s.SmtpHost,
                SmtpPort = s.SmtpPort,
                SmtpSecurity = s.SmtpSecurity,
                SmtpUser = s.SmtpUser,
                HasPassword = s.SmtpPassword.Length > 0,
                MailFrom = s.MailFrom,
                MailTo = s.MailTo,
                MailLanguage = s.MailLanguage,
                DailyLimit = s.DailyLimit
            },
            Languages = Resources.Languages.Select(l => new { Code = l.Key, Name = l.Value })
        });
    }

    [HttpPost("Settings")]
    [Authorize(Policy = AdminOnly)]
    public ActionResult SaveSettings([FromBody, Required] SettingsDto dto)
    {
        if (!Enum.IsDefined(dto.SmtpSecurity) || !Resources.HasLanguage(dto.MailLanguage))
        {
            return BadRequest();
        }

        if (dto.EmailEnabled && string.IsNullOrWhiteSpace(dto.SmtpHost))
        {
            return Failure(StatusCodes.Status400BadRequest, "host");
        }

        if (dto.EmailEnabled
            && (!MailboxAddress.TryParse(dto.MailFrom, out _) || !InternetAddressList.TryParse(dto.MailTo, out var to) || to.Count == 0))
        {
            return Failure(StatusCodes.Status400BadRequest, "address");
        }

        settings.Update(old => new Settings
        {
            EmailEnabled = dto.EmailEnabled,
            SmtpHost = dto.SmtpHost.Trim(),
            SmtpPort = dto.SmtpPort,
            SmtpSecurity = dto.SmtpSecurity,
            SmtpUser = dto.SmtpUser.Trim(),
            SmtpPassword = dto.NewPassword ?? old.SmtpPassword,
            MailFrom = dto.MailFrom.Trim(),
            MailTo = dto.MailTo.Trim(),
            MailLanguage = dto.MailLanguage,
            DailyLimit = dto.DailyLimit
        });
        return NoContent();
    }

    /// <summary>Sends a test e-mail with the saved settings. The answer says what went wrong.</summary>
    [HttpPost("Settings/Test")]
    [Authorize(Policy = AdminOnly)]
    public async Task<ActionResult> TestEmail()
    {
        try
        {
            await mailer.SendTestAsync().ConfigureAwait(false);
            return Ok(new { Ok = true });
        }
#pragma warning disable CA1031 // The administrator needs to see any error.
        catch (Exception ex)
#pragma warning restore CA1031
        {
            return Ok(new { Ok = false, Error = ex.Message });
        }
    }

    private static string CleanLine(string? text) =>
        new string([.. (text ?? string.Empty).Select(c => char.IsControl(c) ? ' ' : c)]).Trim();

    private ObjectResult Failure(int status, string code) => StatusCode(status, new { Code = code });

    /// <summary>API keys have no user behind them, so they cannot suggest.</summary>
    private bool TryGetUser(out Guid id, out string name)
    {
        name = User.FindFirstValue(ClaimTypes.Name) ?? string.Empty;
        return Guid.TryParse(User.FindFirstValue("Jellyfin-UserId"), out id) && id != Guid.Empty;
    }
}
