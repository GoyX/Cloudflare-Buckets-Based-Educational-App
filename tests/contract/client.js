/** Talks to any version of the app over plain HTTP, the way a browser without JavaScript would. */
const { USERS, PASSWORD } = require("../local/seed.js");

const decode = (text) => text.replace(/&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot|apos));/gi, (_, dec, hex, name) => (name ? { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" }[name.toLowerCase()] : String.fromCodePoint(dec ? Number(dec) : parseInt(hex, 16))));
const attributes = (tag) => Object.fromEntries([...tag.matchAll(/([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)].slice(1).map(([, name, a, b, c]) => [name.toLowerCase(), decode(a ?? b ?? c ?? "")]));

/** A page may arrive in pieces that a browser puts in their places. The same here, so that a slower answer reads like a fast one. */
const assembled = (html) => {
  const pieces = new Map();
  let whole = html.replace(/<div hidden id="S:([0-9a-f]+)">([\s\S]*?)<\/div>(?=<script[^>]*>(?:(?!<\/script>)[\s\S])*\$R[CS]\()/g, (_, id, piece) => { pieces.set(id, piece); return ""; });
  for (let round = 0; round < 5 && pieces.size; round++) whole = whole.replace(/<template id="[BP]:([0-9a-f]+)"><\/template>/g, (mark, id) => pieces.get(id) ?? mark);
  return whole;
};

const createClient = (base) => {
  const jar = new Map();
  const request = async (method, url, { headers = {}, body } = {}) => {
    const res = await fetch(new URL(url, base), { method, body, redirect: "manual", headers: { ...(jar.size ? { cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") } : {}), ...headers } });
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(";");
      const name = pair.slice(0, pair.indexOf("="));
      const value = pair.slice(pair.indexOf("=") + 1);
      if (!value || /max-age=0|expires=thu, 01 jan 1970/i.test(line)) jar.delete(name);
      else jar.set(name, value);
    }
    const bytes = Buffer.from(await res.arrayBuffer());
    const text = assembled(bytes.toString("utf8"));
    client.csrf = text.match(/<meta name="csrf-token" content="([^"]+)"/)?.[1] || client.csrf; // today's app only
    const location = res.headers.get("location");
    return { status: res.status, headers: res.headers, bytes, text, location: location && new URL(location, base).pathname + new URL(location, base).search };
  };
  const client = {
    jar, request, csrf: "",
    get: (url, headers) => request("GET", url, { headers }),
    /** Opens `page`, fills in the form that has a field called `field` (or whose HTML matches it), and sends it with everything the page put in it. */
    submit: async (page, field, values) => {
      const { text } = await client.get(page);
      const form = [...text.matchAll(/<form\b[^>]*>[\s\S]*?<\/form>/gi)].map(([html]) => html).find((html) => (field instanceof RegExp ? field : new RegExp(`name="${field}"`)).test(html));
      if (!form) { if (process.env.KEEP_FAILED) require("fs").writeFileSync(process.env.KEEP_FAILED, text); throw new Error(`${page}: no form with a field called ${field}`); }
      const start = attributes(form.match(/<form\b[^>]*>/i)[0]);
      const fields = {};
      for (const [tag] of form.matchAll(/<input\b[^>]*>/gi)) {
        const a = attributes(tag);
        if (a.name && !(/^(checkbox|radio)$/.test(a.type) && !("checked" in a)) && !/^(submit|button|file)$/.test(a.type)) fields[a.name] = a.value ?? "";
      }
      const data = { ...fields, ...values };
      const multipart = /multipart/i.test(start.enctype || start.enctype || "");
      const body = multipart ? new FormData() : new URLSearchParams();
      for (const [name, value] of Object.entries(data)) for (const one of [value].flat()) body.append(name, one);
      return request("POST", start.action || page, { body, headers: { origin: base, "sec-fetch-site": "same-origin" } });
    },
    signIn: (who, password = PASSWORD) => client.submit("/login", "password", { email: USERS[who]?.email ?? who, password }),
  };
  return client;
};

module.exports = { createClient, decode };
