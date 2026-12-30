/**
 * The background music lane: blocks of music files on the timeline, their levels (keyframes), fades and crossfades,
 * the mix the preview and the export play, and "Adapt volume". Pure: every edit returns new blocks.
 */
import { SAMPLE_RATE } from "./sound/schema";
import { limit, type VoiceActivity } from "./sound/render";
import type { Pcm } from "./sound/synth";
import type { Fade, LibraryItem, MusicBlock, VolumeKey } from "./types";

export const MIN_DB = -60;
export const MAX_DB = 12;
export const MIN_LENGTH = 0.2;
export const MIN_SPEED = 0.5;
export const MAX_SPEED = 2;
/** Two keyframes are never closer than this. */
const KEY_APART = 0.05;

const clamp = (x: number, min: number, max: number) => Math.max(min, Math.min(max, x));
export const clampDb = (db: number) => clamp(Math.round(db * 10) / 10, MIN_DB, MAX_DB);
export const dbToGain = (db: number) => (db <= MIN_DB ? 0 : 10 ** (db / 20));
export const endOf = (b: MusicBlock) => b.start + b.length;
/** The second of the file heard `t` seconds into the block, and back. */
export const fileAt = (b: MusicBlock, t: number) => b.offset + t * b.speed;
export const timeOf = (b: MusicBlock, at: number) => (at - b.offset) / b.speed;
const fileEnd = (b: MusicBlock) => fileAt(b, b.length);
/** Blocks with the same key play the same decoded samples. */
export const soundKey = (b: MusicBlock) => `${b.itemId}@${b.speed}`;
export const musicEnd = (blocks: MusicBlock[]) => blocks.reduce((m, b) => Math.max(m, endOf(b)), 0);

/** Where a level sits in a block, 0 (bottom) to 1 (top). Curved, so the levels around 0 dB have more room. */
export const dbToPos = (db: number) => ((clamp(db, MIN_DB, MAX_DB) - MIN_DB) / (MAX_DB - MIN_DB)) ** 2;
export const posToDb = (pos: number) => clampDb(MIN_DB + Math.sqrt(clamp(pos, 0, 1)) * (MAX_DB - MIN_DB));

export const NO_FADE: Fade = { seconds: 0, points: [] };

export const FADE_PRESETS = {
  linear: [],
  smooth: [[0.25, 0.146], [0.5, 0.5], [0.75, 0.854]],
  exponential: [[0.25, 0.045], [0.5, 0.17], [0.75, 0.44]],
  logarithmic: [[0.25, 0.56], [0.5, 0.83], [0.75, 0.955]],
} satisfies Record<string, [number, number][]>;

export const newBlock = (id: string, itemId: string, start: number, length: number): MusicBlock => ({
  id,
  itemId,
  start: Math.max(0, start),
  offset: 0,
  length: Math.max(MIN_LENGTH, length),
  speed: 1,
  gainDb: -12,
  muted: false,
  fadeIn: NO_FADE,
  fadeOut: NO_FADE,
  keys: [],
});

// ------------------------------------------------------------ fades

/** Gain 0..1 at `x` (0..1 of the fade, from its silent end): a smooth curve through the points that never overshoots. */
export function fadeShape(points: [number, number][], x: number): number {
  if (x <= 0) return 0;
  if (x >= 1) return 1;
  const p: [number, number][] = [[0, 0], ...points, [1, 1]];
  let i = 0;
  while (i < p.length - 2 && x > p[i + 1][0]) i++;
  const slope = (k: number) => (p[k + 1][1] - p[k][1]) / Math.max(1e-6, p[k + 1][0] - p[k][0]);
  // Fritsch–Carlson tangents: flat at a turning point, the harmonic mean elsewhere
  const tangent = (k: number) => {
    if (k === 0) return slope(0);
    if (k === p.length - 1) return slope(k - 1);
    const a = slope(k - 1);
    const b = slope(k);
    return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
  };
  const h = Math.max(1e-6, p[i + 1][0] - p[i][0]);
  const t = clamp((x - p[i][0]) / h, 0, 1);
  const t2 = t * t;
  const t3 = t2 * t;
  const y = (2 * t3 - 3 * t2 + 1) * p[i][1] + (t3 - 2 * t2 + t) * h * tangent(i) + (-2 * t3 + 3 * t2) * p[i + 1][1] + (t3 - t2) * h * tangent(i + 1);
  return clamp(y, 0, 1);
}

