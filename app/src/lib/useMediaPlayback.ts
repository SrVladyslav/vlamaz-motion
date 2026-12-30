/**
 * The sound of the videos placed in clips, for the preview. The clip's own `<video>` is muted (a sandboxed frame
 * may not start sound by itself), so the app plays the same file next to it, in step with the playhead.
 */
import { useEffect } from "react";
import { useStore } from "./store";
import { api, fileUrl } from "./tauri";
import { locate } from "./timeline";

const DRIFT = 0.25;

export function useMediaPlayback() {
  useEffect(() => {
    /** By project file and placement; null while its address is being asked for. */
    const players = new Map<string, HTMLAudioElement | null>();
    const stop = (keep?: Set<string>) => {
      for (const [key, a] of players) if (!keep?.has(key)) a?.pause();
    };
    const off = useStore.subscribe((s) => {
      const p = s.project;
      const at = s.playing && p ? locate(p.clips, s.playhead) : null;
      if (!p || !at) return stop();
      const clip = p.clips[at.index];
      const live = new Set<string>();
      for (const m of clip.media ?? []) {
        const item = p.library.find((i) => i.id === m.itemId);
        if (!item || item.media === "image" || m.muted || m.volume <= 0) continue;
        const want = at.local - m.at + (m.from ?? 0);
        if (at.local < m.at || (m.until !== undefined && at.local >= m.until) || (item.durationSec > 0 && want >= item.durationSec)) continue;
        const key = `${p.id}/${item.file}/${clip.id}/${m.id}`;
        live.add(key);
        const a = players.get(key);
        if (a === undefined) {
          players.set(key, null);
          void api.absPath(p.id, item.file).then((abs) => players.set(key, new Audio(fileUrl(abs))));
          continue;
        }
        if (!a) continue;
        a.volume = Math.min(1, m.volume);
        if (Math.abs(a.currentTime - want) > DRIFT) a.currentTime = want;
        if (a.paused) void a.play().catch(() => undefined);
      }
      stop(live);
    });
    return () => {
      off();
      stop();
    };
  }, []);
}
