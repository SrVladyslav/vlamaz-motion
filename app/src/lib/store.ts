import { create } from "zustand";
import sdkJs from "../../../motion-sdk/dist/motion-sdk.js?raw";
import { extractJson } from "./clip";
import { MAX_RETRIES, PipelineError, replyFromTerminal, runClipPipeline, type ConnectorCall } from "./pipeline";
import { batchName, hydrateProject, readVersionHtml, readVersionProps, saveProjectFile, serializeProject, slugify, uid, versionFile, writeJobLog, writeVersion } from "./persist";
import { canGroup, clashing, makeGroup, readGroups, renameGroup as renameGroupProps, topLevel, ungroup as ungroupProps } from "./groups";
import { effectiveOrder, hideComponents, keepUserKeys, moveInOrder, patchStyle as patchStyleProps, readHidden, readOrder, readStyle, resetStyle as resetStyleProps, restoreHidden, type Move } from "./style";
import { changeSharedEffects, loadSharedEffects } from "./effects";
import { colorsIn, computedColorProblem, snapColors } from "./palette";
import { brandPlannerRule, setBrandAssets } from "./brand";
import { DIRECTOR_SYSTEM, MANUAL_SYSTEM, clipSystemPrompt, directorUserPrompt, fitDurations, generateUserPrompt, manualUserPrompt, normalizeDirector, normalizeManual, reviseUserPrompt, type PlannedClip, type TimeWindow } from "./prompts";
import { banRects } from "./banned";
import { PATH_WARNING, checkPath, measureCues, validateInSandbox } from "./sandbox";
import { changeEvents, DEFAULT_EVENTS, loadEvents } from "./events";
import { staleClips, timesSig } from "./sfx";
import { addManual, addRegion, deleteCue, dropClipSounds, newDesign, patchRegion, removeRegion } from "./sound/design";
import { applyEdit, CUSTOMIZE_SYSTEM, customizePrompt, parseEdit, inClipTime, regionSpans, type Listed } from "./sound/customize";
import { profileOf } from "./sound/profiles";
import { afterApply, historyRange, isDraft } from "./ranges";
import { CAMERA_EDIT_SYSTEM, applyWindow, cameraEditPrompt, insertBeat, parseCameraEdit, videoInWindow, wordsIn, type CameraWindow } from "./cameraEdit";
import { cameraDirections } from "./director";
import { guessCategory, planProject } from "./sound/project";
import { filePeak } from "./sound/stem";
import { punchlines, voiceActivity } from "./sound/voice";
import * as Music from "./music";
import { videoSounds } from "./musicVoice";
import type { SoundDesign, SoundRegion, VoiceMarker } from "./sound/schema";
import { DIRECTOR_SOUND_SYSTEM, directionSig, directorPrompt, needsDirection, parseDirection, type DirectorClip } from "./sound/soundDirector";
import { translate, useLang } from "@/i18n";
import { api, fileUrl, IMAGE_EXTENSIONS, motorFaces, motorVoice, runConnector, videoTranscribe, type ProjectSummary } from "./tauri";
import { nameFromPath, probeMedia } from "./media";
import { animationOf, clipStarts, locate, totalDuration } from "./timeline";
import { cutPoint, splitClip } from "./split";
import { defaultBox, lengthToFit } from "./mediaPlacement";
import { cameraRuns, cameraVoids, clipCameraParts, withoutClip, withoutItem } from "./camera";
import { alignWords } from "./align";
import { editTranscripts, subtitleBand, type CaptionBlock } from "./captions";
import { RECORDING_SYSTEM, normalizeRecording, recordingPrompt, spokenSentences } from "./recording";
import { planCamera, planFits } from "./cameraPlan";
import { AGENT_SYSTEM as CAMERA_AGENT_SYSTEM, agentPrompt as cameraAgentPrompt, clipShots, labelsBySound, parseAgentReply as parseCameraReply, sentencesFromLoudness, shotSignature, videoBeats, type VoiceAnalysis } from "./cameraAgent";
import { FORMAT_OF_ASPECT, loadAutoCenter, loadCameraOverrides, patchOverrides, saveAutoCenter, resolveCamera, saveCameraOverrides, slotRule, withCameraSettings, type CameraField, type CameraOverride, type CameraOverrides, type SlotRule } from "./cameraStyle";
import { type RangeBar,
  CANVAS,
  type AppSettings,
  type BanArea,
  type Clip,
  type ComponentInfo,
  type MediaPlacement,
  type CameraFormat,
  type CameraTake,
  type ConnectorInfo,
  type Job,
  type JobEnvelope,
  type LayoutOffsets,
  type CameraBeat,
  type CameraEntry,
  type CameraShots,
  type RangeRef,
  type LibraryItem,
  type MotorStatus,
  type LibraryKind,
  type Loudness,
  type MusicBlock,
  type ModelInfo,
  type Project,
  type Transcript,
  type PromptMode,
  type SemanticEvent,
  type SfxChoice,
  type SlotState,
  type StylePatch,
  type StyleTemplate,
} from "./types";

export const SDK_JS: string = sdkJs;

/** What the user can say about an uploaded file. */
export type SoundMeta = Pick<LibraryItem, "name" | "effect" | "event" | "category" | "peakSec" | "gainDb" | "tags">;

/** What a script agent is asked for. */
export interface ScriptRequest {
  mode: PromptMode;
  /** auto: the idea; manual: the user's own script. */
  text: string;
  /** auto: the length all clips must add up to (undefined = the director decides). */
  seconds?: number;
  camera: boolean;
  banned?: BanArea[];
  /** Rewrite of one clip's script. */
  single?: boolean;
  /** The script that clip has now. */
  current?: string;
}

/** One request to the model (see `askModel`). */
export interface AskRequest<T> {
  title: string;
  system: string;
  prompt: string;
  /** The usable result in the reply, or null to ask again. */
  parse: (reply: string) => T | null;
  onJob?: (jobId: string) => void;
  clipId?: string;
  /** The job's message when it worked. */
  done?: (result: T) => string;
}

export interface NewClipSpec {
  name?: string;
  banned?: BanArea[];
  mode: PromptMode;
  text: string;
  idea?: string;
  script?: string;
  durationSec: number | null; // null = auto duration
  cameraOn: boolean;
  /** The clip starts this camera video (it runs on into the following clips). */
  cameraTake?: CameraTake;
}

export interface PlanFlow {
  stage: "planning" | "review" | "error";
  script: string;
  clips: (PlannedClip & { id: string; mode: PromptMode; cameraOn: boolean; banned: BanArea[] })[];
  error?: string;
  jobId?: string;
  mode: PromptMode;
  /** Planned from this recording: the lengths follow the video, and the first clip starts it. */
  recording?: string;
}

interface State {
  ready: boolean;
  settings: AppSettings | null;
  connectors: ConnectorInfo[];
  models: Record<string, ModelInfo[]>;
  styles: StyleTemplate[];
  projects: ProjectSummary[];
  project: Project | null;
  htmlCache: Record<string, string>;
  selectedClipId: string | null;
  playhead: number;
  playing: boolean;
  /** The bottom tab. "scripts" is script mode: the Script generator takes the video's place. */
  tab: "timeline" | "process" | "scripts" | "settings";
  /** The "Generate" box of the left panel. */
  genText: string;
  genMode: PromptMode;
  setGenText(text: string): void;
  /** The uploaded recording the Manual text was transcribed from (a camera library item). */
  genRecording: string | null;
  setGenRecording(itemId: string | null): void;
  /** Adds a camera video, transcribes it and puts its words in the Manual prompt box. */
  uploadRecording(source: string): Promise<void>;
  transcribing: { itemId: string; value: number } | null;
  /** Times every word of a camera video (kept on the library item). Null = it failed or was cancelled. */
  transcribeItem(itemId: string): Promise<Transcript | null>;
  cancelTranscribe(): void;
  setGenMode(mode: PromptMode): void;
  /** Set by the Script generator: true = leaving the project must wait (unsaved script); `then` runs later. */
  leaveGuard: ((then: () => void) => boolean) | null;
  zoom: number;
  jobs: Job[];
  pausedUntil: number | null;
  undoStack: string[];
  redoStack: string[];
  notice: string | null;
  addDialogIndex: number | null;
  planFlow: PlanFlow | null;
  rightTab: "general" | "components";
  setRightTab(t: State["rightTab"]): void;
  /** Components reported by each clip's iframe (keyed by clip id). */
  componentsByClip: Record<string, ComponentInfo[]>;
  setComponents(clipId: string, list: ComponentInfo[]): void;
  /** The selection: component ids and group ids, in the order they were picked. */
  selectedComponentIds: string[];
  /** The last item picked (the one the panels show first). Always `selectedComponentIds.at(-1)`. */
  selectedComponentId: string | null;
  /** Selects one item (or clears the selection with null). */
  selectComponent(id: string | null): void;
  /** Ctrl+click: adds the item to the selection, or removes it if it is already in. */
  toggleComponent(id: string): void;
  selectComponents(ids: string[]): void;
  /** Puts the selected components of the shown clip in a new group named `name`. Returns false if they cannot be grouped. */
  groupSelection(clipId: string, name: string): boolean;
  ungroup(clipId: string, groupId: string): void;
  /** Deletes components from the clip's picture (`_hidden` prop); the clip's code is not touched. */
  removeComponents(clipId: string, ids: string[]): void;
  /** Brings back every deleted component of the clip. */
  restoreComponents(clipId: string): void;
  renameGroup(clipId: string, groupId: string, name: string): void;
  /** The name popup: creating a group from the selection, or renaming one. */
  groupDialog: { clipId: string; groupId?: string } | null;
  setGroupDialog(d: State["groupDialog"]): void;
  openDialog: boolean;
  setOpenDialog(open: boolean): void;
  newProjectOpen: boolean;
  setNewProjectOpen(open: boolean): void;
  saveNow(): Promise<void>;
  /** Writes a drag result (or a reset) into the clip's `_layout` prop. */
  setLayout(clipId: string, layout: LayoutOffsets, opts?: { commit?: boolean }): void;
  /** Moves each of these components to the horizontal middle of the canvas; its height on screen stays. */
  centerHorizontally(clipId: string, ids: string[]): void;
  /** Writes one component's look overrides (text, colors, border, padding, size...) into the clip's `_style` prop. */
  setStyle(clipId: string, componentId: string, patch: StylePatch, opts?: { commit?: boolean }): void;
  resetStyle(clipId: string, componentId: string): void;
  /** Moves a component in the layer order (back to front, `_order` prop). */
  moveLayer(clipId: string, componentId: string, to: Move | number): void;
  /** Sends a message to the iframe of the clip being shown (set by the Player). */
  frameCommand: ((msg: Record<string, unknown>) => void) | null;
  setFrameCommand(fn: State["frameCommand"]): void;


  init(): Promise<void>;
  refreshConnectors(): Promise<void>;
  enableConnector(id: string, hash: string, acknowledged: boolean): Promise<void>;
  disableConnector(id: string): Promise<void>;
  loadModels(connectorId: string): Promise<void>;
  refreshSettings(): Promise<void>;

  createProject(name: string): Promise<void>;
  openProject(id: string): Promise<void>;
  /** Saves and returns to the Welcome screen. Refuses while jobs are running. */
  closeProject(): Promise<void>;
  /** Permanently deletes a project folder. If it is the open one, returns to the Welcome screen first. */
  deleteProject(id: string): Promise<void>;
  updateProject(patch: Partial<Pick<Project, "name" | "aspect" | "fps" | "styleId" | "cameraEnabled" | "connectorId" | "model" | "subtitles">>): void;
  /** Writes subtitle lines the user corrected into the videos' transcripts (one undo step). */
  editSubtitles(edits: { block: CaptionBlock; text: string }[]): void;
  /** Puts the subtitles where they were dragged; `commit` on the first move of a drag. */
  moveSubtitles(pos: { x: number; y: number }, commit: boolean): void;

