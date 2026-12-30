import { afterEach, describe, expect, it } from "vitest";
import { brandPlannerRule, brandScriptRule, setBrandAssets } from "../src/lib/brand";
import { buildClipDocument } from "../src/lib/clip";
import { clipSystemPrompt, normalizeDirector } from "../src/lib/prompts";
import style from "../../style-templates/default_style.json";

const cfg = { width: 100, height: 100, camera: false };
const prompt = () => clipSystemPrompt({ aspect: "16:9", camera: false, durationSec: 8, mode: "auto", style: style as never });
const plan = { clips: [{ title: "a", durationSec: 8, script: [{ at: 0, visual: "mascot", content: "wave" }] }] };

describe("brand artwork", () => {
  afterEach(() => setBrandAssets({}));

  it("says nothing without assets", () => {
    expect(prompt()).not.toContain("BRAND ARTWORK");
    expect(brandPlannerRule()).toBe("");
    expect(brandScriptRule()).toBe("");
    expect(JSON.stringify(normalizeDirector(plan))).not.toContain("mascot");
  });

  it("tells the models and lets the director pick the mascot", () => {
    setBrandAssets({ mascot: "<svg/>", team: "data:image/png;base64,AA" });
    expect(prompt()).toContain("Motion.visual.mascot");
    expect(prompt()).toContain('"team"');
    expect(brandPlannerRule()).toContain('"mascot"');
    expect(brandScriptRule()).toContain("mascot");
    expect(JSON.stringify(normalizeDirector(plan))).toContain("mascot");
  });

  it("does not promise a picture what only a rigged mascot can do", () => {
    setBrandAssets({ mascot: "data:image/webp;base64,AA" });
    expect(prompt()).toContain("square (h = w)");
    expect(prompt()).not.toContain('"blink"');
    expect(brandPlannerRule()).toContain("stick figure");
  });

  it("injects only what the clip refers to", () => {
    setBrandAssets({ mascot: "<svg>cat</svg>", team: "data:image/png;base64,TEAM" });
    const doc = (body: string) => buildClipDocument(`<html><head></head><body><script>${body}</script></body></html>`, cfg, "");
    expect(doc("Motion.scene({})")).not.toContain("assets");
    expect(doc("Motion.visual.mascot(root, {})")).toContain("cat");
    expect(doc("Motion.visual.mascot(root, {})")).not.toContain("TEAM");
    expect(doc('Motion.visual.image(root, { asset: "team" })')).toContain("TEAM");
  });
});
