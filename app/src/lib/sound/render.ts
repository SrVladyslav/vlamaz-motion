/**
 * Mixes cues into one stereo effects track that starts at the project's time zero. The preview plays it and the export
 * takes the very same samples, so they cannot disagree.
 */
import { SAMPLE_RATE, type Bus, type SoundCue } from "./schema";
import type { Pcm } from "./synth";

/** The loudest the effects track gets: about -1 dBFS. */
export const CEILING = 0.89;
const KNEE = 0.7;
const FADE_IN = 0.002;
const FADE_OUT = 0.006;
const DUCK_DB = -7;
const ATTACK = 0.04;
const RELEASE = 0.3;

export const db = (x: number) => 10 ** (x / 20);

/** Where the voice is heard: one flag per `step` seconds of the timeline. */
export interface VoiceActivity {
  step: number;
  speaking: boolean[];
}

export interface MixOptions {
  masterDb: number;
  busDb: Record<Bus, number>;
  voice?: VoiceActivity | null;
}

/** The effects' gain over time while the voice speaks: it goes down quickly and comes back slowly. */
function duckCurve(voice: VoiceActivity, length: number): Float32Array {
  const out = new Float32Array(length);
  const down = 1 - Math.exp(-1 / (ATTACK * SAMPLE_RATE));
  const up = 1 - Math.exp(-1 / (RELEASE * SAMPLE_RATE));
  const low = db(DUCK_DB);
  let g = 1;
  for (let i = 0; i < length; i++) {
    const target = voice.speaking[Math.floor(i / SAMPLE_RATE / voice.step)] ? low : 1;
    g += (target - g) * (target < g ? down : up);
    out[i] = g;
  }
  return out;
}

/** Leaves ordinary levels alone and rounds off what would clip. */
export function limit(x: number): number {
  const a = Math.abs(x);
  if (a <= KNEE) return x;
  return Math.sign(x) * (KNEE + (CEILING - KNEE) * Math.tanh((a - KNEE) / (CEILING - KNEE)));
}

export function mixCues(cues: SoundCue[], pcmOf: (assetId: string) => Pcm | null, seconds: number, o: MixOptions): Pcm {
  const length = Math.max(1, Math.round(seconds * SAMPLE_RATE));
  const l = new Float32Array(length);
  const r = new Float32Array(length);
  for (const cue of cues) {
    if (cue.muted) continue;
    const src = pcmOf(cue.assetId);
    if (!src) continue;
    const gain = db(cue.gainDb + o.masterDb + (o.busDb[cue.bus] ?? 0));
    const gl = gain * Math.min(1, 1 - cue.pan);
    const gr = gain * Math.min(1, 1 + cue.pan);
    const count = Math.min(Math.round(cue.duration * SAMPLE_RATE), length - cue.startSample);
    const first = cue.sourceOffset * SAMPLE_RATE;
    // a sound cut into needs a fade, one played from its start has its own attack
    const fadeIn = cue.sourceOffset > 0 ? FADE_IN * SAMPLE_RATE : 0;
    const fadeOut = Math.min(count, FADE_OUT * SAMPLE_RATE);
    for (let i = 0; i < count; i++) {
      const at = first + i;
      const k = Math.floor(at);
      if (k >= src.l.length) break;
      const f = at - k;
      const next = Math.min(k + 1, src.l.length - 1);
      let env = 1;
      if (i < fadeIn) env = i / fadeIn;
      if (count - 1 - i < fadeOut) env *= (count - 1 - i) / fadeOut;
      l[cue.startSample + i] += (src.l[k] * (1 - f) + src.l[next] * f) * gl * env;
      r[cue.startSample + i] += (src.r[k] * (1 - f) + src.r[next] * f) * gr * env;
    }
  }
  const duck = o.voice?.speaking.some(Boolean) ? duckCurve(o.voice, length) : null;
  for (let i = 0; i < length; i++) {
    const g = duck ? duck[i] : 1;
    l[i] = limit(l[i] * g);
    r[i] = limit(r[i] * g);
  }
  return { l, r };
}

/** 24-bit stereo WAV of `pcm`, or of its stretch from `from` to `to` seconds. */
export function encodeWav(pcm: Pcm, from = 0, to = pcm.l.length / SAMPLE_RATE): Uint8Array {
  const start = Math.max(0, Math.round(from * SAMPLE_RATE));
  const frames = Math.max(0, Math.min(pcm.l.length, Math.round(to * SAMPLE_RATE)) - start);
  const bytes = frames * 6;
  const out = new Uint8Array(44 + bytes);
  const view = new DataView(out.buffer);
  const text = (at: number, s: string) => [...s].forEach((c, i) => (out[at + i] = c.charCodeAt(0)));
  text(0, "RIFF");
  view.setUint32(4, 36 + bytes, true);
  text(8, "WAVEfmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 2, true);
  view.setUint32(24, SAMPLE_RATE, true);
  view.setUint32(28, SAMPLE_RATE * 6, true);
  view.setUint16(32, 6, true);
  view.setUint16(34, 24, true);
  text(36, "data");
  view.setUint32(40, bytes, true);
  let at = 44;
  for (let i = start; i < start + frames; i++)
    for (const s of [pcm.l[i], pcm.r[i]]) {
      const v = Math.round(Math.max(-1, Math.min(1, s)) * 8388607);
      out[at++] = v & 255;
      out[at++] = (v >> 8) & 255;
      out[at++] = (v >> 16) & 255;
    }
  return out;
}
