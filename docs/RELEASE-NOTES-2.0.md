# Verti 2.0

Draft, 2026-12-21. Everything since 1.0.1. Not released yet: the tag and the release are the owner's to make.

## New cards

- **Hydration**: today against a daily goal, the week as bars, two quick buttons and Undo, an optional reminder.
- **Subscriptions**: weekly, monthly or yearly, each in its own currency; the monthly total and what renews next, with a notification the day before.
- **Finance**: currencies, Turkish gold, crypto and funds in TRY, a graph per item, and what you own with its gain.
- **Diet**: calories, protein, carbs and fat by meal against a goal; your own foods and Open Food Facts products.
- **Astrology**: the Moon, the Sun and the planets worked out on this PC, a moon calendar and a short daily reading.
- **My music**: a third tab on the music card plays your own music folders, by artist, album, genre or folder.
- **Reminders** on to-dos (once, daily, weekly, monthly, with Snooze) and on calendar events.

## Pages and the catalog

- Cards live on **pages**; turn them with the edge buttons, the wheel over empty space, a sideways swipe or the dots.
- Layout mode's **Add card** opens a catalog grouped by subject. A card with no room opens a new page.
- A new install opens on a calm first page (clock, Agenda, week, to-do, calendar, music, photos). Goals, trackers and
  the machines are on page 2.

## A grid that fits every screen

- The grid takes the columns and blocks whose tiles are closest to the size the cards are drawn for, and the tiles
  use the whole screen less a 28 px edge. Card contents scale with the tile (88% to 125%), so a card looks the same
  at any Windows scaling and Size.
- Each card has fixed sizes, each drawn to be filled.
- Verti's own scrollbars: wide enough to press and drag on the wallpaper.
- Text and buttons no longer leave their cards in Turkish or English at any size.

## Voice assistant

- Speak or type, in English or Turkish: add, change or remove to-dos, reminders, events, plans, water, diet entries,
  subscriptions and holdings; control music; turn pages. Win + Shift + A, the mic button, or a wake word.
- Speech is understood on this PC. The AI model is one you connect in Settings → Assistant: Claude, OpenAI, Google
  Gemini, OpenRouter, Ollama or LM Studio, or any other server or agent that speaks the OpenAI API. Verti runs no AI
  model itself.
- Model downloads are pinned to exact files and checked (size and SHA-256) before use.

## Everywhere else

- **Sync between devices** through Google Drive's hidden app folder: settings and the data inside cards; layouts stay
  with each screen.
- **First-run setup**: language, name, theme, interests and cards, then only the questions those cards need.
- **Your own themes**, any number; fonts for the page, the clock and the date; the Windows wallpaper as background.
- English or Türkçe.
- A calmer look: bars are neutral, and the accent color means now (today, the Next line, what plays, a due reminder)
  or a warning (a nearly full drive, a renewal within 3 days).

## Fixes and safety

- Google sync and device sync no longer lose or damage data in the cases the December audit found.
- The page runs under a content security policy; only Verti's own page can give the host orders.
- The now-playing service reads Windows' media sessions once per burst of events and lets go of them on closing.
- `MainWindow` is split into parts by job; both test suites run on GitHub for every push and pull request.

## Known limits

- The "Hey Verti" wake word model was trained on synthetic speech only; how well it hears a real voice is unproven.
- CPU, motherboard and drive temperatures need admin rights, which Verti doesn't ask for.
- Funds have no price source: prices are typed.
- A rare crash inside Windows' media library on closing a media session (seen twice) has no proven cause yet.