  /** "My elements": the slide-up library over the left panel. */
  libraryOpen: boolean;
  setLibraryOpen(open: boolean): void;
  libraryTab: LibraryKind;
  setLibraryTab(tab: LibraryKind): void;
  /** Sound effects that every project sees (the `effects/` folder), next to the project's own library. */
  sharedEffects: LibraryItem[];
  /** Copies a file into the project's library (or, for a `shared` effect, the effects folder) and adds it to the list. Null when it was refused (the notice says why). */
  addLibraryItem(kind: LibraryKind, source: string, meta?: Partial<SoundMeta>, shared?: boolean): Promise<LibraryItem | null>;
  updateLibraryItem(id: string, patch: Partial<SoundMeta>): void;
  /** The semantic events sounds are tagged with (shared by all projects). */
  events: SemanticEvent[];
  saveEvents(change: (list: SemanticEvent[]) => SemanticEvent[]): Promise<void>;
  /** Also takes the event off the sounds that had it. */
  removeEvent(key: string): Promise<void>;
  /** "Apply effects" and the picked sounds of one component. `undefined` in the patch means "automatic" again. */
  setSfx(clipId: string, componentId: string, patch: SfxChoice): void;
  /** Measures when components appear in the clips that have sounds and were changed since. */
  syncCues(): Promise<void>;
  /** "Add Effects" is at work. */
  addingEffects: boolean;
  /** What "Add Effects" is doing now. */
  effectsStage: string | null;
  /** Non-null while it asks whether the motor may run. */
  motorAsk: ((yes: boolean) => void) | null;
  /**
   * The one button for sound: listens to the voice, gives the components of new or changed clips (`all`: of every
   * clip) their semantic events, and turns sound design on. The camera is left alone.
   */
  addEffects(all?: boolean): Promise<void>;
  cancelEffects(): void;
  /** The sound picked on the effects lane (the right panel shows it). */
  selectedCueId: string | null;
  selectCue(id: string | null): void;
  /** The block picked on the background music lane (the right panel shows it), and its picked keyframe. */
  selectedMusicId: string | null;
  selectedKey: number | null;
  selectMusic(id: string | null, key?: number | null): void;
  /** Puts a music track on the lane at `time` seconds. */
  addMusic(itemId: string, time: number): void;
  /** Changes the blocks. `commit: false` for the middle of a drag. */
  editMusic(change: (blocks: MusicBlock[]) => MusicBlock[], opts?: { commit?: boolean }): void;
  removeMusic(id: string): void;
  /** Cuts a block in two at `time` seconds of the timeline. */
  splitMusic(id: string, time: number): void;
  /** The block "Adapt volume" is measuring. */
  adaptingMusic: string | null;
  /** Writes the keyframes that keep a block's music under the voice. */
  adaptMusic(id: string): Promise<void>;
  /** The effects lane shows one line instead of a row per overlapping sound. */
  effectsCollapsed: boolean;
  toggleEffectsCollapsed(): void;
  /** The sound settings, in the right panel. */
  soundOpen: boolean;
  /** Range bars (drawn on the clips): the selected one, the prompt that is open and what is being worked on. */
  selectedRangeId: string | null;
  selectRange(id: string | null): void;
  /** Unselects the bar; one nothing was applied to disappears. */
  deselectRange(): void;
  /** A bar or one of its handles is being dragged (Esc then cancels the drag). */
  rangeDragging: boolean;
  /** Replaces the bars (drawing and dragging; no undo step of its own). */
  setRanges(ranges: RangeBar[]): void;
  /** Deletes a bar. The sounds changed from it go back; the animation stays as it is. */
  removeRange(id: string): void;
  rangeDialog: { id: string; kind: "audio" | "anim" | "camera" } | null;
  openRangeDialog(d: State["rangeDialog"]): void;
  /** The bar and the sound region being worked on. */
  regionBusyId: string | null;
  animBusyId: string | null;
  /** Asks the model to change the sounds under a bar. */
  applyAudio(rangeId: string, prompt: string): Promise<void>;
  /** Asks the model to change the animations under a bar, in every clip it covers. */
  applyAnimation(rangeId: string, prompt: string): Promise<void>;
  /** Asks the model to change what the camera does under a bar. The animation is not touched. */
  applyCamera(rangeId: string, prompt: string): Promise<void>;
  /** Shows the bar a history entry was made from, or hides it again. */
  showRange(clipId: string, entry: { id: string; note: string; range?: RangeRef }): void;
  /** Back to the camera of a "Modify camera" history entry. */
  restoreCamera(clipId: string, entryId: string): void;
  cancelRange(): void;
  setSoundOpen(open: boolean): void;
  /** Changes the project's sound design. `commit: false` for the middle of a drag; `enable: false` leaves it off. */
  editSound(change: (design: SoundDesign) => SoundDesign, opts?: { commit?: boolean; enable?: boolean }): void;
  /** Puts a sound on the timeline by hand, at `time` seconds. */
  addSound(time: number, assetId: string): void;
  removeCue(id: string): void;
  /** Moves an effect between the open project and the shared folder, saving `patch` with it. */
  setEffectScope(id: string, shared: boolean, patch: Partial<SoundMeta>): Promise<void>;
  /** Deletes the file and every take that uses it. Forgets the undo history (it could not bring the file back). */
  removeLibraryItem(id: string): Promise<void>;
  /** A library item being dragged towards the timeline (pointer based: the window's file drop would break HTML5 drag and drop). */
  /** Puts a library video or photo into a clip at a canvas point and selects it. */
  addMedia(clipId: string, itemId: string, point: { x: number; y: number }): void;
  updateMedia(clipId: string, id: string, patch: Partial<MediaPlacement>, opts?: { commit?: boolean }): void;
  /** Set while the user is asked whether a clip should be lengthened to fit a dropped video. */
  mediaLength: { clipId: string; itemId: string } | null;
  closeMediaLength(): void;
  libraryDrag: { itemId: string; x: number; y: number } | null;
  setLibraryDrag(d: State["libraryDrag"]): void;
  /** The "camera video" popup of one clip. `itemId` = a video already picked (dropped), which skips the first step. */
  cameraDialog: { clipId: string; itemId?: string; /** Open on a new, empty "+" tab after the clip's videos. */ addNew?: boolean; /** Start a video of the clip's own (cutting the one that runs into it) instead of editing the chain that runs into it. */ takeOver?: boolean } | null;
  openCameraDialog(d: State["cameraDialog"]): void;
  /** A library video was dropped on a clip's camera line: opens the framing popup (asking first if the clip already shows a video). */
  requestCameraVideo(clipId: string, itemId: string): void;
  /** Sets the videos a clip starts, in order (none = removes them). `clearTakesOf` = following clips whose own video the new ones replace. */
  setCameraChain(clipId: string, takes: CameraTake[], opts?: { clearTakesOf?: string[] }): void;
  /** The camera slot fades out (or not) when the videos that `clipId` started have ended. */
  setCameraFade(clipId: string, on: boolean): void;
  /** Smooth transition into `clipId` from the previous clip, taking `seconds` (undefined = a plain cut again). */
  setCameraGlide(clipId: string, seconds: number | undefined): void;
  /** "Static camera": no zooms, layouts or spot changes in this clip (on) or the moves again (off). */
  setCameraStatic(clipId: string, on: boolean): void;
  /** The project's gentle camera movement and spot changes. */
  setCameraMotion(on: boolean): void;
  /** Picks another path for a clip's camera slot and lays the clip out around it. */
  shuffleCamera(clipId: string): void;
  /** Non-null while "Adapt camera" listens (0..1 of the video being analyzed). */
  adapting: { value: number } | null;
  /** Sets each clip's camera moves from what is said in its video. */
  /** With a clip: only that one, also when its moves were set by hand. */
  adaptCamera(clipId?: string): Promise<void>;
  cancelAdapt(): void;
  /** The user's own list of moves for a clip (it is then kept by "Adapt camera"); null = back to gentle movement. */
  setCameraShots(clipId: string, beats: CameraBeat[] | null): void;
  /** A new move at the playhead, holding what the camera does there now. */
  addCameraMove(clipId: string): void;
  /** Where the slot is at the start and end of the clip's current version, as the loaded clip reported it (no undo step; nothing happens when it is the same). */
  setCameraEdges(clipId: string, edges: { start: SlotState; end: SlotState } | null): void;
  /** Cuts or stretches the clip the videos of `clipId` end in so that clip ends together with them. */
  syncClipToCamera(clipId: string): void;

  /** "Auto center face": the framing of camera videos follows the face. */
  autoCenter: boolean;
  setAutoCenter(on: boolean): void;
  /** Null until asked. */
  motor: MotorStatus | null;
  refreshMotor(): Promise<void>;
  setMotorEnabled(on: boolean): Promise<void>;
  /** Finds the face in the project's camera videos that were not looked at yet (needs the motor). */
  findFaces(): Promise<void>;
  /** What the user changed in Settings > Camera, per canvas format, over the style template. */
  cameraOverrides: CameraOverrides;
  /** A field set to `undefined` goes back to the style template's value. */
  setCameraOverride(format: CameraFormat, patch: Partial<Record<CameraField, CameraOverride[CameraField] | undefined>>): void;
  /** Back to the style template's values: the given fields, or all of the format. */
  resetCameraOverride(format: CameraFormat, fields?: CameraField[]): void;

  /** One request to the model as a job of its own, retried until `parse` accepts the reply. Throws PipelineError. */
  askModel<T>(req: AskRequest<T>): Promise<T>;

  /** Runs the script agent of the mode (director or manual) as one job. Throws PipelineError. */
  writeScript(req: ScriptRequest, opts?: { title?: string; clipId?: string; onJob?: (jobId: string) => void; /** Plan from this recording (a camera library item with a transcript). */ recording?: string }): Promise<PlannedClip[]>;
  /** Writes the scripts and opens the review popup. `name` names the first clip. */
  startPlan(req: ScriptRequest, opts?: { insertAt?: number; name?: string }): Promise<void>;
  confirmPlan(clips: PlanFlow["clips"]): void;
  closePlan(): void;

  patchClip(id: string, patch: Partial<Clip>, opts?: { commit?: boolean }): void;
  setClipDuration(id: string, seconds: number): void;
  setProps(id: string, props: Record<string, unknown>): void;
  deleteClip(id: string): void;
  /** Cuts the clip under the playhead in two there (nothing is generated or changed on screen). */
  splitAtPlayhead(): void;
  moveClip(id: string, dir: -1 | 1): void;
  restoreVersion(id: string, index: number): Promise<void>;
  revise(id: string, request: string, componentIds?: string[] | null): void;
  /** Writes the clip's script again (nothing is generated). `adapt` keeps the current one and fits it to the boundaries. */
  rewriteScript(id: string, adapt?: boolean): void;
  regenerate(id: string): void;
  cancelJob(jobId: string): void;
  clearFinishedJobs(): void;
  commit(): void;
  undo(): Promise<void>;
  redo(): Promise<void>;

  select(id: string | null): void;
  setPlayhead(t: number): void;
  setPlaying(p: boolean): void;
  setTab(t: State["tab"]): void;
  setZoom(z: number): void;
  setNotice(n: string | null): void;
  exportOpen: boolean;
  setExportOpen(open: boolean): void;
  openAddDialog(index: number | null): void;
  getClipHtml(clip: Clip): Promise<string | null>;
  currentStyle(): StyleTemplate;
  /** Saves a style template and selects it. A built-in one, or `asNew`, is saved as a copy. Returns its id. */
  saveStyle(template: StyleTemplate, asNew?: boolean): Promise<string>;
}

const UNDO_LIMIT = 100;
/** Where the confirmed plan goes in the timeline (null = the end). */
let planInsertAt: number | null = null;

/** Short-lived "saved" marker the TopBar shows next to the Save button. */
export const savedAt = { t: 0 };
const flashListeners = new Set<() => void>();
export const onSaved = (cb: () => void) => (flashListeners.add(cb), () => flashListeners.delete(cb));
function flashSaved() {
  savedAt.t = Date.now();
  flashListeners.forEach((l) => l());
}
let saveTimer: ReturnType<typeof setTimeout> | null = null;

