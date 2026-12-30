using System.Net;
using System.Text;
using Jellyfin.Plugin.SuggestionBox.Data;
using MailKit;
using MailKit.Net.Smtp;
using MailKit.Security;
using Microsoft.Extensions.Logging;
using MimeKit;

namespace Jellyfin.Plugin.SuggestionBox.Services;

public sealed class Mailer(SettingsStore settings, SuggestionStore store, ILogger<Mailer> logger)
{
    private static readonly TimeSpan _timeout = TimeSpan.FromSeconds(30);

    /// <summary>
    /// Sends the notice for a suggestion that is already saved and records how it went.
    /// It never throws: a failed e-mail must not lose the suggestion.
    /// </summary>
    public async Task NotifyAsync(Suggestion suggestion)
    {
        string? error = null;
        try
        {
            var current = settings.Current;
            var texts = Resources.Texts(current.MailLanguage);
            var title = Describe(suggestion);
            var rows = new List<(string Label, string Value)>
            {
                (texts["mail.title"], title),
                (texts["mail.kind"], texts["kind." + suggestion.Kind]),
                (texts["mail.user"], suggestion.UserName)
            };
            if (suggestion.ProviderIds.Count == 0)
            {
                rows.Add((texts["mail.note"], texts["mail.plainText"]));
            }

            await SendAsync(current, texts["mail.subject"].Replace("{title}", title, StringComparison.Ordinal), rows, Links.For(suggestion)).ConfigureAwait(false);
        }
#pragma warning disable CA1031 // Whatever went wrong is shown to the administrator.
        catch (Exception ex)
#pragma warning restore CA1031
        {
            logger.LogError(ex, "Could not send the notice for suggestion {Id}", suggestion.Id);
            error = ex.Message;
        }

        try
        {
            store.Update(suggestion.Id, s => s with { Notice = error is null ? NoticeState.Sent : NoticeState.Failed, NoticeError = error });
        }
#pragma warning disable CA1031
        catch (Exception ex)
#pragma warning restore CA1031
        {
            logger.LogError(ex, "Could not save the notice state of suggestion {Id}", suggestion.Id);
        }
    }

    public Task SendTestAsync()
    {
        var current = settings.Current;
        var texts = Resources.Texts(current.MailLanguage);
        return SendAsync(current, texts["mail.testSubject"], [(texts["mail.note"], texts["mail.testBody"])], null);
    }

    private static string Describe(Suggestion s)
    {
        var text = new StringBuilder(s.Title);
        if (!string.IsNullOrEmpty(s.Artist))
        {
            text.Append(" – ").Append(s.Artist);
        }

        if (s.Year is { } year)
        {
            text.Append(" (").Append(year).Append(')');
        }

        return text.ToString();
    }

    private static async Task SendAsync(Settings s, string subject, IReadOnlyList<(string Label, string Value)> rows, string? link)
    {
        using var message = new MimeMessage();
        message.From.Add(MailboxAddress.Parse(s.MailFrom));
        message.To.AddRange(InternetAddressList.Parse(s.MailTo));
        message.Subject = subject;

        var plain = string.Join("\n", rows.Select(r => $"{r.Label}: {r.Value}"));
        var html = string.Concat(rows.Select(r => $"<p><b>{WebUtility.HtmlEncode(r.Label)}:</b> {WebUtility.HtmlEncode(r.Value)}</p>"));
        if (link is not null)
        {
            plain += "\n\n" + link;
            html += $"<p><a href=\"{link}\">{link}</a></p>";
        }

        message.Body = new BodyBuilder { TextBody = plain, HtmlBody = html }.ToMessageBody();

        using var cancel = new CancellationTokenSource(_timeout);
        using var client = new SmtpClient();

        // Certificates are still verified. But asking for revocation lists fails with good
        // servers when the list cannot be downloaded, and .NET does not do it by default either.
        client.CheckCertificateRevocation = false;
        try
        {
            await client.ConnectAsync(
                s.SmtpHost,
                s.SmtpPort,
                s.SmtpSecurity switch
                {
                    SmtpSecurity.Tls => SecureSocketOptions.SslOnConnect,
                    SmtpSecurity.None => SecureSocketOptions.None,
                    _ => SecureSocketOptions.StartTls
                },
                cancel.Token).ConfigureAwait(false);
            if (s.SmtpUser.Length > 0)
            {
                await client.AuthenticateAsync(s.SmtpUser, s.SmtpPassword, cancel.Token).ConfigureAwait(false);
            }

            await client.SendAsync(new SendRequest(message), cancel.Token).ConfigureAwait(false);
        }
        catch (OperationCanceledException) when (cancel.IsCancellationRequested)
        {
            throw new TimeoutException($"{s.SmtpHost}:{s.SmtpPort} did not answer in {_timeout.TotalSeconds:0} seconds.");
        }

        // The message is already accepted: a bad goodbye is not a failure.
        try
        {
            await client.DisconnectAsync(true, cancel.Token).ConfigureAwait(false);
        }
#pragma warning disable CA1031
        catch (Exception)
#pragma warning restore CA1031
        {
        }
    }
}
