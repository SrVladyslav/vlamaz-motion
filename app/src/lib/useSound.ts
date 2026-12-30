import { useEffect, useRef, useState } from "react";
import { api, fileUrl } from "./tauri";
import { useStore } from "./store";
import type { LibraryItem } from "./types";

/** A sound effect's address for the webview: a shared one is in the effects folder, else in the open project. */
export async function effectUrl(item: LibraryItem): Promise<string> {
  const { sharedEffects, project } = useStore.getState();
  return fileUrl(sharedEffects.some((i) => i.id === item.id) ? await api.effectPath(item.file, item.kind === "music") : await api.absPath(project!.id, item.file));
}

/** One "listen to it" player: `toggle` plays a sound, or stops it when it is the one playing. */
export function useSound() {
  const [playing, setPlaying] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement | null>(null);
  useEffect(() => () => audio.current?.pause(), []);
  const toggle = async (key: string, url: () => Promise<string>) => {
    audio.current?.pause();
    if (playing === key) return setPlaying(null);
    setPlaying(key);
    try {
      const a = new Audio(await url());
      a.onended = () => setPlaying((p) => (p === key ? null : p));
      audio.current = a;
      await a.play();
    } catch {
      setPlaying(null);
    }
  };
  return { playing, toggle };
}
