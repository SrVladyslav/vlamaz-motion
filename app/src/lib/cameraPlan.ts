import type { PxRect } from "./banned";
import type { SlotRule } from "./cameraStyle";
import { CANVAS, type Aspect, type CameraPlan } from "./types";

/**
 * Variety in where the camera slot is: before a clip is generated it is given a path of its own (a spot, a size and a
 * slow drift), so its graphics are laid out around it. Pure (the random numbers are passed in).
 */

/** Spots as shares of the free space: [x, y], 0 = left/top edge, 1 = right/bottom. */
const SPOTS: Record<Aspect, [number, number][]> = {
  "16:9": [[1, 1], [0, 1], [1, 0], [0, 0], [1, 0.5], [0, 0.5]],
  "9:16": [[0.5, 1], [1, 1], [0, 1], [0.5, 0], [1, 0], [0, 0]],
  "1:1": [[1, 1], [0, 1], [1, 0], [0, 0], [0.5, 1]],
};

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

const overlaps = (a: PxRect, b: PxRect) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

/** The box that holds both ends of a path (what the clip's content has to stay out of). */
export function sweptArea(plan: CameraPlan): PxRect {
  const x = Math.min(plan.from.x, plan.to.x);
  const y = Math.min(plan.from.y, plan.to.y);
  return { x, y, w: Math.max(plan.from.x + plan.from.w, plan.to.x + plan.to.w) - x, h: Math.max(plan.from.y + plan.from.h, plan.to.y + plan.to.h) - y };
}

/** Whether a stored path still fits the project's format and the slot's shape. */
export function planFits(plan: CameraPlan | undefined, aspect: Aspect, slot: SlotRule, banned: PxRect[] = []): plan is CameraPlan {
  if (!plan || plan.aspect !== aspect) return false;
  if ([plan.from, plan.to].some((r) => Math.abs(r.w / r.h - slot.ratio) > slot.ratio * 0.03)) return false;
  return !banned.some((b) => overlaps(sweptArea(plan), b));
}

/**
 * A path in a spot other than `previousSpot` (the neighbouring clip's), inside the margins and off the banned areas.
 * Null when nothing fits: the model then places the slot itself.
 */
export function planCamera(aspect: Aspect, slot: SlotRule, banned: PxRect[] = [], previousSpot?: number, rng: () => number = Math.random): CameraPlan | null {
  const { w: W, h: H } = CANVAS[aspect];
  const unit = Math.min(W, H);
  const margin = Math.round(unit * 0.045);
  const spots = SPOTS[aspect];
  const order = spots.map((_, i) => ({ i, key: rng() })).sort((a, b) => a.key - b.key).map((x) => x.i).filter((i) => i !== previousSpot);
  const widest = Math.min(slot.maxWidth, W - 2 * margin, (H - 2 * margin) * slot.ratio);
  const wanted = clamp(slot.width * (0.85 + rng() * 0.35), slot.minWidth, widest);
  // smaller sizes are tried when banned areas leave no room
  for (const width of [wanted, Math.max(slot.minWidth, slot.width * 0.75), slot.minWidth]) {
    for (const spot of order) {
      const [fx, fy] = spots[spot];
      const box = (w: number, dx = 0, dy = 0): PxRect => {
        const bw = Math.round(w);
        const bh = Math.round(w / slot.ratio);
        return { x: Math.round(clamp(margin + fx * (W - 2 * margin - bw) + dx, margin, W - margin - bw)), y: Math.round(clamp(margin + fy * (H - 2 * margin - bh) + dy, margin, H - margin - bh)), w: bw, h: bh };
      };
      const from = box(width);
      // a slow drift towards the middle, a touch bigger or smaller
      const drift = unit * 0.025;
      const sideways = fx !== 0.5 && (fy === 0.5 || rng() < 0.5);
      const to = box(clamp(width * (rng() < 0.5 ? 1.05 : 0.95), slot.minWidth, widest), sideways ? (fx < 0.5 ? drift : -drift) : 0, sideways ? 0 : fy < 0.5 ? drift : -drift);
      const plan: CameraPlan = { aspect, spot, from, to };
      if (!banned.some((b) => overlaps(sweptArea(plan), b))) return plan;
    }
  }
  return null;
}
