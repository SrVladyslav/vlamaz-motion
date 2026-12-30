//! The component registry: every `Motion.visual.*` a clip creates is a Component the host can
//! list, highlight, pick with the mouse and move. Moves are stored by the host in the clip's props
//! under the reserved key `_layout` and re-applied here on every build, so preview and export agree.
//! A group (`props._groups`) is a parent layer over several components: it has its own offset, size
//! multiplier and edge margin (stored in `_layout` under the group id) that are composed on top of
//! its members.
//! Per-component look overrides (`props._style`: text, colors, border, radius, padding, size, opacity) and the
//! layer order (`props._order`, back to front) are stored the same way and re-applied on every build and render.
//! The texts and colors inside a component (content.ts) and a visual's own data (fields.ts) can be edited too.
//! Components the user deleted (`props._hidden`) stay in the scene, invisible, so nothing else moves.
//! Elements a clip draws itself (plain HTML/SVG appended to the root) are components too: each one
//! becomes a `custom` component. One with two or more children is a figure: the figure is the parent
//! component and its children are `part` components nested under it (their offsets are local to it).

import { colorsOf, declarations, normColor, recolor, retext, textNodes, textsOf } from "./content";
import { cleanField, FIELDS, fieldsOf, type FieldInfo } from "./fields";
import type { Visual } from "./visuals";

export interface Offset {
  dx: number;
  dy: number;
  /** Size multiplier around the component's centre (1 = as authored). */
  scale?: number;
  /** Keep at least this many px between the component and the canvas edges. */
  margin?: number;
}

export interface ComponentInfo {
  id: string;
  type: string;
  name: string;
  /** Short text content, for the tree. */
  text: string;
  /** For links: ids of the two ends. */
  from?: string;
  to?: string;
  /** Box in canvas px (null while it has no size). */
  rect: { x: number; y: number; w: number; h: number } | null;
  /** Current drag offset, size multiplier and edge margin (as stored, before the margin is enforced). */
  dx: number;
  dy: number;
  scale: number;
  margin: number;
  /** The `dx` that puts its centre on the vertical middle line of the canvas (absent while it has no box). */
  centerDx?: number;
  /** False for visuals that cannot be dragged on their own (links follow their blocks). */
  movable: boolean;
  /** Groups and figures: ids of the members / parts. */
  members?: string[];
  /** Members and parts: id of the group or figure they belong to. */
  group?: string;
  /** A custom element nobody named in the clip's code (it was found automatically). */
  auto?: boolean;
  /** Parts only: effective scale of the figure they sit in (their offsets are local to it). */
  parentScale?: number;
  /** Parts only: offsets are local to the figure and there is no edge margin. */
  local?: boolean;
  /** The editable text as authored (`*stars*` kept), or the user's override. Only for components that support `text`. */
  content?: string;
  /** Which `_style` fields this component supports (empty for groups). */
  caps: StyleKey[];
  /** The user's `_style` overrides for it (only the fields that were set). */
  style: StyleOverride;
  /** Every color the component draws with: the clip's own (`from`) and what it shows now. */
  colors?: { from: string; value: string }[];
  /** The texts of an element the clip draws itself (a single-text leaf uses `content` instead). */
  texts?: { key: string; original: string; value: string }[];
  /** The editable options of an SDK visual, with their current values. */
  fields?: FieldInfo[];
  /** The clip's code says a sound effect would improve it. */
  bwe?: boolean;
}

/** Fields a user can override per component, see `props._style`. */
export const STYLE_KEYS = ["text", "color", "bg", "borderColor", "borderWidth", "borderStyle", "borderSide", "radius", "fontSize", "weight", "align", "padX", "padY", "w", "h", "opacity", "animate"] as const;
export type StyleKey = (typeof STYLE_KEYS)[number];
export type StyleOverride = Partial<{
  text: string;
  color: string;
  bg: string;
  borderColor: string;
  borderWidth: number;
  borderStyle: "solid" | "dashed" | "dotted" | "none";
  /** Which side the border fields change. Absent = all of them. */
  borderSide: "top" | "right" | "bottom" | "left";
  radius: number;
  fontSize: number;
  weight: number;
  align: "left" | "center" | "right";
  padX: number;
  padY: number;
  w: number;
  h: number;
  opacity: number;
  /** False = no reveal animation: the component appears whole at its start time. Absent = as the clip's script sets it. */
  animate: boolean;
  /** Replaced texts by their place in the component (`textNodes`). */
  texts: Record<string, string>;
  /** Replaced colors: the clip's own color (normalized) -> the new one. */
  colors: Record<string, string>;
  /** The visual's own options (fields.ts). */
  data: Record<string, unknown>;
}>;

const BORDER: StyleKey[] = ["borderColor", "borderWidth", "borderStyle", "borderSide", "radius"];
const SURFACE: StyleKey[] = ["bg", ...BORDER];
const GENERIC: StyleKey[] = [...SURFACE, "padX", "padY", "opacity"];
/** What each visual type supports. Custom elements and parts are decided per element (see `capsOf`). */
const CAPS: Record<string, StyleKey[]> = {
  text: ["text", "color", "fontSize", "weight", "align", "w", "animate", ...GENERIC],
  title: ["text", "color", "fontSize", "align", "w", "animate", ...GENERIC],
  bullets: ["color", "fontSize", "w", "animate", ...GENERIC],
  block: ["text", "color", "fontSize", "weight", "w", "h", "animate", ...GENERIC],
  math: ["color", "fontSize", "align", "w", "animate", ...GENERIC],
  table: GENERIC,
  bar: GENERIC,
  line: GENERIC,
  scatter: GENERIC,
  matrix: GENERIC,
  neural: GENERIC,
  tokens: GENERIC,
  // the window family: the title bar and body are the SDK's, so their text is set through the fields
  code: ["text", "fontSize", "w", "h", "animate", "opacity", ...SURFACE],
  diff: ["fontSize", "w", "h", "animate", "opacity", ...SURFACE],
  terminal: ["fontSize", "w", "h", "animate", "opacity", ...SURFACE],
  browser: ["w", "h", "animate", "opacity", ...SURFACE],
  stat: ["color", "w", "h", "animate", ...GENERIC],
  callout: ["fontSize", "w", "animate", ...GENERIC],
  timeline: ["fontSize", "w", "animate", "opacity", ...SURFACE],
  flow: ["w", "h", "animate", "opacity", ...SURFACE],
  pie: GENERIC,
  link: ["color", "opacity"],
  // the camera slot: its look. Its size is the size multiplier, so no w / h
  camera: ["radius", "borderColor", "borderWidth", "opacity"],
  // the user's video or photo: its box is set by the host, so no w / h
  media: ["radius", "borderColor", "borderWidth", "borderStyle", "opacity"],
};
/** Overrides that must reach the visual's own options (they change what is built, not just a style). */
const OPT_MAP: Record<string, Partial<Record<StyleKey, string>>> = {
  text: { text: "text" },
  title: { text: "text", fontSize: "size", align: "align", color: "color" },
  bullets: { fontSize: "size" },
  block: { text: "text", fontSize: "size", w: "w", h: "h" },
  link: { color: "color" },
  code: { text: "code", fontSize: "size", w: "w", h: "h" },
  diff: { fontSize: "size", w: "w", h: "h" },
  terminal: { fontSize: "size", w: "w", h: "h" },
  browser: { w: "w", h: "h" },
  stat: { color: "color", w: "w", h: "h" },
  callout: { fontSize: "size", w: "w" },
  timeline: { fontSize: "size", w: "w" },
  flow: { w: "w", h: "h" },
};
/** Keys that are applied to the element itself (the rest went into the options). */
const DOM_SKIP: Record<string, StyleKey[]> = {
  title: ["text", "fontSize", "align", "color"],
  bullets: ["fontSize"],
  block: ["text", "fontSize", "w", "h"],
  text: ["text"],
  link: ["color"],
  code: ["text", "fontSize", "w", "h"],
  diff: ["fontSize", "w", "h"],
  terminal: ["fontSize", "w", "h"],
  browser: ["w", "h"],
  stat: ["color", "w", "h"],
  callout: ["fontSize", "w"],
  timeline: ["fontSize", "w"],
  flow: ["w", "h"],
};

