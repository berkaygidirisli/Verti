// Parts of Verti that are built but not in this release. The host decides (Services/Features.cs) and tells the page
// before it loads; in a plain browser they are off too.

/** Custom cards (the owner's own, command cards, cards the assistant builds): left out of 2.0, kept for later. */
export const customCards = window.vertiCustomCards === true;
