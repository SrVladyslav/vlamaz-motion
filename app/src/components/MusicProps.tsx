import { AudioLines, ChevronDown, Loader2, Save, Trash2, X } from "lucide-react";
import { useState } from "react";
import { LevelLine, Waveform } from "@/components/MusicCurves";
import { Button } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/info-tip";
import { Input, Label, Switch } from "@/components/ui/form";
import { useT, type TKey } from "@/i18n";
import { dragPointer } from "@/lib/dragPointer";
import { addKey, clearKeys, dbToPos, FADE_PRESETS, fadeShape, fileAt, keysInside, loudestDb, MAX_DB, MAX_SPEED, MIN_DB, MIN_SPEED, moveKey, posToDb, removeKey, replace, setFade, setSpeed, setVolume, timeOf } from "@/lib/music";
import { useStore } from "@/lib/store";
import type { MusicBlock } from "@/lib/types";
import { useMusicPeaks } from "@/lib/useMusicPeaks";
import { cn } from "@/lib/utils";

/** A preset picked on a block without a fade gives it this many seconds. */
const FADE_SECONDS = 2;
const PRESETS_KEY = "vm.fadePresets";
type Points = [number, number][];
type Side = "fadeIn" | "fadeOut";

function loadPresets(): Points[] {
  try {
    const list: unknown = JSON.parse(localStorage.getItem(PRESETS_KEY) ?? "[]");
    return Array.isArray(list) ? list.filter((p): p is Points => Array.isArray(p) && p.every((x) => Array.isArray(x) && Number.isFinite(x[0]) && Number.isFinite(x[1]))) : [];
  } catch {
    return [];
  }
}

/** One change of the block; `commit` false for the middle of a drag. */
function change(id: string, next: (b: MusicBlock) => MusicBlock, commit = true) {
  useStore.getState().editMusic((list) => list.map((b) => (b.id === id ? next(b) : b)), { commit });
}

const curvePath = (points: Points, mirrored: boolean) =>
  `M${Array.from({ length: 41 }, (_, i) => `${((i / 40) * 100).toFixed(1)},${((1 - fadeShape(points, mirrored ? 1 - i / 40 : i / 40)) * 100).toFixed(2)}`).join("L")}`;

/** The square graph of one fade. Time runs left to right, so the fade out is the curve mirrored. */
function FadeGraph({ block, side }: { block: MusicBlock; side: Side }) {
  const t = useT();
  const points = block[side].points;
  const out = side === "fadeOut";
  const spot = (e: { clientX: number; clientY: number }, r: DOMRect): [number, number] => {
    const x = Math.max(0.02, Math.min(0.98, (e.clientX - r.left) / r.width));
    return [out ? 1 - x : x, Math.max(0, Math.min(1, 1 - (e.clientY - r.top) / r.height))];
  };
  const press = (e: React.PointerEvent, index: number | null) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const r = (e.currentTarget.closest("[data-graph]") as HTMLElement).getBoundingClientRect();
    let list = points;
    let i = index;
    if (i === null) {
      const at = spot(e, r);
      list = [...points, at].sort((a, b) => a[0] - b[0]);
      i = list.indexOf(at);
      const seconds = block[side].seconds || FADE_SECONDS;
      change(block.id, (b) => setFade(b, side, { points: list, seconds }));
    }
    const at = i;
    dragPointer(e, (_, __, first, ev) => {
      const [x, y] = spot(ev, r);
      // a point stays between its neighbours
      const next = list.map((p, k): [number, number] => (k === at ? [Math.max(list[k - 1]?.[0] ?? 0.02, Math.min(list[k + 1]?.[0] ?? 0.98, x)), y] : p));
      change(block.id, (b) => setFade(b, side, { points: next }), first && index !== null);
    });
  };
  return (
    <div data-graph className="relative aspect-square w-full cursor-crosshair rounded-lg border border-input bg-panel text-cyan" onPointerDown={(e) => press(e, null)} title={t("music.graphHint")}>
      <svg className="pointer-events-none absolute inset-0 size-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none">
        {[25, 50, 75].map((v) => (
          <path key={v} d={`M${v},0V100M0,${v}H100`} stroke="white" strokeOpacity={0.07} vectorEffect="non-scaling-stroke" />
        ))}
        <path d={`${curvePath(points, out)}L100,100L0,100Z`} fill="currentColor" opacity={0.15} />
        <path d={curvePath(points, out)} fill="none" stroke="currentColor" strokeWidth={2} vectorEffect="non-scaling-stroke" />
      </svg>
      {points.map((p, i) => (
        <span
          key={i}
          role="button"
          onPointerDown={(e) => press(e, i)}
          onDoubleClick={() => change(block.id, (b) => setFade(b, side, { points: b[side].points.filter((_, k) => k !== i) }))}
          className="absolute size-3 -translate-x-1/2 -translate-y-1/2 cursor-move rounded-full border-2 border-cyan bg-background hover:bg-cyan"
          style={{ left: `${(out ? 1 - p[0] : p[0]) * 100}%`, top: `${(1 - p[1]) * 100}%` }}
        />
      ))}
    </div>
  );
}

