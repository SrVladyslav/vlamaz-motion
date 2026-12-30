import { describe, expect, it } from "vitest";
import { zoomAt } from "../../motion-sdk/src/shot";
import { applyWindow, insertBeat, parseCameraEdit } from "../src/lib/cameraEdit";
import type { CameraBeat } from "../src/lib/types";

const beats: CameraBeat[] = [
  { at: 0, move: "ramp", zoom: 1.2, layout: "slot" },
  { at: 10, move: "cut", zoom: 1, layout: "slot" },
];
const same = (a: CameraBeat[], b: CameraBeat[], times: number[]) => times.forEach((t) => expect(zoomAt(a, t, 20)).toBeCloseTo(zoomAt(b, t, 20), 3));

describe("modify camera: the window", () => {
  const spot: CameraBeat = { at: 4, move: "cut", zoom: 1.4, layout: "spotlight" };

  it("changes the window and nothing before or after it, inside a slow zoom too", () => {
    const next = applyWindow(beats, { from: 4, to: 6 }, [spot], 20);
    same(next, beats, [0, 2, 3.999, 6, 8, 9.9, 10, 15]);
    expect(zoomAt(next, 5, 20)).toBe(1.4);
    expect(next.find((b) => b.at === 6)?.layout).toBe("slot");
  });
  it("holds the current shot until the first new move", () => {
    const next = applyWindow(beats, { from: 4, to: 8 }, [{ ...spot, at: 6 }], 20);
    expect(zoomAt(next, 5, 20)).toBeCloseTo(zoomAt(beats, 4, 20), 3);
  });
  it("adds a move that changes nothing yet", () => {
    const next = insertBeat(beats, 5, 20);
    expect(next).toHaveLength(3);
    same(next, beats, [2, 5, 7, 9.9, 12]);
  });
});

describe("modify camera: the reply", () => {
  const window = { from: 4, to: 8 };

  it("keeps the moves of the window, within limits", () => {
    const reply = '```json\n{"moves":[{"at":5,"move":"spin","zoom":9,"layout":"full"},{"at":2,"zoom":1.1}]}\n```';
    expect(parseCameraEdit(reply, window)?.beats).toEqual([{ at: 5, move: "cut", zoom: 1.5, layout: "full" }]);
  });
  it("takes a note alone, and refuses an empty reply", () => {
    expect(parseCameraEdit('{"moves":[],"note":"cut first"}', window)).toEqual({ beats: [], note: "cut first" });
    expect(parseCameraEdit("sorry", window)).toBeNull();
  });
});
