const diagnostics = require("../utils/r2Diagnostics.js");

const esc = (v) =>
  String(v === null || v === undefined ? "" : v)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");

const ms = (v) => (v === null || v === undefined ? "—" : `${esc(v)} ms`);
const cell = (r) => (r.error ? `<span style="color:#b00020">${esc(r.error)}</span>` : ms(r.ms));

const row = (label, value) => `<tr><th>${esc(label)}</th><td>${value}</td></tr>`;

const render = (r, summary) => `<!doctype html>
<html lang="en" dir="ltr"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<title>R2 diagnostics</title>
<style>
body{font:15px/1.5 system-ui,sans-serif;max-width:760px;margin:2rem auto;padding:0 1rem;color:#111}
table{border-collapse:collapse;width:100%;margin:.5rem 0 1.5rem}
th,td{border:1px solid #ddd;padding:.4rem .6rem;text-align:left;vertical-align:top}
th{background:#f6f6f6;width:34%}
.sum{background:#fff8e1;border:1px solid #f0d36b;padding:.6rem 1rem;border-radius:6px}
.sum li{margin:.3rem 0}
</style></head><body>
<h1>R2 diagnostics</h1>
<p>Measured from this server at ${esc(r.generatedAt)}. Reload the page to run it again; run it several times, the fault is intermittent.</p>
<div class="sum"><strong>Reading</strong><ul>${summary.map((l) => `<li>${esc(l)}</li>`).join("")}</ul></div>

<h2>Server</h2>
<table>${row("Node", esc(r.runtime.node))}${row("Uptime", `${esc(r.runtime.uptimeSec)} s`)}${row("Memory (RSS)", `${esc(r.runtime.rssMb)} MB`)}</table>

<h2>DNS</h2>
<table>${row("Host", esc(r.dns.host))}${row("Lookup", cell(r.dns))}${row("Addresses", esc((r.dns.addresses || []).join(", ")))}</table>

<h2>New connection to R2 (TCP + TLS)</h2>
<table>${r.connects.map((c, i) => row(`Attempt ${i + 1}`, cell(c))).join("")}</table>

<h2>R2 request (single attempt, no retries)</h2>
<table>${r.r2.map((c, i) => row(`Request ${i + 1}`, cell(c))).join("")}</table>
${
  r.cdn
    ? `<h2>CDN for segments</h2><table>${row("URL", esc(r.cdn.url))}${row("Response", r.cdn.error ? cell(r.cdn) : `${esc(r.cdn.status)} in ${ms(r.cdn.ms)}`)}${row("CORS allow-origin", esc(r.cdn.allowOrigin || "(none)"))}${row("Cloudflare cache", esc(r.cdn.cfCache || "(none)"))}</table>`
    : "<p>CDN for segments is not configured (R2_PUBLIC_BASE_URL is unset): segments are streamed through this server.</p>"
}
</body></html>`;

const diagnosticsGET = async (req, res) => {
  const result = await diagnostics.run();
  const summary = diagnostics.summarise(result);
  res.set("Cache-Control", "no-store");
  res.set("X-Robots-Tag", "noindex");
  return res.status(200).type("html").send(render(result, summary));
};

module.exports = { diagnosticsGET };
