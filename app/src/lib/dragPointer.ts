/** Follows the pointer after a press until it is let go. A plain click (under 3 px) never calls `move`. */
export function dragPointer(e: { clientX: number; clientY: number }, move: (dx: number, dy: number, first: boolean, ev: PointerEvent) => void, done?: () => void) {
  const x0 = e.clientX;
  const y0 = e.clientY;
  let started = false;
  const onMove = (ev: PointerEvent) => {
    const dx = ev.clientX - x0;
    const dy = ev.clientY - y0;
    if (!started && Math.hypot(dx, dy) < 3) return;
    move(dx, dy, !started, ev);
    started = true;
  };
  const up = () => {
    window.removeEventListener("pointermove", onMove);
    window.removeEventListener("pointerup", up);
    window.removeEventListener("pointercancel", up);
    done?.();
  };
  window.addEventListener("pointermove", onMove);
  window.addEventListener("pointerup", up);
  window.addEventListener("pointercancel", up);
}
