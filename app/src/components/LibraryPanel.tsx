import { AudioLines, ChevronDown, Film, Folder, Globe, Music, Pause, Pencil, Play, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CommonSounds } from "@/components/CommonSounds";
import { EffectDialog } from "@/components/EffectDialog";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, Segmented } from "@/components/ui/form";
import { useT, type TKey } from "@/i18n";
import { formatLength } from "@/lib/media";
import { useStore } from "@/lib/store";
import { onFileDrop, pickLibraryFiles } from "@/lib/tauri";
import type { LibraryItem, LibraryKind } from "@/lib/types";
import { matches } from "@/lib/sound/search";
import { locate } from "@/lib/timeline";
import { CANVAS } from "@/lib/types";
import { useFileUrl } from "@/lib/useFileUrl";
import { effectUrl, useSound } from "@/lib/useSound";
import { useSoundDrag } from "@/lib/useSoundDrag";
import { cn } from "@/lib/utils";

const KINDS: LibraryKind[] = ["camera", "effect", "video", "music"];

function MusicRow({ item, shared, playing, onPlay, onRemove }: { item: LibraryItem; shared: boolean; playing: boolean; onPlay: () => void; onRemove: () => void }) {
  const t = useT();
  const drag = useSoundDrag(item.id);
  return (
    <div className="group flex cursor-grab items-start gap-2 rounded-xl border border-input bg-card p-2" onPointerDown={drag} title={t("lib.dragMusic")} style={{ touchAction: "none" }}>
      <Button variant="secondary" size="icon-sm" className="mt-0.5" title={playing ? t("lib.pause") : t("lib.play")} onClick={onPlay}>
        {playing ? <Pause /> : <Play />}
      </Button>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-xs font-semibold">{item.name}</span>
          <span className="shrink-0 font-mono text-[10px] tabular-nums text-subtle">{formatLength(item.durationSec)}</span>
        </div>
        <button type="button" title={t("lib.changeScope")} onClick={() => void useStore.getState().setEffectScope(item.id, !shared, {})}>
          <ScopeTag shared={shared} />
        </button>
      </div>
      <Button variant="ghost" size="icon-sm" className="size-6 opacity-0 transition-opacity group-hover:opacity-100" title={t("lib.remove")} onClick={onRemove}>
        <Trash2 className="size-3.5" />
      </Button>
    </div>
  );
}

/** Where a drag from the library ends up: the popup of the clip whose camera line is under the pointer. */
export function dropOnCameraLine(el: Element | null, itemId: string) {
  const clipId = (el?.closest("[data-cam-clip]") as HTMLElement | null)?.dataset.camClip;
  if (clipId) useStore.getState().requestCameraVideo(clipId, itemId);
}

/** Where a dragged video or photo lands: on the video panel, into the clip at the playhead. */
export function dropOnStage(x: number, y: number, itemId: string) {
  const stage = document.elementFromPoint(x, y)?.closest("[data-media-stage]");
  const st = useStore.getState();
  const p = st.project;
  const at = p && locate(p.clips, st.playhead);
  if (!stage || !p || !at) return;
  const r = stage.getBoundingClientRect();
  const { w, h } = CANVAS[p.aspect];
  st.addMedia(p.clips[at.index].id, itemId, { x: ((x - r.left) / r.width) * w, y: ((y - r.top) / r.height) * h });
}

function Thumb({ item }: { item: LibraryItem }) {
  const project = useStore((s) => s.project)!;
  const url = useFileUrl(project.id, item.file);
  return (
    <div className="relative aspect-video overflow-hidden rounded-lg bg-black">
      {!url ? (
        <Film className="absolute left-1/2 top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 text-subtle" />
      ) : item.media === "image" ? (
        <img src={url} alt="" draggable={false} className="pointer-events-none size-full object-cover" />
      ) : (
        <video src={`${url}#t=0.1`} preload="metadata" muted playsInline className="pointer-events-none size-full object-cover" />
      )}
      {item.media !== "image" && <span className="absolute bottom-1 right-1 rounded bg-black/70 px-1 font-mono text-[10px] tabular-nums">{formatLength(item.durationSec)}</span>}
    </div>
  );
}

