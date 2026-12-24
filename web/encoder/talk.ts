/** What the page and the encoder's worker say to each other. */
export type Trouble =
  | "offline" | "signedOut" | "server" | "storage" | "fileGone" | "fileOther" | "notVideo" | "noDecoder" | "noSound" | "noEncoder" | "encode" | "elsewhere" | "stopped"
  | "badRequest" | "missing" | "tooBig" | "tooTall" | "tooMany" | "titleBad" | "chapterMissing" | "incomplete" | "uploadsOff";
export type Step = "waiting" | "preparing" | "working" | "publishing" | "done" | "failed";
export interface Order { id: string; file: File; title: string; courseId: string; chapterId: string; batch: string; place: number; /** of an upload that was begun before */ videoId?: string; /** the file's fingerprint then */ print?: string }
export interface News { id: string; step: Step; videoId?: string; /** 0 to 1 */ encoded: number; sent: number; /** all versions are copies, so nothing is encoded */ copied?: boolean; gpu?: boolean; secondsLeft?: number; /** waiting for the network */ offline?: boolean; /** waiting for the admin to sign in again */ signedOut?: boolean; trouble?: Trouble; max?: number; /** trying again can help */ again?: boolean }
export type ToWorker = { do: "add"; order: Order } | { do: "drop"; id: string } | { do: "online" };
/** Something that ends an attempt. `again` says whether another one can help. */
export class Stop extends Error { constructor(public trouble: Trouble, public again = false, public more: { max?: number; cause?: unknown } = {}) { super(trouble); } }
