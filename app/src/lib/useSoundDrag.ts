import { useStore } from "./store";

/** Where a dragged music track lands: the moment of the music lane under the pointer. */
export function dropOnMusicLane(x: number, y: number, itemId: string) {
  const lane = document.elementFromPoint(x, y)?.closest("[data-music-lane]") as HTMLElement | null;
  const zoom = Number(lane?.dataset.zoom);
  if (lane && zoom) useStore.getState().addMusic(itemId, Math.max(0, (x - lane.getBoundingClientRect().left) / zoom));
}

/** Where a dragged sound lands: the moment of the effects lane under the pointer. */
export function dropOnSoundLane(x: number, y: number, assetId: string) {
  const lane = document.elementFromPoint(x, y)?.closest("[data-sound-lane]") as HTMLElement | null;
  const zoom = Number(lane?.dataset.zoom);
  if (!lane || !zoom) return;
  const { project, addSound } = useStore.getState();
  const end = project?.clips.reduce((s, c) => s + c.durationSec, 0) ?? 0;
  addSound(Math.max(0, Math.min((x - lane.getBoundingClientRect().left) / zoom, end - 0.05)), assetId);
}

/** Makes a row of the library draggable onto its lane (music or effects): give the result to its `onPointerDown`. */
export function useSoundDrag(assetId: string) {
  const setLibraryDrag = useStore((s) => s.setLibraryDrag);
  return (e: React.PointerEvent) => {
    // its buttons stay buttons
    if (e.button !== 0 || (e.target as HTMLElement).closest("button")) return;
    const x0 = e.clientX;
    const y0 = e.clientY;
    let active = false;
    const cleanup = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("keydown", key);
      document.body.style.userSelect = "";
      setLibraryDrag(null);
    };
    const move = (ev: PointerEvent) => {
      if (!active && Math.hypot(ev.clientX - x0, ev.clientY - y0) < 5) return;
      if (!active) document.body.style.userSelect = "none";
      active = true;
      setLibraryDrag({ itemId: assetId, x: ev.clientX, y: ev.clientY });
    };
    const up = (ev: PointerEvent) => {
      cleanup();
      if (!active) return;
      const { project, sharedEffects } = useStore.getState();
      const music = [...(project?.library ?? []), ...sharedEffects].some((i) => i.id === assetId && i.kind === "music");
      (music ? dropOnMusicLane : dropOnSoundLane)(ev.clientX, ev.clientY, assetId);
    };
    const key = (ev: KeyboardEvent) => ev.key === "Escape" && cleanup();
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("keydown", key);
  };
}