function budgetKey(): string {
  return `vlamaz.jobs.${new Date().toISOString().slice(0, 10)}`;
}
function jobsToday(): number {
  return Number(localStorage.getItem(budgetKey()) ?? 0);
}
function countJob(): void {
  localStorage.setItem(budgetKey(), String(jobsToday() + 1));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export const useStore = create<State>((set, get) => {
  // ------------------------------------------------------------ helpers
  const patchProject = (fn: (p: Project) => Project) => {
    const p = get().project;
    if (!p) return;
    set({ project: fn(p) });
    scheduleSave();
  };
  /** Items of an older project have no length yet: read it from the files (not an edit, so no undo step). */
  async function measureLibrary(project: Project) {
    for (const item of project.library.filter((i) => i.durationSec <= 0)) {
      const info = await probeMedia(fileUrl(await api.absPath(project.id, item.file)), item.kind === "effect" || item.kind === "music" ? "audio" : "video");
      if (info.durationSec <= 0 || get().project?.id !== project.id) continue;
      patchProject((p) => ({ ...p, library: p.library.map((i) => (i.id === item.id ? { ...i, ...info } : i)) }));
    }
  }
  async function refreshSharedEffects() {
    try {
      set({ sharedEffects: await loadSharedEffects() });
      set({ events: await loadEvents() });
    } catch (e) {
      set({ sharedEffects: [], notice: translate("lib.sharedFailed", { error: String(e) }) });
    }
  }
  /** Which "Adapt camera" run is current (a stopped one finds it has moved on), and its model job. */
  let adaptRun = 0;
  let adaptJob: string | undefined;
  let findingFaces = false;
  async function findFaces() {
    if (findingFaces) return;
    findingFaces = true;
    const tried = new Set<string>();
    try {
      for (;;) {
        const p = get().project;
        if (!p || !get().autoCenter || !get().motor?.enabled || !get().motor?.faces) return;
        const item = p.library.find((i) => i.kind === "camera" && !i.face && !tried.has(i.id));
        if (!item) return;
        tried.add(item.id);
        try {
          const found = await motorFaces(p.id, item.file, item.durationSec);
          // not an edit (it is read from the file), so no undo step
          if (get().project?.id === p.id) patchProject((proj) => ({ ...proj, library: proj.library.map((i) => (i.id === item.id ? { ...i, face: found.face } : i)) }));
        } catch (e) {
          set({ notice: translate("motor.facesFailed", { file: item.name, error: String(e) }) });
        }
      }
    } finally {
      findingFaces = false;
    }
  }
  const changeShared = async (change: (list: LibraryItem[]) => LibraryItem[]) => set({ sharedEffects: await changeSharedEffects(change) });

  /** Plays a clip in the sandbox and stores when its components show. Null when it cannot be loaded. */
  async function measureClip(clipId: string) {
    const p = get().project;
    const clip = p?.clips.find((c) => c.id === clipId);
    if (!p || !clip || clip.current < 0) return null;
    const html = await get().getClipHtml(clip);
    if (!html) return null;
    const { w, h } = CANVAS[p.aspect];
    // the whole animation, also of a cut clip: both halves read the same measure
    const config = { width: w, height: h, duration: animationOf(clip).of, props: clip.props ?? undefined, style: get().currentStyle(), camera: p.cameraEnabled && clip.cameraOn };
    const measured = await measureCues(html, config, SDK_JS, clipId);
    if (measured && get().project?.id === p.id) {
      const named = measured.components.filter((c) => c.type !== "camera");
      const x = Object.fromEntries(named.filter((c) => c.rect).map((c) => [c.id, Math.round(((c.rect!.x + c.rect!.w / 2) / w) * 100) / 100]));
      const names = Object.fromEntries(named.map((c) => [c.id, c.content || c.name].map((v) => String(v).slice(0, 60)) as [string, string]));
      patchSfx(clipId, (sfx) => ({ ...sfx, times: { sig: timesSig(clip), at: measured.at, events: measured.events, series: measured.series, diagnostics: measured.diagnostics, x, names } }));
    }
    return measured;
  }
  let cueQueue: Promise<unknown> = Promise.resolve();
  /** Where an uploaded sound hits and what kind it is: the motor's answer when it may run, else from the samples and the name. */
  async function analyzeSound(project: string, file: string, shared: boolean, name: string, meta?: Partial<SoundMeta>): Promise<Partial<LibraryItem>> {
    let found: { peakTime: number; category: string | null } | null = null;
    if (get().motor?.enabled) found = await api.motorSound(project, file, shared).catch(() => null);
    const peakSec = meta?.peakSec ?? found?.peakTime ?? (await filePeak(project, file, shared).catch(() => null)) ?? 0;
    const category = meta?.category ?? guessCategory(name) ?? (found?.category as LibraryItem["category"]) ?? undefined;
    return { peakSec, ...(category && { category }), ...(meta?.gainDb !== undefined && { gainDb: meta.gainDb }), provenance: "imported by you" };
  }

  /** While one "Add Effects" press runs, its steps share one undo step. */
  let undoHeld = false;
  let effectsRun = 0;
  let effectsJob: string | undefined;

  /**
   * The motor listens to the camera videos for the lines that stand out. Null when it did not (no video, no motor, or
   * the user did not turn it on): Add Effects works without it.
   */
  async function listenToVoice(stopped: () => boolean): Promise<VoiceMarker[] | null> {
    const p = get().project!;
    const items = [...new Map(cameraRuns(p.clips, p.library).map((r) => [r.item.id, r.item])).values()];
    if (!items.length) return null;
    await get().refreshMotor();
    let motor = get().motor;
    if (motor?.installed && !motor.enabled) {
      // it is code from a folder the user can change: it runs only when they say so
      const yes = await new Promise<boolean>((resolve) => set({ motorAsk: (v) => (set({ motorAsk: null }), resolve(v)) }));
      if (!yes || stopped()) return null;
      await get().setMotorEnabled(true);
      motor = get().motor;
    }
    const speech = ["medium", "small", "base", "tiny"].find((s) => motor?.speech.includes(s));
    if (!motor?.enabled || !motor.audio || !speech) return null;
    const out: VoiceMarker[] = [];
    for (const [i, item] of items.entries()) {
      try {
        const voice = await motorVoice<VoiceAnalysis>(p.id, item.file, speech, (v) => !stopped() && set({ effectsStage: translate("fx.stageListen", { percent: Math.round(((i + v) / items.length) * 100) }) }));
        out.push(...punchlines(item.id, voice.sentences));
      } catch (e) {
        if (!stopped()) set({ notice: translate("adapt.motorFailed", { error: String(e) }) });
        return null;
      }
      if (stopped()) return null;
    }
    return out;
  }

  /**
   * The sound director reads each clip's script and code (see `sound/soundDirector.ts`). Returns what to tell the user
   * when it could not. Clips it already heard stay as they are; `all` asks again.
   */
  async function directSound(all: boolean, stopped: () => boolean): Promise<string | null> {
    const project = get().project!;
    const connected = get().connectors.some((c) => c.id === project.connectorId && c.status === "enabled");
    const clips = project.clips.filter((c) => c.current >= 0 && c.status === "ready");
    const pending = clips.filter((c) => all || needsDirection(c));
    let failed = 0;
    let error: string | null = null;
    for (const [i, clip] of (connected ? pending : []).entries()) {
      set({ effectsStage: translate("fx.stageRead", { n: i + 1, total: pending.length }) });
      const measured = await measureClip(clip.id);
      if (stopped()) return null;
      if (!measured) {
        failed++;
        continue;
      }
      const now = get().project!.clips.find((c) => c.id === clip.id)!;
      const html = await readVersionHtml(project.id, now.versions[now.current].batch, versionFile(clip, now.versions[now.current]));
      const input: DirectorClip = {
        clipId: clip.id,
        name: now.name,
        duration: animationOf(now).of,
        script: now.script ?? "",
        prompt: now.prompt,
        idea: now.idea ?? "",
        html,
        components: measured.components,
        at: measured.at,
        events: now.sfx?.times?.events ?? [],
        series: now.sfx?.times?.series ?? [],
      };
      const sig = directionSig(now);
      try {
        const direction = await get().askModel({
          title: translate("job.titleEffects"),
          clipId: clip.id,
          system: DIRECTOR_SOUND_SYSTEM,
          prompt: directorPrompt(input, [...get().project!.library, ...get().sharedEffects].filter((x) => x.kind === "effect"), profileOf(baseStyleOf(get().project!)).notes),
          onJob: (id) => (effectsJob = id),
          parse: (reply) => parseDirection(reply, input, sig),
          done: () => translate("job.done"),
        });
        if (stopped()) return null;
        patchSfx(clip.id, (sfx) => ({ ...sfx, direction }));
      } catch (e) {
        if (stopped()) return null;
        // the sounds of the timeline itself do not need the model
        error = translate("sfx.error", { error: (e as Error).message ?? String(e) });
      }
    }
    // without the model, what repeats and what the clips declare still sounds
    if (!connected) {
      for (const clip of clips) {
        await measureClip(clip.id);
        if (stopped()) return null;
      }
      return translate("fx.noConnector");
    }
    return error ?? (failed ? translate("sfx.failed", { n: failed }) : null);
  }
  let regionRun = 0;
  let regionJob: string | undefined;
  /** Which animation change of a range bar is current, and the clips it revises. */
  let animRun = 0;
  let animClips: string[] = [];

  async function customize(id: string, prompt: string, stopped: () => boolean): Promise<void> {
    const region = () => get().project?.soundDesign?.regions?.find((r) => r.id === id);
    await get().syncCues();
    const first = region();
    if (stopped() || !first) return;
    const applied: NonNullable<SoundRegion["applied"]> = [];
    for (const { clip } of regionSpans(get().project!.clips, first)) {
      if (clip.current < 0 || clip.status !== "ready") continue;
      const measured = await measureClip(clip.id);
      if (stopped()) return;
      if (!measured) throw new Error(translate("sfx.failed", { n: 1 }));
      const project = get().project!;
      const span = regionSpans(project.clips, first).find((s) => s.clip.id === clip.id);
      if (!span) continue;
      const now = span.clip;
      const start = clipStarts(project.clips)[span.index];
      const sound = planProject(project, get().events, get().sharedEffects, get().styles);
      const overrides = project.soundDesign?.overrides ?? {};
      const events = sound.events.filter((e) => e.clipId === clip.id && e.source !== "manual" && e.time - start >= span.from - 1e-6 && e.time - start < span.to);
      const heard = new Set(sound.cues.filter((c) => !c.locked).map((c) => c.id));
      const listed: Listed[] = events.filter((e) => heard.has(e.id) && !overrides[e.id]?.deleted).map((event, n) => ({ ref: `s${n + 1}`, event, at: event.time - start }));
      const measuredClip: DirectorClip = {
        clipId: clip.id,
        name: now.name,
        duration: animationOf(now).of,
        script: now.script ?? "",
        prompt: now.prompt,
        idea: now.idea ?? "",
        html: await readVersionHtml(project.id, now.versions[now.current].batch, versionFile(clip, now.versions[now.current])),
        components: measured.components,
        at: measured.at,
        events: now.sfx?.times?.events ?? [],
        series: now.sfx?.times?.series ?? [],
      };
      const input = inClipTime(measuredClip, now);
      const window = { from: span.from, to: span.to };
      const edit = await get().askModel({
        title: translate("job.titleEffects"),
        clipId: clip.id,
        system: CUSTOMIZE_SYSTEM,
        prompt: customizePrompt(input, [...project.library, ...get().sharedEffects].filter((x) => x.kind === "effect"), profileOf(baseStyleOf(project)).notes, window, listed, prompt),
        onJob: (job) => (regionJob = job),
        parse: (reply) => parseEdit(reply, now.durationSec, window, listed.map((l) => l.ref)),
        done: () => translate("job.done"),
      });
      if (stopped()) return;
      applied.push({ clipId: clip.id, from: span.from / now.durationSec, to: span.to / now.durationSec, sounds: applyEdit(span, start, events, listed, edit, () => uid("c")) });
    }
    if (applied.length && region()) {
      get().editSound((d) => patchRegion(d, id, { applied }), { commit: false });
      set({ notice: translate("fx.customDone") });
    }
  }

  let cameraJob: string | undefined;

  /**
   * Changes what the camera does in `window` of a clip: the model names the moves, the rest of the clip keeps its own.
   * False = nothing changed (and why is in the notice).
   */
  async function editCamera(clipId: string, window: CameraWindow, request: string, stopped: () => boolean): Promise<boolean> {
    const p = get().project!;
    const index = p.clips.findIndex((c) => c.id === clipId);
    const clip = p.clips[index];
    const runs = cameraRuns(p.clips, p.library);
    const no = (key: "camedit.off" | "camedit.noVideo") => (set({ notice: translate(key, { name: clip.name }) }), false);
    if (!p.cameraEnabled || !clip.cameraOn) return no("camedit.off");
    if (!videoInWindow(p.clips, runs, index, window)) return no("camedit.noVideo");
    const directionOpts = { aspect: p.aspect, cameraEnabled: p.cameraEnabled, motion: p.cameraMotion !== false };
    const beats = cameraDirections(p.clips, runs, directionOpts)[index]?.beats ?? [];
    const edit = await get().askModel({
      title: translate("camedit.job", { name: clip.name }),
      clipId,
      system: CAMERA_EDIT_SYSTEM,
      prompt: cameraEditPrompt({ duration: clip.durationSec, window, beats, words: wordsIn(p.clips, runs, index, window), slotOnly: !!clip.banned?.length, request }),
      onJob: (id) => (cameraJob = id),
      parse: (reply) => parseCameraEdit(reply, window),
      done: () => translate("job.done"),
    });
    if (stopped()) return false;
    const now = get().project!;
    const at = now.clips.findIndex((c) => c.id === clipId);
    if (at < 0) return false;
    const current = now.clips[at];
    const whole = window.from <= 0.05 && window.to >= current.durationSec - 0.05;
    const still = !!edit.still && whole;
    // "keep it as it is" with a note: nothing to change
    if (!still && !edit.beats.length) return set({ notice: edit.note ?? translate("camedit.nothing") }), false;
    const nowRuns = cameraRuns(now.clips, now.library);
    const nowBeats = cameraDirections(now.clips, nowRuns, directionOpts)[at]?.beats ?? [];
    const next = still ? nowBeats : applyWindow(nowBeats, window, edit.beats, current.durationSec);
    if (!still && !current.cameraStatic && JSON.stringify(next) === JSON.stringify(nowBeats)) return set({ notice: edit.note ?? translate("camedit.nothing") }), false;
    const shots: CameraShots | undefined = still ? current.cameraShots : { beats: next, source: "manual", sig: shotSignature(now.clips, nowRuns, at) };
    get().commit();
    const range = { local: window.from, duration: window.to - window.from, prompt: request };
    const history = current.cameraHistory ?? [{ id: uid("cam"), createdAt: Date.now() - 1, note: translate("camedit.before"), shots: current.cameraShots, static: current.cameraStatic }];
    const entry: CameraEntry = { id: uid("cam"), createdAt: Date.now(), note: request, shots, static: still || undefined, range };
    patchClipLocal(clipId, { cameraShots: shots, cameraStatic: still || undefined, cameraEdges: undefined, cameraHistory: [...history, entry] });
    if (edit.note) set({ notice: edit.note });
    return true;
  }

  /** A change was applied from a bar: the history remembers where, so the bar goes. */
  function dropAppliedBar(rangeId: string) {
    const bars = get().project?.ranges;
    if (!bars?.some((r) => r.id === rangeId)) return;
    get().setRanges(afterApply(bars, rangeId));
    if (get().selectedRangeId === rangeId && !get().project!.ranges!.some((r) => r.id === rangeId)) set({ selectedRangeId: null });
  }

  const selection = (ids: string[]) => ({ selectedComponentIds: ids, selectedComponentId: ids[ids.length - 1] ?? null });
  const patchClipLocal = (id: string, patch: Partial<Clip>) =>
    patchProject((p) => ({ ...p, clips: p.clips.map((c) => (c.id === id ? { ...c, ...patch } : c)) }));
  const patchSfx = (id: string, change: (sfx: NonNullable<Clip["sfx"]>) => Clip["sfx"]) =>
    patchProject((p) => ({ ...p, clips: p.clips.map((c) => (c.id === id ? { ...c, sfx: change(c.sfx ?? {}) } : c)) }));

  /** Back to the Welcome screen: forgets everything about the open project. */
  const leaveProject = async () => {
    set({
      project: null,
      undoStack: [],
      redoStack: [],
      selectedClipId: null,
      ...selection([]),
      componentsByClip: {},
      playhead: 0,
      playing: false,
      htmlCache: {},
      exportOpen: false,
      selectedRangeId: null,
      rangeDialog: null,
      planFlow: null,
      openDialog: false,
      newProjectOpen: false,
      projects: await api.projects(),
      tab: "timeline",
      genText: "",
      genRecording: null,
    });
  };

  function scheduleSave() {
    if (saveTimer) clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      const p = get().project;
      if (p) void saveProjectFile(p).catch((e) => set({ notice: translate("notice.saveFailed", { error: String(e) }) }));
    }, 400);
  }

  const patchJob = (id: string, patch: Partial<Job>) => set((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? { ...j, ...patch } : j)) }));
  const addJob = (job: Job) => set((s) => ({ jobs: [job, ...s.jobs].slice(0, 200) }));
  const appendLog = (id: string, text: string) =>
    set((s) => ({ jobs: s.jobs.map((j) => (j.id === id ? { ...j, log: (j.log + text).slice(-20000) } : j)) }));

  function connectorFor(p: Project): { id: string; model: string | null } {
    const id = p.connectorId ?? get().connectors.find((c) => c.status === "enabled")?.id ?? null;
    if (!id) throw new PipelineError(translate("notice.noConnector"), "invalid_request");
    return { id, model: p.model };
  }

  const baseStyleOf = (p: Project): StyleTemplate => get().styles.find((s) => s.id === p.styleId) ?? get().styles[0];
  /** The project's style template with its camera section resolved for the project's format (template + the user's settings). */
  const styleOf = (p: Project): StyleTemplate => withCameraSettings(baseStyleOf(p), p.aspect, get().cameraOverrides);
  /** The camera slot's default size and the proportion its sizes keep, for the model. */
  const slotOf = (p: Project): SlotRule => slotRule(resolveCamera(baseStyleOf(p), get().cameraOverrides, FORMAT_OF_ASPECT[p.aspect]), p.aspect);

  /** One connector call with live status. Handles queue pause on rate limits. */
  async function callConnector(jobId: string, call: ConnectorCall, attempt: number): Promise<string> {
    let internalRetried = false;
    for (let limited = 0; ; limited++) {
      const until = get().pausedUntil;
      if (until && until > Date.now()) {
        patchJob(jobId, { status: "paused", message: translate("job.pausedUntil", { time: new Date(until).toLocaleTimeString(useLang.getState().lang) }) });
        await sleep(Math.min(2000, until - Date.now()));
        continue;
      }
      const budget = get().settings?.dailyBudget;
      if (budget && jobsToday() >= budget) {
        throw new PipelineError(translate("notice.budget", { budget }), "invalid_request");
      }
      const p = get().project!;
      const { id: connectorId, model } = connectorFor(p);
      const backendId = `${jobId}-a${attempt}-${limited}`;
      patchJob(jobId, { status: attempt === 0 ? "queued" : "retrying", message: attempt === 0 ? translate("job.queued") : translate("job.retry", { n: attempt }) });
      countJob();
      try {
        return await new Promise<string>((resolve, reject) => {
          let settled = false;
          const done = (fn: () => void) => {
            if (!settled) {
              settled = true;
              fn();
            }
          };
          runConnector({ jobId: backendId, connectorId, model, system: call.system, prompt: call.prompt }, (env: JobEnvelope) => {
            if (env.kind === "started") {
              patchJob(jobId, { status: attempt === 0 ? "running" : "retrying", message: translate("job.generating"), startedAt: Date.now() });
            } else if (env.kind === "log") {
              appendLog(jobId, `[connector] ${env.text}\n`);
            } else {
              const ev = env.event;
              if (ev.type === "progress") patchJob(jobId, { message: ev.message });
              else if (ev.type === "delta") appendLog(jobId, ev.text);
              else if (ev.type === "result") done(() => resolve(ev.text));
              else if (ev.type === "error") done(() => reject(new PipelineError(ev.message, ev.kind, ev.retry_after_sec)));
            }
          }).then(
            // The terminal event is the command's return value (see runConnector).
            (term) =>
              done(() => {
                try {
                  resolve(replyFromTerminal(term));
                } catch (e) {
                  reject(e);
                }
              }),
            (e) => done(() => reject(new PipelineError(String(e), "internal"))),
          );
          backendIds.set(jobId, backendId);
        });
      } catch (e) {
        if (e instanceof PipelineError && e.kind === "rate_limited" && limited < 3) {
          const secs = e.retryAfterSec ?? 300;
          set({ pausedUntil: Date.now() + secs * 1000 });
          appendLog(jobId, `\n[queue] usage limit reached. Pausing for ${Math.round(secs / 60)} min.\n`);
          continue;
        }
        // A transient connector failure (the CLI died, an empty reply, a timeout) costs the whole
        // generation if it is not retried, so give it one more go. Auth, bad requests and
        // cancellations are not transient.
        if (e instanceof PipelineError && e.kind === "internal" && !internalRetried) {
          internalRetried = true;
          appendLog(jobId, `\n[queue] connector failed (${e.message}). Trying once more.\n`);
          continue;
        }
        throw e;
      }
    }
  }
  const backendIds = new Map<string, string>();

  function newJob(kind: Job["kind"], title: string, clipId?: string): Job {
    const p = get().project!;
    const c = connectorFor(p);
    return {
      id: uid("job"),
      kind,
      clipId,
      title,
      connectorId: c.id,
      model: c.model,
      status: "queued",
      message: translate("job.queued"),
      attempt: 0,
      startedAt: null,
      endedAt: null,
      createdAt: Date.now(),
      log: "",
    };
  }

  /** The user's banned areas plus the room subtitles need. Not stored on the clip: the director keeps every layout. */
  function bannedWithSubtitles(areas: BanArea[] | undefined, p: Project): BanArea[] {
    const band = subtitleBand(p);
    return [...(areas ?? []), ...(band ? [band] : [])];
  }

  /** Generate or revise one clip end to end. */
  async function runClipJob(clipId: string, kind: "generate" | "revise", batch: string, request?: string, componentIds?: string[] | null, window?: TimeWindow, followPath = false): Promise<boolean> {
    const st = get();
    const p = st.project!;
    const clip = p.clips.find((c) => c.id === clipId)!;
    // A group goes in followed by its members; a member is never listed twice.
    const known = st.componentsByClip[clipId] ?? [];
    const focus: ComponentInfo[] = [];
    for (const id of componentIds ?? []) {
      const c = known.find((x) => x.id === id);
      if (!c || c.type === "camera" || c.type === "media") continue; // not drawn by the clip: nothing for the LLM to change
      for (const x of [c, ...(c.members ?? []).map((m) => known.find((k) => k.id === m))]) if (x && !focus.some((f) => f.id === x.id)) focus.push(x);
    }
    // one group or figure (with its members/parts) is named by itself; otherwise count the real components
    const parts = focus.filter((c) => c.type !== "group");
    const root = focus[0]?.members?.length ? focus[0] : null;
    const asGroup = root && focus.slice(1).every((c) => c.group === root.id) ? root : null;
    const focusLabel = !focus.length ? "" : asGroup ? asGroup.name : parts.length === 1 ? parts[0].name : translate("job.nComponents", { n: parts.filter((c) => !(c.local && focus.some((f) => f.id === c.group))).length });
    let job: Job;
    try {
      job = newJob(kind, `${translate(kind === "revise" ? "job.titleRevise" : "job.titleGenerate", { name: clip.name })}${focusLabel ? ` › ${focusLabel}` : ""}`, clipId);
    } catch (e) {
      patchClipLocal(clipId, { status: "failed", error: (e as Error).message });
      return false;
    }
    addJob(job);
    patchClipLocal(clipId, { status: "queued", error: undefined, jobId: job.id });

    const style = styleOf(p);
    const { w, h } = CANVAS[p.aspect];
    const camera = p.cameraEnabled && clip.cameraOn;
    // a revision of a cut clip changes the whole animation it shows a part of; a new generation is a whole clip again
    const trim = kind === "revise" ? clip.trim : undefined;
    const fixed = kind === "revise" ? animationOf(clip).of : clip.autoDuration ? null : clip.durationSec;
    const inAnimation = trim && window ? { ...window, from: window.from + trim.from, to: window.to + trim.from, duration: trim.of } : window;
    const slot = slotOf(p);
    const banned = banRects(bannedWithSubtitles(clip.banned, p), p.aspect);
    // the slot's own path: kept while it fits, else (for a new clip) a new one in another spot than the neighbour's
    let cameraPath = camera && planFits(clip.cameraPlan, p.aspect, slot, banned) ? clip.cameraPlan : undefined;
    if (!cameraPath && camera && kind === "generate" && p.cameraMotion !== false) {
      const index = p.clips.findIndex((c) => c.id === clipId);
      cameraPath = planCamera(p.aspect, slot, banned, p.clips[index - 1]?.cameraPlan?.spot) ?? undefined;
      patchClipLocal(clipId, { cameraPlan: cameraPath });
    }
    // a revision the user asked for may move the slot's path; a new clip and "Shuffle camera spot" must use it
    const forced = kind === "generate" || followPath ? cameraPath : undefined;
    let pathLeft = false;
    const system = clipSystemPrompt({ aspect: p.aspect, camera, durationSec: fixed, mode: clip.promptMode, style, cameraSlot: slot, banned, cameraPath: forced }, kind === "revise", focus, inAnimation);
    let prompt: string;
    // colors the user chose stay as written: those they name, and on a revision those they set themselves
    let exempt = colorsIn(clip.prompt, request);
    if (kind === "revise") {
      const html = await get().getClipHtml(clip);
      const typed = colorsIn(html);
      exempt = new Set([...exempt, ...[...colorsIn(JSON.stringify(clip.props ?? {}))].filter((c) => !typed.has(c))]);
      prompt = reviseUserPrompt(html ?? "", clip.props ?? {}, request ?? "", focus, inAnimation, trim && { from: trim.from, to: trim.from + clip.durationSec });
    } else {
      prompt = generateUserPrompt(clip.promptMode, clip.prompt, clip.idea);
    }

    try {
      const result = await runClipPipeline(
        { system, prompt },
        {
          call: (req, attempt) => callConnector(job.id, req, attempt),
          validate: async (html) => {
            const outcome = await validateInSandbox(html, { sdk: SDK_JS, style, W: w, H: h, camera, cameraRatio: slot.ratio, duration: fixed, banned, cameraPath: forced });
            if (cameraPath && !forced && outcome.info) pathLeft = checkPath(outcome.info.camera as Parameters<typeof checkPath>[0], cameraPath).length > 0;
            return outcome;
          },
          recolor: (html) => ({ ...snapColors(html, style, exempt), problem: computedColorProblem(html) }),
          onStatus: (status, _message, attempt) => {
            // The pipeline reports English log-style text; the UI shows its own translation of each state.
            const message = status === "validating" ? translate("job.validating") : attempt === 0 ? translate("job.generating") : translate("job.retryOf", { n: attempt, max: MAX_RETRIES });
            patchJob(job.id, { status: status === "validating" ? "validating" : status, message, attempt });
            patchClipLocal(clipId, { status });
          },
        },
      );

      // a clip that would not use its path places the slot itself: the path is forgotten
      const followed = !!cameraPath && !pathLeft && !result.warnings.some((w) => w.startsWith(PATH_WARNING));
      const overlapping = result.warnings.filter((w) => !w.startsWith(PATH_WARNING));
      get().commit();
      const versionId = uid("v");
      await writeVersion(p.id, batch, clipId, result.html, result.props);
      set((s) => ({ htmlCache: { ...s.htmlCache, [`${clipId}:${versionId}`]: result.html } }));
      patchProject((proj) => ({
        ...proj,
        clips: proj.clips.map((c) => {
          if (c.id !== clipId) return c;
          const range = window && request ? { local: window.from, duration: window.to - window.from, prompt: request } : undefined;
          const versions = [...c.versions, { id: versionId, batch, createdAt: Date.now(), ...(range && { range }), ...(trim && { trim }), note: !request ? "initial generation" : window ? `${window.from.toFixed(1)}–${window.to.toFixed(1)} s: ${request}` : focusLabel ? `${focusLabel}: ${request}` : request }];
          const stretch = c.autoDuration && kind === "generate";
          return {
            ...c,
            versions,
            current: versions.length - 1,
            // A revision may drop the app's reserved keys; the user's groups survive it.
            props: kind === "revise" ? keepUserKeys(c.props, result.props) : result.props,
            durationSec: stretch ? Math.round(result.duration * 10) / 10 : c.durationSec,
            trim,
            layoutCamera: camera,
            cameraPlan: followed ? cameraPath : undefined,
            status: "ready",
            error: undefined,
            jobId: undefined,
          };
        }),
      }));
      if (result.colors.length) appendLog(job.id, `\n[colors moved onto the style palette]\n${result.colors.map((c) => `${c.from} -> ${c.to}`).join("\n")}\n`);
      if (overlapping.length) {
        appendLog(job.id, `\n[still on a banned area]\n${overlapping.join("\n")}\n`);
        set({ notice: translate("notice.banOverlap", { name: clip.name }) });
      }
      const done = overlapping.length ? translate("job.doneOverlap") : result.repairs.length ? translate("job.doneFixed", { fixes: result.repairs.join(", ") }) : translate("job.done");
      patchJob(job.id, { status: "done", message: done, endedAt: Date.now() });
      return true;
    } catch (e) {
      const err = e instanceof PipelineError ? e : new PipelineError(String(e), "internal");
      if (err.detail) appendLog(job.id, `\n[last reply]\n${err.detail.slice(0, 6000)}\n`);
      if (err.kind === "cancelled") {
        patchJob(job.id, { status: "cancelled", message: translate("job.cancelled"), endedAt: Date.now() });
        patchClipLocal(clipId, { status: clip.current >= 0 ? "ready" : "cancelled", jobId: undefined });
      } else {
        patchJob(job.id, { status: "failed", message: err.message, error: err.message, endedAt: Date.now() });
        patchClipLocal(clipId, { status: clip.current >= 0 ? "ready" : "failed", error: err.message, jobId: undefined });
        // Keep the evidence on disk: the last reply and the connector log, to see what really fails.
        const log = get().jobs.find((j) => j.id === job.id)?.log ?? "";
        const header = `${job.title}\nfailed ${new Date().toISOString()}\nkind: ${err.kind}\nerror: ${err.message}\n\n`;
        const reply = err.detail ? `[last reply]\n${err.detail}\n\n` : "";
        void writeJobLog(p.id, job.id, `${header}${reply}[job log]\n${log}\n`).catch(() => {});
      }
      return false;
    }
  }

  /** Adds a placeholder clip and starts its generation. No undo commit: callers do that once. */
  function insertClip(index: number, spec: NewClipSpec, batch: string): string {
    const p = get().project!;
    const id = uid("clip");
    const clip: Clip = {
      id,
      name: spec.name?.trim() || translate("clip.defaultName", { n: p.clips.length + 1 }),
      promptMode: spec.mode,
      prompt: spec.text,
      idea: spec.idea,
      script: spec.script,
      durationSec: spec.durationSec ?? 8,
      autoDuration: spec.durationSec == null,
      cameraOn: spec.cameraOn,
      cameraTake: spec.cameraTake,
      banned: spec.banned?.length ? spec.banned : undefined,
      layoutCamera: spec.cameraOn,
      versions: [],
      current: -1,
      props: null,
      status: "queued",
    };
    patchProject((proj) => {
      const clips = [...proj.clips];
      clips.splice(Math.max(0, Math.min(index, clips.length)), 0, clip);
      return { ...proj, clips };
    });
    set({ selectedClipId: id });
    void runClipJob(id, "generate", batch);
    return id;
  }

  function takeBatch(): string {
    const p = get().project!;
    const name = batchName(p.nextBatch);
    patchProject((proj) => ({ ...proj, nextBatch: proj.nextBatch + 1 }));
    return name;
  }

  // ------------------------------------------------------------ store
  return {
    ready: false,
    settings: null,
    connectors: [],
    models: {},
    styles: [],
    projects: [],
    project: null,
    htmlCache: {},
    selectedClipId: null,
    playhead: 0,
    playing: false,
    tab: "timeline",
    genText: "",
    genMode: typeof localStorage !== "undefined" && localStorage.getItem("vlamaz.genMode") === "manual" ? "manual" : "auto",
    setGenText: (genText) => set({ genText }),
    genRecording: null,
    setGenRecording: (genRecording) => set({ genRecording }),
    transcribing: null,
    async transcribeItem(itemId) {
      const p = get().project;
      const item = p?.library.find((i) => i.id === itemId);
      if (!p || !item || get().transcribing) return null;
      if (item.transcript) return item.transcript;
      set({ transcribing: { itemId, value: 0 } });
      try {
        const transcript = await videoTranscribe(p.id, item.file, (value) => set({ transcribing: { itemId, value } }));
        if (get().project?.id !== p.id) return null;
        patchProject((proj) => ({ ...proj, library: proj.library.map((i) => (i.id === itemId ? { ...i, transcript } : i)) }));
        return transcript;
      } catch (e) {
        if (String(e) !== "cancelled") set({ notice: translate("subs.failed", { error: String(e) }) });
        return null;
      } finally {
        set({ transcribing: null });
      }
    },
    cancelTranscribe() {
      void api.videoTranscribeCancel();
    },
    async uploadRecording(source) {
      const project = get().project?.id;
      const item = await get().addLibraryItem("camera", source);
      if (!item || get().project?.id !== project) return;
      const transcript = await get().transcribeItem(item.id);
      if (!transcript) return;
      const text = spokenSentences(transcript.words)
        .map((s) => s.text)
        .join("\n");
      if (!text) return set({ notice: translate("subs.noSpeech") });
      set({ genText: text, genRecording: item.id });
    },
    setGenMode(genMode) {
      localStorage.setItem("vlamaz.genMode", genMode);
      set({ genMode });
    },
    leaveGuard: null,
    zoom: 36,
    jobs: [],
    pausedUntil: null,
    undoStack: [],
    redoStack: [],
    notice: null,
    addDialogIndex: null,
    exportOpen: false,
    setExportOpen: (exportOpen) => set({ exportOpen }),
    planFlow: null,
    rightTab: "general",
    setRightTab: (rightTab) => set({ rightTab }),
    componentsByClip: {},
    setComponents: (clipId, list) => set((s) => ({ componentsByClip: { ...s.componentsByClip, [clipId]: list } })),
    selectedComponentIds: [],
    selectedComponentId: null,
    selectComponent: (id) => set(id ? { ...selection([id]), rightTab: "components", playing: false, selectedMusicId: null } : selection([])),
    toggleComponent: (id) =>
      set((s) => {
        const list = s.componentsByClip[s.selectedClipId ?? ""] ?? [];
        const bad = clashing(id, list);
        const ids = s.selectedComponentIds.includes(id) ? s.selectedComponentIds.filter((x) => x !== id) : [...s.selectedComponentIds.filter((x) => !bad.includes(x)), id];
        return { ...selection(ids), rightTab: "components" as const, playing: false };
      }),
    selectComponents: (ids) => set(ids.length ? { ...selection(ids), rightTab: "components", playing: false } : selection([])),
    groupDialog: null,
    setGroupDialog: (groupDialog) => set({ groupDialog }),
    groupSelection(clipId, name) {
      const st = get();
      const clip = st.project?.clips.find((c) => c.id === clipId);
      const list = st.componentsByClip[clipId] ?? [];
      const ids = topLevel(st.selectedComponentIds, list);
      if (!clip?.props || !canGroup(ids, list)) return false;
      st.commit();
      const { props, id } = makeGroup(clip.props, ids, name, list.map((c) => c.id));
      patchClipLocal(clipId, { props });
      set(selection([id]));
      return true;
    },
    ungroup(clipId, groupId) {
      const clip = get().project?.clips.find((c) => c.id === clipId);
      if (!clip?.props || !readGroups(clip.props)[groupId]) return;
      get().commit();
      const members = readGroups(clip.props)[groupId].members;
      patchClipLocal(clipId, { props: ungroupProps(clip.props, groupId) });
      set(selection(members));
    },
    removeComponents(clipId, ids) {
      const st = get();
      const clip = st.project?.clips.find((c) => c.id === clipId);
      if (!clip) return;
      // a video or photo is taken out of the clip; anything the animation draws is only hidden
      const media = clip.media?.filter((m) => !ids.includes(m.id));
      const gone = (media?.length ?? 0) !== (clip.media?.length ?? 0);
      const rest = ids.filter((id) => !clip.media?.some((m) => m.id === id));
      const props = clip.props && rest.length ? hideComponents(clip.props, st.componentsByClip[clipId] ?? [], rest) : clip.props;
      if (props === clip.props && !gone) return;
      st.commit();
      patchClipLocal(clipId, { props, ...(gone ? { media } : {}) });
      set(selection([]));
    },
    restoreComponents(clipId) {
      const clip = get().project?.clips.find((c) => c.id === clipId);
      if (!clip?.props || !readHidden(clip.props).length) return;
      get().commit();
      patchClipLocal(clipId, { props: restoreHidden(clip.props) });
    },
    renameGroup(clipId, groupId, name) {
      const clip = get().project?.clips.find((c) => c.id === clipId);
      if (!clip?.props || !name.trim()) return;
      get().commit();
      patchClipLocal(clipId, { props: renameGroupProps(clip.props, groupId, name) });
    },
    openDialog: false,
    setOpenDialog: (openDialog) => set({ openDialog }),
    newProjectOpen: false,
    setNewProjectOpen: (newProjectOpen) => set({ newProjectOpen }),
    async saveNow() {
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = null;
      const p = get().project;
      if (!p) return;
      try {
        await saveProjectFile(p);
        set({ projects: await api.projects(), notice: null });
        flashSaved();
      } catch (e) {
        set({ notice: translate("notice.saveFailed", { error: String(e) }) });
      }
    },
    frameCommand: null,
    setFrameCommand: (frameCommand) => set({ frameCommand }),
    setStyle(clipId, componentId, patch, opts) {
      const clip = get().project?.clips.find((c) => c.id === clipId);
      if (!clip?.props) return;
      if (opts?.commit !== false) get().commit();
      patchClipLocal(clipId, { props: patchStyleProps(clip.props, componentId, patch) });
    },
    resetStyle(clipId, componentId) {
      const clip = get().project?.clips.find((c) => c.id === clipId);
      if (!clip?.props || !readStyle(clip.props)[componentId]) return;
      get().commit();
      patchClipLocal(clipId, { props: resetStyleProps(clip.props, componentId) });
    },
    moveLayer(clipId, componentId, to) {
      const st = get();
      const clip = st.project?.clips.find((c) => c.id === clipId);
      const list = st.componentsByClip[clipId] ?? [];
      if (!clip?.props) return;
      const order = readOrder(clip.props);
      const next = moveInOrder(list, order, componentId, to);
      if (next.join("\n") === effectiveOrder(list, order).join("\n")) return;
      st.commit();
      const { _order: _old, ...rest } = clip.props as Record<string, unknown>;
      void _old;
      patchClipLocal(clipId, { props: { ...rest, _order: next } });
    },
    setLayout(clipId, layout, opts) {
      const clip = get().project?.clips.find((c) => c.id === clipId);
      if (!clip?.props) return;
      if (opts?.commit !== false) get().commit();
      const { _layout: _old, ...rest } = clip.props as Record<string, unknown>;
      void _old;
      patchClipLocal(clipId, { props: Object.keys(layout).length ? { ...rest, _layout: layout } : rest });
    },

    centerHorizontally(clipId, ids) {
      const st = get();
      const clip = st.project?.clips.find((c) => c.id === clipId);
      const list = st.componentsByClip[clipId] ?? [];
      if (!clip?.props) return;
      const byId = new Map(list.map((c) => [c.id, c]));
      /** Its group or figure is being centred too, which already carries it. */
      const carried = (id: string) => {
        for (let p = byId.get(id)?.group, i = 0; p && i < 8; p = byId.get(p)?.group, i++) if (ids.includes(p)) return true;
        return false;
      };
      const layout: LayoutOffsets = { ...(((clip.props as Record<string, unknown>)._layout ?? {}) as LayoutOffsets) };
      const moved: { id: string; dx: number }[] = [];
      for (const id of ids) {
        const c = byId.get(id);
        if (!c?.movable || c.centerDx === undefined || c.centerDx === c.dx || carried(id)) continue;
        layout[id] = { ...layout[id], dx: c.centerDx, dy: c.dy };
        const { dx, dy, scale, margin } = layout[id];
        if (!dx && !dy && !scale && !margin) delete layout[id];
        moved.push({ id, dx: c.centerDx });
      }
      if (!moved.length) return;
      st.setLayout(clipId, layout);
      for (const m of moved) st.frameCommand?.({ type: "nudge", ...m });
    },

    async init() {
      const [settings, connectors, styles, projects, brand] = await Promise.all([api.settingsGet(), api.connectors(), api.styles(), api.projects(), api.brandAssets().catch(() => ({}))]);
      setBrandAssets(brand);
      set({ settings, connectors, styles, projects });
      // No project is opened here: the Welcome screen lets the user start or load one.
      set({ ready: true });
      for (const c of connectors.filter((c) => c.status === "enabled")) void get().loadModels(c.id);
    },

    async refreshConnectors() {
      const connectors = await api.connectors();
      set({ connectors });
      for (const c of connectors.filter((c) => c.status === "enabled")) void get().loadModels(c.id);
    },
    async enableConnector(id, hash, acknowledged) {
      await api.connectorEnable(id, hash, acknowledged);
      await get().refreshConnectors();
      const p = get().project;
      if (p && !p.connectorId) get().updateProject({ connectorId: id });
    },
    async disableConnector(id) {
      await api.connectorDisable(id);
      await get().refreshConnectors();
    },
    async loadModels(connectorId) {
      try {
        const models = await api.connectorModels(connectorId);
        set((s) => ({ models: { ...s.models, [connectorId]: models } }));
      } catch (e) {
        set({ notice: translate("notice.modelsFailed", { connector: connectorId, error: String(e) }) });
      }
    },
    async refreshSettings() {
      set({ settings: await api.settingsGet() });
    },

    async createProject(name) {
      if (get().leaveGuard?.(() => void get().createProject(name))) return;
      const base = slugify(name);
      const id = (await api.projects()).some((p) => p.id === base) ? `${base}-${uid("p").slice(2)}` : base;
      await api.projectCreate(id);
      const enabled = get().connectors.find((c) => c.status === "enabled");
      const project: Project = {
        id,
        name,
        aspect: "16:9",
        fps: 30,
        styleId: get().styles[0]?.id ?? "default_style",
        cameraEnabled: true,
        library: [],
        connectorId: enabled?.id ?? null,
        model: null,
        nextBatch: 1,
        clips: [],
      };
      await saveProjectFile(project);
      void refreshSharedEffects();
      set({ project, tab: "timeline", genText: "", genRecording: null, undoStack: [], redoStack: [], selectedClipId: null, selectedRangeId: null, rangeDialog: null, playhead: 0, playing: false, htmlCache: {}, libraryOpen: false, projects: await api.projects() });
    },

    async openProject(id) {
      if (get().project?.id !== id && get().leaveGuard?.(() => void get().openProject(id))) return;
      const project = hydrateProject(await api.read(id, "project.json"));
      set({ project, tab: "timeline", genText: "", genRecording: null, undoStack: [], redoStack: [], selectedClipId: project.clips[0]?.id ?? null, ...selection([]), componentsByClip: {}, playhead: 0, playing: false, htmlCache: {}, libraryOpen: false, cameraDialog: null, selectedRangeId: null, rangeDialog: null });
      void measureLibrary(project);
      void get().refreshMotor();
      void refreshSharedEffects();
    },

    async closeProject() {
      // Running jobs read `get().project!`, so the project cannot go away underneath them.
      if (get().jobs.some((j) => ["queued", "running", "validating", "retrying", "paused"].includes(j.status))) {
        set({ notice: translate("notice.jobsRunning") });
        return;
      }
      if (get().leaveGuard?.(() => void get().closeProject())) return;
      await get().saveNow();
      await leaveProject();
    },

    async deleteProject(id) {
      const open = get().project?.id === id;
      if (open && get().jobs.some((j) => ["queued", "running", "validating", "retrying", "paused"].includes(j.status))) {
        set({ notice: translate("notice.jobsRunning") });
        return;
      }
      if (open) {
        // No save: a pending autosave would write project.json back into the folder being deleted.
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = null;
      }
      await api.projectDelete(id);
      if (open) await leaveProject();
      else set({ projects: await api.projects() });
    },

    updateProject(patch) {
      get().commit();
      patchProject((p) => ({ ...p, ...patch }));
    },
    editSubtitles(edits) {
      if (!edits.length) return;
      get().commit();
      patchProject((p) => ({ ...p, library: editTranscripts(p.library, edits) }));
    },
    moveSubtitles(pos, commit) {
      if (commit) get().commit();
      patchProject((p) => (p.subtitles ? { ...p, subtitles: { ...p.subtitles, pos } } : p));
    },

    async saveStyle(template, asNew = false) {
      const { builtin, ...plain } = template;
      if (builtin || asNew) {
        const ids = new Set(get().styles.map((s) => s.id));
        const root = plain.id.replace(/-custom(-\d+)?$/, "");
        const name = plain.name.replace(/ \(custom( \d+)?\)$/, "");
        let n = 1;
        while (ids.has(n === 1 ? `${root}-custom` : `${root}-custom-${n}`)) n++;
        plain.id = n === 1 ? `${root}-custom` : `${root}-custom-${n}`;
        plain.name = `${name} (custom${n === 1 ? "" : ` ${n}`})`;
      }
      await api.styleSave(plain);
      set({ styles: await api.styles() });
      const p = get().project;
      if (p && p.styleId !== plain.id) get().updateProject({ styleId: plain.id });
      return plain.id;
    },

    libraryOpen: false,
    setLibraryOpen: (libraryOpen) => set({ libraryOpen }),
    libraryTab: "camera",
    setLibraryTab: (libraryTab) => set({ libraryTab }),
    addMedia(clipId, itemId, point) {
      const p = get().project;
      const clip = p?.clips.find((c) => c.id === clipId);
      const item = p?.library.find((i) => i.id === itemId && i.kind === "video");
      if (!p || !clip || !item) return;
      if (clip.current < 0) return void set({ notice: translate("media.needsAnimation") });
      get().commit();
      const id = uid("media");
      const { w, h } = CANVAS[p.aspect];
      const placement: MediaPlacement = { id, itemId, ...defaultBox(item, w, h, point), fit: "contain", position: "50% 50%", overflow: "hidden", at: 0, muted: false, volume: 1 };
      // a stored layer order lists what it knows back to front: the new one goes in front of them
      const order = clip.props ? readOrder(clip.props) : [];
      patchClipLocal(clipId, { media: [...(clip.media ?? []), placement], ...(order.length ? { props: { ...clip.props, _order: [...order, id] } } : {}) });
      get().select(clipId);
      get().selectComponent(id);
      if (lengthToFit(item, clip.durationSec) !== null) set({ mediaLength: { clipId, itemId } });
    },
    updateMedia(clipId, id, patch, opts) {
      const clip = get().project?.clips.find((c) => c.id === clipId);
      if (!clip?.media?.some((m) => m.id === id)) return;
      if (opts?.commit !== false) get().commit();
      patchClipLocal(clipId, { media: clip.media.map((m) => (m.id === id ? { ...m, ...patch } : m)) });
    },
    mediaLength: null,
    closeMediaLength: () => set({ mediaLength: null }),
    libraryDrag: null,
    setLibraryDrag: (libraryDrag) => set({ libraryDrag }),
    cameraOverrides: loadCameraOverrides(),
    autoCenter: loadAutoCenter(),
    setAutoCenter(on) {
      saveAutoCenter(on);
      set({ autoCenter: on });
      if (on) void findFaces();
    },
    motor: null,
    async refreshMotor() {
      try {
        set({ motor: await api.motorStatus() });
        void findFaces();
      } catch {
        set({ motor: null });
      }
    },
    async setMotorEnabled(on) {
      await api.motorSetEnabled(on);
      await get().refreshMotor();
    },
    findFaces,
    setCameraOverride(format, patch) {
      const next = patchOverrides(get().cameraOverrides, format, patch);
      saveCameraOverrides(next);
      set({ cameraOverrides: next });
    },
    resetCameraOverride(format, fields) {
      const all: CameraField[] = ["radius", "borderColor", "borderWidth", "width", "height"];
      get().setCameraOverride(format, Object.fromEntries((fields ?? all).map((f) => [f, undefined])));
    },
    cameraDialog: null,
    openCameraDialog: (cameraDialog) => set({ cameraDialog }),
    requestCameraVideo(clipId, itemId) {
      if (!get().project?.cameraEnabled) return set({ notice: translate("cam.noSlot") });
      set({ cameraDialog: { clipId, itemId } });
    },

    sharedEffects: [],
    events: DEFAULT_EVENTS,
    async saveEvents(change) {
      try {
        set({ events: await changeEvents(change) });
      } catch (e) {
        set({ notice: translate("lib.sharedFailed", { error: String(e) }) });
      }
    },
    async removeEvent(key) {
      await get().saveEvents((list) => list.filter((e) => e.key !== key));
      const { project, sharedEffects } = get();
      for (const i of [...(project?.library ?? []), ...sharedEffects]) if (i.event === key) get().updateLibraryItem(i.id, { event: undefined });
    },
    setSfx(clipId, componentId, patch) {
      if (!get().project?.clips.some((c) => c.id === clipId)) return;
      get().commit();
      patchSfx(clipId, (sfx) => ({ ...sfx, user: { ...sfx.user, [componentId]: { ...sfx.user?.[componentId], ...patch } } }));
    },
    syncCues() {
      const run = cueQueue.then(async () => {
        for (const c of staleClips(get().project?.clips ?? [], !!get().project?.soundDesign?.enabled)) await measureClip(c.id);
      });
      cueQueue = run.catch(() => {});
      return run;
    },
    addingEffects: false,
    effectsStage: null,
    motorAsk: null,
    async addEffects(all) {
      const project = get().project;
      if (!project || get().addingEffects) return;
      set({ addingEffects: true });
      const run = ++effectsRun;
      const stopped = () => run !== effectsRun || get().project?.id !== project.id;
      // one press is one undo step
      get().commit();
      undoHeld = true;
      try {
        const markers = await listenToVoice(stopped);
        if (stopped()) return;
        set({ effectsStage: translate("fx.stageTag") });
        const agentNotice = await directSound(!!all, stopped);
        if (stopped()) return;
        set({ effectsStage: translate("fx.stagePlace") });
        patchProject((p) => {
          const design = p.soundDesign ?? newDesign();
          return { ...p, soundDesign: { ...design, enabled: true, markers: markers ?? design.markers } };
        });
        await get().syncCues();
        if (stopped()) return;
        const sound = planProject(get().project!, get().events, get().sharedEffects, get().styles);
        set({ notice: agentNotice ?? (sound.cues.length ? translate("fx.added", { count: sound.cues.length }) : translate("fx.nothing")) });
      } catch (e) {
        if (!stopped()) set({ notice: translate("sfx.error", { error: (e as Error).message ?? String(e) }) });
      } finally {
        undoHeld = false;
        if (run === effectsRun) set({ addingEffects: false, effectsStage: null });
      }
    },
    cancelEffects() {
      effectsRun++;
      undoHeld = false;
      get().motorAsk?.(false);
      void api.motorCancel();
      if (effectsJob) get().cancelJob(effectsJob);
      set({ addingEffects: false, effectsStage: null });
    },
    selectedCueId: null,
    selectCue: (selectedCueId) => set(selectedCueId ? { selectedCueId, soundOpen: false, selectedRangeId: null, selectedMusicId: null } : { selectedCueId: null, selectedRangeId: null }),
    selectedMusicId: null,
    selectedKey: null,
    selectMusic: (id, key = null) => set(id ? { selectedMusicId: id, selectedKey: key, selectedCueId: null, selectedRangeId: null, soundOpen: false, ...selection([]) } : { selectedMusicId: null, selectedKey: null }),
    addMusic(itemId, time) {
      const p = get().project;
      const item = p && [...p.library, ...get().sharedEffects].find((i) => i.id === itemId && i.kind === "music");
      if (!p || !item) return;
      if (!p.clips.length) return void set({ notice: translate("music.needsClips") });
      if (!(item.durationSec > 0)) return void set({ notice: translate("music.noLength", { name: item.name }) });
      const block = Music.newBlock(uid("mus"), itemId, time, item.durationSec);
      // dropped close to a neighbour (or the start) it lands right against it, so tracks chain
      get().editMusic((blocks) => Music.place(blocks, { ...block, start: Music.snap(blocks, block, block.start, 8 / get().zoom) }));
      get().selectMusic(block.id);
    },
    editMusic(change, opts) {
      const p = get().project;
      if (!p) return;
      const before = p.music ?? [];
      const next = change(before);
      if (next === before) return;
      if (opts?.commit !== false) get().commit();
      patchProject((proj) => ({ ...proj, music: next }));
    },
    removeMusic(id) {
      get().editMusic((blocks) => blocks.filter((b) => b.id !== id));
      if (get().selectedMusicId === id) get().selectMusic(null);
    },
    splitMusic(id, time) {
      const rightId = uid("mus");
      const next = Music.split(get().project?.music ?? [], id, time, rightId);
      if (!next) return void set({ notice: translate("music.cutOutside") });
      get().editMusic(() => next);
      get().selectMusic(rightId);
    },
    adaptingMusic: null,
    async adaptMusic(id) {
      const p = get().project;
      const block = p?.music?.find((b) => b.id === id);
      const shared = get().sharedEffects.find((i) => i.id === block?.itemId);
      const item = shared ?? p?.library.find((i) => i.id === block?.itemId);
      if (!p || !block || !item || get().adaptingMusic) return;
      set({ adaptingMusic: id });
      try {
        const sounds = videoSounds(p).filter((r) => r.tlStart < Music.endOf(block) && r.tlStart + r.length > block.start);
        const levels: Record<string, Loudness> = {};
        const parts: { lufs: number; seconds: number }[] = [];
        for (const run of sounds) {
          try {
            levels[run.item.id] ??= await api.cameraLoudness(p.id, run.item.file);
            const from = Math.max(block.start, run.tlStart);
            const seconds = Math.min(Music.endOf(block), run.tlStart + run.length) - from;
            const lufs = await api.audioLoudness({ project: p.id, file: run.item.file, shared: false, video: true, from: run.take.inSec + from - run.tlStart, length: seconds });
            parts.push({ lufs: lufs + 20 * Math.log10(run.volume), seconds });
          } catch {
            /* a video without sound says nothing about the voice */
          }
        }
        const voice = voiceActivity(sounds, levels, totalDuration(p.clips));
        const voiceLufs = Music.combineLufs(parts);
        const musicLufs = await api.audioLoudness({ project: p.id, file: item.file, shared: !!shared, video: false, from: block.offset, length: block.length * block.speed });
        if (get().project?.id !== p.id) return;
        // moved or cut while it was measured: the numbers are about another stretch
        const now = get().project!.music?.find((b) => b.id === id);
        if (!now || now.start !== block.start || now.offset !== block.offset || now.length !== block.length || now.speed !== block.speed) return;
        const level = voiceLufs === null || musicLufs <= -69 ? null : Music.adaptLevels(voiceLufs, musicLufs);
        const keys = level && Music.adaptKeys(now, voice, level);
        if (!level || !keys) return void set({ notice: translate(musicLufs <= -69 ? "music.silent" : "music.noVoice") });
        get().editMusic((blocks) => blocks.map((b) => (b.id === id ? { ...b, gainDb: level.open, keys } : b)));
        if (get().selectedMusicId === id) set({ selectedKey: null });
      } catch (e) {
        set({ notice: translate("music.adaptFailed", { error: String(e) }) });
      } finally {
        set({ adaptingMusic: null });
      }
    },
    effectsCollapsed: localStorage.getItem("vm.effectsCollapsed") === "1",
    toggleEffectsCollapsed() {
      const effectsCollapsed = !get().effectsCollapsed;
      localStorage.setItem("vm.effectsCollapsed", effectsCollapsed ? "1" : "0");
      set({ effectsCollapsed });
    },
    selectedRangeId: null,
    selectRange: (selectedRangeId) => set({ selectedRangeId, selectedCueId: null, selectedMusicId: null }),
    deselectRange() {
      const { project, selectedRangeId } = get();
      const bar = project?.ranges?.find((r) => r.id === selectedRangeId);
      if (bar && isDraft(bar)) get().removeRange(bar.id);
      set({ selectedRangeId: null });
    },
    rangeDragging: false,
    setRanges: (ranges) => patchProject((p) => ({ ...p, ranges })),
    removeRange(id) {
      const bar = get().project?.ranges?.find((r) => r.id === id);
      if (!bar) return;
      if (get().animBusyId === id || (bar.audioId && get().regionBusyId === bar.audioId)) get().cancelRange();
      if (!isDraft(bar)) get().commit();
      const rest = get().project!.ranges!.filter((r) => r.id !== id);
      get().setRanges(rest);
      // pieces of a cut bar share their sounds: they go with the last one
      if (bar.audioId && !rest.some((r) => r.audioId === bar.audioId)) get().editSound((d) => removeRegion(d, bar.audioId!), { commit: false, enable: false });
      if (get().selectedRangeId === id) set({ selectedRangeId: null });
      if (get().rangeDialog?.id === id) set({ rangeDialog: null });
    },
    rangeDialog: null,
    openRangeDialog: (rangeDialog) => set(rangeDialog ? { rangeDialog, selectedRangeId: rangeDialog.id, selectedCueId: null, selectedMusicId: null } : { rangeDialog: null }),
    regionBusyId: null,
    animBusyId: null,
    async applyAudio(rangeId, prompt) {
      const project = get().project;
      const bar = project?.ranges?.find((r) => r.id === rangeId);
      if (!project || !bar || get().regionBusyId || get().animBusyId || get().addingEffects) return;
      if (!get().connectors.some((c) => c.id === project.connectorId && c.status === "enabled")) return void set({ notice: translate("fx.customNoConnector") });
      get().commit();
      // a piece of a cut bar gets sounds of its own, or it would replace those of the other piece
      const own = bar.audioId && !project.ranges!.some((r) => r.id !== bar.id && r.audioId === bar.audioId) ? bar.audioId : null;
      const id = own ?? uid("reg");
      const place = { clipId: bar.clipId, local: bar.local, duration: bar.duration, prompt };
      get().editSound((d) => (d.regions?.some((r) => r.id === id) ? patchRegion(d, id, place) : addRegion(d, { id, ...place })), { commit: false });
      get().setRanges(get().project!.ranges!.map((r) => (r.id === rangeId ? { ...r, audioId: id } : r)));
      const run = ++regionRun;
      const stopped = () => run !== regionRun || get().project?.id !== project.id;
      set({ regionBusyId: id });
      try {
        await customize(id, prompt, stopped);
      } catch (e) {
        if (!stopped()) set({ notice: translate("sfx.error", { error: (e as Error).message ?? String(e) }) });
      } finally {
        if (run === regionRun) set({ regionBusyId: null });
      }
    },
    async applyAnimation(rangeId, prompt) {
      const project = get().project;
      const bar = project?.ranges?.find((r) => r.id === rangeId);
      if (!project || !bar || get().regionBusyId || get().animBusyId) return;
      if (!get().connectors.some((c) => c.id === project.connectorId && c.status === "enabled")) return void set({ notice: translate("range.noConnector") });
      const spans = regionSpans(project.clips, bar);
      if (!spans.length || spans.some((s) => s.clip.current < 0 || s.clip.status !== "ready")) return void set({ notice: translate("range.notReady") });
      const run = ++animRun;
      const stopped = () => run !== animRun || get().project?.id !== project.id;
      set({ animBusyId: rangeId });
      try {
        const windows: { clipId: string; window: TimeWindow }[] = [];
        for (const { clip, from, to } of spans) {
          // when things show tells the model what is in the window; it works without it too
          const measured = await measureClip(clip.id).catch(() => null);
          if (stopped()) return;
          const timing = (measured?.components ?? []).flatMap((c) => {
            const at = measured!.at[c.id];
            return at && c.type !== "camera" ? [`- "${c.name}": ${at[0]} s to ${at[1] ?? clip.durationSec} s`] : [];
          });
          windows.push({ clipId: clip.id, window: { from, to, duration: clip.durationSec, timing } });
        }
        animClips = windows.map((w) => w.clipId);
        const batch = takeBatch();
        const done = await Promise.all(windows.map((w) => runClipJob(w.clipId, "revise", batch, prompt, null, w.window)));
        if (get().project?.id !== project.id || !done.some(Boolean)) return;
        dropAppliedBar(rangeId);
      } finally {
        if (run === animRun) set({ animBusyId: null });
      }
    },
    async applyCamera(rangeId, prompt) {
      const project = get().project;
      const bar = project?.ranges?.find((r) => r.id === rangeId);
      if (!project || !bar || get().regionBusyId || get().animBusyId) return;
      if (!get().connectors.some((c) => c.id === project.connectorId && c.status === "enabled")) return void set({ notice: translate("range.noConnector") });
      const run = ++animRun;
      const stopped = () => run !== animRun || get().project?.id !== project.id;
      animClips = [];
      set({ animBusyId: rangeId });
      try {
        let changed = false;
        for (const { clip, from, to } of regionSpans(project.clips, bar)) {
          changed = (await editCamera(clip.id, { from, to }, prompt, stopped)) || changed;
          if (stopped()) return;
        }
        if (changed) dropAppliedBar(rangeId);
      } catch (e) {
        if (!stopped() && (e as PipelineError).kind !== "cancelled") set({ notice: translate("camedit.failed", { error: (e as Error).message }) });
      } finally {
        if (run === animRun) set({ animBusyId: null });
      }
    },
    showRange(clipId, entry) {
      const p = get().project;
      const ref = historyRange(entry);
      if (!p || !ref || !p.clips.some((c) => c.id === clipId)) return;
      const bars = p.ranges ?? [];
      const shown = bars.find((b) => b.shows === entry.id);
      const others = bars.filter((b) => !isDraft(b));
      if (shown) {
        get().setRanges(others);
        set({ selectedRangeId: null });
        return;
      }
      const bar: RangeBar = { id: uid("rng"), clipId, local: ref.local, duration: ref.duration, prompt: ref.prompt, shows: entry.id };
      get().setRanges([...others, bar]);
      get().selectRange(bar.id);
      const i = p.clips.findIndex((c) => c.id === clipId);
      get().setPlayhead(clipStarts(p.clips)[i] + ref.local);
    },
    restoreCamera(clipId, entryId) {
      const clip = get().project?.clips.find((c) => c.id === clipId);
      const entry = clip?.cameraHistory?.find((e) => e.id === entryId);
      if (!entry) return;
      get().commit();
      patchClipLocal(clipId, { cameraShots: entry.shots, cameraStatic: entry.static, cameraEdges: undefined });
    },
    cancelRange() {
      if (get().regionBusyId) {
        regionRun++;
        if (regionJob) get().cancelJob(regionJob);
        set({ regionBusyId: null });
      }
      if (get().animBusyId) {
        // while the clips are only measured there is no job yet: the run number stops it
        const jobs = get().project?.clips.filter((c) => animClips.includes(c.id) && c.jobId).map((c) => c.jobId!) ?? [];
        if (!jobs.length) animRun++;
        jobs.forEach((j) => get().cancelJob(j));
        if (cameraJob) get().cancelJob(cameraJob);
        set({ animBusyId: null });
      }
    },
    soundOpen: false,
    setSoundOpen: (soundOpen) => set(soundOpen ? { soundOpen, selectedMusicId: null } : { soundOpen }),
    editSound(change, opts) {
      const p = get().project;
      if (!p) return;
      if (opts?.commit !== false) get().commit();
      const before = p.soundDesign ?? newDesign();
      // editing a sound the old way left behind turns sound design on, so the edit is heard
      if (!p.soundDesign?.enabled && opts?.enable !== false) set({ notice: translate("fx.turnedOn") });
      const next = change(opts?.enable === false ? before : { ...before, enabled: true });
      patchProject((proj) => ({ ...proj, soundDesign: next }));
    },
    addSound(time, assetId) {
      const p = get().project;
      const at = p && locate(p.clips, time);
      if (!p || !at) return;
      const id = uid("snd");
      get().editSound((d) => addManual(d, { id, clipId: p.clips[at.index].id, local: at.local, assetId }));
      get().selectCue(id);
    },
    removeCue(id) {
      get().editSound((d) => deleteCue(d, id));
      if (get().selectedCueId === id) set({ selectedCueId: null });
    },
    async addLibraryItem(kind, source, meta, shared) {
      const p = get().project;
      if (!p) return null;
      const toShared = !!shared && (kind === "effect" || kind === "music");
      try {
        const rel = toShared ? await api.effectImport(source, kind === "music") : await api.importLibrary(p.id, kind, source);
        const url = fileUrl(toShared ? await api.effectPath(rel, kind === "music") : await api.absPath(p.id, rel));
        const picture = kind === "video" && IMAGE_EXTENSIONS.includes(rel.split(".").pop()!.toLowerCase());
        const info = await probeMedia(url, kind === "effect" || kind === "music" ? "audio" : picture ? "image" : "video");
        const item: LibraryItem = {
          id: uid("lib"),
          kind,
          name: meta?.name?.trim() || nameFromPath(source),
          file: rel,
          ...(picture && { media: "image" as const }),
          durationSec: info.durationSec,
          ...(kind === "effect" ? { effect: meta?.effect?.trim() ?? "", event: meta?.event, ...(meta?.tags && { tags: meta.tags }), ...(await analyzeSound(toShared ? "" : p.id, rel, toShared, nameFromPath(source), meta)) } : kind === "music" ? {} : { width: info.width, height: info.height }),
        };
        if (toShared) {
          try {
            await changeShared((list) => [...list, item]);
          } catch (e) {
            await api.effectRemove(rel, kind === "music");
            throw e;
          }
        } else {
          get().commit();
          patchProject((proj) => ({ ...proj, library: [...proj.library, item] }));
          if (kind === "camera") void findFaces();
        }
        return item;
      } catch (e) {
        set({ notice: translate("lib.rejected", { file: nameFromPath(source), error: String(e) }) });
        return null;
      }
    },
    updateLibraryItem(id, patch) {
      if (get().sharedEffects.some((i) => i.id === id)) {
        void changeShared((list) => list.map((i) => (i.id === id ? { ...i, ...patch } : i))).catch((e) => set({ notice: translate("lib.sharedFailed", { error: String(e) }) }));
        return;
      }
      get().commit();
      patchProject((p) => ({ ...p, library: p.library.map((i) => (i.id === id ? { ...i, ...patch } : i)) }));
    },
    async setEffectScope(id, shared, patch) {
      const p = get().project;
      const item = (shared ? p?.library : get().sharedEffects)?.find((i) => i.id === id && (i.kind === "effect" || i.kind === "music"));
      if (!p || !item) return;
      const moved = { ...item, ...patch };
      const dropFromProject = () => patchProject((proj) => ({ ...proj, library: proj.library.filter((i) => i.id !== id) }));
      // The source is deleted last, once the other side has saved the effect.
      try {
        if (shared) {
          const file = await api.effectImport(await api.absPath(p.id, item.file), item.kind === "music");
          try {
            await changeShared((list) => [...list, { ...moved, file }]);
          } catch (e) {
            await api.effectRemove(file, item.kind === "music");
            throw e;
          }
          dropFromProject();
          set({ undoStack: [], redoStack: [] });
          await saveProjectFile(get().project!);
          await api.removeLibraryFile(p.id, item.file);
        } else {
          const file = await api.importLibrary(p.id, item.kind, await api.effectPath(item.file, item.kind === "music"));
          try {
            patchProject((proj) => ({ ...proj, library: [...proj.library, { ...moved, file }] }));
            await saveProjectFile(get().project!);
            await changeShared((list) => list.filter((i) => i.id !== id));
          } catch (e) {
            dropFromProject();
            await api.removeLibraryFile(p.id, file);
            throw e;
          }
          // Older snapshots do not have the effect: undo would lose it now that the shared copy goes.
          set({ undoStack: [], redoStack: [] });
          await api.effectRemove(item.file, item.kind === "music");
        }
      } catch (e) {
        set({ notice: translate("lib.sharedFailed", { error: String(e) }) });
      }
    },
    async removeLibraryItem(id) {
      const shared = get().sharedEffects.find((i) => i.id === id);
      if (shared) {
        try {
          await changeShared((list) => list.filter((i) => i.id !== id));
          await api.effectRemove(shared.file, shared.kind === "music");
          if (get().project?.music?.some((b) => b.itemId === id)) patchProject((proj) => ({ ...proj, music: proj.music?.filter((b) => b.itemId !== id) }));
        } catch (e) {
          set({ notice: translate("lib.sharedFailed", { error: String(e) }) });
        }
        return;
      }
      const p = get().project;
      const item = p?.library.find((i) => i.id === id);
      if (!p || !item) return;
      patchProject((proj) => ({
        ...proj,
        library: proj.library.filter((i) => i.id !== id),
        music: proj.music?.filter((b) => b.itemId !== id),
        clips: proj.clips.map((c) => {
          const clip = withoutItem(c, id);
          return clip.media?.some((m) => m.itemId === id) ? { ...clip, media: clip.media.filter((m) => m.itemId !== id) } : clip;
        }),
      }));
      // Older snapshots still name the file, and the file is going: undo must not go back past this.
      set({ undoStack: [], redoStack: [] });
      try {
        await api.removeLibraryFile(p.id, item.file);
      } catch (e) {
        set({ notice: String(e) });
      }
    },
    setCameraChain(clipId, takes, opts) {
      get().commit();
      const clear = new Set(opts?.clearTakesOf ?? []);
      patchProject((p) => ({
        ...p,
        clips: p.clips.map((c) => {
          if (c.id === clipId) {
            const [head, ...rest] = takes;
            return {
              ...c,
              cameraTake: head ?? null,
              cameraThen: rest.length ? rest : undefined,
              cameraFade: head ? c.cameraFade : undefined,
              cameraOn: head && p.cameraEnabled ? true : c.cameraOn,
            };
          }
          return clear.has(c.id) ? { ...c, cameraTake: null, cameraThen: undefined, cameraFade: undefined } : c;
        }),
      }));
    },
    setCameraFade(clipId, on) {
      get().commit();
      patchClipLocal(clipId, { cameraFade: on ? true : undefined });
    },
    setCameraGlide(clipId, seconds) {
      get().commit();
      patchClipLocal(clipId, { cameraGlide: seconds && seconds > 0 ? seconds : undefined });
    },
    setCameraStatic(clipId, on) {
      get().commit();
      // where the slot ends changes with it: the clip says so again
      patchClipLocal(clipId, { cameraStatic: on ? true : undefined, cameraEdges: undefined });
    },
    setCameraMotion(on) {
      get().commit();
      patchProject((p) => ({ ...p, cameraMotion: on ? undefined : false, clips: p.clips.map((c) => ({ ...c, cameraEdges: undefined })) }));
    },
    shuffleCamera(clipId) {
      const p = get().project;
      const clip = p?.clips.find((c) => c.id === clipId);
      if (!p || !clip || !p.cameraEnabled || !clip.cameraOn) return;
      const banned = banRects(clip.banned, p.aspect);
      const plan = planCamera(p.aspect, slotOf(p), banned, clip.cameraPlan?.spot);
      if (!plan) return set({ notice: translate("cam.noSpot") });
      get().commit();
      patchClipLocal(clipId, { cameraPlan: plan });
      if (clip.current >= 0) void runClipJob(clipId, "revise", takeBatch(), "Move the camera slot to its new CAMERA PATH and lay the animation out around it. Keep the same content, visuals and timing.", null, undefined, true);
    },
    adapting: null,
    async adaptCamera(clipId) {
      const p = get().project;
      if (!p || get().adapting) return;
      const allRuns = cameraRuns(p.clips, p.library);
      const only = p.clips.findIndex((c) => c.id === clipId);
      const runs = only < 0 ? allRuns : (clipCameraParts(p.clips, allRuns)[only] ?? []).map((c) => c.run);
      const items = [...new Map(runs.map((r) => [r.item.id, r.item])).values()];
      if (!items.length) return set({ notice: translate("adapt.noVideo") });
      const run = ++adaptRun;
      const stopped = () => run !== adaptRun;
      set({ adapting: { value: 0 } });
      try {
        await get().refreshMotor();
        const motor = get().motor;
        const speech = ["medium", "small", "base", "tiny"].find((s) => motor?.speech.includes(s)) ?? null;
        const beats = new Map<string, CameraBeat[]>();
        for (const [i, item] of items.entries()) {
          let voice: VoiceAnalysis | null = null;
          if (motor?.enabled && motor.audio && speech) {
            try {
              voice = await motorVoice<VoiceAnalysis>(p.id, item.file, speech, (v) => !stopped() && set({ adapting: { value: (i + v) / items.length } }));
            } catch (e) {
              if (stopped()) return;
              set({ notice: translate("adapt.motorFailed", { error: String(e) }) });
            }
          }
          voice ??= sentencesFromLoudness(await api.cameraLoudness(p.id, item.file));
          if (stopped()) return;
          const sentences = voice.sentences;
          if (!sentences.length) continue;
          let labels = null;
          if (sentences.some((s) => s.text)) {
            try {
              labels = await get().askModel({
                title: translate("adapt.job", { name: item.name }),
                system: CAMERA_AGENT_SYSTEM,
                prompt: cameraAgentPrompt(sentences),
                onJob: (id) => (adaptJob = id),
                parse: (reply) => parseCameraReply(reply, sentences),
              });
            } catch (e) {
              if ((e as PipelineError).kind === "cancelled") return;
              set({ notice: translate("adapt.bySound", { error: (e as Error).message }) });
            }
          } else set({ notice: translate("adapt.noWords") });
          beats.set(item.id, videoBeats(sentences, labels ?? labelsBySound(sentences)));
        }
        const now = get().project;
        if (stopped() || now?.id !== p.id) return;
        // against the clips as they are now: they may have changed while listening
        const asked = clipId ? now.clips.map((c) => (c.id === clipId ? { ...c, cameraShots: undefined } : c)) : now.clips;
        const shots = clipShots(asked, cameraRuns(now.clips, now.library), beats).map((s, i) => (!clipId || now.clips[i].id === clipId ? s : null));
        if (!shots.some(Boolean)) return set({ notice: translate("adapt.nothing") });
        get().commit();
        patchProject((proj) => ({ ...proj, clips: proj.clips.map((c, i) => (shots[i] ? { ...c, cameraShots: shots[i], cameraEdges: undefined } : c)) }));
      } catch (e) {
        if (!stopped()) set({ notice: translate("adapt.failed", { error: String(e) }) });
      } finally {
        if (!stopped()) set({ adapting: null });
      }
    },
    cancelAdapt() {
      adaptRun++;
      void api.motorCancel();
      if (adaptJob) get().cancelJob(adaptJob);
      set({ adapting: null });
    },
    setCameraShots(clipId, beats) {
      const p = get().project;
      const index = p?.clips.findIndex((c) => c.id === clipId) ?? -1;
      if (!p || index < 0) return;
      get().commit();
      const cameraShots = beats ? { beats: [...beats].sort((a, b) => a.at - b.at), source: "manual" as const, sig: shotSignature(p.clips, cameraRuns(p.clips, p.library), index) } : undefined;
      patchClipLocal(clipId, { cameraShots, cameraEdges: undefined });
    },
    addCameraMove(clipId) {
      const p = get().project;
      const index = p?.clips.findIndex((c) => c.id === clipId) ?? -1;
      if (!p || index < 0) return;
      const clip = p.clips[index];
      const runs = cameraRuns(p.clips, p.library);
      const beats = clip.cameraShots?.beats ?? cameraDirections(p.clips, runs, { aspect: p.aspect, cameraEnabled: p.cameraEnabled, motion: p.cameraMotion !== false })[index]?.beats ?? [];
      const local = Math.round((get().playhead - clipStarts(p.clips)[index]) * 10) / 10;
      const at = Math.max(0, Math.min(local, clip.durationSec - 0.1));
      if (beats.some((b) => Math.abs(b.at - at) < 0.05)) return void set({ notice: translate("camclip.taken") });
      get().setCameraShots(clipId, insertBeat(beats, at, clip.durationSec));
    },
    setCameraEdges(clipId, edges) {
      const clip = get().project?.clips.find((c) => c.id === clipId);
      const versionId = clip?.versions[clip.current]?.id;
      if (!clip || !versionId) return;
      const next = edges ? { versionId, start: edges.start, end: edges.end } : undefined;
      if (JSON.stringify(next) === JSON.stringify(clip.cameraEdges)) return;
      patchClipLocal(clipId, { cameraEdges: next });
    },
    syncClipToCamera(clipId) {
      const p = get().project;
      if (!p) return;
      const runs = cameraRuns(p.clips, p.library);
      const voids = cameraVoids(p.clips, runs);
      const i = voids.findIndex((v) => v?.ownerClipId === clipId);
      if (i < 0) return;
      // up to the hundredth, so no part of the video is cut off by rounding
      const d = Math.min(600, Math.max(1, Math.ceil((voids[i]!.end - clipStarts(p.clips)[i]) * 100 - 1e-6) / 100));
      get().commit();
      patchClipLocal(p.clips[i].id, { durationSec: d, autoDuration: false });
    },

    async askModel<T>(req: AskRequest<T>): Promise<T> {
      const job = newJob("plan", req.title, req.clipId);
      addJob(job);
      req.onJob?.(job.id);
      try {
        let prompt = req.prompt;
        for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
          const reply = await callConnector(job.id, { system: req.system, prompt }, attempt);
          const result = req.parse(reply);
          if (result !== null) {
            patchJob(job.id, { status: "done", message: req.done?.(result) ?? translate("job.done"), endedAt: Date.now() });
            return result;
          }
          appendLog(job.id, `\n[invalid script reply]\n${reply.slice(0, 4000)}\n`);
          prompt = `${req.prompt}\n\nYour previous reply was not valid. Reply with ONE \`\`\`json block exactly in the requested shape.`;
        }
        throw new PipelineError(translate("notice.noUsableScript"), "content");
      } catch (e) {
        const err = e instanceof PipelineError ? e : new PipelineError(String(e), "internal");
        patchJob(job.id, { status: err.kind === "cancelled" ? "cancelled" : "failed", message: err.message, error: err.message, endedAt: Date.now() });
        throw err;
      }
    },

    async writeScript(req, opts) {
      const manual = req.mode === "manual";
      const proj = get().project!;
      const ctx = { aspect: proj.aspect, camera: req.camera, cameraSlot: slotOf(proj), banned: banRects(bannedWithSubtitles(req.banned, proj), proj.aspect), single: req.single, current: req.current };
      const recording = opts?.recording ? proj.library.find((i) => i.id === opts.recording) : undefined;
      if (recording?.transcript) {
        const sentences = spokenSentences(recording.transcript.words);
        return get().askModel<PlannedClip[]>({
          title: translate("job.titlePlan"),
          onJob: opts?.onJob,
          system: RECORDING_SYSTEM + brandPlannerRule(),
          prompt: recordingPrompt(sentences, { ...ctx, style: styleOf(proj) }),
          done: (plan) => translate("job.scripted", { count: plan.length }),
          parse: (reply) => {
            const plan = normalizeRecording(extractJson(reply), sentences, recording.durationSec);
            return plan.length ? plan : null;
          },
        });
      }
      return get().askModel<PlannedClip[]>({
        title: opts?.title ?? translate(manual ? "job.titlePlan" : "job.titleDirectorScript"),
        clipId: opts?.clipId,
        onJob: opts?.onJob,
        system: (manual ? MANUAL_SYSTEM : DIRECTOR_SYSTEM) + brandPlannerRule(),
        prompt: manual ? manualUserPrompt(req.text, { ...ctx, style: styleOf(proj) }) : directorUserPrompt(req.text, { ...ctx, totalSec: req.seconds }),
        done: (plan) => translate("job.scripted", { count: plan.length }),
        parse: (reply) => {
          const raw = extractJson(reply);
          let plan = manual ? normalizeManual(raw, req.text) : normalizeDirector(raw);
          if (plan.length === 0) return null;
          if (req.single) plan = plan.slice(0, 1);
          if (!manual && req.seconds) plan = fitDurations(plan, req.seconds);
          return plan;
        },
      });
    },

    async startPlan(req, opts) {
      planInsertAt = opts?.insertAt ?? null;
      const itemId = req.mode === "manual" ? get().genRecording : null;
      const item = get().project?.library.find((i) => i.id === itemId);
      // what the user fixed in the text box is what the video says: the words keep their times
      if (item?.transcript) {
        const words = alignWords(item.transcript.words, req.text, true);
        patchProject((proj) => ({ ...proj, library: proj.library.map((i) => (i.id === item.id && i.transcript ? { ...i, transcript: { ...i.transcript, words } } : i)) }));
      }
      const recording = item?.transcript ? item.id : undefined;
      const flow = { script: req.text, clips: [], mode: req.mode, recording };
      set({ planFlow: { ...flow, stage: "planning" } });
      let jobId: string | undefined;
      try {
        const plan = await get().writeScript(req, {
          recording,
          onJob: (id) => {
            jobId = id;
            set({ planFlow: { ...flow, stage: "planning", jobId: id } });
          },
        });
        // closed (or replaced) while the agent was working
        if (get().planFlow?.jobId !== jobId) return;
        const clips = plan.map((c, i) => ({ ...c, title: i === 0 && opts?.name?.trim() ? opts.name.trim() : c.title, id: uid("plan"), mode: req.mode, cameraOn: get().project?.cameraEnabled ? req.camera : true, banned: req.banned ?? [] }));
        set({ planFlow: { ...flow, stage: "review", clips } });
      } catch (e) {
        if (jobId && get().planFlow?.jobId !== jobId) return;
        set({ planFlow: { ...flow, stage: "error", error: (e as Error).message } });
      }
    },

    confirmPlan(clips) {
      const p = get().project!;
      get().commit();
      const batch = takeBatch();
      const { recording, script } = get().planFlow ?? {};
      set({ planFlow: null });
      if (recording) {
        if (!p.cameraEnabled) patchProject((proj) => ({ ...proj, cameraEnabled: true }));
        set({ genRecording: null, genText: "" });
      }
      clips.forEach((c, i) =>
        insertClip((planInsertAt ?? p.clips.length) + i, { name: c.title, mode: c.mode, text: c.speech, idea: c.idea, script, durationSec: c.durationSec, cameraOn: c.cameraOn || !!recording, banned: c.banned, cameraTake: recording && i === 0 ? { itemId: recording, inSec: 0, outSec: 0, zoom: 1, cx: 0.5, cy: 0.5 } : undefined }, batch),
      );
    },
    closePlan() {
      set({ planFlow: null });
    },

    patchClip(id, patch, opts) {
      if (opts?.commit) get().commit();
      patchClipLocal(id, patch);
    },
    setClipDuration(id, seconds) {
      const d = Math.min(600, Math.max(1, Math.round(seconds * 10) / 10));
      patchClipLocal(id, { durationSec: d, autoDuration: false });
    },
    setProps(id, props) {
      patchClipLocal(id, { props });
    },
    deleteClip(id) {
      const index = get().project?.clips.findIndex((c) => c.id === id) ?? -1;
      if (index < 0) return;
      get().commit();
      for (const j of get().jobs) {
        if (j.clipId === id && ["queued", "running", "validating", "retrying", "paused"].includes(j.status)) get().cancelJob(j.id);
      }
      patchProject((p) => ({ ...p, ranges: p.ranges?.filter((r) => r.clipId !== id), clips: withoutClip(p.clips, p.library, id), ...(p.soundDesign ? { soundDesign: dropClipSounds(p.soundDesign, id) } : {}) }));
      const clips = get().project!.clips;
      set({
        selectedCueId: null,
        playhead: Math.min(get().playhead, totalDuration(clips)),
        ...(get().selectedClipId === id ? { selectedClipId: (clips[index] ?? clips[index - 1])?.id ?? null, ...selection([]) } : {}),
      });
    },
    splitAtPlayhead() {
      const p = get().project;
      const at = p && locate(p.clips, get().playhead);
      if (!p || !at) return;
      const clip = p.clips[at.index];
      // a change from a range bar is aimed at seconds of the clips as they are
      if (get().animBusyId || get().regionBusyId || (clip.status !== "ready" && clip.status !== "idle")) return void set({ notice: translate("cut.busy", { name: clip.name }) });
      const local = cutPoint(clip, at.local, p.fps);
      if (local === null) return void set({ notice: translate("cut.tooClose") });
      get().commit();
      const rightId = uid("clip");
      patchProject((proj) => splitClip(proj, clip.id, local, rightId));
      set({ selectedClipId: rightId, selectedCueId: null, selectedMusicId: null, ...selection([]) });
    },
    moveClip(id, dir) {
      get().commit();
      patchProject((p) => {
        const i = p.clips.findIndex((c) => c.id === id);
        const j = i + dir;
        if (i < 0 || j < 0 || j >= p.clips.length) return p;
        const clips = [...p.clips];
        [clips[i], clips[j]] = [clips[j], clips[i]];
        return { ...p, clips };
      });
    },

    async restoreVersion(id, index) {
      const p = get().project!;
      const clip = p.clips.find((c) => c.id === id);
      const v = clip?.versions[index];
      if (!clip || !v) return;
      const props = await readVersionProps(p.id, v.batch, versionFile(clip, v));
      get().commit();
      patchClipLocal(id, { current: index, props, trim: v.trim, status: "ready", error: undefined });
    },

    revise(id, request, componentIds) {
      if (!request.trim()) return;
      if (componentIds?.length === 1 && componentIds[0] === "camera") {
        const clip = get().project?.clips.find((c) => c.id === id);
        const projectId = get().project?.id;
        if (clip)
          void editCamera(id, { from: 0, to: clip.durationSec }, request, () => get().project?.id !== projectId).catch((e) => {
            if ((e as PipelineError).kind !== "cancelled") set({ notice: translate("camedit.failed", { error: (e as Error).message }) });
          });
        return;
      }
      const batch = takeBatch();
      void runClipJob(id, "revise", batch, request, componentIds ?? null);
    },
    rewriteScript(id, adapt) {
      const proj = get().project;
      const clip = proj?.clips.find((c) => c.id === id);
      if (!proj || !clip || !clip.prompt.trim()) return;
      void (async () => {
        const idle = () => (clip.current >= 0 ? "ready" : "idle");
        patchClipLocal(id, { status: "queued", error: undefined });
        const manual = clip.promptMode === "manual";
        try {
          const [plan] = await get().writeScript(
            { mode: clip.promptMode, text: clip.prompt, seconds: manual ? undefined : clip.durationSec, camera: proj.cameraEnabled && clip.cameraOn, banned: clip.banned, single: true, current: adapt ? clip.idea : undefined },
            { title: translate("job.titleDirector", { name: clip.name }), clipId: id },
          );
          get().commit();
          // a manual script says how long it is; an auto clip keeps the length the user set
          patchClipLocal(id, { idea: plan.idea, status: idle(), ...(manual ? { durationSec: plan.durationSec, autoDuration: false } : {}) });
        } catch (e) {
          const cancelled = (e as PipelineError).kind === "cancelled";
          patchClipLocal(id, { status: idle() });
          if (!cancelled) set({ notice: (e as Error).message });
        }
      })();
    },
    regenerate(id) {
      const batch = takeBatch();
      void runClipJob(id, "generate", batch);
    },

    cancelJob(jobId) {
      const backend = backendIds.get(jobId);
      if (backend) void api.connectorCancel(backend);
      patchJob(jobId, { message: translate("job.cancelling") });
    },
    clearFinishedJobs() {
      set((s) => ({ jobs: s.jobs.filter((j) => ["queued", "running", "validating", "retrying", "paused"].includes(j.status)) }));
    },

    commit() {
      const p = get().project;
      if (!p || undoHeld) return;
      const snap = serializeProject(p);
      const stack = get().undoStack;
      if (stack[stack.length - 1] === snap) return;
      set({ undoStack: [...stack, snap].slice(-UNDO_LIMIT), redoStack: [] });
    },
    async undo() {
      const { project, undoStack } = get();
      if (!project || undoStack.length === 0) return;
      const snap = undoStack[undoStack.length - 1];
      const restored = hydrateProject(snap);
      const merged = mergeTransient(restored, project);
      set({ project: merged, undoStack: undoStack.slice(0, -1), redoStack: [...get().redoStack, serializeProject(project)] });
      scheduleSave();
    },
    async redo() {
      const { project, redoStack } = get();
      if (!project || redoStack.length === 0) return;
      const snap = redoStack[redoStack.length - 1];
      const restored = mergeTransient(hydrateProject(snap), project);
      set({ project: restored, redoStack: redoStack.slice(0, -1), undoStack: [...get().undoStack, serializeProject(project)] });
      scheduleSave();
    },

    select: (id) => set((s) => ({ selectedCueId: null, selectedMusicId: null, soundOpen: false, ...(s.selectedClipId === id ? {} : { selectedClipId: id, ...selection([]) }) })),
    setPlayhead: (t) => set({ playhead: Math.max(0, Math.min(t, totalDuration(get().project?.clips ?? []))) }),
    setPlaying: (playing) => set({ playing }),
    // switching panels closes "My elements", which would otherwise cover the new one
    setTab: (tab) => set((s) => ({ tab, ...(tab === s.tab ? {} : { libraryOpen: false }), ...(tab === "scripts" ? { playing: false } : {}) })),
    setZoom: (zoom) => set({ zoom: Math.min(160, Math.max(8, zoom)) }),
    setNotice: (notice) => set({ notice }),
    openAddDialog: (addDialogIndex) => set({ addDialogIndex }),

    async getClipHtml(clip) {
      const p = get().project;
      const v = clip.versions[clip.current];
      if (!p || !v) return null;
      const key = `${clip.id}:${v.id}`;
      const cached = get().htmlCache[key];
      if (cached) return cached;
      const html = await readVersionHtml(p.id, v.batch, versionFile(clip, v));
      set((s) => ({ htmlCache: { ...s.htmlCache, [key]: html } }));
      return html;
    },
    currentStyle() {
      return styleOf(get().project!);
    },
  };
});

/** Keeps live job state on clips that exist both in the restored snapshot and now. */
function mergeTransient(restored: Project, current: Project): Project {
  const live = new Map(current.clips.map((c) => [c.id, c]));
  return {
    ...restored,
    clips: restored.clips.map((c) => {
      const l = live.get(c.id);
      return l && ["queued", "running", "validating", "retrying"].includes(l.status) ? { ...c, status: l.status, jobId: l.jobId } : c;
    }),
  };
}
