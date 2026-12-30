import { describe, expect, it } from "vitest";
import { addColor, colorsIn, computedColorProblem, cssVar, removeColor, setColor, snapColors, toggleKindColor } from "../src/lib/palette";
import type { StyleTemplate } from "../src/lib/types";
import templateRaw from "../../style-templates/default_style.json?raw";

const template = JSON.parse(templateRaw) as StyleTemplate;
const clip = (script: string, body = "") => `<!doctype html><body>${body}<script>${script}</script></body>`;
const snap = (script: string, exempt?: Set<string>) => snapColors(clip(script), template, exempt);

describe("snapColors", () => {
  it("moves the colors real clips invented onto the palette", () => {
    const { html } = snap(`const props = { lacPlusColor: "#EC4899", crossColor: "#F0544F", inhibitorColor: "#FB7185", red: "#E53935" };`);
    // pink and danger are palette colors; the two other reds stay different from them and from each other
    const values = [...html.matchAll(/"(#[0-9A-F]{6})"/g)].map((m) => m[1]);
    expect(values[0]).toBe("#EC4899");
    expect(values[2]).toBe("#FB7185");
    expect(new Set(values).size).toBe(4);
    expect(values).not.toContain("#F0544F");
    expect(values).not.toContain("#E53935");
  });
  it("keeps what is already on the palette untouched", () => {
    const script = `const props = { a: "#3b82f6", b: "var(--accent)" }; el.style.color = "#22D3EE";`;
    expect(snap(script).html).toBe(clip(script));
  });
  it("reads css declarations, shorthands, rgb(), 0x numbers and color names", () => {
    const { html, changes } = snap(`el.style.cssText = "color:#FE0000;border:2px solid red"; el.style.border = "1px solid rgba(250,0,0,.5)"; mat({ color: 0xfd0000 });`);
    expect(html).not.toMatch(/FE0000|solid red|250,0,0|fd0000/i);
    expect(changes.length).toBeGreaterThan(0);
    expect(html).toMatch(/rgba\(\d+,\d+,\d+,0\.5\)/);
  });
  it("leaves shadows, selectors, ids and shown code alone", () => {
    const script = `const s = "0 4px 12px rgba(0,0,0,.45)"; q.querySelector("#bad"); const f = "url(#bee)"; const props = { code: "a { color: #123456; }" };`;
    expect(snapColors(clip(script, '<div id="add"></div>') + `<script>go("#add")</script>`, template).changes).toEqual([]);
  });
  it("gives every one of many categories its own color", () => {
    const ten = ["#ff0000", "#00ff00", "#0000ff", "#ffff00", "#ff00ff", "#00ffff", "#ff8000", "#8000ff", "#0080ff", "#80ff00", "#ff0080", "#00ff80", "#804000", "#408000", "#004080", "#800040", "#c06000", "#60c000"];
    const { html } = snap(`const props = { colors: [${ten.map((c) => `"${c}"`).join(",")}] };`);
    const out = [...html.matchAll(/"(#[0-9a-f]{6})"/gi)].map((m) => m[1].toUpperCase());
    expect(out).toHaveLength(ten.length);
    expect(new Set(out).size).toBe(ten.length);
  });
  it("does not touch colors the user named", () => {
    const exempt = colorsIn("make the dot #123456 please");
    expect(snap(`const c = "#123456";`, exempt).changes).toEqual([]);
  });
  it("flags colors built at run time", () => {
    expect(computedColorProblem("x = `hsl(${h}, 50%, 50%)`")).toBeTruthy();
    expect(computedColorProblem('x = "rgb(" + r + ",0,0)"')).toBeTruthy();
    expect(computedColorProblem("color: var(--accent)")).toBeNull();
  });
});

describe("editing a template", () => {
  it("changes a color everywhere the template repeats it", () => {
    const next = setColor(template, "accent", "#112233");
    expect(next.global.series![0]).toBe("#112233");
    expect(next.visuals!.terminal.promptColor).toBe("#112233");
    expect(next.visuals!.draw.contourTo).toBe("#112233");
    expect(template.global.palette.accent).toBe("#3B82F6");
  });
  it("adds a color under a free name and removes it from every list", () => {
    const { style, key } = addColor(template, "Soft red", "#AA0000", true);
    expect(key).toBe("softRed");
    expect(cssVar(key)).toBe("--soft-red");
    expect(addColor(style, "soft red", "#BB0000", true).key).toBe("softRed2");
    const gone = removeColor(toggleKindColor(style, "bar", key), key);
    expect(gone.global.palette.softRed).toBeUndefined();
    expect(gone.global.secondary).not.toContain("softRed");
    expect(gone.componentColors).toEqual({});
  });
});
