// Second lock behind Cloudflare Access. Access sits in front of the hostname and lets only the allowed
// account(s) through; every request it passes carries a signed token in the header
// Cf-Access-Jwt-Assertion. This checks that token here too, so a misconfigured Access policy alone
// cannot open the site: signature against Access's published keys, RS256 only, this application's
// audience tag, the team as issuer, not expired, and an allowed email (ALLOWED_EMAIL, one address or
// several separated by commas). Returns the email or null.

const KEY_TTL_MS = 60 * 60 * 1000; // Access rotates its keys every few weeks; an hour is plenty
const REFETCH_MS = 60 * 1000; // an unknown key id refetches at most once a minute
let cache = { team: null, keys: null, at: 0 };

export async function accessEmail(request, env, { fetchKeys = defaultFetchKeys, now = Date.now() } = {}) {
  const team = env.ACCESS_TEAM_DOMAIN; // e.g. https://<your-team>.cloudflareaccess.com
  const aud = env.ACCESS_AUD;
  const allowed = String(env.ALLOWED_EMAIL || "").split(",").map((e) => e.trim().toLowerCase()).filter(Boolean);
  if (!team || !aud || !allowed.length) return null; // not configured: nothing opens

  const token = request.headers.get("cf-access-jwt-assertion");
  if (!token || token.length > 8192) return null;
  const parts = token.split(".");
  if (parts.length !== 3) return null;

  let header, payload;
  try {
    header = JSON.parse(text(parts[0]));
    payload = JSON.parse(text(parts[1]));
  } catch {
    return null;
  }
  if (header?.alg !== "RS256" || typeof header.kid !== "string") return null;

  const jwk = await keyFor(team, header.kid, fetchKeys, now);
  if (!jwk) return null;
  let valid = false;
  try {
    const key = await crypto.subtle.importKey(
      "jwk",
      { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
      { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
      false,
      ["verify"]
    );
    valid = await crypto.subtle.verify(
      "RSASSA-PKCS1-v1_5",
      key,
      bytes(parts[2]),
      new TextEncoder().encode(`${parts[0]}.${parts[1]}`)
    );
  } catch {
    return null;
  }
  if (!valid) return null;

  const t = now / 1000;
  const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
  if (!audiences.includes(aud)) return null;
  if (payload.iss !== team) return null;
  if (!(typeof payload.exp === "number" && payload.exp > t)) return null;
  if (typeof payload.nbf === "number" && payload.nbf > t + 60) return null;
  const email = String(payload.email || "").toLowerCase();
  return email && allowed.includes(email) ? email : null;
}

async function keyFor(team, kid, fetchKeys, now) {
  const fresh = cache.team === team && cache.keys && now - cache.at < KEY_TTL_MS;
  let key = fresh ? cache.keys.find((k) => k.kid === kid) : null;
  if (key) return key;
  if (fresh && now - cache.at < REFETCH_MS) return null;
  try {
    const keys = await fetchKeys(team);
    if (Array.isArray(keys)) cache = { team, keys, at: now };
  } catch (err) {
    console.log("access keys fetch failed:", err.message);
  }
  return cache.team === team ? cache.keys?.find((k) => k.kid === kid) ?? null : null;
}

async function defaultFetchKeys(team) {
  const res = await fetch(`${team}/cdn-cgi/access/certs`, { cf: { cacheTtl: 600 } });
  if (!res.ok) throw new Error(`certs ${res.status}`);
  return (await res.json()).keys;
}

// Test hook: forget the cached keys.
export function resetAccessCache() {
  cache = { team: null, keys: null, at: 0 };
}

function bytes(b64url) {
  const b64 = b64url.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64url.length + 3) % 4);
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}

function text(b64url) {
  return new TextDecoder().decode(bytes(b64url));
}
