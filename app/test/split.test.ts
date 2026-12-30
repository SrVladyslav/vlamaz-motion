import { describe, expect, it } from "vitest";
import { zoomAt } from "../../motion-sdk/src/shot";
import { cameraDirections } from "../src/lib/director";
import { cameraRuns } from "../src/lib/camera";
import { hydrateProject, serializeProject } from "../src/lib/persist";
import { cutPoint, splitBeats, splitClip } from "../src/lib/split";
import { newDesign } from "../src/lib/sound/design";
import { resolveEvents } from "../src/lib/sound/events";
import { profileOf } from "../src/lib/sound/profiles";
import type { CameraBeat, Clip, Project } from "../src/lib/types";

const clip = (id: string, more: Partial<Clip> = {}): Clip => ({
  id,
  name: id,
  promptMode: "auto",
  prompt: "",
  durationSec: 10,
  autoDuration: true,
  cameraOn: true,
  layoutCamera: true,
  versions: [{ id: `${id}-v`, batch: "b1", createdAt: 1, note: "2.0–8.0 s: slower" }],
  current: 0,
  props: { title: "x" },
  status: "ready",
  ...more,
});

const take = { itemId: "cam", inSec: 0, outSec: 0, zoom: 1, cx: 0.5, cy: 0.5 };
const project = (): Project => ({
  id: "p",
  name: "p",
  aspect: "1:1",
  fps: 60,
  styleId: "s",
  cameraEnabled: true,
  library: [{ id: "cam", kind: "camera", name: "cam", file: "f.mp4", durationSec: 60 }],
  connectorId: null,
  model: null,
  nextBatch: 1,
  clips: [clip("a", { cameraTake: take, cameraGlide: 0.6 }), clip("b")],
  ranges: [
    { id: "r1", clipId: "a", local: 6, duration: 2 },
    { id: "r2", clipId: "a", local: 1, duration: 2 },
  ],
  soundDesign: { ...newDesign(), manual: [{ id: "m", clipId: "a", local: 7, assetId: "x" }] },
});

const cut = () => splitClip(project(), "a", 4, "a2");

describe("cut a clip", () => {
  it("only cuts where both halves stay long enough", () => {
    expect(cutPoint(clip("a"), 0.5, 60)).toBeNull();
    expect(cutPoint(clip("a"), 9.5, 60)).toBeNull();
    expect(cutPoint(clip("a"), 4.009, 60)).toBeCloseTo(4.0167, 3);
  });

  it("makes two windows onto the same animation and files", () => {
    const [left, right, next] = cut().clips;
    expect([left.durationSec, left.trim]).toEqual([4, { from: 0, of: 10 }]);
    expect([right.id, right.durationSec, right.trim]).toEqual(["a2", 6, { from: 4, of: 10 }]);
    expect(right.versions[0]).toMatchObject({ id: "a-v", file: "a", trim: right.trim, range: { local: 0, duration: 4 } });
    expect(left.versions[0].range).toMatchObject({ local: 2, duration: 2 });
    expect([left.cameraSpot, right.cameraSpot, next.cameraSpot]).toEqual([0, 0, 1]);
  });

  it("can cut a half again", () => {
    const again = splitClip(cut(), "a2", 2, "a3").clips[2];
    expect([again.trim, again.versions[0].file]).toEqual([{ from: 6, of: 10 }, "a"]);
  });

  it("keeps the camera video running and the transition on the left", () => {
    const p = cut();
    const [left, right] = p.clips;
    expect([left.cameraTake, right.cameraTake]).toEqual([take, null]);
    expect([left.cameraGlide, right.cameraGlide]).toEqual([0.6, undefined]);
    expect(cameraRuns(p.clips, p.library)).toHaveLength(1);
  });

  it("draws the same camera moves as before", () => {
    const before = project();
    const opts = { aspect: before.aspect, cameraEnabled: true, motion: true };
    const beatsOf = (p: Project, i: number) => cameraDirections(p.clips, cameraRuns(p.clips, p.library), opts)[i]!.beats!;
    const whole = beatsOf(before, 0);
    const p = cut();
    for (const t of [0, 1, 3.9, 4, 5, 7, 9.9]) {
      const half = t < 4 ? zoomAt(beatsOf(p, 0), t, 4) : zoomAt(beatsOf(p, 1), t - 4, 6);
      expect(half).toBeCloseTo(zoomAt(whole, t, 10), 3);
    }
  });

  it("moves bars and sounds to the half they are in", () => {
    const p = cut();
    expect(p.ranges).toMatchObject([{ clipId: "a2", local: 2 }, { clipId: "a", local: 1 }]);
    expect(p.soundDesign!.manual[0]).toMatchObject({ clipId: "a2", local: 3 });
  });

  it("survives saving", () => {
    const loaded = hydrateProject(serializeProject(cut()));
    expect(loaded.clips[1]).toMatchObject({ trim: { from: 4, of: 10 }, cameraSpot: 0 });
  });

  it("sounds each measured moment in the half that shows it", () => {
    const p = project();
    p.clips[0].sfx = { times: { sig: "", at: {}, events: [{ id: "early", type: "appear", at: 0.2 }, { id: "late", type: "appear", at: 0.7 }] } };
    const events = resolveEvents(splitClip(p, "a", 4, "a2"), [], [], profileOf({} as never)).events.filter((e) => e.source === "scene");
    expect(events.map((e) => [e.clipId, e.time])).toEqual([
      ["a", 2],
      ["a2", 7],
    ]);
  });
});

describe("cut camera moves", () => {
  it("splits a slow zoom at the zoom it had reached", () => {
    const beats: CameraBeat[] = [{ at: 0, move: "ramp", zoom: 1.2, layout: "slot" }];
    const [left, right] = splitBeats(beats, 5, 10);
    expect(left[0].zoom).toBeCloseTo(1.1);
    expect(zoomAt(right, 0, 5)).toBeCloseTo(1.1);
    expect(zoomAt(right, 5, 5)).toBeCloseTo(1.2);
  });
});
