import { CircleDot, CircleOff, Scissors, Trash2, Volume2, VolumeX } from "lucide-react";
import { useCallback, useState } from "react";
import { FadeShade, LevelLine, Waveform } from "@/components/MusicCurves";
import { ContextMenu, type MenuItem } from "@/components/ui/context-menu";
import { useT } from "@/i18n";
import { dragPointer } from "@/lib/dragPointer";
import { addKey, crossfades, dbToPos, fileAt, keysInside, levelAt, moveKey, musicEnd, posToDb, removeKey, replace, setFade, snap, stretch, timeOf, trim } from "@/lib/music";
import { useStore } from "@/lib/store";
import { totalDuration } from "@/lib/timeline";
import type { MusicBlock } from "@/lib/types";
import { useMusicPeaks } from "@/lib/useMusicPeaks";
import { cn } from "@/lib/utils";

const LANE = 82;
const BLOCK = 78;
const DB = (db: number) => `${db > 0 ? "+" : ""}${db.toFixed(1)} dB`;

interface Menu {
  x: number;
  y: number;
  id: string;
  /** Timeline seconds under the pointer. */
  time: number;
  key?: number;
}

function Block({ block, blocks, zoom, onMenu }: { block: MusicBlock; blocks: MusicBlock[]; zoom: number; onMenu: (m: Menu) => void }) {
  const t = useT();
  const item = useStore((s) => s.project?.library.find((i) => i.id === block.itemId) ?? s.sharedEffects.find((i) => i.id === block.itemId));
  const selected = useStore((s) => s.selectedMusicId === block.id);
  const selectedKey = useStore((s) => (s.selectedMusicId === block.id ? s.selectedKey : null));
  const peaks = useMusicPeaks(block.itemId);
  const [tip, setTip] = useState<{ x: number; text: string } | null>(null);
  const { selectMusic, editMusic } = useStore.getState();
  const width = Math.max(block.length * zoom, 10);
  const x = crossfades(blocks, block);

  /** Every drag changes the block as it was when pressed; the first move is the undo step. */
  const drag = (e: React.PointerEvent, change: (dx: number, dy: number) => MusicBlock, key: number | null = null, label?: (next: MusicBlock) => string) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur?.();
    selectMusic(block.id, key);
    const local = e.clientX - (e.currentTarget.closest("[data-music-block]") as HTMLElement).getBoundingClientRect().left;
    dragPointer(
      e,
      (dx, dy, first) => {
        const next = change(dx, dy);
        editMusic((list) => replace(list, next), { commit: first });
        if (label) setTip({ x: local + dx, text: label(next) });
      },
      () => setTip(null),
    );
  };
  const atY = (db: number, dy: number) => posToDb(dbToPos(db) - dy / BLOCK);

  const dragBody = (e: React.PointerEvent) =>
    drag(e, (dx) => {
      const start = Math.max(0, block.start + dx / zoom);
      return { ...block, start: snap(blocks, block, start, 8 / zoom) };
    });

  /** The line: the whole volume without keyframes, else the two keyframes around the grabbed stretch. */
  const dragLine = (e: React.PointerEvent) => {
    const rect = (e.currentTarget.closest("[data-music-block]") as HTMLElement).getBoundingClientRect();
    const at = fileAt(block, (e.clientX - rect.left) / zoom);
    const after = block.keys.findIndex((k) => k.at > at);
    const ends = !block.keys.length ? [] : after < 0 ? [block.keys.length - 1] : after === 0 ? [0] : [after - 1, after];
    drag(
      e,
      (_, dy) => (ends.length ? { ...block, keys: block.keys.map((k, i) => (ends.includes(i) ? { ...k, db: atY(k.db, dy) } : k)) } : { ...block, gainDb: atY(block.gainDb, dy) }),
      null,
      (next) => DB(levelAt(next, at)),
    );
  };

  /** A side edge: trims, or with Ctrl changes the speed. */
  const dragEdge = (e: React.PointerEvent, edge: "start" | "end") =>
    e.ctrlKey || e.metaKey
      ? drag(
          e,
          (dx) => stretch(block, edge, dx / zoom),
          null,
          (next) => `${next.speed.toFixed(2)}x`,
        )
      : drag(e, (dx) => trim(block, edge, dx / zoom, item?.durationSec ?? 0));

  const openMenu = (e: React.MouseEvent, key?: number) => {
    e.preventDefault();
    e.stopPropagation();
    selectMusic(block.id, key ?? null);
    const rect = (e.currentTarget.closest("[data-music-block]") as HTMLElement).getBoundingClientRect();
    onMenu({ x: e.clientX, y: e.clientY, id: block.id, time: block.start + (e.clientX - rect.left) / zoom, key });
  };

  const handle = "absolute top-0 z-20 size-2.5 cursor-ew-resize rounded-sm border border-black/60 bg-white opacity-0 group-hover:opacity-100";

  return (
    <div
      data-music-block
      onPointerDown={dragBody}
      onContextMenu={(e) => openMenu(e)}
      title={item?.name ?? t("music.missing")}
      className={cn(
        "group absolute top-0.5 cursor-grab overflow-visible rounded-lg border border-cyan/40 bg-cyan/15 text-cyan active:cursor-grabbing",
        selected && "z-10 ring-2 ring-primary",
        block.muted && "opacity-45",
        !item && "border-destructive/60 bg-destructive/15 text-destructive",
      )}
      style={{ left: block.start * zoom, width, height: BLOCK }}
    >
      <Waveform block={block} peaks={peaks} />
      <FadeShade block={block} blocks={blocks} />
      <span className="pointer-events-none absolute bottom-1 left-2.5 right-2.5 truncate text-[10px] font-medium text-foreground/90">
        {block.muted && <VolumeX className="mr-1 inline size-2.5" />}
        {block.speed !== 1 && <span className="mr-1 rounded bg-black/60 px-1 font-mono">{block.speed}x</span>}
        {item?.name ?? t("music.missing")}
      </span>
      {/* trim (with Ctrl: speed), the lower part of each side */}
      <span className="absolute bottom-0 left-0 top-3 z-10 w-1.5 cursor-ew-resize hover:bg-white/60" title={t("music.edgeHint")} onPointerDown={(e) => dragEdge(e, "start")} />
      <span className="absolute bottom-0 right-0 top-3 z-10 w-1.5 cursor-ew-resize hover:bg-white/60" title={t("music.edgeHint")} onPointerDown={(e) => dragEdge(e, "end")} />
      <LevelLine block={block} onPointerDown={dragLine} />
      {keysInside(block).map((k) => (
        <span
          key={k.index}
          role="button"
          aria-label={DB(k.db)}
          title={DB(k.db)}
          onPointerDown={(e) =>
            drag(
              e,
              (dx, dy) => moveKey(block, k.index, k.at + (dx / zoom) * block.speed, atY(k.db, dy)),
              k.index,
              (next) => DB(next.keys[k.index].db),
            )
          }
          onContextMenu={(e) => openMenu(e, k.index)}
          className={cn("absolute z-20 size-2.5 -translate-x-1/2 -translate-y-1/2 cursor-move rounded-full border-2 border-cyan bg-background", selectedKey === k.index && "border-primary bg-primary")}
          style={{ left: timeOf(block, k.at) * zoom, top: (1 - dbToPos(k.db)) * BLOCK }}
        />
      ))}
      {/* fades: the top corners (a crossfade takes their place) */}
      {!x.head && (
        <span
          className={handle}
          title={t("music.fadeIn")}
          style={{ left: Math.min(width - 10, block.fadeIn.seconds * zoom) }}
          onPointerDown={(e) => drag(e, (dx) => setFade(block, "fadeIn", { seconds: block.fadeIn.seconds + dx / zoom }))}
        />
      )}
      {!x.tail && (
        <span
          className={handle}
          title={t("music.fadeOut")}
          style={{ right: Math.min(width - 10, block.fadeOut.seconds * zoom) }}
          onPointerDown={(e) => drag(e, (dx) => setFade(block, "fadeOut", { seconds: block.fadeOut.seconds - dx / zoom }))}
        />
      )}
      {tip && (
        <span className="pointer-events-none absolute -top-4 z-30 -translate-x-1/2 whitespace-nowrap rounded bg-black/90 px-1 font-mono text-[10px] text-white" style={{ left: tip.x }}>
          {tip.text}
        </span>
      )}
    </div>
  );
}

