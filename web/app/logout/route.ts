import { redirect } from "next/navigation";
/** Signing out needs a tap on the button: a link must not be able to do it. */
export const GET = () => redirect("/profile");
