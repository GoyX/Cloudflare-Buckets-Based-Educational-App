import type { IndexData } from "@/search/engine";
import { store } from "./store";

const INDEX = "ohs:v2:index";
export const RECENT = "ohs:v2:recent";
let asked = 0;
let data: IndexData | null = null;
/** From this device at once if it is there, then compared with the server's version. An unchanged one costs a few bytes. */
export const loadIndex = async (use: (data: IndexData) => void) => {
  data ??= store.get<IndexData>(INDEX);
  if (data) use(data);
  if (Date.now() - asked < 5 * 60_000 && data) return;
  const answer = await fetch(`/search/index?v=${data?.v ?? ""}`);
  if (!answer.ok) throw new Error(`index ${answer.status}`);
  asked = Date.now();
  if (answer.status === 204) return;
  data = (await answer.json()) as IndexData;
  store.set(INDEX, data);
  use(data);
};
/** Names of a student's files must not stay on a device after signing out. */
export const forget = () => { data = null; asked = 0; for (const key of [INDEX, RECENT, "ohs:v2:places", "ohs:v2:who"]) store.set(key, null); };
/** `who` is only "in" or "out": whoever is signed out must not find the last student's index. */
export const checkOwner = (signedIn: boolean) => { const now = signedIn ? "in" : "out"; if (store.get("ohs:v2:who") !== now) { forget(); store.set("ohs:v2:who", now); } };