/** The background music row of the timeline, under the effects. Tracks are dropped here from My elements. */
export function MusicLane({ zoom }: { zoom: number }) {
  const t = useT();
  const clips = useStore((s) => s.project?.clips);
  const music = useStore((s) => s.project?.music);
  const dragging = useStore((s) => !!s.libraryDrag && [...(s.project?.library ?? []), ...s.sharedEffects].some((i) => i.id === s.libraryDrag!.itemId && i.kind === "music"));
  const [menu, setMenu] = useState<Menu | null>(null);
  const closeMenu = useCallback(() => setMenu(null), []);
  if (!clips?.length) return null;

  const blocks = [...(music ?? [])].sort((a, b) => a.start - b.start);
  const duration = totalDuration(clips);
  const end = Math.max(duration, musicEnd(blocks));
  const target = menu && blocks.find((b) => b.id === menu.id);
  const { editMusic, selectMusic, removeMusic, splitMusic } = useStore.getState();
  const change = (next: (b: MusicBlock) => MusicBlock) => editMusic((list) => list.map((b) => (b.id === menu!.id ? next(b) : b)));

  const items: MenuItem[] =
    !menu || !target
      ? []
      : [
          ...(menu.key === undefined
            ? [
                {
                  label: t("music.addKey"),
                  icon: <CircleDot className="size-3.5" />,
                  onSelect: () => {
                    const { block, index } = addKey(target, fileAt(target, menu.time - target.start));
                    change(() => block);
                    selectMusic(target.id, index);
                  },
                },
              ]
            : [
                {
                  label: t("music.deleteKey"),
                  icon: <CircleOff className="size-3.5" />,
                  onSelect: () => {
                    change((b) => removeKey(b, menu.key!));
                    selectMusic(target.id);
                  },
                },
              ]),
          { label: t("music.cut"), icon: <Scissors className="size-3.5" />, onSelect: () => splitMusic(target.id, menu.time) },
          { label: t(target.muted ? "music.unmute" : "music.mute"), icon: target.muted ? <Volume2 className="size-3.5" /> : <VolumeX className="size-3.5" />, onSelect: () => change((b) => ({ ...b, muted: !b.muted })) },
          { label: t("music.delete"), icon: <Trash2 className="size-3.5" />, onSelect: () => removeMusic(target.id) },
        ];

  return (
    <div
      data-music-lane
      data-zoom={zoom}
      className={cn("relative border-t border-border/60 transition-colors", dragging && "bg-cyan/10 outline-dashed outline-1 -outline-offset-1 outline-cyan/70")}
      style={{ height: LANE }}
      onPointerDown={(e) => e.button === 0 && selectMusic(null)}
      onContextMenu={(e) => e.preventDefault()}
    >
      <span className="pointer-events-none absolute top-0.5 flex h-[78px] items-center whitespace-nowrap text-[10px] font-semibold uppercase tracking-wide text-subtle" style={{ left: end * zoom + 16 }}>
        {t("timeline.rowMusic")}
      </span>
      {!blocks.length && <span className="pointer-events-none absolute left-2 top-0.5 max-w-full truncate text-[10px] leading-[78px] text-subtle">{t("music.laneHint")}</span>}
      {blocks.map((b) => (
        <Block key={b.id} block={b} blocks={blocks} zoom={zoom} onMenu={setMenu} />
      ))}
      {/* past the video's end nothing is heard */}
      {end > duration && <div className="pointer-events-none absolute inset-y-0 z-[15] border-l border-dashed border-white/40 bg-background/60" style={{ left: duration * zoom, width: (end - duration) * zoom }} title={t("music.notExported")} />}
      <ContextMenu at={menu} items={items} onClose={closeMenu} />
    </div>
  );
}
