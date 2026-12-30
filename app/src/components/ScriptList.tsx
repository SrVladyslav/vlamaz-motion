import { ClipboardPaste, Copy, MoreHorizontal, Plus, Trash2 } from "lucide-react";
import { useCallback, useState } from "react";
import { Button } from "@/components/ui/button";
import { ContextMenu } from "@/components/ui/context-menu";
import { Textarea } from "@/components/ui/form";
import { Dialog, DialogBody, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { formatRelative, useLang, useT } from "@/i18n";
import type { ScriptDoc } from "@/lib/scripts";
import { useScripts } from "@/lib/scriptStore";
import { cn } from "@/lib/utils";

/** The project's saved scripts, like a list of chats. Takes the left panel's place in script mode. */
export function ScriptList() {
  const t = useT();
  const lang = useLang((s) => s.lang);
  const saved = useScripts((s) => s.saved);
  const current = useScripts((s) => s.doc?.id);
  const dirty = useScripts((s) => s.dirty);
  const busy = useScripts((s) => s.busy !== null);
  const { newScript, open, duplicate, remove } = useScripts.getState();
  const [deleting, setDeleting] = useState<ScriptDoc | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null);
  /** The pasted text of the "Import script" popup, while it is open. */
  const [pasted, setPasted] = useState<string | null>(null);
  const [unreadable, setUnreadable] = useState(false);
  const closeMenu = useCallback(() => setMenu(null), []);
  const openImport = () => {
    setUnreadable(false);
    setPasted("");
  };
  const importPasted = async () => {
    if (await useScripts.getState().importScript(pasted ?? "")) setPasted(null);
    else setUnreadable(true);
  };

  return (
    <aside
      className="flex h-full w-full flex-col overflow-y-auto"
      onContextMenu={(e) => {
        // the popups are not part of the list
        if (!e.currentTarget.contains(e.target as Node)) return;
        e.preventDefault();
        setMenu({ x: e.clientX, y: e.clientY });
      }}
    >
      <ContextMenu at={menu} items={[{ label: t("scripts.import"), icon: <ClipboardPaste className="size-3.5" />, onSelect: openImport }]} onClose={closeMenu} />
      <Dialog open={pasted !== null} onOpenChange={(o) => !o && setPasted(null)}>
        <DialogContent wide>
          <DialogHeader>
            <DialogTitle>{t("scripts.import")}</DialogTitle>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-2">
            <p className="text-[11px] leading-snug text-subtle">{t("scripts.importHint")}</p>
            <Textarea autoFocus rows={14} value={pasted ?? ""} onChange={(e) => setPasted(e.target.value)} placeholder={t("scripts.importPh")} className="font-mono text-xs" />
            {unreadable && <p className="text-[11px] text-destructive">{t("scripts.importFailed")}</p>}
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setPasted(null)}>
              {t("common.cancel")}
            </Button>
            <Button disabled={!pasted?.trim()} onClick={() => void importPasted()}>
              <ClipboardPaste /> {t("scripts.importButton")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <div className="flex flex-col gap-2.5 border-b border-border px-3 py-3">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-subtle">{t("scripts.list")}</h3>
        <Button variant="outline" disabled={busy} onClick={newScript}>
          <Plus /> {t("scripts.new")}
        </Button>
      </div>
      {saved.length === 0 && <p className="px-3 py-4 text-[11px] leading-snug text-subtle">{t("scripts.empty")}</p>}
      <ul className="flex flex-col gap-0.5 p-1.5">
        {saved.map((d) => (
          <li key={d.id} className={cn("group flex items-center gap-1 rounded-lg pr-1 transition-colors hover:bg-white/5", current === d.id && "bg-primary/10")}>
            <button type="button" disabled={busy && current !== d.id} onClick={() => open(d.id)} className="min-w-0 flex-1 px-2.5 py-2 text-left disabled:opacity-45">
              <span className={cn("flex items-center gap-1.5 text-[13px]", current === d.id && "text-primary")}>
                <span className="truncate">{d.title}</span>
                {current === d.id && dirty && <span title={t("scripts.unsaved")} className="size-1.5 shrink-0 rounded-full bg-primary" />}
              </span>
              <span className="block text-[10px] text-subtle">{formatRelative(d.updatedAt / 1000, lang)}</span>
            </button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button variant="ghost" size="icon-sm" title={t("scripts.menu")} aria-label={t("scripts.menu")} className="opacity-0 focus-visible:opacity-100 group-hover:opacity-100 data-[state=open]:opacity-100">
                  <MoreHorizontal />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent>
                <DropdownMenuItem onSelect={() => void duplicate(d.id)}>
                  <Copy /> {t("scripts.duplicate")}
                </DropdownMenuItem>
                <DropdownMenuItem disabled={busy && current === d.id} onSelect={() => setDeleting(d)}>
                  <Trash2 /> {t("scripts.delete")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </li>
        ))}
      </ul>
      <Dialog open={deleting !== null} onOpenChange={(o) => !o && setDeleting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t("scripts.deleteTitle")}</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <p className="text-[13px] text-muted-foreground">{t("scripts.deleteBody", { name: deleting?.title ?? "" })}</p>
          </DialogBody>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeleting(null)}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (deleting) void remove(deleting.id);
                setDeleting(null);
              }}
            >
              <Trash2 /> {t("scripts.delete")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </aside>
  );
}
