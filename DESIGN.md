---
name: Verti
description: A live-wallpaper dashboard and personal agenda for a spare monitor.
colors:
  cream-bg: "#F4EFE4"
  cream-card: "#FBF8F1"
  cream-line: "#E4DCCB"
  cream-text: "#45433F"
  cream-muted: "#69665F"
  cream-accent: "#7A5E37"
  cream-on-accent: "#FFFFFF"
  cream-track: "#ECE5D6"
  cream-soft: "#EFE7D6"
  cream-clock: "#45433F"
  ember-bg: "#1C1C1C"
  ember-card: "#262626"
  ember-line: "#383838"
  ember-text: "#EDEDED"
  ember-muted: "#B5B5B5"
  ember-accent: "#FF7A1A"
  ember-on-accent: "#1C1C1C"
  ember-track: "#3A3A3A"
  ember-soft: "#33291F"
  ember-clock: "#FFFFFF"
  vice-bg: "#1B1035"
  vice-card: "#26174A"
  vice-line: "#3D2A66"
  vice-text: "#FFFFFF"
  vice-muted: "#D2C2F0"
  vice-accent: "#FF5FA8"
  vice-on-accent: "#1B1035"
  vice-track: "#382660"
  vice-soft: "#3B1E4F"
  vice-clock: "#FF5FA8"
typography:
  display:
    fontFamily: "'Space Grotesk', Inter, system-ui, sans-serif"
    fontWeight: 500
    lineHeight: 1
    letterSpacing: "-0.03em"
  headline:
    fontFamily: "'Space Grotesk', Inter, system-ui, sans-serif"
    fontSize: "32px"
    fontWeight: 600
  title:
    fontFamily: "'Space Grotesk', Inter, system-ui, sans-serif"
    fontSize: "22px"
    fontWeight: 600
  body:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Inter, system-ui, sans-serif"
    fontSize: "13px"
    fontWeight: 600
    letterSpacing: "0.6px"
  numeric:
    fontFamily: "'Space Grotesk', Inter, system-ui, sans-serif"
    fontSize: "20px"
    fontWeight: 600
rounded:
  xs: "8px"
  sm: "10px"
  md: "12px"
  lg: "14px"
  xl: "16px"
  card: "20px"
  pill: "999px"
spacing:
  xs: "6px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  gap: "20px"
  card: "24px"
  page: "44px"
components:
  card:
    backgroundColor: "{colors.cream-card}"
    textColor: "{colors.cream-text}"
    rounded: "{rounded.card}"
    padding: "24px"
  button:
    backgroundColor: "transparent"
    textColor: "{colors.cream-text}"
    rounded: "{rounded.md}"
    padding: "10px 18px"
  button-primary:
    backgroundColor: "{colors.cream-accent}"
    textColor: "{colors.cream-on-accent}"
    rounded: "{rounded.md}"
    padding: "10px 18px"
  button-small:
    rounded: "{rounded.sm}"
    padding: "6px 12px"
  pill:
    backgroundColor: "transparent"
    textColor: "{colors.cream-text}"
    rounded: "{rounded.pill}"
    padding: "10px 18px"
  pill-pressed:
    backgroundColor: "{colors.cream-accent}"
    textColor: "{colors.cream-on-accent}"
    rounded: "{rounded.pill}"
  icon-button:
    backgroundColor: "{colors.cream-card}"
    textColor: "{colors.cream-text}"
    rounded: "{rounded.lg}"
    size: "48px"
  text-input:
    backgroundColor: "{colors.cream-bg}"
    textColor: "{colors.cream-text}"
    rounded: "{rounded.md}"
    padding: "11px 14px"
  tab:
    backgroundColor: "transparent"
    textColor: "{colors.cream-muted}"
    rounded: "{rounded.xs}"
    padding: "4px 10px"
  tab-selected:
    backgroundColor: "{colors.cream-card}"
    textColor: "{colors.cream-text}"
  list-row:
    backgroundColor: "{colors.cream-soft}"
    textColor: "{colors.cream-text}"
    rounded: "{rounded.md}"
    padding: "10px 12px"
  meter-track:
    backgroundColor: "{colors.cream-track}"
    rounded: "3px"
    height: "6px"