interface Entry {
  id: string;
  type: string;
  name: string;
  visual: Visual;
  from?: string;
  to?: string;
  dx: number;
  dy: number;
  scale: number;
  margin: number;
  /** Box as authored (before offset, scale and margin), in canvas px. */
  base: Rect | null;
  /** Elements the clip drew: sideways shift of its own CSS `transform`. */
  shift?: number;
  /** Id of the group this component belongs to (set once the scene is built). */
  group?: string;
  /** Parts: id of the figure they sit in. Figures: ids of their parts. */
  parent?: string;
  children?: string[];
  /** Found automatically and not named in the clip's code. */
  auto?: boolean;
  /** `bwe: true` in the clip's code: better with effects. */
  bwe?: boolean;
  /** A custom element that may be split into parts once the scene is built. */
  splits?: boolean;
  /** Scale actually written to the element last time (group and margin included). */
  applied: number;
  /** Opacity the clip itself wrote last (the user's opacity multiplies it) and the value we wrote over it. */
  authoredOpacity?: number;
  writtenOpacity?: string;
  /** The options the clip built the visual with. */
  opts?: Record<string, unknown>;
  /** The `text` option the clip gave the visual, as authored. */
  source?: string;
  /** A z-index from the layer order is on the element. */
  zWritten?: boolean;
  /** Camera only: the box actually written last (offset, size multiplier and margin applied). */
  placed?: Rect;
}

interface GroupEntry {
  id: string;
  name: string;
  members: string[];
  dx: number;
  dy: number;
  scale: number;
  margin: number;
}

let entries: Entry[] = [];
let byVisual = new WeakMap<object, string>();
let counts: Record<string, number> = {};
let layout: Record<string, Offset> = {};
let groups: GroupEntry[] = [];
let rawGroups: unknown = null;
let styles: Record<string, StyleOverride> = {};
let order: string[] = [];
let hidden = new Set<string>();
let focusIds: string[] = [];
let rootEl: HTMLElement | null = null;
let canvasW = 1920;
let canvasH = 1080;

const MAX_OFFSET = 4000;
const finite = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? Math.max(-MAX_OFFSET, Math.min(MAX_OFFSET, n)) : 0);
const clampScale = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? Math.max(0.2, Math.min(4, n)) : 1);
const clampMargin = (n: unknown) => (typeof n === "number" && Number.isFinite(n) ? Math.max(0, Math.min(400, n)) : 0);

/** Called at the start of every build. `raw` is `props._layout` (untrusted, so it is sanitised). */
export function resetComponents(root: HTMLElement, raw: unknown, W = 1920, H = 1080, rawGroupList: unknown = null, rawStyle: unknown = null, rawOrder: unknown = null, rawHidden: unknown = null): void {
  canvasW = W;
  canvasH = H;
  entries = [];
  byVisual = new WeakMap();
  counts = {};
  rootEl = root;
  layout = {};
  groups = [];
  rawGroups = rawGroupList;
  styles = sanitizeStyles(rawStyle);
  hidden = new Set(Array.isArray(rawHidden) ? rawHidden.filter((x): x is string => typeof x === "string").slice(0, 2000) : []);
  order = Array.isArray(rawOrder) ? rawOrder.filter((x, i, a): x is string => typeof x === "string" && a.indexOf(x) === i).slice(0, 2000) : [];
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      const o = v as Partial<Offset> | null;
      if (o && typeof o === "object") layout[k] = { dx: finite(o.dx), dy: finite(o.dy), scale: clampScale(o.scale), margin: clampMargin(o.margin) };
    }
  }
}

const clean = (s: unknown) => String(s).replace(/\s+/g, " ").trim().slice(0, 60);

const COLOR_RE = /^(#[0-9a-f]{3,8}|(rgb|hsl)a?\([\d\s.,%/-]+\)|var\(--[\w-]+\)|[a-z]{3,24})$/i;
const num = (v: unknown, min: number, max: number): number | undefined => (typeof v === "number" && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : undefined);

/** `props._style` is untrusted: keep only known fields with valid, clamped values. */
function sanitizeStyles(raw: unknown): Record<string, StyleOverride> {
  const out: Record<string, StyleOverride> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    if (!v || typeof v !== "object" || Array.isArray(v)) continue;
    const r = v as Record<string, unknown>;
    const o: StyleOverride = {};
    if (typeof r.text === "string") o.text = r.text.slice(0, 2000);
    if (r.borderStyle === "solid" || r.borderStyle === "dashed" || r.borderStyle === "dotted" || r.borderStyle === "none") o.borderStyle = r.borderStyle;
    if (r.borderSide === "top" || r.borderSide === "right" || r.borderSide === "bottom" || r.borderSide === "left") o.borderSide = r.borderSide;
    const record = (x: unknown) => (x && typeof x === "object" && !Array.isArray(x) ? Object.entries(x).slice(0, 80) : []);
    const texts = record(r.texts).filter((p): p is [string, string] => /^\d{1,3}$/.test(p[0]) && typeof p[1] === "string").map(([k, t]) => [k, t.slice(0, 2000)]);
    if (texts.length) o.texts = Object.fromEntries(texts);
    const colors = record(r.colors).filter((p): p is [string, string] => p[0].length <= 80 && typeof p[1] === "string" && COLOR_RE.test(p[1].trim())).map(([k, v]) => [normColor(k), v.trim()]);
    if (colors.length) o.colors = Object.fromEntries(colors);
    const data = record(r.data);
    if (data.length) o.data = Object.fromEntries(data);
    for (const k of ["color", "bg", "borderColor"] as const) if (typeof r[k] === "string" && COLOR_RE.test((r[k] as string).trim())) o[k] = (r[k] as string).trim();
    const set = (k: "borderWidth" | "radius" | "fontSize" | "weight" | "padX" | "padY" | "w" | "h" | "opacity", min: number, max: number) => {
      const n = num(r[k], min, max);
      if (n !== undefined) o[k] = n;
    };
    set("borderWidth", 0, 40);
    set("radius", 0, 400);
    set("fontSize", 8, 400);
    set("weight", 100, 900);
    set("padX", 0, 400);
    set("padY", 0, 400);
    set("w", 1, 4000);
    set("h", 1, 4000);
    set("opacity", 0, 1);
    if (r.animate === false) o.animate = false;
    if (r.align === "left" || r.align === "center" || r.align === "right") o.align = r.align;
    if (Object.keys(o).length) out[id] = o;
  }
  return out;
}

/** The id `register` will give a visual of this type created now (same rule, nothing is registered). */
function peekId(type: string, opts: Record<string, unknown> | undefined): string {
  const n = (counts[type] ?? 0) + 1;
  const wanted = typeof opts?.name === "string" && clean(opts.name) ? clean(opts.name) : "";
  let id = wanted || `${type}-${n}`;
  while (entries.some((e) => e.id === id)) id += "-2";
  return id;
}

/** Options for a visual about to be built, with the user's text / font size / block size / link color folded in. */
export function overrideOpts<O extends object>(type: string, o: O): O {
  const map = OPT_MAP[type] ?? {};
  const s = styles[peekId(type, o as Record<string, unknown>)];
  if (!s) return o;
  const out = { ...o } as Record<string, unknown>;
  for (const [k, opt] of Object.entries(map)) {
    const v = s[k as StyleKey];
    if (v !== undefined) out[opt] = v;
  }
  for (const spec of FIELDS[type] ?? []) {
    const v = s.data?.[spec.key] === undefined ? undefined : cleanField(spec, s.data[spec.key]);
    if (v !== undefined) out[spec.key] = v;
  }
  return out as O;
}

