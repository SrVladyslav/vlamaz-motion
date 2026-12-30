/** Loads what the effects track needs (uploaded sounds, the voice's loudness) and renders it. Used by preview and export. */
import { cameraRuns } from "../camera";
import { api } from "../tauri";
import type { LibraryItem, Loudness, MusicBlock, Project } from "../types";
import type { ProjectSound } from "./project";
import { newDesign } from "./design";
import { soundKey } from "../music";
import { peakOf, synthesize, type Pcm } from "./synth";
import { voiceActivity } from "./voice";
import type { WorkerJob } from "./worker";

const files = new Map<string, Promise<Pcm | null>>();
const loudness = new Map<string, Promise<Loudness | null>>();

/** A library or shared sound as 48 kHz stereo, decoded once by the backend's ffmpeg. Null when it cannot be read. */
/** Music and effects are different folders, and a stretched track is its own sound. */
const pcmKey = (project: string, file: string, shared: boolean, music: boolean, speed: number) => `${shared ? "" : project}/${music ? "music/" : ""}${file}${speed === 1 ? "" : `@${speed}`}`;

export function filePcm(project: string, file: string, shared: boolean, music = false, speed = 1): Promise<Pcm | null> {
  const key = pcmKey(project, file, shared, music, speed);
  let p = files.get(key);
  if (!p) {
    p = (music ? api.soundPcm(project, file, shared, true, speed) : api.soundPcm(project, file, shared)).then(
      (bytes) => {
        const data = new Float32Array(bytes);
        const l = new Float32Array(data.length >> 1);
        const r = new Float32Array(data.length >> 1);
        for (let i = 0; i < l.length; i++) {
          l[i] = data[i * 2];
          r[i] = data[i * 2 + 1];
        }
        return { l, r };
      },
      () => {
        files.delete(key);
        return null;
      },
    );
    files.set(key, p);
  }
  return p;
}

export const forgetFile = (project: string, file: string, shared: boolean) => void files.delete(pcmKey(project, file, shared, false, 1));

export const filePeak = async (project: string, file: string, shared: boolean): Promise<number | null> => {
  const pcm = await filePcm(project, file, shared);
  return pcm ? peakOf(pcm.l) : null;
};

export async function assetPcm(project: string, sound: ProjectSound, assetId: string): Promise<Pcm | null> {
  const asset = sound.assets.find((a) => a.id === assetId);
  if (!asset) return null;
  return asset.source === "synth" ? (synthesize(assetId)?.pcm ?? null) : filePcm(project, asset.file!, asset.source === "shared");
}

function videoLoudness(project: string, itemId: string, file: string): Promise<Loudness | null> {
  const key = `${project}/${itemId}`;
  let p = loudness.get(key);
  if (!p) {
    p = api.cameraLoudness(project, file).catch(() => null);
    loudness.set(key, p);
  }
  return p;
}

let worker: Worker | null = null;
let jobs = 0;
const waiting = new Map<number, (pcm: Pcm) => void>();

function render(request: WorkerJob): Promise<Pcm> {
  if (!worker) {
    worker = new Worker(new URL("./worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<{ id: number } & Pcm>) => {
      waiting.get(e.data.id)?.({ l: e.data.l, r: e.data.r });
      waiting.delete(e.data.id);
    };
  }
  const id = ++jobs;
  return new Promise((resolve) => {
    waiting.set(id, resolve);
    worker!.postMessage({ ...request, id });
  });
}

/** What the track depends on: the same key, the same samples. */
export function stemKey(project: Project, sound: ProjectSound): string {
  const d = project.soundDesign ?? newDesign();
  const voice = d.ducking ? cameraRuns(project.clips, project.library).map((r) => [r.item.id, r.tlStart, r.length, r.take.inSec]) : [];
  return JSON.stringify([project.id, sound.duration, sound.cues, d.masterDb, d.busDb, d.ducking, voice]);
}

export async function renderStem(project: Project, sound: ProjectSound): Promise<Pcm> {
  const d = project.soundDesign ?? newDesign();
  const used: Record<string, Pcm> = {};
  for (const id of new Set(sound.cues.map((c) => c.assetId))) {
    if (id.startsWith("synth:")) continue;
    const pcm = await assetPcm(project.id, sound, id);
    if (pcm) used[id] = pcm;
  }
  let voice = null;
  if (d.ducking) {
    const runs = cameraRuns(project.clips, project.library);
    const levels: Record<string, Loudness> = {};
    for (const item of new Map(runs.map((r) => [r.item.id, r.item])).values()) {
      const l = await videoLoudness(project.id, item.id, item.file);
      if (l) levels[item.id] = l;
    }
    voice = voiceActivity(runs, levels, sound.duration);
  }
  return render({ cues: sound.cues, files: used, seconds: sound.duration, options: { masterDb: d.masterDb, busDb: d.busDb, voice } });
}

/** A music track of the project or the shared folder, whole. */
export const musicPcm = (project: Project, shared: LibraryItem[], itemId: string, speed = 1): Promise<Pcm | null> => {
  const own = project.library.find((i) => i.id === itemId);
  const item = own ?? shared.find((i) => i.id === itemId);
  return item ? filePcm(project.id, item.file, !own, true, speed) : Promise.resolve(null);
};

/** Speeds tried while dragging pile up: only those a block still has are kept in memory. */
function forgetStretched(blocks: MusicBlock[], project: Project, shared: LibraryItem[]) {
  const used = new Set(
    blocks.flatMap((b) => {
      const own = project.library.find((i) => i.id === b.itemId);
      const item = own ?? shared.find((i) => i.id === b.itemId);
      return item && b.speed !== 1 ? [pcmKey(project.id, item.file, !own, true, b.speed)] : [];
    }),
  );
  for (const key of files.keys()) if (/@[\d.]+$/.test(key) && !used.has(key)) files.delete(key);
}

/** What the music track depends on: the same key, the same samples. */
export const musicKey = (project: Project, shared: LibraryItem[], blocks: MusicBlock[], seconds: number): string =>
  blocks.length && seconds > 0 ? JSON.stringify([project.id, seconds, blocks, blocks.map((b) => [...project.library, ...shared].find((i) => i.id === b.itemId)?.file)]) : "";

/** The background music, mixed, from the project's time zero to the end of the video. */
export async function renderMusic(project: Project, shared: LibraryItem[], seconds: number): Promise<Pcm> {
  const blocks = project.music ?? [];
  const files: Record<string, Pcm> = {};
  for (const b of new Map(blocks.filter((x) => !x.muted).map((x) => [soundKey(x), x])).values()) {
    const pcm = await musicPcm(project, shared, b.itemId, b.speed);
    if (pcm) files[soundKey(b)] = pcm;
  }
  forgetStretched(blocks, project, shared);
  return render({ music: blocks, files, seconds });
}
