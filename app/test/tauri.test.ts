import { describe, expect, it, vi } from "vitest";

const calls: [string, Record<string, unknown> | undefined][] = [];
vi.mock("@tauri-apps/api/core", () => ({
  invoke: async (command: string, args?: Record<string, unknown>) => {
    calls.push([command, args]);
    if (command === "video_transcribe") (args!.onEvent as { onmessage: (e: { value: number }) => void }).onmessage({ value: 0.5 });
    return `${command} done`;
  },
  convertFileSrc: (p: string) => p,
  Channel: class {
    onmessage = () => {};
  },
}));
vi.mock("@tauri-apps/api/webview", () => ({ getCurrentWebview: () => ({}) }));
vi.mock("@tauri-apps/plugin-dialog", () => ({ open: async () => null }));

const { api, videoTranscribe } = await import("../src/lib/tauri");

describe("backend calls of the video processor", () => {
  it("names the commands as the backend does", async () => {
    await api.brandAssets();
    await api.videoTranscribeCancel();
    expect(calls.map(([c]) => c)).toEqual(["brand_assets", "video_transcribe_cancel"]);
  });

  it("transcribes a video and reports the progress", async () => {
    const progress: number[] = [];
    await expect(videoTranscribe("p", "v.mp4", (v) => progress.push(v))).resolves.toBe("video_transcribe done");
    expect(calls.at(-1)![1]).toMatchObject({ project: "p", file: "v.mp4" });
    expect(progress).toEqual([0.5]);
  });
});
