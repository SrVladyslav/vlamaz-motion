/**
 * The shapes of sound design. A **scene event** says what happens and when; a **sound cue** says what is heard. Clips
 * declare events (`Motion.scene({events})`), the app derives more from the timeline, and `planner.ts` turns them into
 * cues. Everything here is plain data: it is saved in `project.json` and can be dumped as JSON.
 */

export const SOUND_VERSION = 1;
export const SAMPLE_RATE = 48000;

/**
 * The meanings a sound can have. One vocabulary for both sides: a scene event's type says what happens, and there is
 * exactly one sound for it, set by the style template.
 */
export const SOUNDS = [
  "appear",
  "disappear",
  "reveal",
  "focus",
  "select",
  "pointer",
  "move",
  "swap",
  "transform",
  "connect",
  "split",
  "merge",
  "compare",
  "build",
  "iterate",
  "confirm",
  "reject",
  "error",
  "uncertainty",
  "realization",
  "resolution",
  "emphasis",
  "transition",
  "typing",
  "land",
  // what an object does: heard as the thing itself, not as a meaning
  "tear",
  "flip",
  "thud",
  "puff",
  "snap",
  "slice",
  "chomp",
  "crunch",
  "rattle",
  "growl",
  "whip",
  "splat",
  "bubble",
  "sparkle",
] as const;
export type SoundName = (typeof SOUNDS)[number];

/** How the list is shown: every sound is in exactly one group. */
export const SOUND_GROUPS: Record<"interface" | "appear" | "movement" | "structure" | "meaning" | "transition" | "actions", SoundName[]> = {
  interface: ["select", "focus", "pointer", "typing"],
  appear: ["appear", "disappear", "reveal"],
  movement: ["move", "swap", "land"],
  structure: ["connect", "split", "merge", "compare", "build", "iterate"],
  meaning: ["confirm", "reject", "error", "uncertainty", "realization", "resolution", "emphasis"],
  transition: ["transition", "transform"],
  actions: ["tear", "flip", "thud", "puff", "snap", "slice", "chomp", "crunch", "rattle", "growl", "whip", "splat", "bubble", "sparkle"],
};

/** English words that find a real recording of an action sound in a sound library. */
export const RECORDING_SEARCH: Partial<Record<SoundName, string>> = {
  tear: "paper tear rip short",
  flip: "page flip single",
  thud: "soft thud impact wood",
  puff: "dust puff soft poof",
  snap: "finger snap clean",
  slice: "knife slice swish",
  chomp: "bite chomp apple",
  crunch: "crunch bite crisp",
  rattle: "bones rattle wood",
  growl: "small creature growl",
  whip: "whip crack light",
  splat: "wet splat small",
  bubble: "bubble pop cartoon soft",
  sparkle: "magic sparkle chime short",
};

/** Names used before the vocabulary above: clips, uploads and saved projects may still carry them. */
const ALIASES: Record<string, SoundName> = {
  // event types
  "element.appear": "appear",
  "element.disappear": "disappear",
  "element.highlight": "focus",
  "element.move": "move",
  "element.bounce": "appear",
  "object.land": "land",
  "page.flip": "transform",
  "search.discard": "reject",
  "search.found": "resolution",
  "algorithm.step": "iterate",
  "code.typing": "typing",
  "ui.click": "select",
  "feedback.error": "error",
  "comic.rattle": "rattle",
  "camera.zoom": "move",
  "scene.transition": "transition",
  "speech.punchline": "realization",
  // categories of uploaded sounds
  "whoosh-short": "move",
  "whoosh-deep": "transition",
  pop: "appear",
  tick: "focus",
  click: "select",
  swipe: "move",
  "impact-soft": "land",
  "impact-heavy": "emphasis",
  "impact-paper": "land",
  "page-flip": "transform",
  "chime-success": "confirm",
  "buzz-error": "error",
  riser: "uncertainty",
  "rattle-comic": "rattle",
};

export const soundName = (v: unknown): SoundName | undefined =>
  typeof v !== "string" ? undefined : (SOUNDS as readonly string[]).includes(v) ? (v as SoundName) : Object.hasOwn(ALIASES, v) ? ALIASES[v] : undefined;

/** The old names that may appear in a file name, longest first. */
export const OLD_CATEGORIES = Object.keys(ALIASES).filter((k) => !k.includes("."));

export const BUSES = ["ui", "transition", "physical", "cinematic"] as const;
export type Bus = (typeof BUSES)[number];

export type EventSource = "scene" | "director" | "component" | "camera" | "transition" | "voice" | "manual" | "custom";

/** One event as a clip declares it. `at` and `until` are progress 0..1 through the clip, like camera keyframes. */
export interface SceneEventDecl {
  id: string;
  type: SoundName;
  at: number;
  until?: number;
  intensity?: number;
  priority?: number;
  material?: string;
  groupId?: string;
  /** A deliberate rhythm: the events of the group are all heard. */
  rhythm?: boolean;
  /** The component it belongs to (its box gives the pan). */
  component?: string;
  /** 0 = left edge, 1 = right edge. */
  x?: number;
}