/** `animate: false`: the visual skips its reveal (still hidden before it starts, whole the moment it does). */
export function applyAnimate(type: string, o: object, v: { update(k: number): void }): void {
  if (styles[peekId(type, o as Record<string, unknown>)]?.animate !== false || !CAPS[type]?.includes("animate")) return;
  const reveal = v.update.bind(v);
  v.update = (k) => reveal(k > 0 ? 1 : 0);
}

/** Which overrides an element supports: figures (children) only take the box styles, a leaf with text also its text. */
function capsOf(e: Entry): StyleKey[] {
  if (e.type !== "custom" && e.type !== "part") return CAPS[e.type] ?? GENERIC;
  const el = e.visual.el;
  const svg = typeof SVGElement !== "undefined" && el instanceof SVGElement;
  if (svg) return ["opacity", ...BORDER];
  const leaf = el.childElementCount === 0 && !!(el.textContent ?? "").trim();
  return leaf ? ["text", "color", "fontSize", "weight", "align", "w", "h", ...GENERIC] : ["color", "fontSize", "w", "h", ...GENERIC];
}

function contentOf(e: Entry): string | undefined {
  if (!capsOf(e).includes("text")) return undefined;
  const own = styles[e.id]?.text;
  if (own !== undefined) return own;
  if (e.source !== undefined) return e.source;
  return e.visual.el.childElementCount === 0 ? (e.visual.el.textContent ?? "").slice(0, 2000) : undefined;
}

/** Writes the user's look overrides to the element. Idempotent: safe to call after every render. */
function applyStyle(e: Entry): void {
  const s = styles[e.id];
  const el = e.visual.el;
  const skip = DOM_SKIP[e.type] ?? [];
  const st = el.style;
  const caps = capsOf(e);
  const has = (k: StyleKey) => s?.[k] !== undefined && !skip.includes(k) && caps.includes(k);
  // opacity multiplies what the clip animates: remember the clip's own value, which is whatever it wrote last
  const cur = st.opacity;
  if (cur !== e.writtenOpacity) e.authoredOpacity = cur === "" ? undefined : Number(cur);
  if (!s) {
    e.writtenOpacity = undefined;
    return;
  }
  if (has("opacity")) {
    const next = String(Math.round((e.authoredOpacity ?? 1) * (s.opacity as number) * 1000) / 1000);
    if (st.opacity !== next) st.opacity = next;
    e.writtenOpacity = st.opacity;
  } else e.writtenOpacity = undefined;
  if (has("color")) st.color = s.color!;
  if (has("fontSize")) st.fontSize = `${s.fontSize}px`;
  if (has("weight")) st.fontWeight = String(s.weight);
  if (has("align")) st.textAlign = s.align!;
  applySurface(e, s, has);
  if (has("padX") || has("padY")) {
    if (has("padY")) {
      st.paddingTop = st.paddingBottom = `${s.padY}px`;
    }
    if (has("padX")) {
      st.paddingLeft = st.paddingRight = `${s.padX}px`;
    }
  }
  if (has("w")) st.width = `${s.w}px`;
  if (has("h")) st.height = `${s.h}px`;
  if (has("text") && (e.type === "custom" || e.type === "part") && el.childElementCount === 0 && el.textContent !== s.text) el.textContent = s.text!;
}

const SIDES = ["top", "right", "bottom", "left"] as const;
type Side = (typeof SIDES)[number];
const SVG_SHAPES = "rect,circle,ellipse,polygon,path";

/** The sides an element draws a border on, from its own style (empty = no border). */
function borderSides(el: Element): Side[] {
  const on = new Set<Side>();
  for (const [p, v] of declarations(el.getAttribute("style") ?? "")) {
    const m = /^border(?:-(top|right|bottom|left))?(?:-(width|style|color))?$/.exec(p);
    if (!m || /^(0(px)?|none)\b/.test(v)) continue;
    for (const side of m[1] ? [m[1] as Side] : SIDES) on.add(side);
  }
  return [...on];
}

const BORDER_PROP = /^border(?:-(top|right|bottom|left))?(?:-(width|style|color))?$/;

/**
 * Writes every border declaration of an element as per-side longhands. A browser drops the rest of a `var()`
 * shorthand (`border: var(--stroke) solid red`) as soon as one of its longhands is set over it.
 */