function FadeSection({ block, side, presets, savePresets }: { block: MusicBlock; side: Side; presets: Points[]; savePresets: (list: Points[]) => void }) {
  const t = useT();
  const fade = block[side];
  const pick = (points: Points) => change(block.id, (b) => setFade(b, side, { points, seconds: b[side].seconds || FADE_SECONDS }));
  const tile = (points: Points, label: string, mine?: number) => (
    <div key={label} className="group relative">
      <button
        type="button"
        title={label}
        aria-label={label}
        onClick={() => pick(points)}
        className={cn("block aspect-square w-full rounded-md border bg-panel p-1 text-cyan transition-colors hover:border-cyan", JSON.stringify(points) === JSON.stringify(fade.points) ? "border-primary text-primary" : "border-input")}
      >
        <svg className="size-full overflow-visible" viewBox="0 0 100 100" preserveAspectRatio="none">
          <path d={curvePath(points, side === "fadeOut")} fill="none" stroke="currentColor" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
        </svg>
      </button>
      {mine !== undefined && (
        <button type="button" title={t("music.removePreset")} onClick={() => savePresets(presets.filter((_, i) => i !== mine))} className="absolute -right-1 -top-1 rounded-full bg-black/80 p-px opacity-0 group-hover:opacity-100">
          <X className="size-2.5" />
        </button>
      )}
    </div>
  );
  return (
    // an accordion, closed until its title is clicked, like the ones of a clip's properties
    <details className="group/fade border-b border-border px-3 py-3">
      <summary className="cursor-pointer list-none rounded transition-colors hover:text-foreground [&::-webkit-details-marker]:hidden">
        <h3 className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-subtle">
          {t(`music.${side}`)}
          {fade.seconds > 0 && (
            <span className="font-mono normal-case tracking-normal">
              {Math.round(fade.seconds * 10) / 10} {t("unit.s")}
            </span>
          )}
          <ChevronDown className="ml-auto size-3.5 transition-transform group-open/fade:rotate-180" />
        </h3>
      </summary>
      <div className="mt-2.5 flex flex-col gap-2">
        <label className="flex items-center justify-end gap-1.5 text-[11px] text-subtle">
          {t("music.seconds")}
          <Input type="number" min={0} max={block.length} step={0.1} value={Math.round(fade.seconds * 10) / 10} onFocus={() => useStore.getState().commit()} onChange={(e) => change(block.id, (b) => setFade(b, side, { seconds: Number(e.target.value) || 0 }), false)} className="h-7 w-20" />
        </label>
        <FadeGraph block={block} side={side} />
        <div className="grid grid-cols-4 gap-1.5">
          {(Object.keys(FADE_PRESETS) as (keyof typeof FADE_PRESETS)[]).map((name) => tile(FADE_PRESETS[name], t(`music.preset.${name}` as TKey)))}
          {presets.map((p, i) => tile(p, t("music.preset.mine", { n: i + 1 }), i))}
        </div>
        <Button variant="ghost" size="sm" disabled={!fade.points.length} onClick={() => savePresets([...presets, fade.points].slice(-8))}>
          <Save /> {t("music.savePreset")}
        </Button>
      </div>
    </details>
  );
}

