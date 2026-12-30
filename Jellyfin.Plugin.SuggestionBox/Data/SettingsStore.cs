using MediaBrowser.Common.Configuration;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.SuggestionBox.Data;

public sealed class SettingsStore
{
    private readonly Lock _lock = new();
    private readonly JsonFile<Settings> _file;
    private Settings _current;

    public SettingsStore(IApplicationPaths paths, ILogger<SettingsStore> logger)
    {
        _file = new JsonFile<Settings>(paths, "settings.json", logger);
        _current = _file.Load();
    }

    public Settings Current
    {
        get
        {
            lock (_lock)
            {
                return _current;
            }
        }
    }

    public void Update(Func<Settings, Settings> change)
    {
        lock (_lock)
        {
            var next = change(_current);
            _file.Save(next);
            _current = next;
        }
    }
}
