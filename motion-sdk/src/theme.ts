export interface StyleTemplate {
  id: string;
  name: string;
  global: {
    palette: Record<string, string> & { series?: never };
    series?: string[];
    radius: Record<string, number>;
    font: { heading: string; body: string; mono?: string };
    stroke?: { thin: number; normal: number; thick: number };
    /** What each palette color is for, by palette key. */
    paletteNotes?: Record<string, string>;
    /** Palette keys used only when their meaning fits (success, danger…). Every other key is primary. */
    secondary?: string[];
  };
  /** Known visual -> the palette keys it uses, first one = its main color. Absent = the series and the accent. */
  componentColors?: Record<string, string[]>;
  visuals?: Record<string, Record<string, string | number | boolean>>;
  /**
   * Look of the camera slot. Anything left out falls back to radius.xl, the accent color and the normal stroke.
   * The host resolves the template's per-format section into this one (the size fields are only for the prompts).
   */
  camera?: { radius?: number; borderColor?: string; borderWidth?: number; width?: number; height?: number; proportion?: string };
}

export const FALLBACK_STYLE: StyleTemplate = {
  id: "fallback",
  name: "Fallback",
  global: {
    palette: {
      background: "#09090B",
      surface: "#18181B",
      text: "#FAFAFA",
      muted: "#A1A1AA",
      accent: "#3B82F6",
      accentText: "#FAFAFA",
      blue: "#60A5FA",
      cyan: "#22D3EE",
      coral: "#FB7185",
      graphite: "#27272A",
      grey: "#71717A",
      greyLight: "#D4D4D8",
      black: "#09090B",
      success: "#22C55E",
      danger: "#EF4444",
      pink: "#EC4899",
    },
    series: ["#3B82F6", "#2DD4BF", "#F59E0B", "#A855F7", "#F43F5E", "#22C55E"],
    radius: { sm: 6, md: 8, lg: 10, xl: 14, pill: 9999 },
    font: { heading: "Poppins", body: "Poppins", mono: "ui-monospace, Consolas, monospace" },
    stroke: { thin: 1, normal: 2, thick: 4 },
  },
};

let current: StyleTemplate = FALLBACK_STYLE;

export function getStyle(): StyleTemplate {
  return current;
}

/** Per-visual setting from the style template, with a default. */
export function sv<T extends string | number | boolean>(visual: string, key: string, fallback: T): T {
  const v = current.visuals?.[visual]?.[key];
  return (v === undefined ? fallback : v) as T;
}

/** `myRed` -> `--my-red` (`background` is `--bg`). */
export function cssVar(key: string): string {
  return key === "background" ? "--bg" : `--${key.replace(/([a-z0-9])([A-Z])/g, "$1-$2").toLowerCase()}`;
}

/** The colors the template allows a visual, as CSS values. Null = it has no list of its own. */
export function kindColors(kind: string): string[] | null {
  const keys = current.componentColors?.[kind];
  const list = Array.isArray(keys) ? keys.filter((k) => typeof current.global.palette[k] === "string").map((k) => `var(${cssVar(k)})`) : [];
  return list.length ? list : null;
}

let scope: string[] | null = null;

/** Builds a visual with its own colors standing in for the series. */
export function withKindColors<T>(colors: string[] | null, build: () => T): T {
  const before = scope;
  scope = colors;
  try {
    return build();
  } finally {
    scope = before;
  }
}

/** A series color by its place in the template, ignoring any visual's own list: for colors that carry a meaning. */
export function baseSeries(i: number): string {
  const s = current.global.series ?? FALLBACK_STYLE.global.series!;
  return s[i % s.length];
}

export function series(i: number): string {
  return scope ? scope[i % scope.length] : baseSeries(i);
}

export function radius(name: "sm" | "md" | "lg" | "xl" | "pill"): number {
  return current.global.radius[name] ?? FALLBACK_STYLE.global.radius[name];
}

export function applyTheme(style: StyleTemplate | undefined, target: HTMLElement): void {
  current = style ?? FALLBACK_STYLE;
  const g = current.global;
  const set = (k: string, v: string) => target.style.setProperty(k, v);
  const p = { ...FALLBACK_STYLE.global.palette, ...g.palette };
  for (const [k, v] of Object.entries(p)) {
    // templates are files the user can edit: only plain names and colors become CSS variables
    if (/^[a-z][a-z0-9]*$/i.test(k) && typeof v === "string" && SAFE_COLOR.test(v.trim())) set(cssVar(k), v.trim());
  }
  for (const [k, v] of Object.entries({ ...FALLBACK_STYLE.global.radius, ...g.radius })) set(`--r-${k}`, `${v}px`);
  set("--font-heading", `"${g.font.heading}", system-ui, sans-serif`);
  set("--font-body", `"${g.font.body}", system-ui, sans-serif`);
  set("--font-mono", g.font.mono ?? FALLBACK_STYLE.global.font.mono!);
  const st = g.stroke ?? FALLBACK_STYLE.global.stroke!;
  set("--stroke-thin", `${st.thin}px`);
  set("--stroke", `${st.normal}px`);
  set("--stroke-thick", `${st.thick}px`);
  // camera slot: the template's `camera` section, else the old look (radius.xl, accent, normal stroke)
  const cam = current.camera ?? {};
  const n = (v: unknown, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(0, Math.min(max, v)) : undefined);
  const radiusPx = n(cam.radius, 400);
  const widthPx = n(cam.borderWidth, 40);
  const color = typeof cam.borderColor === "string" && SAFE_COLOR.test(cam.borderColor.trim()) ? cam.borderColor.trim() : undefined;
  set("--cam-radius", radiusPx !== undefined ? `${radiusPx}px` : "var(--r-xl)");
  set("--cam-border-width", widthPx !== undefined ? `${widthPx}px` : "var(--stroke)");
  set("--cam-border-color", color ?? "var(--accent)");
}

/** Same shape of value `props._style` accepts for colors (hex, rgb/hsl, var(), keyword). */
const SAFE_COLOR = /^(#[0-9a-f]{3,8}|(rgb|hsl)a?\([\d\s.,%/-]+\)|var\(--[\w-]+\)|[a-z]{3,24})$/i;
