// Each theme is a set of CSS variables. Adding a theme = adding an entry here
// (later: loading user themes from %AppData%\Verti\themes\*.json).
export const themes = {
  cream: {
    bg: '#F4EFE4',
    card: '#FBF8F1',
    line: '#E4DCCB',
    text: '#45433F',
    muted: '#69665F',
    accent: '#85683F',
    'on-accent': '#FFFFFF',
    track: '#ECE5D6',
    soft: '#EFE7D6',
    clock: '#45433F',
  },
  ember: {
    bg: '#1C1C1C',
    card: '#262626',
    line: '#383838',
    text: '#EDEDED', // not pure white: less glare on a screen that is on all day
    muted: '#B5B5B5',
    accent: '#FF7A1A',
    'on-accent': '#1C1C1C',
    track: '#3A3A3A',
    soft: '#33291F',
    clock: '#FFFFFF',
  },
  // Vice: a neon night over the bay, night-purple with a hot-pink accent.
  vice: {
    bg: '#1B1035',
    card: '#26174A',
    line: '#3D2A66',
    text: '#FFFFFF',
    muted: '#D2C2F0',
    accent: '#FF5FA8',
    'on-accent': '#1B1035',
    track: '#382660',
    soft: '#3B1E4F',
    clock: '#FF5FA8',
  },
};
const BUILT_IN = Object.keys(themes);

/** The owner's own themes ([{ id, name, colors }] from settings), added to `themes` by id. */
export function setCustomThemes(list) {
  for (const key of Object.keys(themes)) if (!BUILT_IN.includes(key)) delete themes[key];
  for (const c of list ?? []) themes[c.id] = { ...c.colors, clock: c.colors.clock ?? c.colors.text }; // made before the clock color: the text color
}

export function applyTheme(name) {
  const key = name in themes ? name : 'cream';
  const style = document.documentElement.style;
  for (const [token, value] of Object.entries(themes[key])) {
    style.setProperty(`--${token}`, value);
  }
  document.documentElement.dataset.theme = key;
  return key;
}