---

# Design System: Verti

## Overview

**Creative North Star: "The Living Window"**

Verti is a window you glance through. The desktop picture, the Windows wallpaper or the user's photos show around and even through the cards, which float over them as soft, quiet panes. The interface recedes; the day's facts (the time, what's next, what's left) come forward. It is read from across the desk most of the time and touched in passing, so it stays calm, legible and unhurried all day.

Density is low. A card holds one subject, a large heading and a short list; the clock card holds little more than the time itself, as large as its card allows. Color is spent sparingly: one accent per theme, used for what is happening now (today, playing, due, the current page). Everything else is a quiet ladder of near-neutrals taken from the same hue as the background.

Every color is a theme token, and the user can make their own themes, so the system is defined by roles, not by one palette. Cream, Ember and Vice are three readings of the same roles: daylight paper, a dark room with an ember glow, and a neon night.

**Key Characteristics:**
- Soft rounded cards on one grid of blocks that fills the screen, the clock among them
- One accent per theme, reserved for "now" and the main action
- Flat: no shadows; depth comes from tonal layers and see-through cards over a picture
- Space Grotesk for numbers and headings, Inter for reading
- Slow, cheap motion (transform and opacity only), all of it switchable off

## Colors

Each theme is ten role tokens; the hex values live in the frontmatter (`cream-*`, `ember-*`, `vice-*`) and in `js/themes.js`, which sets them as CSS variables at runtime.

### Primary
- **Accent** (Cream: Walnut Brown, Ember: Ember Orange, Vice: Neon Pink): today in the calendar and the week, the Agenda's Next line (filled), the play button, the primary button, pressed pills, a due reminder, the current page dot, a meter at 90% or more and focus outlines. Meter fills and progress bars are neutral (`--meter`, the muted color). It is the only saturated color on screen.
- **On-accent**: text and icons placed on the accent.
- **Clock**: the big clock's color. It equals the text color in Cream and Ember; Vice lights it in the accent pink.

### Neutral
- **Background** (Cream: Warm Paper, Ember: Charcoal, Vice: Night Purple): the page behind everything; shows as a veil over the background picture.
- **Card**: card and drawer panes, one step off the background.
- **Line**: 1px card borders, input strokes and dividers.
- **Text**: primary text.
- **Muted**: secondary text, labels, times, inactive tabs and the date.
- **Track**: the empty part of meters, the music card's tab bar and hydration bars.
- **Soft**: tinted fills inside cards: list rows, week slots, the hovered row, the selected settings tab, art placeholders. In Ember and Vice it carries a trace of the accent hue.

### Named Rules
**The One Glow Rule.** The accent marks "now" or "the action". If two accent things compete on one card, one of them should step down to text or muted.

**The Roles Not Colors Rule.** Widgets use only the CSS variables (`--bg`, `--card`, `--line`, `--text`, `--muted`, `--accent`, `--on-accent`, `--track`, `--soft`, `--clock`). Never a hex in a widget: the user's own themes must reach every pixel.

**The 4.5 Rule.** Text and muted text keep 4.5:1 contrast against both the card and the background in every built-in theme; a new token pair must pass it too.

## Typography

**Display Font:** Space Grotesk (with Inter, system-ui)
**Body Font:** Inter (with system-ui)

**Character:** Space Grotesk's slightly mechanical figures make numbers (time, percentages, prices, ml) feel like a calm instrument; Inter carries everything that is read as sentences. Both are bundled (weights 400–600) and the user can swap the heading, body, clock and date fonts in Settings.

