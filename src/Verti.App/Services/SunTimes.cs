using Windows.Devices.Geolocation;

namespace Verti.Services;

/// <summary>Sunrise and sunset for "Ember after sunset": from Windows location if allowed, else 07:00 / 19:00.</summary>
public static class SunTimes
{
    private static readonly TimeSpan FixedRise = TimeSpan.FromHours(7), FixedSet = TimeSpan.FromHours(19);

    /// <summary>The PC's rough position, or null if Windows location is off for desktop apps or doesn't answer.</summary>
    public static async Task<(double Lat, double Lon)?> LocateAsync()
    {
        try
        {
            if (await Geolocator.RequestAccessAsync() != GeolocationAccessStatus.Allowed) return null;
            var locator = new Geolocator { DesiredAccuracy = PositionAccuracy.Default };
            var pos = await locator.GetGeopositionAsync(TimeSpan.FromDays(1), TimeSpan.FromSeconds(15));
            return (pos.Coordinate.Point.Position.Latitude, pos.Coordinate.Point.Position.Longitude);
        }
        catch (Exception ex)
        {
            DebugLog.Write($"location unavailable: {ex.Message}");
            return null;
        }
    }

    /// <summary>Local sunrise and sunset on that day; the fixed hours without a position.</summary>
    public static (DateTime Rise, DateTime Set) For(DateTime day, (double Lat, double Lon)? where)
    {
        day = day.Date;
        if (where is not { } p) return (day + FixedRise, day + FixedSet);

        // The sunrise equation (en.wikipedia.org/wiki/Sunrise_equation); minutes off at worst, fine for a theme.
        const double rad = Math.PI / 180;
        var j = (day - new DateTime(2000, 1, 1)).Days + 0.0008 - p.Lon / 360; // mean solar day
        var m = (357.5291 + 0.98560028 * j) % 360;
        var c = 1.9148 * Math.Sin(m * rad) + 0.02 * Math.Sin(2 * m * rad) + 0.0003 * Math.Sin(3 * m * rad);
        var lambda = (m + c + 282.9372) % 360;
        var transit = j + 0.0053 * Math.Sin(m * rad) - 0.0069 * Math.Sin(2 * lambda * rad);
        var decl = Math.Asin(Math.Sin(lambda * rad) * Math.Sin(23.4397 * rad));
        var cosW = (Math.Sin(-0.833 * rad) - Math.Sin(p.Lat * rad) * Math.Sin(decl)) / (Math.Cos(p.Lat * rad) * Math.Cos(decl));
        if (cosW >= 1) return (day.AddDays(1), day.AddDays(1)); // polar night: dark all day
        if (cosW <= -1) return (day, day.AddDays(1));          // midnight sun: light all day
        var w = Math.Acos(cosW) / rad / 360;
        var noon = new DateTime(2000, 1, 1, 12, 0, 0, DateTimeKind.Utc);
        return (noon.AddDays(transit - w).ToLocalTime(), noon.AddDays(transit + w).ToLocalTime());
    }
}
