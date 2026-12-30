import { AudioLines, Camera, Loader2, Trash2, WandSparkles, X } from "lucide-react";
import { useCallback, useState } from "react";
import { ContextMenu, type MenuItem } from "@/components/ui/context-menu";
import { useT } from "@/i18n";
import { uid } from "@/lib/persist";
import { anchorTimes, barTimes, dragTimes, edgeTimes, isDraft, snapPoints } from "@/lib/ranges";
import { useStore } from "@/lib/store";
import { totalDuration } from "@/lib/timeline";
import type { RangeBar } from "@/lib/types";
import { cn } from "@/lib/utils";

/**
 * Drags on the clip row, from `at` (timeline seconds under the pointer): draws a new bar, or with `handle` moves one
 * edge of a bar. The player follows the dragged edge; Esc puts things back. A press that does not move is a click.
 */
export function startRangeDrag(e: React.PointerEvent, opts: { zoom: number; at: number; handle?: { bar: RangeBar; edge: "start" | "end" }; onClick?: () => void }) {
  if (e.button !== 0) return;
  e.stopPropagation();
  const first = useStore.getState();
  const before = first.project!.ranges ?? [];
  const { playhead, selectedRangeId } = first;
  const { handle } = opts;
  const x0 = e.clientX;
  const id = handle?.bar.id ?? uid("rng");
  let active = false;

  /** The release after a drag is not a click on whatever lies under it. */
  const swallowClick = () => {
    const stop = (c: MouseEvent) => c.stopPropagation();
    window.addEventListener("click", stop, true);
    setTimeout(() => window.removeEventListener("click", stop, true), 0);
  };
  const move = (ev: PointerEvent) => {
    const dx = ev.clientX - x0;
    if (!active && Math.abs(dx) < (handle ? 3 : 5)) return;
    const st = useStore.getState();
    if (!active) {
      active = true;
      document.body.style.userSelect = "none";
      st.setPlaying(false);
      useStore.setState({ rangeDragging: true });
    }
    const { clips, fps } = st.project!;
    const total = totalDuration(clips);
    // a new bar replaces the one nothing was applied to
    const others = before.filter((b) => b.id !== id && (handle || !isDraft(b)));
    const pointer = opts.at + dx / opts.zoom;
    const points = snapPoints(clips, others);
    const from = handle && barTimes(clips, handle.bar);
    if (handle && !from) return;
    const times = handle ? edgeTimes(from!, handle.edge, pointer, points, total) : dragTimes(opts.at, pointer, points, total);
    const anchor = anchorTimes(clips, times);
    if (!anchor) return;
    const bar: RangeBar = { ...(handle?.bar ?? { id }), ...anchor };
    st.setRanges(handle ? before.map((b) => (b.id === id ? bar : b)) : [...others, bar]);
    st.selectRange(id);
    const edge = handle?.edge ?? (pointer < opts.at ? "start" : "end");
    // the last frame of the range, not the first one after it (which may be the next clip's)
    st.setPlayhead(edge === "start" ? times.start : times.end - 1 / fps);
  };
  const cleanup = () => {
    window.removeEventListener("pointermove", move);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", cancel);
    window.removeEventListener("keydown", key, true);
    document.body.style.userSelect = "";
    useStore.setState({ rangeDragging: false });
  };
  const up = () => {
    cleanup();
    if (!active) return opts.onClick?.();
    swallowClick();
    // one undo step for the whole drag (a bar nothing was applied to is not worth one)
    if (handle && !isDraft(handle.bar)) {
      const st = useStore.getState();
      const after = st.project!.ranges!;
      st.setRanges(before);
      st.commit();
      st.setRanges(after);
    }
  };
  const cancel = () => {
    cleanup();
    if (!active) return;
    const st = useStore.getState();
    st.setRanges(before);
    st.selectRange(selectedRangeId);
    st.setPlayhead(playhead);
  };
  const key = (ev: KeyboardEvent) => {
    if (ev.key !== "Escape") return;
    cancel();
    window.addEventListener("pointerup", swallowClick, { once: true });
  };
  window.addEventListener("pointermove", move);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", cancel);
  window.addEventListener("keydown", key, true);
}

