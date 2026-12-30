import { useEffect, useState } from "react";
import { peaksOf } from "./music";
import { musicPcm } from "./sound/stem";
import { useStore } from "./store";

/** Waveform points per second of music. */
export const PEAKS_PER_SECOND = 25;

const cache = new Map<string, number[]>();

/** The waveform of a music track, or null while it is read (or when it cannot be). */
export function useMusicPeaks(itemId: string): number[] | null {
  const item = useStore((s) => s.project?.library.find((i) => i.id === itemId) ?? s.sharedEffects.find((i) => i.id === itemId));
  const key = item ? `${item.id}/${item.file}` : "";
  const [peaks, setPeaks] = useState<number[] | null>(() => cache.get(key) ?? null);
  useEffect(() => {
    const known = cache.get(key);
    setPeaks(known ?? null);
    if (known || !key) return;
    let gone = false;
    const { project, sharedEffects } = useStore.getState();
    if (!project) return;
    void musicPcm(project, sharedEffects, itemId).then((pcm) => {
      if (!pcm) return;
      const found = peaksOf(pcm, PEAKS_PER_SECOND);
      cache.set(key, found);
      if (!gone) setPeaks(found);
    });
    return () => {
      gone = true;
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return peaks;
}
