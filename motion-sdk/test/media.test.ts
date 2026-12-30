import { describe, expect, it } from "vitest";
import { finalizeComponents, listComponents, nudge, registerMedia, resetComponents, setMediaBase } from "../src/components";
import { mediaLayer, toMedia } from "../src/media";

const item = { id: "media-1", name: "cat", kind: "image", src: "a.png", x: 100, y: 50, w: 400, h: 200, fit: "cover", position: "0% 50%", overflow: "hidden", at: 1, until: 3 };

function scene(order: unknown = null) {
  document.body.innerHTML = "";
  const root = document.createElement("div");
  document.body.appendChild(root);
  resetComponents(root, null, 1920, 1080, null, null, order);
  const layer = mediaLayer(() => {});
  const list = toMedia([item]);
  const box = layer.box(list[0]);
  root.appendChild(box);
  registerMedia(box, list[0]);
  finalizeComponents();
  return { root, layer, list, box };
}

describe("media", () => {
  it("sanitises the list", () => {
    expect(toMedia("x")).toEqual([]);
    const [m] = toMedia([{ id: "a", fit: "evil", position: "url(x)", w: -5, at: -2 }, { id: "a" }, {}]);
    expect(m).toMatchObject({ fit: "contain", position: "50% 50%", w: 1, at: 0, overflow: "hidden" });
    expect(toMedia([{ id: "a" }, { id: "a" }])).toHaveLength(1);
  });

  it("is a component with its own id, box and look", () => {
    const { box } = scene();
    const [c] = listComponents();
    expect(c).toMatchObject({ id: "media-1", type: "media", name: "cat", movable: true });
    expect(c.caps).toContain("radius");
    expect(box.style.zIndex).toBe("2000");
    const img = box.querySelector("img")!;
    expect(img.style.objectFit).toBe("cover");
    expect(img.style.objectPosition).toBe("0% 50%");
  });

  it("follows the layer order", () => {
    const { box } = scene(["media-1", "other"]);
    expect(box.style.zIndex).toBe("3001");
  });

  it("can be moved, and placed again when its box changes", () => {
    const { box } = scene();
    nudge("media-1", { dx: 10, dy: 5 });
    expect(box.style.translate).toBe("10px 5px");
    setMediaBase("media-1", { x: 0, y: 0, w: 800, h: 400 });
    nudge("media-1", { scale: 2 });
    expect(box.style.scale).toBe("2");
  });

  it("shows only inside its time", () => {
    const { layer, list, box } = scene();
    layer.seek(list, 0.5, 10, true);
    expect(box.style.visibility).toBe("hidden");
    layer.seek(list, 2, 10, true);
    expect(box.style.visibility).toBe("");
    layer.seek(list, 3, 10, true);
    expect(box.style.visibility).toBe("hidden");
  });
});
