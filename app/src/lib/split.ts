/**
 * "Cut at playhead": one clip becomes two, as if the video had been two clips from the start. Nothing is generated or
 * stretched: each half shows its part of the same animation (`Clip.trim`), and what was anchored in the clip (camera
 * moves, range bars, sounds) goes to the half it is in. Pure functions.
 */
import { zoomAt } from "../../../motion-sdk/src/shot";
import { holdAt } from "./cameraEdit";
import { cameraRuns } from "./camera";
import { shotSignature } from "./cameraAgent";
import { cameraDirections } from "./director";
import { sliceMedia } from "./mediaPlacement";
import { historyRange } from "./ranges";
import type { RegionSound, SoundDesign } from "./sound/schema";
import { animationOf } from "./timeline";
import type { CameraBeat, Clip, Project, VersionRef } from "./types";

/** The shortest a half may be, the shortest a clip may be at all. */
export const MIN_PIECE = 1;

const r3 = (n: number) => Math.round(n * 1000) / 1000;

/** The camera moves of the two halves: together they draw what the clip's `beats` drew. */
export function splitBeats(beats: CameraBeat[], at: number, duration: number): [CameraBeat[], CameraBeat[]] {
  const old = [...beats].sort((a, b) => a.at - b.at);
  const left = old.filter((b) => b.at < at - 0.001);
  const later = old.filter((b) => b.at >= at - 0.001);
  const running = left[left.length - 1];
  const ramping = running?.move === "ramp" && !(later[0] && later[0].at <= at + 0.001);
  // a slow zoom ends with the left half, at the zoom it had reached there
  if (running?.move === "ramp") left[left.length - 1] = { ...running, zoom: zoomAt(old, at - 1e-4, duration) };
  const right: CameraBeat[] = [{ ...holdAt(old, at, duration), at: 0 }];
  if (ramping) right.push({ ...running, at: 0 });
  right.push(...later.map((b) => ({ ...b, at: r3(Math.max(0, b.at - at)) })));
  return [left, right];
}

/** The history of one half, which shows the clip's seconds `start`..`end`: same files, ranges in its own seconds. */
function versionsFor(clip: Clip, trim: Clip["trim"], start: number, end: number): VersionRef[] {
  return clip.versions.map((v) => {
    const ref = historyRange(v);
    const from = ref ? Math.max(start, ref.local) : 0;
    const to = ref ? Math.min(end, ref.local + ref.duration) : 0;
    return { ...v, file: v.file ?? clip.id, trim, ...(ref && { range: { local: r3(from - start), duration: r3(Math.max(0, to - from)), prompt: ref.prompt } }) };
  });
}

/** The sound design with what was anchored after the cut moved to the right half. */
function splitSounds(design: SoundDesign, clipId: string, rightId: string, at: number, duration: number): SoundDesign {
  const k = at / duration;
  const renamed = (id: string) => (id.startsWith(`${clipId}/`) ? `${rightId}/${id.slice(clipId.length + 1)}` : id);
  const moved = <T extends { clipId: string | null; local: number }>(x: T): T => (x.clipId === clipId && x.local >= at - 0.001 ? { ...x, clipId: rightId, local: r3(Math.max(0, x.local - at)) } : x);
  const part = (sounds: RegionSound[], from: number, to: number, id: (s: string) => string) =>
    sounds.filter((s) => s.at >= from - 1e-6 && s.at < to).map((s) => ({ ...s, id: id(s.id), at: (s.at - from) / (to - from), ...(s.groupId && { groupId: id(s.groupId) }), ...(s.series && { series: id(s.series) }) }));
  return {
    ...design,
    manual: design.manual.map(moved),
    // what the user changed on a sound goes with it, whichever half it is now in
    overrides: { ...design.overrides, ...Object.fromEntries(Object.entries(design.overrides).flatMap(([id, o]) => (id.startsWith(`${clipId}/`) ? [[renamed(id), o]] : []))) },
    ...(design.regions && {
      regions: design.regions.map((region) => ({
        ...moved(region),
        ...(region.applied && {
          applied: region.applied.flatMap((a) => {
            if (a.clipId !== clipId) return [a];
            const out = [];
            if (a.from < k) out.push({ clipId, from: a.from / k, to: Math.min(a.to, k) / k, sounds: part(a.sounds, 0, k, (s) => s) });
            if (a.to > k) out.push({ clipId: rightId, from: Math.max(0, a.from - k) / (1 - k), to: (a.to - k) / (1 - k), sounds: part(a.sounds, k, 1 + 1e-6, renamed) });
            return out;
          }),
        }),
      })),
    }),
  };
}