/** The whole block with its level: click to add a keyframe, drag one to change it, double click to delete it. */
function VolumeGraph({ block }: { block: MusicBlock }) {
  const t = useT();
  const peaks = useMusicPeaks(block.itemId);
  const selected = useStore((s) => s.selectedKey);
  const { selectMusic } = useStore.getState();
  const key = selected === null ? undefined : block.keys[selected];
  const spot = (e: { clientX: number; clientY: number }, r: DOMRect) => ({ at: fileAt(block, ((e.clientX - r.left) / r.width) * block.length), db: posToDb(1 - (e.clientY - r.top) / r.height) });
  const press = (e: React.PointerEvent, index: number | null) => {
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    (document.activeElement as HTMLElement | null)?.blur?.();
    const r = (e.currentTarget.closest("[data-graph]") as HTMLElement).getBoundingClientRect();
    let i = index;
    if (i === null) {
      const { at, db } = spot(e, r);
      const added = addKey(block, at, db);
      change(block.id, () => added.block);
      i = added.index;
    }
    const at = i;
    selectMusic(block.id, at);
    dragPointer(e, (_, __, first, ev) => {
      const next = spot(ev, r);
      change(block.id, (b) => moveKey(b, at, next.at, next.db), first && index !== null);
    });
  };
  const remove = (i: number) => {
    change(block.id, (b) => removeKey(b, i));
    selectMusic(block.id);
  };
  return (
    <>
      <div data-graph className="relative h-32 w-full cursor-crosshair rounded-lg border border-input bg-panel text-cyan" onPointerDown={(e) => press(e, null)} title={t("music.graphHint")}>
        <Waveform block={block} peaks={peaks} />
        <span className="pointer-events-none absolute inset-x-0 border-t border-dashed border-white/20" style={{ top: `${(1 - dbToPos(0)) * 100}%` }}>
          <span className="absolute right-1 -top-3.5 font-mono text-[9px] text-subtle">0 dB</span>
        </span>
        <LevelLine block={block} />
        {keysInside(block).map((k) => (
          <span
            key={k.index}
            role="button"
            title={`${k.db.toFixed(1)} dB`}
            onPointerDown={(e) => press(e, k.index)}
            onDoubleClick={() => remove(k.index)}
            className={cn("absolute size-3 -translate-x-1/2 -translate-y-1/2 cursor-move rounded-full border-2 border-cyan bg-background", selected === k.index && "border-primary bg-primary")}
            style={{ left: `${(timeOf(block, k.at) / block.length) * 100}%`, top: `${(1 - dbToPos(k.db)) * 100}%` }}
          />
        ))}
      </div>
      {key && (
        <div className="flex items-end gap-2">
          <label className="flex flex-1 flex-col gap-1">
            <Label>{t("music.keyTime")}</Label>
            <Input type="number" step={0.1} min={0} max={block.length} value={Math.round(timeOf(block, key.at) * 100) / 100} onFocus={() => useStore.getState().commit()} onChange={(e) => change(block.id, (b) => moveKey(b, selected!, fileAt(b, Number(e.target.value)), key.db), false)} className="h-8" />
          </label>
          <label className="flex flex-1 flex-col gap-1">
            <Label>dB</Label>
            <Input type="number" step={0.5} min={MIN_DB} max={MAX_DB} value={key.db} onFocus={() => useStore.getState().commit()} onChange={(e) => change(block.id, (b) => moveKey(b, selected!, key.at, Number(e.target.value)), false)} className="h-8" />
          </label>
          <Button variant="ghost" size="icon-sm" title={t("music.deleteKey")} onClick={() => remove(selected!)}>
            <Trash2 />
          </Button>
        </div>
      )}
      {block.keys.length > 0 && (
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            change(block.id, clearKeys);
            selectMusic(block.id);
          }}
        >
          <X /> {t("music.clearKeys")}
        </Button>
      )}
    </>
  );
}