### Hierarchy
- **Display** (500, sized by its card in container units, line-height 1, -0.03em): the clock's time, as large as fits "21:00" (or "9:00" with a small AM / PM, 0.3em, muted) at each of its sizes. The date beside or under it is 15–17px Inter, muted; the greeting 17px, 500.
- **Headline** (600, 32px): the Settings drawer title; dialog titles at 24px.
- **Title** (600, 22px): every card heading.
- **Numeric** (600, 17–20px, Space Grotesk): figures that matter on a card: today's water, the subscriptions total, the track title (18px). Smaller figures (meter values, event times, prices) stay at body size in Space Grotesk, muted.
- **Body** (400, 15px, 1.5): list rows, to-dos, agenda items, settings rows. 13–14px for secondary lines.
- **Label** (600, 12–13px, 0.5–0.6px tracking, uppercase, muted): settings group headings and small list titles ("Top processes"). Used rarely.

### Named Rules
**The Numbers Speak Grotesk Rule.** Any figure the eye looks for (times, percents, sizes, money, counts) is set in the display font; prose never is.

## Layout

A full-height grid of cards. The page padding is 44px plus the taskbar's inset on that edge, so nothing sits under the taskbar. The grid has columns of at least 220px (4 on a portrait 1080px screen) with a 20px gap; rows are 10px units with row gaps of two units, in blocks of 6 (160px), stretched a little so the last block ends at the bottom of the screen. Cards are placed by `js/layout.js` in those units and fill their cell exactly; their content never pushes the grid. Long lists scroll inside the card while heading and inputs keep their size.

Portrait (1080 × 1920) comes first; landscape uses a wide default layout and a fixed row count per orientation. Layouts are saved per monitor and orientation, across pages. Pages turn only on the user's action: edge buttons that fade in near the pointer (36 × 72px), page dots at the bottom (8px dots in 20px targets), the wheel over empty space, or a sideways swipe.

The Settings button sits alone in the top-right corner (48px, 28px from the edges). The Settings drawer slides in from the right, up to 600px wide, with 40px padding and 28px between groups.

Spacing rhythm: 6 / 8 / 12 / 16 / 20 / 24 / 28 / 44px. Inside a card: 24px padding, 16px under the heading, 6–8px between list rows.

## Elevation & Depth

Flat. There are no drop shadows anywhere. Depth comes from three tonal layers (background → card → soft fill), a 1px line around each card, and, when a background picture is on, see-through cards: by default 15% of the picture shows through each card, and the background veil's opacity is set by the user. The only overlays are the dimmed scrim behind the Settings drawer and dialogs (warm black at 35%), and the blurred, dimmed copy of a photo behind a photo shown whole.

### Named Rules
**The Glass Not Shadow Rule.** To lift something, make it more opaque or give it a tonal step, never a shadow. The picture behind is the depth.

## Shapes

Soft, generous corners that get smaller as the element gets smaller: cards and dialogs 20px, account panel 16px, art, photos and the icon button 14px, buttons, inputs and list rows 12px, small buttons and tab bars 10px, tabs, swatches and small remove buttons 8px. Pills are fully round (999px); dots, avatars and the music controls are circles. Meter tracks are thin (4–10px) with half-height rounded ends.

Borders are always 1px in the line color. The selected calendar day uses a 2px inset accent ring instead of a border change.

## Components

### Buttons
Quiet until they matter.
- **Shape:** rounded (12px); small variant 10px with 6 × 12px padding.
- **Default:** transparent with a 1px line border, text color, 14px / 500, 10 × 18px padding.
- **Primary:** accent fill and border, on-accent text. One per dialog or form.
- **Quiet:** no border, muted text; for secondary actions like Cancel.
- **Destructive confirm:** the first click arms the button ("Delete?"), which turns accent and grows into a bigger target; the second click deletes.
- **Hover / Focus:** rows and round icon buttons take the soft fill on hover; on the wallpaper, `.hovered` stands in for `:hover`.

