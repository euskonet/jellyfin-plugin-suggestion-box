using System.Reflection;
using System.Text.Json;

namespace Jellyfin.Plugin.SuggestionBox.Services;

/// <summary>Embedded web files and texts. A new Web/i18n/xx.json is picked up on its own.</summary>
public static class Resources
{
    private const string Fallback = "en";
    private static readonly Assembly _assembly = typeof(Resources).Assembly;
    private static readonly Dictionary<string, Dictionary<string, string>> _languages = LoadLanguages();

    public static string Version { get; } = _assembly.GetName().Version!.ToString();

    public static IEnumerable<KeyValuePair<string, string>> Languages =>
        _languages.OrderBy(l => l.Key, StringComparer.Ordinal).Select(l => KeyValuePair.Create(l.Key, l.Value["language"]));

    public static Stream Open(string name) => _assembly.GetManifestResourceStream("Web/" + name)
        ?? throw new FileNotFoundException(name);

    /// <summary>Gets the texts for a culture such as "es-419"; English when there are none.</summary>
    public static IReadOnlyDictionary<string, string> Texts(string? culture)
    {
        var language = (culture ?? Fallback).Split('-', '_')[0].ToLowerInvariant();
        return _languages.TryGetValue(language, out var texts) ? texts : _languages[Fallback];
    }

    public static bool HasLanguage(string language) => _languages.ContainsKey(language);

    private static Dictionary<string, Dictionary<string, string>> LoadLanguages()
    {
        const string Folder = "Web/i18n/";
        var all = _assembly.GetManifestResourceNames()
            .Where(n => n.StartsWith(Folder, StringComparison.Ordinal))
            .ToDictionary(
                n => Path.GetFileNameWithoutExtension(n[Folder.Length..]),
                n => JsonSerializer.Deserialize<Dictionary<string, string>>(_assembly.GetManifestResourceStream(n)!)!);

        // Texts missing from a translation are shown in English.
        foreach (var texts in all.Values)
        {
            foreach (var (key, value) in all[Fallback])
            {
                texts.TryAdd(key, value);
            }
        }

        return all;
    }
}
