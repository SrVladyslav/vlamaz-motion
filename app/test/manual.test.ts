import { describe, expect, it, vi } from "vitest";
import { bannedOverlaps, banRects, MIN_BAN, moveArea, resizeArea } from "../src/lib/banned";
import { hydrateProject } from "../src/lib/persist";
import { MAX_RETRIES, runClipPipeline, type PipelineDeps } from "../src/lib/pipeline";
import { clipSystemPrompt, directorUserPrompt, fitDurations, generateUserPrompt, manualUserPrompt, normalizeManual } from "../src/lib/prompts";
import type { ComponentInfo, StyleTemplate } from "../src/lib/types";

const style = { id: "s", name: "S", global: { palette: {}, radius: {}, font: { heading: "Rubik", body: "Poppins" } } } as unknown as StyleTemplate;
const CODE = "class ListNode:\n    def __init__(self, x):\n        self.val = x";

describe("manual script agent", () => {
  const reply = {
    clips: [
      {
        title: "Cycle",
        source: "[0-6s] the class",
        durationSec: 40,
        script: [
          { from: 6, to: 12, visual: "linked list", content: "Five nodes" },
          { from: 0, to: 6, visual: "code", content: `\n${CODE}\n`, note: "typed" },
          { from: 1, to: 2, visual: "text", content: "  " },
        ],
      },
      { title: "empty", script: [] },
    ],
  };

  it("writes a timed script, keeps code indentation and turns unknown visuals into custom figures", () => {
    const [clip, ...rest] = normalizeManual(reply);
    expect(rest).toEqual([]);
    expect(clip.speech).toBe("[0-6s] the class");
    expect(clip.durationSec).toBe(40);
    expect(clip.idea).toBe("1. [0s-6s] code: (typed)\n   class ListNode:\n       def __init__(self, x):\n           self.val = x\n2. [6s-12s] custom - Five nodes");
  });

  it("falls back to the whole script as the source and the last time as the length", () => {
    const [clip] = normalizeManual({ clips: [{ script: [{ from: 0, to: 9, visual: "text", content: "x" }] }] }, "my script");
    expect(clip).toMatchObject({ speech: "my script", durationSec: 9, title: "Clip 1" });
    expect(normalizeManual(null)).toEqual([]);
  });

  it("sends the user's script, and the boundaries", () => {
    const p = manualUserPrompt("MY LINES", { aspect: "16:9", camera: false, style, banned: [{ x: 0, y: 0, w: 100, h: 50 }], single: true, current: "old script" });
    for (const part of ["CANVAS: 1920x1080", "MY LINES", "BANNED AREAS", "100x50", "exactly ONE clip", "old script"]) expect(p).toContain(part);
  });

  it("the clip generator gets the script and the user's own words", () => {
    const p = generateUserPrompt("manual", CODE, "1. [0s-6s] code");
    expect(p).toContain("ANIMATION SCRIPT:\n1. [0s-6s] code");
    expect(p).toContain(`SOURCE SCRIPT`);
    expect(p).toContain(CODE);
    expect(clipSystemPrompt({ aspect: "16:9", camera: false, durationSec: 8, mode: "manual", style })).toContain("MODE: SCRIPT");
  });
});

describe("auto mode", () => {
  it("asks the director for a total length, and only then", () => {
    expect(directorUserPrompt("x", { aspect: "16:9", camera: false, totalSec: 15 })).toContain("all clips together must last 15 seconds");
    expect(directorUserPrompt("x", { aspect: "16:9", camera: false })).not.toContain("LENGTH");
  });

  it("scales the clips to add up to the total", () => {
    const clips = [10, 10, 10].map((durationSec) => ({ title: "", speech: "", idea: "", durationSec }));
    const out = fitDurations(clips, 15);
    expect(out.map((c) => c.durationSec)).toEqual([5, 5, 5]);
    expect(fitDurations(clips, 20).reduce((n, c) => n + c.durationSec, 0)).toBeCloseTo(20);
  });

  it("an old declarative clip is an auto clip", () => {
    const p = hydrateProject(JSON.stringify({ library: [], clips: [{ promptMode: "declarative", current: -1 }, { promptMode: "manual", current: -1 }] }));
    expect(p.clips.map((c) => c.promptMode)).toEqual(["auto", "manual"]);
  });
});

