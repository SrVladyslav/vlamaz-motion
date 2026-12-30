/**
 * The sound effects and music shared by all projects: `assets/library/effects/effects.json` and
 * `assets/library/music/music.json`, each with its sound files next to it. Their `file` is a bare name in that folder. They are not part of any project, so they are not in undo history.
 */
import { api } from "./tauri";
import type { LibraryItem } from "./types";

/** Throws when the index is damaged: an unreadable list must never be replaced by a shorter one. */
export function parseEffects(text: string): LibraryItem[] {
  const list: unknown = JSON.parse(text);
  if (!Array.isArray(list) || !list.every((i) => i && typeof i.id === "string" && typeof i.file === "string")) throw new Error("effects.json is damaged");
  return list as LibraryItem[];
}

/** Sound effects and music have a folder and a list each; the app keeps them in one list, told apart by `kind`. */
export const loadSharedEffects = async (): Promise<LibraryItem[]> => [...parseEffects(await api.effectsRead()), ...parseEffects(await api.effectsRead(true))];

let queue: Promise<unknown> = Promise.resolve();

/** Reads the lists, changes them and writes back the ones that changed, one change at a time. Returns the new list. */
export function changeSharedEffects(change: (list: LibraryItem[]) => LibraryItem[]): Promise<LibraryItem[]> {
  const run = queue.then(async () => {
    const before = await loadSharedEffects();
    const next = change(before);
    for (const music of [false, true]) {
      const of = (list: LibraryItem[]) => JSON.stringify(list.filter((i) => (i.kind === "music") === music), null, 2);
      if (of(next) !== of(before)) await api.effectsWrite(of(next), music);
    }
    return next;
  });
  queue = run.catch(() => {});
  return run;
}