function VideoCard({ item, draggable, onRemove }: { item: LibraryItem; draggable: boolean; onRemove: () => void }) {
  const t = useT();
  const setLibraryDrag = useStore((s) => s.setLibraryDrag);

  const startDrag = (e: React.PointerEvent) => {
    if (!draggable || e.button !== 0) return;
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
      setLibraryDrag({ itemId: item.id, x: ev.clientX, y: ev.clientY });
    };
    const up = (ev: PointerEvent) => {
      const dropped = active ? document.elementFromPoint(ev.clientX, ev.clientY) : null;
      cleanup();
      if (!dropped) return;
      if (item.kind === "video") dropOnStage(ev.clientX, ev.clientY, item.id);
      else dropOnCameraLine(dropped, item.id);
    };
    const key = (ev: KeyboardEvent) => ev.key === "Escape" && cleanup();
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("keydown", key);
  };

  return (
    <div className={cn("group relative flex flex-col gap-1", draggable && "cursor-grab active:cursor-grabbing")} onPointerDown={startDrag} title={draggable ? t(item.kind === "video" ? "lib.dragMedia" : "lib.dragTitle") : undefined} style={{ touchAction: "none" }}>
      <Thumb item={item} />
      <div className="truncate px-0.5 text-xs font-medium">{item.name}</div>
      <Button
        variant="secondary"
        size="icon-sm"
        className="absolute right-1 top-1 size-6 opacity-0 transition-opacity group-hover:opacity-100"
        title={t("lib.remove")}
        onPointerDown={(e) => e.stopPropagation()}
        onClick={onRemove}
      >
        <Trash2 className="size-3.5" />
      </Button>
    </div>
  );
}

/** Says whether an effect belongs to this project only or is shared by all of them. */
function ScopeTag({ shared }: { shared: boolean }) {
  const t = useT();
  const Icon = shared ? Globe : Folder;
  return (
    <span className={cn("mt-1 inline-flex items-center gap-1 rounded-full px-1.5 py-px text-[10px] font-medium", shared ? "bg-primary/15 text-primary" : "bg-white/10 text-muted-foreground")}>
      <Icon className="size-2.5" /> {t(shared ? "lib.scope.shared" : "lib.scope.project")}
    </span>
  );
}

function EffectRow({ item, shared, playing, onPlay, onEdit, onRemove }: { item: LibraryItem; shared: boolean; playing: boolean; onPlay: () => void; onEdit: () => void; onRemove: () => void }) {
  const t = useT();
  const drag = useSoundDrag(item.id);
  return (
    <div className="group flex cursor-grab items-start gap-2 rounded-xl border border-input bg-card p-2" onPointerDown={drag} title={t("lib.dragSound")} style={{ touchAction: "none" }}>
      <Button variant="secondary" size="icon-sm" className="mt-0.5" title={playing ? t("lib.pause") : t("lib.play")} onClick={onPlay}>
        {playing ? <Pause /> : <Play />}
      </Button>
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="truncate text-xs font-semibold">{item.name}</span>
          <span className="shrink-0 font-mono text-[10px] tabular-nums text-subtle">{formatLength(item.durationSec)}</span>
        </div>
        <p className="truncate font-mono text-[11px] leading-snug text-muted-foreground">{item.event || t("effect.noEvent")}</p>
        {item.effect && <p className="line-clamp-2 text-[11px] leading-snug text-subtle">{item.effect}</p>}
        <ScopeTag shared={shared} />
      </div>
      <div className="flex shrink-0 flex-col gap-0.5 opacity-0 transition-opacity group-hover:opacity-100">
        <Button variant="ghost" size="icon-sm" className="size-6" title={t("lib.edit")} onClick={onEdit}>
          <Pencil className="size-3.5" />
        </Button>
        <Button variant="ghost" size="icon-sm" className="size-6" title={t("lib.remove")} onClick={onRemove}>
          <Trash2 className="size-3.5" />
        </Button>
      </div>
    </div>
  );
}

