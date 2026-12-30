/** Plays the sound effects in the preview: every cue the playhead crosses while playing. */
import { useEffect } from "react";
import { timelineCues, type TimelineCue } from "./sfx";
import { useStore } from "./store";
import { effectUrl } from "./useSound";

/** The playhead moving further than this in one step is a seek, not playback. */
const STEP = 0.5;

export function useCuePlayback() {
  useEffect(() => {
    const live = new Set<HTMLAudioElement>();
    let at: number | null = null;
    let cached: { key: unknown[]; cues: TimelineCue[] } = { key: [], cues: [] };
    const stop = () => {
      live.forEach((a) => a.pause());
      live.clear();
    };
    const play = async (cue: TimelineCue) => {
      try {
        const a = new Audio(await effectUrl(cue.item));
        if (!useStore.getState().playing) return;
        live.add(a);
        a.onended = () => live.delete(a);
        await a.play();
      } catch {
        /* a missing or unplayable file stays silent */
      }
    };
    const off = useStore.subscribe((s) => {
      // with sound design on, the effects track plays instead (useSoundStem)
      if (!s.playing || !s.project || s.project.soundDesign?.enabled) {
        if (at !== null) stop();
        at = null;
        return;
      }
      const now = s.playhead;
      if (at !== null && now === at) return;
      // just started (or started over): a cue right here plays too
      if (at === null || (now < at && now < STEP)) at = now - 1e-6;
      else if (now < at || now - at > STEP) {
        stop();
        at = now;
        return;
      }
      const from = at;
      at = now;
      const key = [s.project.clips, s.project.library, s.events, s.sharedEffects];
      if (key.some((k, i) => k !== cached.key[i])) cached = { key, cues: timelineCues(s.project, s.events, s.sharedEffects) };
      for (const cue of cached.cues) if (cue.time > from && cue.time <= now) void play(cue);
    });
    return () => {
      off();
      stop();
    };
  }, []);
}
