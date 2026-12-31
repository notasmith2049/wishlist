## Why

The home page is a placeholder. Guests need to see the wishlist and how many gifts are still available.

## What Changes

- Render the wishlist on `/` from typed seed data: intro, availability counter, gifts grouped by category.
- Gift cards show title, hint, price, link and a disabled "Reserve" placeholder.
- Gifts with options are shown as one gift; the counter counts gifts, not options.

## Capabilities

### New Capabilities
- `wishlist-page`: public page rendering the categorised wishlist and availability counter.

### Modified Capabilities

## Impact

`src/app/page.tsx`, new `src/data/wishlist.ts`, `src/lib/wishlist.ts`, tests. No reservations, database or admin UI.
