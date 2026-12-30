import { ChevronDown, ChevronUp, Lock, Trash2, Volume2, VolumeX, Plus, Unlock } from "lucide-react";
import { useCallback, useState } from "react";
import { ContextMenu, type MenuItem } from "@/components/ui/context-menu";
import { useT } from "@/i18n";
import { cn } from "@/lib/utils";
import { lockCue, patchCue } from "@/lib/sound/design";
import { SAMPLE_RATE, type Bus, type SoundCue } from "@/lib/sound/schema";
import { synthId } from "@/lib/sound/synth";
import { useStore } from "@/lib/store";
import { clipStarts, totalDuration } from "@/lib/timeline";
import { useProjectSound } from "@/lib/useProjectSound";

const ROW = 19;
const MIN_WIDTH = 14;
const COLORS: Record<Bus, string> = {
  ui: "border-primary/40 bg-primary/20 text-primary",
  transition: "border-cyan/40 bg-cyan/20 text-cyan",
  physical: "border-warning/40 bg-warning/20 text-warning",
  cinematic: "border-white/30 bg-white/15 text-foreground",
};

/** Puts blocks that would cover each other on rows of their own, so each stays clickable. */
export function laneRows(cues: SoundCue[], zoom: number): number[] {
  const ends: number[] = [];
  return cues.map((c) => {
    const left = (c.startSample / SAMPLE_RATE) * zoom;
    let row = ends.findIndex((end) => end <= left + 0.5);
    if (row < 0) row = ends.length;
    ends[row] = left + Math.max(c.duration * zoom, MIN_WIDTH);
    return row;
  });
}

