import { tickStep } from "@/components/Timeline";
import { useT } from "@/i18n";
import { blockSelection, narration, scriptLength, timeRange } from "@/lib/scripts";
import { useScripts } from "@/lib/scriptStore";
import { useStore } from "@/lib/store";
import { formatTime } from "@/lib/timeline";
import { cn } from "@/lib/utils";

/** The open script along its time: one box per block. Takes the clip timeline's place in script mode. */
export function Scriptline() {
  const t = useT();
  const doc = useScripts((s) => s.doc);
  const selected = useScripts((s) => s.selected);
  const zoom = useStore((s) => s.zoom);
  const { toggleBlock } = useScripts.getState();
  const { setZoom } = useStore.getState();

  const blocks = doc?.blocks ?? [];
  const total = doc ? scriptLength(doc) : 0;
  const step = tickStep(zoom);
  const width = Math.max(total * zoom + 240, 600);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center justify-between border-b border-border px-3 py-1.5 text-[11px] text-subtle">
        <span>{t("scripts.summary", { blocks: t("scripts.blocks", { count: blocks.length }), time: formatTime(total) })}</span>
        <label className="flex items-center gap-2">
          {t("timeline.zoom")}
          <input type="range" min={8} max={160} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} className="w-28" />
        </label>
      </div>

      <div className="relative min-h-0 flex-1 overflow-auto">
        {!doc && <p className="absolute inset-x-0 top-16 text-center text-xs text-subtle">{t("scripts.lineEmpty")}</p>}
        <div className="relative" style={{ width, height: "100%", minHeight: 150 }}>
          <div className="absolute inset-x-0 top-0 h-6 border-b border-border bg-background">
            {Array.from({ length: Math.ceil(width / zoom / step) + 1 }, (_, i) => i * step).map((tick) => (
              <div key={tick} className="absolute top-0 h-full border-l border-white/15 pl-1 text-[10px] leading-6 text-subtle" style={{ left: tick * zoom }}>
                {formatTime(tick).replace(/\.0$/, "")}
              </div>
            ))}
          </div>
          {blocks.map((b) => {
            const state = blockSelection(b, selected);
            const words = narration(b) || b.direction;
            return (
              <button
                key={b.id}
                type="button"
                aria-pressed={state === "all"}
                title={`${timeRange(b)} ${b.title}\n${words}`}
                onClick={() => toggleBlock(b.id, true)}
                className={cn(
                  "absolute top-8 flex h-[110px] flex-col items-stretch gap-1 overflow-hidden rounded-lg border bg-card px-2 py-1.5 text-left transition-colors",
                  state === "all" ? "border-primary bg-primary/[0.08]" : state === "some" ? "border-dashed border-primary" : "border-input hover:border-white/30",
                )}
                style={{ left: b.from * zoom + 1, width: Math.max((b.to - b.from) * zoom - 2, 34) }}
              >
                <span className="truncate font-mono text-[10px] tabular-nums text-primary">{timeRange(b)}</span>
                <span className="truncate font-heading text-xs font-semibold">{b.title}</span>
                <span className="line-clamp-3 text-[11px] leading-snug text-subtle">{words}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