/** Where `local` seconds of a clip can be cut: on a frame, with both halves long enough. Null when too close to an end. */
export function cutPoint(clip: Clip, local: number, fps: number): number | null {
  const at = Math.round(local * fps) / fps;
  return at >= MIN_PIECE - 1e-6 && clip.durationSec - at >= MIN_PIECE - 1e-6 ? at : null;
}

/** The project with clip `clipId` cut `at` seconds into it (see `cutPoint`); the second half gets the id `rightId`. */
export function splitClip(project: Project, clipId: string, at: number, rightId: string): Project {
  const index = project.clips.findIndex((c) => c.id === clipId);
  const clip = project.clips[index];
  if (!clip) return project;
  const rest = r3(clip.durationSec - at);
  const opts = { aspect: project.aspect, cameraEnabled: project.cameraEnabled, motion: project.cameraMotion !== false };
  // the moves as they are drawn now: the automatic ones would start over in each half
  const beats = clip.cameraShots?.beats ?? cameraDirections(project.clips, cameraRuns(project.clips, project.library), opts)[index]?.beats;
  const source = clip.cameraShots?.source ?? "gentle";
  const [leftBeats, rightBeats] = beats?.length ? splitBeats(beats, at, clip.durationSec) : [undefined, undefined];
  const { from, of } = animationOf(clip);
  const generated = clip.current >= 0;
  const half = (start: number, seconds: number, moves: CameraBeat[] | undefined): Clip => {
    const trim = generated ? { from: r3(from + start), of } : undefined;
    return {
      ...clip,
      durationSec: seconds,
      autoDuration: false,
      trim,
      versions: versionsFor(clip, trim, start, start + seconds),
      media: sliceMedia(clip.media, start, start + seconds, clip.durationSec),
      cameraSpot: clip.cameraSpot ?? index,
      cameraShots: moves?.length ? { beats: moves, source, sig: "" } : undefined,
      cameraHistory: undefined,
      cameraEdges: undefined,
    };
  };
  const left = half(0, at, leftBeats);
  const right: Clip = {
    ...half(at, rest, rightBeats),
    id: rightId,
    name: `${clip.name} (2)`,
    // the camera video runs on from the left half; the cut itself is plain
    cameraTake: null,
    cameraThen: undefined,
    cameraFade: undefined,
    cameraGlide: undefined,
  };
  const clips = [
    ...project.clips.slice(0, index),
    left,
    right,
    // the clips after it move one place on: they keep the spot and the pattern they had
    ...project.clips.slice(index + 1).map((c, i) => ({ ...c, cameraSpot: c.cameraSpot ?? index + 1 + i })),
  ];
  const runs = cameraRuns(clips, project.library);
  for (const i of [index, index + 1]) {
    const shots = clips[i].cameraShots;
    if (shots) clips[i] = { ...clips[i], cameraShots: { ...shots, sig: shotSignature(clips, runs, i) } };
  }
  return {
    ...project,
    clips,
    ranges: project.ranges?.map((b) => (b.clipId === clipId && b.local >= at - 0.001 ? { ...b, clipId: rightId, local: r3(Math.max(0, b.local - at)) } : b)),
    ...(project.soundDesign && { soundDesign: splitSounds(project.soundDesign, clipId, rightId, at, clip.durationSec) }),
  };
}
