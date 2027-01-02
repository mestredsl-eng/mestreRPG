---
name: gis-data-crs
description: Use when importing, storing, transforming, querying, or displaying GIS data, coordinates, GeoJSON, OSM, tiles, or spatial files.
---

# GIS Data and Coordinate Reference Systems

## Coordinate invariants
- GPS interchange coordinates are WGS84 / EPSG:4326.
- GeoJSON positions use longitude, latitude order (x, y), not latitude, longitude.
- APIs may expose named `lat` and `lon`; convert explicitly at boundaries.
- EPSG:3857 is a web-display projection, not a measurement CRS.
- Distance, area, and buffering require an appropriate projected CRS or geodesic calculation for the region and accuracy needs.
- Never assign a CRS to data as a substitute for transforming it.

## Data intake
For every layer/file, inspect format, encoding, geometry type, feature count, fields, CRS, extent, null/empty geometries, invalid geometries, and source date. Keep source URL, provider, retrieval date, license, and attribution with the dataset.

Prefer bounded extracts over indiscriminate global downloads. Avoid silently substituting a different source when data is missing or restricted.

## Transformations
1. Identify source CRS from trusted metadata.
2. Validate axis order and coordinate ranges.
3. Transform with a maintained geospatial library (PROJ/GDAL/PostGIS) and record source/target CRS.
4. Check transformed extent and known control points.
5. Preserve source geometry and provenance where practical.
6. Use stable precision appropriate to the source; do not imply centimeter accuracy from rounded coordinates.

## OpenStreetMap
- Respect tile provider usage policy, caching rules, attribution, and ODbL obligations.
- Nominatim is a geocoder, not a routing engine. Follow its usage policy and avoid bulk/unthrottled requests.
- Persist OSM object type/id and retrieval provenance when using OSM features.
- Do not assume tiles are satellite imagery.

## Validation
Test axis inversion, swapped lat/lon, CRS mismatch, null geometry, invalid polygon, antimeridian, high latitude, out-of-area results, and round-trip transformation. Compare representative known locations against an authoritative source.
