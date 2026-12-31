## ADDED Requirements

### Requirement: Reserved gifts are counted as taken
The counter SHALL subtract gifts reported as reserved by the API, and reserved gifts SHALL be marked "Reserved".

#### Scenario: One gift reserved
- **WHEN** the API reports a gift id in `reserved`
- **THEN** that gift is marked "Reserved" and not counted as available
