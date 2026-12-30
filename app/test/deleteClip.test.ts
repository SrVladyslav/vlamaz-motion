import { describe, expect, it } from "vitest";
import { withoutClip } from "../src/lib/camera";
import { DIRECTOR_SYSTEM, MANUAL_SYSTEM, SHOW_RULE, normalizeDirector } from "../src/lib/prompts";
import { RECORDING_SYSTEM } from "../src/lib/recording";
import { dropClipSounds, newDesign } from "../src/lib/sound/design";
import type { CameraTake, Clip, LibraryItem } from "../src/lib/types";

const take = (itemId: string): CameraTake => ({ itemId, inSec: 1, outSec: 0, zoom: 1, cx: 0.5, cy: 0.5 });
const clip = (id: string, durationSec: number, extra: Partial<Clip> = {}) => ({ id, durationSec, ...extra }) as Clip;
const library = ["a", "b"].map((id) => ({ id, kind: "camera", durationSec: 30 }) as LibraryItem);

describe("deleting a clip", () => {
  it("hands a video that runs on to the next clip, skipping the deleted seconds", () => {
    const out = withoutClip([clip("c1", 8, { cameraTake: take("a"), cameraThen: [take("b")], cameraFade: true }), clip("c2", 6)], library, "c1");
    expect(out).toHaveLength(1);
    expect(out[0]).toMatchObject({ id: "c2", cameraTake: { itemId: "a", inSec: 9 }, cameraThen: [{ itemId: "b" }], cameraFade: true });
  });

  it("leaves a next clip with its own video alone, and drops a video that ends in the deleted clip", () => {
    const own = withoutClip([clip("c1", 8, { cameraTake: take("a") }), clip("c2", 6, { cameraTake: take("b") })], library, "c1");
    expect(own[0].cameraTake).toEqual(take("b"));
    const short = withoutClip([clip("c1", 40, { cameraTake: take("a") }), clip("c2", 6)], library, "c1");
    expect(short[0].cameraTake).toBeUndefined();
  });

  it("removes the sounds added by hand to it, and only those", () => {
    const manual = [
      { id: "m1", assetId: "x", clipId: "c1", local: 0, time: 0 },
      { id: "m2", assetId: "x", clipId: "c2", local: 0, time: 8 },
    ];
    const out = dropClipSounds({ ...newDesign(), manual, overrides: { m1: { gainDb: 2 }, m2: { gainDb: 3 } } }, "c1");
    expect(out.manual.map((m) => m.id)).toEqual(["m2"]);
    expect(Object.keys(out.overrides)).toEqual(["m2"]);
  });
});

describe("planners animate instead of transcribing", () => {
  it("all get the rule", () => {
    for (const system of [DIRECTOR_SYSTEM, MANUAL_SYSTEM, RECORDING_SYSTEM]) expect(system).toContain(SHOW_RULE);
  });

  it("keeps an unknown visual as a drawn figure, not as text", () => {
    const [planned] = normalizeDirector({ clips: [{ title: "t", script: [{ at: 0, visual: "scene", content: "a pizza" }] }] });
    expect(planned.idea).toContain("custom - a pizza");
  });
});
