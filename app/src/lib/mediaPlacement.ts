/** Where the user's videos and photos sit in a clip. Pure functions. */
import type { LibraryItem, MediaPlacement } from "./types";

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The smallest a side can be dragged to, canvas px. */
export const MIN_SIDE = 20;
/** The longest a clip may be (see `setClipDuration`). */
const MAX_CLIP = 600;

const r2 = (n: number) => Math.round(n * 100) / 100;

/** A new drop: the picture's own proportions, at most half the canvas each way, centred on the pointer. */
export function defaultBox(item: Pick<LibraryItem, "width" | "height">, W: number, H: number, point: { x: number; y: number }): Box {
  const nw = item.width || W / 2;
  const nh = item.height || (nw * 9) / 16;
  const k = Math.min(1, W / 2 / nw, H / 2 / nh);
  const w = Math.round(nw * k);
  const h = Math.round(nh * k);
  const cx = Math.max(0, Math.min(W, point.x));
  const cy = Math.max(0, Math.min(H, point.y));
  return { x: Math.round(cx - w / 2), y: Math.round(cy - h / 2), w, h };
}

export type Handle = "n" | "s" | "e" | "w" | "ne" | "nw" | "se" | "sw";
export const HANDLES: Handle[] = ["nw", "n", "ne", "e", "se", "s", "sw", "w"];

/**
 * A box after dragging one of its handles by (dx, dy): the opposite side or corner stays where it is.
 * A side handle stretches one way. A corner keeps the proportions when `keepRatio`, following the axis dragged furthest.
 */
export function resizeBox(box: Box, handle: Handle, dx: number, dy: number, keepRatio: boolean): Box {
  const sx = handle.includes("e") ? 1 : handle.includes("w") ? -1 : 0;
  const sy = handle.includes("s") ? 1 : handle.includes("n") ? -1 : 0;
  let w = Math.max(MIN_SIDE, box.w + sx * dx);
  let h = Math.max(MIN_SIDE, box.h + sy * dy);
  if (keepRatio && sx && sy) {
    const kw = (box.w + sx * dx) / box.w;
    const kh = (box.h + sy * dy) / box.h;
    const k = Math.max(Math.abs(kw - 1) > Math.abs(kh - 1) ? kw : kh, MIN_SIDE / box.w, MIN_SIDE / box.h);
    w = box.w * k;
    h = box.h * k;
  }
  return { x: r2(sx < 0 ? box.x + box.w - w : box.x), y: r2(sy < 0 ? box.y + box.h - h : box.y), w: r2(w), h: r2(h) };
}

/**
 * The box to store so that what is on screen goes from `shown` to `next`. `base` is the stored box; the two differ
 * by the user's move and size multiplier, which the clip applies around the centre.
 */
export function baseAfterResize(base: Box, shown: Box, next: Box): Box {
  const w = next.w / (shown.w / base.w || 1);
  const h = next.h / (shown.h / base.h || 1);
  const cx = base.x + base.w / 2 + (next.x + next.w / 2 - (shown.x + shown.w / 2));
  const cy = base.y + base.h / 2 + (next.y + next.h / 2 - (shown.y + shown.h / 2));
  return { x: r2(cx - w / 2), y: r2(cy - h / 2), w: r2(w), h: r2(h) };
}

/** The clip length that fits the whole video, or null when the clip already does (or the length is unknown). */
export function lengthToFit(item: Pick<LibraryItem, "durationSec" | "media">, clipSec: number): number | null {
  if (item.media === "image" || !(item.durationSec > clipSec + 0.05)) return null;
  const want = Math.min(MAX_CLIP, Math.ceil(item.durationSec * 10 - 1e-6) / 10);
  return want > clipSec ? want : null;
}

/** The placements one half of a cut clip shows: its seconds `start`..`end`, in the half's own time. */
export function sliceMedia(list: MediaPlacement[] | undefined, start: number, end: number, duration: number): MediaPlacement[] | undefined {
  if (!list) return undefined;
  return list.flatMap((m) => {
    const until = m.until ?? duration;
    if (m.at >= end - 0.001 || until <= start + 0.001) return [];
    const at = r2(Math.max(0, m.at - start));
    const from = r2((m.from ?? 0) + Math.max(0, start - m.at));
    return [{ ...m, at, from: from || undefined, until: m.until === undefined || m.until >= end - 0.001 ? undefined : r2(m.until - start) }];
  });
}