describe("banned areas", () => {
  const area = { id: "a", x: 0.5, y: 0.5, w: 0.25, h: 0.25 };

  it("stays on the canvas when moved and never collapses when resized", () => {
    expect(moveArea(area, 1, -1)).toMatchObject({ x: 0.75, y: 0, w: 0.25, h: 0.25 });
    expect(resizeArea(area, "w", -2, 0)).toMatchObject({ x: 0, w: 0.75, y: 0.5, h: 0.25 });
    const tiny = resizeArea(area, "se", -2, -2);
    expect(tiny.w).toBeCloseTo(MIN_BAN);
    expect(tiny.h).toBeCloseTo(MIN_BAN);
  });

  it("is told to the clip generator in canvas px", () => {
    const rects = banRects([area], "16:9");
    expect(rects).toEqual([{ x: 960, y: 540, w: 480, h: 270 }]);
    expect(clipSystemPrompt({ aspect: "16:9", camera: false, durationSec: 8, mode: "auto", style, banned: rects })).toContain("x=960, y=540, 480x270 px");
    expect(clipSystemPrompt({ aspect: "16:9", camera: false, durationSec: 8, mode: "auto", style })).not.toContain("BANNED");
  });

  it("finds components and camera keyframes on an area, judging a figure by its parts", () => {
    const at = (id: string, x: number, extra: Partial<ComponentInfo> = {}) => ({ id, name: id, type: "text", rect: { x, y: 0, w: 100, h: 100 }, ...extra }) as ComponentInfo;
    const areas = [{ x: 500, y: 0, w: 200, h: 200 }];
    const out = bannedOverlaps(
      [at("clear", 0), at("touching", 400), at("on it", 550), at("on it", 550), at("figure", 550, { members: ["p"] }), at("arrow", 550, { type: "link" })],
      [{ p: 0, x: 600, y: 100, w: 100, h: 100 }],
      areas,
    );
    expect(out).toHaveLength(2);
    expect(out[0]).toContain('"on it"');
    expect(out[1]).toContain("camera keyframe at p=0");
  });
});

describe("soft errors in the pipeline", () => {
  const html = "```html\n<!doctype html><script>Motion.scene({ props: { t: 1 } });</script>\n```";
  const info = { duration: 5, props: { t: 1 }, camera: null };
  const run = (validate: PipelineDeps["validate"]) => {
    const call = vi.fn(async () => html);
    return { call, result: runClipPipeline({ system: "s", prompt: "p" }, { call, validate, onStatus: () => {} }) };
  };

  it("retries, then accepts the clip and says what is wrong", async () => {
    const { call, result } = run(async () => ({ errors: [], warnings: ["on a banned area"], info }));
    await expect(result).resolves.toMatchObject({ warnings: ["on a banned area"] });
    expect(call).toHaveBeenCalledTimes(MAX_RETRIES + 1);
  });

  it("stops at the first clean attempt", async () => {
    let n = 0;
    const { call, result } = run(async () => ({ errors: [], warnings: n++ ? [] : ["bad"], info }));
    await expect(result).resolves.toMatchObject({ warnings: [], attempts: 2 });
    expect(call).toHaveBeenCalledTimes(2);
  });

  it("keeps a usable clip when the later attempts break", async () => {
    let n = 0;
    const { result } = run(async () => (n++ ? { errors: ["boom"] } : { errors: [], warnings: ["bad"], info }));
    await expect(result).resolves.toMatchObject({ warnings: ["bad"] });
  });
});
