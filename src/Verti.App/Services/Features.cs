namespace Verti.Services;

/// <summary>Parts of Verti that are built but not in this release.</summary>
public static class Features
{
    /// <summary>
    /// Custom cards: the owner's own cards, command cards and the cards the assistant builds (roadmap step 10).
    /// Left out of 2.0 (owner, 2026-12-25) and kept for a later version: true brings them back as they were. While
    /// false the page shows and asks nothing of them (it gets no <c>window.vertiCustomCards</c>), the host ignores
    /// their messages, and the assistant's guide loses its parts about them. Cards already made stay in
    /// <c>verti.db</c>, keep going between devices, and keep their places in the saved layout.
    /// </summary>
    public static readonly bool CustomCards = false;

    private static readonly HashSet<string> CustomCardMessages =
    [
        "getCustomCards", "saveCustomCard", "deleteCustomCard", "logCustom", "saveCardData", "previewCard", "getCardCode",
        "allowCommand", "showCommands", "runCommand",
    ];

    /// <summary>Whether the page's message belongs to a part that is left out, and so is ignored.</summary>
    public static bool Off(string type) => !CustomCards && CustomCardMessages.Contains(type);

    private const string Open = "<!-- custom-cards -->", Close = "<!-- /custom-cards -->";

    /// <summary>The assistant's guide for this release: the parts between the custom cards marks go when those are left out; the marks always go.</summary>
    public static string Guide(string guide, bool customCards)
    {
        while (!customCards)
        {
            var from = guide.IndexOf(Open, StringComparison.Ordinal);
            var to = from < 0 ? -1 : guide.IndexOf(Close, from, StringComparison.Ordinal);
            if (to < 0) break;
            guide = guide[..from] + guide[(to + Close.Length)..].TrimStart('\r', '\n');
        }
        return guide.Replace(Open + "\r\n", "").Replace(Open + "\n", "").Replace(Close + "\r\n", "").Replace(Close + "\n", "").Replace(Open, "").Replace(Close, "");
    }
}
