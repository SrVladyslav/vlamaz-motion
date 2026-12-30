import * as SelectPrimitive from "@radix-ui/react-select";
import { Check, ChevronDown, Pause, Play } from "lucide-react";
import { useRef } from "react";
import { useT } from "@/i18n";
import { cn } from "@/lib/utils";

export interface SoundOption {
  value: string;
  label: string;
  /** False for rows that are not a sound ("Automatic", "None"): no play button. */
  sound?: boolean;
}

export interface SoundGroup {
  label?: string;
  options: SoundOption[];
}

/** Radix allows no empty value: the empty choice travels under this name. */
const EMPTY = "__empty__";

/**
 * The select of a sound: `ui/select.tsx` with group headings and a play button on every row, so a sound is heard
 * before it is picked. The button does not pick or close; with the keyboard, the Right arrow plays the row.
 */
export function SoundSelect({
  value,
  onValueChange,
  groups,
  onPlay,
  playing,
  className,
  disabled,
  "aria-label": ariaLabel,
}: {
  value: string;
  onValueChange: (v: string) => void;
  groups: SoundGroup[];
  onPlay: (value: string) => void;
  /** The sound being heard, when the player can stop it. */
  playing?: string | null;
  className?: string;
  disabled?: boolean;
  "aria-label"?: string;
}) {
  const t = useT();
  const content = useRef<HTMLDivElement>(null);
  const encode = (v: string) => v || EMPTY;
  return (
    <SelectPrimitive.Root value={encode(value)} onValueChange={(v) => onValueChange(v === EMPTY ? "" : v)} disabled={disabled}>
      <SelectPrimitive.Trigger
        aria-label={ariaLabel}
        className={cn(
          "group flex h-9 w-full min-w-0 items-center justify-between gap-2 rounded-xl border-2 border-input bg-panel px-2.5 text-left text-xs outline-none transition-colors hover:border-white/25 focus-visible:border-primary/70 data-[state=open]:border-primary/70 disabled:cursor-not-allowed disabled:opacity-50",
          className,
        )}
      >
        <span className="min-w-0 truncate">
          <SelectPrimitive.Value />
        </span>
        <SelectPrimitive.Icon asChild>
          <ChevronDown className="size-3.5 shrink-0 text-subtle transition-transform duration-200 group-data-[state=open]:rotate-180" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          ref={content}
          position="popper"
          sideOffset={4}
          onKeyDown={(e) => {
            if (e.key !== "ArrowRight") return;
            const row = content.current?.querySelector<HTMLElement>("[data-highlighted][data-sound]");
            if (row) onPlay(row.dataset.sound!);
          }}
          className="z-[60] max-h-[min(24rem,var(--radix-select-content-available-height))] w-max min-w-[var(--radix-select-trigger-width)] max-w-80 overflow-hidden rounded-xl border border-input bg-panel p-1 shadow-xl"
        >
          <SelectPrimitive.Viewport>
            {groups.map((g, i) => (
              <SelectPrimitive.Group key={g.label ?? i}>
                {g.label && <SelectPrimitive.Label className="px-3 pb-1 pt-2 text-[13px] font-semibold text-foreground">{g.label}</SelectPrimitive.Label>}
                {g.options.map((o) => (
                  <SelectPrimitive.Item
                    key={o.value}
                    value={encode(o.value)}
                    data-sound={o.sound === false ? undefined : o.value}
                    className={cn(
                      "relative flex min-h-9 w-full cursor-pointer select-none items-center gap-2 rounded-lg py-1 pr-1 text-[13px] text-foreground outline-none transition-colors data-[highlighted]:bg-foreground data-[highlighted]:text-background",
                      g.label ? "pl-6" : "pl-3",
                    )}
                  >
                    <span className="min-w-0 flex-1 truncate">
                      <SelectPrimitive.ItemText>{o.label}</SelectPrimitive.ItemText>
                    </span>
                    <SelectPrimitive.ItemIndicator>
                      <Check className="size-3.5 text-primary" />
                    </SelectPrimitive.ItemIndicator>
                    {o.sound !== false && (
                      <button
                        type="button"
                        tabIndex={-1}
                        title={t("lib.play")}
                        aria-label={`${t("lib.play")}: ${o.label}`}
                        className="flex size-7 shrink-0 items-center justify-center rounded-md hover:bg-primary hover:text-primary-foreground"
                        // the row picks on pointer up and on click: neither may reach it
                        onPointerDown={(e) => {
                          e.preventDefault();
                          e.stopPropagation();
                        }}
                        onPointerUp={(e) => e.stopPropagation()}
                        onClick={(e) => {
                          e.stopPropagation();
                          onPlay(o.value);
                        }}
                      >
                        {playing === o.value ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                      </button>
                    )}
                  </SelectPrimitive.Item>
                ))}
              </SelectPrimitive.Group>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  );
}
