/** The sounds of the videos on the timeline, where the voice the music has to stay under is. */
import { cameraRuns } from "./camera";
import { clipStarts } from "./timeline";
import type { LibraryItem, Project } from "./types";

export interface VideoSound {
  item: LibraryItem;
  /** Timeline time it starts at, and how long it is heard. */
  tlStart: number;
  length: number;
  take: { inSec: number };
  volume: number;
}

/** The camera videos, and the videos placed in clips that are heard. */
export function videoSounds(project: Project): (VideoSound & ReturnType<typeof cameraRuns>[number])[] {
  const camera = project.cameraEnabled ? cameraRuns(project.clips, project.library).map((r) => ({ ...r, volume: 1 })) : [];
  const starts = clipStarts(project.clips);
  const placed = project.clips.flatMap((c, i) =>
    (c.media ?? []).flatMap((m) => {
      const item = project.library.find((x) => x.id === m.itemId);
      if (!item || item.media === "image" || m.muted || m.volume <= 0) return [];
      const from = m.from ?? 0;
      const length = Math.min((m.until ?? c.durationSec) - m.at, c.durationSec - m.at, item.durationSec > 0 ? item.durationSec - from : Infinity);
      if (length <= 0) return [];
      const take = { itemId: item.id, inSec: from, outSec: from + length, zoom: 1, cx: 0.5, cy: 0.5 };
      return [{ ownerClipId: c.id, ownerIndex: i, part: 0, take, item, tlStart: starts[i] + m.at, length, last: true, fadeOut: false, volume: Math.min(1, m.volume) }];
    }),
  );
  return [...camera, ...placed];
}
