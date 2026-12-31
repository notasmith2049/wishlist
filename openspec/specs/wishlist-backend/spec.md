# wishlist-backend Specification

## Purpose
Google Sheet + Apps Script storage for the wishlist and reservations, and the client module that reads it.

## Requirements
### Requirement: Public read endpoint
`doGet` SHALL return `{gifts, reserved}` with public fields only, where `reserved` maps each actively reserved gift id to the date of its latest reserve or cancel; it SHALL never include a name or token hash.

#### Scenario: Hidden and incomplete rows
- **WHEN** a Wishlist row has no `id` or no `title`, or `hidden` is true
- **THEN** it is not returned

### Requirement: Reserve and cancel
`doPost` SHALL accept `{action: "reserve" | "cancel", giftId, token}`, serialised with a lock, allow one active reservation per gift, and store only a hash of the token.

#### Scenario: Second reserve loses
- **WHEN** a gift already has an active reservation
- **THEN** a further reserve is rejected

#### Scenario: Cancel needs the same token
- **WHEN** cancel is called with a different token
- **THEN** the reservation stays active

### Requirement: Client falls back to seed data
`src/lib/api.ts` SHALL read the API at `NEXT_PUBLIC_WISHLIST_API_URL` and use the seed data when it is empty.

#### Scenario: No URL configured
- **WHEN** the variable is empty
- **THEN** no network request is made and the seed wishlist is shown
