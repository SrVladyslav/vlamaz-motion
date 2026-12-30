/**
 * The starter bank: short sounds made by arithmetic (sines and filtered noise), not recordings. They are synthesized
 * approximations: warm, rounded and short. One per meaning, and the same name always gives the same samples.
 */
import { SAMPLE_RATE, SOUNDS, type SoundAsset, type SoundName } from "./schema";

export interface Pcm {
  l: Float32Array;
  r: Float32Array;
}

function random(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** A resonant band-pass whose centre can move (a state variable filter). */
function bandpass(q: number) {
  let low = 0;
  let band = 0;
  return (x: number, hz: number) => {
    const f = 2 * Math.sin((Math.PI * Math.min(hz, 7000)) / SAMPLE_RATE);
    low += f * band;
    band += f * (x - low - band / q);
    return band;
  };
}

type Voice = (t: number) => number;

const TAU = Math.PI * 2;
const tone = (hz: number, t: number) => Math.sin(TAU * hz * t);
/** A short rounded note starting at `at`. */
const note = (t: number, at: number, hz: number, decay: number, attack = 0.005) => (t < at ? 0 : tone(hz, t - at) * hit(t - at, attack, decay));
/** A tone that slides from `from` to `to` over `dur` seconds. */
const glide = (t: number, dur: number, from: number, to: number) => Math.sin(TAU * (from * t + ((to - from) * t * t) / (2 * dur)));
/** One-pole low-pass: takes the edge off noise. */
function lowpass(hz: number) {
  const a = 1 - Math.exp((-TAU * hz) / SAMPLE_RATE);
  let y = 0;
  return (x: number) => (y += a * (x - y));
}
/** 0 → 1 in `attack` seconds, then falls with time constant `decay`. */
const hit = (t: number, attack: number, decay: number) => (t < 0 ? 0 : Math.min(1, t / attack) * Math.exp(-Math.max(0, t - attack) / decay));
/** A swell with its top at `peak` (0..1 of `dur`). */
const swell = (t: number, dur: number, peak: number) => {
  const p = t / dur;
  if (p <= 0 || p >= 1) return 0;
  const k = p < peak ? p / peak : (1 - p) / (1 - peak);
  return Math.sin((Math.PI / 2) * k) ** 2;
};

/** Seconds and the voice of each sound. */
function build(name: SoundName, noise: () => number): { dur: number; voice: Voice } {
  const n = () => noise() * 2 - 1;
  const bp = bandpass(1.1);
  const bp2 = bandpass(1.1);
  const soft = lowpass(1800);
  const air = (t: number, dur: number, from: number, to: number, peak: number) => bp(soft(n()), from + (to - from) * (t / dur)) * swell(t, dur, peak);
  switch (name) {
    case "appear":
      return { dur: 0.13, voice: (t) => glide(t, 0.13, 470, 390) * hit(t, 0.006, 0.03) * 0.8 + soft(n()) * hit(t, 0.004, 0.012) * 0.25 };
    case "disappear":
      return { dur: 0.2, voice: (t) => air(t, 0.2, 1500, 450, 0.25) };
    case "reveal":
      return { dur: 0.25, voice: (t) => note(t, 0, 330, 0.07, 0.012) + note(t, 0.015, 495, 0.08, 0.02) * 0.6 };
    case "focus":
      return { dur: 0.09, voice: (t) => note(t, 0, 1320, 0.022, 0.004) + note(t, 0, 660, 0.03, 0.01) * 0.4 };
    case "select":
      return { dur: 0.06, voice: (t) => note(t, 0, 880, 0.01, 0.002) + soft(n()) * hit(t, 0.001, 0.003) * 0.4 };
    case "pointer":
      return { dur: 0.05, voice: (t) => note(t, 0, 1050, 0.008, 0.004) };
    case "move":
      return { dur: 0.22, voice: (t) => air(t, 0.22, 650, 1500, 0.55) };
    case "swap":
      return { dur: 0.26, voice: (t) => air(t, 0.26, 600, 1600, 0.5) + bp2(n(), 1600 - 1000 * (t / 0.26)) * swell(t, 0.26, 0.5) * 0.35 };
    case "transform":
      return { dur: 0.36, voice: (t) => (glide(t, 0.36, 290, 440) + glide(t, 0.36, 580, 880) * 0.2) * swell(t, 0.36, 0.45) + air(t, 0.36, 500, 1200, 0.5) * 0.3 };
    case "connect":
      return { dur: 0.15, voice: (t) => note(t, 0, 700, 0.018) + note(t, 0.055, 1050, 0.022) * 0.85 };
    case "split":
      return { dur: 0.2, voice: (t) => note(t, 0, 620, 0.02, 0.003) + note(t, 0.085, 930, 0.025, 0.003) * 0.8 + soft(n()) * (hit(t, 0.001, 0.004) + hit(t - 0.085, 0.001, 0.004)) * 0.3 };
    case "merge":
      return { dur: 0.32, voice: (t) => (glide(t, 0.32, 330, 440) + glide(t, 0.32, 560, 440) * 0.8) * swell(t, 0.32, 0.7) };
    case "compare":
      return { dur: 0.22, voice: (t) => note(t, 0, 660, 0.025) + note(t, 0.105, 588, 0.025) };
    case "build":
      return { dur: 0.28, voice: (t) => note(t, 0, 392, 0.025) * 0.55 + note(t, 0.075, 440, 0.025) * 0.75 + note(t, 0.15, 523, 0.04) };
    case "iterate":
      return { dur: 0.08, voice: (t) => note(t, 0, 620, 0.018) };
    case "confirm":
      return { dur: 0.26, voice: (t) => note(t, 0, 523.25, 0.08, 0.008) + note(t, 0.04, 783.99, 0.07, 0.01) * 0.55 };
    case "reject":
      return { dur: 0.12, voice: (t) => glide(t, 0.12, 250, 190) * hit(t, 0.006, 0.028) };
    case "error":
      return { dur: 0.14, voice: (t) => note(t, 0, 160, 0.03, 0.004) + soft(n()) * hit(t, 0.002, 0.012) * 0.45 };
    case "uncertainty":
      return { dur: 0.5, voice: (t) => (tone(146.8, t) + tone(155.6, t) * 0.8 + tone(293.7, t) * 0.2) * swell(t, 0.5, 0.55) };
    case "realization":
      return { dur: 0.48, voice: (t) => note(t, 0, 440, 0.15, 0.015) + note(t, 0.03, 554.4, 0.14, 0.015) * 0.6 + note(t, 0.06, 659.3, 0.13, 0.015) * 0.45 };
    case "resolution":
      return { dur: 0.5, voice: (t) => note(t, 0, 392, 0.17, 0.02) + note(t, 0.02, 587.3, 0.15, 0.025) * 0.55 + note(t, 0, 196, 0.18, 0.02) * 0.4 };
    case "emphasis":
      return { dur: 0.24, voice: (t) => glide(t, 0.24, 165, 90) * hit(t, 0.008, 0.06) + soft(n()) * hit(t, 0.003, 0.015) * 0.2 };
    case "transition":
      return { dur: 0.46, voice: (t) => air(t, 0.46, 320, 1500, 0.62) };
    case "typing": {
      // a short burst of soft keys, never one sound per character
      const keys = [0.004, 0.066, 0.118, 0.19];
      return { dur: 0.24, voice: (t) => keys.reduce((s, at, i) => s + note(t, at, 1500 - i * 70, 0.004, 0.001) * 0.6, 0) + soft(n()) * keys.reduce((s, at) => s + hit(t - at, 0.001, 0.005), 0) * 0.5 };
    }
    case "land":
      return { dur: 0.2, voice: (t) => glide(t, 0.2, 130, 85) * hit(t, 0.004, 0.045) + soft(n()) * hit(t, 0.002, 0.018) * 0.45 };
    case "tear": {
      // fibres giving way one after another: grainy noise that climbs
      const grain = Array.from({ length: 64 }, () => 0.25 + noise() * 0.75);
      return { dur: 0.34, voice: (t) => bp(n(), 1100 + 2600 * (t / 0.34)) * grain[Math.floor(t * 190) % 64] * swell(t, 0.34, 0.6) };
    }
    case "flip":
      return { dur: 0.2, voice: (t) => air(t, 0.16, 2400, 900, 0.35) * 1.4 + soft(n()) * hit(t - 0.14, 0.001, 0.008) * 0.6 };
    case "thud":
      return { dur: 0.26, voice: (t) => glide(t, 0.26, 115, 55) * hit(t, 0.005, 0.06) + soft(n()) * hit(t, 0.002, 0.025) * 0.3 };
    case "puff": {
      const dull = lowpass(700);
      return { dur: 0.32, voice: (t) => dull(n()) * swell(t, 0.32, 0.18) };
    }
    case "snap":
      return { dur: 0.08, voice: (t) => bp(n(), 2600) * hit(t, 0.0008, 0.006) + note(t, 0, 1900, 0.006, 0.001) * 0.5 };
    case "slice":
      return { dur: 0.17, voice: (t) => bp(n(), 6200 - 3800 * (t / 0.17)) * swell(t, 0.17, 0.22) + note(t, 0.03, 3100, 0.03) * 0.12 };
    case "chomp": {
      const bite = (t: number) => hit(t, 0.002, 0.016);
      return { dur: 0.24, voice: (t) => soft(n()) * (bite(t) + bite(t - 0.11) * 0.8) + (note(t, 0, 190, 0.02, 0.003) + note(t, 0.11, 160, 0.022, 0.003) * 0.8) * 0.7 };
    }
    case "crunch": {
      const at = Array.from({ length: 14 }, (_, i) => i * 0.017 + noise() * 0.012);
      const level = at.map(() => 0.35 + noise() * 0.65);
      return { dur: 0.28, voice: (t) => bp(n(), 1900) * at.reduce((sum, a, i) => sum + hit(t - a, 0.0008, 0.005) * level[i], 0) * (1 - t / 0.36) };
    }
    case "rattle": {
      // hollow, woody knocks, unevenly spaced
      const at = [0.004, 0.052, 0.087, 0.142, 0.171, 0.232, 0.29];
      return { dur: 0.36, voice: (t) => at.reduce((sum, a, i) => sum + note(t, a, i % 2 ? 1180 : 860, 0.007, 0.001) * (1 - i * 0.09), 0) + bp(n(), 2200) * at.reduce((sum, a) => sum + hit(t - a, 0.0008, 0.004), 0) * 0.4 };
    }
    case "growl":
      return { dur: 0.48, voice: (t) => (tone(78, t) + tone(156, t) * 0.55 + tone(233, t) * 0.3 + soft(n()) * 0.5) * (0.55 + 0.45 * tone(27, t)) * swell(t, 0.48, 0.45) };
    case "whip":
      return { dur: 0.24, voice: (t) => air(t, 0.15, 500, 3200, 0.85) * 0.7 + bp2(n(), 3400) * hit(t - 0.14, 0.0006, 0.008) * 1.2 };
    case "splat": {
      const wet = lowpass(1100);
      return { dur: 0.22, voice: (t) => wet(n()) * (hit(t, 0.002, 0.03) + hit(t - 0.05, 0.002, 0.012) * 0.5) + glide(t, 0.22, 340, 90) * hit(t, 0.004, 0.028) * 0.6 };
    }
    case "bubble":
      return { dur: 0.11, voice: (t) => glide(t, 0.11, 330, 980) * swell(t, 0.11, 0.6) };
    case "sparkle": {
      const notes = [2093, 2637, 3136, 2794, 3520];
      return { dur: 0.46, voice: (t) => notes.reduce((sum, hz, i) => sum + note(t, i * 0.055, hz, 0.06, 0.003) * (1 - i * 0.12), 0) };
    }
  }
}

const cache = new Map<string, { pcm: Pcm; peakTime: number }>();

/** Where the sound hits: the middle of its loudest 2 ms. */
export function peakOf(samples: Float32Array, rate = SAMPLE_RATE): number {
  const win = Math.max(1, Math.round(rate * 0.002));
  let best = 0;
  let at = 0;
  for (let i = 0; i < samples.length; i += win) {
    let sum = 0;
    for (let j = i; j < Math.min(samples.length, i + win); j++) sum += samples[j] * samples[j];
    if (sum > best) {
      best = sum;
      at = i;
    }
  }
  // the loudest sample inside that window
  let top = at;
  for (let j = at; j < Math.min(samples.length, at + win); j++) if (Math.abs(samples[j]) > Math.abs(samples[top])) top = j;
  return top / rate;
}

export const synthId = (name: SoundName) => `synth:${name}`;

export function synthesize(id: string): { pcm: Pcm; peakTime: number } | null {
  const hit_ = cache.get(id);
  if (hit_) return hit_;
  const name = SOUNDS.find((s) => synthId(s) === id);
  if (!name) return null;
  const seed = [...id].reduce((h, c) => Math.imul(h ^ c.charCodeAt(0), 0x01000193), 0x811c9dc5);
  const { dur, voice } = build(name, random(seed));
  const data = new Float32Array(Math.round(dur * SAMPLE_RATE));
  let max = 0;
  for (let i = 0; i < data.length; i++) {
    data[i] = voice(i / SAMPLE_RATE);
    max = Math.max(max, Math.abs(data[i]));
  }
  // every sound peaks at the same level, so profile gains mean the same for all
  const norm = max > 0 ? 0.8 / max : 0;
  const tail = Math.min(data.length, Math.round(0.004 * SAMPLE_RATE));
  for (let i = 0; i < data.length; i++) data[i] *= norm * Math.min(1, (data.length - 1 - i) / tail);
  const out = { pcm: { l: data, r: data }, peakTime: peakOf(data) };
  cache.set(id, out);
  return out;
}

let bank: SoundAsset[] | null = null;

export function synthBank(): SoundAsset[] {
  bank ??= SOUNDS.map((category) => {
    const id = synthId(category);
    const s = synthesize(id)!;
    return { id, name: category[0].toUpperCase() + category.slice(1), category, duration: s.pcm.l.length / SAMPLE_RATE, peakTime: s.peakTime, gainDb: 0, source: "synth" as const };
  });
  return bank;
}
