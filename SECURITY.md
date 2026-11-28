# Security

## Reporting a vulnerability

Please report security problems privately, through GitHub: open the repository's **Security** tab and choose **Report a vulnerability**. Do not open a public issue for them.

Say what you found, how to reproduce it and what it affects. You should get a first answer within a week. Once a fix is out, the report is credited to you unless you prefer otherwise.

## Supported versions

Fixes go into the latest release on `main`. There are no long-term branches.

## Scope

In scope: the Worker (`worker/src/`), the site's scripts (`site/src/*.js`) and the pipeline's handling of files it is given. For example: a way to read the archive without passing Cloudflare Access, to run script on a page through data in an export, or to make the pipeline write outside its work folder.

Out of scope: your own Cloudflare account, Access policy and tokens, and what you put in your own config.

## What the project does to stay safe

- The site is read-only and static: no database, no API, no forms that write anything.
- The Worker runs before every file and serves nothing unless Cloudflare Access's signed token checks out: RS256 signature against Access's published keys, this application's audience tag, the team as issuer, not expired, and an allowed email. If the audience tag or the allowed email is empty, nothing opens. A missing or forged `Cf-Access-Jwt-Assertion` header gets a 403 from the Worker even if Access itself were misconfigured.
- Responses carry `noindex`, `no-store`, `nosniff` and `X-Frame-Options: DENY`.
- Place names from exports are HTML-escaped wherever they are written into pages.
- The Google Places step sends only place IDs (no coordinates, no dates) and only when you run it.
- Secrets come from environment variables (`CLOUDFLARE_API_TOKEN`, `GOOGLE_PLACES_API_KEY`) or, on macOS, a Keychain item you name in your config. None is ever written to a file.

Keep your data folder (exports, work folders, built site, `trips.config.json`, `wrangler.jsonc`) outside the repository. The repository's `.gitignore` ignores everything except the code folders, as a second guard.
