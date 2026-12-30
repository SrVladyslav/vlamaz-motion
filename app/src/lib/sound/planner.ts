/**
 * Events in, sound cues out. Pure and predictable: a meaning always sounds the same (one sound, one level, one pitch),
 * whatever else is on the timeline. Times become sample positions once, here.
 */
import type { SoundProfile } from "./profiles";
import { SAMPLE_RATE, soundName, type CueOverride, type SoundAsset, type SoundCue, type SoundName, type SoundSettings, type TimelineEvent } from "./schema";

/** Events of one kind closer than this are one sound. */
export const GROUP_GAP = 0.1;
/** Events of a rhythm group, or items of a repeated run, closer than this are one sound: the ear cannot tell them apart. */
const RHYTHM_GAP = 0.035;
export const MAX_PAN = 0.6;

export interface PlanInput {
  events: TimelineEvent[];
  assets: SoundAsset[];
  settings: SoundSettings;
  profile: SoundProfile;
  overrides: Record<string, CueOverride>;
  /** Seconds. */
  duration: number;
  /** Where each clip starts, for locked cues whose event is gone. */
  clipStarts: Record<string, number>;
}

export interface SkippedCue {
  id: string;
  reason: string;
}

export interface SoundPlan {
  cues: SoundCue[];
  skipped: SkippedCue[];
  warnings: SkippedCue[];
  /** Edits whose event is gone. They are kept until the user discards them. */
  detached: string[];
}

const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** Where a source starts on the timeline so that its peak lands on `time`, and how much of it is skipped before 0. */
export function placeOnPeak(time: number, peakTime: number, trimStart = 0): { startSample: number; sourceOffset: number } {
  let startSample = Math.round((time - (peakTime - trimStart)) * SAMPLE_RATE);
  let sourceOffset = trimStart;
  if (startSample < 0) {
    sourceOffset += -startSample / SAMPLE_RATE;
    startSample = 0;
  }
  return { startSample, sourceOffset };
}

interface Candidate {
  event: TimelineEvent;
  override: CueOverride;
  /** Kept whatever happens: placed or locked by the user. */
  fixed: boolean;
}

/** Makes one event of each burst: the loudest and most important of them, at the first one's moment. */
function group(events: Candidate[], skipped: SkippedCue[]): Candidate[] {
  const out: Candidate[] = [];
  const open = new Map<string, { head: Candidate; last: number; size: number }>();
  for (const c of events) {
    const e = c.event;
    if (c.fixed) {
      out.push(c);
      continue;
    }
    const key = e.series ?? (e.rhythm ? `rhythm:${e.clipId}:${e.groupId}` : e.type);
    const gap = e.series || e.rhythm ? RHYTHM_GAP : GROUP_GAP;
    const run = open.get(key);
    if (run && e.time - run.last <= gap) {
      run.last = e.time;
      run.size++;
      const head = run.head.event;
      run.head.event = { ...head, priority: Math.max(head.priority, e.priority), intensity: Math.min(1, Math.max(head.intensity, e.intensity) + (run.size === 2 ? 0.1 : 0)) };
      skipped.push({ id: e.id, reason: `grouped with ${head.id}` });
      continue;
    }
    open.set(key, { head: c, last: e.time, size: 1 });
    out.push(c);
  }
  return out;
}

/** The sound of a meaning: the one the profile names, else the user's first upload of it, else the built-in one. */
export function soundFor(name: SoundName, profile: SoundProfile, assets: SoundAsset[]): SoundAsset | undefined {
  const pinned = profile.sounds[name].sound;
  const named = pinned ? assets.find((a) => a.id === pinned || a.file === pinned) : undefined;
  if (named) return named;
  const own = assets.filter((a) => a.source !== "synth" && a.auto !== false && a.category === name).sort((a, b) => (a.file ?? a.id).localeCompare(b.file ?? b.id));
  return own[0] ?? assets.find((a) => a.source === "synth" && a.category === name);
}

/** A sound by id. Old built-in ids (`synth:pop:2`) name the sound that replaced them. */
function findAsset(id: string, byId: Map<string, SoundAsset>): SoundAsset | undefined {
  const found = byId.get(id);
  if (found || !id.startsWith("synth:")) return found;
  return byId.get(`synth:${soundName(id.split(":")[1])}`);
}

