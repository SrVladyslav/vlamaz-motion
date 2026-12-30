import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@tauri-apps/api/core", () => ({ invoke: async () => null, convertFileSrc: (p: string) => p, Channel: class {} }));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({ onDragDropEvent: async () => () => {} }) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: async () => null }));
const renderStem = vi.fn(async () => ({ l: new Float32Array(48000), r: new Float32Array(48000) }));
vi.mock("../src/lib/sound/stem", () => ({ renderStem, stemKey: () => "key" }));

const starts: number[] = [];
let stops = 0;
vi.stubGlobal(
  "AudioContext",
  class {
    currentTime = 0;
    destination = {};
    resume = async () => {};
    createBuffer(_channels: number, length: number) {
      return { duration: length / 48000, getChannelData: () => new Float32Array(length) };
    }
    createBufferSource() {
      return { buffer: null, connect: () => {}, disconnect: () => {}, start: (_when: number, offset: number) => void starts.push(offset), stop: () => void stops++ };
    }
  },
);

const { useStore } = await import("../src/lib/store");
const { useSoundDrag } = await import("../src/lib/useSoundDrag");
const { useProjectSound } = await import("../src/lib/useProjectSound");
const { useSoundStem } = await import("../src/lib/useSoundStem");
const { newDesign } = await import("../src/lib/sound/design");

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const project = (more: object = {}) => ({ id: "p", styleId: "t", cameraEnabled: false, library: [], clips: [{ id: "c1", durationSec: 10, versions: [], current: -1, props: null }], ...more }) as never;

let root: Root;
/** Runs a hook inside a component and keeps what it returned last. */
function mount<T>(hook: () => T): { value: T } {
  const result = {} as { value: T };
  const Probe = () => {
    result.value = hook();
    return null;
  };
  act(() => root.render(createElement(Probe)));
  return result;
}

beforeEach(() => {
  root = createRoot(document.createElement("div"));
  useStore.setState({ project: null, events: [], sharedEffects: [], styles: [], playing: false, playhead: 0 });
  starts.length = 0;
  stops = 0;
  renderStem.mockClear();
});
afterEach(() => act(() => root.unmount()));

describe("dragging a sound onto the effects lane", () => {
  const addSound = vi.fn();
  const setLibraryDrag = vi.fn();
  const fire = (type: string, x: number) => window.dispatchEvent(new MouseEvent(type, { clientX: x, clientY: 0 }));
  let lane: HTMLElement;

  beforeEach(() => {
    addSound.mockClear();
    setLibraryDrag.mockClear();
    useStore.setState({ project: project(), addSound, setLibraryDrag });
    lane = document.createElement("div");
    lane.dataset.soundLane = "";
    lane.dataset.zoom = "20";
    lane.getBoundingClientRect = () => ({ left: 100 }) as DOMRect;
    document.elementFromPoint = () => lane;
  });

  const press = (more: object = {}) => {
    const down = mount(() => useSoundDrag("bell"));
    down.value({ button: 0, clientX: 0, clientY: 0, target: document.createElement("div"), ...more } as never);
  };

  it("adds it at the moment under the pointer, kept inside the timeline", () => {
    press();
    fire("pointermove", 200);
    fire("pointerup", 200);
    expect(addSound).toHaveBeenLastCalledWith(5, "bell");
    press();
    fire("pointermove", 900);
    fire("pointerup", 900);
    expect(addSound).toHaveBeenLastCalledWith(9.95, "bell");
  });

  it("does nothing for a click, a right button or a button of the row", () => {
    press();
    fire("pointermove", 3);
    fire("pointerup", 3);
    press({ button: 2 });
    press({ target: document.createElement("button") });
    fire("pointermove", 200);
    fire("pointerup", 200);
    expect(addSound).not.toHaveBeenCalled();
  });

  it("is cancelled by Escape", () => {
    press();
    fire("pointermove", 200);
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    fire("pointerup", 200);
    expect(addSound).not.toHaveBeenCalled();
    expect(setLibraryDrag).toHaveBeenLastCalledWith(null);
  });

  it("ignores a drop outside the lane", () => {
    document.elementFromPoint = () => document.body;
    press();
    fire("pointermove", 200);
    fire("pointerup", 200);
    expect(addSound).not.toHaveBeenCalled();
  });
});

describe("the sound plan shown in the views", () => {
  it("is null without a project, and with sound design off and no component sounds", () => {
    expect(mount(useProjectSound).value).toBeNull();
    act(() => useStore.setState({ project: project() }));
    expect(mount(useProjectSound).value).toBeNull();
  });

  it("is the whole plan when sound design is on", () => {
    const manual = [{ id: "m", clipId: "c1", local: 1, assetId: "synth:appear" }];
    useStore.setState({ project: project({ soundDesign: { ...newDesign(), manual } }) });
    expect(mount(useProjectSound).value?.cues.map((c) => c.source)).toEqual(["manual"]);
  });
});

describe("the effects track with the preview", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("renders nothing while sound design is off", async () => {
    useStore.setState({ project: project() });
    mount(useSoundStem);
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(renderStem).not.toHaveBeenCalled();
  });

  it("starts at the playhead once rendered, and stops with the preview", async () => {
    useStore.setState({ project: project({ soundDesign: newDesign() }), playing: true, playhead: 0.25 });
    mount(useSoundStem);
    expect(renderStem).not.toHaveBeenCalled();
    await act(() => vi.advanceTimersByTimeAsync(200));
    expect(starts).toEqual([0.25]);
    act(() => useStore.setState({ playing: false }));
    expect(stops).toBe(1);
  });
});
