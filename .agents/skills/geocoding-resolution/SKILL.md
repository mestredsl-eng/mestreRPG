---
name: geocoding-resolution
description: Use when resolving addresses, named places, landmarks, NPC home/work locations, reverse geocoding, or geocoder ambiguity.
---

# Geocoding and Place Resolution

## Distinguish concepts
- Geocoding resolves a textual address/place to a candidate coordinate.
- Reverse geocoding describes a coordinate.
- Place search finds candidate entities.
- Device positioning observes a device's current location.
These are not interchangeable. A geocoder result is not proof that a player or NPC is physically there.

## Resolution contract
Persist query, normalized query, provider, provider object ID, returned label, country/region/city, coordinate, CRS, retrieval time, confidence/importance if available, and candidate-selection rationale.

## Candidate selection
1. Normalize text without destroying meaningful diacritics or local names.
2. Constrain search by country, region, city, and feature type when known.
3. Compare candidate names and hierarchy; require a unique strong match for automated imports.
4. If candidates are ambiguous, return them for user selection; never pick the first result silently.
5. Reject candidates outside the expected city/country or with incompatible feature types.
6. Keep original query and provider response for reproducibility.

## NPC and job-location use
Store a place reference as a destination or anchor, separately from the NPC's current position. A candidate may apply for a job remotely from an internet-connected phone/PC; application location must not be confused with workplace proximity or physical attendance. If physical presence is required, use an explicit, consent-based verification policy with freshness and accuracy thresholds.

## Failure modes
Handle zero results, multiple matches, rate limits, provider outage, malformed geometry, low confidence, stale cache, and changed place names. Cache by normalized query + provider + locale, with expiry and source metadata.

## Tests
Include homonyms across cities, aliases, accents, transliteration, country mismatch, ambiguous candidates, no result, provider timeout, and geocoder result mistaken for live GPS.
