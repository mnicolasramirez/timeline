// Private, read-only travel archive. Cloudflare Access sits in front of the hostname; this Worker runs
// before every static file (run_worker_first) and serves nothing unless Access's signed token checks out
// (access.js). If ACCESS_AUD or ALLOWED_EMAIL is empty, nothing opens.
import { accessEmail } from "./access.js";

const SECURITY = {
  "X-Robots-Tag": "noindex, nofollow",
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "strict-origin-when-cross-origin",
  "X-Frame-Options": "DENY",
  "Cache-Control": "private, no-store",
};

export default {
  async fetch(request, env) {
    const email = await accessEmail(request, env);
    if (!email) {
      return new Response("Access restricted.", { status: 403, headers: { "Content-Type": "text/plain; charset=utf-8", ...SECURITY } });
    }
    if (request.method !== "GET" && request.method !== "HEAD") {
      return new Response("Read only.", { status: 405, headers: { Allow: "GET, HEAD", ...SECURITY } });
    }
    const res = await env.ASSETS.fetch(request);
    const out = new Response(res.body, res);
    for (const [k, v] of Object.entries(SECURITY)) out.headers.set(k, v);
    return out;
  },
};
