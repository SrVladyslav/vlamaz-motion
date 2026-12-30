/** The sound plan of a whole project: its events, the sounds it can use, and the cues. Pure. */
import { effectsOf } from "../sfx";
import { clipStarts, totalDuration } from "../timeline";
import type { LibraryItem, Project, SemanticEvent, StyleTemplate } from "../types";
import { newDesign } from "./design";
import { resolveEvents } from "./events";
import { planSound, type SoundPlan } from "./planner";
import { profileOf, type SoundProfile } from "./profiles";
import { OLD_CATEGORIES, soundName, SOUNDS, type Diagnostic, type SoundAsset, type SoundName, type TimelineEvent } from "./schema";
import { synthBank } from "./synth";

/** A file named after a sound (`split-2.wav`, `deep whoosh.mp3`) says what it is. */
export function guessCategory(name: string): SoundName | undefined {
  const words = name.toLowerCase().split(/[^a-z]+/);
  const has = (c: string) => c.split("-").every((w) => words.includes(w));
  // the two-word names first, so "whoosh deep" is not taken for a plain whoosh
  const found = [...OLD_CATEGORIES.filter((c) => c.includes("-")), ...SOUNDS, ...OLD_CATEGORIES].find(has);
  if (found) return soundName(found);
  return words.includes("whoosh") ? "move" : words.includes("impact") || words.includes("hit") ? "land" : undefined;
}

export function userAsset(item: LibraryItem, shared: boolean): SoundAsset {
  const category = soundName(item.category) ?? guessCategory(item.name) ?? guessCategory(item.file);
  return {
    id: item.id,
    name: item.name,
    category: category ?? "appear",
    auto: !!category,
    duration: item.durationSec > 0 ? item.durationSec : 1,
    peakTime: Math.max(0, item.peakSec ?? 0),
    gainDb: item.gainDb ?? 0,
    source: shared ? "shared" : "project",
    file: item.file,
  };
}

export function assetsOf(project: Project, shared: LibraryItem[]): SoundAsset[] {
  return [...effectsOf(project.library, shared).map((i) => userAsset(i, shared.includes(i))), ...synthBank()];
}

export interface ProjectSound extends SoundPlan {
  events: TimelineEvent[];
  diagnostics: Diagnostic[];
  assets: SoundAsset[];
  duration: number;
  profile: SoundProfile;
}

export function planProject(project: Project, semantic: SemanticEvent[], shared: LibraryItem[], styles: StyleTemplate[] = []): ProjectSound {
  const design = project.soundDesign ?? newDesign();
  const profile = profileOf(styles.find((s) => s.id === project.styleId) ?? styles[0]);
  const { events, diagnostics } = resolveEvents(project, semantic, effectsOf(project.library, shared), profile);
  const assets = assetsOf(project, shared);
  const starts = clipStarts(project.clips);
  const duration = totalDuration(project.clips);
  const plan = planSound({ events, assets, settings: design, profile, overrides: design.overrides, duration, clipStarts: Object.fromEntries(project.clips.map((c, i) => [c.id, starts[i]])) });
  return { ...plan, events, diagnostics, assets, duration, profile };
}

/** What the debug view shows and can copy. */
export const soundDump = (s: ProjectSound) => JSON.stringify({ events: s.events, cues: s.cues, skipped: s.skipped, warnings: s.warnings, detached: s.detached, diagnostics: s.diagnostics }, null, 2);
