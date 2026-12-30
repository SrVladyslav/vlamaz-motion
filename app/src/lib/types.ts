import type { Diagnostic, SceneEventDecl, SeriesDecl, SoundDesign, SoundName, SoundDirection } from "./sound/schema";

export type Aspect = "16:9" | "1:1" | "9:16";

export const CANVAS: Record<Aspect, { w: number; h: number; label: string }> = {
  "16:9": { w: 1920, h: 1080, label: "Horizontal 16:9 (YouTube)" },
  "1:1": { w: 1080, h: 1080, label: "Square 1:1 (Instagram)" },
  "9:16": { w: 1080, h: 1920, label: "Vertical 9:16 (Reels / TikTok)" },
};

/**
 * How the animation script of a clip is written. auto: the user describes an idea and the director writes the script;
 * manual: the user writes their own script and an agent only turns it into clips.
 */
export type PromptMode = "auto" | "manual";

/** An area of the canvas that must stay empty (for the user's own media). Fractions 0..1 of the canvas, so it survives an aspect change. */
export interface BanArea {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/** One visual in a clip, as reported by the Motion SDK (see motion-sdk/src/components.ts). */
export interface ComponentInfo {
  id: string;
  type: string;
  name: string;
  text: string;
  from?: string;
  to?: string;
  rect: { x: number; y: number; w: number; h: number } | null;
  dx: number;
  dy: number;
  /** Size multiplier (1 = as authored) and minimum distance from the canvas edges in px. */
  scale: number;
  margin: number;
  movable: boolean;
  /** The `dx` that centres it horizontally on the canvas (absent while it has no box). */
  centerDx?: number;
  /** Groups (`type: "group"`) and figures (`custom` elements with parts): ids of the members / parts. */
  members?: string[];
  /** Members and parts: id of the group or figure they belong to. */
  group?: string;
  /** A custom element nobody named in the clip's code (found automatically). */
  auto?: boolean;
  /** Parts only: the scale of the figure they sit in. Their offsets are local to it, so a drag is divided by this. */
  parentScale?: number;
  /** Parts only: no edge margin, offsets local to the figure. */
  local?: boolean;
  /** The editable text as authored (`*stars*` kept) or the user's override; only when `caps` has "text". */
  content?: string;
  /** Which `_style` fields this component supports (empty for groups). Absent from older clips' reports. */
  caps?: StyleKey[];
  /** The user's current `_style` overrides for it. */
  style?: StyleOverride;
  /** The clip's code says a sound effect would improve it. */
  bwe?: boolean;
  /** Every color the component draws with: the clip's own (`from`) and what it shows now. */
  colors?: { from: string; value: string }[];
  /** The texts of an element the clip draws itself. */
  texts?: { key: string; original: string; value: string }[];
  /** The editable options of an SDK visual, with their current values. */
  fields?: (DataField & { value: unknown })[];
}

/** One editable option of a visual (motion-sdk/src/fields.ts). */
export interface DataField {
  key: string;
  kind: "string" | "text" | "number" | "bool" | "enum" | "list" | "numbers" | "grid" | "records";
  options?: string[];
  of?: DataField[];
  numeric?: boolean;
}

export type StyleKey = "text" | "color" | "bg" | "borderColor" | "borderWidth" | "borderStyle" | "borderSide" | "radius" | "fontSize" | "weight" | "align" | "padX" | "padY" | "w" | "h" | "opacity" | "animate";

/** Per-component look overrides, stored in `props._style[componentId]`. Only the fields the user changed. */
export type StyleOverride = Partial<{
  text: string;
  color: string;
  bg: string;
  borderColor: string;
  borderWidth: number;
  borderStyle: "solid" | "dashed" | "dotted" | "none";
  borderSide: "top" | "right" | "bottom" | "left";
  radius: number;
  fontSize: number;
  weight: number;
  align: "left" | "center" | "right";
  padX: number;
  padY: number;
  w: number;
  h: number;
  opacity: number;
  /** false = no reveal animation. Absent = as the clip's script sets it. */
  animate: boolean;
  /** Replaced texts, by their place in the component. */
  texts: Record<string, string>;
  /** Replaced colors: the clip's own color -> the new one. */
  colors: Record<string, string>;
  /** The visual's own options. */
  data: Record<string, unknown>;
}>;

/** A change to the overrides: in `texts`, `colors` and `data`, only the entries named change. */
export type StylePatch = Omit<StyleOverride, "texts" | "colors"> & { texts?: Record<string, string | undefined>; colors?: Record<string, string | undefined> };

export type LayoutOffsets = Record<string, { dx: number; dy: number; scale?: number; margin?: number }>;

export type ClipStatus = "idle" | "queued" | "running" | "validating" | "retrying" | "ready" | "failed" | "cancelled";

export interface VersionRef {
  id: string;
  /** Folder under history/, e.g. "0003-20261223-1955". */
  batch: string;
  createdAt: number;
  note: string;
  /** Whose history folder holds the files (a half of a cut clip shares them with the other). Absent = its own. */
  file?: string;
  /** The part of this version the clip shows, when it was made or kept by a cut clip. */
  trim?: Trim;
  /** The stretch of the clip a range bar changed to make it, so it can be shown again. */
  range?: RangeRef;
}

/** A cut clip shows `durationSec` seconds of its animation from second `from`; the whole animation lasts `of`. */
export interface Trim {
  from: number;
  of: number;
}

/** Where a change made from a range bar was, in seconds of the clip, and what was asked. */
export interface RangeRef {
  local: number;
  duration: number;
  prompt: string;
}

/** The camera of a clip after a "Modify camera" (the first entry: as it was before any). */
export interface CameraEntry {
  id: string;
  createdAt: number;
  note: string;
  shots?: CameraShots;
  static?: boolean;
  range?: RangeRef;
}

export interface Clip {
  id: string;
  name: string;
  promptMode: PromptMode;
  /** auto: what the clip must explain; manual: the user's own script for this clip, verbatim. */
  prompt: string;
  /** The animation script, reviewed (and editable) by the user before generation. */
  idea?: string;
  /** The whole script the clips were planned from. Read by the sound director. */
  script?: string;
  durationSec: number;
  autoDuration: boolean;
  /** Set by a cut: see `Trim`. */
  trim?: Trim;
  /** The place in the camera's pattern of spots and gentle moves, kept when a cut shifts the clips. Absent = the clip's index. */
  cameraSpot?: number;
  /** The user's videos and photos placed in the clip. Not in `props`: a new or restored version keeps them. */
  media?: MediaPlacement[];
  /** Per-clip camera switch. Only meaningful while the project camera is on. */
  cameraOn: boolean;
  /** Areas generation must leave empty. */
  banned?: BanArea[];
  /** Camera state the current version was generated for (to offer a re-layout). */
  layoutCamera: boolean;
  /** A camera video that starts at this clip. It runs on into the next clips until another take starts (see lib/camera.ts). */
  cameraTake?: CameraTake | null;
  /** More videos that follow `cameraTake` back to back (each starts where the one before it ends). Only used with a `cameraTake`. */
  cameraThen?: CameraTake[];
  /** The camera slot fades out when the last video of this clip's chain ends (instead of staying an empty frame). */
  cameraFade?: boolean;
  /**
   * Smooth transition: seconds the camera slot takes to glide into this clip from where the previous clip leaves it
   * (undefined = a plain cut). See lib/camera.ts `cameraGlides`.
   */
  cameraGlide?: number;
  /** The slot's own path, chosen before generation so the graphics are laid out around it. See lib/cameraPlan.ts. */
  cameraPlan?: CameraPlan;
  /** The moves "Adapt camera" (or the user) set. Absent = gentle movement. */
  cameraShots?: CameraShots;
  /** "Static camera": no zooms, layouts or spot changes in this clip. */
  cameraStatic?: boolean;
  /** What "Modify camera" made of the camera, oldest first. */
  cameraHistory?: CameraEntry[];
  /** Where the slot is at the start and at the end of the current version, as the clip reported it (what the next clip glides from). */
  cameraEdges?: CameraEdges;
  versions: VersionRef[];
  /** Index into versions; -1 = nothing generated yet. */
  current: number;
  /** Editable content of the current version, possibly edited by the user. */
  props: Record<string, unknown> | null;
  // Transient (never persisted):
  status: ClipStatus;
  error?: string;
  jobId?: string;
  /** Sound effects of its components. */
  sfx?: ClipSfx;
}

export interface CameraPlan {
  aspect: Aspect;
  /** Which spot of the canvas (neighbouring clips use different ones). */
  spot: number;
  from: { x: number; y: number; w: number; h: number };
  to: { x: number; y: number; w: number; h: number };
}

/** "slot" = the clip's own slot; "spotlight" = large and centred, the rest dimmed; "full" = the whole canvas. */
export type CameraLayout = "slot" | "spotlight" | "full";
/** "cut" = jump to the zoom; "quick" = punch to it; "ramp" = drift to it until the next beat. */
export type CameraMove = "cut" | "quick" | "ramp";

/** One camera move (the SDK's `CameraBeat`, motion-sdk/src/shot.ts). */
export interface CameraBeat {
  /** Seconds into the clip. */
  at: number;
  move: CameraMove;
  /** The zoom it ends at (1 = the video's own framing). */
  zoom: number;
  layout?: CameraLayout;
}

export interface CameraShots {
  beats: CameraBeat[];
  /** "gentle" = the automatic movement, written down by a cut so both halves keep it. */
  source: "adapt" | "manual" | "gentle";
  /** Which video, trim and length the beats were made for: when it changes they need adapting again. */
  sig: string;
}

/** What the clip is told about its camera (the SDK's `CameraDirection`). */
export interface CameraDirection {
  beats?: CameraBeat[];
  wander?: number;
  still?: boolean;
  keepOut?: { x: number; y: number; w: number; h: number }[];
}

/** The camera slot at one moment, in the clip's canvas pixels (the SDK's `SlotState`). */
export interface SlotState {
  rect: { x: number; y: number; w: number; h: number };
  look: { radius: number; borderWidth: number; borderColor: string; opacity: number };
}

/** The slot at the start and the end of one version of a clip. `versionId` ties it to the version it was measured from. */
export interface CameraEdges {
  versionId: string;
  start: SlotState;
  end: SlotState;
}

export type MediaFit = "fill" | "contain" | "cover" | "none" | "scale-down";

/**
 * One video or photo of the library drawn in a clip, as a component. The box is in canvas px; a move, a size
 * multiplier and the layer order are stored in the clip's props under its id, like for any component.
 */
export interface MediaPlacement {
  id: string;
  itemId: string;
  x: number;
  y: number;
  w: number;
  h: number;
  /** CSS object-fit, object-position and overflow. */
  fit: MediaFit;
  position: string;
  overflow: "hidden" | "visible";
  /** Seconds of the clip it appears at, and leaves at (absent = stays to the end). */
  at: number;
  until?: number;
  /** Seconds into the video that are on screen at `at` (set by a cut). */
  from?: number;
  muted: boolean;
  /** 0 to 1. */
  volume: number;
}

export type LibraryKind = "camera" | "effect" | "video" | "music";

/** A fade's shape: it takes `seconds`, through `points` (x = way from the silent end, y = gain, both 0..1). */
export interface Fade {
  seconds: number;
  points: [number, number][];
}

/** The level at one moment of a music file. `at` is seconds into the file, so it stays on its sound. */
export interface VolumeKey {
  at: number;
  db: number;
}

/** A stretch of a music file on the background music lane. */
export interface MusicBlock {
  id: string;
  itemId: string;
  /** Seconds on the project's timeline. */
  start: number;
  /** Seconds into the file it starts at. */
  offset: number;
  /** Seconds on the timeline. */
  length: number;
  /** How fast the file plays, at the same pitch: 2 = twice as fast. `offset` and `keys` stay in the file's seconds. */
  speed: number;
  /** The level while there are no keyframes. */
  gainDb: number;
  muted: boolean;
  fadeIn: Fade;
  fadeOut: Fade;
  /** Sorted by `at`. */
  keys: VolumeKey[];
}

/** `[seconds into the video, cx, cy]`, the centre in the video's own 0..1 coordinates. */
export type FacePoint = [t: number, cx: number, cy: number];

/** One uploaded file of the project's "My elements" library. The file lives in the project folder. */
/** A word said in a video, in seconds of that video. */
export interface TranscriptWord {
  t: number;
  end: number;
  word: string;
  /** The user typed this word in the subtitle editor: the script's spelling never replaces it. */
  fixed?: boolean;
}

export interface Transcript {
  model: string;
  language: string;
  words: TranscriptWord[];
}

export interface Subtitles {
  on: boolean;
  position: "top" | "bottom";
  size: "s" | "m" | "l";
  /** Set by dragging in the preview: the centre of the line as a fraction of the canvas. It replaces `position`. */
  pos?: { x: number; y: number };
}

export interface LibraryItem {
  id: string;
  kind: LibraryKind;
  name: string;
  /** Relative path inside the project, e.g. "assets/library/camera/intro.mp4". */
  file: string;
  /** The `video` tab holds videos and photos. Absent = a video. */
  media?: "video" | "image";
  /** Seconds. 0 = not measured yet (an older project): treated as unlimited until it is read. */
  durationSec: number;
  /** Pixels, for videos and photos (0 = unknown). */
  width?: number;
  height?: number;
  /** Camera videos: where the face is, `[source seconds, cx, cy]` in time order. Empty = looked, none found. */
  face?: FacePoint[];
  /** Camera videos: what is said in it, word by word (for subtitles and generating from a recording). */
  transcript?: Transcript;
  /** Effects only: when to use the sound (so it can be added to animations automatically one day). */
  usage?: string;
  /** Effects only: what the sound does. */
  effect?: string;
  /** Effects only: the semantic event this sound is for (a `SemanticEvent.key`). */
  event?: string;
  /** Effects only: what kind of sound it is (`sound/schema.ts`), so Add Effects can pick it. */
  category?: SoundName;
  /** Effects only: seconds into the file where it hits (the sync marker). */
  peakSec?: number;
  /** Effects only: added to the profile's gain. */
  gainDb?: number;
  tags?: string[];
  /** Where the file came from. */
  provenance?: string;
}

/** A named reason for a sound ("appear", "error"...), shared by all projects (`effects/events.json`). */
export interface SemanticEvent {
  key: string;
  /** When to use it. The effects agent reads this. */
  description: string;
  /** Components given this event get its sound without being asked. */
  auto: boolean;
  /** The sound it plays by default. Absent = the first one tagged with this event. */
  effectId?: string;
}

/** The two moments of a component that can have a sound. */
export type CueEdge = "start" | "end";

/** Per component: seconds into the clip when it appears and, if it leaves before the clip ends, when. */
export type CueTimes = Record<string, [start: number, end: number | null]>;
/** Per component: the semantic event of its appearing and of its leaving. */
export type CueEvents = Record<string, [start: string | null, end: string | null]>;

/** What the user set for one component's sounds. */
export interface SfxChoice {
  /** "Apply effects". Absent = only what the events marked as automatic add. */
  on?: boolean;
  /** An effect's id, or "none". Absent = the event's default sound. */
  start?: string;
  end?: string;
}

export interface ClipSfx {
  /** What the effects agent said, for the version it read. */
  agent?: { sig: string; events: CueEvents };
  /** Measured by playing the clip in the sandbox; measured again when `sig` no longer fits. */
  times?: {
    sig: string;
    at: CueTimes;
    /** The scene events the clip declared (checked), and what was wrong with the rest. */
    events?: SceneEventDecl[];
    /** What repeats item by item (boxes appearing one by one, a counter). */
    series?: SeriesDecl[];
    diagnostics?: Diagnostic[];
    /** Per component: its horizontal centre (0..1) and its name. */
    x?: Record<string, number>;
    names?: Record<string, string>;
  };
  user?: Record<string, SfxChoice>;
  /** What the sound director said for this version and script. */
  direction?: SoundDirection;
}

/**
 * A library video placed on a clip's camera lane, framed and trimmed.
 * The crop is "Instagram style": the video fills the camera slot, `zoom` >= 1 enlarges it, and (`cx`, `cy`)
 * (0..1, in the video's own coordinates) is the point that stays at the centre of the slot where the zoom allows.
 */
export interface CameraTake {
  itemId: string;
  /** Seconds into the source video where it starts and ends (the trim). `outSec` 0 = until the video ends. */
  inSec: number;
  outSec: number;
  zoom: number;
  cx: number;
  cy: number;
  /** The user placed the picture by hand: it is not moved to follow the face. */
  manualFrame?: boolean;
}

/** The optional `media-analysis-motor` (face framing and voice analysis). */
export interface MotorStatus {
  installed: boolean;
  enabled: boolean;
  dir: string;
  /** The face model is there. */
  faces: boolean;
  /** The audio part is installed. */
  audio: boolean;
  /** Downloaded speech model sizes. */
  speech: string[];
}

/** dB of a video's sound, one value every `step` seconds. */
export interface Loudness {
  step: number;
  db: number[];
}

/** A stretch of the timeline drawn on the clips, from which sounds or animations are changed (see lib/ranges.ts). */
export interface RangeBar {
  id: string;
  /** Where it is: its clip, seconds into it, and seconds long. */
  clipId: string;
  local: number;
  duration: number;
  /** The entry of `soundDesign.regions` holding the sounds changed from it. */
  audioId?: string;
  /** A bar shown again from the history: what was asked then, and which entry it shows. */
  prompt?: string;
  shows?: string;
}

export interface Project {
  ranges?: RangeBar[];
  id: string;
  name: string;
  aspect: Aspect;
  fps: 30 | 60;
  styleId: string;
  cameraEnabled: boolean;
  /** Gentle camera movement and spot changes; absent = on. */
  cameraMotion?: boolean;
  /** Older projects: the one camera video of the whole timeline. Moved into `library` and a take on the first clip when the project is opened. */
  cameraVideo?: string | null;
  library: LibraryItem[];
  connectorId: string | null;
  model: string | null;
  nextBatch: number;
  clips: Clip[];
  /** "Add Effects" sound design. Absent = the project sounds as it did before it existed. */
  soundDesign?: SoundDesign;
  /** Subtitles of the camera videos; absent = none. */
  subtitles?: Subtitles;
  /** The background music lane. */
  music?: MusicBlock[];
}

export interface StyleTemplate {
  id: string;
  name: string;
  /** The sound profile: read and checked by `lib/sound/profiles.ts`. */
  sound?: unknown;
  /** Shipped with the app: it is never overwritten, saving it makes a copy. */
  builtin?: boolean;
  global: {
    palette: Record<string, string>;
    series?: string[];
    radius: Record<string, number>;
    font: { heading: string; body: string; mono?: string };
    stroke?: { thin: number; normal: number; thick: number };
    /** What each palette color is for, by palette key. */
    paletteNotes?: Record<string, string>;
    /** Palette keys used only when their meaning fits (success, danger…). Every other key is primary. */
    secondary?: string[];
  };
  /** Known visual -> the palette keys it uses, first one = its main color. Absent = the series and the accent. */
  componentColors?: Record<string, string[]>;
  visuals?: Record<string, Record<string, string | number | boolean>>;
  /**
   * The camera slot (the presenter video's frame), per canvas format: `16_9`, `square` and `9_16`. A flat
   * `{ radius, borderColor, borderWidth }` (older templates) applies to every format. Anything left out falls back to
   * radius.xl, the accent color, the normal stroke and the app's default size for that format.
   */
  camera?: CameraSection;
}

/** The camera settings of one canvas format. `width` x `height` is the default size on the canvas, `proportion` ("w:h") is kept by every size. */
export interface CameraFormatSettings {
  radius: number;
  borderColor: string;
  borderWidth: number;
  width: number;
  height: number;
  proportion: string;
}

export type CameraFormat = "16_9" | "square" | "9_16";

/** What a style template may say about the camera: per format, or one flat look for all. */
export type CameraSection = Partial<CameraFormatSettings> & Partial<Record<CameraFormat, Partial<CameraFormatSettings>>>;

export interface ConnectorInfo {
  id: string;
  name: string;
  version: string;
  author: string;
  description: string;
  homepage: string | null;
  license: string | null;
  env: string[];
  dir: string;
  entry: string;
  hash: string;
  status: "enabled" | "new" | "changed" | "invalid";
  error: string | null;
}

export interface ModelInfo {
  id: string;
  label: string;
}

export interface AppSettings {
  maxParallel: number;
  dailyBudget: number | null;
  envNames: string[];
  /** Folder exported videos go to; null = each project's own renders folder. */
  exportDir: string | null;
  paths: { connectors: string; projects: string; audioModels: string };
  /** The speech engine (whisper-cli) is available in this build, so dictation can work. */
  audioEngine: boolean;
  version: string;
  dev: boolean;
}

/** Protocol events forwarded from the Rust backend. */
export type ConnectorEvent =
  | { type: "progress"; id: string; stage: string; message: string; fraction?: number }
  | { type: "delta"; id: string; text: string }
  | { type: "usage"; id: string; input_tokens: number; output_tokens: number }
  | { type: "result"; id: string; text: string }
  | { type: "error"; id: string; kind: "rate_limited" | "auth" | "invalid_request" | "cancelled" | "internal"; message: string; retry_after_sec?: number | null };

export type JobEnvelope =
  | { kind: "started" }
  | { kind: "event"; event: ConnectorEvent }
  | { kind: "log"; id: string; text: string };

export type JobKind = "generate" | "revise" | "plan";
export type JobStatus = "queued" | "running" | "validating" | "retrying" | "done" | "failed" | "cancelled" | "paused";

export interface Job {
  id: string;
  kind: JobKind;
  clipId?: string;
  title: string;
  connectorId: string;
  model: string | null;
  status: JobStatus;
  message: string;
  attempt: number;
  startedAt: number | null;
  endedAt: number | null;
  createdAt: number;
  log: string;
  error?: string;
}

/** One speech model of the dictation catalog, as the backend reports it. */
export interface AudioModel {
  id: string;
  label: string;
  file: string;
  sizeBytes: number;
  downloaded: boolean;
  selected: boolean;
  isDefault: boolean;
  /** False = English only. */
  multilingual: boolean;
}

export interface AudioStatus {
  engine: boolean;
  dir: string;
  models: AudioModel[];
  downloading: string[];
}

export interface AudioDownloadEvent {
  id: string;
  state: "progress" | "done" | "error" | "cancelled";
  done: number;
  total: number;
  error: string | null;
}