function expandBorders(el: Element): void {
  const decls = declarations(el.getAttribute("style") ?? "");
  let changed = false;
  const out = decls.flatMap(([p, v]): [string, string][] => {
    const m = BORDER_PROP.exec(p);
    if (!m || (m[1] && m[2])) return [[p, v]];
    const parts: Partial<Record<"width" | "style" | "color", string>> = {};
    if (m[2]) parts[m[2] as "width"] = v;
    else {
      for (const t of v.match(/(?:\((?:[^()]|\([^()]*\))*\)|[^\s()])+/g) ?? []) {
        if (/^(none|solid|dashed|dotted|double|groove|ridge|inset|outset|hidden)$/i.test(t)) parts.style = t;
        else if (/^([\d.]|thin$|medium$|thick$|calc\(|var\(--stroke)/i.test(t)) parts.width = t;
        else parts.color = t;
      }
    }
    changed = true;
    // a value with one entry per side (`border-width: 1px 2px`) is left to the browser
    if (Object.values(parts).some((x) => /\s/.test(x.replace(/\(.*\)/g, "")))) return [[p, v]];
    return (m[1] ? [m[1]] : [...SIDES]).flatMap((side) => Object.entries(parts).map(([k, x]): [string, string] => [`border-${side}-${k}`, x]));
  });
  if (changed) el.setAttribute("style", out.map(([p, v]) => `${p}: ${v};`).join(" "));
}

/** The boxes each element had before we styled them: our own writes must not add to them on the next pass. */
const boxes = new WeakMap<Element, { root: boolean; inner: { el: HTMLElement; sides: Side[] }[] }>();

/**
 * What the border, radius and background fields act on. A component that is a box itself takes them (and its inner
 * borders follow); a wrapper around boxes (a flow, a figure) passes them on to the boxes inside.
 */
function surfaces(el: HTMLElement) {
  let found = boxes.get(el);
  if (!found || found.inner.some((i) => !el.contains(i.el))) {
    const inner = Array.from(el.querySelectorAll<HTMLElement>("*"))
      .filter((c) => !c.hasAttribute("data-mo-dot"))
      .map((c) => ({ el: c, sides: borderSides(c) }))
      .filter((c) => c.sides.length);
    const root = !inner.length || borderSides(el).length > 0 || declarations(el.getAttribute("style") ?? "").some(([p]) => p.startsWith("background"));
    boxes.set(el, (found = { root, inner }));
  }
  return found;
}

/** Charts and drawings: their "border" is the outline of their shapes. */
function applySvgSurface(el: Element, s: StyleOverride, has: (k: StyleKey) => boolean): void {
  const shapes = el.matches(SVG_SHAPES) ? [el] : Array.from(el.querySelectorAll(SVG_SHAPES));
  for (const shape of shapes as SVGElement[]) {
    const st = shape.style;
    if (has("borderColor")) st.stroke = s.borderColor!;
    if (has("borderColor") && !has("borderWidth") && !shape.getAttribute("stroke")) st.strokeWidth = "2px";
    if (has("borderWidth")) st.strokeWidth = `${s.borderWidth}px`;
    if (has("borderStyle")) {
      if (s.borderStyle === "none") st.stroke = "none";
      else st.strokeDasharray = s.borderStyle === "dashed" ? "10 8" : s.borderStyle === "dotted" ? "2 6" : "none";
    }
    if (has("radius") && shape.localName === "rect") shape.setAttribute("rx", String(s.radius));
  }
}

function applySurface(e: Entry, s: StyleOverride, has: (k: StyleKey) => boolean): void {
  const el = e.visual.el;
  if (typeof SVGElement !== "undefined" && el instanceof SVGElement) {
    if (has("bg")) el.style.background = s.bg!;
    applySvgSurface(el, s, has);
    return;
  }
  const border = has("borderWidth") || has("borderColor") || has("borderStyle");
  if (!border && !has("bg") && !has("radius")) return;
  // the camera slot is a plain box
  const { root, inner } = e.type === "camera" ? { root: true, inner: [] } : surfaces(el);
  const only = has("borderSide") ? s.borderSide : undefined;
  for (const t of root ? [el] : inner.map((i) => i.el)) {
    const st = t.style;
    if (has("bg")) st.background = s.bg!;
    if (has("radius")) st.borderRadius = `${s.radius}px`;
    if (!border) continue;
    expandBorders(t);
    // an element with no border yet gets a visible one
    const bare = (has("borderColor") || has("borderStyle")) && !has("borderWidth") && (typeof getComputedStyle !== "function" || parseFloat(getComputedStyle(t).borderTopWidth || "0") === 0);
    const width = has("borderWidth") ? `${s.borderWidth}px` : bare ? "2px" : undefined;
    const line = has("borderStyle") ? s.borderStyle : has("borderWidth") ? (s.borderWidth ? "solid" : "none") : bare ? "solid" : undefined;
    const set = (prop: string, v: string) => (only ? [only] : SIDES).forEach((side) => st.setProperty(`border-${side}-${prop}`, v));
    if (width !== undefined) set("width", width);
    if (line !== undefined) set("style", line);
    if (has("borderColor")) set("color", s.borderColor!);
  }
  if (!root || !border) return;
  // inner borders (table rows, a window's title bar) keep their sides and take the new look
  for (const i of inner) {
    expandBorders(i.el);
    for (const side of i.sides) {
      if (only && side !== only) continue;
      if (has("borderWidth")) i.el.style.setProperty(`border-${side}-width`, `${s.borderWidth}px`);
      if (has("borderStyle")) i.el.style.setProperty(`border-${side}-style`, s.borderStyle!);
      if (has("borderColor")) i.el.style.setProperty(`border-${side}-color`, s.borderColor!);
    }
  }
}

/** The elements whose texts and colors belong to a component (the camera slot draws nothing of its own). */
const contentRoot = (e: Entry): Element | null => (e.type === "camera" || e.type === "media" ? null : e.visual.el);

/** Texts are listed for elements the clip draws itself; visuals have fields, and a single-text leaf has `content`. */
const hasTexts = (e: Entry) => (e.type === "custom" || e.type === "part") && !capsOf(e).includes("text");

/**
 * Writes the replaced texts and colors. A part is applied after its figure, so on the same node its own
 * replacement wins while the figure's other ones stay.
 */
function applyContent(): void {
  const colors = new Map<Element, Record<string, string>>();
  const texts = new Map<Text, string>();
  for (const e of entries) {
    const s = styles[e.id];
    const root = contentRoot(e);
    if (!s || !root) continue;
    if (s.colors) {
      for (const el of [root, ...Array.from(root.querySelectorAll("*"))]) colors.set(el, { ...colors.get(el), ...s.colors });
    }
    if (s.texts && hasTexts(e)) {
      textNodes(root).forEach((n, i) => {
        const v = s.texts![String(i)];
        if (v !== undefined) texts.set(n, v);
      });
    }
  }
  texts.forEach((v, n) => retext(n, v));
  colors.forEach((map, el) => recolor(el, map));
}

/**
 * Layer order: `props._order` lists ids back to front. Each listed id gets a z-index above every unlisted one.
 * A group's members share the group's slot (their own place in the order only sorts them inside it);
 * a part is only ordered against the other parts of its figure.
 */
function applyOrder(e: Entry): void {
  // the camera video is always drawn on top of the clip, so the camera has no layer
  if (e.type === "camera") return;
  // a figure's parts are ordered among themselves only, so the figure must be its own stacking context
  if (e.children?.length && e.visual.el.style.isolation !== (order.length ? "isolate" : "")) e.visual.el.style.isolation = order.length ? "isolate" : "";
  // the user's video or photo starts in front of what the clip draws, however late the clip adds it
  const unlisted = e.type === "media" ? "2000" : "";
  if (!order.length) {
    if (unlisted) e.visual.el.style.zIndex = unlisted;
    else if (e.visual.el.style.zIndex && e.zWritten) e.visual.el.style.zIndex = "";
    e.zWritten = false;
    return;
  }
  const own = order.indexOf(e.id);
  const slot = e.group && order.includes(e.group) ? order.indexOf(e.group) : own;
  let z = 0;
  if (e.parent) z = own >= 0 ? own + 1 : 0;
  else if (slot >= 0) z = (slot + 1) * 3000 + (own >= 0 ? own + 1 : 0);
  const el = e.visual.el;
  if (z === 0) {
    if (unlisted) el.style.zIndex = unlisted;
    else if (e.zWritten) el.style.zIndex = "";
    e.zWritten = false;
    return;
  }
  // z-index only works on positioned elements
  if (typeof getComputedStyle === "function" && getComputedStyle(el).position === "static" && !(typeof SVGElement !== "undefined" && el instanceof SVGElement)) el.style.position = "relative";
  if (el.style.zIndex !== String(z)) el.style.zIndex = String(z);
  e.zWritten = true;
}

/** Deleted by the user: listed in `_hidden`, a part of a deleted figure, or a link to a deleted end. */
function isRemoved(id: string): boolean {
  const e = entries.find((x) => x.id === id);
  if (!e || e.type === "camera") return false;
  if (hidden.has(id) || (e.parent && isRemoved(e.parent))) return true;
  return e.type === "link" && [e.from, e.to].some((end) => !!end && end !== id && isRemoved(end));
}

function applyRemoved(): void {
  if (!hidden.size) return;
  for (const e of entries) if (isRemoved(e.id)) e.visual.el.setAttribute("data-mo-removed", "");
}

const shown = (ids: string[]) => ids.filter((id) => !isRemoved(id));

type Rect = { x: number; y: number; w: number; h: number };

export function register(type: string, opts: Record<string, unknown>, v: Visual & { rect?: Rect }, forced?: { id: string; name: string; parent?: string }): Entry {
  const n = (counts[type] = (counts[type] ?? 0) + 1);
  const wanted = typeof opts?.name === "string" && clean(opts.name) ? clean(opts.name) : "";
  let id = forced?.id ?? (wanted || `${type}-${n}`);
  while (entries.some((e) => e.id === id)) id += "-2";
  const name = forced?.name ?? (wanted || `${type} ${n}`);
  const entry: Entry = { id, type, name, visual: v, dx: 0, dy: 0, scale: 1, margin: 0, base: null, applied: 1, parent: forced?.parent };
  entry.opts = opts;
  // the editable text: `text`, or the `code` of a code window
  if (typeof opts?.text === "string") entry.source = opts.text.slice(0, 2000);
  else if (type === "code" && typeof opts?.code === "string") entry.source = opts.code.slice(0, 2000);
  if (type === "link") {
    entry.from = byVisual.get((opts.from ?? {}) as object);
    entry.to = byVisual.get((opts.to ?? {}) as object);
  }
  if (opts?.bwe === true) entry.bwe = true;
  entries.push(entry);
  byVisual.set(v, id);
  v.el.setAttribute("data-mo-c", id);
  v.el.setAttribute("data-mo-type", type);
  if (type === "link") {
    applyStyle(entry);
    applyOrder(entry);
    return entry;
  }
  applyStyle(entry);
  // The authored box: blocks report it, other visuals are measured (offset* ignores transforms).
  entry.base = v.rect ? { ...v.rect } : measure(v.el);
  const off = layout[id];
  if (off) {
    entry.dx = off.dx;
    entry.dy = off.dy;
    entry.scale = off.scale ?? 1;
    entry.margin = off.margin ?? 0;
  }
  applyLayout(entry);
  applyOrder(entry);
  return entry;
}

/** The authored box of an element: `offset*` for HTML (not affected by our translate/scale), else its bounding box. */
function measure(el: Element): Rect {
  const h = el as HTMLElement;
  if (typeof h.offsetWidth === "number" && (h.offsetWidth > 0 || h.offsetHeight > 0)) return { x: h.offsetLeft, y: h.offsetTop, w: h.offsetWidth, h: h.offsetHeight };
  return rectOf(h) ?? { x: Number.isFinite(h.offsetLeft) ? h.offsetLeft : 0, y: Number.isFinite(h.offsetTop) ? h.offsetTop : 0, w: 0, h: 0 };
}

const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "LINK", "TEMPLATE", "NOSCRIPT"]);
// SVG children that draw nothing by themselves
const SVG_NO_DRAW = new Set(["defs", "style", "title", "desc", "lineargradient", "radialgradient", "pattern", "filter", "marker", "clippath", "mask", "symbol", "metadata", "script"]);
const MAX_PARTS = 60;

