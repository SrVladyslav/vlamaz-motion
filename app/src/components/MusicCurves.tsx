/** The drawings of a music block, stretched over whatever box holds them: waveform, fades and level line. */
import { useMemo } from "react";
import { crossfades, dbToPos, envelopeAt, fileAt, levelAt } from "@/lib/music";
import type { MusicBlock } from "@/lib/types";
import { PEAKS_PER_SECOND } from "@/lib/useMusicPeaks";

const W = 1000;

export function Waveform({ block, peaks }: { block: MusicBlock; peaks: number[] | null }) {
  const d = useMemo(() => {
    if (!peaks) return "";
    const from = block.offset * PEAKS_PER_SECOND;
    const span = block.length * block.speed * PEAKS_PER_SECOND;
    const n = Math.max(2, Math.min(500, Math.ceil(span)));
    const top: string[] = [];
    const bottom: string[] = [];
    for (let i = 0; i <= n; i++) {
      let peak = 0;
      const a = Math.floor(from + (i / n) * span);
      const z = Math.max(a + 1, Math.floor(from + ((i + 1) / n) * span));
      for (let k = a; k < z; k++) peak = Math.max(peak, peaks[k] ?? 0);
      const x = ((i / n) * W).toFixed(1);
      top.push(`${x},${(50 - peak * 46).toFixed(1)}`);
      bottom.push(`${x},${(50 + peak * 46).toFixed(1)}`);
    }
    return `M${top.join("L")}L${bottom.reverse().join("L")}Z`;
  }, [peaks, block.offset, block.length, block.speed]);
  return (
    <svg className="pointer-events-none absolute inset-0 size-full" viewBox={`0 0 ${W} 100`} preserveAspectRatio="none">
      <path d={d} fill="currentColor" opacity={0.28} />
    </svg>
  );
}

/** What the fades and crossfades take away, shaded from the top, with the curve itself. */
export function FadeShade({ block, blocks }: { block: MusicBlock; blocks: MusicBlock[] }) {
  const x = crossfades(blocks, block);
  const head = x.head || block.fadeIn.seconds;
  const tail = x.tail || block.fadeOut.seconds;
  const curve = (from: number, to: number) =>
    Array.from({ length: 25 }, (_, i) => {
      const t = from + ((to - from) * i) / 24;
      return `${((t / block.length) * W).toFixed(1)},${((1 - envelopeAt(block, x, t)) * 100).toFixed(1)}`;
    }).join("L");
  return (
    <svg className="pointer-events-none absolute inset-0 size-full" viewBox={`0 0 ${W} 100`} preserveAspectRatio="none">
      {[head > 0 && [0, head], tail > 0 && [block.length - tail, block.length]].map((range, i) => {
        if (!range) return null;
        const d = curve(range[0], range[1]);
        const ends = `L${(range[1] / block.length) * W},0L${(range[0] / block.length) * W},0Z`;
        return (
          <g key={i}>
            <path d={`M${d}${ends}`} fill="black" opacity={0.45} />
            <path d={`M${d}`} fill="none" stroke="white" strokeOpacity={0.8} vectorEffect="non-scaling-stroke" />
          </g>
        );
      })}
    </svg>
  );
}

/** The level over the block. With `onPointerDown` the line can be grabbed (a wide invisible stroke takes the pointer). */
export function LevelLine({ block, onPointerDown }: { block: MusicBlock; onPointerDown?: (e: React.PointerEvent) => void }) {
  const n = block.keys.length ? 160 : 1;
  const points = Array.from({ length: n + 1 }, (_, i) => `${((i / n) * W).toFixed(1)},${((1 - dbToPos(levelAt(block, fileAt(block, (i / n) * block.length)))) * 100).toFixed(2)}`).join(" ");
  return (
    <svg className="pointer-events-none absolute inset-0 size-full overflow-visible" viewBox={`0 0 ${W} 100`} preserveAspectRatio="none">
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      {onPointerDown && <polyline points={points} fill="none" stroke="transparent" strokeWidth={9} vectorEffect="non-scaling-stroke" style={{ pointerEvents: "stroke", cursor: "ns-resize" }} onPointerDown={onPointerDown} />}
    </svg>
  );
}
