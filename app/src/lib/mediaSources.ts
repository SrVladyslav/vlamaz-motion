/** The list of videos and photos a clip document is given (see motion-sdk/src/media.ts). */
import type { MediaConfig } from "../../../motion-sdk/src/media";
import { api, clipUrl } from "./tauri";
import type { Clip, LibraryItem, MediaPlacement } from "./types";

const urls = new Map<string, string>();

/** A library file's address inside the clip sandbox. */
async function mediaUrl(project: string, rel: string): Promise<string> {
  const key = `${project}/${rel}`;
  let url = urls.get(key);
  if (!url) {
    url = clipUrl(`media/${await api.mediaRegister(project, rel)}`);
    urls.set(key, url);
  }
  return url;
}

export const mediaKind = (item: LibraryItem): "video" | "image" => item.media ?? "video";

/** One placement as the clip draws it. `src` is left out for the export, which hands in the frames. */
export function mediaEntry(p: MediaPlacement, item: LibraryItem, src?: string): MediaConfig {
  const { itemId: _i, muted: _m, volume: _v, ...box } = p;
  void _i;
  void _m;
  void _v;
  return { ...box, name: item.name, kind: mediaKind(item), src };
}

/** What a clip shows now. A placement whose file is missing or refused is left out. */
export async function mediaConfig(project: string, clip: Clip, library: LibraryItem[]): Promise<MediaConfig[]> {
  const list = await Promise.all(
    (clip.media ?? []).map(async (p) => {
      const item = library.find((i) => i.id === p.itemId);
      if (!item) return null;
      try {
        return mediaEntry(p, item, await mediaUrl(project, item.file));
      } catch (e) {
        console.warn(`[media ${item.name}]`, e);
        return null;
      }
    }),
  );
  return list.filter((m): m is MediaConfig => !!m);
}