const drawable = (c: Element) => !SKIP_TAGS.has(c.tagName.toUpperCase()) && !SVG_NO_DRAW.has(c.localName.toLowerCase()) && !c.hasAttribute("data-mo-c") && !c.hasAttribute("data-mo-part");

/**
 * Registers an element the clip draws itself, right away and in setup order. Once the scene is built
 * (`splitFigures`, because children are often added after this call) an element with two or more
 * children, up to 60, becomes a figure: it stays the parent component and each child is a `part`.
 */
export function registerElement(el: HTMLElement, opts: { name?: unknown; parts?: boolean; bwe?: unknown } = {}, auto = false): void {
  if (el.hasAttribute("data-mo-c")) return;
  const explicit = typeof opts.name === "string" && clean(opts.name) ? clean(opts.name) : "";
  const attr = clean(el.getAttribute("data-name") ?? el.getAttribute("aria-label") ?? el.getAttribute("id") ?? "");
  const named = explicit || attr;
  const fig = register("custom", { name: named, bwe: opts.bwe }, { el, update() {} } as Visual);
  fig.auto = auto && !named;
  fig.splits = opts.parts !== false;
}

/**
 * The camera slot is a component with the id `camera`. Its authored box changes with the clip's camera keyframes,
 * so the runtime gives it the current one (`setCameraBase`) before every render; the user's offset, size multiplier
 * and edge margin are then applied on top, like for any component.
 */
export function registerCamera(el: HTMLElement, rect: Rect): void {
  register("camera", { name: "camera" }, { el, update() {}, rect: { ...rect } } as Visual & { rect?: Rect });
}

/** A video or photo of the user's: its box is the authored box, and the user's offset and size come on top. */
export function registerMedia(el: HTMLElement, m: { id: string; name: string; x: number; y: number; w: number; h: number }): void {
  register("media", {}, { el, update() {}, rect: { x: m.x, y: m.y, w: m.w, h: m.h } } as Visual & { rect?: Rect }, { id: m.id, name: m.name });
}

/** The box of a media component changed (the user resized it): place it again. */
export function setMediaBase(id: string, rect: Rect): void {
  const e = entries.find((x) => x.id === id && x.type === "media");
  if (e) e.base = { x: rect.x, y: rect.y, w: rect.w, h: rect.h };
}

const cameraEntry = (): Entry | undefined => entries.find((e) => e.type === "camera");

/** The camera's authored box now (from the keyframes); the placement is written by the next `reapplyLayout`. */
export function setCameraBase(rect: Rect): void {
  const e = cameraEntry();
  if (e) e.base = { ...rect };
}

/** An authored camera box with the user's offset, size multiplier and edge margin applied (no DOM change). */
export function placeCameraRect(rect: Rect): Rect {
  const e = cameraEntry();
  if (!e) return rect;
  const eff = effective({ ...e, base: { ...rect } });
  return eff ? { ...eff.box } : rect;
}

/** Where the camera element really is (null when the clip has no camera slot). */
export function cameraPlaced(): Rect | null {
  return cameraEntry()?.placed ?? null;
}

/** What the video drawn in the slot has to copy: the slot's resolved look. */
export function cameraLook(): { radius: number; borderWidth: number; borderColor: string; opacity: number } | null {
  const el = cameraEntry()?.visual.el;
  if (!el || typeof getComputedStyle !== "function") return null;
  const cs = getComputedStyle(el);
  return {
    radius: parseFloat(cs.borderTopLeftRadius) || 0,
    borderWidth: parseFloat(cs.borderTopWidth) || 0,
    borderColor: cs.borderTopColor,
    opacity: Number(cs.opacity) || 0,
  };
}

/** After `setup`: figures get their parts (the direct children that draw something). */
function splitFigures(): void {
  for (const fig of [...entries]) {
    if (fig.type !== "custom" || !fig.splits) continue;
    const el = fig.visual.el;
    const kids = el.querySelector("[data-mo-c]") ? [] : Array.from(el.children).filter(drawable);
    if (kids.length < 2 || kids.length > MAX_PARTS) continue;
    fig.children = kids.map((k, i) => register("part", {}, { el: k as HTMLElement, update() {} } as Visual, { id: `${fig.id}.part-${i + 1}`, name: `part ${i + 1}`, parent: fig.id }).id);
  }
}

/** Registers every top-level element of the root the clip drew itself and nobody registered. */
function detectCustom(): void {
  if (!rootEl) return;
  for (const el of Array.from(rootEl.children) as HTMLElement[]) {
    if (!drawable(el) || el.classList.contains("mo-camera") || el.querySelector("[data-mo-c]")) continue;
    // a backdrop would take every click on empty space
    const b = measure(el);
    if (b.w * b.h >= 0.9 * canvasW * canvasH) continue;
    registerElement(el, {}, true);
  }
}

/** Offset from the element's centre to its `transform-origin`, in its own px (CSS scale works around the origin). */
function centreMinusOrigin(el: HTMLElement): { x: number; y: number } {
  let raw = el.style?.getPropertyValue?.("transform-origin") || "";
  let box: { x: number; y: number; w: number; h: number } | null = null;
  const svgChild = typeof SVGElement !== "undefined" && el instanceof SVGElement && !(typeof SVGSVGElement !== "undefined" && el instanceof SVGSVGElement);
  let fill = false;
  try {
    const cs = getComputedStyle(el);
    if (!raw) raw = cs.transformOrigin || "";
    fill = (cs as CSSStyleDeclaration & { transformBox?: string }).transformBox === "fill-box";
  } catch {
    /* no computed style */
  }
  if (svgChild && typeof (el as unknown as SVGGraphicsElement).getBBox === "function") {
    try {
      const bb = (el as unknown as SVGGraphicsElement).getBBox();
      box = { x: bb.x, y: bb.y, w: bb.width, h: bb.height };
    } catch {
      box = null;
    }
  }
  const w = box ? box.w : el.offsetWidth || 0;
  const h = box ? box.h : el.offsetHeight || 0;
  const tok = raw.trim().split(/\s+/).filter(Boolean);
  if (!tok.length || (tok.length === 2 && tok[0] === "50%" && tok[1] === "50%") || (tok[0] === "center" && (tok.length === 1 || tok[1] === "center"))) {
    return box && !fill ? { x: box.x + w / 2, y: box.y + h / 2 } : { x: 0, y: 0 };
  }
  const one = (t: string | undefined, size: number): number => {
    if (t === undefined || t === "center") return size / 2;
    if (t === "left" || t === "top") return 0;
    if (t === "right" || t === "bottom") return size;
    if (t.endsWith("%")) return (parseFloat(t) / 100) * size;
    const n = parseFloat(t);
    return Number.isFinite(n) ? n : size / 2;
  };
  // `top left` and `left top` both occur, and a single keyword may be the vertical one
  if (tok.length === 1) tok.splice(0, 1, ...(tok[0] === "top" || tok[0] === "bottom" ? ["center", tok[0]] : [tok[0], "center"]));
  else if (tok[0] === "top" || tok[0] === "bottom") tok.reverse();
  const ox = one(tok[0], w);
  const oy = one(tok[1], h);
  // origin in the element's coordinate frame: svg children use the viewport (or the bbox with fill-box)
  const abs = box ? (fill ? { x: box.x + ox, y: box.y + oy } : { x: ox, y: oy }) : { x: ox, y: oy };
  const centre = box ? { x: box.x + w / 2, y: box.y + h / 2 } : { x: w / 2, y: h / 2 };
  return { x: centre.x - abs.x, y: centre.y - abs.y };
}

