import { describe, expect, it } from "vitest";
import { resolveEvents } from "../src/lib/sound/events";
import { newDesign } from "../src/lib/sound/design";
import { DEFAULT_PROFILE } from "../src/lib/sound/profiles";
import { proposalTag, type SeriesDecl, type SoundDirection } from "../src/lib/sound/schema";
import type { Clip, ClipSfx, LibraryItem, Project } from "../src/lib/types";

const times = (more: Partial<NonNullable<ClipSfx["times"]>> = {}): NonNullable<ClipSfx["times"]> => ({ sig: "s", at: {}, ...more });
const direction = (more: Partial<SoundDirection> = {}): SoundDirection => ({ sig: "s", cues: [], series: [], missing: [], ...more });
const clip = (id: string, more: Partial<Clip> = {}): Clip =>
  ({ id, name: id, promptMode: "auto", prompt: "", durationSec: 10, autoDuration: false, cameraOn: false, layoutCamera: false, versions: [], current: -1, props: null, status: "idle", cameraTake: null, ...more }) as Clip;
const project = (clips: Clip[], more: Partial<Project> = {}): Project => ({ id: "p", name: "P", aspect: "16:9", fps: 30, styleId: "t", cameraEnabled: true, library: [], connectorId: null, model: null, nextBatch: 1, clips, soundDesign: newDesign(), ...more });
const resolve = (p: Project, effects: LibraryItem[] = []) => resolveEvents(p, [], effects, DEFAULT_PROFILE).events;
const brief = (p: Project, effects: LibraryItem[] = []) => resolve(p, effects).map((e) => [e.source, e.type, e.time]);

const boxes: SeriesDecl = { id: "boxes", kind: "appear", label: "Boxes", items: [{ at: 0.1, x: 0.2 }, { at: 0.2, x: 0.5 }, { at: 0.3, x: 0.8 }] };

describe("events a clip declares and the director adds", () => {
  const declared = times({ events: [{ id: "a", type: "appear", at: 0.5 }] });

  it("places them on the timeline, after the clips before", () => {
    const p = project([clip("c1"), clip("c2", { sfx: { times: declared } })]);
    expect(resolve(p)).toMatchObject([{ id: "c2/scene:a", time: 15, type: "appear" }]);
  });

  it("keeps the declared event unless the director names something physically done", () => {
    const at = (sound: "focus" | "tear") => project([clip("c1", { sfx: { times: declared, direction: direction({ cues: [{ id: "d", at: 0.5, sound, what: "page" }] }) } })]);
    expect(brief(at("focus"))).toEqual([["scene", "appear", 5]]);
    expect(brief(at("tear"))).toEqual([["director", "tear", 5]]);
  });

  it("leaves out what falls outside the clip", () => {
    const p = project([clip("c1", { sfx: { times: times({ events: [{ id: "a", type: "appear", at: 1 }] }) } })]);
    expect(resolve(p)).toEqual([]);
  });

  it("uses the user's recording of a sound the director found missing", () => {
    const recording = { id: "rec", kind: "effect", tags: [proposalTag("thump")] } as unknown as LibraryItem;
    const p = project([clip("c1", { sfx: { times: times(), direction: direction({ cues: [{ id: "d", at: 0.2, sound: "thud", what: "lands", missing: "thump" }] }) } })]);
    expect(resolve(p, [recording])[0].assetId).toBe("rec");
    expect(resolve(p)[0].assetId).toBeUndefined();
  });
});

describe("component cues", () => {
  const withBox = (more: Partial<ClipSfx>) => project([clip("c1", { sfx: { times: times({ at: { box: [1, 4] } }), agent: { sig: "s", events: { box: ["pop", null] } }, ...more } })]);

  it("sounds the edges that have an event", () => {
    expect(brief(withBox({}))).toEqual([["component", "appear", 1]]);
  });

  it("follows the user: off, a silenced edge, or an edge switched on", () => {
    expect(resolve(withBox({ user: { box: { on: false } } }))).toEqual([]);
    expect(resolve(withBox({ user: { box: { start: "none" } } }))).toEqual([]);
    expect(resolve(withBox({ user: { box: { end: "bell" } } }))).toMatchObject([{ time: 1 }, { time: 4, type: "disappear", assetId: "bell", priority: 9 }]);
  });
});

