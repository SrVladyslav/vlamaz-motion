import { AlignCenterVertical } from "lucide-react";
import { useEffect, useState } from "react";
import { ContentFields } from "@/components/ContentFields";
import { MediaProps } from "@/components/MediaProps";
import { ColorField, Field, NumField, Section, small } from "@/components/propFields";
import { Switch, Textarea } from "@/components/ui/form";
import { useT } from "@/i18n";
import { readStyle } from "@/lib/style";
import { useStore } from "@/lib/store";
import type { Clip, ComponentInfo, StyleKey, StyleOverride, StylePatch } from "@/lib/types";

/** The content of a text component. Keeps what is typed locally so clearing the box does not jump back to the original. */
function TextField({ stored, content, onChange }: { stored: string | undefined; content: string; onChange: (v: string) => void }) {
  const t = useT();
  const { commit } = useStore.getState();
  const shown = stored === undefined ? content : stored === " " ? "" : stored;
  const [txt, setTxt] = useState(shown);
  useEffect(() => setTxt(shown), [shown]);
  return (
    <div className="flex flex-col gap-1">
      <Textarea
        rows={3}
        value={txt}
        onFocus={commit}
        onChange={(e) => {
          setTxt(e.target.value);
          // an empty override would mean "back to the original", so an empty box is stored as a blank
          onChange(e.target.value === "" ? " " : e.target.value);
        }}
        className="min-h-14 px-2.5 py-2 text-xs"
      />
      <p className="text-[10px] leading-snug text-subtle">{t("comp.textHint")}</p>
    </div>
  );
}

const WEIGHTS = [300, 400, 500, 600, 700, 800, 900];

/**
 * The properties of one component, Figma style: only the fields the component supports (`caps`) are shown.
 * They are saved in the clip's `_style` prop, so they survive reloads and show in the export.
 * `size` and `margin` are the size multiplier and edge margin controls (they live in the layout, not in `_style`).
 */
