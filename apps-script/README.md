# Apps Script backend

1. Create a Google Sheet with two tabs and these header rows (row 1):
   - `Wishlist`: `id`, `category`, `title`, `hint`, `price`, `url`, `options`, `hidden`, `position`
     (`options`: one `title | url` per line; `hidden`: `true` hides the row).
   - `Reservations`: `gift_id`, `token_hash`, `name`, `created_at`, `cancelled_at`
     (the script only stores a SHA-256 hash of the browser's token; `name` stays empty).
2. Extensions → Apps Script, paste `Code.gs`.
3. Deploy → New deployment → Web app: execute as **Me**, access **Anyone**. Copy the `/exec` URL.
4. Set `NEXT_PUBLIC_WISHLIST_API_URL` to that URL in the Pages build environment
   (the deploy workflow's build step), then redeploy.
5. After changing the script, create a new deployment version.

API: `GET` → `{gifts, reserved}`. `POST` (send as `text/plain` body, JSON) `{action: "reserve"|"cancel", giftId, token}` → `{ok}` or `{ok:false, error}`.
