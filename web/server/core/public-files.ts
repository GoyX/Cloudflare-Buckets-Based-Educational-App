/** Pictures that everyone may see and a super admin chose: the site's icon, the slides and the one on the splash screen. Their names are random and never used twice. */
import { StorageError, listObjects, send, sizeOf, uploadUrl } from "../http/storage";
import { env } from "./env";
import { log } from "./log";
import { randomHex } from "./tokens";

export type Folder = "icon" | "slides" | "splash";
export const PICTURES: Record<string, string> = { "image/webp": "webp", "image/jpeg": "jpg", "image/png": "png", "image/gif": "gif" };
export const SLIDE_FILE = /^[a-f0-9]{32}\.(webp|jpg|png|gif)$/;
export const ICON_NAME = /^[a-f0-9]{32}$/;
export const ICON_SIZES = ["96", "180", "192", "512", "maskable"] as const;
export const ICON_FILE = /^[a-f0-9]{32}-(96|180|192|512|maskable)\.png$/;
export const pictureType = (name: string) => Object.keys(PICTURES).find((type) => name.endsWith(`.${PICTURES[type]}`))!;

/** An address that accepts exactly one file of this kind and size, for a quarter of an hour. */
export interface Place { url: string; headers: Record<string, string> }
export const placeFor = async (folder: Folder, name: string, type: string, size: number): Promise<Place> => ({ url: await uploadUrl(`${folder}/${name}`, { seconds: 900, headers: { "content-type": type, "content-length": String(size) } }), headers: { "content-type": type } });
export const newName = () => randomHex(16);
export const isThere = async (folder: Folder, name: string) => !!(await sizeOf(`${folder}/${name}`));

/** Forgets files that nothing uses any more. A day later no open page still shows them. */
export const cleanFolder = async (folder: Folder, used: () => Promise<(name: string) => boolean>) => {
  const { objects } = await listObjects(`${folder}/`, env().r2.bucket);
  const old = objects.filter(({ at }) => at < Date.now() - 86_400_000);
  if (!old.length) return;
  const keep = await used(); // asked after the list, so that a file saved meanwhile is known
  for (const { key } of old) {
    const name = key.slice(folder.length + 1);
    if (!(folder === "icon" ? ICON_FILE : SLIDE_FILE).test(name) || keep(name)) continue;
    await send("DELETE", key).catch((err) => { if (!(err instanceof StorageError)) throw err; log.warn("pictures.clean_failed", { folder, err }); });
  }
};