/** The properties of the picked music block. */
export function MusicProps({ block }: { block: MusicBlock }) {
  const t = useT();
  const item = useStore((s) => s.project?.library.find((i) => i.id === block.itemId) ?? s.sharedEffects.find((i) => i.id === block.itemId));
  const adapting = useStore((s) => s.adaptingMusic);
  const [presets, setPresets] = useState(loadPresets);
  const savePresets = (list: Points[]) => {
    localStorage.setItem(PRESETS_KEY, JSON.stringify(list));
    setPresets(list);
  };
  const volume = loudestDb(block);
  const setDb = (db: number) => change(block.id, (b) => setVolume(b, db), false);
  const heading = "text-[11px] font-semibold uppercase tracking-wider text-subtle";
  // a slower block is longer: not where that would break the overlap rules
  const applySpeed = (speed: number) => {
    if (Number.isFinite(speed) && speed > 0 && speed !== block.speed) useStore.getState().editMusic((list) => replace(list, setSpeed(block, speed)));
  };

  return (
    <aside className="flex w-[330px] shrink-0 flex-col overflow-y-auto border-l border-border bg-background">
      <div className="flex items-center gap-2 border-b border-border px-3 py-3">
        <AudioLines className="size-4 shrink-0 text-cyan" />
        <h2 className="min-w-0 flex-1 truncate font-heading text-sm font-semibold">{item?.name ?? t("music.missing")}</h2>
        <Button variant="ghost" size="icon-sm" title={t("music.delete")} onClick={() => useStore.getState().removeMusic(block.id)}>
          <Trash2 />
        </Button>
        <Button variant="ghost" size="icon-sm" title={t("common.close")} onClick={() => useStore.getState().selectMusic(null)}>
          <X />
        </Button>
      </div>

      <section className="flex flex-col gap-2.5 border-b border-border px-3 py-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-1">
            <h3 className={heading}>{t("music.volume")}</h3>
            {block.keys.length > 0 && <InfoTip label={t("music.volume")}>{t("music.volumeKeys")}</InfoTip>}
          </div>
          <label className="flex items-center gap-2 text-[11px] text-subtle">
            {t("music.mute")}
            <Switch checked={block.muted} onCheckedChange={(muted) => change(block.id, (b) => ({ ...b, muted }))} />
          </label>
        </div>
        <div className="flex items-center gap-2">
          <input type="range" aria-label={t("music.volume")} className="min-w-0 flex-1" min={MIN_DB} max={MAX_DB} step={0.5} value={volume} onPointerDown={() => useStore.getState().commit()} onKeyDown={() => useStore.getState().commit()} onChange={(e) => setDb(Number(e.target.value))} />
          <Input type="number" min={MIN_DB} max={MAX_DB} step={0.5} value={volume} onFocus={() => useStore.getState().commit()} onChange={(e) => setDb(Number(e.target.value))} className="h-8 w-20" />
          <span className="text-[11px] text-subtle">dB</span>
        </div>
        <Button variant="outline" disabled={!!adapting} title={t("music.adaptHint")} onClick={() => void useStore.getState().adaptMusic(block.id)}>
          {adapting === block.id ? <Loader2 className="animate-spin" /> : <AudioLines />} {t(adapting === block.id ? "music.adapting" : "music.adapt")}
        </Button>
        <p className="text-[11px] leading-snug text-subtle">{t("music.adaptHint")}</p>
      </section>

      <section className="flex flex-col gap-2 border-b border-border px-3 py-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1">
            <h3 className={heading}>{t("music.speed")}</h3>
            <InfoTip label={t("music.speed")}>{t("music.speedHint")}</InfoTip>
          </div>
          <div className="flex items-center gap-1.5">
            {/* applied on Enter or on leaving: typing "0.7" passes through "0" */}
            <Input
              key={`${block.id}-${block.speed}`}
              type="number"
              aria-label={t("music.speed")}
              min={MIN_SPEED}
              max={MAX_SPEED}
              step={0.05}
              defaultValue={block.speed}
              onBlur={(e) => applySpeed(Number(e.target.value))}
              onKeyDown={(e) => e.key === "Enter" && applySpeed(Number(e.currentTarget.value))}
              className="h-7 w-20"
            />
            <span className="text-[11px] text-subtle">x</span>
            <Button variant="ghost" size="sm" disabled={block.speed === 1} onClick={() => applySpeed(1)}>
              {t("music.speedReset")}
            </Button>
          </div>
        </div>
      </section>

      <section className="flex flex-col gap-2 border-b border-border px-3 py-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className={heading}>{t("music.graph")}</h3>
          <InfoTip label={t("music.graph")}>{t("music.graphHint")}</InfoTip>
        </div>
        <VolumeGraph block={block} />
      </section>

      <FadeSection block={block} side="fadeIn" presets={presets} savePresets={savePresets} />
      <FadeSection block={block} side="fadeOut" presets={presets} savePresets={savePresets} />
    </aside>
  );
}