/** Effective placement: offset, then size multiplier around the centre, then keep `margin` px from the edges. */
function effective(e: Entry): { dx: number; dy: number; scale: number; box: Rect } | null {
  const b = e.base;
  if (!b) return null;
  let scale = e.scale;
  let dx = e.dx;
  let dy = e.dy;
  const m = e.parent ? 0 : e.margin;
  if (m > 0 && b.w > 0 && b.h > 0) {
    const fit = Math.min((canvasW - 2 * m) / (b.w * scale), (canvasH - 2 * m) / (b.h * scale));
    if (fit < 1) scale *= Math.max(0.05, fit);
    const cx = b.x + b.w / 2 + dx;
    const cy = b.y + b.h / 2 + dy;
    const sw = b.w * scale;
    const sh = b.h * scale;
    const left = Math.min(Math.max(cx - sw / 2, m), Math.max(m, canvasW - m - sw));
    const top = Math.min(Math.max(cy - sh / 2, m), Math.max(m, canvasH - m - sh));
    dx += left - (cx - sw / 2);
    dy += top - (cy - sh / 2);
  }
  const sw = b.w * scale;
  const sh = b.h * scale;
  const cx = b.x + b.w / 2 + dx;
  const cy = b.y + b.h / 2 + dy;
  return { dx, dy, scale, box: { x: cx - sw / 2, y: cy - sh / 2, w: sw, h: sh } };
}

type Placed = { dx: number; dy: number; scale: number; box: Rect };

/** How a group moves and scales its members: scale `s` around `c`, then translate by (tx, ty). */
interface GroupTransform {
  s: number;
  tx: number;
  ty: number;
  cx: number;
  cy: number;
}

const union = (rects: Rect[]): Rect | null => {
  if (!rects.length) return null;
  const x = Math.min(...rects.map((r) => r.x));
  const y = Math.min(...rects.map((r) => r.y));
  return { x, y, w: Math.max(...rects.map((r) => r.x + r.w)) - x, h: Math.max(...rects.map((r) => r.y + r.h)) - y };
};

const membersOf = (g: GroupEntry): Entry[] => g.members.map((id) => entries.find((x) => x.id === id)).filter((x): x is Entry => !!x && !!x.base);

/**
 * The group's own offset, size multiplier and margin act on the box that contains all its members
 * (each already placed by its own settings), with the same rules as a single component.
 */
function groupTransform(g: GroupEntry, placed: Placed[]): GroupTransform | null {
  const u = union(placed.map((p) => p.box));
  if (!u) return null;
  let s = g.scale;
  let tx = g.dx;
  let ty = g.dy;
  const m = g.margin;
  const cx = u.x + u.w / 2;
  const cy = u.y + u.h / 2;
  if (m > 0 && u.w > 0 && u.h > 0) {
    const fit = Math.min((canvasW - 2 * m) / (u.w * s), (canvasH - 2 * m) / (u.h * s));
    if (fit < 1) s *= Math.max(0.05, fit);
    const sw = u.w * s;
    const sh = u.h * s;
    const left = Math.min(Math.max(cx + tx - sw / 2, m), Math.max(m, canvasW - m - sw));
    const top = Math.min(Math.max(cy + ty - sh / 2, m), Math.max(m, canvasH - m - sh));
    tx += left - (cx + tx - sw / 2);
    ty += top - (cy + ty - sh / 2);
  }
  return { s, tx, ty, cx, cy };
}

function write(e: Entry, eff: Placed): void {
  const el = e.visual.el;
  e.applied = eff.scale;
  if (e.type === "camera") {
    // the slot is placed by its box (the video is cropped to it), not by a CSS transform
    const r = (n: number) => Math.round(n * 100) / 100;
    e.placed = { x: r(eff.box.x), y: r(eff.box.y), w: r(eff.box.w), h: r(eff.box.h) };
    const s = el.style;
    s.position = "absolute";
    s.left = `${e.placed.x}px`;
    s.top = `${e.placed.y}px`;
    s.width = `${e.placed.w}px`;
    s.height = `${e.placed.h}px`;
    return;
  }
  // CSS scale works around the transform-origin; keep the size multiplier around the centre
  let dx = eff.dx;
  let dy = eff.dy;
  if (eff.scale !== 1 && e.type !== "link") {
    const c = centreMinusOrigin(el);
    dx += c.x * (1 - eff.scale);
    dy += c.y * (1 - eff.scale);
  }
  const tr = dx || dy ? `${Math.round(dx * 100) / 100}px ${Math.round(dy * 100) / 100}px` : "";
  const sc = eff.scale !== 1 ? String(Math.round(eff.scale * 1000) / 1000) : "";
  if (el.style.translate !== tr) el.style.translate = tr;
  if (el.style.scale !== sc) el.style.scale = sc;
  // Blocks tell links where they are, so arrows follow a moved or resized block.
  const vr = (e.visual as Visual & { rect?: Rect }).rect;
  if (e.type === "block" && vr) Object.assign(vr, eff.box);
}

/** Where every member of a group ends up: its own placement, then the group's on top. */
function placeGroup(g: GroupEntry, ms: Entry[]): Placed[] {
  const placed = ms.map((m) => effective(m)!);
  const gt = groupTransform(g, placed);
  return placed.map((p) => {
    if (!gt) return p;
    const mx = p.box.x + p.box.w / 2;
    const my = p.box.y + p.box.h / 2;
    const ndx = p.dx + (gt.s - 1) * (mx - gt.cx) + gt.tx;
    const ndy = p.dy + (gt.s - 1) * (my - gt.cy) + gt.ty;
    const scale = p.scale * gt.s;
    const w = p.box.w * gt.s;
    const h = p.box.h * gt.s;
    const nx = gt.cx + gt.s * (mx - gt.cx) + gt.tx;
    const ny = gt.cy + gt.s * (my - gt.cy) + gt.ty;
    return { dx: ndx, dy: ndy, scale, box: { x: nx - w / 2, y: ny - h / 2, w, h } };
  });
}

function applyGroup(g: GroupEntry): void {
  const ms = membersOf(g);
  placeGroup(g, ms).forEach((p, i) => write(ms[i], p));
}

function applyLayout(e: Entry): void {
  const g = e.group ? groups.find((x) => x.id === e.group) : undefined;
  if (g) return applyGroup(g);
  const eff = effective(e);
  if (eff) write(e, eff);
}

