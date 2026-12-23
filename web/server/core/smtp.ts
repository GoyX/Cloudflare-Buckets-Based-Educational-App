/** Sends one message over an encrypted connection to a mail server: as much of SMTP as that takes. */
import { randomUUID } from "node:crypto";
import { connect } from "node:tls";

export interface Post { host: string; port: number; user: string; password: string; name: string }
const line = (value: string) => value.replace(/[\r\n]+/g, " ");
/** Words that are not plain English letters, as mail headers want them: in pieces of at most 75 characters. */
const word = (value: string) => {
  if (/^[\x20-\x7e]*$/.test(value)) return value;
  const pieces: string[] = [""];
  for (const letter of value) { if (Buffer.byteLength(pieces.at(-1)! + letter) > 42) pieces.push(""); pieces[pieces.length - 1] += letter; }
  return pieces.map((piece) => `=?UTF-8?B?${Buffer.from(piece).toString("base64")}?=`).join("\r\n ");
};
const wrapped = (value: string) => Buffer.from(value).toString("base64").replace(/.{76}/g, "$&\r\n");
const ADDRESS = /^[^\s<>@,;:"()[\]\\\x00-\x1f\x7f]+@[^\s<>@,;:"()[\]\\\x00-\x1f\x7f]+$/;

export const compose = (from: { name: string; address: string }, message: { to: string[]; subject: string; text: string; html?: string }) => {
  const edge = `ohs-${randomUUID()}`;
  const part = (type: string, value: string) => `--${edge}\r\nContent-Type: ${type}; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n${wrapped(value)}\r\n`;
  return [
    `From: ${word(line(from.name))} <${from.address}>`, `To: ${message.to.join(", ")}`, `Subject: ${word(line(message.subject))}`, `Date: ${new Date().toUTCString().replace("GMT", "+0000")}`,
    `Message-ID: <${randomUUID()}@${from.address.split("@")[1]}>`, "Auto-Submitted: auto-generated", "MIME-Version: 1.0", `Content-Type: multipart/alternative; boundary="${edge}"`, "",
    part("text/plain", message.text) + (message.html ? part("text/html", message.html) : "") + `--${edge}--`, "",
  ].join("\r\n");
};

export const sendBySmtp = async (post: Post, message: { to: string[]; subject: string; text: string; html?: string }) => {
  if (!message.to.length || ![post.user, ...message.to].every((address) => ADDRESS.test(address))) throw new Error("not a mail address");
  const socket = connect({ host: post.host, port: post.port, servername: post.host });
  let heard = "";
  let wake: () => void = () => {};
  let broken: Error | null = null;
  const stop = (error: Error) => { broken ??= error; wake(); };
  const timer = setTimeout(() => stop(new Error("the mail server took too long")), 15_000);
  socket.on("data", (data: Buffer) => { heard += data.toString("latin1"); wake(); });
  socket.on("error", stop);
  socket.on("close", () => stop(new Error("the mail server hung up")));
  /** One whole answer: its last line has a space after the number. Only the number is reported, the rest may name people. */
  const expect = async (step: string, code: number) => {
    for (;;) {
      const answer = /^(?:\d{3}-.*\r\n)*(\d{3})(?: .*)?\r\n/.exec(heard);
      if (answer) {
        heard = heard.slice(answer[0].length);
        if (Number(answer[1]) !== code) throw new Error(`the mail server answered ${answer[1]} to ${step}`);
        return;
      }
      if (broken) throw broken;
      await new Promise<void>((resolve) => { wake = resolve; });
    }
  };
  const say = async (step: string, text: string, code: number) => { socket.write(`${text}\r\n`); await expect(step, code); };
  try {
    await expect("connect", 220);
    await say("hello", `EHLO ${post.user.split("@")[1]}`, 250);
    await say("sign-in", `AUTH PLAIN ${Buffer.from(`\0${post.user}\0${post.password}`).toString("base64")}`, 235);
    await say("sender", `MAIL FROM:<${post.user}>`, 250);
    for (const to of message.to) await say("receiver", `RCPT TO:<${to}>`, 250);
    await say("data", "DATA", 354);
    // Every line is base64 or a header of ours, so none can start with a dot.
    await say("message", `${compose({ name: post.name, address: post.user }, message)}\r\n.`, 250);
    socket.write("QUIT\r\n");
  } finally {
    clearTimeout(timer);
    socket.destroy();
  }
};
