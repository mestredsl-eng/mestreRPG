---
name: location-qa-simulation
description: Use when testing GPS/location systems, simulators, geospatial APIs, device edge cases, NPC location behavior, or release readiness.
---

# Location QA and Simulation

## Test layers
1. Pure unit tests: coordinate validation, CRS conversion, distance, freshness, trajectory filters.
2. Contract tests: API schemas, status codes, authorization, pagination, idempotency.
3. Integration tests: database persistence, event ordering, NAV/world_routes, campaign isolation.
4. Device tests: browser/mobile permissions, actual location hardware, background lifecycle.
5. Runtime acceptance: end-to-end scenario in a running MestreRPG environment.

## Required scenarios
- Equator, poles, antimeridian, negative coordinates, zero coordinate values.
- Latitude/longitude swap and GeoJSON axis order.
- GPS denied, unsupported, timeout, no signal, stale cache, inaccurate fix.
- Urban canyon drift, tunnel loss, indoor no-fix, device clock skew.
- Offline queue, retry, duplicate and out-of-order updates.
- Multiple campaigns and concurrent NPC updates.
- Remote job application from a different city/device with no GPS permission.
- Unauthorized location query, cross-campaign access, revoked consent.
- NAV route exists, no route, and route provider unavailable.

## Test evidence
Record exact command, environment, commit SHA, result counts, and known exclusions. A green unit test is not proof of real device GPS or production runtime. Never claim physical-device or production validation unless performed.

## Release gate
Block release on coordinate corruption, axis inversion, cross-campaign leakage, authorization bypass, fabricated precision, stale position accepted as live, or client-side authority over NPC state.
