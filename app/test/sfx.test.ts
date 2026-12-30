import { describe, expect, it } from "vitest";
import { DEFAULT_EVENTS, eventKey, parseEvents } from "../src/lib/events";
import { cueSound, effectsOn, exportSfx, staleClips, timesSig } from "../src/lib/sfx";
import type { Clip, LibraryItem, Project, SemanticEvent } from "../src/lib/types";

const effect = (id: string, event?: string): LibraryItem => ({ id, kind: "effect", name: id, file: `${id}.wav`, durationSec: 1, event });
const effects = [effect("ding", "appear"), effect("whoosh", "appear"), effect("buzz", "error")];
const events: SemanticEvent[] = [
  { key: "appear", description: "comes into view", auto: false },
  { key: "error", description: "fails", auto: false },
];
const auto = events.map((e) => ({ ...e, auto: e.key === "appear" }));

const clip = (sfx?: Clip["sfx"], more: Partial<Clip> = {}): Clip =>
  ({ id: "c1", name: "One", durationSec: 10, current: 0, versions: [{ id: "v1" }], props: {}, sfx, ...more }) as unknown as Clip;
const given: Clip["sfx"] = { agent: { sig: "v1", events: { a: ["appear", "error"] } }, times: { sig: "", at: { a: [1, 8] } } };
const sound = (c: Clip, edge: "start" | "end", list = events) => cueSound(c, "a", edge, list, effects)?.id ?? null;

describe("which sound plays", () => {
  it("is silent until the user or an automatic event says so", () => {
    expect(sound(clip(given), "start")).toBeNull();
    expect(effectsOn(clip(given), "a", events)).toBe(false);
  });

  it("an automatic event plays its own cue only", () => {
    expect(sound(clip(given), "start", auto)).toBe("ding");
    expect(sound(clip(given), "end", auto)).toBeNull();
    expect(effectsOn(clip(given), "a", auto)).toBe(true);
  });

  it("the switch turns both cues on or everything off", () => {
    const on = clip({ ...given, user: { a: { on: true } } });
    expect([sound(on, "start"), sound(on, "end")]).toEqual(["ding", "buzz"]);
    const off = clip({ ...given, user: { a: { on: false, start: "buzz" } } });
    expect(sound(off, "start", auto)).toBeNull();
    expect(effectsOn(off, "a", auto)).toBe(false);
  });

  it("a picked sound or silence wins over the event, even without the agent", () => {
    const picked = clip({ user: { a: { on: true, start: "whoosh", end: "none" } } });
    expect([sound(picked, "start"), sound(picked, "end")]).toEqual(["whoosh", null]);
  });

  it("the event's chosen default wins over the first tagged sound", () => {
    const chosen = auto.map((e) => ({ ...e, effectId: "whoosh" }));
    expect(sound(clip(given), "start", chosen)).toBe("whoosh");
  });

  it("exports the cues of the range on the project timeline", () => {
    const first = clip(undefined, { id: "c0" });
    const second = clip({ ...given, user: { a: { on: true } } });
    const project = { clips: [first, second], library: [] } as unknown as Project;
    expect(exportSfx(project, events, effects, 10, 20)).toEqual([
      { file: "ding.wav", shared: true, start: 11 },
      { file: "buzz.wav", shared: true, start: 18 },
    ]);
    expect(exportSfx(project, events, effects, 0, 10)).toEqual([]);
  });

  it("measures again after a change that can move things in time, not after a move", () => {
    const c = clip({ user: {} });
    const measured = clip({ user: {}, times: { sig: timesSig(c), at: {} } });
    expect(staleClips([c])).toHaveLength(1);
    expect(staleClips([measured])).toHaveLength(0);
    expect(staleClips([{ ...measured, props: { _layout: { a: { dx: 1, dy: 0 } } } }])).toHaveLength(0);
    expect(staleClips([{ ...measured, durationSec: 12 }])).toHaveLength(1);
    expect(staleClips([clip()])).toHaveLength(0);
  });
});

describe("events file", () => {
  it("falls back to the built-in list only when there is no file", () => {
    expect(parseEvents("")).toBe(DEFAULT_EVENTS);
    expect(parseEvents("[]")).toEqual([]);
    expect(() => parseEvents("{}")).toThrow();
    expect(DEFAULT_EVENTS.every((e) => !e.auto)).toBe(true);
  });

  it("makes a key out of a name", () => {
    expect(eventKey("  Coin Drop! ")).toBe("coin-drop");
    expect(eventKey("¡!")).toBe("");
  });
});
