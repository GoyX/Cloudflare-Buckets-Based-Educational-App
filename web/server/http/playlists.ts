/** The lists of a video's pieces, as they are stored and as a player gets them. */
import { StorageError, openObject } from "./storage";

/** Playlists are small and never change, so each server keeps the ones in use. */
const playlists = new Map<string, { text: string; until: number }>();
export const playlist = async (key: string) => {
  const known = playlists.get(key);
  if (known && known.until > Date.now()) return known.text;
  try {
    const text = await (await openObject(key)).text();
    if (playlists.size > 300) playlists.clear();
    playlists.set(key, { text, until: Date.now() + 30 * 60_000 });
    return text;
  } catch (error) {
    if (known && !(error instanceof StorageError && error.status === 404)) return known.text;
    throw error;
  }
};
const PIECE = /\.ts(\?.*)?$/;
export const piecesOf = (text: string) => text.split("\n").map((line) => line.trim()).filter((line) => line && !line.startsWith("#") && PIECE.test(line));
/**
 * The key's address was written when the video was made and may name another host, which would lose the
 * cookie. It is always this site's key for this video; any other address in a playlist is never followed.
 */
export const rewrite = (text: string, prefix: string, videoId: string, segment = (name: string) => prefix + name) =>
  text.split("\n").map((line) => {
    const bare = line.trim();
    if (!bare) return line;
    if (bare.startsWith("#")) return /^#EXT-X-(SESSION-)?KEY:/.test(bare) ? line.replace(/URI="[^"]*"/, `URI="/stream/${videoId}/key"`) : line;
    return PIECE.test(bare) ? segment(bare) : prefix + bare;
  }).join("\n");
