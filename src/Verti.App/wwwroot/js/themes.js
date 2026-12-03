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
  },
  ember: {
    bg: '#1C1C1C',
    card: '#262626',
    line: '#383838',
    text: '#FFFFFF',
    muted: '#B5B5B5',
    accent: '#FF7A1A',
    'on-accent': '#1C1C1C',
    track: '#3A3A3A',
    soft: '#33291F',
  },
};

// themes.custom is added from settings (customTheme) once the owner makes one; until then "custom" shows Cream.

export function applyTheme(name) {
  const key = name in themes ? name : 'cream';
  const style = document.documentElement.style;
  for (const [token, value] of Object.entries(themes[key])) {
    style.setProperty(`--${token}`, value);
  }
  document.documentElement.dataset.theme = key;
  return key;
}
