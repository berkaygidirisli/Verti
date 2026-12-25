// Braille animations: pictures made of Unicode braille characters (U+2800–U+28FF), each a cell of 2 × 4 dots, for the
// custom cards' Animation view (widgets/custom.js). Every style is one rule, "is this dot lit at this tick?", over a
// field of any size, so a card of any size is filled. Drawn here, in Verti's own code: no command runs for these.

const { sin, cos, abs, floor, hypot, round, PI } = Math;
const mod = (n, m) => ((n % m) + m) % m;
/** A steady 0..1 "random" number for whole numbers a, b, c: the same every time, so a frame can be drawn again. */
function hash(a, b = 0, c = 0) {
  let h = (a * 374761393 + b * 668265263 + c * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
// The 8 dots of a cell in the order a spinner walks them (clockwise from the top left): index = PERIMETER[y % 4][x % 2].
const PERIMETER = [[0, 1], [7, 2], [6, 3], [5, 4]];
/** 0 → 1 → 0 over `period` ticks. */
const bounce = (t, period) => 1 - abs(1 - mod(t, period * 2) / period);

// Each style: (x, y, t, W, H, k) → lit. x, y: the dot (0, 0 = top left); t: the tick (about 10 a second); W, H: the field in dots;
// k: a dot row's height in dot columns' widths, so that circles come out round.
const STYLES = {
  braille: (x, y, t) => mod(PERIMETER[y % 4][x % 2] - t - 3 * ((x >> 1) + (y >> 2)), 8) < 3,
  orbit: (x, y, t, W, H, k) => {
    const [u, v] = [x - (W - 1) / 2, (y - (H - 1) / 2) * k];
    const r = hypot(u, v);
    const ring = round(r / 5);
    if (ring < 1 || abs(r - ring * 5) > 0.8 || ring * 5 > Math.max(W, H * k) / 2) return false; // rings wider than the field show as arcs
    return mod(Math.atan2(v, u) - (t * 0.35) / ring * (ring % 2 ? 1 : -1), 2 * PI) < PI * 0.7;
  },
  breathe: (x, y, t, W, H, k) => hypot(x - (W - 1) / 2, (y - (H - 1) / 2) * k) < (Math.min(W, H * k) / 2 - 1) * (0.25 + 0.75 * (0.5 - 0.5 * cos(t * 0.12))),
  snake: (x, y, t, W, H) => {
    if (y % 2) return false;
    // The path runs along every other dot row, left to right and back.
    const row = y >> 1;
    const rows = (H + 1) >> 1;
    const at = row * W + (row % 2 ? W - 1 - x : x);
    return mod(t * 2 - at, W * rows) < Math.max(8, W * 1.5);
  },
  fillsweep: (x, y, t, W) => {
    const p = mod(t, 2 * (W + 4));
    return p <= W + 4 ? x < p : x >= p - W - 4;
  },
  diagswipe: (x, y, t, W, H) => {
    const p = mod(t * 1.5, 2 * (W + H + 4));
    return p <= W + H + 4 ? x + y < p : x + y >= p - W - H - 4;
  },
  scan: (x, y, t, W) => abs(x - bounce(t, W - 1) * (W - 1)) < 1.5,
  pulse: (x, y, t, W, H, k) => mod(hypot(x - (W - 1) / 2, (y - (H - 1) / 2) * k) - t * 0.6, 9) < 1.6,
  cascade: (x, y, t, W, H) => y <= mod(t * 1.2 - (x >> 1) * 2.5, H + 14) && y > mod(t * 1.2 - (x >> 1) * 2.5, H + 14) - 10,
  columns: (x, y, t, W, H) => H - y <= 1 + (H - 1) * (0.5 + 0.5 * sin(t * 0.22 + (x >> 1) * 0.8)) * (0.6 + 0.4 * sin((x >> 1) * 1.7)),
  scanline: (x, y, t, W, H) => y === mod(t, H) || (y === mod(t - 1, H) && x % 2 === 0),
  checkerboard: (x, y, t) => ((x >> 1) + (y >> 1) + (t >> 2)) % 2 === 0,
  rain: (x, y, t, W, H) => {
    const period = H + 6 + floor(hash(x, 1) * 10);
    return hash(x, 2) < 0.6 && mod(y - t * (1 + floor(hash(x, 3) * 2)) - floor(hash(x, 4) * period), period) > period - 4;
  },
  sparkle: (x, y, t) => hash(x, y, t >> 1) < 0.05 || hash(x, y, (t >> 1) - 1) < 0.02,
  waverows: (x, y, t) => (y % 8) === round(3.5 + 3 * sin(x * 0.35 + t * 0.35 + (y >> 3) * 1.3)),
  helix: (x, y, t, W, H) => {
    const a = (H / 2 - 1) * sin(x * 0.28 + t * 0.3);
    return abs(y - (H - 1) / 2 - a) < 0.9 || abs(y - (H - 1) / 2 + a) < 0.9;
  },
  braillewave: (x, y, t, W, H) => y >= (H - 1) / 2 + (H / 2 - 1) * 0.8 * sin(x * 0.2 + t * 0.3) * cos(x * 0.05 - t * 0.07),
  dna: (x, y, t, W, H) => {
    const a = (H / 2 - 1) * sin(x * 0.28 + t * 0.3);
    const mid = (H - 1) / 2;
    return abs(y - mid - a) < 0.9 || abs(y - mid + a) < 0.9 || (x % 4 === 0 && abs(y - mid) < abs(a) && y % 2 === 0);
  },
};

/** The styles' names, in the order the form lists them. */
export const BRAILLE = Object.keys(STYLES);

// The bit of each dot in a braille character: BIT[y][x].
const BIT = [[0x01, 0x08], [0x02, 0x10], [0x04, 0x20], [0x40, 0x80]];

/** Frame `tick` of a style as `rows` lines of `cols` braille characters (an unknown style: the first); `k` as above. */
export function brailleFrame(style, tick, cols, rows, k = 1) {
  const lit = STYLES[style] ?? STYLES.braille;
  const [W, H] = [cols * 2, rows * 4];
  const lines = [];
  for (let r = 0; r < rows; r++) {
    let line = '';
    for (let c = 0; c < cols; c++) {
      let bits = 0;
      for (let dy = 0; dy < 4; dy++) for (let dx = 0; dx < 2; dx++) if (lit(c * 2 + dx, r * 4 + dy, tick, W, H, k)) bits |= BIT[dy][dx];
      line += String.fromCharCode(0x2800 + bits);
    }
    lines.push(line);
  }
  return lines.join('\n');
}
