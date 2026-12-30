import { Channel, convertFileSrc, invoke } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { open } from "@tauri-apps/plugin-dialog";
import type { ExportAudioArg, ExportCameraArg } from "./camera";
import type { AppSettings, AudioStatus, ConnectorInfo, FacePoint, JobEnvelope, LibraryKind, Loudness, ModelInfo, MotorStatus, StyleTemplate, Transcript } from "./types";

export interface ProjectSummary {
  id: string;
  name: string;
  updated: number;
  clipCount: number;
}

export const api = {
  settingsGet: () => invoke<AppSettings>("settings_get"),
  setMaxParallel: (value: number) => invoke<void>("settings_set_max_parallel", { value }),
  setBudget: (value: number | null) => invoke<void>("settings_set_budget", { value }),
  setExportDir: (value: string | null) => invoke<void>("settings_set_export_dir", { value }),
  envSet: (name: string, value: string) => invoke<void>("env_set", { name, value }),
  envDelete: (name: string) => invoke<void>("env_delete", { name }),

  connectors: () => invoke<ConnectorInfo[]>("connectors_list"),
  connectorEnable: (id: string, hash: string, acknowledged: boolean) => invoke<void>("connector_enable", { id, hash, acknowledged }),
  connectorDisable: (id: string) => invoke<void>("connector_disable", { id }),
  connectorModels: async (id: string): Promise<ModelInfo[]> => (await invoke<{ models: ModelInfo[] }>("connector_describe", { id })).models,
  connectorCancel: (jobId: string) => invoke<void>("connector_cancel", { jobId }),

  styles: () => invoke<StyleTemplate[]>("styles_list"),
  brandAssets: () => invoke<Record<string, string>>("brand_assets"),
  styleSave: (template: StyleTemplate) => invoke<void>("style_save", { template }),

  projects: () => invoke<ProjectSummary[]>("projects_list"),
  projectCreate: (id: string) => invoke<void>("project_create", { id }),
  projectDelete: (id: string) => invoke<void>("project_delete", { id }),
  read: (project: string, rel: string) => invoke<string>("project_read", { project, rel }),
  write: (project: string, rel: string, content: string) => invoke<void>("project_write", { project, rel, content }),
  exists: (project: string, rel: string) => invoke<boolean>("project_exists", { project, rel }),
  /** The contents of the project's saved video scripts. */
  listScripts: (project: string) => invoke<string[]>("project_list_scripts", { project }),
  removeScript: (project: string, id: string) => invoke<void>("project_remove_script", { project, id }),
  absPath: (project: string, rel: string) => invoke<string>("project_abs_path", { project, rel }),
  importLibrary: (project: string, kind: LibraryKind, source: string) => invoke<string>("project_import_library", { project, kind, source }),
  removeLibraryFile: (project: string, rel: string) => invoke<void>("project_remove_library_file", { project, rel }),
  /** Lets the webview play a sound the user picked but has not added yet. */
  effectPreview: (source: string) => invoke<string>("effects_preview", { source }),
  effectsRead: (music = false) => invoke<string>("effects_read", { music }),
  eventsRead: () => invoke<string>("events_read"),
  eventsWrite: (content: string) => invoke<void>("events_write", { content }),
  effectsWrite: (content: string, music = false) => invoke<void>("effects_write", { content, music }),
  effectImport: (source: string, music = false) => invoke<string>("effects_import", { source, music }),
  effectPath: (file: string, music = false) => invoke<string>("effects_abs_path", { file, music }),
  effectRemove: (file: string, music = false) => invoke<void>("effects_remove", { file, music }),
  openFolder: (kind: "connectors" | "projects" | "renders" | "audio", project?: string) => invoke<void>("open_folder", { kind, project: project ?? null }),

  audioModels: () => invoke<AudioStatus>("audio_models_list"),
  audioDownload: (id: string) => invoke<void>("audio_model_download", { id }),
  audioCancel: (id: string) => invoke<void>("audio_model_cancel", { id }),
  audioDelete: (id: string) => invoke<void>("audio_model_delete", { id }),
  audioSelect: (id: string) => invoke<void>("audio_model_select", { id }),
  /** One 16 kHz mono WAV chunk in (raw bytes, no JSON), its text out. */
  audioTranscribe: (wav: Uint8Array) => invoke<string>("audio_transcribe", wav),

  mediaRegister: (project: string, rel: string) => invoke<string>("media_register", { project, rel }),
  clipRegister: (html: string) => invoke<string>("clip_register", { html }),

  videoTranscribeCancel: () => invoke<void>("video_transcribe_cancel"),

  motorStatus: () => invoke<MotorStatus>("motor_status"),
  motorSetEnabled: (value: boolean) => invoke<void>("motor_set_enabled", { value }),
  motorCancel: () => invoke<void>("motor_cancel"),
  /** A sound of the project or the shared folder as 48 kHz stereo f32le samples. */
  soundPcm: (project: string, file: string, shared: boolean, music = false, speed = 1) => invoke<ArrayBuffer>("sound_pcm", { project, file, shared, music, speed }),
  /** Writes the rendered effects track into the project's cache and returns its project-relative path. */
  soundStemWrite: (project: string, wav: Uint8Array, track: "sfx" | "music" = "sfx") => invoke<string>("sound_stem_write", wav, { headers: { "x-project": encodeURIComponent(project), "x-track": track } }),
  /** LUFS of a stretch of a music file or (`video`) of a video's sound. */
  audioLoudness: (args: { project: string; file: string; shared: boolean; video: boolean; from: number; length: number }) => invoke<number>("audio_loudness", args),
  /** The motor's look at an uploaded sound: its length and where it hits. */
  motorSound: (project: string, file: string, shared: boolean) => invoke<{ duration: number; peakTime: number; category: string | null }>("motor_sound", { project, file, shared }),
  /** The loudness of a camera video, with ffmpeg alone. */
  cameraLoudness: (project: string, file: string) => invoke<Loudness>("camera_loudness", { project, file }),
};

