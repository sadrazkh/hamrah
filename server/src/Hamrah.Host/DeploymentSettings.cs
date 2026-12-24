using System.Globalization;
using System.Net;
using System.Net.Sockets;

namespace Hamrah.Host;

// Settings that leave the process alive but unusable when they are wrong. Readiness stays closed
// and one startup error names the setting, never its value.
public sealed class DeploymentSettings
{
    private readonly List<string> problems = [];

    public DeploymentSettings(IConfiguration config, IHostEnvironment environment)
    {
        var required = !environment.IsDevelopment() && !environment.IsEnvironment("Testing");
        if (config["KeyRingPath"] is { Length: > 0 } path)
        {
            if (!Writable(path)) problems.Add("KeyRingPath is not a directory this process can write to. " +
                "Give the service user ownership of the mounted volume.");
        }
        else if (required) problems.Add("KeyRingPath is missing, so every redeployment would break CSRF tokens " +
            "and sync cursors. Set it to a persistent, private directory.");

        if (config["TrustedProxy"] is { Length: > 0 } proxies)
        {
            TrustedProxies = Parse(proxies);
            if (TrustedProxies.Length == 0) problems.Add("TrustedProxy is unusable, so every /v1 request is refused " +
                "with 403. List exact IP addresses or CIDR networks separated by commas.");
        }
        else if (required) problems.Add("TrustedProxy is missing, so every /v1 request is refused with 403. " +
            "Set it to the address of the reverse proxy that terminates HTTPS, as seen by this process.");

        FeatureProblems = [.. SpeechSettings.Read(config).Problems, .. TelegramVoiceSettings.Read(config).Problems];
    }

    public IReadOnlyList<string> Problems => problems;
    public bool Ready => problems.Count == 0;
    // Optional features that were switched on but cannot work. They stay off and the host stays in rotation.
    public IReadOnlyList<string> FeatureProblems { get; }
    internal IPNetwork[] TrustedProxies { get; } = [];

    // All or nothing. A partly understood list must not quietly trust fewer or different peers.
    private static IPNetwork[] Parse(string value)
    {
        var networks = new List<IPNetwork>();
        foreach (var item in value.Split(',', StringSplitOptions.TrimEntries))
        {
            var parts = item.Split('/');
            if (parts.Length > 2 || !IPAddress.TryParse(parts[0], out var address) || parts[0].Contains('%') ||
                address.IsIPv4MappedToIPv6 || address.Equals(IPAddress.Any) || address.Equals(IPAddress.IPv6Any) ||
                // Reject shorthand such as 127.1 or octal-looking forms.
                address.AddressFamily == AddressFamily.InterNetwork && address.ToString() != parts[0]) return [];
            var bits = address.GetAddressBytes().Length * 8;
            // A network must be written without host bits and cannot cover most of the address space.
            if (parts.Length == 2 && (!int.TryParse(parts[1], NumberStyles.None, CultureInfo.InvariantCulture, out bits) ||
                bits < 8)) return [];
            if (!IPNetwork.TryParse($"{address}/{bits}", out var network) || !network.BaseAddress.Equals(address)) return [];
            networks.Add(network);
        }
        return [.. networks];
    }

    private static bool Writable(string path)
    {
        try
        {
            Directory.CreateDirectory(path);
            using var probe = File.Create(Path.Combine(path, $".probe-{Guid.NewGuid():N}"), 1, FileOptions.DeleteOnClose);
            return true;
        }
        catch (Exception e) when (e is IOException or UnauthorizedAccessException or ArgumentException or NotSupportedException)
        {
            return false;
        }
    }
}