function RemoveDialog({ item, onDone }: { item: LibraryItem; onDone: () => void }) {
  const t = useT();
  const used = useStore((s) => s.project!.clips.some((c) => c.cameraTake?.itemId === item.id || c.media?.some((m) => m.itemId === item.id)));
  const shared = useStore((s) => s.sharedEffects.some((i) => i.id === item.id));
  return (
    <Dialog open onOpenChange={(o) => !o && onDone()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("lib.removeTitle", { name: item.name })}</DialogTitle>
        </DialogHeader>
        <DialogBody className="text-[13px] text-muted-foreground">{t(shared ? "lib.removeBodyShared" : used ? "lib.removeBody" : "lib.removeBodyUnused")}</DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onDone}>
            {t("common.cancel")}
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              void useStore.getState().removeLibraryItem(item.id);
              onDone();
            }}
          >
            <Trash2 /> {t("lib.remove")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The ghost that follows the pointer while a library video is dragged towards the timeline. */
export function DragGhost() {
  const t = useT();
  const drag = useStore((s) => s.libraryDrag);
  const item = useStore((s) => s.project?.library.find((i) => i.id === drag?.itemId) ?? s.sharedEffects.find((i) => i.id === drag?.itemId));
  // a built-in sound is dragged by its own name
  const name = item?.name ?? (drag?.itemId.startsWith("synth:") ? t(`fx.sound.${drag.itemId.slice(6)}` as TKey) : undefined);
  if (!drag || !name) return null;
  return createPortal(
    <div className="pointer-events-none fixed z-[100] flex flex-col gap-1 rounded-lg border border-primary bg-card/95 px-2 py-1 text-xs font-medium shadow-xl" style={{ left: drag.x + 12, top: drag.y + 12 }}>
      {item?.kind === "video" && (
        <div className="w-24 pt-1">
          <Thumb item={item} />
        </div>
      )}
      <div className="flex items-center gap-1.5">
        {item?.kind === "music" ? <Music className="size-3.5 text-cyan" /> : item?.kind === "camera" || item?.kind === "video" ? <Film className="size-3.5 text-cyan" /> : <AudioLines className="size-3.5 text-primary" />} {name}
      </div>
    </div>,
    document.body,
  );
}

/** "My elements": the uploaded cameras, sound effects and videos. It slides up over the left panel. */
export function LibraryPanel({ closing, onClosed, onSettled }: { closing: boolean; onClosed: () => void; onSettled: () => void }) {
  const t = useT();
  const project = useStore((s) => s.project)!;
  const tab = useStore((s) => s.libraryTab);
  const setTab = useStore((s) => s.setLibraryTab);
  const setOpen = useStore((s) => s.setLibraryOpen);
  const panel = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState(false);
  const [pending, setPending] = useState<string[]>([]);
  const [editing, setEditing] = useState<LibraryItem | null>(null);
  const [removing, setRemoving] = useState<LibraryItem | null>(null);
  const { playing, toggle } = useSound();
  const [search, setSearch] = useState("");
  const [source, setSource] = useState<"uploaded" | "common">("uploaded");
  // a search looks through both kinds of sound, so it shows both
  const searching = !!search.trim();
  const tabRef = useRef(tab);
  tabRef.current = tab;

  const sharedEffects = useStore((s) => s.sharedEffects);
  const itemsOf = (k: LibraryKind) => [...(k === "effect" ? sharedEffects.filter((i) => i.kind !== "music") : k === "music" ? sharedEffects.filter((i) => i.kind === "music") : []), ...project.library.filter((i) => i.kind === k)];
  const items = itemsOf(tab);
  const isShared = (item: LibraryItem) => sharedEffects.some((i) => i.id === item.id);
  const tabLabel = (k: LibraryKind) => t(`lib.tab.${k}` as TKey);
  const found = tab === "effect" ? items.filter((i) => matches(search, i.name, i.event, i.effect, i.category)) : [];

  const addFiles = async (kind: LibraryKind, paths: string[]) => {
    if (kind === "effect") {
      setSource("uploaded");
      return setPending((p) => [...p, ...paths]);
    }
    for (const path of paths) await useStore.getState().addLibraryItem(kind, path);
  };
  const upload = async () => {
    const files = await pickLibraryFiles(tab);
    if (files.length) await addFiles(tab, files);
  };

  // Files dragged in from the file manager: dropped on this panel they are copied into the open tab.
  useEffect(() => {
    let off: (() => void) | undefined;
    let gone = false;
    const inside = (x: number, y: number) => {
      const r = panel.current?.getBoundingClientRect();
      return !!r && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    };
    void onFileDrop((e) => {
      if (e.type === "leave") return setHover(false);
      const over = inside(e.x, e.y);
      if (e.type === "over") return setHover(over);
      setHover(false);
      if (over && e.paths.length) void addFiles(tabRef.current, e.paths);
    }).then((fn) => (gone ? fn() : (off = fn)));
    return () => {
      gone = true;
      off?.();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      ref={panel}
      className={cn("absolute inset-0 z-20 flex flex-col bg-background", closing ? "library-exit" : "library-enter")}
      onAnimationEnd={(e) => e.target === e.currentTarget && (closing ? onClosed() : onSettled())}
    >
      <div className="flex shrink-0 items-center justify-between border-b border-border px-3 py-2">
        <h2 className="font-heading text-sm font-semibold">{t("lib.title")}</h2>
        <Button variant="ghost" size="icon-sm" title={t("lib.close")} onClick={() => setOpen(false)}>
          <ChevronDown />
        </Button>
      </div>

      <div className="shrink-0 border-b border-border px-2 py-2">
        <Segmented
          tabs
          value={tab}
          onChange={setTab}
          options={KINDS.map((k) => ({
            value: k,
            label: (
              <>
                {tabLabel(k)}
                <span className="rounded-full bg-current/15 px-1 text-[10px] tabular-nums">{itemsOf(k).length}</span>
              </>
            ),
          }))}
        />
      </div>

      <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-3">
        <p className="text-[11px] leading-snug text-subtle">{t(`lib.hint.${tab}` as TKey)}</p>
        <Button variant="outline" className="w-full border-2" onClick={() => void upload()}>
          <Upload /> {t("lib.upload")}
        </Button>

        {tab === "effect" ? (
          <>
            <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("lib.search")} aria-label={t("lib.search")} />
            {!searching && <Segmented className="shrink-0" value={source} onChange={setSource} options={(["uploaded", "common"] as const).map((v) => ({ value: v, label: t(`lib.${v}`) }))} />}
            {(searching || source === "uploaded") && (
              <>
                {searching && <h3 className="text-[11px] font-semibold uppercase tracking-wide text-subtle">{t("lib.uploaded")}</h3>}
                {!found.length && <p className="text-xs text-subtle">{t(items.length ? "lib.noMatch" : "lib.empty.effect")}</p>}
                <div className="flex flex-col gap-2 empty:hidden">
                  {found.map((i) => (
                    <EffectRow key={i.id} item={i} shared={isShared(i)} playing={playing === i.id} onPlay={() => void toggle(i.id, () => effectUrl(i))} onEdit={() => setEditing(i)} onRemove={() => setRemoving(i)} />
                  ))}
                </div>
              </>
            )}
            {searching && <h3 className="text-[11px] font-semibold uppercase tracking-wide text-subtle">{t("lib.common")}</h3>}
            {/* hidden, not unmounted: the groups that were opened stay open */}
            <div className={cn(!searching && source !== "common" && "hidden")}>
              <CommonSounds search={search} />
            </div>
          </>
        ) : tab === "music" && items.length ? (
          <div className="flex flex-col gap-2">
            {items.map((i) => (
              <MusicRow key={i.id} item={i} shared={isShared(i)} playing={playing === i.id} onPlay={() => void toggle(i.id, () => effectUrl(i))} onRemove={() => setRemoving(i)} />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-input p-4 text-center text-xs text-subtle">
            {tab === "music" ? <Music className="size-6" /> : <Film className="size-6" />}
            {t(`lib.empty.${tab}` as TKey)}
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-2.5">
            {items.map((i) => (
              <VideoCard key={i.id} item={i} draggable onRemove={() => setRemoving(i)} />
            ))}
          </div>
        )}
      </div>

      {hover && (
        <div className="pointer-events-none absolute inset-2 z-10 flex items-center justify-center rounded-xl border-2 border-dashed border-primary bg-background/85 text-sm font-medium text-primary">
          {t("lib.dropOverlay", { tab: tabLabel(tab) })}
        </div>
      )}

      {pending.length > 0 && <EffectDialog key={pending[0]} file={pending[0]} onDone={() => setPending((p) => p.slice(1))} />}
      {editing && <EffectDialog item={editing} onDone={() => setEditing(null)} />}
      {removing && <RemoveDialog item={removing} onDone={() => setRemoving(null)} />}
    </div>
  );
}
