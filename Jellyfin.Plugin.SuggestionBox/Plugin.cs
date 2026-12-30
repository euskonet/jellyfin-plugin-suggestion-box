using MediaBrowser.Common.Configuration;
using MediaBrowser.Common.Plugins;
using MediaBrowser.Model.Plugins;
using MediaBrowser.Model.Serialization;

namespace Jellyfin.Plugin.SuggestionBox;

/// <summary>
/// The regular plugin configuration is empty on purpose: Jellyfin would send it, SMTP password
/// included, to the browser. The settings are in <see cref="Data.SettingsStore"/>.
/// </summary>
public class Plugin(IApplicationPaths applicationPaths, IXmlSerializer xmlSerializer)
    : BasePlugin<BasePluginConfiguration>(applicationPaths, xmlSerializer), IHasWebPages
{
    public override string Name => "Suggestion Box";

    public override Guid Id => Guid.Parse("c4a7d0c3-3f0e-4f5b-9a57-6b1d2e8f9034");

    public override string Description => "Lets your users suggest movies, series, artists and music from the search page.";

    public IEnumerable<PluginPageInfo> GetPages() =>
    [
        new PluginPageInfo
        {
            Name = "SuggestionBox",
            DisplayName = Name,
            EmbeddedResourcePath = "Web/admin.html",
            EnableInMainMenu = true,
            MenuIcon = "inbox"
        }
    ];
}