/** Where the face is over a camera video (cached by the backend). */
export function motorFaces(project: string, file: string, duration: number): Promise<{ face: FacePoint[]; coverage: number }> {
  return invoke("motor_analyze", { project, file, voice: false, speech: null, duration, onEvent: new Channel() });
}

/** The words of a camera video with their times, by the speech model chosen in Settings (cached by the backend). */
export function videoTranscribe(project: string, file: string, onProgress: (value: number) => void): Promise<Transcript> {
  const ch = new Channel<{ value: number }>();
  ch.onmessage = (e) => onProgress(e.value);
  return invoke<Transcript>("video_transcribe", { project, file, onEvent: ch });
}

/** The sentences of a camera video and how each was said (cached by the backend). */
export function motorVoice<T>(project: string, file: string, speech: string | null, onProgress: (value: number) => void): Promise<T> {
  const ch = new Channel<{ value: number }>();
  ch.onmessage = (e) => onProgress(e.value);
  return invoke<T>("motor_analyze", { project, file, voice: true, speech, duration: null, onEvent: ch });
}

/**
 * Runs a job on the backend. Resolves when the job is finished, with its terminal envelope (the
 * `result` or `error` event). That envelope is the command's return value, not a Channel message:
 * big Channel messages arrive asynchronously and could land after this promise resolved.
 */
export function runConnector(
  args: { jobId: string; connectorId: string; model: string | null; system: string; prompt: string },
  onEnvelope: (e: JobEnvelope) => void,
): Promise<JobEnvelope | null> {
  const ch = new Channel<JobEnvelope>();
  ch.onmessage = onEnvelope;
  return invoke<JobEnvelope | null>("connector_run", { ...args, onEvent: ch });
}