export function planSound(input: PlanInput): SoundPlan {
  const { settings, profile, overrides, duration } = input;
  const skipped: SkippedCue[] = [];
  const warnings: SkippedCue[] = [];
  const byId = new Map(input.assets.map((a) => [a.id, a]));

  const ids = new Set(input.events.map((e) => e.id));
  const events = [...input.events];
  // a locked cue stays when its source goes
  for (const [id, o] of Object.entries(overrides)) {
    const s = o.snapshot;
    if (ids.has(id) || !o.locked || o.deleted || !s) continue;
    const start = s.clipId ? input.clipStarts[s.clipId] : undefined;
    events.push({ id, source: "manual", clipId: start === undefined ? null : s.clipId, type: soundName(s.type) ?? "appear", time: start === undefined ? s.time : start + s.local, duration: 0, intensity: 1, priority: 10 });
  }

  const candidates: Candidate[] = [];
  for (const event of events.sort((a, b) => a.time - b.time || a.id.localeCompare(b.id))) {
    // what was said about the whole run, then about this item
    const override = event.series ? { ...overrides[event.series], ...overrides[event.id] } : (overrides[event.id] ?? {});
    // what the user asked for is never thinned out
    const fixed = event.source === "manual" || event.source === "custom" || !!override.locked;
    const drop = (reason: string) => skipped.push({ id: event.id, reason });
    if (override.deleted) drop("deleted");
    else if (!fixed && profile.sounds[event.type].off && !override.assetId && !event.assetId) drop(`${event.type} is off in the sound profile`);
    else if (!fixed && event.source === "voice" && !settings.punchline) drop("punchline accents are off");
    else if (!fixed && event.source === "camera" && !settings.cameraSounds) drop("camera sounds are off");
    else if (!fixed && event.intensity <= 0) drop("intensity 0");
    else if (event.time < 0 || event.time >= duration) drop("outside the timeline");
    else candidates.push({ event, override, fixed });
  }

  const built = group(candidates, skipped).map((c) => {
    const { event, override } = c;
    const snapshot = override.locked ? override.snapshot : undefined;
    const wanted = override.assetId ?? snapshot?.assetId ?? event.assetId;
    let asset = wanted ? findAsset(wanted, byId) : undefined;
    if (wanted && !asset) warnings.push({ id: event.id, reason: `sound ${wanted} is missing: the ${event.type} sound stands in` });
    asset ??= soundFor(event.type, profile, input.assets);
    if (!asset) {
      skipped.push({ id: event.id, reason: `no sound for ${event.type}` });
      return null;
    }
    // a sound keeps its own level wherever it is used; an upload of no known kind takes the event's
    const rule = profile.sounds[asset.auto === false ? event.type : asset.category];
    const gainDb = (snapshot?.gainDb ?? rule.gainDb + asset.gainDb) + (override.gainDb ?? 0);
    const pan = clamp(override.pan ?? snapshot?.pan ?? (event.x === undefined ? 0 : (event.x - 0.5) * 2 * profile.pan), -MAX_PAN, MAX_PAN);
    const time = event.time + (override.offset ?? 0);
    const trimStart = clamp(override.trimStart ?? 0, 0, Math.max(0, asset.duration - 0.01));
    const { startSample, sourceOffset } = placeOnPeak(time, asset.peakTime, trimStart);
    const sourceEnd = asset.duration - Math.max(0, override.trimEnd ?? 0);
    const length = Math.min(sourceEnd - sourceOffset, duration - startSample / SAMPLE_RATE);
    if (length <= 0.001) {
      skipped.push({ id: event.id, reason: "nothing left to play after trimming" });
      return null;
    }
    const cue: SoundCue = {
      id: event.id,
      source: event.source,
      clipId: event.clipId,
      type: event.type,
      assetId: asset.id,
      category: asset.auto === false ? event.type : asset.category,
      bus: rule.bus,
      time,
      startSample,
      sourceOffset,
      duration: length,
      gainDb,
      pan,
      priority: event.priority,
      label: event.label ?? asset.name,
      component: event.component,
      muted: !!override.muted,
      locked: !!override.locked,
      edited: Object.keys(override).length > 0,
      orphaned: !!override.locked && !ids.has(event.id) && !!override.snapshot,
      ...(event.series && { series: event.series, seriesSize: input.events.filter((e) => e.series === event.series).length }),
    };
    return { cue, fixed: c.fixed, rhythm: !!event.rhythm };
  });

  // conflicts: the user's cues first, then by priority, then by time and id
  const order = built
    .filter((x): x is NonNullable<typeof x> => !!x)
    .sort((a, b) => Number(b.fixed) - Number(a.fixed) || b.cue.priority - a.cue.priority || a.cue.time - b.cue.time || a.cue.id.localeCompare(b.cue.id));
  const kept: SoundCue[] = [];
  const span = (c: SoundCue) => [c.startSample / SAMPLE_RATE, c.startSample / SAMPLE_RATE + c.duration] as const;
  for (const { cue, fixed, rhythm } of order) {
    // the items of a run are all heard: they are one thing happening
    if (!fixed && !cue.muted && !cue.series) {
      const audible = kept.filter((k) => !k.muted);
      // and count as one sound for the others
      const runs = new Set<string>();
      const heard = audible.filter((k) => !k.series || (!runs.has(k.series) && !!runs.add(k.series)));
      if (!rhythm && heard.some((k) => k.category === cue.category && Math.abs(k.time - cue.time) < profile.sounds[cue.category].cooldownMs / 1000)) {
        skipped.push({ id: cue.id, reason: "cooldown" });
        continue;
      }
      const [from, to] = span(cue);
      // the busiest moment inside this cue is at its start or where another one starts
      const points = [from, ...heard.map((k) => span(k)[0]).filter((t) => t > from && t < to)];
      if (points.some((t) => heard.filter((k) => span(k)[0] <= t && t < span(k)[1]).length >= profile.maxOverlap)) {
        skipped.push({ id: cue.id, reason: `more than ${profile.maxOverlap} sounds at once` });
        continue;
      }
    }
    kept.push(cue);
  }

  // each item of a run stops where the next one starts, so a fast run stays clean
  const bySeries = new Map<string, SoundCue[]>();
  for (const c of kept) if (c.series) bySeries.set(c.series, [...(bySeries.get(c.series) ?? []), c]);
  for (const list of bySeries.values()) {
    list.sort((a, b) => a.startSample - b.startSample);
    for (let i = 0; i + 1 < list.length; i++) list[i].duration = Math.min(list[i].duration, Math.max(0.02, (list[i + 1].startSample - list[i].startSample) / SAMPLE_RATE));
    for (const c of list) ids.add(c.series!);
  }

  const detached = Object.entries(overrides)
    .filter(([id, o]) => !ids.has(id) && !o.locked && !o.deleted)
    .map(([id]) => id);
  return { cues: kept.sort((a, b) => a.time - b.time || a.id.localeCompare(b.id)), skipped, warnings, detached };
}
