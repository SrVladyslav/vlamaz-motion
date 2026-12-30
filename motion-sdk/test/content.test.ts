import { describe, expect, it, vi } from "vitest";
import { declarations, normColor } from "../src/content";

type MotionApi = typeof import("../src/index").Motion;

async function load(props: Record<string, unknown>): Promise<MotionApi> {
  vi.resetModules();
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  (window as any).__motion = undefined;
  (window as any).__MOTION_CONFIG__ = { width: 1920, height: 1080, camera: false, props };
  return (await import("../src/index")).Motion;
}

const tick = () => new Promise((r) => setTimeout(r, 0));
const el = (id: string) => document.querySelector(`[data-mo-c="${id}"]`) as HTMLElement;
const info = (id: string) => window.__motion!.components().find((c) => c.id === id)!;

/** A figure the clip draws itself, the case with no visual behind it. */
async function figure(style?: Record<string, unknown>) {
  const Motion = await load(style ? { _style: { card: style } } : {});
  Motion.scene({
    duration: 4,
    props: {},
    setup: (ctx) => {
      const card = document.createElement("div");
      card.style.cssText = "position:absolute;left:10px;top:10px;width:400px;height:200px;";
      card.innerHTML = `<div style="border:var(--stroke) solid #ff0000;background:var(--surface);color:#00ff00">Alpha</div><div style="color:var(--accent)">Beta <span class="mo-hl">gamma</span></div>`;
      ctx.root.appendChild(card);
      return Motion.component(card, { name: "card" });
    },
    render: () => {},
  });
  await tick();
}

describe("color helpers", () => {
  it("spells one color one way", () => {
    expect(normColor("#F00")).toBe("#ff0000");
    expect(normColor("rgb(255, 0, 0)")).toBe("#ff0000");
    expect(normColor("var( --accent )")).toBe("var(--accent)");
  });
  it("splits declarations without breaking functions", () => {
    expect(declarations("a: url('x;y'); color: rgb(1, 2, 3);")).toEqual([["a", "url('x;y')"], ["color", "rgb(1, 2, 3)"]]);
  });
});

describe("texts, colors and borders of a custom figure", () => {
  it("lists every text and color", async () => {
    await figure();
    const c = info("card");
    expect(c.texts!.map((t) => t.value)).toEqual(["Alpha", "Beta ", "gamma"]);
    expect(c.colors!.map((x) => x.from)).toEqual(expect.arrayContaining(["#ff0000", "#00ff00", "var(--surface)", "var(--accent)"]));
  });

  it("replaces texts and colors, stably over renders, and still lists the originals", async () => {
    // a swap: replacing twice would undo it
    await figure({ texts: { "0": "Omega" }, colors: { "#ff0000": "#00ff00", "#00ff00": "#0000ff", "var(--accent)": "#123456" } });
    window.__motion!.seek(1);
    window.__motion!.seek(2);
    const box = el("card").firstElementChild as HTMLElement;
    expect(box.textContent).toBe("Omega");
    expect(box.getAttribute("style")).toContain("solid #00ff00");
    expect(box.style.color).toContain("rgb(0, 0, 255)");
    expect((el("card").querySelector(".mo-hl") as HTMLElement).style.color).toContain("rgb(18, 52, 86)");
    const c = info("card");
    expect(c.texts![0]).toEqual({ key: "0", original: "Alpha", value: "Omega" });
    expect(c.colors).toContainEqual({ from: "#ff0000", value: "#00ff00" });
    expect(c.colors).toContainEqual({ from: "#00ff00", value: "#0000ff" });
  });

  it("changes the borders that are there, not the wrapper's", async () => {
    await figure({ borderWidth: 9, borderStyle: "dashed", borderColor: "#0000ff" });
    window.__motion!.seek(1);
    const box = el("card").firstElementChild as HTMLElement;
    expect(box.style.borderTopWidth).toBe("9px");
    expect(box.style.borderTopStyle).toBe("dashed");
    expect(el("card").style.borderTopWidth).toBe("");
  });

  it("can change one side only", async () => {
    await figure({ borderWidth: 9, borderSide: "left" });
    const box = el("card").firstElementChild as HTMLElement;
    expect(box.style.borderLeftWidth).toBe("9px");
    expect(box.style.borderTopWidth).not.toBe("9px");
  });

  it("drops hostile values", async () => {
    await figure({ colors: { "#ff0000": "url(x)" }, texts: { nope: "x" }, borderStyle: "url(x)", data: 4 });
    expect(info("card").style).toEqual({});
  });
});

describe("visual data", () => {
  it("rebuilds a table and a bar chart from the edited data", async () => {
    const Motion = await load({ _style: { t: { data: { rows: [["x", "9"]], columns: ["K", "V"] } }, b: { data: { values: [3, 4, 5], labels: ["a", "b", "c"] }, colors: { "var(--muted)": "#ff0000" } } } });
    Motion.scene({
      duration: 4,
      props: {},
      setup: (ctx) => ({
        t: Motion.visual.table(ctx.root, { name: "t", x: 0, y: 0, w: 400, columns: ["A", "B"], rows: [["1", "2"]] }),
        b: Motion.visual.bar(ctx.root, { name: "b", x: 0, y: 300, w: 600, h: 300, labels: ["z"], values: [1] }),
      }),
      render: (_c, s) => (s.t.update(1), s.b.update(1)),
    });
    await tick();
    expect(el("t").textContent).toBe("KVx9");
    expect(el("b").querySelectorAll("rect")).toHaveLength(3);
    expect(el("b").querySelector('text[fill="#ff0000"]')).not.toBeNull();
    const rows = info("t").fields!.find((x) => x.key === "rows")!;
    expect(rows.value).toEqual([["x", "9"]]);
    expect(info("b").colors).toContainEqual({ from: "var(--muted)", value: "#ff0000" });
  });

  it("reports the clip's own values, strings in record lists included", async () => {
    const Motion = await load({});
    Motion.scene({
      duration: 4,
      props: {},
      setup: (ctx) => Motion.visual.flow(ctx.root, { name: "f", x: 0, y: 0, w: 900, h: 200, nodes: ["One", "Two"] }),
      render: (_c, v) => v.update(1),
    });
    await tick();
    expect(info("f").fields!.find((x) => x.key === "nodes")!.value).toEqual([{ label: "One" }, { label: "Two" }]);
  });
});
