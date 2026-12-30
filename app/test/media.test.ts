import { describe, expect, it } from "vitest";
import { baseAfterResize, defaultBox, lengthToFit, resizeBox, sliceMedia } from "@/lib/mediaPlacement";
import { hydrateProject, serializeProject } from "@/lib/persist";
import { splitClip } from "@/lib/split";
import { keepUserKeys } from "@/lib/style";
import type { MediaPlacement, Project } from "@/lib/types";

const box = { x: 100, y: 100, w: 400, h: 200 };
const placed: MediaPlacement = { id: "media-1", itemId: "lib-1", ...box, fit: "contain", position: "50% 50%", overflow: "hidden", at: 0, muted: false, volume: 1 };

describe("a new drop", () => {
  it("keeps the picture's proportions, at most half the canvas, centred on the pointer", () => {
    expect(defaultBox({ width: 3840, height: 2160 }, 1920, 1080, { x: 960, y: 540 })).toEqual({ x: 480, y: 270, w: 960, h: 540 });
    expect(defaultBox({ width: 100, height: 50 }, 1920, 1080, { x: 100, y: 100 })).toEqual({ x: 50, y: 75, w: 100, h: 50 });
    // unknown size: 16:9
    expect(defaultBox({}, 1920, 1080, { x: 960, y: 540 })).toMatchObject({ w: 960, h: 540 });
  });
});

describe("resizing", () => {
  it("stretches one way from a side, keeping the other side still", () => {
    expect(resizeBox(box, "e", 100, 50, true)).toEqual({ x: 100, y: 100, w: 500, h: 200 });
    expect(resizeBox(box, "n", 0, -50, true)).toEqual({ x: 100, y: 50, w: 400, h: 250 });
  });

  it("keeps the proportions from a corner unless freed", () => {
    expect(resizeBox(box, "se", 200, 0, true)).toEqual({ x: 100, y: 100, w: 600, h: 300 });
    expect(resizeBox(box, "nw", -200, -100, true)).toEqual({ x: -100, y: 0, w: 600, h: 300 });
    expect(resizeBox(box, "se", 200, 0, false)).toEqual({ x: 100, y: 100, w: 600, h: 200 });
  });

  it("never goes below the smallest side", () => {
    expect(resizeBox(box, "w", 9999, 0, false)).toEqual({ x: 480, y: 100, w: 20, h: 200 });
    expect(resizeBox(box, "se", -9999, -9999, true).h).toBeGreaterThanOrEqual(20);
  });

  it("stores a box that draws as dragged, under the user's move and size multiplier", () => {
    // moved by (50, 20) and scaled 2x around its centre
    const shown = { x: -50, y: 20, w: 800, h: 400 };
    const next = resizeBox(shown, "e", 200, 0, false);
    const base = baseAfterResize(box, shown, next);
    expect(base).toEqual({ x: 150, y: 100, w: 500, h: 200 });
    // drawn again: the same 2x around the new centre, then the move
    expect({ x: base.x + base.w / 2 + 50 - base.w, w: base.w * 2 }).toEqual({ x: next.x, w: next.w });
  });
});

describe("a long video", () => {
  it("asks only when it does not fit, up to the longest clip", () => {
    expect(lengthToFit({ durationSec: 12.34 }, 8)).toBe(12.4);
    expect(lengthToFit({ durationSec: 8 }, 8)).toBeNull();
    expect(lengthToFit({ durationSec: 5000 }, 8)).toBe(600);
    expect(lengthToFit({ durationSec: 5000 }, 600)).toBeNull();
    expect(lengthToFit({ durationSec: 99, media: "image" }, 8)).toBeNull();
  });
});

describe("cut and save", () => {
  const project = (media: MediaPlacement[]) =>
    ({ id: "p", name: "p", aspect: "16:9", fps: 30, styleId: "s", cameraEnabled: false, library: [], clips: [{ id: "c1", name: "c", promptMode: "auto", prompt: "", durationSec: 10, autoDuration: false, cameraOn: false, layoutCamera: false, versions: [], current: -1, status: "idle", media }] }) as unknown as Project;

  it("gives each half the pictures it shows, the video running on", () => {
    const [left, right] = splitClip(project([placed]), "c1", 4, "c2").clips;
    expect(left.media![0]).toMatchObject({ at: 0, until: undefined, from: undefined });
    expect(right.media![0]).toMatchObject({ at: 0, from: 4 });
  });

  it("drops what a half never shows", () => {
    expect(sliceMedia([{ ...placed, at: 6 }], 0, 4, 10)).toEqual([]);
    expect(sliceMedia([{ ...placed, until: 3 }], 4, 10, 10)).toEqual([]);
    expect(sliceMedia([{ ...placed, at: 2, until: 7 }], 4, 10, 10)).toMatchObject([{ at: 0, until: 3, from: 2 }]);
  });

  it("is saved with the project", () => {
    expect(hydrateProject(serializeProject(project([placed]))).clips[0].media).toEqual([placed]);
  });

  it("keeps where a picture was moved to when the animation is made again", () => {
    const old = { _layout: { "media-1": { dx: 5, dy: 6 }, "title-1": { dx: 1, dy: 1 } }, _order: ["media-1"] };
    expect(keepUserKeys(old, { a: 1 })).toEqual({ a: 1, _order: ["media-1"], _layout: { "media-1": { dx: 5, dy: 6 } } });
  });
});
