using System.Text.Json;
using MediaBrowser.Common.Configuration;
using Microsoft.Extensions.Logging;

namespace Jellyfin.Plugin.SuggestionBox.Data;

/// <summary>
/// A JSON file in Jellyfin's data folder, outside the plugin folder so it survives updates.
/// Only the account that runs Jellyfin can read it. Callers do the locking.
/// </summary>
internal sealed class JsonFile<T>(IApplicationPaths paths, string name, ILogger logger)
    where T : class, new()
{
    private static readonly JsonSerializerOptions _options = new() { WriteIndented = true };
    private readonly string _path = Path.Combine(paths.DataPath, "suggestion-box", name);

    public T Load()
    {
        if (!File.Exists(_path))
        {
            return new T();
        }

        try
        {
            return JsonSerializer.Deserialize<T>(File.ReadAllBytes(_path), _options) ?? new T();
        }
        catch (JsonException ex)
        {
            // Never overwrite data we could not read: set it aside.
            var aside = _path + ".corrupt-" + DateTime.UtcNow.ToString("yyyyMMddHHmmss", System.Globalization.CultureInfo.InvariantCulture);
            File.Move(_path, aside);
            logger.LogError(ex, "Could not read {Path}. It was kept as {Aside}", _path, aside);
            return new T();
        }
    }

    public void Save(T value)
    {
        Directory.CreateDirectory(Path.GetDirectoryName(_path)!);
        var temp = _path + ".tmp";
        File.Delete(temp);
        var options = new FileStreamOptions { Mode = FileMode.CreateNew, Access = FileAccess.Write };
        if (!OperatingSystem.IsWindows())
        {
            options.UnixCreateMode = UnixFileMode.UserRead | UnixFileMode.UserWrite;
        }

        using (var stream = new FileStream(temp, options))
        {
            JsonSerializer.Serialize(stream, value, _options);
            stream.Flush(true);
        }

        File.Move(temp, _path, true);
    }
}
