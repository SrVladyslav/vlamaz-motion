import { describe, expect, it } from "vitest";
import { applyWander, shotState, toDirection, wanderFor, zoomAt, type CameraBeat } from "../src/shot";
import type { SlotState } from "../src/glide";

const own: SlotState = { rect: { x: 1500, y: 660, w: 360, h: 360 }, look: { radius: 40, borderWidth: 4, borderColor: "#3B82F6", opacity: 1 } };

describe("zoomAt", () => {
  const beats: CameraBeat[] = [
    { at: 4, move: "ramp", zoom: 1.04 },
    { at: 5, move: "ramp", zoom: 1.1 },
    { at: 6, move: "cut", zoom: 1.1 },
    { at: 7, move: "cut", zoom: 1.2 },
    { at: 8, move: "cut", zoom: 1 },
  ];
  it("chains ramps, holds and cuts", () => {
    const at = (t: number) => zoomAt(beats, t, 10);
    expect([at(0), at(4), at(4.5), at(5), at(5.5), at(6.5), at(7), at(9)]).toEqual([1, 1, 1.02, 1.04, 1.07, 1.1, 1.2, 1]);
  });
  it("punches quickly and then holds", () => {
    const quick: CameraBeat[] = [{ at: 1, move: "quick", zoom: 1.2 }];
    expect(zoomAt(quick, 1, 5)).toBe(1);
    expect(zoomAt(quick, 1.25, 5)).toBe(1.2);
    expect(zoomAt(quick, 4, 5)).toBe(1.2);
    expect(zoomAt(undefined, 4, 5)).toBe(1);
  });
});

describe("shotState", () => {
  const beats: CameraBeat[] = [
    { at: 0, move: "cut", zoom: 1, layout: "full" },
    { at: 2, move: "cut", zoom: 1, layout: "slot" },
    { at: 5, move: "cut", zoom: 1.1, layout: "spotlight" },
  ];
  const at = (t: number) => shotState(own, beats, t, 1920, 1080);
  it("opens full screen, glides back to the slot and later takes the spotlight", () => {
    expect(at(0).state.rect).toEqual({ x: 0, y: 0, w: 1920, h: 1080 });
    expect(at(0).state.look.borderWidth).toBe(0);
    const half = at(2.175).state.rect.w;
    expect(half).toBeGreaterThan(360);
    expect(half).toBeLessThan(1920);
    expect(at(3).state).toEqual(own);
    const spot = at(6);
    expect(spot.dim).toBe(1);
    expect(spot.state.rect.w).toBe(spot.state.rect.h);
    expect(spot.state.rect.w).toBeCloseTo(864);
  });
});

describe("wanderFor", () => {
  const W = 1920;
  const H = 1080;
  it("moves to a free spot inside the canvas, a different one for a neighbour", () => {
    const spots = [0, 1, 2, 3].map((v) => wanderFor(own.rect, v, [], [], W, H));
    for (let i = 1; i < spots.length; i++) expect(spots[i]).not.toEqual(spots[i - 1]);
    for (const s of spots) {
      const r = applyWander(own.rect, s);
      expect(r.x + r.w).toBeLessThanOrEqual(W);
      expect(r.y + r.h).toBeLessThanOrEqual(H);
      expect(Math.hypot(s.dx, s.dy) + Math.abs(1 - s.scale)).toBeGreaterThan(0);
    }
  });
  it("never covers more of the content or of a kept-out area", () => {
    // content right up to the slot's left and top edges: moving that way is out
    const drawn = [{ x: 100, y: 100, w: 1400, h: 900 }, { x: 1500, y: 100, w: 360, h: 560 }];
    for (let v = 0; v < 8; v++) {
      const r = applyWander(own.rect, wanderFor(own.rect, v, drawn, [], W, H));
      expect(r.x).toBeGreaterThanOrEqual(1500 - 0.5);
      expect(r.y).toBeGreaterThanOrEqual(660 - 0.5);
    }
  });
  it("only shrinks when it is boxed in", () => {
    const boxed = wanderFor(own.rect, 0, [{ x: 0, y: 0, w: 1920, h: 660 }, { x: 0, y: 660, w: 1500, h: 420 }, { x: 1860, y: 0, w: 60, h: 1080 }, { x: 0, y: 1020, w: 1920, h: 60 }], [], W, H);
    expect(boxed.dx).toBe(0);
    expect(boxed.dy).toBe(0);
    expect(boxed.scale).toBeLessThan(1);
  });
});

describe("toDirection", () => {
  it("cleans untrusted data", () => {
    expect(toDirection(null)).toBeNull();
    expect(toDirection({ beats: [] })).toBeNull();
    const d = toDirection({ beats: [{ at: 3, zoom: 9, move: "spin", layout: "moon" }, { at: -1, zoom: 0.5 }, { at: "x" }], still: "yes" })!;
    expect(d.beats).toEqual([{ at: 0, move: "cut", zoom: 1, layout: "slot" }, { at: 3, move: "cut", zoom: 1.5, layout: "slot" }]);
    expect(d.still).toBeUndefined();
  });
});
