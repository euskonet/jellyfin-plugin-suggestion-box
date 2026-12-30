using MediaBrowser.Common.Configuration;
using MediaBrowser.Common.Plugins;
using MediaBrowser.Controller.Entities;
using MediaBrowser.Controller.Entities.Audio;
using MediaBrowser.Controller.Entities.Movies;
using MediaBrowser.Controller.Entities.TV;
using MediaBrowser.Controller.Providers;
using MediaBrowser.Model.Plugins;
using MediaBrowser.Model.Providers;
using MediaBrowser.Model.Serialization;

namespace FakeProvider;

public class Plugin(IApplicationPaths paths, IXmlSerializer serializer) : BasePlugin<BasePluginConfiguration>(paths, serializer)
{
    public override string Name => "Fake Provider";

    public override Guid Id => Guid.Parse("0f0e0d0c-0b0a-4908-8706-050403020100");
}

/// <summary>Every query gives the same results, except "nothing", which gives none.</summary>
public abstract class Fake<TItem, TInfo> : IRemoteMetadataProvider<TItem, TInfo>
    where TItem : BaseItem, IHasLookupInfo<TInfo>
    where TInfo : ItemLookupInfo, new()
{
    public string Name => "Fake";

    protected abstract IEnumerable<RemoteSearchResult> Results(TInfo info);

    public Task<IEnumerable<RemoteSearchResult>> GetSearchResults(TInfo searchInfo, CancellationToken cancellationToken) =>
        Task.FromResult(searchInfo.Name == "nothing" ? [] : Results(searchInfo));

    public Task<MetadataResult<TItem>> GetMetadata(TInfo info, CancellationToken cancellationToken) =>
        Task.FromResult(new MetadataResult<TItem>());

    public Task<HttpResponseMessage> GetImageResponse(string url, CancellationToken cancellationToken) =>
        throw new NotSupportedException();

    protected static RemoteSearchResult Result(string name, int? year, string? overview, params (string Key, string Value)[] ids) => new()
    {
        Name = name,
        ProductionYear = year,
        Overview = overview,
        ProviderIds = ids.ToDictionary(i => i.Key, i => i.Value)
    };
}

public class FakeMovies : Fake<Movie, MovieInfo>
{
    protected override IEnumerable<RemoteSearchResult> Results(MovieInfo info)
    {
        yield return Result("Dune", 2021, "Paul Atreides, a brilliant and gifted young man born into a great destiny beyond his understanding, must travel to the most dangerous planet in the universe to ensure the future of his family and his people.", ("Tmdb", "438631"));
        yield return Result("<img src=x onerror=window.hacked=1>", 1984, "<b>HTML</b>", ("Tmdb", "841"));
        yield return Result("Bad id", 2000, null, ("Tmdb", "1/../../evil"));
        for (var i = 1; i <= 30; i++)
        {
            yield return Result($"Dune, part {i}", 1990 + i, "Another one.", ("Tmdb", $"{1000 + i}"));
        }
    }
}

public class FakeSeries : Fake<Series, SeriesInfo>
{
    protected override IEnumerable<RemoteSearchResult> Results(SeriesInfo info) =>
        [Result("Dune: Prophecy", 2024, "Language: " + info.MetadataLanguage, ("Tmdb", "90228"))];
}

public class FakeArtists : Fake<MusicArtist, ArtistInfo>
{
    protected override IEnumerable<RemoteSearchResult> Results(ArtistInfo info) =>
        [Result("Daft Punk", null, null, ("MusicBrainzArtist", "056e4f3e-d505-4dad-8ec1-d04f521cbb56"))];
}

public class FakeAlbums : Fake<MusicAlbum, AlbumInfo>
{
    protected override IEnumerable<RemoteSearchResult> Results(AlbumInfo info)
    {
        // Two editions of the same album: Jellyfin joins them.
        foreach (var (id, year) in new[] { ("11111111-1111-1111-1111-111111111111", 2023), ("22222222-2222-2222-2222-222222222222", 2013) })
        {
            var result = Result("Random Access Memories", year, null, ("MusicBrainzAlbum", id), ("MusicBrainzReleaseGroup", "aa997ea0-2936-40bd-884d-3af8a0e064dc"));
            result.AlbumArtist = new RemoteSearchResult { Name = info.AlbumArtists.FirstOrDefault() ?? "Daft Punk" };
            yield return result;
        }
    }
}
