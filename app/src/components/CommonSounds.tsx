import { ChevronRight, Play } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { useT, type TKey } from "@/i18n";
import { audition } from "@/lib/sound/audition";
import { profileOf } from "@/lib/sound/profiles";
import { soundFor } from "@/lib/sound/planner";
import { assetsOf } from "@/lib/sound/project";
import { SOUND_GROUPS, type SoundName } from "@/lib/sound/schema";
import { matches } from "@/lib/sound/search";
import { synthesize, synthId } from "@/lib/sound/synth";
import { useStore } from "@/lib/store";
import { useSoundDrag } from "@/lib/useSoundDrag";
import { cn } from "@/lib/utils";

/** One row, draggable onto the effects lane. */
function CommonRow({ name, children }: { name: SoundName; children: React.ReactNode }) {
  const t = useT();
  const drag = useSoundDrag(synthId(name));
  return (
    <li className="flex cursor-grab items-start gap-2 rounded-lg bg-card p-1.5" onPointerDown={drag} title={t("lib.dragSound")} style={{ touchAction: "none" }}>
      {children}
    </li>
  );
}

/** The built-in sounds, one per meaning, as the project's style template plays them. */
export function CommonSounds({ search }: { search: string }) {
  const t = useT();
  const project = useStore((s) => s.project)!;
  const shared = useStore((s) => s.sharedEffects);
  const styles = useStore((s) => s.styles);
  const [open, setOpen] = useState<string[]>([]);
  const profile = profileOf(styles.find((s) => s.id === project.styleId) ?? styles[0]);
  const assets = assetsOf(project, shared);

  const listen = (name: SoundName) => {
    const s = synthesize(synthId(name))!;
    audition(s.pcm, { gainDb: profile.sounds[name].gainDb });
  };

  const groups = Object.entries(SOUND_GROUPS)
    .map(([group, names]) => ({ group, names: names.filter((n) => matches(search, n, t(`fx.sound.${n}` as TKey), t(`fx.use.${n}` as TKey), t(`fx.group.${group}` as TKey))) }))
    .filter((g) => g.names.length);

  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-[11px] leading-snug text-subtle">{t("lib.commonHint")}</p>
      {!groups.length && <p className="text-xs text-subtle">{t("lib.noMatch")}</p>}
      {groups.map(({ group, names }) => {
        // a search shows what it found without another click
        const expanded = !!search.trim() || open.includes(group);
        return (
          <section key={group} className="rounded-xl border border-input">
            <button type="button" aria-expanded={expanded} onClick={() => setOpen((o) => (o.includes(group) ? o.filter((g) => g !== group) : [...o, group]))} className="flex w-full items-center gap-1.5 px-2 py-1.5 text-xs font-medium">
              <ChevronRight className={cn("size-3.5 transition-transform", expanded && "rotate-90")} />
              <span className="flex-1 text-left">{t(`fx.group.${group}` as TKey)}</span>
              <span className="rounded-full bg-white/10 px-1.5 text-[10px] tabular-nums">{names.length}</span>
            </button>
            {expanded && (
              <ul className="flex flex-col gap-1 px-2 pb-2">
                {names.map((name) => {
                  const used = soundFor(name, profile, assets);
                  const off = profile.sounds[name].off;
                  const length = synthesize(synthId(name))!.pcm.l.length / 48000;
                  return (
                    <CommonRow key={name} name={name}>
                      <Button variant="secondary" size="icon-sm" title={`${t("lib.play")}: ${t(`fx.sound.${name}` as TKey)}`} onClick={() => listen(name)}>
                        <Play />
                      </Button>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline gap-2">
                          <span className="truncate text-xs font-semibold">{t(`fx.sound.${name}` as TKey)}</span>
                          <span className="shrink-0 font-mono text-[10px] tabular-nums text-subtle">{`${length.toFixed(2)} ${t("unit.s")}`}</span>
                        </div>
                        <p className="text-[11px] leading-snug text-subtle">{t(`fx.use.${name}` as TKey)}</p>
                        {off ? <p className="text-[11px] text-warning">{t("lib.soundOff")}</p> : used && used.source !== "synth" && <p className="truncate text-[11px] text-primary">{t("lib.replaced", { name: used.name })}</p>}
                      </div>
                    </CommonRow>
                  );
                })}
              </ul>
            )}
          </section>
        );
      })}
    </div>
  );
}
