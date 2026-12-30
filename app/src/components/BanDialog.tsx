import { Ban, Plus, RefreshCw, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useT } from "@/i18n";
import { moveArea, newBanArea, resizeArea, type BanHandle, type PxRect } from "@/lib/banned";
import { uid } from "@/lib/persist";
import { CANVAS, type Aspect, type BanArea } from "@/lib/types";
import { cn } from "@/lib/utils";

const FRAME_MAX = { w: 560, h: 420 };

/** Where each resize handle sits on the area, and its cursor. */
const HANDLES: { id: BanHandle; className: string }[] = [
  { id: "n", className: "-top-1 left-2 right-2 h-2 cursor-ns-resize" },
  { id: "s", className: "-bottom-1 left-2 right-2 h-2 cursor-ns-resize" },
  { id: "w", className: "-left-1 top-2 bottom-2 w-2 cursor-ew-resize" },
  { id: "e", className: "-right-1 top-2 bottom-2 w-2 cursor-ew-resize" },
  { id: "nw", className: "-left-1.5 -top-1.5 size-3 cursor-nwse-resize rounded-sm border border-black bg-white" },
  { id: "ne", className: "-right-1.5 -top-1.5 size-3 cursor-nesw-resize rounded-sm border border-black bg-white" },
  { id: "sw", className: "-bottom-1.5 -left-1.5 size-3 cursor-nesw-resize rounded-sm border border-black bg-white" },
  { id: "se", className: "-bottom-1.5 -right-1.5 size-3 cursor-nwse-resize rounded-sm border border-black bg-white" },
];

interface EditorProps {
  open: boolean;
  onClose: () => void;
  areas: BanArea[];
  onAccept: (areas: BanArea[]) => void;
  aspect: Aspect;
  /** Where the camera slot is (canvas px), drawn as a reference. */
  camera?: PxRect | null;
}

/** The canvas of the project's format, on which the user draws the areas generation must leave empty. */
function BanDialog({ open, onClose, areas, onAccept, aspect, camera }: EditorProps) {
  const t = useT();
  const [draft, setDraft] = useState<BanArea[]>(areas);
  const frame = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (open) setDraft(areas);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps

  const { w, h } = CANVAS[aspect];
  const k = Math.min(FRAME_MAX.w / w, FRAME_MAX.h / h);
  const fw = Math.round(w * k);
  const fh = Math.round(h * k);

  /** Drags an area (no handle) or one of its sides, from where it was when the drag began. */
  const startDrag = (base: BanArea, handle: BanHandle | null) => (e: React.PointerEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const x0 = e.clientX;
    const y0 = e.clientY;
    const move = (ev: PointerEvent) => {
      const r = frame.current!.getBoundingClientRect();
      const dx = (ev.clientX - x0) / r.width;
      const dy = (ev.clientY - y0) / r.height;
      setDraft((d) => d.map((a) => (a.id !== base.id ? a : handle ? resizeArea(base, handle, dx, dy) : moveArea(base, dx, dy))));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const pct = (v: number) => `${v * 100}%`;

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("ban.title")}</DialogTitle>
          <DialogDescription>{t("ban.desc")}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col items-center gap-3">
          <div ref={frame} className="relative overflow-hidden rounded-lg bg-primary" style={{ width: fw, height: fh, touchAction: "none" }}>
            {camera && (
              <div className="pointer-events-none absolute flex items-center justify-center rounded-lg border-2 border-dashed border-black/60 text-[10px] font-semibold uppercase text-black/70" style={{ left: pct(camera.x / w), top: pct(camera.y / h), width: pct(camera.w / w), height: pct(camera.h / h) }}>
                {t("ban.camera")}
              </div>
            )}
            {draft.map((a, i) => (
              <div
                key={a.id}
                onPointerDown={startDrag(a, null)}
                className="absolute flex cursor-move items-center justify-center border-2 border-destructive bg-black/80 text-xs font-semibold text-white"
                style={{ left: pct(a.x), top: pct(a.y), width: pct(a.w), height: pct(a.h) }}
              >
                <span className="pointer-events-none select-none">{t("ban.tag", { n: i + 1 })}</span>
                <button
                  type="button"
                  title={t("ban.remove")}
                  aria-label={t("ban.remove")}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => setDraft((d) => d.filter((x) => x.id !== a.id))}
                  className="absolute right-1 top-1 rounded p-0.5 text-white/80 hover:bg-white/15 hover:text-white"
                >
                  <X className="size-3" />
                </button>
                {HANDLES.map((handle) => (
                  <div key={handle.id} onPointerDown={startDrag(a, handle.id)} className={cn("absolute", handle.className)} />
                ))}
              </div>
            ))}
          </div>
          <Button variant="outline" size="sm" onClick={() => setDraft((d) => [...d, newBanArea(uid("ban"), d.length)])}>
            <Plus /> {t("ban.add")}
          </Button>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            onClick={() => {
              onAccept(draft);
              onClose();
            }}
          >
            {t("ban.accept")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The "Ban area" button, one removable tag per banned area, and (once there are boundaries) the regenerate button. */
export function BanControls({ areas, onChange, aspect, camera, onRegenerate, showRegenerate = areas.length > 0, busy, className }: Omit<EditorProps, "open" | "onClose" | "onAccept"> & { onChange: (areas: BanArea[]) => void; onRegenerate?: () => void; showRegenerate?: boolean; busy?: boolean; className?: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  return (
    <div className={cn("flex flex-wrap items-center gap-1.5", className)}>
      <Button variant="outline" size="sm" onClick={() => setOpen(true)}>
        <Ban /> {t("ban.button")}
      </Button>
      {areas.map((a, i) => (
        <span key={a.id} className="inline-flex items-center gap-1 rounded-pill border border-destructive/40 bg-destructive/10 px-2 py-0.5 text-[11px] text-destructive">
          {t("ban.tag", { n: i + 1 })}
          <button type="button" title={t("ban.remove")} aria-label={t("ban.remove")} onClick={() => onChange(areas.filter((x) => x.id !== a.id))} className="hover:text-foreground">
            <X className="size-3" />
          </button>
        </span>
      ))}
      {onRegenerate && showRegenerate && (
        <Button variant="outline" size="icon-sm" disabled={busy} onClick={onRegenerate} title={t("ban.regenerate")} aria-label={t("ban.regenerate")}>
          <RefreshCw className={cn(busy && "animate-spin")} />
        </Button>
      )}
      <BanDialog open={open} onClose={() => setOpen(false)} areas={areas} onAccept={onChange} aspect={aspect} camera={camera} />
    </div>
  );
}
