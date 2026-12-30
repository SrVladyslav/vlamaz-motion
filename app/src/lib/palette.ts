//! The style template's colors: listing them, editing a copy of the template, and moving the colors a
//! model typed by hand onto them. The palette is for generating: nothing here runs on what the user picks.

import type { StyleTemplate } from "./types";

type Rgb = [number, number, number];

export interface PaletteColor {
  key: string;
  value: string;
  secondary: boolean;
  note: string;
}

/** `myRed` -> `--my-red` (`background` is `--bg`). Same rule as the SDK's `cssVar`. */
export function cssVar(key: string): string {
  return key === "background" ? "--bg" : `--${key.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase()}`;
}

export function paletteList(style: Pick<StyleTemplate, "global">): PaletteColor[] {
  const g = style.global;
  const secondary = new Set(g.secondary ?? []);
  return Object.entries(g.palette).map(([key, value]) => ({ key, value, secondary: secondary.has(key), note: g.paletteNotes?.[key] ?? "" }));
}

/** The visuals that can have their own allowed colors, as the Style Guide groups them. */
export const KIND_GROUPS: { id: "text" | "charts" | "data" | "diagrams" | "windows"; kinds: string[] }[] = [
  { id: "text", kinds: ["title", "text", "bullets", "math", "stat"] },
  { id: "charts", kinds: ["bar", "line", "scatter", "pie"] },
  { id: "data", kinds: ["table", "matrix", "tokens", "neural"] },
  { id: "diagrams", kinds: ["block", "link", "flow", "timeline", "callout"] },
  { id: "windows", kinds: ["code", "diff", "terminal", "browser"] },
];

// ---------------------------------------------------------------- color math

const NAMED: Record<string, string> = {
  white: "#ffffff", black: "#000000", red: "#ff0000", green: "#008000", lime: "#00ff00", blue: "#0000ff",
  yellow: "#ffff00", orange: "#ffa500", purple: "#800080", violet: "#ee82ee", pink: "#ffc0cb", cyan: "#00ffff",
  magenta: "#ff00ff", gray: "#808080", grey: "#808080", silver: "#c0c0c0", gold: "#ffd700", teal: "#008080",
  navy: "#000080", brown: "#a52a2a", maroon: "#800000", olive: "#808000", crimson: "#dc143c", tomato: "#ff6347",
  coral: "#ff7f50", salmon: "#fa8072", indigo: "#4b0082", turquoise: "#40e0d0", orchid: "#da70d6",
  lightgray: "#d3d3d3", darkgray: "#a9a9a9", lightblue: "#add8e6", lightgreen: "#90ee90", darkred: "#8b0000",
  darkgreen: "#006400", darkblue: "#00008b", hotpink: "#ff69b4", deeppink: "#ff1493", skyblue: "#87ceeb",
};

const clamp = (n: number, max: number) => Math.max(0, Math.min(max, n));

function hslToRgb(h: number, s: number, l: number): Rgb {
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    return Math.round(255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))));
  };
  return [f(0), f(8), f(4)];
}

/** Reads a hex, rgb(), hsl() or common named color. Null when it is none of these. */
export function parseColor(text: string): { rgb: Rgb; a: number } | null {
  let s = text.trim().toLowerCase();
  if (NAMED[s]) s = NAMED[s];
  if (s.startsWith("0x") && s.length === 8) s = "#" + s.slice(2);
  if (/^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.test(s)) {
    let h = s.slice(1);
    if (h.length < 6) h = [...h].map((c) => c + c).join("");
    const at = (i: number) => parseInt(h.slice(i, i + 2), 16);
    return { rgb: [at(0), at(2), at(4)], a: h.length === 8 ? at(6) / 255 : 1 };
  }
  const fn = /^(rgb|hsl)a?\(([^()]*)\)$/.exec(s);
  if (!fn) return null;
  const parts = fn[2].split(/[\s,/]+/).filter(Boolean);
  if (parts.length < 3 || parts.length > 4 || parts.some((p) => !/^-?(\d+\.?\d*|\.\d+)(%|deg)?$/.test(p))) return null;
  const n = parts.map((p) => parseFloat(p));
  const a = parts[3] === undefined ? 1 : clamp(parts[3].endsWith("%") ? n[3] / 100 : n[3], 1);
  if (fn[1] === "rgb") {
    const ch = (i: number) => Math.round(clamp(parts[i].endsWith("%") ? n[i] * 2.55 : n[i], 255));
    return { rgb: [ch(0), ch(1), ch(2)], a };
  }
  return { rgb: hslToRgb(((n[0] % 360) + 360) % 360, clamp(n[1], 100) / 100, clamp(n[2], 100) / 100), a };
}