/** An event placed on the project's timeline. */
export interface TimelineEvent {
  /** Stable across edits: `<clip>/<source>:<id>`. */
  id: string;
  source: EventSource;
  clipId: string | null;
  type: SoundName;
  /** Seconds on the timeline. */
  time: number;
  /** Seconds (0 = a single moment). */
  duration: number;
  /** 0 = silent. Any other value plays the sound at its own level. */
  intensity: number;
  priority: number;
  material?: string;
  groupId?: string;
  rhythm?: boolean;
  x?: number;
  /** The component a sound belongs to, for the panel. */
  component?: string;
  /** A sound the user chose for it. */
  assetId?: string;
  label?: string;
  /** `<clip>/series:<id>` for one item of something that repeats. */
  series?: string;
}

export interface SoundAsset {
  id: string;
  name: string;
  category: SoundName;
  /** Seconds of the source. */
  duration: number;
  /** Seconds into the source where the sound hits: it is put on the visual moment. */
  peakTime: number;
  gainDb: number;
  source: "synth" | "project" | "shared";
  file?: string;
  /** False = only played when chosen by hand (an upload with no category). */
  auto?: boolean;
}

/** One sound on the timeline. */
export interface SoundCue {
  /** The id of the event it comes from. */
  id: string;
  source: EventSource;
  clipId: string | null;
  type: SoundName;
  assetId: string;
  category: SoundName;
  bus: Bus;
  /** Seconds on the timeline where the sound hits. */
  time: number;
  /** First output sample (48 kHz) and the seconds of the source skipped before it. */
  startSample: number;
  sourceOffset: number;
  /** Seconds it lasts on the timeline. */
  duration: number;
  gainDb: number;
  pan: number;
  priority: number;
  label: string;
  component?: string;
  muted: boolean;
  locked: boolean;
  edited: boolean;
  /** Locked, and what made it is gone. */
  orphaned: boolean;
  /** The repeated run it is one item of, and how many it has. */
  series?: string;
  seriesSize?: number;
}

/** What the user changed on one cue. Keyed by the event id. */
export interface CueOverride {
  deleted?: boolean;
  muted?: boolean;
  locked?: boolean;
  /** Seconds from the event's moment. */
  offset?: number;
  /** Added to the planned gain. */
  gainDb?: number;
  pan?: number;
  assetId?: string;
  /** Seconds cut from the start and the end of the source. */
  trimStart?: number;
  trimEnd?: number;
  /** What a locked cue keeps when its source changes or goes away. */
  snapshot?: { assetId: string; gainDb: number; pan: number; clipId: string | null; local: number; time: number; type: SoundName; category: SoundName };
}

/** A sound the user put on the timeline. It follows its clip. */
export interface ManualCue {
  id: string;
  clipId: string | null;
  /** Seconds into the clip (into the timeline without one). */
  local: number;
  assetId: string;
}

/** A moment of the narration that stands out, in seconds of a camera video. */
export interface VoiceMarker {
  itemId: string;
  srcTime: number;
  kind: "punchline" | "emphasis";
  word?: string;
}

export interface SoundSettings {
  masterDb: number;
  busDb: Record<Bus, number>;
  /** Effects get quieter while the voice speaks. */
  ducking: boolean;
  punchline: boolean;
  /** Sound for the camera's zooms and cuts. */
  cameraSounds: boolean;
}

/** One sound of a customized window, as it was applied. `at` is progress 0..1 of its clip. */
export interface RegionSound {
  id: string;
  at: number;
  type: SoundName;
  source: EventSource;
  intensity?: number;
  priority?: number;
  assetId?: string;
  x?: number;
  label?: string;
  component?: string;
  series?: string;
  groupId?: string;
  rhythm?: boolean;
}

/** A "Customize effects" bar: a stretch of the timeline and what was asked for there. */
export interface SoundRegion {
  id: string;
  /** Where the bar is: its clip, seconds into it, and seconds long. */
  clipId: string;
  local: number;
  duration: number;
  prompt: string;
  /** The sounds that replace the automatic ones between `from` and `to` (progress) of each clip it covered. */
  applied?: { clipId: string; from: number; to: number; sounds: RegionSound[] }[];
}

export interface SoundDesign extends SoundSettings {
  version: number;
  enabled: boolean;
  overrides: Record<string, CueOverride>;
  manual: ManualCue[];
  markers: VoiceMarker[];
  regions?: SoundRegion[];
}

export const SERIES_KINDS = ["appear", "disappear", "change", "step", "count", "flip", "move"] as const;
/** Ids are made from component names, which may hold spaces or any alphabet. */
const SERIES_ID = /^[^\u0000-\u001f|]{1,96}$/;
export type SeriesKind = (typeof SERIES_KINDS)[number];

/** Something that repeats in a clip, item by item, as the sandbox measured it. `at` is progress 0..1. */
export interface SeriesDecl {
  id: string;
  kind: SeriesKind;
  component?: string;
  label: string;
  items: { at: number; x: number; text?: string }[];
}

export interface Diagnostic {
  clipId: string | null;
  id: string;
  message: string;
}

