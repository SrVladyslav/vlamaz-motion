import { Plus } from "lucide-react";
import { useT } from "@/i18n";
import { addColor, cssVar, paletteList, parseColor, toHex } from "@/lib/palette";
import { useStore } from "@/lib/store";
import type { StyleTemplate } from "@/lib/types";
import { cn } from "@/lib/utils";

/** The open project's style template, as saved (without the camera overrides). */
export function useProjectStyle(): StyleTemplate | undefined {
  const styles = useStore((s) => s.styles);
  const styleId = useStore((s) => s.project?.styleId);
  return styles.find((s) => s.id === styleId) ?? styles[0];
}

/** `var(--accent)` or a literal color -> `#RRGGBB`, or null when it is not one of the style's or a color. */
export function resolveColor(value: string, style: StyleTemplate | undefined): string | null {
  const token = /^var\(\s*(--[\w-]+)\s*\)$/.exec(value.trim());
  const literal = token ? style && paletteList(style).find((c) => cssVar(c.key) === token[1])?.value : value;
  const color = literal ? parseColor(literal) : null;
  return color ? toHex(color.rgb) : null;
}

/**
 * The style's primary and secondary colors, to pick from. Picking is free: any other color can still be typed,
 * and "+" keeps such a color in the palette for the next clips.
 */
export function PaletteSwatches({ value, onPick }: { value: string | undefined; onPick: (token: string, hex: string) => void }) {
  const t = useT();
  const style = useProjectStyle();
  if (!style) return null;
  const colors = paletteList(style);
  const now = value ? resolveColor(value, style) : null;
  const unknown = now !== null && !colors.some((c) => resolveColor(c.value, style) === now);
  const group = (secondary: boolean) =>
    colors
      .filter((c) => c.secondary === secondary)
      .map((c) => {
        const token = `var(${cssVar(c.key)})`;
        return (
          <button
            key={c.key}
            type="button"
            title={`${c.key} ${c.value}${c.note ? ` · ${c.note}` : ""}`}
            aria-label={c.key}
            onClick={() => onPick(token, c.value)}
            className={cn("size-4 rounded border border-border", value === token && "ring-2 ring-primary")}
            style={{ background: c.value }}
          />
        );
      });
  return (
    <div className="flex flex-wrap items-center gap-1">
      {group(false)}
      <span className="mx-0.5 h-4 w-px bg-border" />
      {group(true)}
      {unknown && (
        <button
          type="button"
          title={t("style.addToPalette")}
          onClick={() => void useStore.getState().saveStyle(addColor(style, "custom", now, true).style)}
          className="flex size-4 items-center justify-center rounded border border-dashed border-border text-subtle hover:text-foreground"
        >
          <Plus className="size-3" />
        </button>
      )}
    </div>
  );
}