/** How long the block overlaps the one before it (`head`) and the one after it (`tail`). */
export function crossfades(blocks: MusicBlock[], b: MusicBlock): { head: number; tail: number } {
  let head = 0;
  let tail = 0;
  for (const o of blocks) {
    if (o.id === b.id) continue;
    if (o.start < b.start && endOf(o) > b.start) head = Math.max(head, Math.min(endOf(o), endOf(b)) - b.start);
    else if (o.start > b.start && o.start < endOf(b)) tail = Math.max(tail, endOf(b) - o.start);
  }
  return { head, tail };
}

/** The fades and crossfades of a block at `t` seconds into it, as a gain. A crossfade takes the fade's place. */
export function envelopeAt(b: MusicBlock, x: { head: number; tail: number }, t: number): number {
  let g = 1;
  // equal power: the two add up to the same loudness all the way
  if (x.head > 0) g *= t < x.head ? Math.sin((t / x.head) * (Math.PI / 2)) : 1;
  else if (b.fadeIn.seconds > 0) g *= fadeShape(b.fadeIn.points, t / b.fadeIn.seconds);
  const left = b.length - t;
  if (x.tail > 0) g *= left < x.tail ? Math.sin((left / x.tail) * (Math.PI / 2)) : 1;
  else if (b.fadeOut.seconds > 0) g *= fadeShape(b.fadeOut.points, left / b.fadeOut.seconds);
  return Math.max(0, g);
}

// ------------------------------------------------------------ keyframes

/** The level at `at` seconds into the file: smooth from each keyframe to the next, held outside them. */
export function levelAt(b: MusicBlock, at: number): number {
  const k = b.keys;
  if (!k.length) return b.gainDb;
  if (at <= k[0].at) return k[0].db;
  for (let i = 1; i < k.length; i++) {
    if (at > k[i].at) continue;
    const x = (at - k[i - 1].at) / Math.max(1e-6, k[i].at - k[i - 1].at);
    return k[i - 1].db + (k[i].db - k[i - 1].db) * ((1 - Math.cos(Math.PI * x)) / 2);
  }
  return k[k.length - 1].db;
}

const sorted = (keys: VolumeKey[]) => [...keys].sort((a, b) => a.at - b.at);

/**
 * A new keyframe at `at` (file seconds). Without a level it takes that of the keyframe before it (the block's volume
 * when there is none), so what was set up to here stays. Returns the block and the keyframe's index.
 */
export function addKey(b: MusicBlock, at: number, db?: number): { block: MusicBlock; index: number } {
  const t = clamp(at, b.offset, fileEnd(b));
  const near = b.keys.findIndex((k) => Math.abs(k.at - t) < KEY_APART);
  if (near >= 0) return { block: db === undefined ? b : moveKey(b, near, b.keys[near].at, db), index: near };
  const before = [...b.keys].reverse().find((k) => k.at < t);
  const level = clampDb(db ?? before?.db ?? b.gainDb);
  const keys = sorted([...b.keys, { at: t, db: level }]);
  return { block: { ...b, keys }, index: keys.findIndex((k) => k.at === t) };
}

/** Moves a keyframe in time (never past its neighbours) and in level. */
export function moveKey(b: MusicBlock, index: number, at: number, db: number): MusicBlock {
  if (!b.keys[index]) return b;
  const min = Math.max(b.offset, index > 0 ? b.keys[index - 1].at + KEY_APART : -Infinity);
  const max = Math.min(fileEnd(b), index < b.keys.length - 1 ? b.keys[index + 1].at - KEY_APART : Infinity);
  const next = { at: max < min ? b.keys[index].at : clamp(at, min, max), db: clampDb(db) };
  return { ...b, keys: b.keys.map((k, i) => (i === index ? next : k)) };
}

/** Removing the last keyframe leaves its level as the block's volume. */
export function removeKey(b: MusicBlock, index: number): MusicBlock {
  const keys = b.keys.filter((_, i) => i !== index);
  return { ...b, keys, ...(b.keys.length === 1 && index === 0 ? { gainDb: b.keys[0].db } : {}) };
}

export const clearKeys = (b: MusicBlock): MusicBlock => ({ ...b, keys: [], gainDb: loudestDb(b) });

/** The keyframes inside the part of the file the block plays. */
export const keysInside = (b: MusicBlock) => b.keys.map((k, index) => ({ ...k, index })).filter((k) => k.at >= b.offset - 1e-6 && k.at <= fileEnd(b) + 1e-6);

