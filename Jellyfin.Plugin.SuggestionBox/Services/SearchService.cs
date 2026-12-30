using Jellyfin.Plugin.SuggestionBox.Data;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Audio;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Providers;
using MediaBrowser.Model.Providers;
using Microsoft.Extensions.Caching.Memory;

namespace Jellyfin.Plugin.SuggestionBox.Services;

public sealed record SearchHit(
    string Key,
    SuggestionKind Kind,
    string Title,
    string? Artist,
    int? Year,
    string? Overview,
    string? ImageUrl,
    string? Source,
    Dictionary<string, string> ProviderIds);

/// <summary>
/// Searches with the server's own metadata providers and remembers what each user was shown.
/// Users send back only the key of a result, so titles, ids and images cannot be made up.
/// </summary>
public sealed class SearchService(IProviderManager providers) : IDisposable
{
    private const int MaxResults = 20;
    private readonly MemoryCache _shown = new(new MemoryCacheOptions { SizeLimit = 10_000 });

    public async Task<IReadOnlyList<SearchHit>> SearchAsync(Guid userId, SuggestionKind kind, string query, string? artist, string? language, CancellationToken cancellationToken)
    {
        var results = kind switch
        {
            SuggestionKind.Movie => await Find<Movie, MovieInfo>(new MovieInfo { Name = query }).ConfigureAwait(false),
            SuggestionKind.Series => await Find<Series, SeriesInfo>(new SeriesInfo { Name = query }).ConfigureAwait(false),
            SuggestionKind.Artist => await Find<MusicArtist, ArtistInfo>(new ArtistInfo { Name = query }).ConfigureAwait(false),
            _ => await Find<MusicAlbum, AlbumInfo>(new AlbumInfo
            {
                Name = query,
                AlbumArtists = string.IsNullOrEmpty(artist) ? [] : [artist]
            }).ConfigureAwait(false)
        };

        var hits = results
            .Where(r => !string.IsNullOrWhiteSpace(r.Name))
            .Select(r => new SearchHit(
                Guid.NewGuid().ToString("N"),
                kind,
                r.Name!,
                r.AlbumArtist?.Name ?? r.Artists?.FirstOrDefault()?.Name,
                r.ProductionYear ?? r.PremiereDate?.Year,
                r.Overview,
                r.ImageUrl?.StartsWith("https://", StringComparison.Ordinal) == true ? r.ImageUrl : null,
                r.SearchProviderName,
                r.ProviderIds.Where(p => !string.IsNullOrEmpty(p.Value)).ToDictionary(p => p.Key, p => p.Value)))
            .Take(MaxResults)
            .ToList();

        foreach (var hit in hits)
        {
            _shown.Set((userId, hit.Key), hit, new MemoryCacheEntryOptions { Size = 1, AbsoluteExpirationRelativeToNow = TimeSpan.FromHours(2) });
        }

        return hits;

        Task<IEnumerable<RemoteSearchResult>> Find<TItem, TInfo>(TInfo info)
            where TItem : BaseItem, new()
            where TInfo : ItemLookupInfo
        {
            info.MetadataLanguage = language;
            return providers.GetRemoteSearchResults<TItem, TInfo>(new RemoteSearchQuery<TInfo> { SearchInfo = info }, cancellationToken);
        }
    }

    public SearchHit? GetShown(Guid userId, string key) => _shown.Get<SearchHit>((userId, key));

    public void Dispose() => _shown.Dispose();
}