/** A sound the director asked for. `at` is progress 0..1; `what` says what happens on screen. */
export interface DirectedCue {
  id: string;
  at: number;
  sound: SoundName;
  what: string;
  x?: number;
  /** The `MissingSound` it stands in for. */
  missing?: string;
  /** One of a counted run: all of them are heard. */
  run?: string;
}

/** The sound of every item of a measured series; null = the director wants it silent. */
export interface DirectedSeries {
  id: string;
  sound: SoundName | null;
  what: string;
  missing?: string;
}

/** A sound the library has nothing like: proposed to the user, with a stand-in meanwhile. */
export interface MissingSound {
  key: string;
  name: string;
  description: string;
  character: string;
  seconds: number;
  /** Words to search a sound library with. */
  search: string;
  standIn: SoundName;
}

/** What the director said about one clip. */
export interface SoundDirection {
  sig: string;
  cues: DirectedCue[];
  series: DirectedSeries[];
  missing: MissingSound[];
  diagnostics?: Diagnostic[];
}

/** An upload tagged with this is the recording of a proposed sound. */
export const proposalTag = (key: string) => `proposal:${key}`;

export const MAX_EVENTS_PER_CLIP = 400;

const finite = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));

/** The measured series of a clip, checked (the clip's own code runs where they are measured). Times in seconds become progress. */
export function validateSeries(raw: unknown, duration: number): SeriesDecl[] {
  if (!Array.isArray(raw) || !(duration > 0)) return [];
  const out: SeriesDecl[] = [];
  for (const item of raw.slice(0, 40)) {
    const s = (item ?? {}) as Record<string, unknown>;
    if (typeof s.id !== "string" || !SERIES_ID.test(s.id) || !(SERIES_KINDS as readonly unknown[]).includes(s.kind) || !Array.isArray(s.items)) continue;
    const items = s.items.slice(0, 80).flatMap((i) => {
      const v = (i ?? {}) as Record<string, unknown>;
      return finite(v.t) && v.t >= 0 && v.t <= duration ? [{ at: v.t / duration, x: finite(v.x) ? clamp(v.x, 0, 1) : 0.5, ...(typeof v.text === "string" && { text: v.text.slice(0, 24) }) }] : [];
    });
    if (items.length) out.push({ id: s.id, kind: s.kind as SeriesKind, ...(typeof s.component === "string" && { component: s.component.slice(0, 64) }), label: typeof s.label === "string" ? s.label.slice(0, 40) : "", items });
  }
  return out;
}

/**
 * The events a clip declared, checked. A clip's code is untrusted: anything off is reported and left out, never
 * thrown. `markers` lets `at` and `until` name a marker.
 */
export function validateEvents(raw: unknown, markers: unknown, clipId: string | null): { events: SceneEventDecl[]; diagnostics: Diagnostic[] } {
  const events: SceneEventDecl[] = [];
  const diagnostics: Diagnostic[] = [];
  const bad = (id: string, message: string) => diagnostics.push({ clipId, id, message });
  if (raw == null) return { events, diagnostics };
  if (!Array.isArray(raw)) {
    bad("", "events is not a list");
    return { events, diagnostics };
  }
  const marks = (markers && typeof markers === "object" ? markers : {}) as Record<string, unknown>;
  const when = (v: unknown) => (typeof v === "string" && Object.hasOwn(marks, v) ? marks[v] : v);
  const seen = new Set<string>();
  if (raw.length > MAX_EVENTS_PER_CLIP) bad("", `only the first ${MAX_EVENTS_PER_CLIP} events are used`);
  for (const [i, item] of raw.slice(0, MAX_EVENTS_PER_CLIP).entries()) {
    const e = (item ?? {}) as Record<string, unknown>;
    const id = typeof e.id === "string" && /^[\w.\-]{1,64}$/.test(e.id) ? e.id : null;
    if (!id) {
      bad(`#${i}`, "the id is missing or has odd characters");
      continue;
    }
    if (seen.has(id)) {
      bad(id, "duplicate id");
      continue;
    }
    seen.add(id);
    const type = soundName(e.type);
    if (!type) {
      bad(id, `unknown type "${String(e.type).slice(0, 40)}"`);
      continue;
    }
    const at = when(e.at);
    if (!finite(at) || at < 0 || at > 1) {
      bad(id, "`at` must be a marker name or a number from 0 to 1");
      continue;
    }
    const out: SceneEventDecl = { id, type, at };
    const until = when(e.until);
    if (finite(until) && until > at && until <= 1) out.until = until;
    if (finite(e.intensity)) out.intensity = clamp(e.intensity, 0, 1);
    if (finite(e.priority)) out.priority = clamp(Math.round(e.priority), 0, 10);
    if (finite(e.x)) out.x = clamp(e.x, 0, 1);
    for (const k of ["material", "groupId", "component"] as const) if (typeof e[k] === "string") out[k] = (e[k] as string).slice(0, 64);
    if (e.rhythm === true) out.rhythm = true;
    events.push(out);
  }
  return { events, diagnostics };
}
