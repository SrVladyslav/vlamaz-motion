// Subtitles: one short line at a time, with the word being spoken bold in the accent color. The app's preview and the
// exported video both draw them with `paintCaptions`, so they look the same. Pure function of the time.

export interface CaptionWord {
  /** Seconds into the clip. */
  t: number;
  end: number;
  word: string;
}

export interface CaptionLine {
  t: number;
  end: number;
  words: CaptionWord[];
}

/** Everything in canvas px. */
export interface CaptionLook {
  font: string;
  color: string;
  accent: string;
  background: string;
  size: number;
  /** Where the line sits: its distance from the top or the bottom edge. */
  edge: "top" | "bottom";
  offset: number;
  /** Where the user dragged it: the centre of the line. It replaces `edge` and `offset`. */
  pos?: { x: number; y: number };
}

export interface Captions {
  lines: CaptionLine[];
  look: CaptionLook;
}

/** The line shown at `t` and the word in it being said (-1 = none yet). Null when no line is up. */
export function captionAt(lines: CaptionLine[], t: number): { line: number; word: number } | null {
  const line = lines.findIndex((l) => t >= l.t && t < l.end);
  if (line < 0) return null;
  const words = lines[line].words;
  let word = -1;
  // a word stays marked through the short silence until the next one starts
  for (let i = 0; i < words.length && words[i].t <= t; i++) word = i;
  return { line, word };
}

const LAYER = "mo-captions";

/** Draws the line of time `t` inside `host`, an element the size of the canvas. Null captions remove it. */
export function paintCaptions(host: HTMLElement, captions: Captions | null | undefined, t: number): void {
  let layer = Array.from(host.children).find((c) => c.className === LAYER) as HTMLElement | undefined;
  const at = captions ? captionAt(captions.lines, t) : null;
  if (!captions || !at) {
    layer?.remove();
    return;
  }
  const { look } = captions;
  const words = captions.lines[at.line].words;
  const key = JSON.stringify([look, words.map((w) => w.word), at.word]);
  if (layer && layer.dataset.key === key) return;
  if (!layer) {
    layer = host.ownerDocument.createElement("div");
    layer.className = LAYER;
    host.appendChild(layer);
  }
  layer.dataset.key = key;
  // the layer is as wide as the canvas, so moving it by x minus half its width centres the line on x
  const place = look.pos ? `top:${look.pos.y}px;transform:translate(calc(${look.pos.x}px - 50%),-50%)` : `${look.edge}:${look.offset}px`;
  layer.style.cssText = `position:absolute;left:0;right:0;${place};display:flex;justify-content:center;pointer-events:none;z-index:2147483000;`;
  layer.textContent = "";
  const box = host.ownerDocument.createElement("div");
  box.style.cssText = `max-width:92%;text-align:center;font-weight:600;line-height:1.3;font-size:${look.size}px;color:${look.color};background:${look.background};border-radius:${Math.round(look.size * 0.3)}px;padding:${Math.round(look.size * 0.15)}px ${Math.round(look.size * 0.45)}px;`;
  box.style.fontFamily = look.font;
  words.forEach((w, i) => {
    if (i) box.appendChild(host.ownerDocument.createTextNode(" "));
    const span = host.ownerDocument.createElement("span");
    span.textContent = w.word;
    // bold by outline, not by weight: a wider word would make the line jump
    if (i === at.word) {
      span.style.color = look.accent;
      span.style.setProperty("-webkit-text-stroke", "0.04em currentColor");
    }
    box.appendChild(span);
  });
  layer.appendChild(box);
}
