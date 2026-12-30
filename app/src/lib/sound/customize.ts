/**
 * "Customize effects": the user marks a stretch of the timeline and says in plain words what should change there. The
 * model gets the clip's scripts and code, the window and the sounds in it, and answers what to add, change or remove.
 * Its reply is untrusted: checked and capped here. The result is saved on the bar as the window's sounds.
 */
import { extractJson } from "../clip";
import { clipStarts } from "../timeline";
import type { Clip, LibraryItem } from "../types";
import { eventId } from "./events";
import { SOUNDS, soundName, type DirectedCue, type RegionSound, type SoundName, type TimelineEvent } from "./schema";
import { directorPrompt, readCues, type DirectorClip } from "./soundDirector";

export const DEFAULT_REGION = 3;
export const MIN_REGION = 0.5;
/** A removed sound takes its close twins with it, or one of them would be heard in its place. */
const TWIN = 0.1;

export interface Span {
  clip: Clip;
  index: number;
  /** Seconds into the clip. */
  from: number;
  to: number;
}

/** What was measured over the whole animation, in the seconds of a cut clip that shows only a part of it. */
export function inClipTime(input: DirectorClip, clip: Clip): DirectorClip {
  if (!clip.trim) return input;
  const { from, of } = clip.trim;
  const d = clip.durationSec;
  const shown = (progress: number) => progress * of - from;
  const inside = (t: number) => t >= 0 && t < d;
  return {
    ...input,
    duration: d,
    shownFrom: from,
    at: Object.fromEntries(Object.entries(input.at).flatMap(([id, [start, end]]) => (start - from < d && (end == null || end > from) ? [[id, [Math.max(0, start - from), end == null || end - from >= d ? null : end - from]]] : []))),
    events: input.events.flatMap((e) => (inside(shown(e.at)) ? [{ ...e, at: shown(e.at) / d, ...(e.until !== undefined && { until: Math.min(d, shown(e.until)) / d }) }] : [])),
    series: input.series.flatMap((s) => {
      const items = s.items.filter((i) => inside(shown(i.at))).map((i) => ({ ...i, at: shown(i.at) / d }));
      return items.length ? [{ ...s, items }] : [];
    }),
  };
}

/** The parts of the clips a bar covers. */
export function regionSpans(clips: Clip[], region: { clipId: string; local: number; duration: number }): Span[] {
  const starts = clipStarts(clips);
  const anchor = clips.findIndex((c) => c.id === region.clipId);
  if (anchor < 0) return [];
  const a = starts[anchor] + region.local;
  const b = a + region.duration;
  return clips.flatMap((clip, index) => {
    const from = Math.max(0, a - starts[index]);
    const to = Math.min(clip.durationSec, b - starts[index]);
    return to - from > 0.05 ? [{ clip, index, from, to }] : [];
  });
}

export const CUSTOMIZE_SYSTEM = [
  "VLAMAZ_SOUND:customize",
  "You are the sound designer of a short animated explainer. The user marked a time window of one clip and asks for a change of its sounds. You get the clip's script and code, what was measured while it played, and the sounds now in the window.",
  "Rules:",
  "- Do what the request says, and only that. Sounds it does not concern stay: do not list them.",
  "- Only sound can change, never the picture. Everything you add must lie inside the window.",
  "- Read the code to find when and where the thing the user names moves, and put the sounds on those exact moments, one for each repetition.",
  "- Sound what is seen, literally and modestly: no boings, no stingers, no music.",
  "- Use only the listed sound names.",
  "Reply with ONE ```json block and nothing else:",
  '{"add":[{"at":3.2,"sound":"flip","what":"a page turns","x":0.5},{"from":4,"to":5,"count":6,"sound":"iterate","what":"the counter runs"}],"change":[{"id":"s2","sound":"thud"}],"remove":["s3"]}',
  '"at", "from" and "to" are seconds into the clip. "x" is 0 (left) to 1 (right). "id" is one of the listed sounds in the window.',
].join("\n");

