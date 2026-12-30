/**
 * The sound profile: one fixed sound per meaning, with its level and place in the mix. It is the `sound` section of
 * the project's style template, so it is edited there. The default template supplies whatever a template leaves out.
 */
import defaultStyle from "../../../../style-templates/default_style.json?raw";
import { BUSES, SOUNDS, type Bus, type SoundName, type SoundSettings } from "./schema";

export interface SoundRule {
  gainDb: number;
  bus: Bus;
  /** 0..10; higher wins a conflict. */
  priority: number;
  /** The same sound is not repeated sooner than this. */
  cooldownMs: number;
  /** A file name of an upload (or a sound id) to use instead of the usual choice. */
  sound?: string;
  off?: boolean;
}

export interface SoundProfile {
  /** What this brand wants to hear, told to the models that declare events. */
  notes: string;
  /** How far left or right a sound goes for something at the edge of the video, 0..0.6. */
  pan: number;
  maxOverlap: number;
  sounds: Record<SoundName, SoundRule>;
}

const num = (v: unknown, fallback: number, min: number, max: number) => (typeof v === "number" && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback);
const object = (v: unknown): Record<string, unknown> => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : {});

function read(raw: unknown, base: SoundProfile | null): SoundProfile {
  const p = object(raw);
  const sounds = object(p.sounds);
  return {
    notes: typeof p.notes === "string" ? p.notes.slice(0, 2000) : (base?.notes ?? ""),
    pan: num(p.pan, base?.pan ?? 0, 0, 0.6),
    maxOverlap: Math.round(num(p.maxOverlap, base?.maxOverlap ?? 3, 1, 8)),
    sounds: Object.fromEntries(
      SOUNDS.map((name) => {
        const r = object(sounds[name]);
        const b = base?.sounds[name];
        const rule: SoundRule = {
          gainDb: num(r.gainDb, b?.gainDb ?? -18, -60, 6),
          bus: (BUSES as readonly unknown[]).includes(r.bus) ? (r.bus as Bus) : (b?.bus ?? "ui"),
          priority: num(r.priority, b?.priority ?? 4, 0, 10),
          cooldownMs: num(r.cooldownMs, b?.cooldownMs ?? 120, 0, 10000),
          ...(typeof r.sound === "string" && r.sound && { sound: r.sound }),
          ...(r.off === true && { off: true }),
        };
        return [name, rule];
      }),
    ) as SoundProfile["sounds"],
  };
}

export const DEFAULT_PROFILE: SoundProfile = read((JSON.parse(defaultStyle) as { sound?: unknown }).sound, null);

/** The profile of a style template (which may be damaged or written by someone else). */
export const profileOf = (style: { sound?: unknown } | null | undefined): SoundProfile => read(style?.sound, DEFAULT_PROFILE);

export const DEFAULT_SETTINGS: SoundSettings = {
  masterDb: 0,
  busDb: { ui: 0, transition: 0, physical: 0, cinematic: 0 },
  ducking: true,
  punchline: false,
  cameraSounds: false,
};
