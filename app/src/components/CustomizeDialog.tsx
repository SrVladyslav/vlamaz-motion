import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/form";
import { useT } from "@/i18n";
import { barTimes } from "@/lib/ranges";
import { useStore } from "@/lib/store";
import { formatTime } from "@/lib/timeline";

/** "Modify Audio Effect" of a range bar: say what should change in its sounds, then Apply. */
export function CustomizeDialog({ id }: { id: string }) {
  const t = useT();
  const project = useStore((s) => s.project)!;
  const bar = project.ranges?.find((r) => r.id === id);
  const region = project.soundDesign?.regions?.find((r) => r.id === bar?.audioId);
  const busy = useStore((s) => !!s.regionBusyId || !!s.animBusyId || s.addingEffects);
  const [prompt, setPrompt] = useState(region?.prompt ?? "");
  const close = () => useStore.getState().openRangeDialog(null);
  const times = bar && barTimes(project.clips, bar);
  if (!times) return null;

  const apply = () => {
    if (busy || !prompt.trim()) return;
    close();
    void useStore.getState().applyAudio(id, prompt.trim());
  };

  return (
    <Dialog open onOpenChange={(o) => !o && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("range.audio")}</DialogTitle>
          <DialogDescription>
            {formatTime(times.start)} – {formatTime(times.end)} · {t("fx.customHint")}
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Textarea
            autoFocus
            rows={4}
            maxLength={2000}
            value={prompt}
            placeholder={t("fx.customPlaceholder")}
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) apply();
            }}
          />
        </DialogBody>
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            {t("common.cancel")}
          </Button>
          <Button disabled={busy || !prompt.trim()} onClick={apply}>
            {t("fx.customApply")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
