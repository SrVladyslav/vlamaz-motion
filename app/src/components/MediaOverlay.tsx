/** What is drawn over the video for videos and photos: where a dragged one will land, and the resize handles. */
import { useEffect, useRef, type RefObject } from "react";
import { baseAfterResize, defaultBox, HANDLES, resizeBox, type Box, type Handle } from "@/lib/mediaPlacement";
import { useStore } from "@/lib/store";
import type { MediaPlacement } from "@/lib/types";
import { useFileUrl } from "@/lib/useFileUrl";

/** While a library video or photo is over the video panel: a dashed outline of the box it will take, picture inside. */
export function MediaDropPreview({ stage, canvas, scale }: { stage: RefObject<HTMLElement | null>; canvas: { w: number; h: number }; scale: number }) {
  const drag = useStore((s) => s.libraryDrag);
  const project = useStore((s) => s.project)!;
  const item = project.library.find((i) => i.id === drag?.itemId && i.kind === "video");
  const url = useFileUrl(project.id, item?.file);
  const el = stage.current?.querySelector("[data-media-stage]");
  if (!drag || !item || !el) return null;
  const r = el.getBoundingClientRect();
  if (drag.x < r.left || drag.x > r.right || drag.y < r.top || drag.y > r.bottom) return null;
  const box = defaultBox(item, canvas.w, canvas.h, { x: (drag.x - r.left) / scale, y: (drag.y - r.top) / scale });
  return (
    <div className="pointer-events-none absolute inset-0 z-20 ring-2 ring-inset ring-primary" data-testid="media-drop-preview">
      <div className="absolute border-2 border-dashed border-primary bg-primary/10" style={{ left: box.x * scale, top: box.y * scale, width: box.w * scale, height: box.h * scale }}>
        {url && (item.media === "image" ? <img src={url} alt="" draggable={false} className="size-full object-contain opacity-70" /> : <video src={`${url}#t=0.1`} muted playsInline preload="metadata" className="size-full object-contain opacity-70" />)}
      </div>
    </div>
  );
}

const PLACE: Record<Handle, { left: string; top: string; cursor: string }> = {
  nw: { left: "0%", top: "0%", cursor: "nwse-resize" },
  n: { left: "50%", top: "0%", cursor: "ns-resize" },
  ne: { left: "100%", top: "0%", cursor: "nesw-resize" },
  e: { left: "100%", top: "50%", cursor: "ew-resize" },
  se: { left: "100%", top: "100%", cursor: "nwse-resize" },
  s: { left: "50%", top: "100%", cursor: "ns-resize" },
  sw: { left: "0%", top: "100%", cursor: "nesw-resize" },
  w: { left: "0%", top: "50%", cursor: "ew-resize" },
};

/**
 * The eight handles of the selected video or photo. Sides stretch one way; corners keep the proportions
 * (Shift frees them). `onDrag` gets the box to draw live, `onDone` the one to keep.
 */
export function MediaHandles({ placement, shown, scale, onDrag, onDone }: { placement: MediaPlacement; shown: Box; scale: number; onDrag: (box: Box) => void; onDone: (box: Box) => void }) {
  const drag = useRef<{ handle: Handle; x: number; y: number; base: Box; shown: Box; last: Box | null } | null>(null);
  // let go of a drag that the handles disappear under
  useEffect(() => () => void (drag.current = null), []);

  const down = (handle: Handle) => (e: React.PointerEvent) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    const { x, y, w, h } = placement;
    drag.current = { handle, x: e.clientX, y: e.clientY, base: { x, y, w, h }, shown, last: null };
  };
  const move = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    e.stopPropagation();
    const next = resizeBox(d.shown, d.handle, (e.clientX - d.x) / scale, (e.clientY - d.y) / scale, !e.shiftKey);
    d.last = baseAfterResize(d.base, d.shown, next);
    onDrag(d.last);
  };
  const up = (e: React.PointerEvent) => {
    e.stopPropagation();
    const d = drag.current;
    drag.current = null;
    if (d?.last) onDone(d.last);
  };

  return (
    <div className="pointer-events-none absolute" style={{ left: shown.x * scale, top: shown.y * scale, width: shown.w * scale, height: shown.h * scale }}>
      {HANDLES.map((h) => (
        <div
          key={h}
          data-handle={h}
          className="pointer-events-auto absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-[2px] border border-primary bg-white"
          style={{ ...PLACE[h], touchAction: "none" }}
          onPointerDown={down(h)}
          onPointerMove={move}
          onPointerUp={up}
          onPointerCancel={up}
        />
      ))}
    </div>
  );
}