export const loudestDb = (b: MusicBlock) => (b.keys.length ? Math.max(...b.keys.map((k) => k.db)) : b.gainDb);

/** The general volume: the loudest point goes to `db` and every keyframe moves by the same amount. */
export function setVolume(b: MusicBlock, db: number): MusicBlock {
  if (!b.keys.length) return { ...b, gainDb: clampDb(db) };
  const top = loudestDb(b);
  const low = Math.min(...b.keys.map((k) => k.db));
  // stop before any keyframe would leave the range, so the shape is kept
  const by = clamp(db - top, MIN_DB - low, MAX_DB - top);
  return { ...b, gainDb: clampDb(b.gainDb + by), keys: b.keys.map((k) => ({ ...k, db: clampDb(k.db + by) })) };
}

// ------------------------------------------------------------ placing

/** A block may overlap a neighbour (they crossfade), but not sit inside one, and no three may sound at once. */
export function fits(blocks: MusicBlock[], b: MusicBlock): boolean {
  if (b.start < -1e-6) return false;
  const others = blocks.filter((o) => o.id !== b.id);
  const e = 1e-6;
  const inside = (a: MusicBlock, c: MusicBlock) => a.start >= c.start - e && endOf(a) <= endOf(c) + e;
  if (others.some((o) => inside(b, o) || inside(o, b))) return false;
  const near = others.filter((o) => o.start < endOf(b) - e && endOf(o) > b.start + e);
  return !near.some((o, i) => near.slice(i + 1).some((p) => Math.max(o.start, p.start) < Math.min(endOf(o), endOf(p)) - e));
}

/** `start`, moved onto the end or the start of a neighbour when it is within `within` seconds of it. */
export function snap(blocks: MusicBlock[], b: MusicBlock, start: number, within: number): number {
  let best = start;
  let dist = within;
  const at = [0, ...blocks.filter((o) => o.id !== b.id).flatMap((o) => [endOf(o), o.start - b.length])];
  for (const s of at) {
    if (s >= 0 && Math.abs(s - start) <= dist) {
      best = s;
      dist = Math.abs(s - start);
    }
  }
  return best;
}

/** Puts a new block at its start, or after the last one when it does not fit there. */
export function place(blocks: MusicBlock[], b: MusicBlock): MusicBlock[] {
  return [...blocks, fits(blocks, b) ? b : { ...b, start: musicEnd(blocks) }];
}

/** `next` in the place of the block with its id, unless it does not fit there. */
export const replace = (blocks: MusicBlock[], next: MusicBlock): MusicBlock[] => (fits(blocks, next) ? blocks.map((b) => (b.id === next.id ? next : b)) : blocks);

/** Drags an edge by `by` seconds. The file's start and end stop it. */
export function trim(b: MusicBlock, edge: "start" | "end", by: number, fileSeconds: number): MusicBlock {
  if (edge === "start") {
    const d = clamp(by, Math.max(-b.offset / b.speed, -b.start), b.length - MIN_LENGTH);
    return fitFades({ ...b, start: b.start + d, offset: b.offset + d * b.speed, length: b.length - d });
  }
  const max = fileSeconds > 0 ? (fileSeconds - b.offset) / b.speed : Infinity;
  return fitFades({ ...b, length: clamp(b.length + by, MIN_LENGTH, Math.max(MIN_LENGTH, max)) });
}

/** Drags an edge by `by` seconds and changes the speed: the same stretch of the file, in less or more time. */
export function stretch(b: MusicBlock, edge: "start" | "end", by: number): MusicBlock {
  const span = b.length * b.speed;
  const end = endOf(b);
  const wanted = Math.max(MIN_LENGTH, b.length + (edge === "end" ? by : -by));
  let speed = Math.round(clamp(span / wanted, MIN_SPEED, MAX_SPEED) * 100) / 100;
  // the left edge cannot pass the start of the video
  if (edge === "start" && span / speed > end) speed = Math.min(MAX_SPEED, Math.ceil((span / end) * 100) / 100);
  const length = span / speed;
  return fitFades({ ...b, speed, length, start: edge === "start" ? Math.max(0, end - length) : b.start });
}

/** The speed typed in: the block keeps its start and gets as long as its stretch of the file then lasts. */
export const setSpeed = (b: MusicBlock, speed: number): MusicBlock => stretch(b, "end", (b.length * b.speed) / clamp(speed, MIN_SPEED, MAX_SPEED) - b.length);

