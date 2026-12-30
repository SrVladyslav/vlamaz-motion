import { clamp01, ease, lerp } from "./ease";
import { lerpSlot, type SlotRect, type SlotState } from "./glide";

/**
 * How the camera moves inside a clip: zooms on the presenter's video, bigger layouts of the slot, and a slightly
 * different spot per clip. Pure functions: the runtime applies them (so the preview and the export agree), the host
 * decides them.
 */

/** "slot" = the clip's own slot; "spotlight" = the slot's shape, large and centred, the rest dimmed; "full" = the whole canvas. */
export type CameraLayout = "slot" | "spotlight" | "full";

/** "cut" = jump to the zoom; "quick" = punch to it in a quarter second; "ramp" = drift to it until the next beat. */
export type CameraMove = "cut" | "quick" | "ramp";

export interface CameraBeat {
  /** Seconds into the clip. */
  at: number;
  move: CameraMove;
  /** The zoom this beat ends at (1 = the video's own framing). */
  zoom: number;
  layout?: CameraLayout;
}

export interface CameraDirection {
  beats?: CameraBeat[];
  /** A number that picks a slightly different spot for the slot (clips next to each other get different ones). */
  wander?: number;
  /** "Static camera": no movement at all, the slot holds its starting place. */
  still?: boolean;
  /** Areas the slot must not move onto. */
  keepOut?: SlotRect[];
}

export const MAX_SHOT_ZOOM = 1.5;
export const QUICK_SECONDS = 0.25;
export const LAYOUT_SECONDS = 0.35;
const SPOTLIGHT_SIZE = 0.8;
export const SPOTLIGHT_DIM = 0.65;

const fin = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

const toRects = (v: unknown): SlotRect[] =>
  Array.isArray(v) ? v.filter((r): r is SlotRect => !!r && fin(r.x) && fin(r.y) && fin(r.w) && fin(r.h) && r.w > 0 && r.h > 0).slice(0, 50) : [];

/** A direction from untrusted data (the host's message); null when it asks for nothing. */
export function toDirection(v: unknown): CameraDirection | null {
  const o = v as CameraDirection | null;
  if (!o || typeof o !== "object") return null;
  const out: CameraDirection = {};
  if (Array.isArray(o.beats)) {
    const beats = o.beats
      .filter((b) => !!b && fin(b.at) && fin(b.zoom))
      .slice(0, 500)
      .map((b): CameraBeat => ({
        at: Math.max(0, b.at),
        move: b.move === "quick" || b.move === "ramp" ? b.move : "cut",
        zoom: Math.min(MAX_SHOT_ZOOM, Math.max(1, b.zoom)),
        layout: b.layout === "spotlight" || b.layout === "full" ? b.layout : "slot",
      }))
      .sort((a, b) => a.at - b.at);
    if (beats.length) out.beats = beats;
  }
  if (fin(o.wander)) out.wander = Math.abs(Math.round(o.wander));
  if (o.still === true) out.still = true;
  const keepOut = toRects(o.keepOut);
  if (keepOut.length) out.keepOut = keepOut;
  return out.beats || out.wander !== undefined || out.still ? out : null;
}

const indexAt = (beats: CameraBeat[], t: number) => {
  let i = -1;
  while (i + 1 < beats.length && beats[i + 1].at <= t + 1e-9) i++;
  return i;
};

/** The zoom at `t`: what the last beat asks for, coming from where the one before it left off. */
export function zoomAt(beats: CameraBeat[] | undefined, t: number, duration: number): number {
  if (!beats?.length) return 1;
  const i = indexAt(beats, t);
  if (i < 0) return 1;
  // where each beat actually got to: a punch cut short by the next beat leaves off part way
  let from = 1;
  let zoom = 1;
  for (let k = 0; k <= i; k++) {
    const b = beats[k];
    const end = k < i ? beats[k + 1].at : t;
    const next = k + 1 < beats.length ? beats[k + 1].at : duration;
    const span = b.move === "quick" ? QUICK_SECONDS : b.move === "ramp" ? Math.max(0.01, next - b.at) : 0;
    const p = span > 0 ? clamp01((end - b.at) / span) : 1;
    zoom = lerp(from, b.zoom, b.move === "quick" ? ease.out(p) : p);
    from = zoom;
  }
  return Math.round(zoom * 10000) / 10000;
}

