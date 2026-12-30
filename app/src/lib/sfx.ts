/**
 * Which sound plays when. A component has two cues: `start` (it appears) and `end` (it leaves). A cue's sound is the
 * user's choice, else the default sound of the event the effects agent gave it. It plays when the user switched the
 * component on, or (when they never touched the switch) when the event is marked as automatic.
 */
import { animationOf, clipStarts } from "./timeline";
import type { Clip, CueEdge, LibraryItem, Project, SemanticEvent, SfxChoice } from "./types";

export const EDGES: CueEdge[] = ["start", "end"];
const EDGE_AT = { start: 0, end: 1 } as const;

/** All sounds the open project can use: its own first, so they win as the default of an event. */
export const effectsOf = (library: LibraryItem[], shared: LibraryItem[]): LibraryItem[] => [...library.filter((i) => i.kind === "effect"), ...shared.filter((i) => i.kind !== "music")];

export function defaultEffect(key: string, events: SemanticEvent[], effects: LibraryItem[]): LibraryItem | null {
  const event = events.find((e) => e.key === key);
  if (!event) return null;
  return effects.find((i) => i.id === event.effectId) ?? effects.find((i) => i.event === key) ?? null;
}

export function cueEvent(clip: Clip, id: string, edge: CueEdge, events: SemanticEvent[]): SemanticEvent | null {
  const key = clip.sfx?.agent?.events[id]?.[EDGE_AT[edge]];
  return events.find((e) => e.key === key) ?? null;
}

/** The sound of one cue, or null when it is silent. */
export function cueSound(clip: Clip, id: string, edge: CueEdge, events: SemanticEvent[], effects: LibraryItem[]): LibraryItem | null {
  const choice: SfxChoice = clip.sfx?.user?.[id] ?? {};
  if (choice.on === false) return null;
  const picked = choice[edge];
  if (picked) return effects.find((i) => i.id === picked) ?? null;
  const event = cueEvent(clip, id, edge, events);
  if (!event || !(choice.on || event.auto)) return null;
  return defaultEffect(event.key, events, effects);
}

/** What the "apply effects" switch shows. */
export function effectsOn(clip: Clip, id: string, events: SemanticEvent[]): boolean {
  const on = clip.sfx?.user?.[id]?.on;
  return on ?? EDGES.some((edge) => !!cueEvent(clip, id, edge, events)?.auto);
}

/** One sound on the timeline. */
export interface TimelineCue {
  /** Seconds on the project's timeline. */
  time: number;
  clipId: string;
  item: LibraryItem;
}

export function timelineCues(project: Project, events: SemanticEvent[], shared: LibraryItem[]): TimelineCue[] {
  const effects = effectsOf(project.library, shared);
  const starts = clipStarts(project.clips);
  const out: TimelineCue[] = [];
  project.clips.forEach((clip, i) => {
    // measured over the whole animation; a cut clip shows a part of it
    const { from } = animationOf(clip);
    for (const [id, at] of Object.entries(clip.sfx?.times?.at ?? {}))
      for (const edge of EDGES) {
        const measured = at[EDGE_AT[edge]];
        const offset = measured == null ? null : measured - from;
        const item = offset == null || offset < 0 || offset >= clip.durationSec ? null : cueSound(clip, id, edge, events, effects);
        if (item) out.push({ time: starts[i] + offset!, clipId: clip.id, item });
      }
  });
  return out.sort((a, b) => a.time - b.time);
}

/** The sound effects between `from` and `to` seconds of the timeline, as the export takes them. */
export function exportSfx(project: Project, events: SemanticEvent[], shared: LibraryItem[], from: number, to: number): { file: string; shared: boolean; start: number }[] {
  return timelineCues(project, events, shared)
    .filter((c) => c.time >= from && c.time < to)
    .map((c) => ({ file: c.item.file, shared: shared.some((i) => i.id === c.item.id), start: c.time }));
}

/** Props that move or order things without changing when they show. */
const LOOK_ONLY = ["_layout", "_groups", "_order"];

function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16);
}

/** Changes when the measured times may no longer be right. */
export function timesSig(clip: Clip): string {
  const props = Object.fromEntries(Object.entries(clip.props ?? {}).filter(([k]) => !LOOK_ONLY.includes(k)));
  // the leading number changes when more is measured, so clips are played again once
  return `3|${clip.versions[clip.current]?.id ?? ""}|${animationOf(clip).of}|${hash(JSON.stringify(props))}`;
}

/** Clips with sounds (or a say about them; `all`: every clip, for sound design) whose times must be measured (again). */
export const staleClips = (clips: Clip[], all = false): Clip[] => clips.filter((c) => c.current >= 0 && (all || c.sfx?.agent || c.sfx?.user) && c.sfx?.times?.sig !== timesSig(c));