export function ComponentProps({ clip, item, size, margin }: { clip: Clip; item: ComponentInfo; size: React.ReactNode; margin: React.ReactNode }) {
  const t = useT();
  const { setStyle, resetStyle } = useStore.getState();
  const caps = new Set<StyleKey>(item.caps ?? []);
  const has = (k: StyleKey) => caps.has(k);
  const s: StyleOverride = readStyle(clip.props)[item.id] ?? {};
  const set = (patch: StylePatch) => setStyle(clip.id, item.id, patch, { commit: false });
  const hasText = has("text");
  const hasFont = has("animate") || has("fontSize") || has("weight") || has("align") || has("color");
  // a drawing (SVG) has an outline but no background or sides
  const hasBox = has("bg") || has("borderColor") || has("borderWidth") || has("radius");
  const base = item.rect ? { w: Math.round(item.rect.w / (item.scale || 1)), h: Math.round(item.rect.h / (item.scale || 1)) } : null;
  const isLink = item.type === "link";
  const placement = item.type === "media" ? clip.media?.find((m) => m.id === item.id) : undefined;
  const center = item.movable && item.centerDx !== undefined && (
    <button className="flex items-center gap-1.5 self-start rounded-md border border-input px-2 py-1 text-[11px] hover:bg-white/5" onClick={() => useStore.getState().centerHorizontally(clip.id, [item.id])}>
      <AlignCenterVertical className="size-3.5" />
      {t("comp.centerH")}
    </button>
  );

  if (item.type === "group") {
    return (
      <div className="flex flex-col gap-2.5">
        {center}
        <Section title={t("comp.secSize")}>{size}</Section>
        <Section title={t("comp.secSpacing")}>{margin}</Section>
        <p className="text-[10px] leading-snug text-subtle">{t("comp.groupProps")}</p>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-2.5">
      {center}
      {placement && <MediaProps clip={clip} placement={placement} />}
      {(hasText || hasFont) && !isLink && (
        <Section title={t("comp.secText")}>
          {hasText && <TextField stored={s.text} content={item.content ?? ""} onChange={(v) => set({ text: v })} />}
          {has("color") && (
            <Field label={t("comp.textColor")}>
              <ColorField title={t("comp.textColor")} value={s.color} onChange={(v) => set({ color: v })} />
            </Field>
          )}
          {has("fontSize") && (
            <Field label={t("comp.fontSize")}>
              <NumField value={s.fontSize} min={8} max={400} unit="px" onChange={(v) => set({ fontSize: v })} />
            </Field>
          )}
          {has("weight") && (
            <Field label={t("comp.weight")}>
              <select value={s.weight ?? ""} onChange={(e) => set({ weight: e.target.value ? Number(e.target.value) : undefined })} onFocus={() => useStore.getState().commit()} className={`${small} w-full`}>
                <option value="">{t("comp.auto")}</option>
                {WEIGHTS.map((w) => (
                  <option key={w} value={w}>
                    {w}
                  </option>
                ))}
              </select>
            </Field>
          )}
          {has("align") && (
            <Field label={t("comp.align")}>
              <select value={s.align ?? ""} onChange={(e) => set({ align: (e.target.value || undefined) as StyleOverride["align"] })} onFocus={() => useStore.getState().commit()} className={`${small} w-full`}>
                <option value="">{t("comp.auto")}</option>
                <option value="left">{t("comp.alignLeft")}</option>
                <option value="center">{t("comp.alignCenter")}</option>
                <option value="right">{t("comp.alignRight")}</option>
              </select>
            </Field>
          )}
          {has("animate") && (
            <Field label={t("comp.animate")} hint={t("comp.animateHint")}>
              <div className="flex items-center gap-2">
                <Switch checked={s.animate !== false} onCheckedChange={(v) => setStyle(clip.id, item.id, { animate: v ? undefined : false })} />
                <span className="text-[10px] leading-snug text-subtle">{s.animate === false ? t("comp.animateOff") : t("comp.animateScript")}</span>
              </div>
            </Field>
          )}
        </Section>
      )}
      {isLink && has("color") && (
        <Section title={t("comp.secFill")}>
          <Field label={t("comp.linkColor")}>
            <ColorField title={t("comp.linkColor")} value={s.color} onChange={(v) => set({ color: v })} />
          </Field>
        </Section>
      )}

      {(has("w") || has("h") || item.movable) && (
        <Section title={t("comp.secSize")}>
          {has("w") && (
            <Field label={t("comp.width")}>
              <NumField value={s.w} min={1} max={4000} unit="px" placeholder={base ? String(base.w) : undefined} onChange={(v) => set({ w: v })} />
            </Field>
          )}
          {has("h") && (
            <Field label={t("comp.height")}>
              <NumField value={s.h} min={1} max={4000} unit="px" placeholder={base ? String(base.h) : undefined} onChange={(v) => set({ h: v })} />
            </Field>
          )}
          {item.movable && size}
        </Section>
      )}

      <ContentFields item={item} style={s} set={set} />

      {hasBox && (
        <Section title={t("comp.secFill")}>
          {has("bg") && (
            <Field label={t("comp.bg")}>
              <ColorField title={t("comp.bg")} value={s.bg} onChange={(v) => set({ bg: v })} />
            </Field>
          )}
          {has("borderColor") && (
            <Field label={t("comp.borderColor")}>
              <ColorField title={t("comp.borderColor")} value={s.borderColor} onChange={(v) => set({ borderColor: v })} />
            </Field>
          )}
          {has("borderWidth") && (
            <Field label={t("comp.borderWidth")}>
              <NumField value={s.borderWidth} min={0} max={40} unit="px" onChange={(v) => set({ borderWidth: v })} />
            </Field>
          )}
          {has("borderStyle") && (
            <Field label={t("comp.borderStyle")}>
              <select value={s.borderStyle ?? ""} onChange={(e) => set({ borderStyle: (e.target.value || undefined) as StyleOverride["borderStyle"] })} onFocus={() => useStore.getState().commit()} className={`${small} w-full`}>
                <option value="">{t("comp.auto")}</option>
                <option value="solid">{t("comp.styleSolid")}</option>
                <option value="dashed">{t("comp.styleDashed")}</option>
                <option value="dotted">{t("comp.styleDotted")}</option>
                <option value="none">{t("comp.styleNone")}</option>
              </select>
            </Field>
          )}
          {has("borderSide") && (
            <Field label={t("comp.borderSide")} hint={t("comp.borderSideHint")}>
              <select value={s.borderSide ?? ""} onChange={(e) => set({ borderSide: (e.target.value || undefined) as StyleOverride["borderSide"] })} onFocus={() => useStore.getState().commit()} className={`${small} w-full`}>
                <option value="">{t("comp.sideAll")}</option>
                <option value="top">{t("comp.sideTop")}</option>
                <option value="right">{t("comp.alignRight")}</option>
                <option value="bottom">{t("comp.sideBottom")}</option>
                <option value="left">{t("comp.alignLeft")}</option>
              </select>
            </Field>
          )}
          {has("radius") && (
            <Field label={t("comp.radius")}>
              <NumField value={s.radius} min={0} max={400} unit="px" onChange={(v) => set({ radius: v })} />
            </Field>
          )}
        </Section>
      )}

      {(has("padX") || has("padY") || (item.movable && !item.local)) && (
        <Section title={t("comp.secSpacing")}>
          {has("padX") && (
            <Field label={t("comp.padX")} hint={t("comp.paddingHint")}>
              <NumField value={s.padX} min={0} max={400} unit="px" onChange={(v) => set({ padX: v })} />
            </Field>
          )}
          {has("padY") && (
            <Field label={t("comp.padY")} hint={t("comp.paddingHint")}>
              <NumField value={s.padY} min={0} max={400} unit="px" onChange={(v) => set({ padY: v })} />
            </Field>
          )}
          {margin}
        </Section>
      )}

      {has("opacity") && (
        <Section title={t("comp.secAppearance")}>
          <Field label={t("comp.opacity")}>
            <div className="flex items-center gap-2">
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={s.opacity ?? 1}
                onPointerDown={() => useStore.getState().commit()}
                onChange={(e) => set({ opacity: Number(e.target.value) >= 1 ? undefined : Number(e.target.value) })}
                className="min-w-0 flex-1"
              />
              <span className="w-9 text-right text-[11px] tabular-nums text-subtle">{Math.round((s.opacity ?? 1) * 100)}%</span>
            </div>
          </Field>
        </Section>
      )}


      {Object.keys(s).length > 0 && (
        <button className="self-start text-[11px] text-primary underline-offset-2 hover:underline" onClick={() => resetStyle(clip.id, item.id)}>
          {t("comp.resetStyle")}
        </button>
      )}
    </div>
  );
}
