using System.Globalization;
using System.Text;
using MediaBrowser.Common.Configuration;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.SuggestionBox.Data;

public enum AddResult
{
    Added,
    Duplicate,
    LimitReached
}

public sealed class SuggestionStore
{
    private readonly Lock _lock = new();
    private readonly JsonFile<List<Suggestion>> _file;
    private List<Suggestion> _items;

    public SuggestionStore(IApplicationPaths paths, ILogger<SuggestionStore> logger)
    {
        _file = new JsonFile<List<Suggestion>>(paths, "suggestions.json", logger);
        _items = _file.Load();

        // A restart interrupted these notices.
        if (_items.Exists(i => i.Notice == NoticeState.Sending))
        {
            Commit(_items.ConvertAll(i => i.Notice == NoticeState.Sending
                ? i with { Notice = NoticeState.Failed, NoticeError = "Jellyfin restarted before the e-mail was sent." }
                : i));
        }
    }

    public IReadOnlyList<Suggestion> GetAll()
    {
        lock (_lock)
        {
            return [.. _items.OrderByDescending(i => i.CreatedAt)];
        }
    }

    public Suggestion? Get(Guid id)
    {
        lock (_lock)
        {
            return _items.Find(i => i.Id == id);
        }
    }

    /// <summary>Checks and saves in one step, so that parallel requests cannot skip the rules.</summary>
    public AddResult Add(Suggestion suggestion, int dailyLimit)
    {
        lock (_lock)
        {
            if (_items.Exists(i => IsSame(i, suggestion)))
            {
                return AddResult.Duplicate;
            }

            var since = DateTime.UtcNow.AddDays(-1);
            if (dailyLimit > 0 && _items.Count(i => i.UserId == suggestion.UserId && i.CreatedAt > since) >= dailyLimit)
            {
                return AddResult.LimitReached;
            }

            Commit([.. _items, suggestion]);
            return AddResult.Added;
        }
    }

    public Suggestion? Update(Guid id, Func<Suggestion, Suggestion> change)
    {
        lock (_lock)
        {
            var index = _items.FindIndex(i => i.Id == id);
            if (index < 0)
            {
                return null;
            }

            var next = new List<Suggestion>(_items);
            next[index] = change(next[index]);
            Commit(next);
            return next[index];
        }
    }

    public bool Remove(Guid id)
    {
        lock (_lock)
        {
            var next = _items.FindAll(i => i.Id != id);
            if (next.Count == _items.Count)
            {
                return false;
            }

            Commit(next);
            return true;
        }
    }

    private void Commit(List<Suggestion> next)
    {
        _file.Save(next);
        _items = next;
    }

    private static bool IsSame(Suggestion a, Suggestion b)
    {
        if (a.Kind != b.Kind)
        {
            return false;
        }

        if (a.ProviderIds.Count > 0 && b.ProviderIds.Count > 0)
        {
            return a.ProviderIds.Any(p => b.ProviderIds.TryGetValue(p.Key, out var other)
                && string.Equals(p.Value, other, StringComparison.OrdinalIgnoreCase));
        }

        return a.ProviderIds.Count == b.ProviderIds.Count
            && Normalize(a.Title) == Normalize(b.Title)
            && Normalize(a.Artist) == Normalize(b.Artist);
    }

    /// <summary>Ignores case, accents and repeated spaces.</summary>
    private static string Normalize(string? text)
    {
        var result = new StringBuilder();
        foreach (var c in (text ?? string.Empty).Normalize(NormalizationForm.FormD))
        {
            if (char.IsWhiteSpace(c))
            {
                if (result.Length > 0 && result[^1] != ' ')
                {
                    result.Append(' ');
                }
            }
            else if (CharUnicodeInfo.GetUnicodeCategory(c) != UnicodeCategory.NonSpacingMark)
            {
                result.Append(char.ToLowerInvariant(c));
            }
        }

        return result.ToString().TrimEnd();
    }
}
