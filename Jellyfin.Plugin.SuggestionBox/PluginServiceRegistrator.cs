using Jellyfin.Plugin.SuggestionBox.Data;
using Jellyfin.Plugin.SuggestionBox.Services;
using MediaBrowser.Controller;
using MediaBrowser.Controller.Plugins;
using Microsoft.AspNetCore.Hosting;
using Microsoft.Extensions.DependencyInjection;

namespace Jellyfin.Plugin.SuggestionBox;

public class PluginServiceRegistrator : IPluginServiceRegistrator
{
    public void RegisterServices(IServiceCollection serviceCollection, IServerApplicationHost applicationHost)
    {
        serviceCollection.AddSingleton<SettingsStore>();
        serviceCollection.AddSingleton<SuggestionStore>();
        serviceCollection.AddSingleton<SearchService>();
        serviceCollection.AddSingleton<Mailer>();
        serviceCollection.AddTransient<IStartupFilter, ScriptInjectionFilter>();
    }
}
