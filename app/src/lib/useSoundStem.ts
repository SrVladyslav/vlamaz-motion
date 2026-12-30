/**
 * Plays the effects track and the background music with the preview: one buffer each, started where the playhead is. Seeking restarts it there, so a
 * sound already under way resumes in the middle and scrubbing never replays one.
 */
import { useEffect, useMemo } from "react";
import { planProject } from "./sound/project";
import { musicKey, renderMusic, renderStem, stemKey } from "./sound/stem";
import type { Pcm } from "./sound/synth";
import { totalDuration } from "./timeline";
import { SAMPLE_RATE } from "./sound/schema";
import { useStore } from "./store";

/** How far the sound may be from the playhead before it is started again. */
const DRIFT = 0.06;

let context: AudioContext | null = null;

/** One rendered track kept in step with the playhead. */
function trackPlayer(enabled: () => boolean) {
  let buffer: AudioBuffer | null = null;
  let source: AudioBufferSourceNode | null = null;
  /** `context.currentTime - playhead` of the running source. */
  let origin = 0;
  const stop = () => {
    source?.stop();
    source?.disconnect();
    source = null;
  };
  const follow = () => {
    const { playing, playhead } = useStore.getState();
    if (!playing || !enabled() || !buffer || !context) return stop();
    if (source && Math.abs(context.currentTime - origin - playhead) <= DRIFT) return;
    stop();
    if (playhead >= buffer.duration) return;
    void context.resume();
    source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    source.start(0, playhead);
    origin = context.currentTime - playhead;
  };
  return {
    follow,
    clear() {
      stop();
      buffer = null;
    },
    load(pcm: Pcm) {
      context ??= new AudioContext({ sampleRate: SAMPLE_RATE });
      const next = context.createBuffer(2, pcm.l.length, SAMPLE_RATE);
      next.getChannelData(0).set(pcm.l);
      next.getChannelData(1).set(pcm.r);
      stop();
      buffer = next;
      follow();
    },
  };
}

const effects = trackPlayer(() => !!useStore.getState().project?.soundDesign?.enabled);
const music = trackPlayer(() => !!useStore.getState().project?.music?.length);

/** Renders a track whenever its key changes, and plays it with the preview. */
function useTrack(player: ReturnType<typeof trackPlayer>, key: string, render: () => Promise<Pcm> | null) {
  useEffect(() => {
    if (!key) return player.clear();
    let stale = false;
    // a drag changes the plan many times a second: render once it rests
    const timer = setTimeout(async () => {
      const pcm = await render();
      if (pcm && !stale) player.load(pcm);
    }, 150);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const off = useStore.subscribe(player.follow);
    return () => {
      off();
      player.clear();
    };
  }, [player]);
}

export function useSoundStem() {
  const project = useStore((s) => s.project);
  const events = useStore((s) => s.events);
  const shared = useStore((s) => s.sharedEffects);
  const styles = useStore((s) => s.styles);
  const sound = useMemo(() => (project?.soundDesign?.enabled ? planProject(project, events, shared, styles) : null), [project, events, shared, styles]);
  const key = useMemo(() => (project && sound ? stemKey(project, sound) : ""), [project, sound]);
  useTrack(effects, key, () => {
    const p = useStore.getState().project;
    return p && sound ? renderStem(p, sound) : null;
  });

  const seconds = project ? totalDuration(project.clips) : 0;
  const blocks = project?.music;
  const songs = useMemo(() => (project && blocks ? musicKey(project, shared, blocks, seconds) : ""), [project?.id, project?.library, shared, blocks, seconds]); // eslint-disable-line react-hooks/exhaustive-deps
  useTrack(music, songs, () => {
    const p = useStore.getState().project;
    return p ? renderMusic(p, useStore.getState().sharedEffects, seconds) : null;
  });
}
