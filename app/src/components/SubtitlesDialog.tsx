import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/form";
import { useT } from "@/i18n";
import { captionBlocks } from "@/lib/captions";
import { useStore } from "@/lib/store";
import { formatTime } from "@/lib/timeline";

/** Every subtitle line as a block of text to correct, in timeline order. */
export function SubtitlesDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  // the lines as they were when the dialog opened
  const [blocks] = useState(() => captionBlocks(useStore.getState().project!));
  const [texts, setTexts] = useState<Record<string, string>>({});

  const save = () => {
    useStore.getState().editSubtitles(blocks.filter((b) => b.id in texts && texts[b.id] !== b.text).map((block) => ({ block, text: texts[block.id] })));
    onClose();
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("subs.editTitle")}</DialogTitle>
          <DialogDescription>{t("subs.editHint")}</DialogDescription>
        </DialogHeader>
        <DialogBody className="flex min-h-0 flex-col gap-2">
          {blocks.map((b) => (
            <label key={b.id} className="flex items-center gap-2 rounded-lg border border-input bg-panel p-2 focus-within:border-primary">
              <span className="w-12 shrink-0 font-mono text-[10px] tabular-nums text-subtle">{formatTime(b.at)}</span>
              <Input
                className="h-8 min-w-0 flex-1"
                value={texts[b.id] ?? b.text}
                onChange={(e) => setTexts((all) => ({ ...all, [b.id]: e.target.value }))}
                // a little past the start, so the preview is surely on this line
                onFocus={() => useStore.getState().setPlayhead(b.at + 0.01)}
                onKeyDown={(e) => e.key === "Enter" && save()}
              />
            </label>
          ))}
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button onClick={save}>{t("effect.save")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
