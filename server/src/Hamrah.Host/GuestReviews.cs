using System.Security.Cryptography;
using System.Text.Json;
using Hamrah.Contracts;
using Microsoft.AspNetCore.DataProtection;

namespace Hamrah.Host;

internal sealed class GuestReviews(IDataProtectionProvider provider) : IGuestReviews
{
    private readonly IDataProtector protector = provider.CreateProtector("Hamrah.Guest.Balance.v1");

    public string Seal(GuestConsent proof) => protector.Protect(JsonSerializer.Serialize(proof));

    public GuestConsent Read(string token)
    {
        try
        {
            if (token.Length is > 4096 or 0) throw ApiFault.Invalid;
            return JsonSerializer.Deserialize<GuestConsent>(protector.Unprotect(token)) ?? throw ApiFault.Invalid;
        }
        catch (Exception ex) when (ex is CryptographicException or JsonException or FormatException)
        {
            throw new ApiFault(409, "guest.review_required");
        }
    }
}
