import { Link2, Unlink2 } from "lucide-react";
import { useState } from "react";
import { Field, Section, small } from "@/components/propFields";
import { Input, Switch } from "@/components/ui/form";
import { useT, type TKey } from "@/i18n";
import { MIN_SIDE } from "@/lib/mediaPlacement";
import { useStore } from "@/lib/store";
import type { Clip, MediaFit, MediaPlacement } from "@/lib/types";

const FITS: MediaFit[] = ["contain", "cover", "fill", "none", "scale-down"];
const STEPS = ["0%", "50%", "100%"];

function Num({ value, step = 1, min, onChange, label }: { value: number | undefined; step?: number; min?: number; label: string; onChange: (v: number | undefined) => void }) {
  return (
    <Input
      type="number"
      aria-label={label}
      className={small}
      step={step}
      min={min}
      value={value === undefined ? "" : Math.round(value * 100) / 100}
      onFocus={() => useStore.getState().commit()}
      onChange={(e) => {
        const n = e.target.value === "" ? undefined : Number(e.target.value);
        if (n === undefined || Number.isFinite(n)) onChange(n);
      }}
    />
  );
}

/** The box, fit, time and sound of one video or photo in a clip. */
export function MediaProps({ clip, placement: m }: { clip: Clip; placement: MediaPlacement }) {
  const t = useT();
  const item = useStore((s) => s.project?.library.find((i) => i.id === m.itemId));
  const { updateMedia, commit } = useStore.getState();
  const [locked, setLocked] = useState(true);
  const set = (patch: Partial<MediaPlacement>) => updateMedia(clip.id, m.id, patch, { commit: false });
  const resize = (side: "w" | "h", v: number | undefined) => {
    if (v === undefined || v < MIN_SIDE) return;
    const other = side === "w" ? "h" : "w";
    set({ [side]: v, ...(locked && m[side] > 0 ? { [other]: Math.round((m[other] * v * 100) / m[side]) / 100 } : {}) });
  };

  return (
    <Section title={t("media.section")}>
      <Field label="X">
        <Num label="X" value={m.x} onChange={(v) => v !== undefined && set({ x: v })} />
      </Field>
      <Field label="Y">
        <Num label="Y" value={m.y} onChange={(v) => v !== undefined && set({ y: v })} />
      </Field>
      <Field label={t("comp.width")}>
        <Num label={t("comp.width")} value={m.w} min={MIN_SIDE} onChange={(v) => resize("w", v)} />
      </Field>
      <Field label={t("comp.height")}>
        <Num label={t("comp.height")} value={m.h} min={MIN_SIDE} onChange={(v) => resize("h", v)} />
      </Field>
      <Field label={t("media.lock")}>
        <button type="button" aria-pressed={locked} title={t("media.lock")} onClick={() => setLocked(!locked)} className={`${small} flex items-center`}>
          {locked ? <Link2 className="size-3.5 text-primary" /> : <Unlink2 className="size-3.5 text-subtle" />}
        </button>
      </Field>
      <Field label={t("media.fit")} hint={t("media.fitHint")}>
        <select
          className={`${small} w-full`}
          value={m.fit}
          onChange={(e) => {
            commit();
            set({ fit: e.target.value as MediaFit });
          }}
        >
          {FITS.map((f) => (
            <option key={f} value={f}>
              {t(`media.fit.${f}` as TKey)}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t("media.position")}>
        <div className="grid w-fit grid-cols-3 gap-0.5">
          {STEPS.flatMap((y) =>
            STEPS.map((x) => {
              const value = `${x} ${y}`;
              return (
                <button
                  key={value}
                  type="button"
                  aria-label={`${t("media.position")} ${value}`}
                  aria-pressed={m.position === value}
                  className={`size-4 rounded-sm border ${m.position === value ? "border-primary bg-primary" : "border-input bg-panel hover:bg-white/10"}`}
                  onClick={() => {
                    commit();
                    set({ position: value });
                  }}
                />
              );
            }),
          )}
        </div>
      </Field>
      <Field label={t("media.overflow")} hint={t("media.overflowHint")}>
        <select
          className={`${small} w-full`}
          value={m.overflow}
          onChange={(e) => {
            commit();
            set({ overflow: e.target.value as MediaPlacement["overflow"] });
          }}
        >
          <option value="hidden">{t("media.overflow.hidden")}</option>
          <option value="visible">{t("media.overflow.visible")}</option>
        </select>
      </Field>
      <Field label={t("media.at")}>
        <Num label={t("media.at")} value={m.at} step={0.1} min={0} onChange={(v) => set({ at: Math.max(0, Math.min(v ?? 0, clip.durationSec - 0.1)) })} />
      </Field>
      <Field label={t("media.until")} hint={t("media.untilHint")}>
        <Num label={t("media.until")} value={m.until} step={0.1} min={0} onChange={(v) => set({ until: v === undefined || v >= clip.durationSec ? undefined : Math.max(v, 0) })} />
      </Field>
      {item && item.media !== "image" && (
        <>
          <Field label={t("media.muted")}>
            <Switch
              checked={m.muted}
              onCheckedChange={(v) => {
                commit();
                set({ muted: v });
              }}
            />
          </Field>
          <Field label={t("media.volume")}>
            <div className="flex items-center gap-2">
              <input type="range" aria-label={t("media.volume")} className="h-1 min-w-0 flex-1" min={0} max={1} step={0.01} value={m.volume} disabled={m.muted} onPointerDown={commit} onChange={(e) => set({ volume: Number(e.target.value) })} />
              <span className="w-8 text-right font-mono text-[10px] tabular-nums text-subtle">{Math.round(m.volume * 100)}%</span>
            </div>
          </Field>
        </>
      )}
    </Section>
  );
}