### Pills
- **Style:** fully round, line border, transparent; the pressed one fills with the accent and on-accent text. Used for single choices like themes, fonts and sizes.

### Icon Button
- **Style:** 48px square (32px small), 14px corners (10px small), card fill, line border, centered icon. The Settings gear is one.

### Cards / Containers
- **Corner Style:** 20px.
- **Background:** card token, see-through over a background picture.
- **Shadow Strategy:** none (see Elevation & Depth).
- **Border:** 1px line.
- **Internal Padding:** 24px; heading row with a 22px title and an optional muted aside or small controls on the right.
- **Clock card:** no heading. 1 × 1 the time alone; 2 × 1 the time, then a 1px line and the weekday (17px, 500) over the date; 2 × 2 the time and date centered, and at the foot, over a 1px line, the greeting and the Next line (a soft row in the accent, 15px Space Grotesk 600). With the Agenda card on the same page, Next shows there instead (a soft row with a 1px accent border at the top of the list), and the clock's time grows into the room.

### Inputs / Fields
- **Style:** background-token fill (one step down from the card), 1px line border, 12px corners, 11 × 14px padding. Checkboxes, ranges and radios take the accent through `accent-color`.
- **Field label:** 14px / 500 above the input, 6px gap.
- **Error:** a line of accent text under the form (14px / 500).

### Navigation
- **Settings tabs:** a wrapping row of text buttons (14px / 500, muted); the selected one gets a soft fill and text color. A 1px line underlines the row.
- **Segmented tabs (music card):** a track-colored bar with 2px padding; the selected segment becomes a card-colored chip.
- **Page dots and edge buttons:** see Layout.

### Meters
- **Track:** 6px tall, track color, rounded ends; the fill is the accent and glides by `transform` (never width) over 0.8s.
- **Row:** a 14px label on the left, a muted Space Grotesk value on the right, 5px above the bar.

### List Rows
- **Agenda and day events:** soft-filled 12px rows, 10 × 12px padding, the time first in muted Space Grotesk.
- **Plans and subscriptions:** transparent rows that take the soft fill on hover.
- **To-dos:** a checkbox, text and actions that appear on hover (remove, reminder bell). Done items go muted with a strike-through; a due reminder shows its time in the accent.

### Edit Mode (signature)
The layout hotkey lifts Verti above the windows. Cards get a 2px dashed line outline 4px out, a grip bar at the top center, a resize corner and a × to send them to the catalog. An accent banner hangs from the top edge (bottom corners 14px) with Add card and the catalog. Layout mode's tiles (one per column and block, see-through, 22px corners) fill the grid. Drop targets are dashed accent boxes on a soft fill; a spot that doesn't fit is a muted dashed box labeled why.

## Do's and Don'ts

### Do:
- **Do** take every color from the theme variables, so Cream, Ember, Vice and every user theme reach the new element.
- **Do** keep the accent for "now" and the main action: today, playing, due, the current page, the primary button.
- **Do** set figures in Space Grotesk and prose in Inter.
- **Do** keep card corners at 20px and step down to 14 / 12 / 10 / 8px for smaller elements inside.
- **Do** animate only transform and opacity (and meter fills via transform), and make sure `body.no-anim`, `body.paused` and `body.follow-rm` stop it.
- **Do** show hover actions on `.hovered` as well as `:hover`, and never rely on `mouseleave`, because on the wallpaper the host fakes hover.
- **Do** check 4.5:1 text contrast on card and background in every built-in theme.

### Don't:
- **Don't** add drop shadows; lift with opacity or a tonal step instead.
- **Don't** hard-code a hex, rgb or named color in a widget (the one exception is the scrim's fixed warm black).
- **Don't** let card content set the card's height; lists scroll inside the card.
- **Don't** turn pages, rotate content or start motion on a timer, except the slow photo crossfade and the marquee that glides an overlong title.
- **Don't** put anything next to the Settings button in the top-right corner.
