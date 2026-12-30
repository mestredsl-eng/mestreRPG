# GPS/GIS Specialist Skills — PR 700

This directory contains the project-specific skill pack for GPS/GNSS, geolocation, GIS, NPC positioning, routing integration, privacy, and QA.

## Included skills

| Skill | Scope |
|---|---|
| `gps-specialist` | Router and system-wide invariants |
| `gps-gnss` | Device fixes, accuracy, freshness, permissions, signal loss |
| `gis-data-crs` | WGS84, EPSG, GeoJSON axis order, GIS formats, OSM |
| `geocoding-resolution` | Address/place search, ambiguity, reverse geocoding |
| `movement-trajectory` | Tracks, filtering, stops/trips, map matching |
| `location-platforms` | Browser/mobile acquisition, lifecycle, synchronization |
| `nav-routing-integration` | NAV/world_routes, routing, NPC movement, remote applications |
| `location-privacy-security` | Consent, authorization, retention, spoofing, data minimization |
| `location-qa-simulation` | Unit/contract/integration/device/runtime tests and release gates |

## How agents should use this pack

For any GPS/location task, load `gps-specialist` first, then load every narrow skill relevant to the change. A task that stores coordinates usually needs `gps-gnss`, `gis-data-crs`, `location-privacy-security`, and `location-qa-simulation`. A moving NPC additionally needs `movement-trajectory` and `nav-routing-integration`. Browser/mobile acquisition needs `location-platforms`.

## MestreRPG-specific invariants

- Device position, geocoded place, NPC authoritative game position, destination, and remote job application location are separate concepts.
- WGS84 coordinates never overwrite the cartographic editor's `posX/posY`.
- GPS and Nominatim do not replace NAV/`world_routes` for routing.
- NPC authoritative state is validated and persisted server-side.
- Remote job applications may be submitted from another location and must not require GPS unless an independent, explicit eligibility rule says so.
- Location denial or loss must degrade gracefully and must not fabricate coordinates.

## Upstream references and provenance

The workflow is informed by public geospatial agent-skill work:
- [TerraLabAI/geoai-skills](https://github.com/TerraLabAI/geoai-skills) — MIT; GIS data, CRS, cartography, spatial analysis, and geoprocessing practices.
- [muend/geoai-skills](https://github.com/muend/geoai-skills) — MIT; movement/trajectory analytics, geospatial engineering, and cartographic QA.

The files in this directory are project-specific guidance written for MestreRPG. They are not a claim that third-party repositories or local ChatGPT skill catalogs were installed. Consult upstream repositories for their current full skill sets and licenses before copying their files or scripts.

## Validation boundary

These are agent instructions, not runtime code or a GPS provider. Their presence does not prove device location, live GPS, map rendering, or production integration works. Those claims require the tests and runtime evidence defined in `location-qa-simulation`.
