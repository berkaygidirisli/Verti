# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

(A Windows desktop app: a C# / .NET WPF shell hosting WebView2. The whole UI is HTML/CSS/JS in `src/Verti.App/wwwroot`, so its design language is web, not native Windows.)

## Users

Anyone with a Windows PC and a monitor that sits mostly unused, the creator (Berkay) first among them. Verti is meant as a public product, not only a personal tool. Users do two things with it during the day:

- **Glance from a distance:** it sits beside the main screen, and they read the time, today's events, reminders and PC stats from their desk without touching it.
- **Click it often:** they tick off to-dos, log water, snooze reminders and control music right on the wallpaper.

## Product Purpose

Verti turns a spare monitor, portrait or landscape, into a live-wallpaper dashboard and personal agenda: an extra assistant on the computer that helps people run their day. Success means the monitor earns its place: people check it and act on it all day, without it getting in the way of their normal windows.

## Positioning

- **Usable on the wallpaper itself:** it sits behind the desktop icons, yet people click, type and scroll on it directly, with no separate window and no hotkey. Wallpaper engines only decorate; Verti works.
- **A personal agenda, not only stats:** calendar, to-dos with reminders, plans, water, subscriptions, music and device status in one place, with two-way Google Calendar and Tasks sync.
- **Made for portrait first:** built for a vertical monitor, and it adapts to landscape.
- **Easy, no skins:** themes, fonts and layout are set from Settings and a layout mode. No config files and no skin coding, unlike Rainmeter.

## Operating Context

- It runs all day behind the desktop icons on the chosen monitor and starts with Windows.
- A hotkey (Win + Shift + D by default) switches to layout mode, a topmost window for moving, resizing, adding and removing cards across pages. Using cards and arranging them are kept apart on purpose.
- Pages turn only when the user asks: edge buttons, page dots, the mouse wheel over empty space, or a sideways swipe. Never on a timer.
- Animations, polling and the slideshow pause while a fullscreen app, game or presentation runs.
- English and Türkçe.

## Capabilities and Constraints

- Cards: clock (with the date, a greeting and what comes next), calendar, agenda, week, to-do (with reminders), plans, hydration, subscriptions, music (Windows media session plus YouTube playlists), photos, This PC, home server (Glances).
- Planned (v2.0 roadmap in CLAUDE.md): local music, finance tracker, astrology, diet tracker, first-run setup, voice assistant, AI-filled card templates. How each of these will look is not decided yet.
- Works offline; Google sync is optional.
- Runs without admin rights, so some temperature sensors stay unread.
- Animations must stay cheap (transform and opacity only), because it runs all day; they can be switched off and follow reduce-motion as a setting.
- Plain ES modules with no framework and no build step. All colors come from theme tokens.

## Brand Commitments

- Name: **Verti**.
- Built-in themes Cream, Ember and Vice, plus any number of the user's own themes. Default fonts Space Grotesk (headings, numbers, clock) and Inter (body), which the creator likes and which can be swapped in Settings.
- Design mockup (Cream, Ember, Settings): https://claude.ai/artifact/DvfW6Z51yJssEQmtG3kZ8E
- License: PolyForm Noncommercial 1.0.0.

## Evidence on Hand

- The working app and its tests (`tests/Verti.Tests`, `tests/web`).
- No users besides the creator yet, and no testimonials, press or usage numbers. Do not invent any.

## Product Principles

1. **Never in the way.** It lives under the icons and normal windows; it never steals focus or attention.
2. **Readable at a glance, usable with a click.** Key facts can be read from the desk; common actions take one click on the wallpaper.
3. **Calm all day.** Subtle and cheap motion, every animation can be switched off, and everything pauses for fullscreen apps.
4. **Anyone's screen, anyone's taste.** Portrait or landscape, any monitor setup, the user's own themes and layout, without coding.
5. **Works on its own.** Local first; accounts and servers only add to it.

## Accessibility & Inclusion

WCAG AA: text contrast 4.5:1 or better on every theme, real buttons and labels with `aria-label` on icon buttons, animations that can be switched off, and English and Türkçe.