const groupOf = (e: Entry): GroupEntry | undefined => (e.group ? groups.find((x) => x.id === e.group) : undefined);

/**
 * How far the clip's own CSS `transform` shifts an element sideways (`translateX(-50%)` and the like), which
 * its offsets do not include. Read after `setup`, before an animation writes anything.
 */
function transformShift(el: Element): number {
  const t = typeof getComputedStyle === "function" ? getComputedStyle(el).transform : "";
  const m = /^matrix(3d)?\((.+)\)$/.exec(t ?? "");
  return m ? finite(Number(m[2].split(",")[m[1] ? 12 : 4])) : 0;
}

/** Where the middle of a placed component is seen. */
const seenX = (e: Entry, p: Placed): number => p.box.x + p.box.w / 2 + (e.shift ?? 0) * p.scale;

/** `ComponentInfo.centerDx` of a component. Worked out from the authored boxes, so an entry animation does not move it. */
function centerDxOf(e: Entry): number | undefined {
  const b = e.base;
  if (!b || b.w <= 0) return undefined;
  const mid = canvasW / 2;
  const g = groupOf(e);
  if (e.parent) {
    // a part's offset is local to its figure: undo the figure's own placement
    const f = entries.find((x) => x.id === e.parent);
    if (!f?.base) return undefined;
    const fg = groupOf(f);
    const ms = fg ? membersOf(fg) : [];
    const p = fg ? placeGroup(fg, ms)[ms.indexOf(f)] : effective(f);
    if (!p) return undefined;
    // the part's box may be measured from the figure or from the canvas
    const from = (e.visual.el as HTMLElement).offsetParent === f.visual.el ? f.base.x : 0;
    const own = from + b.x + b.w / 2 + (e.shift ?? 0);
    return Math.round((mid - seenX(f, p)) / p.scale - (own - (f.base.x + f.base.w / 2)));
  }
  // in a group the member moves the group's box too, which moves the member: step towards the middle
  const ms = g ? membersOf(g) : [];
  const i = ms.indexOf(e);
  const step = Math.max(1, g?.scale ?? 1);
  let dx = e.dx;
  for (let n = 0; n < 60; n++) {
    const moved = { ...e, dx };
    const p = g ? placeGroup(g, ms.map((m) => (m === e ? moved : m)))[i] : effective(moved)!;
    // a margin may hold the box back: aim from where it was asked to be
    const off = mid - (g ? seenX(e, p) : b.x + b.w / 2 + dx + (e.shift ?? 0) * p.scale);
    if (Math.abs(off) < 0.1) break;
    dx += off / step;
  }
  return Math.round(dx);
}

/** The same for a group: the box around its placed members is moved to the middle. */
function groupCenterDx(g: GroupEntry): number | undefined {
  const u = union(
    membersOf(g).map((m) => {
      const p = effective(m)!;
      return { ...p.box, x: p.box.x + (m.shift ?? 0) * p.scale };
    }),
  );
  return u ? Math.round(canvasW / 2 - (u.x + u.w / 2)) : undefined;
}

/**
 * Builds the groups from `props._groups` once the scene has registered its visuals. Unknown members,
 * links, members already taken by another group and groups with fewer than two members are dropped.
 */
export function finalizeComponents(): void {
  groups = [];
  for (const e of entries) e.group = undefined;
  detectCustom();
  splitFigures();
  for (const e of entries) if (e.type === "custom" || e.type === "part") e.shift = transformShift(e.visual.el);
  applyRemoved();
  applyContent();
  const raw = rawGroups;
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
  for (const [id, v] of Object.entries(raw as Record<string, unknown>)) {
    const o = v as { name?: unknown; members?: unknown } | null;
    if (!o || typeof o !== "object" || !Array.isArray(o.members)) continue;
    if (entries.some((e) => e.id === id) || groups.some((g) => g.id === id)) continue;
    const members: string[] = [];
    for (const mid of o.members) {
      const e = typeof mid === "string" ? entries.find((x) => x.id === mid) : undefined;
      if (!e || e.type === "link" || e.type === "camera" || e.parent || e.group || members.includes(e.id)) continue;
      members.push(e.id);
    }
    if (members.length < 2) continue;
    const off = layout[id];
    const g: GroupEntry = {
      id,
      name: typeof o.name === "string" && clean(o.name) ? clean(o.name) : id,
      members,
      dx: off?.dx ?? 0,
      dy: off?.dy ?? 0,
      scale: off?.scale ?? 1,
      margin: off?.margin ?? 0,
    };
    for (const mid of members) entries.find((x) => x.id === mid)!.group = id;
    groups.push(g);
  }
  for (const g of groups) applyGroup(g);
}

/**
 * Writes every offset and size back to the elements. Called after each render: a clip that rewrites an
 * element's style (`style.cssText = …`) would otherwise wipe them. Also measures again the boxes that were
 * empty at setup.
 */
export function reapplyLayout(): void {
  if (!rootEl) return;
  for (const e of entries) {
    applyStyle(e);
    applyOrder(e);
  }
  applyContent();
  applyRemoved();
  for (const e of entries) {
    if (e.base && (e.base.w <= 0 || e.base.h <= 0) && e.type !== "block" && e.type !== "camera") {
      const b = measure(e.visual.el);
      if (b.w > 0 && b.h > 0) e.base = b;
    }
  }
  const done = new Set<string>();
  for (const g of groups) {
    applyGroup(g);
    g.members.forEach((m) => done.add(m));
  }
  // figures before their parts: the parts' offsets are relative to the figure
  for (const e of entries) if (!done.has(e.id) && !e.parent) applyLayout(e);
  for (const e of entries) if (!done.has(e.id) && e.parent) applyLayout(e);
}

/** Changes a component or a group live (drag, size and margin controls). Fields left out keep their value. */
export function nudge(id: string, patch: { dx?: number; dy?: number; scale?: number; margin?: number }): boolean {
  const g = groups.find((x) => x.id === id);
  const e = g ? undefined : entries.find((x) => x.id === id);
  const t = g ?? e;
  if (!t || e?.type === "link") return false;
  if (patch.dx !== undefined) t.dx = finite(patch.dx);
  if (patch.dy !== undefined) t.dy = finite(patch.dy);
  if (patch.scale !== undefined) t.scale = clampScale(patch.scale);
  if (patch.margin !== undefined) t.margin = clampMargin(patch.margin);
  if (g) applyGroup(g);
  else applyLayout(e!);
  return true;
}

function rectOf(el: HTMLElement): Rect | null {
  if (!rootEl) return null;
  const o = rootEl.getBoundingClientRect();
  const r = el.getBoundingClientRect();
  if (r.width >= 1 || r.height >= 1) return { x: Math.round(r.left - o.left), y: Math.round(r.top - o.top), w: Math.round(r.width), h: Math.round(r.height) };
  // an element with no box of its own (a container of absolutely placed children): the boxes of what is inside
  const inner: Rect[] = [];
  el.querySelectorAll("*").forEach((c) => {
    const b = c.getBoundingClientRect();
    if (b.width >= 1 || b.height >= 1) inner.push({ x: Math.round(b.left - o.left), y: Math.round(b.top - o.top), w: Math.round(b.width), h: Math.round(b.height) });
  });
  return union(inner);
}

export function rectOfComponent(id: string | null): Rect | null {
  const g = id ? groups.find((x) => x.id === id) : undefined;
  if (g) return union(shown(g.members).map((m) => rectOfComponent(m)).filter((r): r is Rect => !!r));
  const e = id ? entries.find((x) => x.id === id) : undefined;
  if (!e) return null;
  if (e.type === "link" && e.from && e.to) {
    const a = rectOfComponent(e.from);
    const b = rectOfComponent(e.to);
    if (a && b) {
      const x = Math.min(a.x, b.x);
      const y = Math.min(a.y, b.y);
      return { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y };
    }
    return null;
  }
  return rectOf(e.visual.el);
}

