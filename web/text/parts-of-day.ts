export const PARTS = ["dawn", "morning", "noon", "afternoon", "evening", "night"] as const;
export type Part = (typeof PARTS)[number];
export const partOf = (hour: number): Part => (hour < 4 || hour >= 22 ? "night" : hour < 6 ? "dawn" : hour < 12 ? "morning" : hour < 15 ? "noon" : hour < 18 ? "afternoon" : "evening");
