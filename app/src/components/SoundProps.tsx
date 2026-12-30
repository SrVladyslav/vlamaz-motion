import { Pause, Play } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/form";
import { SoundSelect } from "@/components/ui/sound-select";
import { useT, type TKey } from "@/i18n";
import { cueEvent, cueSound, defaultEffect, EDGES, effectsOf, effectsOn } from "@/lib/sfx";
import { useStore } from "@/lib/store";
import type { Clip, CueEdge, LibraryItem } from "@/lib/types";
import { effectUrl, useSound } from "@/lib/useSound";

/** "Apply effects" of one component, and the sound of its start and of its end. */
export function SoundProps({ clip, componentId }: { clip: Clip; componentId: string }) {
  const item = { id: componentId };
  const t = useT();
  const events = useStore((s) => s.events);
  const shared = useStore((s) => s.sharedEffects);
  const library = useStore((s) => s.project!.library);
  const { setSfx } = useStore.getState();
  const { playing, toggle } = useSound();
  const effects = effectsOf(library, shared);
  const on = effectsOn(clip, item.id, events);
  const choice = clip.sfx?.user?.[item.id] ?? {};
  const measured = clip.sfx?.times?.at[item.id];
  // measured over the whole animation; a cut clip shows a part of it
  const from = clip.trim?.from ?? 0;
  const times = measured && ([Math.max(0, measured[0] - from), measured[1] == null ? null : Math.max(0, measured[1] - from)] as typeof measured);
  const play = (key: string, effect: LibraryItem | null | undefined) => effect && void toggle(key, () => effectUrl(effect));

  const autoLabel = (edge: CueEdge) => {
    const event = cueEvent(clip, item.id, edge, events);
    if (!event) return t("sfx.autoNone");
    // what "automatic" gives while the switch is as it is now
    const sound = choice.on || event.auto ? defaultEffect(event.key, events, effects) : null;
    return t("sfx.auto", { event: event.key, sound: sound?.name ?? t("sfx.silent") });
  };

  return (
    <div className="flex flex-col gap-2 border-t border-border/60 pt-2">
      <label className="flex items-center justify-between gap-2" title={t("sfx.applyHint")}>
        <span className="text-[10px] font-semibold uppercase tracking-wider text-subtle">{t("sfx.apply")}</span>
        <Switch checked={on} onCheckedChange={(v) => setSfx(clip.id, item.id, { on: v })} />
      </label>
      {on &&
        EDGES.map((edge) => {
          const stays = edge === "end" && !!times && times[1] === null;
          const sound = stays ? null : cueSound(clip, item.id, edge, events, effects);
          return (
            <div key={edge} className="grid grid-cols-[48px_1fr_auto] items-center gap-2" title={stays ? t("sfx.stays") : undefined}>
              <span className="text-[11px] text-subtle">{t(`sfx.${edge}` as TKey)}</span>
              <SoundSelect
                aria-label={t(`sfx.${edge}` as TKey)}
                value={choice[edge] ?? ""}
                disabled={stays}
                onValueChange={(v) => setSfx(clip.id, item.id, { [edge]: v || undefined })}
                onPlay={(v) => play(`${edge}:${v}`, v ? effects.find((i) => i.id === v) : sound)}
                playing={playing?.startsWith(`${edge}:`) ? playing.slice(edge.length + 1) : null}
                className="h-7"
                groups={[
                  {
                    options: [
                      // "automatic" is heard when it gives a sound
                      { value: "", label: stays ? t("sfx.stays") : autoLabel(edge), sound: !choice[edge] && !!sound },
                      { value: "none", label: t("sfx.none"), sound: false },
                      ...effects.map((i) => ({ value: i.id, label: i.name })),
                    ],
                  },
                ]}
              />
              <Button variant="ghost" size="icon-sm" className="size-6" disabled={!sound} title={t("lib.play")} onClick={() => play(edge, sound)}>
                {playing === edge ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
              </Button>
            </div>
          );
        })}
    </div>
  );
}
