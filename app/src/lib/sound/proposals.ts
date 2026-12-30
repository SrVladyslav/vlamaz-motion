/**
 * What could make the effects better: sounds the director found missing (a stand-in plays meanwhile), and actions the
 * app only synthesizes, which a real recording would do better. Pure: built from the project and its sound plan.
 */
import { animationOf, clipStarts } from "../timeline";
import type { LibraryItem, Project } from "../types";
import type { ProjectSound } from "./project";
import { proposalTag, RECORDING_SEARCH, SOUND_GROUPS, type MissingSound, type SoundName } from "./schema";
import { synthId } from "./synth";

export interface Proposal {
  /** `missing:<key>` or `synth:<sound>`. */
  id: string;
  /** The sound that plays now. */
  sound: SoundName;
  /** A sound the library has nothing like; absent = a synthesized action sound. */
  missing?: MissingSound;
  search: string;
  /** Seconds on the timeline where it is heard. */
  moments: number[];
  /** The user's recording, once uploaded. */
  uploaded?: LibraryItem;
}

export function proposals(project: Project, sound: ProjectSound | null, effects: LibraryItem[]): Proposal[] {
  const starts = clipStarts(project.clips);
  const missing = new Map<string, Proposal>();
  project.clips.forEach((clip, i) => {
    const direction = clip.sfx?.direction;
    if (!direction) return;
    const { from, of } = animationOf(clip);
    const at = (progress: number) => starts[i] + Math.max(0, Math.min(clip.durationSec, progress * of - from));
    for (const m of direction.missing) {
      const times = [
        ...direction.cues.filter((c) => c.missing === m.key).map((c) => at(c.at)),
        ...direction.series.filter((s) => s.missing === m.key).flatMap((s) => clip.sfx?.times?.series?.find((x) => x.id === s.id)?.items.map((item) => at(item.at)) ?? []),
      ];
      if (!times.length) continue;
      const row = missing.get(m.key) ?? { id: `missing:${m.key}`, sound: m.standIn, missing: m, search: m.search, moments: [], uploaded: effects.find((e) => e.tags?.includes(proposalTag(m.key))) };
      row.moments.push(...times);
      missing.set(m.key, row);
    }
  });
  const rows = [...missing.values()];
  const covered = rows.flatMap((r) => r.moments.map((t) => `${r.sound}@${t.toFixed(2)}`));
  const synth = SOUND_GROUPS.actions.flatMap((name): Proposal[] => {
    const moments = (sound?.cues ?? []).filter((c) => c.assetId === synthId(name) && !covered.includes(`${name}@${c.time.toFixed(2)}`)).map((c) => c.time);
    return moments.length ? [{ id: synthId(name), sound: name, search: RECORDING_SEARCH[name] ?? name, moments }] : [];
  });
  return [...rows, ...synth].map((r) => ({ ...r, moments: [...r.moments].sort((a, b) => a - b) }));
}
