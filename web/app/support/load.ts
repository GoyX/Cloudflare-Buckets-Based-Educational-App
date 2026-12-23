import { cache } from "react";
import { get } from "@/server/page";
export const load = cache(() => get("supportPage"));
