## Decisions
- Static export: the page is a client component that fetches the API in the browser. Without the URL it renders the seed data directly (offline, e2e).
- The API returns flat gifts with a `category` field; the client groups them in order of first appearance.
- Row parsing/validation is pure JS in `Code.gs` (no Apps Script globals) and is unit-tested by loading the file in Vitest; the client validates the response shape in `src/lib/api.ts`.
- Reservation tokens are random strings kept in the browser; only a SHA-256 hash is stored.
