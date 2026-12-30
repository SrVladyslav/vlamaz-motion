import { Pause, Play } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input, Label, Switch, Textarea } from "@/components/ui/form";
import { useT, type TKey } from "@/i18n";
import { eventKey } from "@/lib/events";
import { nameFromPath } from "@/lib/media";
import { useStore } from "@/lib/store";
import { api, fileUrl } from "@/lib/tauri";
import { guessCategory } from "@/lib/sound/project";
import { soundName, SOUND_GROUPS, type SoundName } from "@/lib/sound/schema";
import { filePeak } from "@/lib/sound/stem";
import type { LibraryItem } from "@/lib/types";
import { effectUrl, useSound } from "@/lib/useSound";

const NEW = "+new";
/** The stored value of "no event": chosen on purpose, unlike a sound that never had one. */
const NONE = "";
const UNSET = "?";

export const selectClass = "h-9 w-full min-w-0 rounded-xl border-2 border-input bg-panel px-2.5 text-xs outline-none focus-visible:border-primary/70";

/** The popup that describes a sound effect: its name, its semantic event and what it sounds like. `file` = a new upload, `item` = editing one. */
export function EffectDialog({ file, item, onDone }: { file?: string; item?: LibraryItem; onDone: () => void }) {
  const t = useT();
  const events = useStore((s) => s.events);
  const [name, setName] = useState(item?.name ?? (file ? nameFromPath(file) : ""));
  const [event, setEvent] = useState(item?.event ?? UNSET);
  const [newName, setNewName] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [effect, setEffect] = useState(item?.effect ?? "");
  const [category, setCategory] = useState<SoundName | "">(soundName(item?.category) ?? guessCategory(item?.name ?? (file ? nameFromPath(file) : "")) ?? "");
  const [peak, setPeak] = useState(item?.peakSec);
  const wasShared = useStore((s) => !!item && s.sharedEffects.some((i) => i.id === item.id));
  const [shared, setShared] = useState(item ? wasShared : true);
  const [busy, setBusy] = useState(false);
  const { playing, toggle } = useSound();
  const { addLibraryItem, updateLibraryItem, setEffectScope, saveEvents } = useStore.getState();

  const key = eventKey(newName);
  const taken = events.some((e) => e.key === key);
  const eventReady = event === NEW ? !!key && !taken && !!newDescription.trim() : event !== UNSET;
  const ready = !!name.trim() && eventReady && !busy;

  const save = async () => {
    if (!ready) return;
    setBusy(true);
    let chosen = event;
    if (event === NEW) {
      await saveEvents((list) => [...list, { key, description: newDescription.trim(), auto: false }]);
      chosen = key;
    }
    const patch = { name: name.trim(), effect: effect.trim(), event: chosen, ...(category && { category }), ...(peak !== undefined && { peakSec: peak }) };
    if (item && shared !== wasShared) await setEffectScope(item.id, shared, patch);
    else if (item) updateLibraryItem(item.id, patch);
    else if (file) await addLibraryItem("effect", file, patch, shared);
    onDone();
  };

  const listen = () => toggle("dialog", async () => (item ? effectUrl(item) : fileUrl(await api.effectPreview(file!))));

  return (
    <Dialog open onOpenChange={(o) => !o && onDone()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{item ? t("effect.titleEdit") : t("effect.title")}</DialogTitle>
          <p className="truncate text-xs text-subtle">{item ? item.file.split("/").pop() : file?.split(/[\\/]/).pop()}</p>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3.5">
          <div className="flex flex-col gap-1.5">
            <Label>{t("effect.name")}</Label>
            <div className="flex items-center gap-2">
              <Input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder={t("effect.namePh")} />
              <Button variant="secondary" size="icon-sm" title={playing ? t("lib.pause") : t("lib.play")} onClick={() => void listen()}>
                {playing ? <Pause /> : <Play />}
              </Button>
            </div>
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>{t("effect.event")}</Label>
            <select value={event} onChange={(e) => setEvent(e.target.value)} className={selectClass}>
              <option value={UNSET} disabled>
                {t("effect.eventPick")}
              </option>
              <option value={NONE}>{t("effect.eventNone")}</option>
              {events.map((e) => (
                <option key={e.key} value={e.key}>
                  {e.key}: {e.description}
                </option>
              ))}
              <option value={NEW}>{t("effect.eventNew")}</option>
            </select>
          </div>
          {event === NEW && (
            <div className="flex flex-col gap-2 rounded-xl border border-input p-2.5">
              <Input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder={t("sfx.eventNamePh")} />
              {taken && <p className="text-[11px] text-destructive">{t("sfx.eventTaken", { key })}</p>}
              <Textarea rows={2} value={newDescription} onChange={(e) => setNewDescription(e.target.value)} placeholder={t("sfx.eventDescriptionPh")} />
            </div>
          )}
          <div className="flex flex-col gap-1.5">
            <Label>{t("effect.effect")}</Label>
            <Textarea rows={3} value={effect} onChange={(e) => setEffect(e.target.value)} placeholder={t("effect.effectPh")} />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label>{t("effect.category")}</Label>
            <select value={category} onChange={(e) => setCategory(e.target.value as SoundName | "")} className={selectClass}>
              <option value="">{t("effect.categoryNone")}</option>
              {Object.entries(SOUND_GROUPS).map(([group, names]) => (
                <optgroup key={group} label={t(`fx.group.${group}` as TKey)}>
                  {names.map((c) => (
                    <option key={c} value={c}>
                      {t(`fx.sound.${c}` as TKey)}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </div>
          {item && (
            <div className="flex flex-col gap-1.5">
              <Label>{t("effect.sync")}</Label>
              <div className="flex items-center gap-2">
                <Input type="number" min={0} step={0.01} value={peak ?? 0} onChange={(e) => Number.isFinite(e.target.valueAsNumber) && setPeak(Math.max(0, e.target.valueAsNumber))} />
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void filePeak(useStore.getState().project!.id, item.file, wasShared).then((p) => p !== null && setPeak(Math.round(p * 1000) / 1000))}
                >
                  {t("effect.syncFind")}
                </Button>
              </div>
            </div>
          )}
          <label className="flex items-center justify-between gap-3 text-[13px]">
            {t(shared ? "effect.scopeShared" : "effect.scopeProject")}
            <Switch checked={shared} onCheckedChange={setShared} />
          </label>
          <p className="text-[11px] leading-snug text-subtle">{t("effect.hint")}</p>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" onClick={onDone}>
            {file ? t("effect.skip") : t("common.cancel")}
          </Button>
          <Button onClick={() => void save()} disabled={!ready}>
            {item ? t("effect.save") : t("effect.add")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