/** The slot in one layout, given its own state. */
export function layoutState(own: SlotState, layout: CameraLayout, W: number, H: number): SlotState {
  if (layout === "full") return { rect: { x: 0, y: 0, w: W, h: H }, look: { ...own.look, radius: 0, borderWidth: 0 } };
  if (layout === "spotlight") {
    const k = Math.min((W * SPOTLIGHT_SIZE) / own.rect.w, (H * SPOTLIGHT_SIZE) / own.rect.h);
    const w = own.rect.w * k;
    const h = own.rect.h * k;
    return { rect: { x: (W - w) / 2, y: (H - h) / 2, w, h }, look: own.look };
  }
  return own;
}

/** The slot at `t` with the beats' layouts applied, and how dark the rest of the canvas is (0..1). */
export function shotState(own: SlotState, beats: CameraBeat[] | undefined, t: number, W: number, H: number): { state: SlotState; dim: number } {
  if (!beats?.length) return { state: own, dim: 0 };
  const i = indexAt(beats, t);
  const layout: CameraLayout = i >= 0 ? beats[i].layout ?? "slot" : "slot";
  // the change to this layout: it started at the first beat of the run of beats that share it
  let first = i;
  while (first > 0 && (beats[first - 1].layout ?? "slot") === layout) first--;
  const before: CameraLayout = first > 0 ? beats[first - 1].layout ?? "slot" : "slot";
  // a clip that opens in a layout is in it from its first frame
  const since = first >= 0 && beats[first].at > 0 ? t - beats[first].at : Infinity;
  const k = before === layout ? 1 : ease.inOut(clamp01(since / LAYOUT_SECONDS));
  const state = k >= 1 ? layoutState(own, layout, W, H) : lerpSlot(layoutState(own, before, W, H), layoutState(own, layout, W, H), k);
  const dimOf = (l: CameraLayout) => (l === "spotlight" ? 1 : 0);
  return { state, dim: lerp(dimOf(before), dimOf(layout), k) };
}

/** A move and resize of the slot, relative to where it is. */
export interface Wander {
  dx: number;
  dy: number;
  scale: number;
}

export const NO_WANDER: Wander = { dx: 0, dy: 0, scale: 1 };

export function applyWander(r: SlotRect, w: Wander): SlotRect {
  const width = r.w * w.scale;
  const height = r.h * w.scale;
  return { x: r.x + w.dx + (r.w - width) / 2, y: r.y + w.dy + (r.h - height) / 2, w: width, h: height };
}

const overlap = (a: SlotRect, b: SlotRect) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

// [direction x, direction y, distance as a share of the shorter canvas side, size]
const SPOTS: [number, number, number, number][] = [
  [1, 0, 0.045, 1.04], [-1, -1, 0.03, 0.96], [0, 1, 0.04, 1.05], [-1, 0, 0.05, 0.97],
  [1, -1, 0.035, 1.03], [0, -1, 0.045, 0.95], [-1, 1, 0.03, 1.05], [1, 1, 0.035, 0.97],
  [1, 0, 0.022, 1.0], [-1, 0, 0.022, 1.02], [0, -1, 0.022, 0.98], [0, 1, 0.022, 1.0],
];

/**
 * A slightly different place for the slot that is free: inside the canvas margins, off the `keepOut` areas, and
 * covering no more of what the clip draws than the slot's own place does. When none is, the slot shrinks a little
 * inside its own box, which covers nothing new.
 */
export function wanderFor(own: SlotRect, variant: number, drawn: SlotRect[], keepOut: SlotRect[], W: number, H: number): Wander {
  const unit = Math.min(W, H);
  const margin = unit * 0.02;
  const covered = (r: SlotRect) => drawn.reduce((sum, d) => sum + overlap(r, d), 0);
  const banned = (r: SlotRect) => keepOut.reduce((sum, d) => sum + overlap(r, d), 0);
  const already = covered(own);
  // a slot that starts at an edge may stay as close to it as it was
  const low = (v: number) => Math.min(margin, v);
  const inside = (r: SlotRect) =>
    r.x >= low(own.x) - 0.5 && r.y >= low(own.y) - 0.5 && r.x + r.w <= Math.max(W - margin, own.x + own.w) + 0.5 && r.y + r.h <= Math.max(H - margin, own.y + own.h) + 0.5;
  for (let i = 0; i < SPOTS.length; i++) {
    const [sx, sy, far, scale] = SPOTS[(variant * 5 + i) % SPOTS.length];
    const w: Wander = { dx: Math.round(sx * far * unit), dy: Math.round(sy * far * unit), scale };
    const r = applyWander(own, w);
    if (inside(r) && covered(r) <= already + 1 && banned(r) <= banned(own) + 1) return w;
  }
  return { dx: 0, dy: 0, scale: variant % 2 ? 0.95 : 0.92 };
}
