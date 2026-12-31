## Decisions

- Seed data is a typed constant in `src/data/wishlist.ts`; pure helpers (`countGifts`) live in `src/lib/wishlist.ts` so they are unit-testable.
- The page is a server component; the layout is a single column capped at ~760px.
- Reservation does not exist yet, so every gift is available and the Reserve button is disabled.