export function setFade(b: MusicBlock, side: "fadeIn" | "fadeOut", patch: Partial<Fade>): MusicBlock {
  const fade = { ...b[side], ...patch };
  const other = b[side === "fadeIn" ? "fadeOut" : "fadeIn"].seconds;
  return { ...b, [side]: { ...fade, seconds: clamp(fade.seconds, 0, Math.max(0, b.length - other)) } };
}

function fitFades(b: MusicBlock): MusicBlock {
  const fadeIn = { ...b.fadeIn, seconds: Math.min(b.fadeIn.seconds, b.length) };
  return { ...b, fadeIn, fadeOut: { ...b.fadeOut, seconds: Math.min(b.fadeOut.seconds, b.length - fadeIn.seconds) } };
}

/** Cuts a block at `time` of the timeline into two. Null when the cut would leave a piece too short. */
export function split(blocks: MusicBlock[], id: string, time: number, rightId: string): MusicBlock[] | null {
  const b = blocks.find((x) => x.id === id);
  if (!b) return null;
  const local = time - b.start;
  if (local < MIN_LENGTH || b.length - local < MIN_LENGTH) return null;
  const cut = fileAt(b, local);
  const level = clampDb(levelAt(b, cut));
  // a keyframe on each side of the cut keeps the level there
  const keys = (side: VolumeKey[]) => (b.keys.length ? sorted([...side.filter((k) => Math.abs(k.at - cut) >= KEY_APART), { at: cut, db: level }]) : []);
  const left = fitFades({ ...b, length: local, fadeOut: NO_FADE, keys: keys(b.keys.filter((k) => k.at < cut)) });
  const right = fitFades({ ...b, id: rightId, start: time, offset: cut, length: b.length - local, fadeIn: NO_FADE, keys: keys(b.keys.filter((k) => k.at > cut)) });
  return blocks.flatMap((x) => (x.id === id ? [left, right] : [x]));
}

// ------------------------------------------------------------ the mix

/** Samples between two readings of the level curves (about 1 ms). */
const STEP = 64;

/** All blocks as one stereo track of `seconds` from the project's time zero. */
export function mixMusic(blocks: MusicBlock[], pcmOf: (block: MusicBlock) => Pcm | null, seconds: number): Pcm {
  const length = Math.max(1, Math.round(seconds * SAMPLE_RATE));
  const l = new Float32Array(length);
  const r = new Float32Array(length);
  for (const b of blocks) {
    // already at the block's speed
    const src = b.muted ? null : pcmOf(b);
    if (!src) continue;
    const x = crossfades(blocks, b);
    const gainAt = (i: number) => {
      const t = i / SAMPLE_RATE;
      return dbToGain(levelAt(b, fileAt(b, t))) * envelopeAt(b, x, t);
    };
    const to = Math.round(b.start * SAMPLE_RATE);
    const from = Math.round((b.offset / b.speed) * SAMPLE_RATE);
    const count = Math.min(Math.round(b.length * SAMPLE_RATE), length - to, src.l.length - from);
    for (let s = 0; s < count; s += STEP) {
      const n = Math.min(STEP, count - s);
      const g0 = gainAt(s);
      const g1 = gainAt(s + n);
      for (let i = 0; i < n; i++) {
        const g = g0 + ((g1 - g0) * i) / n;
        l[to + s + i] += src.l[from + s + i] * g;
        r[to + s + i] += src.r[from + s + i] * g;
      }
    }
  }
  for (let i = 0; i < length; i++) {
    l[i] = limit(l[i]);
    r[i] = limit(r[i]);
  }
  return { l, r };
}

/** The loudest sample of each of `count` slices of a file, for drawing it. */
export function peaksOf(pcm: Pcm, perSecond: number): number[] {
  const size = Math.max(1, Math.round(SAMPLE_RATE / perSecond));
  const out: number[] = [];
  for (let at = 0; at < pcm.l.length; at += size) {
    let peak = 0;
    for (let i = at; i < Math.min(at + size, pcm.l.length); i += 4) peak = Math.max(peak, Math.abs(pcm.l[i]), Math.abs(pcm.r[i]));
    out.push(peak);
  }
  return out;
}

// ------------------------------------------------------------ Adapt volume

