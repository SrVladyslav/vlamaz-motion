import { useEffect, useMemo } from "react";
import { staleClips, timesSig } from "./sfx";
import { useStore } from "./store";

/** Keeps the measured appear and leave times of clips with sounds up to date, shortly after a change. */
export function useCueSync() {
  const clips = useStore((s) => s.project?.clips);
  const all = useStore((s) => !!s.project?.soundDesign?.enabled);
  const stale = useMemo(() => staleClips(clips ?? [], all).map((c) => `${c.id}:${timesSig(c)}`).join(), [clips, all]);
  useEffect(() => {
    if (!stale) return;
    const timer = setTimeout(() => void useStore.getState().syncCues().catch(() => {}), 800);
    return () => clearTimeout(timer);
  }, [stale]);
}
