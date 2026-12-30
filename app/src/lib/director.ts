import { banRects } from "./banned";
import { clipCameraParts, type CameraRun } from "./camera";
import type { Aspect, CameraBeat, CameraDirection, Clip } from "./types";

/**
 * How the camera moves in each clip: nothing for a static one, the beats "Adapt camera" (or the user) set, or else
 * gentle movement so the picture is never frozen. Pure functions; the SDK draws what they say.
 */

/** Seconds between changes of the gentle movement: short-form video changes more often. */
const PACE: Record<Aspect, number> = { "9:16": 4, "1:1": 5, "16:9": 8 };
/** A beat shorter than this is not worth making. */
export const MIN_BEAT = 1.5;

const GENTLE: Pick<CameraBeat, "move" | "zoom">[][] = [
  [{ move: "ramp", zoom: 1.08 }, { move: "cut", zoom: 1 }, { move: "cut", zoom: 1.1 }, { move: "ramp", zoom: 1 }],
  [{ move: "cut", zoom: 1.1 }, { move: "ramp", zoom: 1 }, { move: "ramp", zoom: 1.08 }, { move: "cut", zoom: 1 }],
];

/** Slow pushes and pulls and small punches. Neighbouring clips start differently. */
export function gentleBeats(duration: number, aspect: Aspect, index: number): CameraBeat[] {
  const pattern = GENTLE[index % GENTLE.length];
  const step = PACE[aspect];
  const beats: CameraBeat[] = [];
  for (let k = 0; k === 0 || k * step <= duration - MIN_BEAT; k++) beats.push({ at: k * step, ...pattern[k % pattern.length] });
  return beats;
}

export interface DirectOptions {
  aspect: Aspect;
  cameraEnabled: boolean;
  /** The project's "camera movement" switch. */
  motion: boolean;
}

export function cameraDirections(clips: Clip[], runs: CameraRun[], o: DirectOptions): (CameraDirection | null)[] {
  const parts = clipCameraParts(clips, runs);
  return clips.map((c, i) => {
    if (!o.cameraEnabled || !c.cameraOn) return null;
    if (c.cameraStatic) return { still: true };
    const out: CameraDirection = {};
    // until when a video plays in this clip
    const covered = Math.max(0, ...parts[i].map((p) => p.offset + p.length));
    const spot = c.cameraSpot ?? i;
    const wanted = c.cameraShots?.beats ?? (o.motion ? gentleBeats(c.durationSec, o.aspect, spot) : []);
    if (covered > 0 && wanted.length) {
      const beats = wanted.filter((b) => b.at < covered - 0.05).map((b) => (c.banned?.length ? { ...b, layout: "slot" as const } : b));
      // an empty slot is left as it is: no full-screen frame with nothing in it
      if (covered < c.durationSec - 0.05) beats.push({ at: covered, move: "cut", zoom: 1, layout: "slot" });
      if (beats.length) out.beats = beats;
    }
    // a clip generated with a path of its own already has its spot
    if (o.motion && !c.cameraPlan) out.wander = spot;
    if (c.banned?.length) out.keepOut = banRects(c.banned, o.aspect);
    return out.beats || out.wander !== undefined ? out : null;
  });
}

/** A short text that changes when a clip's direction does (to send it to the clip again). */
export const directionSignature = (d: CameraDirection | null): string => (d ? JSON.stringify(d) : "-");
