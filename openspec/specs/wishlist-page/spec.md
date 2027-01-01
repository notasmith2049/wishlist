# wishlist-page Specification

## Purpose
Public page rendering the categorised wishlist and availability counter.

## Requirements

### Requirement: Wishlist page lists gifts by category
The home page SHALL render an intro, an availability counter and the gifts grouped by category.

#### Scenario: Categories and gifts visible
- **WHEN** a visitor opens `/`
- **THEN** each category heading and its gifts are shown, each gift with title, optional hint, optional price, optional link and a disabled "Reserve" button

### Requirement: Counter counts gifts, not options
The counter SHALL read "N of M gifts still available", where M is the number of gifts and a gift with options counts once.

#### Scenario: Gift with options
- **WHEN** a gift has several options
- **THEN** it counts as one gift and its options are listed as alternatives where any one covers the gift

### Requirement: Letter-like responsive layout
The page SHALL use a single column with a maximum width of about 760px.

#### Scenario: Phone viewport
- **WHEN** the viewport is narrow
- **THEN** content stays in one column without horizontal overflow

### Requirement: Reserved gifts are counted as taken
The counter SHALL subtract gifts reported as reserved by the API, and reserved gifts SHALL be marked "Reserved".

#### Scenario: One gift reserved
- **WHEN** the API reports a gift id in `reserved`
- **THEN** that gift is marked "Reserved" and not counted as available
