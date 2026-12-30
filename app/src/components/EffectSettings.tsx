import { Pause, Pencil, Play, Plus, Trash2, Upload } from "lucide-react";
import { useState } from "react";
import { EffectDialog, selectClass } from "@/components/EffectDialog";
import { Block } from "@/components/ui/block";
import { Button } from "@/components/ui/button";
import { Input, Switch } from "@/components/ui/form";
import { SoundSelect } from "@/components/ui/sound-select";
import { useT } from "@/i18n";
import { eventKey } from "@/lib/events";
import { effectsOf } from "@/lib/sfx";
import { useStore } from "@/lib/store";
import { pickLibraryFiles } from "@/lib/tauri";
import type { LibraryItem, SemanticEvent } from "@/lib/types";
import { effectUrl, useSound } from "@/lib/useSound";

function EventRow({ event, effects }: { event: SemanticEvent; effects: LibraryItem[] }) {
  const t = useT();
  const { saveEvents, removeEvent } = useStore.getState();
  const patch = (p: Partial<SemanticEvent>) => void saveEvents((list) => list.map((e) => (e.key === event.key ? { ...e, ...p } : e)));
  const { playing, toggle } = useSound();
  const first = effects.find((i) => i.event === event.key);
  return (
    <tr className="border-t border-border/60 align-middle">
      <td className="py-1.5 pr-2 font-mono text-[11px]">{event.key}</td>
      <td className="py-1.5 pr-2">
        <Input
          key={event.description}
          defaultValue={event.description}
          aria-label={t("sfx.colDescription")}
          onBlur={(e) => e.target.value.trim() && e.target.value !== event.description && patch({ description: e.target.value.trim() })}
          className="h-9"
        />
      </td>
      <td className="py-1.5 pr-2 text-center">
        <Switch checked={event.auto} onCheckedChange={(auto) => patch({ auto })} aria-label={t("sfx.colAuto")} />
      </td>
      <td className="py-1.5 pr-2">
        <SoundSelect
          aria-label={t("sfx.colSound")}
          value={effects.some((i) => i.id === event.effectId) ? event.effectId! : ""}
          onValueChange={(v) => patch({ effectId: v || undefined })}
          onPlay={(v) => {
            const effect = v ? effects.find((i) => i.id === v) : first;
            if (effect) void toggle(v, () => effectUrl(effect));
          }}
          playing={playing}
          groups={[{ options: [{ value: "", label: t("sfx.firstTagged", { name: first?.name ?? t("sfx.silent") }), sound: !!first }, ...effects.map((i) => ({ value: i.id, label: i.name }))] }]}
        />
      </td>
      <td className="py-1.5 text-right">
        <Button variant="ghost" size="icon-sm" title={t("lib.remove")} onClick={() => void removeEvent(event.key)}>
          <Trash2 className="size-3.5" />
        </Button>
      </td>
    </tr>
  );
}

function NewEvent() {
  const t = useT();
  const events = useStore((s) => s.events);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const key = eventKey(name);
  const taken = events.some((e) => e.key === key);
  const add = async () => {
    await useStore.getState().saveEvents((list) => [...list, { key, description: description.trim(), auto: false }]);
    setName("");
    setDescription("");
  };
  return (
    <div className="mt-3 flex flex-col gap-1">
      <div className="flex gap-2">
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder={t("sfx.eventNamePh")} className="h-9 w-40 shrink-0" />
        <Input value={description} onChange={(e) => setDescription(e.target.value)} placeholder={t("sfx.eventDescriptionPh")} className="h-9" />
        <Button variant="outline" size="sm" disabled={!key || taken || !description.trim()} onClick={() => void add()}>
          <Plus /> {t("sfx.addEvent")}
        </Button>
      </div>
      {taken && <p className="text-[11px] text-destructive">{t("sfx.eventTaken", { key })}</p>}
    </div>
  );
}

/** Settings → Effects: the semantic events and the sounds tagged with them. */
export function EffectSettings() {
  const t = useT();
  const events = useStore((s) => s.events);
  const shared = useStore((s) => s.sharedEffects);
  const project = useStore((s) => s.project);
  const [pending, setPending] = useState<string[]>([]);
  const [editing, setEditing] = useState<LibraryItem | null>(null);
  const { playing, toggle } = useSound();
  const effects = effectsOf(project?.library ?? [], shared);
  const th = "pb-1.5 pr-2 text-left text-[10px] font-semibold uppercase tracking-wider text-subtle";

  return (
    <>
      <Block title={t("sfx.events")} desc={t("sfx.eventsDesc")}>
        <table className="w-full border-collapse text-xs">
          <thead>
            <tr>
              <th className={th}>{t("sfx.colEvent")}</th>
              <th className={`${th} w-[45%]`}>{t("sfx.colDescription")}</th>
              <th className={`${th} text-center`}>{t("sfx.colAuto")}</th>
              <th className={th}>{t("sfx.colSound")}</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {events.map((e) => (
              <EventRow key={e.key} event={e} effects={effects} />
            ))}
          </tbody>
        </table>
        <NewEvent />
      </Block>

      <Block
        title={t("sfx.sounds")}
        desc={t("sfx.soundsDesc")}
        actions={
          project && (
            <Button variant="outline" size="sm" onClick={() => void pickLibraryFiles("effect").then((files) => setPending(files))}>
              <Upload /> {t("lib.upload")}
            </Button>
          )
        }
      >
        {effects.length === 0 ? (
          <p className="text-xs text-subtle">{t("lib.empty.effect")}</p>
        ) : (
          <table className="w-full border-collapse text-xs">
            <thead>
              <tr>
                <th className={th}>{t("effect.name")}</th>
                <th className={th}>{t("effect.event")}</th>
                <th className={th}>{t("sfx.colFile")}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {effects.map((i) => (
                <tr key={i.id} className="border-t border-border/60">
                  <td className="py-1.5 pr-2 font-medium">{i.name}</td>
                  <td className="py-1.5 pr-2">
                    <select value={events.some((e) => e.key === i.event) ? i.event : ""} onChange={(e) => useStore.getState().updateLibraryItem(i.id, { event: e.target.value })} className={selectClass}>
                      <option value="">{t("effect.eventNone")}</option>
                      {events.map((e) => (
                        <option key={e.key} value={e.key}>
                          {e.key}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="max-w-48 truncate py-1.5 pr-2 font-mono text-[11px] text-subtle" title={i.file}>
                    {i.file.split("/").pop()}
                  </td>
                  <td className="whitespace-nowrap py-1.5 text-right">
                    <Button variant="ghost" size="icon-sm" title={playing === i.id ? t("lib.pause") : t("lib.play")} onClick={() => void toggle(i.id, () => effectUrl(i))}>
                      {playing === i.id ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}
                    </Button>
                    <Button variant="ghost" size="icon-sm" title={t("lib.edit")} onClick={() => setEditing(i)}>
                      <Pencil className="size-3.5" />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Block>

      {pending.length > 0 && <EffectDialog key={pending[0]} file={pending[0]} onDone={() => setPending((p) => p.slice(1))} />}
      {editing && <EffectDialog item={editing} onDone={() => setEditing(null)} />}
    </>
  );
}
