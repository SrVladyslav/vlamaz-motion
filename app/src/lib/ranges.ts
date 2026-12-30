/**
 * Range bars: stretches of the timeline drawn on the clips, from which sounds or animations are changed. A bar is
 * anchored like a sound region (a clip and the seconds into it); here they are also seen as timeline seconds.
 */
import { clipStarts, locate, totalDuration, type Timed } from "./timeline";
import type { SoundRegion } from "./sound/schema";
import type { RangeBar, RangeRef } from "./types";

/** A drag that ends this close to a boundary means the boundary; a cut bar's leftover this short is dropped. */
export const SNAP = 0.25;
export const MIN_RANGE = 0.5;

type Clips = (Timed & { id: string })[];
export interface Times {
  start: number;
  end: number;
}

/** A bar as timeline seconds, clamped to the timeline. Null when its clip is gone. */
export function barTimes(clips: Clips, bar: Pick<RangeBar, "clipId" | "local" | "duration">): Times | null {
  const i = clips.findIndex((c) => c.id === bar.clipId);
  if (i < 0) return null;
  const total = totalDuration(clips);
  const start = Math.max(0, Math.min(clipStarts(clips)[i] + bar.local, total - MIN_RANGE));
  return { start, end: Math.min(total, start + bar.duration) };
}

/** Where a stretch of the timeline is anchored. */
export function anchorTimes(clips: Clips, { start, end }: Times): Pick<RangeBar, "clipId" | "local" | "duration"> | null {
  const at = locate(clips, start);
  return at && { clipId: clips[at.index].id, local: at.local, duration: end - start };
}

/** What an edge snaps to: the clip boundaries and the edges of the other bars. */
export function snapPoints(clips: Clips, others: RangeBar[]): number[] {
  return [
    ...clipStarts(clips),
    totalDuration(clips),
    ...others.flatMap((b) => {
      const t = barTimes(clips, b);
      return t ? [t.start, t.end] : [];
    }),
  ];
}

export function snap(t: number, points: number[]): number {
  let best = t;
  let gap = SNAP;
  for (const p of points) {
    const d = Math.abs(p - t);
    if (d <= gap) {
      best = p;
      gap = d;
    }
  }
  return best;
}

/** The range a drag draws from `anchor` to `pointer`: snapped, inside the timeline and never shorter than `MIN_RANGE`. */
export function dragTimes(anchor: number, pointer: number, points: number[], total: number): Times {
  const at = (t: number) => snap(Math.max(0, Math.min(t, total)), points);
  const a = at(anchor);
  const b = at(pointer);
  let start = Math.min(a, b);
  let end = Math.max(a, b);
  if (end - start < MIN_RANGE) {
    if (pointer < anchor) start = Math.max(0, end - MIN_RANGE);
    end = Math.min(total, start + MIN_RANGE);
    start = Math.max(0, end - MIN_RANGE);
  }
  return { start, end };
}

/** One handle dragged to `pointer`; the other edge stays and the two never cross. */
export function edgeTimes(times: Times, edge: "start" | "end", pointer: number, points: number[], total: number): Times {
  const t = snap(Math.max(0, Math.min(pointer, total)), points);
  return edge === "start"
    ? { start: Math.max(0, Math.min(t, times.end - MIN_RANGE)), end: times.end }
    : { start: times.start, end: Math.min(total, Math.max(t, times.start + MIN_RANGE)) };
}

/** A bar nothing lasting hangs on: it goes away on Esc or when another is drawn. Bars with sounds stay. */
export const isDraft = (bar: RangeBar): boolean => !bar.audioId;

/** The bars after the change asked from `id` was applied: its job is done, unless it also holds sounds. */
export const afterApply = (bars: RangeBar[], id: string): RangeBar[] => bars.filter((b) => b.id !== id || !isDraft(b));

/** The stretch a history entry was made from: kept on it, or (older versions) read from its note "2.0–5.5 s: …". */
export function historyRange(entry: { note: string; range?: RangeRef }): RangeRef | null {
  // zero seconds: a cut left it to the other half
  if (entry.range) return entry.range.duration > 0 ? entry.range : null;
  const m = /^(\d+(?:\.\d+)?)–(\d+(?:\.\d+)?) s: ([\s\S]*)$/.exec(entry.note);
  return m && Number(m[2]) > Number(m[1]) ? { local: Number(m[1]), duration: Number(m[2]) - Number(m[1]), prompt: m[3] } : null;
}

/** Older projects kept a bar for every applied animation change: those without sounds are dropped. */
export const withoutAppliedBars = (bars: (RangeBar & { anim?: unknown })[]): RangeBar[] => bars.filter((b) => !b.anim || b.audioId).map(({ anim: _anim, ...b }) => b);

/** Older projects: every "Customize effects" bar that was used becomes a range bar. */
export function barsFromRegions(bars: RangeBar[], regions: SoundRegion[] | undefined): RangeBar[] {
  const known = new Set(bars.map((b) => b.audioId));
  const added = (regions ?? [])
    .filter((r) => !known.has(r.id) && (r.prompt || r.applied?.length))
    .map((r): RangeBar => ({ id: r.id, clipId: r.clipId, local: r.local, duration: r.duration, audioId: r.id }));
  return added.length ? [...bars, ...added] : bars;
}
