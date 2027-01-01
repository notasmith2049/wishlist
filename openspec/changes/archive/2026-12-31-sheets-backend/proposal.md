## Why
The wishlist and reservations must live outside the repo (GitHub Pages has no server). A Google Sheet behind an Apps Script web app stores them.

## What Changes
- `apps-script/Code.gs`: `doGet` (public gifts + reserved dates) and `doPost` (reserve / cancel with hashed token, locked).
- `src/lib/api.ts`: single client module, reads `NEXT_PUBLIC_WISHLIST_API_URL`, falls back to seed data when empty.
- Home page loads gifts from the client module; reserved gifts are counted as taken.
- New env var `NEXT_PUBLIC_WISHLIST_API_URL`; README setup instructions.

Out of scope: admin UI, emails, names, a reserve button UI.
