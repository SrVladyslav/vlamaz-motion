import { CANVAS, type Aspect, type BanArea, type ComponentInfo } from "./types";

/** Banned areas: parts of the canvas the generated clip must leave empty. Pure functions, no UI. */

export interface PxRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The smallest side of an area, as a fraction of the canvas. */
export const MIN_BAN = 0.05;

/** The sides a drag moves: any of n, s, e, w (a corner is two of them). */
export type BanHandle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export const newBanArea = (id: string, n = 0): BanArea => {
  // each new one a step further, so it does not hide the one before
  const off = (n % 5) * 0.04;
  return { id, x: 0.35 + off, y: 0.35 + off, w: 0.3, h: 0.3 };
};

export function moveArea(a: BanArea, dx: number, dy: number): BanArea {
  return { ...a, x: clamp(a.x + dx, 0, 1 - a.w), y: clamp(a.y + dy, 0, 1 - a.h) };
}

export function resizeArea(a: BanArea, handle: BanHandle, dx: number, dy: number): BanArea {
  let left = a.x;
  let top = a.y;
  let right = a.x + a.w;
  let bottom = a.y + a.h;
  if (handle.includes("w")) left = clamp(left + dx, 0, right - MIN_BAN);
  if (handle.includes("e")) right = clamp(right + dx, left + MIN_BAN, 1);
  if (handle.includes("n")) top = clamp(top + dy, 0, bottom - MIN_BAN);
  if (handle.includes("s")) bottom = clamp(bottom + dy, top + MIN_BAN, 1);
  return { ...a, x: left, y: top, w: right - left, h: bottom - top };
}

export function banRects(areas: BanArea[] | undefined, aspect: Aspect): PxRect[] {
  const { w, h } = CANVAS[aspect];
  return (areas ?? []).map((a) => ({ x: Math.round(a.x * w), y: Math.round(a.y * h), w: Math.round(a.w * w), h: Math.round(a.h * h) }));
}

/** Boxes that only touch (or graze by a few px) do not count. */
const TOLERANCE = 4;

const overlaps = (a: PxRect, b: PxRect) =>
  Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > TOLERANCE && Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > TOLERANCE;

const box = (r: PxRect) => `x=${Math.round(r.x)}, y=${Math.round(r.y)}, ${Math.round(r.w)}x${Math.round(r.h)}`;

/**
 * What lies on a banned area, one message per component (or camera keyframe). A figure with parts is judged by its
 * parts (its wrapper is often the whole canvas); links and groups are judged by what they join or hold.
 */
export function bannedOverlaps(components: ComponentInfo[], camera: (PxRect & { p: number })[] | null | undefined, areas: PxRect[]): string[] {
  const found = new Map<string, string>();
  for (const c of components) {
    if (found.has(c.id) || !c.rect || c.type === "group" || c.type === "link" || c.type === "camera" || c.members?.length) continue;
    const area = areas.find((a) => overlaps(c.rect!, a));
    if (area) found.set(c.id, `"${c.name}" (${box(c.rect)}) lies on the banned area ${box(area)}: move or shrink it so it stays outside.`);
  }
  for (const k of camera ?? []) {
    const area = areas.find((a) => overlaps(k, a));
    if (area) {
      found.set("camera", `The camera keyframe at p=${k.p} (${box(k)}) lies on the banned area ${box(area)}: put the camera slot outside it.`);
      break;
    }
  }
  return [...found.values()];
}
