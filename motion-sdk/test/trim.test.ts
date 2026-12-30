import { describe, expect, it, vi } from "vitest";

/** The clip of a video cut in two shows its part of the same animation. */
async function frames(config: Record<string, unknown>, at: number[]): Promise<string[]> {
  vi.resetModules();
  document.head.innerHTML = "";
  document.body.innerHTML = "";
  (window as any).__motion = undefined;
  (window as any).__MOTION_CONFIG__ = { width: 1920, height: 1080, camera: true, ...config };
  const { Motion } = await import("../src/index");
  Motion.scene({
    duration: 10,
    props: {},
    camera: [
      { p: 0, x: 100, y: 100, w: 400, h: 400 },
      { p: 1, x: 900, y: 500, w: 400, h: 400 },
    ],
    render(ctx: any) {
      ctx.root.querySelector("#label")?.remove();
      const el = document.createElement("div");
      el.id = "label";
      el.textContent = `${ctx.t.toFixed(3)} ${ctx.p.toFixed(3)} ${ctx.duration}`;
      ctx.root.appendChild(el);
    },
  });
  await new Promise((r) => setTimeout(r, 0));
  const handle = (window as any).__motion;
  return at.map((t) => {
    handle.seek(t);
    return `${document.getElementById("label")!.textContent} @${JSON.stringify(handle.cameraAt(t))}`;
  });
}

describe("a cut clip", () => {
  it("draws at t what the whole clip drew at from + t", async () => {
    const whole = await frames({ duration: 10 }, [4, 5.5, 10]);
    const right = await frames({ duration: 6, trim: { from: 4, of: 10 } }, [0, 1.5, 6]);
    expect(right).toEqual(whole);
  });
  it("holds the last frame when stretched past the end of the animation", async () => {
    const [end, past] = await frames({ duration: 8, trim: { from: 4, of: 10 } }, [6, 8]);
    expect(past.split(" @")[0]).toBe(end.split(" @")[0]);
  });
});
