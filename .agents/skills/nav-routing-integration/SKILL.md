---
name: nav-routing-integration
description: Use when integrating GPS coordinates with road/path routing, navigation, route costs, travel time, game-world movement, or NPC pathfinding.
---

# Navigation and Routing Integration

## Separation of responsibilities
- GPS/GNSS supplies observed position fixes.
- Geocoding resolves names and addresses.
- Routing computes a path over a versioned network.
- NAV / `world_routes` remains the MestreRPG authority for in-game routes, connectivity, distance, and travel.
- Cartographic editor `posX/posY` remains local map coordinates and must not be overwritten by geographic latitude/longitude.

## Route request contract
Include origin, destination, travel mode, network/provider/version, constraints, requestedAt, and routing profile. Return geometry, distance, estimated duration, warnings, and provenance. Clearly label estimates versus observed travel.

## Integration rules
1. Validate both endpoints and their CRS.
2. Select a network compatible with travel mode and world/campaign.
3. Respect barriers, one-way edges, access restrictions, and disconnected components.
4. Keep routing provider errors distinct from no-path results.
5. Never calculate route distance as straight-line distance unless explicitly labeled as such.
6. Do not infer a route from OSM tiles or Nominatim.
7. NPC movement follows authoritative game rules and server-side state transitions, not client-submitted coordinates.

## Remote job applications
Allow an NPC/player to submit an application over the internet from a supported PC or phone, independent of physical proximity to the workplace. Keep application submission, candidate eligibility, NPC current location, destination, and attendance verification separate. Do not block remote application merely because GPS is unavailable.

## Tests
Disconnected graph, mode mismatch, inaccessible edge, missing route, provider timeout, invalid endpoint, stale origin, straight-line vs routed distance, and application from remote device.
