import { adminAr } from "./admin-ar";
import { adminEn } from "./admin-en";

export type AdminText = typeof adminAr;
export type AdminSay = keyof AdminText["say"];
export const adminText = (lang: "ar" | "en"): AdminText => (lang === "en" ? adminEn : adminAr);
