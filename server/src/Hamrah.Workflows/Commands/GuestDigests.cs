using System.Globalization;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using Hamrah.Contracts;

namespace Hamrah.Workflows;

public static class GuestDigests
{
    public static string Item(Command command) => Hash(new { command.Type, command.BaseVersion, command.Payload });
    public static string Source(Guid sourceSpaceId, GuestItem[] items, bool includePrivate) =>
        Hash(new { sourceSpaceId, items, includePrivate });

    internal static string Hash(object value)
    {
        var output = new StringBuilder();
        Write(JsonSerializer.SerializeToElement(value, JsonSerializerOptions.Web), output);
        return Convert.ToHexStringLower(SHA256.HashData(Encoding.UTF8.GetBytes(output.ToString())));
    }

    // RFC 8785 subset for guest DTOs. Money and counters are strings. Only small integer settings are numeric.
    private static void Write(JsonElement node, StringBuilder output)
    {
        switch (node.ValueKind)
        {
            case JsonValueKind.Object:
                output.Append('{');
                string? previous = null;
                foreach (var p in node.EnumerateObject().OrderBy(p => p.Name, StringComparer.Ordinal))
                {
                    if (p.Name == previous) throw ApiFault.Invalid;
                    if (previous != null) output.Append(',');
                    Quote(p.Name, output);
                    output.Append(':');
                    Write(p.Value, output);
                    previous = p.Name;
                }
                output.Append('}');
                break;
            case JsonValueKind.Array:
                output.Append('[');
                var first = true;
                foreach (var element in node.EnumerateArray())
                {
                    if (!first) output.Append(',');
                    Write(element, output);
                    first = false;
                }
                output.Append(']');
                break;
            case JsonValueKind.String:
                Quote(node.GetString()!, output);
                break;
            case JsonValueKind.Number:
                if (!node.TryGetInt32(out var n)) throw ApiFault.Invalid;
                output.Append(n.ToString(CultureInfo.InvariantCulture));
                break;
            default:
                output.Append(node.GetRawText());
                break;
        }
    }

    private static void Quote(string value, StringBuilder output)
    {
        output.Append('"');
        foreach (var c in value)
        {
            switch (c)
            {
                case '"': case '\\': output.Append('\\').Append(c); break;
                case '\b': output.Append("\\b"); break;
                case '\f': output.Append("\\f"); break;
                case '\n': output.Append("\\n"); break;
                case '\r': output.Append("\\r"); break;
                case '\t': output.Append("\\t"); break;
                default:
                    if (c < 32) output.Append("\\u").Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                    else output.Append(c);
                    break;
            }
        }
        output.Append('"');
    }
}