const sec = (t: number) => String(Math.round(t * 100) / 100);

export interface Listed {
  ref: string;
  event: TimelineEvent;
  /** Seconds into the clip. */
  at: number;
}

export function customizePrompt(input: DirectorClip, uploads: LibraryItem[], notes: string, window: { from: number; to: number }, listed: Listed[], request: string): string {
  return [
    directorPrompt(input, uploads, notes),
    "",
    `WINDOW ${sec(window.from)} to ${sec(window.to)}`,
    "SOUNDS IN THE WINDOW (id|at|sound|what)",
    ...(listed.length ? listed.map((l) => `${l.ref}|${sec(l.at)}|${l.event.type}|${(l.event.label ?? "").replace(/[|\s]+/g, " ").slice(0, 60)}`) : ["none"]),
    "",
    "THE USER'S REQUEST",
    request.slice(0, 2000),
  ].join("\n");
}

export interface RegionEdit {
  add: DirectedCue[];
  change: { ref: string; sound: SoundName }[];
  remove: string[];
}

/** Null when the reply is not usable at all. Anything outside the window or unknown is dropped. */
export function parseEdit(reply: string, duration: number, window: { from: number; to: number }, refs: string[]): RegionEdit | null {
  const raw = (extractJson(reply) ?? {}) as Record<string, unknown>;
  if (!["add", "change", "remove"].some((k) => Array.isArray(raw[k]))) return null;
  const list = (v: unknown) => (Array.isArray(v) ? v.slice(0, 200) : []);
  const known = new Set(refs);
  const add = readCues(list(raw.add), duration, [], () => {}).filter((c) => c.at * duration >= window.from - 0.05 && c.at * duration < window.to);
  const change = list(raw.change).flatMap((item) => {
    const c = (item ?? {}) as Record<string, unknown>;
    const sound = soundName(c.sound);
    return typeof c.id === "string" && known.has(c.id) && sound && SOUNDS.includes(sound) ? [{ ref: c.id, sound }] : [];
  });
  const remove = list(raw.remove).filter((v): v is string => typeof v === "string" && known.has(v));
  return { add, change, remove };
}

/** The window's sounds after the edit. `events` are all automatic ones now in it, heard or not. */
export function applyEdit(span: Span, start: number, events: TimelineEvent[], listed: Listed[], edit: RegionEdit, newId: () => string): RegionSound[] {
  const by = new Map(listed.map((l) => [l.ref, l.event]));
  const gone = edit.remove.flatMap((ref) => by.get(ref) ?? []);
  const changed = new Map(edit.change.flatMap((c) => (by.has(c.ref) ? [[by.get(c.ref)!.id, c.sound] as const] : [])));
  const duration = span.clip.durationSec;
  const kept = events
    .filter((e) => !gone.some((g) => g.id === e.id || (g.type === e.type && Math.abs(g.time - e.time) <= TWIN)))
    .map((e): RegionSound => {
      const sound = changed.get(e.id);
      return {
        id: e.id,
        at: (e.time - start) / duration,
        type: sound ?? e.type,
        source: sound ? "custom" : e.source,
        intensity: e.intensity,
        priority: e.priority,
        ...(!sound && e.assetId && { assetId: e.assetId }),
        ...(e.x !== undefined && { x: e.x }),
        ...(e.label && { label: e.label }),
        ...(e.component && { component: e.component }),
        ...(e.series && { series: e.series }),
        ...(e.groupId && { groupId: e.groupId }),
        ...(e.rhythm && { rhythm: true }),
      };
    });
  const added = edit.add.map((c): RegionSound => {
    const id = newId();
    return { id: eventId(span.clip.id, "custom", id), at: c.at, type: c.sound, source: "custom", label: c.what || c.sound, ...(c.x !== undefined && { x: c.x }), ...(c.run && { groupId: `${span.clip.id}/${id}`, rhythm: true }) };
  });
  return [...kept, ...added].sort((a, b) => a.at - b.at);
}