/** The effects row of the timeline: one block per sound, where it is heard. Click to edit, drag to move, right-click for more. */
export function SoundLane({ zoom }: { zoom: number }) {
  const t = useT();
  const sound = useProjectSound();
  const selected = useStore((s) => s.selectedCueId);
  const { selectCue, editSound, removeCue, addSound } = useStore.getState();
  const [menu, setMenu] = useState<{ x: number; y: number; cue?: SoundCue; time: number } | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  const clips = useStore((s) => s.project?.clips);
  const dragging = useStore((s) => {
    const id = s.libraryDrag?.itemId;
    return !!id && (id.startsWith("synth:") || [...(s.project?.library ?? []), ...s.sharedEffects].some((i) => i.id === id && i.kind === "effect"));
  });
  const collapsed = useStore((s) => s.effectsCollapsed);
  if (!clips?.length) return null;

  const duration = totalDuration(clips);
  const cues = [...(sound?.cues ?? [])].sort((a, b) => a.startSample - b.startSample);
  // collapsed: everything on one line, the later sounds over the earlier ones
  const rows = collapsed ? cues.map(() => 0) : laneRows(cues, zoom);
  const height = Math.max(1, ...rows.map((r) => r + 1)) * ROW + 3;

  /** `edge` null = move; otherwise the handle that trims. */
  const drag = (e: React.PointerEvent, cue: SoundCue, edge: "start" | "end" | null) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    selectCue(cue.id);
    const x0 = e.clientX;
    const o = useStore.getState().project?.soundDesign?.overrides[cue.id] ?? {};
    let started = false;
    const move = (ev: PointerEvent) => {
      const seconds = (ev.clientX - x0) / zoom;
      // a plain click changes nothing
      if (!started && Math.abs(ev.clientX - x0) < 3) return;
      const patch =
        edge === "start"
          ? { trimStart: Math.max(0, (o.trimStart ?? 0) + seconds) }
          : edge === "end"
            ? { trimEnd: Math.max(0, (o.trimEnd ?? 0) - seconds) }
            : { offset: Math.round(((o.offset ?? 0) + seconds) * 1000) / 1000 };
      editSound((d) => patchCue(d, cue.id, patch), { commit: !started });
      started = true;
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const project = useStore.getState().project!;
  const startOf = (clipId: string | null) => clipStarts(project.clips)[project.clips.findIndex((c) => c.id === clipId)] ?? 0;
  const items: MenuItem[] = !menu
    ? []
    : menu.cue
      ? [
          { label: t("fx.delete"), icon: <Trash2 className="size-3.5" />, onSelect: () => removeCue(menu.cue!.id) },
          { label: t(menu.cue.muted ? "fx.unmute" : "fx.mute"), icon: menu.cue.muted ? <Volume2 className="size-3.5" /> : <VolumeX className="size-3.5" />, onSelect: () => editSound((d) => patchCue(d, menu.cue!.id, { muted: menu.cue!.muted ? undefined : true })) },
          { label: t(menu.cue.locked ? "fx.unlock" : "fx.lock"), icon: menu.cue.locked ? <Unlock className="size-3.5" /> : <Lock className="size-3.5" />, onSelect: () => editSound((d) => lockCue(d, menu.cue!, startOf(menu.cue!.clipId), !menu.cue!.locked)) },
        ]
      : [{ label: t("fx.addHere"), icon: <Plus className="size-3.5" />, onSelect: () => addSound(menu.time, synthId("appear")) }];

  return (
    <div
      data-sound-lane
      data-zoom={zoom}
      className={cn("relative border-t border-border/60", dragging && "bg-primary/10 outline-dashed outline-1 -outline-offset-1 outline-primary/60")}
      style={{ height }}
      onPointerDown={(e) => e.button === 0 && selectCue(null)}
      onContextMenu={(e) => {
        e.preventDefault();
        const x = e.clientX - e.currentTarget.getBoundingClientRect().left;
        setMenu({ x: e.clientX, y: e.clientY, time: Math.max(0, Math.min(x / zoom, duration - 0.05)) });
      }}
    >
      {/* what the two parts of the timeline are, after its end */}
      <span className="pointer-events-none absolute top-0.5 flex items-center gap-1 whitespace-nowrap text-[10px] font-semibold uppercase tracking-wide text-subtle" style={{ left: duration * zoom + 16 }}>
        {t("timeline.rowEffects")}
        <button
          type="button"
          aria-expanded={!collapsed}
          aria-label={t(collapsed ? "fx.expand" : "fx.collapse")}
          title={t(collapsed ? "fx.expand" : "fx.collapse")}
          onPointerDown={(e) => e.stopPropagation()}
          onClick={() => useStore.getState().toggleEffectsCollapsed()}
          className="pointer-events-auto rounded p-px hover:bg-white/10 hover:text-foreground"
        >
          {collapsed ? <ChevronDown className="size-3.5" /> : <ChevronUp className="size-3.5" />}
        </button>
      </span>
      {!cues.length && (
        <span className="pointer-events-none absolute left-2 max-w-full truncate text-[10px] text-subtle" style={{ top: 2 }}>
          {t("fx.laneHint")}
        </span>
      )}
      {cues.map((c, i) => (
        <div
          key={c.id}
          role="button"
          title={`${c.label} · ${c.time.toFixed(2)} ${t("unit.s")}`}
          onPointerDown={(e) => drag(e, c, null)}
          onContextMenu={(e) => {
            e.preventDefault();
            e.stopPropagation();
            selectCue(c.id);
            setMenu({ x: e.clientX, y: e.clientY, cue: c, time: c.time });
          }}
          className={cn(
            "absolute flex h-4 cursor-grab items-center gap-0.5 overflow-hidden rounded border px-1 text-[9px] leading-none",
            COLORS[c.bus],
            c.muted && "opacity-40",
            selected === c.id && "z-10 ring-2 ring-primary",
          )}
          style={{ left: (c.startSample / SAMPLE_RATE) * zoom, top: rows[i] * ROW + 2, width: Math.max(c.duration * zoom, MIN_WIDTH) }}
        >
          {c.locked && <Lock className="size-2 shrink-0" />}
          <span className="truncate">{c.label}</span>
          {/* where the sound hits */}
          <span className="pointer-events-none absolute inset-y-0 w-px bg-current" style={{ left: (c.time - c.startSample / SAMPLE_RATE) * zoom }} />
          <span className="absolute inset-y-0 left-0 w-1 cursor-ew-resize hover:bg-current" onPointerDown={(e) => drag(e, c, "start")} />
          <span className="absolute inset-y-0 right-0 w-1 cursor-ew-resize hover:bg-current" onPointerDown={(e) => drag(e, c, "end")} />
        </div>
      ))}
      <ContextMenu at={menu} items={items} onClose={closeMenu} />
    </div>
  );
}
