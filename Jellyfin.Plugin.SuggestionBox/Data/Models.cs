using System.Text.Json.Serialization;

namespace Jellyfin.Plugin.SuggestionBox.Data;

[JsonConverter(typeof(JsonStringEnumConverter<SuggestionKind>))]
public enum SuggestionKind
{
    Movie,
    Series,
    Artist,
    Music
}

[JsonConverter(typeof(JsonStringEnumConverter<SuggestionStatus>))]
public enum SuggestionStatus
{
    Pending,
    Done,
    Rejected
}

[JsonConverter(typeof(JsonStringEnumConverter<NoticeState>))]
public enum NoticeState
{
    /// <summary>E-mail notices were turned off.</summary>
    Off,
    Sending,
    Sent,
    Failed
}

[JsonConverter(typeof(JsonStringEnumConverter<SmtpSecurity>))]
public enum SmtpSecurity
{
    StartTls,
    Tls,
    None
}

public sealed record Suggestion
{
    public Guid Id { get; init; }

    public DateTime CreatedAt { get; init; }

    public Guid UserId { get; init; }

    public string UserName { get; init; } = string.Empty;

    public SuggestionKind Kind { get; init; }

    public string Title { get; init; } = string.Empty;

    public string? Artist { get; init; }

    public int? Year { get; init; }

    public string? ImageUrl { get; init; }

    /// <summary>Gets the provider ids; empty when the user sent plain text.</summary>
    public Dictionary<string, string> ProviderIds { get; init; } = [];

    public SuggestionStatus Status { get; init; }

    public NoticeState Notice { get; init; }

    public string? NoticeError { get; init; }
}

public sealed record Settings
{
    public bool EmailEnabled { get; init; }

    public string SmtpHost { get; init; } = string.Empty;

    public int SmtpPort { get; init; } = 587;

    public SmtpSecurity SmtpSecurity { get; init; } = SmtpSecurity.StartTls;

    public string SmtpUser { get; init; } = string.Empty;

    public string SmtpPassword { get; init; } = string.Empty;

    public string MailFrom { get; init; } = string.Empty;

    public string MailTo { get; init; } = string.Empty;

    public string MailLanguage { get; init; } = "en";

    /// <summary>Gets the suggestions each user may send in 24 hours; 0 means no limit.</summary>
    public int DailyLimit { get; init; } = 10;
}
