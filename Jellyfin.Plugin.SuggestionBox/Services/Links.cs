using System.Text.RegularExpressions;
using Jellyfin.Plugin.SuggestionBox.Data;

namespace Jellyfin.Plugin.SuggestionBox.Services;

/// <summary>Builds links from provider ids, so nobody can slip in a different one.</summary>
public static partial class Links
{
    public static string? For(Suggestion s)
    {
        string? Id(string key, Regex format) =>
            s.ProviderIds.TryGetValue(key, out var id) && format.IsMatch(id) ? id : null;

        if (s.Kind is SuggestionKind.Movie or SuggestionKind.Series)
        {
            var movie = s.Kind == SuggestionKind.Movie;
            if (Id("Tmdb", Number()) is { } tmdb)
            {
                return $"https://www.themoviedb.org/{(movie ? "movie" : "tv")}/{tmdb}";
            }

            if (Id("Imdb", Imdb()) is { } imdb)
            {
                return $"https://www.imdb.com/title/{imdb}/";
            }

            return !movie && Id("Tvdb", Number()) is { } tvdb
                ? $"https://www.thetvdb.com/dereferrer/series/{tvdb}"
                : null;
        }

        if (s.Kind == SuggestionKind.Artist)
        {
            return Id("MusicBrainzArtist", Mbid()) is { } artist ? $"https://musicbrainz.org/artist/{artist}" : null;
        }

        if (Id("MusicBrainzReleaseGroup", Mbid()) is { } group)
        {
            return $"https://musicbrainz.org/release-group/{group}";
        }

        return Id("MusicBrainzAlbum", Mbid()) is { } release ? $"https://musicbrainz.org/release/{release}" : null;
    }

    [GeneratedRegex(@"\A[0-9]{1,12}\z")]
    private static partial Regex Number();

    [GeneratedRegex(@"\Att[0-9]{1,12}\z")]
    private static partial Regex Imdb();

    [GeneratedRegex(@"\A[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}\z")]
    private static partial Regex Mbid();
}
