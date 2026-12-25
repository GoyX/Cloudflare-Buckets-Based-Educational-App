/** What can be switched off for everyone at once. Each is checked where the work is done, not only where its button is drawn. */
export const FEATURES = ["coursesOpen", "uploadsOpen", "filesOpen", "bulkMailOpen", "supportOpen", "paymentsOpen", "finishOpen", "pushOpen", "chatOpen"] as const;
export type Feature = (typeof FEATURES)[number];
