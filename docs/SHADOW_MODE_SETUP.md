# SocialX — Appwrite Shadow Mode (Stage 1)

This stage initializes Appwrite alongside the existing Supabase application. It is intentionally non-migrating.

## Configuration

- Appwrite endpoint: `https://fra.cloud.appwrite.io/v1`
- Project ID: `6b12205b003a632dc9f6`
- Database ID: `6b1223940018bf1d501d`
- Storage bucket ID: `socialx_media`
- Browser SDK: Appwrite Web SDK `29.5.0` via the official CDN distribution.

## What changed

- Corrected the regional Appwrite endpoint in `appwrite/config.js`.
- Removed `process.env` references from the browser-shared configuration. Server-only overrides must live in a server-only configuration file.
- Added `appwrite/shadow-init.js`, which initializes `window.socialxAppwriteShadow` without replacing `window.sb`.
- Added a read-only connection test in the About section. The test calls `account.get()`: an expected unauthenticated response (HTTP 401) is treated as proof that the browser reached the Appwrite project. It does not create an Appwrite session.
- Added an npm `test` script for the existing test suite.

## Safety guarantees for this stage

- `auth.js` is unchanged. Supabase remains the active authentication provider.
- No Supabase data is read, migrated, modified, or deleted by the new shadow bootstrap.
- No Appwrite users, rows, files, functions, API keys, or schema objects are created or modified.
- The Appwrite client is only initialized in the browser; the connection test is a read-only account request.

## How to verify after deployment

1. Deploy this project to the registered GitHub Pages hostname.
2. Open the site and navigate to **حول SocialX**.
3. Click **اختبار اتصال Appwrite**.
4. If the result says the Appwrite project was reached and no Appwrite session exists, the shadow connection passed. This is expected while Supabase remains the active login provider.
5. If it reports a network/CORS error, confirm that the Appwrite Web platform includes `naowfalkasmi-dot.github.io` exactly.

A successful local syntax check is not proof of a live cloud connection. The live test must be run in the browser after deployment.
