import { describe, expect, it, vi } from "vitest";

type MotionApi = typeof import("../src/index").Motion;

async function load(): Promise<MotionApi> {
  vi.resetModules();
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  (window as any).__motion = undefined;
  (window as any).__MOTION_CONFIG__ = { width: 1000, height: 1000, camera: false };
  return (await import("../src/index")).Motion;
}

describe("series of repeated items", () => {
  it("times every item of squares appearing, a counter, a pointer's stops and boxes greyed one by one", async () => {
    const Motion = await load();
    Motion.scene({
      duration: 10,
      props: {},
      setup: (ctx) => {
        const make = (css: string) => {
          const el = document.createElement("div");
          el.style.cssText = "position:absolute;" + css;
          ctx.root.appendChild(el);
          return el;
        };
        const row = make("left:0px;top:0px");
        const squares = Array.from({ length: 8 }, (_, i) => {
          const el = document.createElement("span");
          el.style.cssText = `position:absolute;left:${i * 100}px;top:0px;background-color:rgb(10,10,10)`;
          el.textContent = String(i);
          row.appendChild(el);
          return el;
        });
        const counter = make("left:500px;top:500px");
        const pointer = make("left:0px;top:700px");
        return { squares, counter, pointer };
      },
      render: (ctx, s) => {
        const t = ctx.t;
        s.squares.forEach((el, i) => {
          el.style.opacity = t >= 1 + i * 0.1 ? "1" : "0";
          el.style.backgroundColor = t >= 6 + i * 0.3 ? "rgb(90,90,90)" : "rgb(10,10,10)";
        });
        s.counter.textContent = String(t < 3 ? 0 : Math.min(5, 1 + Math.floor((t - 3) / 0.4)));
        // three stops: it slides for 0.2 s and then rests
        const stop = Math.floor(Math.max(0, t - 4) / 0.5);
        const within = Math.min(1, (Math.max(0, t - 4) % 0.5) / 0.2);
        s.pointer.style.left = 100 * Math.min(4, t < 4 ? 0 : stop + within) + "px";
      },
    });
    await new Promise((r) => setTimeout(r, 0));
    window.__motion!.seek(2);
    const before = document.getElementById("mo-root")!.innerHTML;
    const series = window.__motion!.series();
    const of = (kind: string) => series.filter((s) => s.kind === kind);

    const appear = of("appear")[0];
    expect(appear.items).toHaveLength(8);
    appear.items.forEach((item, i) => expect(Math.abs(item.t - (1 + i * 0.1))).toBeLessThan(0.04));
    expect(of("change")[0].items).toHaveLength(8);
    expect(of("count")[0].items.map((i) => i.text)).toEqual(["1", "2", "3", "4", "5"]);
    expect(of("step")[0].items.length).toBeGreaterThanOrEqual(3);
    expect(new Set(series.map((s) => s.id)).size).toBe(series.length);
    expect(window.__motion!.series()).toEqual(series);
    expect(document.getElementById("mo-root")!.innerHTML).toBe(before);
  });

  it("times pages that flip one after another in a component with a spaced name, and not an entrance", async () => {
    const Motion = await load();
    Motion.scene({
      duration: 6,
      props: {},
      setup: (ctx) => {
        const make = (parent: HTMLElement, css: string) => {
          const el = document.createElement("div");
          el.style.cssText = "position:absolute;" + css;
          parent.appendChild(el);
          return el;
        };
        const book = make(ctx.root, "left:0px;top:0px");
        const pages = Array.from({ length: 3 }, () => make(book, "width:200px;height:300px"));
        const word = make(ctx.root, "left:0px;top:500px;opacity:0");
        Motion.component(book, { name: "old book" });
        return { pages, word };
      },
      render: (ctx, s) => {
        const t = ctx.t;
        s.pages.forEach((el, i) => {
          el.style.transform = `rotateY(${-180 * Math.max(0, Math.min(1, (t - (2 + i * 0.42)) / 0.38))}deg)`;
        });
        const k = Math.max(0, Math.min(1, (t - 1) / 0.4));
        s.word.style.opacity = String(k);
        s.word.style.transform = `translateY(${40 * (1 - k)}px)`;
      },
    });
    await new Promise((r) => setTimeout(r, 0));
    const series = window.__motion!.series();
    const flips = series.filter((s) => s.kind === "flip");
    expect(flips).toHaveLength(1);
    expect(flips[0]).toMatchObject({ component: "old book", id: "old book.flip.1" });
    flips[0].items.forEach((item, i) => expect(Math.abs(item.t - (2 + i * 0.42))).toBeLessThan(0.05));
    expect(series.filter((s) => s.kind === "move")).toEqual([]);
  });
});
