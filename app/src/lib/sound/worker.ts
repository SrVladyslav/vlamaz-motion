/** Mixes the effects track and the music track off the UI thread. */
import { mixMusic, soundKey } from "../music";
import type { MusicBlock } from "../types";
import { mixCues, type MixOptions } from "./render";
import type { SoundCue } from "./schema";
import { synthesize, type Pcm } from "./synth";

export interface RenderRequest {
  id: number;
  cues: SoundCue[];
  /** The decoded uploads the cues use; synthesized sounds are made here. */
  files: Record<string, Pcm>;
  seconds: number;
  options: MixOptions;
}

export interface MusicRequest {
  id: number;
  music: MusicBlock[];
  files: Record<string, Pcm>;
  seconds: number;
}

export type WorkerJob = Omit<RenderRequest, "id"> | Omit<MusicRequest, "id">;

self.onmessage = (e: MessageEvent<RenderRequest | MusicRequest>) => {
  const job = e.data;
  const { id } = job;
  const pcm = "music" in job ? mixMusic(job.music, (b) => job.files[soundKey(b)] ?? null, job.seconds) : mixCues(job.cues, (a) => job.files[a] ?? synthesize(a)?.pcm ?? null, job.seconds, job.options);
  (self as unknown as Worker).postMessage({ id, l: pcm.l, r: pcm.r }, [pcm.l.buffer, pcm.r.buffer]);
};
