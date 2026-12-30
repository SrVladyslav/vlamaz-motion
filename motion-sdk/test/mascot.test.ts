import { describe, expect, it, vi } from "vitest";

const SVG = `<svg viewBox="0 0 10 10" onload="x()"><script>x()</script>
<g data-layer="paw" data-pivot="2 3"/><g data-layer="mouth-open" display="none"/><g data-layer="mouth-closed"/></svg>`;

async function load(assets?: Record<string, string>) {
  vi.resetModules();
  document.body.innerHTML = "";
  (window as any).__MOTION_CONFIG__ = { width: 1920, height: 1080, camera: false, assets };
  return import("../src/mascot");
}
const at = (root: Element, name: string) => root.querySelector(`[data-layer="${name}"]`)!;

describe("mascot", () => {
  it("moves the paw and opens the mouth as a pure function of time", async () => {
    const { mascot } = await load({ mascot: SVG });
    const m = mascot(document.body, { x: 0, y: 0, w: 100, action: "talk" });
    m.update(1, 0.11);
    expect(at(m.el, "mouth-open").getAttribute("display")).toBe("inline");
    const first = m.el.innerHTML;
    m.update(1, 0.9);
    m.update(1, 0.11);
    expect(m.el.innerHTML).toBe(first);

    const w = mascot(document.body, { x: 0, y: 0, w: 100, action: "wave" });
    w.update(1, 0.2);
    expect(at(w.el, "paw").getAttribute("transform")).toMatch(/^rotate\(\S+ 2 3\)$/);
  });

  it("moves a still picture as a pure function of time", async () => {
    const { mascot } = await load({ mascot: "data:image/webp;base64,AA" });
    const m = mascot(document.body, { x: 0, y: 0, w: 100, action: "wave" });
    m.update(1, 0.2);
    const first = m.el.style.transform;
    expect(first).toContain("rotate(");
    m.update(1, 0.9);
    expect(m.el.style.transform).not.toBe(first);
    m.update(1, 0.2);
    expect(m.el.style.transform).toBe(first);
  });

  it("drops what would run", async () => {
    const { mascot } = await load({ mascot: SVG });
    const m = mascot(document.body, { x: 0, y: 0, w: 100 });
    expect(m.el.querySelector("script")).toBeNull();
    expect(m.el.querySelector("svg")!.hasAttribute("onload")).toBe(false);
  });

  it("draws nothing without the asset", async () => {
    const { mascot, image } = await load();
    const m = mascot(document.body, { x: 0, y: 0, w: 100, action: "wave" });
    m.update(1, 1);
    expect(m.el.childElementCount).toBe(0);
    expect(image(document.body, { x: 0, y: 0, w: 10, asset: "toString" }).el.childElementCount).toBe(0);
  });
});
