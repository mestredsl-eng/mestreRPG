---
name: gps-specialist
description: Use when a task spans GPS/GNSS acquisition, geolocation, GIS, geocoding, trajectories, NPC positioning, navigation integration, privacy, or location QA; routes work to the relevant specialist skills.
---

# GPS/GIS Engineering Specialist

## Routing
Load the narrowest specialist skill(s) alongside this orchestrator:
- Device GPS/GNSS, accuracy, freshness, permissions: `gps-gnss`.
- GIS data, CRS, GeoJSON, OSM, projections: `gis-data-crs`.
- Address/place resolution and ambiguity: `geocoding-resolution`.
- Tracks, stops, speed, map matching: `movement-trajectory`.
- Browser/mobile platform acquisition and sync: `location-platforms`.
- Routing, NAV, NPC pathfinding: `nav-routing-integration`.
- Consent, authorization, retention, spoofing: `location-privacy-security`.
- Test strategy and release gate: `location-qa-simulation`.

## System invariants
1. Never conflate observed device position, geocoded place, NPC game state, destination, and job application location.
2. Use WGS84 decimal degrees at external GPS boundaries; explicit axis-order conversion for GeoJSON.
3. Preserve accuracy, timestamp, source, and freshness on every observed fix.
4. GPS is not a routing engine, identity proof, or automatic attendance proof.
5. NAV/`world_routes` remains route authority; `posX/posY` remains cartographic-editor coordinates.
6. Client devices submit observations; server validates and owns authoritative game state.
7. Remote application workflows must work without physical proximity or GPS permission unless a separate, explicit eligibility rule requires otherwise.
8. Every location feature must have privacy, authorization, failure-state, and real-device verification coverage.

## Implementation protocol
Inspect existing contracts and data flow before editing. Define the source of truth for each location concept. Write failing tests first for behavior changes. Implement the smallest compatible change, preserve backward compatibility, run focused and full relevant suites, and report runtime/device limitations honestly.