export const toHex = (rgb: Rgb): string => "#" + rgb.map((c) => c.toString(16).padStart(2, "0")).join("").toUpperCase();

const linear = (c: number) => (c / 255 <= 0.04045 ? c / 255 / 12.92 : ((c / 255 + 0.055) / 1.055) ** 2.4);
const gamma = (c: number) => Math.round(255 * clamp(c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055, 1));

/** OKLab, where the straight distance is close to how different two colors look. */
function oklab([r, g, b]: Rgb): [number, number, number] {
  const [lr, lg, lb] = [linear(r), linear(g), linear(b)];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s, 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s, 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s];
}

function oklchToRgb(L: number, C: number, h: number): Rgb {
  const a = C * Math.cos(h);
  const b = C * Math.sin(h);
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [gamma(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s), gamma(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s), gamma(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s)];
}

const distance = (x: Rgb, y: Rgb) => {
  const [a, b] = [oklab(x), oklab(y)];
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
};

// ---------------------------------------------------------------- finding the colors a clip typed

const COLOR_TOKEN = /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})(?![\w-])|(?:rgb|hsl)a?\([^()$]*\)/gi;
const NAMED_TOKEN = new RegExp(`(?<![\\w#.-])(?:${Object.keys(NAMED).join("|")})(?![\\w(-])`, "gi");
const CSS_DECL = /(?<=^|[;{\s"'`])(?:color|background(?:-color|-image)?|fill|stroke|border(?:-[a-z]+)*|box-shadow|text-shadow|outline(?:-color)?|stop-color|flood-color|--[\w-]+)\s*:\s*([^;{}"'`<>]+)/gi;
const WHOLE_STRING = /(["'`])\s*(#[0-9a-f]{3,8}|(?:rgb|hsl)a?\([^()$"'`]*\))\s*\1/gi;
const SHORTHAND_STRING = /(["'`])((?:(?!\1)[^\n\\])*?(?:\dpx\b|\bsolid\b|\bdashed\b|gradient\()(?:(?!\1)[^\n\\])*)\1/gi;
const COLOR_KEY_NAME = /(?:colou?r\w*|fill|stroke|background|bg)["']?\s*[:=]\s*(["'])([a-z]+)\1/gi;
const HEX_NUMBER = /(?:colou?r\w*\s*[:=(]\s*)(0x[0-9a-f]{6})\b/gi;
/** Text the clip shows: a `#FF0000` inside a code sample is content, not the clip's color. */
const SHOWN_TEXT = /\b(?:code|text|before|after|source|content|snippet|cmd|command|output)["']?\s*:\s*(?:`(?:\\.|[^`\\])*`|"(?:\\.|[^"\\\n])*"|'(?:\\.|[^'\\\n])*')/g;

interface Found {
  at: number;
  text: string;
}

function findColors(html: string): Found[] {
  const code = html
    .replace(/<!--[\s\S]*?-->|\/\*[\s\S]*?\*\//g, (m) => " ".repeat(m.length))
    .replace(SHOWN_TEXT, (m) => " ".repeat(m.length));
  const ids = new Set([...code.matchAll(/\bid\s*=\s*["']([\w-]+)["']/g)].map((m) => m[1].toLowerCase()));
  const found = new Map<number, string>();
  const add = (at: number, text: string) => {
    // `#add` may be an element, not a color
    if (text.startsWith("#") && ids.has(text.slice(1).toLowerCase())) return;
    if (/(?:url\(\s*["']?|querySelector(?:All)?\(\s*["'`]|href\s*=\s*["'])$/.test(code.slice(Math.max(0, at - 24), at))) return;
    found.set(at, text);
  };
  const within = (start: number, value: string, names: boolean) => {
    for (const t of value.matchAll(COLOR_TOKEN)) add(start + t.index, t[0]);
    if (names) for (const t of value.matchAll(NAMED_TOKEN)) add(start + t.index, t[0]);
  };
  for (const m of code.matchAll(CSS_DECL)) within(m.index + m[0].length - m[1].length, m[1], true);
  for (const m of code.matchAll(SHORTHAND_STRING)) within(m.index + 1, m[2], false);
  for (const m of code.matchAll(WHOLE_STRING)) add(m.index + m[0].indexOf(m[2]), m[2]);
  for (const m of code.matchAll(COLOR_KEY_NAME)) if (NAMED[m[2].toLowerCase()]) add(m.index + m[0].length - 1 - m[2].length, m[2]);
  for (const m of code.matchAll(HEX_NUMBER)) add(m.index + m[0].length - m[1].length, m[1]);
  // lists such as ["#f00", "#0f0"] are whole strings and are covered above
  return [...found].sort((x, y) => x[0] - y[0]).map(([at, text]) => ({ at, text }));
}

/** Every color written in `texts`, as `#RRGGBB`. */
export function colorsIn(...texts: (string | null | undefined)[]): Set<string> {
  const out = new Set<string>();
  for (const t of texts) {
    for (const m of (t ?? "").matchAll(COLOR_TOKEN)) {
      const c = parseColor(m[0]);
      if (c) out.add(toHex(c.rgb));
    }
  }
  return out;
}

// ---------------------------------------------------------------- snapping

/** Closer than this, two colors are the same color written slightly differently. */
const SAME = 0.025;
/** A free palette color farther than this is no substitute when the nearest one is taken. */
const NEAR = 0.2;

export interface ColorChange {
  from: string;
  to: string;
}

/** A new color that fits the palette: the source's hue, at the palette's own lightness and saturation. */
function derive(source: Rgb, palette: Rgb[], used: Rgb[]): Rgb {
  const chromatic = palette.map((c) => oklab(c)).filter(([, a, b]) => Math.hypot(a, b) > 0.05);
  const median = (v: number[], or: number) => (v.length ? [...v].sort((x, y) => x - y)[Math.floor(v.length / 2)] : or);
  const L = median(chromatic.map((c) => c[0]), 0.72);
  const C = median(chromatic.map((c) => Math.hypot(c[1], c[2])), 0.14);
  const [, a, b] = oklab(source);
  const hue = Math.atan2(b, a);
  for (const light of [0, -0.14, 0.12, -0.26]) {
    for (let step = 0; step < 24; step++) {
      // 0, +15, -15, +30, -30 … degrees away from the source's hue
      const turn = ((step % 2 ? 1 : -1) * Math.ceil(step / 2) * Math.PI) / 12;
      const c = oklchToRgb(L + light, C, hue + turn);
      if (used.every((u) => distance(u, c) > 0.07) && palette.every((p) => distance(p, c) > 0.07)) return c;
    }
  }
  return source;
}

/**
 * Moves every color a clip typed by hand onto the style's palette and series. Colors that were different stay
 * different: when the palette runs out, new matching ones are made. `exempt` (`#RRGGBB`) is left as written,
 * and so are translucent black and white (shadows, grid lines).
 */
export function snapColors(html: string, style: Pick<StyleTemplate, "global">, exempt: Set<string> = new Set()): { html: string; changes: ColorChange[] } {
  const targets = new Map<string, Rgb>();
  for (const v of [...Object.values(style.global.palette), ...(style.global.series ?? [])]) {
    const c = parseColor(String(v));
    if (c) targets.set(toHex(c.rgb), c.rgb);
  }
  if (!targets.size) return { html, changes: [] };
  const list = [...targets.values()];
  const nearest = (rgb: Rgb, from: Rgb[]) => from.reduce<{ c: Rgb | null; d: number }>((best, c) => {
    const d = distance(rgb, c);
    return d < best.d ? { c, d } : best;
  }, { c: null, d: Infinity });

  const uses = findColors(html).flatMap((f) => {
    const c = parseColor(f.text);
    if (!c) return [];
    const [r, g, b] = c.rgb;
    const shade = c.a < 1 && r === g && g === b && (r === 0 || r === 255);
    return shade || c.a === 0 ? [] : [{ ...f, ...c, hex: toHex(c.rgb) }];
  });

  const mapped = new Map<string, Rgb>();
  const used: Rgb[] = [];
  const pending: { hex: string; rgb: Rgb }[] = [];
  for (const u of uses) {
    if (mapped.has(u.hex) || pending.some((p) => p.hex === u.hex)) continue;
    const near = nearest(u.rgb, list);
    if (exempt.has(u.hex)) {
      mapped.set(u.hex, u.rgb);
      used.push(u.rgb);
    } else if (near.d <= SAME) {
      mapped.set(u.hex, near.c!);
      used.push(near.c!);
    } else pending.push({ hex: u.hex, rgb: u.rgb });
  }
  // the closest matches choose first
  pending.sort((x, y) => nearest(x.rgb, list).d - nearest(y.rgb, list).d);
  for (const p of pending) {
    const taken = (c: Rgb) => used.some((u) => toHex(u) === toHex(c));
    const best = nearest(p.rgb, list);
    const free = nearest(p.rgb, list.filter((c) => !taken(c)));
    const to = !taken(best.c!) ? best.c! : free.c && free.d <= NEAR ? free.c : derive(p.rgb, list, used);
    mapped.set(p.hex, to);
    used.push(to);
  }

  let out = "";
  let last = 0;
  const changes = new Map<string, string>();
  for (const u of uses) {
    const to = mapped.get(u.hex)!;
    const hex = toHex(to);
    if (hex === u.hex) continue;
    const next = u.text.startsWith("0x") ? `0x${hex.slice(1)}` : u.a < 1 ? `rgba(${to.join(",")},${Math.round(u.a * 1000) / 1000})` : hex;
    out += html.slice(last, u.at) + next;
    last = u.at + u.text.length;
    changes.set(u.hex, hex);
  }
  return { html: out + html.slice(last), changes: [...changes].map(([from, to]) => ({ from, to })) };
}

/** Colors put together at run time cannot be moved onto the palette: the model is asked to redo them. */
export function computedColorProblem(html: string): string | null {
  return /(?:rgb|hsl)a?\(\s*(?:\$\{|["'`]\s*\+)/i.test(html)
    ? "The clip builds rgb()/hsl() colors in code. Use the style's tokens instead (var(--accent), Motion.series(i)), and color-mix(in srgb, var(--a) 40%, var(--b)) for in-between shades."
    : null;
}

// ---------------------------------------------------------------- editing a template

const RGB_ARGS = /rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/gi;

/** Changes one palette color, together with every place of the template that repeats it as a literal. */
export function setColor(style: StyleTemplate, key: string, value: string): StyleTemplate {
  const before = parseColor(style.global.palette[key] ?? "");
  const after = parseColor(value);
  const swap = (v: unknown): unknown => {
    if (typeof v !== "string" || !before || !after) return v;
    const c = v.startsWith("#") ? parseColor(v) : null;
    if (c && c.a === 1 && toHex(c.rgb) === toHex(before.rgb)) return value;
    return v.replace(RGB_ARGS, (m, r, g, b) => (toHex([+r, +g, +b]) === toHex(before.rgb) ? m.replace(/\d+\s*,\s*\d+\s*,\s*\d+/, after.rgb.join(",")) : m));
  };
  const deep = (v: unknown): unknown => (v && typeof v === "object" && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).map(([k, x]) => [k, deep(x)])) : swap(v));
  return {
    ...style,
    global: { ...style.global, palette: { ...style.global.palette, [key]: value }, ...(style.global.series ? { series: style.global.series.map((c) => swap(c) as string) } : {}) },
    ...(style.visuals ? { visuals: deep(style.visuals) as StyleTemplate["visuals"] } : {}),
    ...(style.camera ? { camera: deep(style.camera) as StyleTemplate["camera"] } : {}),
  };
}

/** A palette key from a typed name ("Soft red" -> `softRed`) that nothing uses yet. */
export function colorKey(palette: Record<string, string>, name: string): string {
  const words = name.normalize("NFKD").replace(/[^a-z0-9 ]/gi, " ").trim().split(/\s+/).filter(Boolean);
  let base = words.map((w, i) => (i ? w[0].toUpperCase() + w.slice(1).toLowerCase() : w.toLowerCase())).join("");
  if (!/^[a-z]/.test(base)) base = `color${base}`;
  const taken = new Set(Object.keys(palette).map(cssVar));
  let key = base;
  for (let n = 2; taken.has(cssVar(key)); n++) key = `${base}${n}`;
  return key;
}

export function addColor(style: StyleTemplate, name: string, value: string, secondary: boolean): { style: StyleTemplate; key: string } {
  const key = colorKey(style.global.palette, name);
  const g = style.global;
  return {
    key,
    style: { ...style, global: { ...g, palette: { ...g.palette, [key]: value }, ...(secondary ? { secondary: [...(g.secondary ?? []), key] } : {}) } },
  };
}

export function removeColor(style: StyleTemplate, key: string): StyleTemplate {
  const g = style.global;
  const value = g.palette[key];
  const { [key]: _gone, ...palette } = g.palette;
  void _gone;
  const { [key]: _note, ...paletteNotes } = g.paletteNotes ?? {};
  void _note;
  const componentColors = Object.fromEntries(
    Object.entries(style.componentColors ?? {}).map(([k, keys]) => [k, keys.filter((x) => x !== key)] as const).filter(([, keys]) => keys.length),
  );
  return {
    ...style,
    global: {
      ...g,
      palette,
      paletteNotes,
      secondary: (g.secondary ?? []).filter((k) => k !== key),
      ...(g.series ? { series: g.series.filter((c) => c !== value) } : {}),
    },
    componentColors,
  };
}

/** Adds or removes a palette color from the colors used for categories (`series`). */
export function toggleSeries(style: StyleTemplate, key: string): StyleTemplate {
  const value = style.global.palette[key];
  const series = style.global.series ?? [];
  const has = series.some((c) => c.toLowerCase() === value.toLowerCase());
  const next = has ? series.filter((c) => c.toLowerCase() !== value.toLowerCase()) : [...series, value];
  return next.length ? { ...style, global: { ...style.global, series: next } } : style;
}

/** Adds `key` at the end of a visual's allowed colors, or takes it out. */
export function toggleKindColor(style: StyleTemplate, kind: string, key: string): StyleTemplate {
  const now = style.componentColors?.[kind] ?? [];
  const next = now.includes(key) ? now.filter((k) => k !== key) : [...now, key];
  const { [kind]: _old, ...rest } = style.componentColors ?? {};
  void _old;
  return { ...style, componentColors: next.length ? { ...rest, [kind]: next } : rest };
}