export function listComponents(): ComponentInfo[] {
  const list: ComponentInfo[] = entries.filter((e) => !isRemoved(e.id)).map((e) => ({
    id: e.id,
    type: e.type,
    name: e.name,
    text: clean(e.visual.el.textContent ?? ""),
    from: e.from,
    to: e.to,
    rect: rectOfComponent(e.id),
    dx: e.dx,
    dy: e.dy,
    scale: e.scale,
    margin: e.margin,
    centerDx: e.type === "link" ? undefined : centerDxOf(e),
    movable: e.type !== "link",
    group: e.group ?? e.parent,
    members: e.children ? shown(e.children) : undefined,
    auto: e.auto || undefined,
    bwe: e.bwe,
    local: e.parent ? true : undefined,
    parentScale: e.parent ? entries.find((x) => x.id === e.parent)?.applied ?? 1 : undefined,
    content: contentOf(e),
    caps: capsOf(e),
    style: { ...(styles[e.id] ?? {}) },
    colors: contentRoot(e) ? colorsOf(e.visual.el).map((from) => ({ from, value: styles[e.id]?.colors?.[from] ?? from })) : undefined,
    texts: hasTexts(e) ? textsOf(e.visual.el).map((t) => ({ ...t, value: styles[e.id]?.texts?.[t.key] ?? t.original })) : undefined,
    fields: FIELDS[e.type] ? fieldsOf(e.type, e.opts ?? {}, styles[e.id]?.data) : undefined,
  }));
  for (const g of groups) {
    const members = shown(g.members);
    if (!members.length) continue;
    list.push({
      id: g.id,
      type: "group",
      name: g.name,
      text: clean(members.map((m) => entries.find((x) => x.id === m)?.name ?? m).join(", ")),
      rect: rectOfComponent(g.id),
      dx: g.dx,
      dy: g.dy,
      scale: g.scale,
      margin: g.margin,
      centerDx: groupCenterDx(g),
      movable: true,
      members,
      caps: [],
      style: {},
    });
  }
  return list;
}

const SHAPES = new Set(["path", "line", "polyline", "polygon", "rect", "circle", "ellipse", "text", "tspan", "image", "use", "img", "svg", "canvas", "video", "input"]);
const CLEAR = /^(transparent|rgba\([^)]*,\s*0\))?$/;

/** A stroke that is dashed away entirely: the usual "draw on" animation before it starts. */
function undrawn(cs: CSSStyleDeclaration): boolean {
  const dash = parseFloat(cs.strokeDasharray);
  return dash > 0 && Math.abs(parseFloat(cs.strokeDashoffset) || 0) >= dash - 0.5 && (cs.fill === "none" || CLEAR.test(cs.fill ?? ""));
}

/**
 * Whether anything of `el` is on screen: it, or something inside it, draws (text, a shape, a background, a border)
 * with a box, and nothing up the tree hides it. `layout` is false where there is no layout engine (tests).
 */
function paints(el: Element, opacity: number, layout: boolean): boolean {
  const cs = getComputedStyle(el);
  if (cs.display === "none") return false;
  const own = cs.opacity !== "" && cs.opacity != null ? Number(cs.opacity) : Number(el.getAttribute("opacity") ?? 1);
  const left = opacity * (Number.isFinite(own) ? own : 1);
  if (left <= 0.05) return false;
  const tag = el.localName.toLowerCase();
  // `svg` itself draws nothing, its shapes do
  const shape = SHAPES.has(tag) && !(tag === "svg" && el.childElementCount > 0);
  const boxed = parseFloat(cs.borderTopWidth) > 0 || !CLEAR.test(cs.backgroundColor ?? "") || (!!cs.backgroundImage && cs.backgroundImage !== "none");
  const text = Array.from(el.childNodes).some((n) => n.nodeType === 3 && !!n.textContent?.trim());
  if ((shape || boxed || text) && cs.visibility !== "hidden" && !undrawn(cs)) {
    if (!layout) return true;
    const r = el.getBoundingClientRect();
    if (r.width >= 0.5 || r.height >= 0.5) return true;
  }
  return Array.from(el.children).some((c) => !SVG_NO_DRAW.has(c.localName.toLowerCase()) && !SKIP_TAGS.has(c.tagName.toUpperCase()) && paints(c, left, layout));
}

/** Ids of the components that are on screen now (the camera slot is not one of them: the clip does not draw it). */
export function visibleIds(): string[] {
  if (!rootEl) return [];
  const layout = rootEl.getBoundingClientRect().width > 0;
  const out: string[] = [];
  for (const e of entries) {
    if (e.type === "camera" || isRemoved(e.id)) continue;
    let opacity = 1;
    for (let p = e.visual.el.parentElement; p && p !== rootEl; p = p.parentElement) {
      const cs = getComputedStyle(p);
      opacity *= cs.display === "none" ? 0 : cs.opacity === "" ? 1 : Number(cs.opacity);
    }
    if (paints(e.visual.el, opacity, layout)) out.push(e.id);
  }
  return out;
}

/** Layout object to store in props: only non-zero offsets (components and groups). */
export function currentLayout(): Record<string, Offset> {
  const out: Record<string, Offset> = {};
  for (const e of [...entries, ...groups]) {
    if (!(e.dx || e.dy || e.scale !== 1 || e.margin)) continue;
    const o: Offset = { dx: e.dx, dy: e.dy };
    if (e.scale !== 1) o.scale = Math.round(e.scale * 1000) / 1000;
    if (e.margin) o.margin = e.margin;
    out[e.id] = o;
  }
  return out;
}

/** Highlights these components (a group id highlights all its members) and dims everything else. */
export function setFocus(ids: string | string[] | null): void {
  const list = ids == null ? [] : Array.isArray(ids) ? ids : [ids];
  focusIds = list.filter((id, i) => typeof id === "string" && list.indexOf(id) === i && (entries.some((e) => e.id === id) ? !isRemoved(id) : groups.some((g) => g.id === id && shown(g.members).length > 0)));
  applyFocus();
}

export function getFocus(): string[] {
  return focusIds;
}

/** One box per focused item (a group gives the box around its members). */
export function focusRects(): Rect[] {
  return focusIds.map((id) => rectOfComponent(id)).filter((r): r is Rect => !!r);
}

export function applyFocus(): void {
  if (!rootEl) return;
  const lit = new Set<string>();
  for (const id of focusIds) {
    const g = groups.find((x) => x.id === id);
    if (g) g.members.forEach((m) => lit.add(m));
    else lit.add(id);
  }
  // a focused figure lights its parts; the figure around a focused part stays undimmed (its filter would dim the part)
  const anc = new Set<string>();
  for (const e of entries) if (lit.has(e.id)) e.children?.forEach((c) => lit.add(c));
  for (const e of entries) if (lit.has(e.id) && e.parent) anc.add(e.parent);
  rootEl.classList.toggle("mo-dim", focusIds.length > 0);
  for (const e of entries) {
    e.visual.el.classList.toggle("mo-focus", lit.has(e.id));
    e.visual.el.classList.toggle("mo-anc", anc.has(e.id) && !lit.has(e.id));
  }
}

/** The topmost visible component at a canvas point. */
export function pickAt(x: number, y: number): string | null {
  const doc = rootEl?.ownerDocument;
  if (!doc) return null;
  for (const el of doc.elementsFromPoint(x, y)) {
    const c = (el as HTMLElement).closest?.("[data-mo-c]") as HTMLElement | null;
    if (!c) continue;
    if (Number(getComputedStyle(c).opacity) < 0.05) continue;
    return c.getAttribute("data-mo-c");
  }
  return null;
}
