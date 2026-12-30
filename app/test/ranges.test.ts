import { describe, expect, it } from "vitest";
import { clipSystemPrompt, reviseUserPrompt } from "../src/lib/prompts";
import { hydrateProject } from "../src/lib/persist";
import { afterApply, anchorTimes, dragTimes, edgeTimes, historyRange, snapPoints } from "../src/lib/ranges";
import { regionSpans } from "../src/lib/sound/customize";
import { newDesign } from "../src/lib/sound/design";
import type { Clip, RangeBar } from "../src/lib/types";
import style from "../../style-templates/default_style.json";

const clips = [
  { id: "a", durationSec: 10 },
  { id: "b", durationSec: 10 },
];
const bar = (id: string, start: number, end: number, more: Partial<RangeBar> = {}): RangeBar => ({ id, ...anchorTimes(clips, { start, end })!, ...more });
describe("range bars: dragging", () => {
  const points = snapPoints(clips, []);

  it("draws in either direction", () => {
    expect(dragTimes(3, 6, points, 20)).toEqual({ start: 3, end: 6 });
    expect(dragTimes(6, 3, points, 20)).toEqual({ start: 3, end: 6 });
  });
  it("snaps an edge within 0.25 s of a boundary", () => {
    expect(dragTimes(0.2, 9.8, points, 20)).toEqual({ start: 0, end: 10 });
    expect(dragTimes(3, 10.4, points, 20)).toEqual({ start: 3, end: 10.4 });
  });
  it("is never shorter than the minimum nor leaves the timeline", () => {
    expect(dragTimes(5, 5.1, points, 20)).toEqual({ start: 5, end: 5.5 });
    expect(dragTimes(19.6, 25, points, 20)).toEqual({ start: 19.5, end: 20 });
  });
  it("keeps the two handles from crossing", () => {
    expect(edgeTimes({ start: 3, end: 6 }, "start", 8, points, 20)).toEqual({ start: 5.5, end: 6 });
    expect(edgeTimes({ start: 3, end: 6 }, "end", 1, points, 20)).toEqual({ start: 3, end: 3.5 });
  });
  it("spans several clips", () => {
    const spans = regionSpans(clips as Clip[], bar("x", 8, 13));
    expect(spans.map((s) => [s.clip.id, s.from, s.to])).toEqual([["a", 8, 10], ["b", 0, 3]]);
  });
});

describe("range bars: after a change", () => {
  it("drops the bar once applied, unless it also holds sounds", () => {
    const bars = [bar("a", 2, 4), bar("sound", 3, 7, { audioId: "r1" })];
    expect(afterApply(bars, "a").map((b) => b.id)).toEqual(["sound"]);
    expect(afterApply(bars, "sound")).toEqual(bars);
  });
  it("finds the stretch of a history entry, also of an older note", () => {
    expect(historyRange({ note: "x", range: { local: 1, duration: 2, prompt: "p" } })).toEqual({ local: 1, duration: 2, prompt: "p" });
    expect(historyRange({ note: "7.9–13.0 s: Here I want the camera" })).toMatchObject({ local: 7.9, prompt: "Here I want the camera" });
    expect(historyRange({ note: "initial generation" })).toBeNull();
  });
  it("drops the applied bars older projects kept", () => {
    const loaded = hydrateProject(JSON.stringify({ id: "p", clips: [], library: [], ranges: [{ ...bar("old", 1, 3), anim: { prompt: "x" } }, { ...bar("kept", 4, 6, { audioId: "r" }), anim: { prompt: "y" } }] }));
    expect(loaded.ranges!.map((b) => b.id)).toEqual(["kept"]);
    expect(loaded.ranges![0]).not.toHaveProperty("anim");
  });
});

describe("range bars: older projects", () => {
  it("turns used customize bars into range bars, once", () => {
    const region = { id: "r1", clipId: "a", local: 1, duration: 3, prompt: "page sound" };
    const design = { ...newDesign(), regions: [region, { ...region, id: "r2", prompt: "" }] };
    const loaded = hydrateProject(JSON.stringify({ id: "p", clips: [], library: [], soundDesign: design }));
    expect(loaded.ranges).toEqual([{ id: "r1", clipId: "a", local: 1, duration: 3, audioId: "r1" }]);
    expect(hydrateProject(JSON.stringify(loaded)).ranges).toHaveLength(1);
  });
});

describe("range bars: the animation request", () => {
  const window = { from: 2, to: 5, duration: 10, timing: ['- "chart": 1 s to 10 s'] };

  it("tells the model to keep to the window", () => {
    const system = clipSystemPrompt({ aspect: "16:9", camera: false, durationSec: 10, mode: "auto", style: style as never }, true, [], window);
    expect(system).toContain("TIME WINDOW (hard rule)");
    expect(system).toContain("from 2 s to 5 s of 10 s (progress p 0.2 to 0.5)");
    const user = reviseUserPrompt("<html></html>", {}, "slower", null, window);
    expect(user).toContain("TIME WINDOW TO CHANGE");
    expect(user).toContain('- "chart": 1 s to 10 s');
  });
  it("says nothing of a window otherwise", () => {
    expect(reviseUserPrompt("<html></html>", {}, "slower")).not.toContain("WINDOW");
  });
});