export const VIDEO_EXTENSIONS = ["mp4", "mov", "mkv", "webm", "m4v"];
export const AUDIO_EXTENSIONS = ["mp3", "wav", "ogg", "m4a", "aac", "flac", "opus"];
export const IMAGE_EXTENSIONS = ["png", "jpg", "jpeg", "webp", "gif"];
export const extensionsOf = (kind: LibraryKind) => (kind === "effect" || kind === "music" ? AUDIO_EXTENSIONS : kind === "video" ? [...VIDEO_EXTENSIONS, ...IMAGE_EXTENSIONS] : VIDEO_EXTENSIONS);

/** The file picker for one library tab: any number of files of the right type. */
export async function pickLibraryFiles(kind: LibraryKind): Promise<string[]> {
  const r = await open({ multiple: true, filters: [{ name: kind === "effect" || kind === "music" ? "Sound" : kind === "video" ? "Video / Image" : "Video", extensions: extensionsOf(kind) }] });
  return Array.isArray(r) ? r : typeof r === "string" ? [r] : [];
}

/** Calls `handler` for files dropped on the window from the file manager, and for hovering over it. Returns the unsubscribe. */
export async function onFileDrop(handler: (e: { type: "over" | "leave" | "drop"; x: number; y: number; paths: string[] }) => void): Promise<() => void> {
  const dpr = window.devicePixelRatio || 1;
  return getCurrentWebview().onDragDropEvent((ev) => {
    const p = ev.payload;
    if (p.type === "leave") handler({ type: "leave", x: 0, y: 0, paths: [] });
    else handler({ type: p.type === "drop" ? "drop" : "over", x: p.position.x / dpr, y: p.position.y / dpr, paths: p.type === "over" ? [] : p.paths });
  });
}

export async function pickFolder(): Promise<string | null> {
  const r = await open({ directory: true, multiple: false });
  return typeof r === "string" ? r : null;
}

export const fileUrl = (absPath: string): string => convertFileSrc(absPath);

/** URL a sandboxed iframe uses to load a registered clip document. */
export function clipUrl(id: string): string {
  return navigator.userAgent.includes("Windows") ? `http://clip.localhost/${id}` : `clip://localhost/${id}`;
}

export type { ExportAudioArg, ExportCameraArg } from "./camera";

export interface ExportClipArg {
  doc: string;
  duration: number;
  start: number;
  camera_on: boolean;
  /** The camera videos of this clip, cut to it, in order (empty = none). */
  camera: ExportCameraArg[];
  /** The user's videos and photos of this clip. */
  media: ExportMediaArg[];
}

export interface ExportMediaArg {
  id: string;
  file: string;
  image: boolean;
  duration: number;
  at: number;
  until?: number;
  from?: number;
  /** 0 = muted. */
  volume: number;
}

export interface ExportProgress {
  frame: number;
  total: number;
  stage: "rendering" | "encoding" | "loudness";
  /** `loudness`: what the normalized sound measures. */
  lufs?: number;
  peak?: number;
}

export const exportApi = {
  tools: () => invoke<{ ffmpeg: { Ok?: string; Err?: string } | string; chromium: { Ok?: string; Err?: string } | string }>("export_tools"),
  cancel: () => invoke<void>("export_cancel"),
  reveal: (path: string) => invoke<void>("export_reveal", { path }),
  run: (
    args: {
      project: string;
      fileName: string;
      /** Folder for this export only; null = the Settings folder, else the project's renders folder. */
      outDir: string | null;
      params: { clips: ExportClipArg[]; fps: number; width: number; height: number; scale: number; with_camera: boolean; audio: ExportAudioArg[]; sfx: { file: string; shared: boolean; start: number }[]; stem?: string | null; music?: string | null; stems?: boolean; normalize?: boolean };
    },
    onProgress: (p: ExportProgress) => void,
  ): Promise<string> => {
    const ch = new Channel<ExportProgress>();
    ch.onmessage = onProgress;
    return invoke<string>("export_run", { ...args, onEvent: ch });
  },
};
