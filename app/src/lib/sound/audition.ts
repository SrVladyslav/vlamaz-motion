/** "Listen to it": plays one sound as a cue would, stopping the one before. */
import { db } from "./render";
import { SAMPLE_RATE, type SoundCue } from "./schema";
import type { Pcm } from "./synth";

let context: AudioContext | null = null;
let playing: AudioBufferSourceNode | null = null;

export function audition(pcm: Pcm, cue?: Partial<Pick<SoundCue, "gainDb" | "pan">>): void {
  context ??= new AudioContext({ sampleRate: SAMPLE_RATE });
  void context.resume();
  playing?.stop();
  const buffer = context.createBuffer(2, pcm.l.length, SAMPLE_RATE);
  const gain = db(cue?.gainDb ?? -6);
  const pan = cue?.pan ?? 0;
  const left = buffer.getChannelData(0);
  const right = buffer.getChannelData(1);
  for (let i = 0; i < pcm.l.length; i++) {
    left[i] = pcm.l[i] * gain * Math.min(1, 1 - pan);
    right[i] = pcm.r[i] * gain * Math.min(1, 1 + pan);
  }
  playing = context.createBufferSource();
  playing.buffer = buffer;
  playing.connect(context.destination);
  playing.start();
}
