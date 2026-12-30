import { ChevronRight, Copy, Pause, Play, Upload } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useT, type TKey } from "@/i18n";
import { audition } from "@/lib/sound/audition";
import { profileOf } from "@/lib/sound/profiles";
import { proposals, type Proposal } from "@/lib/sound/proposals";
import { proposalTag } from "@/lib/sound/schema";
import { synthesize, synthId } from "@/lib/sound/synth";
import { useStore } from "@/lib/store";
import { pickLibraryFiles } from "@/lib/tauri";
import { effectsOf } from "@/lib/sfx";
import { formatTime } from "@/lib/timeline";
import { useProjectSound } from "@/lib/useProjectSound";
import { effectUrl, useSound } from "@/lib/useSound";
import { cn } from "@/lib/utils";

/** "Proposal of effects": the sounds worth adding for this project, each with where it plays and where to upload it. */
export function ProposalsDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const project = useStore((s) => s.project)!;
  const shared = useStore((s) => s.sharedEffects);
  const styles = useStore((s) => s.styles);
  const busy = useStore((s) => s.addingEffects);
  const stage = useStore((s) => s.effectsStage);
  const sound = useProjectSound();
  const [open, setOpen] = useState<string | null>(null);
  const { playing, toggle } = useSound();
  const rows = proposals(project, sound, effectsOf(project.library, shared));
  const analysed = project.clips.some((c) => c.sfx?.direction);
  const style = styles.find((s) => s.id === project.styleId) ?? styles[0];

  const title = (r: Proposal) => r.missing?.name ?? t(`fx.sound.${r.sound}` as TKey);

  const listen = (r: Proposal) => {
    if (r.uploaded) return void toggle(r.id, () => effectUrl(r.uploaded!));
    audition(synthesize(synthId(r.sound))!.pcm, { gainDb: profileOf(style).sounds[r.sound].gainDb });
  };

  const upload = async (r: Proposal) => {
    const [file] = await pickLibraryFiles("effect");
    if (!file) return;
    // a missing sound is found by its tag, a synthesized one is replaced by its kind
    const meta = r.missing ? { name: r.missing.name, tags: [proposalTag(r.missing.key)] } : { name: t(`fx.sound.${r.sound}` as TKey), category: r.sound };
    await useStore.getState().addLibraryItem("effect", file, meta, true);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent wide>
        <DialogHeader>
          <DialogTitle>{t("prop.title")}</DialogTitle>
          <DialogDescription>{t("prop.hint")}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-2">
          {!analysed && (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-primary/40 bg-primary/10 p-3">
              <p className="text-xs">{t("prop.notAnalysed")}</p>
              <Button size="sm" disabled={busy || !project.clips.some((c) => c.current >= 0)} onClick={() => void useStore.getState().addEffects()}>
                {busy ? (stage ?? t("left.addingEffects")) : t("left.btnEffects")}
              </Button>
            </div>
          )}
          {analysed && !rows.length && <p className="text-xs text-subtle">{t("prop.none")}</p>}
          {rows.map((r) => {
            const expanded = open === r.id;
            const seconds = r.missing?.seconds ?? synthesize(synthId(r.sound))!.pcm.l.length / 48000;
            const facts: [TKey, string][] = [
              ["prop.description", r.missing?.description || t(`fx.use.${r.sound}` as TKey)],
              ["prop.character", r.missing?.character || t(`fx.character.${r.sound}` as TKey)],
              ["prop.length", `${seconds.toFixed(2)} ${t("unit.s")}`],
              ["prop.search", r.search],
            ];
            return (
              <section key={r.id} data-proposal={r.id} className="rounded-xl border border-input">
                <div className="flex items-center gap-2 p-2">
                  <button type="button" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : r.id)} className="flex min-w-0 flex-1 items-center gap-1.5 text-left">
                    <ChevronRight className={cn("size-3.5 shrink-0 transition-transform", expanded && "rotate-90")} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-xs font-semibold">{title(r)}</span>
                      <span className="block truncate text-[11px] text-subtle">
                        {r.uploaded ? t("prop.uploaded", { name: r.uploaded.name }) : r.missing ? t("prop.standIn", { name: t(`fx.sound.${r.sound}` as TKey) }) : t("prop.synth")}
                        {" · "}
                        {t("prop.times", { count: r.moments.length })}
                      </span>
                    </span>
                  </button>
                  <Button variant="secondary" size="icon-sm" title={`${t("lib.play")}: ${title(r)}`} onClick={() => listen(r)}>
                    {playing === r.id ? <Pause /> : <Play />}
                  </Button>
                  <Button variant="outline" size="sm" onClick={() => void upload(r)}>
                    <Upload /> {t("lib.upload")}
                  </Button>
                </div>
                {expanded && (
                  <dl className="grid grid-cols-[max-content_1fr] gap-x-3 gap-y-1 border-t border-border px-3 py-2 text-[11px]">
                    {facts.map(([key, value]) => (
                      <div key={key} className="contents">
                        <dt className="text-subtle">{t(key)}</dt>
                        <dd className="flex items-center gap-1">
                          {value}
                          {key === "prop.search" && (
                            <button type="button" title={t("prop.copy")} onClick={() => void navigator.clipboard.writeText(value)} className="rounded p-0.5 text-subtle hover:bg-white/10 hover:text-foreground">
                              <Copy className="size-3" />
                            </button>
                          )}
                        </dd>
                      </div>
                    ))}
                    <dt className="text-subtle">{t("prop.moments")}</dt>
                    <dd className="flex flex-wrap gap-1">
                      {r.moments.slice(0, 24).map((time, i) => (
                        <button key={i} type="button" onClick={() => useStore.getState().setPlayhead(time)} className="rounded bg-white/10 px-1 font-mono tabular-nums hover:bg-white/20">
                          {formatTime(time)}
                        </button>
                      ))}
                      {r.moments.length > 24 && <span className="text-subtle">+{r.moments.length - 24}</span>}
                    </dd>
                  </dl>
                )}
              </section>
            );
          })}
        </DialogBody>
      </DialogContent>
    </Dialog>
  );
}