/** Loudness units the music sits under the voice while it speaks, and how much it comes up in pauses. */
export const UNDER_VOICE_LU = 18;
export const PAUSE_LIFT_DB = 9;
/** Seconds: the music starts going down before the words, goes back up slowly, and ignores short breaths. */
const DOWN = 0.3;
const UP = 0.8;
const PAUSE = 1.2;

/** The loudness of several stretches together: their energies averaged over their lengths. */
export function combineLufs(parts: { lufs: number; seconds: number }[]): number | null {
  // -70 is silence to the meter
  const heard = parts.filter((p) => p.lufs > -69 && p.seconds > 0);
  const total = heard.reduce((n, p) => n + p.seconds, 0);
  return total ? 10 * Math.log10(heard.reduce((n, p) => n + 10 ** (p.lufs / 10) * p.seconds, 0) / total) : null;
}

export function adaptLevels(voiceLufs: number, musicLufs: number): { under: number; open: number } {
  const under = clampDb(voiceLufs - UNDER_VOICE_LU - musicLufs);
  return { under, open: clampDb(under + PAUSE_LIFT_DB) };
}

/** The stretches of the block (seconds into it) with speech, joined over short pauses. */
export function speechIn(b: MusicBlock, voice: VoiceActivity): [number, number][] {
  const out: [number, number][] = [];
  for (let i = Math.floor(b.start / voice.step); i < voice.speaking.length && i * voice.step < endOf(b); i++) {
    if (!voice.speaking[i]) continue;
    const a = Math.max(0, i * voice.step - b.start);
    const z = Math.min(b.length, (i + 1) * voice.step - b.start);
    if (z <= a) continue;
    const last = out[out.length - 1];
    if (last && a - last[1] < PAUSE) last[1] = z;
    else out.push([a, z]);
  }
  return out;
}

/** The keyframes that keep the block under the voice. Null when nobody speaks during it. */
export function adaptKeys(b: MusicBlock, voice: VoiceActivity, level: { under: number; open: number }): VolumeKey[] | null {
  const speech = speechIn(b, voice);
  if (!speech.length) return null;
  const keys: VolumeKey[] = [];
  const add = (local: number, db: number) => keys.push({ at: fileAt(b, local), db });
  for (const [a, z] of speech) {
    if (a > DOWN) {
      add(a - DOWN, level.open);
      add(a, level.under);
    } else add(0, level.under);
    if (z + UP < b.length) {
      add(z, level.under);
      add(z + UP, level.open);
    } else add(b.length, level.under);
  }
  return keys;
}

// ------------------------------------------------------------ reading a project

const num = (v: unknown, fallback: number, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) ? clamp(v, min, max) : fallback);

function normalizeFade(f: unknown, max: number): Fade {
  const raw = (f ?? {}) as Partial<Fade>;
  const points = (Array.isArray(raw.points) ? raw.points : [])
    .filter((p): p is [number, number] => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]))
    .map((p): [number, number] => [clamp(p[0], 0, 1), clamp(p[1], 0, 1)])
    .sort((a, b) => a[0] - b[0])
    .slice(0, 32);
  return { seconds: num(raw.seconds, 0, 0, max), points };
}

/** Music blocks as read from a project file, which may be damaged or written by someone else. */
export function normalizeMusic(raw: unknown, library: LibraryItem[]): MusicBlock[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const DAY = 24 * 3600;
  return raw.flatMap((b) => {
    if (!b || typeof b.id !== "string" || typeof b.itemId !== "string") return [];
    // a shared track is not in the project's library: it is checked when it is played
    const own = library.find((i) => i.id === b.itemId);
    if (own && own.kind !== "music") return [];
    const length = num(b.length, 0, 0, DAY);
    if (length < MIN_LENGTH) return [];
    const keys = (Array.isArray(b.keys) ? b.keys : [])
      .filter((k: VolumeKey) => k && Number.isFinite(k.at) && Number.isFinite(k.db))
      .map((k: VolumeKey) => ({ at: clamp(k.at, 0, DAY), db: clampDb(k.db) }));
    return [{ id: b.id, itemId: b.itemId, start: num(b.start, 0, 0, DAY), offset: num(b.offset, 0, 0, DAY), length, speed: num(b.speed, 1, MIN_SPEED, MAX_SPEED), gainDb: num(b.gainDb, -12, MIN_DB, MAX_DB), muted: b.muted === true, fadeIn: normalizeFade(b.fadeIn, length), fadeOut: normalizeFade(b.fadeOut, length), keys: sorted(keys) }];
  });
}