/** The range bars over the clips: a handle at each end, and a see-through area whose right click changes what is under it. */
export function RangeBars({ zoom }: { zoom: number }) {
  const t = useT();
  const clips = useStore((s) => s.project!.clips);
  const bars = useStore((s) => s.project!.ranges);
  const regions = useStore((s) => s.project!.soundDesign?.regions);
  const selected = useStore((s) => s.selectedRangeId);
  const animBusy = useStore((s) => s.animBusyId);
  const regionBusy = useStore((s) => s.regionBusyId);
  const addingEffects = useStore((s) => s.addingEffects);
  const [menu, setMenu] = useState<{ x: number; y: number; id: string } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const { selectRange, select, setPlayhead, openRangeDialog, removeRange, cancelRange } = useStore.getState();

  const working = !!animBusy || !!regionBusy;
  const items: MenuItem[] = !menu
    ? []
    : [
        { label: t("range.audio"), icon: <AudioLines className="size-3.5" />, disabled: working || addingEffects, hint: t("range.busy"), onSelect: () => openRangeDialog({ id: menu.id, kind: "audio" }) },
        { label: t("range.anim"), icon: <WandSparkles className="size-3.5" />, disabled: working, hint: t("range.busy"), onSelect: () => openRangeDialog({ id: menu.id, kind: "anim" }) },
        { label: t("range.camera"), icon: <Camera className="size-3.5" />, disabled: working, hint: t("range.busy"), onSelect: () => openRangeDialog({ id: menu.id, kind: "camera" }) },
        { label: t("range.delete"), icon: <Trash2 className="size-3.5" />, onSelect: () => removeRange(menu.id) },
      ];

  return (
    <>
      {bars?.map((bar) => {
        const times = barTimes(clips, bar);
        if (!times) return null;
        const audio = regions?.find((r) => r.id === bar.audioId);
        const busy = animBusy === bar.id || (!!bar.audioId && regionBusy === bar.audioId);
        const on = selected === bar.id;
        const label = [bar.prompt, audio?.prompt].filter(Boolean).join(" · ");
        const at = (clientX: number, el: Element) => times.start + (clientX - el.getBoundingClientRect().left) / zoom;
        return (
          <div key={bar.id} data-range className="pointer-events-none absolute top-8 h-[78px]" style={{ left: times.start * zoom, width: (times.end - times.start) * zoom }}>
            <div
              title={label || t("range.hint")}
              className={cn("pointer-events-auto absolute inset-0 z-[5] cursor-pointer border-y border-cyan/70", on ? "bg-cyan/30" : "bg-cyan/15 hover:bg-cyan/25")}
              onPointerDown={(e) => {
                const start = at(e.clientX, e.currentTarget);
                startRangeDrag(e, {
                  zoom,
                  at: start,
                  onClick: () => {
                    select(bar.clipId);
                    selectRange(bar.id);
                    setPlayhead(start);
                  },
                });
              }}
              onContextMenu={(e) => {
                e.preventDefault();
                selectRange(bar.id);
                setMenu({ x: e.clientX, y: e.clientY, id: bar.id });
              }}
            />
            {(busy || !!label) && (
              <div className="pointer-events-none absolute inset-x-2 top-1/2 z-[6] flex -translate-y-1/2 justify-center">
                <span className="flex max-w-full items-center gap-1 overflow-hidden rounded bg-cyan px-1.5 py-0.5 text-[9px] font-semibold leading-none text-background">
                  {busy && <Loader2 className="size-2.5 shrink-0 animate-spin" />}
                  {bar.prompt && <WandSparkles className="size-2.5 shrink-0" />}
                  {bar.audioId && <AudioLines className="size-2.5 shrink-0" />}
                  <span className="truncate">{label}</span>
                  {busy && (
                    <button type="button" aria-label={t("common.cancel")} title={t("common.cancel")} className="pointer-events-auto shrink-0" onPointerDown={(e) => e.stopPropagation()} onClick={cancelRange}>
                      <X className="size-2.5" />
                    </button>
                  )}
                </span>
              </div>
            )}
            {(["start", "end"] as const).map((edge) => (
              <span
                key={edge}
                data-range-edge={edge}
                className={cn("absolute inset-y-0 z-[7] flex w-2 items-center justify-center bg-cyan", edge === "start" ? "left-0 rounded-l" : "right-0 rounded-r", busy ? "opacity-50" : "pointer-events-auto cursor-ew-resize hover:brightness-125")}
                onPointerDown={(e) => startRangeDrag(e, { zoom, at: times[edge], handle: { bar, edge } })}
                onContextMenu={(e) => {
                  e.preventDefault();
                  selectRange(bar.id);
                  setMenu({ x: e.clientX, y: e.clientY, id: bar.id });
                }}
              >
                <span className="h-5 w-px bg-background/70" />
              </span>
            ))}
          </div>
        );
      })}
      <ContextMenu at={menu} items={items} onClose={closeMenu} />
    </>
  );
}