describe("repeated items", () => {
  const series = (s: SeriesDecl, more: Partial<ClipSfx> = {}) => project([clip("c1", { sfx: { times: times({ series: [s] }), ...more } })]);

  it("gives every appearing item the sound", () => {
    const events = resolve(series(boxes));
    expect(events.map((e) => [e.id, e.time, e.x])).toEqual([["c1/series:boxes#1", 1, 0.2], ["c1/series:boxes#2", 2, 0.5], ["c1/series:boxes#3", 3, 0.8]]);
    expect(events[0].label).toBe("Boxes 1/3");
  });

  it("stays silent for a change nothing claims, or when the director or the user say so", () => {
    expect(resolve(series({ ...boxes, kind: "change" }))).toEqual([]);
    expect(resolve(series(boxes, { direction: direction({ series: [{ id: "boxes", sound: null, what: "" }] }) }))).toEqual([]);
    expect(resolve(series({ ...boxes, component: "grid" }, { user: { grid: { on: false } } }))).toEqual([]);
  });

  it("takes the director's sound, and does not play the director's own moments twice", () => {
    const d = direction({ series: [{ id: "boxes", sound: "flip", what: "cards" }], cues: [{ id: "d", at: 0.2, sound: "flip", what: "one card" }] });
    expect(brief(series({ ...boxes, kind: "change" }, { direction: d }))).toEqual([["director", "flip", 1], ["director", "flip", 2], ["director", "flip", 3]]);
  });

  it("lets a sound already at the start of the run speak for all of it", () => {
    const p = project([clip("c1", { sfx: { times: times({ series: [boxes], events: [{ id: "a", type: "reveal", at: 0.1 }] }) } })]);
    expect(brief(p)).toEqual([["scene", "reveal", 1], ["scene", "reveal", 2], ["scene", "reveal", 3]]);
  });

  it("does not add to a burst of typing", () => {
    const p = project([clip("c1", { sfx: { times: times({ series: [boxes], events: [{ id: "a", type: "typing", at: 0.1 }] }) } })]);
    expect(brief(p)).toEqual([["scene", "typing", 1]]);
  });
});

describe("camera, narration, regions and manual sounds", () => {
  it("hears camera zooms, but not ramps, and a glide into the next clip", () => {
    const shots = { source: "manual" as const, sig: "s", beats: [{ at: 2, move: "cut" as const, zoom: 1.3 }, { at: 4, move: "ramp" as const, zoom: 1.6 }, { at: 6, move: "cut" as const, zoom: 1.62 }] };
    const p = project([clip("c1", { cameraOn: true, cameraShots: shots }), clip("c2", { cameraOn: true, cameraGlide: 0.5 })]);
    expect(brief(p)).toEqual([["camera", "move", 2], ["transition", "transition", 10]]);
    expect(resolve({ ...p, cameraEnabled: false })).toEqual([]);
  });

  it("places a punchline where its moment of the video plays", () => {
    const item: LibraryItem = { id: "v", kind: "camera", name: "v", file: "v.mp4", durationSec: 8 };
    const take = { itemId: "v", inSec: 1, outSec: 0, zoom: 1, cx: 0.5, cy: 0.5 };
    const design = { ...newDesign(), markers: [{ itemId: "v", srcTime: 3, kind: "punchline" as const, word: "boom" }, { itemId: "v", srcTime: 0.5, kind: "punchline" as const }] };
    const p = project([clip("c1", { cameraTake: take })], { library: [item], soundDesign: design });
    expect(resolve(p)).toMatchObject([{ id: "timeline/voice:v:3.00", time: 2, type: "realization", label: "boom" }]);
  });

  it("replaces the automatic sounds inside a customized window only", () => {
    const events = [{ id: "a", type: "appear" as const, at: 0.2 }, { id: "b", type: "appear" as const, at: 0.8 }];
    const region = { id: "r", clipId: "c1", local: 0, duration: 5, prompt: "", applied: [{ clipId: "c1", from: 0, to: 0.5, sounds: [{ id: "custom", at: 0.3, type: "flip" as const, source: "custom" as const }] }] };
    const p = project([clip("c1", { sfx: { times: times({ events }) } })], { soundDesign: { ...newDesign(), regions: [region] } });
    expect(brief(p)).toEqual([["custom", "flip", 3], ["scene", "appear", 8]]);
  });

  it("keeps a hand-placed sound with its clip, or on the timeline when the clip is gone", () => {
    const manual = [{ id: "m1", clipId: "c2", local: 1, assetId: "x" }, { id: "m2", clipId: "gone", local: 4, assetId: "x" }];
    const p = project([clip("c1"), clip("c2")], { soundDesign: { ...newDesign(), manual } });
    expect(resolve(p).map((e) => [e.id, e.clipId, e.time])).toEqual([["m2", null, 4], ["m1", "c2", 11]]);
  });
});
