---
name: gps-gnss
description: Use when implementing, debugging, or validating device positioning from GPS/GNSS, including browser and mobile geolocation, accuracy, freshness, permissions, and signal loss.
---

# GPS/GNSS Positioning

## Mission
Produce a defensible current-position estimate with explicit uncertainty. A coordinate without timestamp, accuracy, source, and status is not a trustworthy fix.

## Required fix contract
Represent a fix with:
- `latitude`, `longitude`: WGS84 decimal degrees, finite numbers; latitude [-90, 90], longitude [-180, 180].
- `accuracyMeters`: non-negative horizontal accuracy radius as supplied by provider; never relabel it as precision.
- `capturedAt`: timezone-aware timestamp normalized to UTC.
- `source`: gps, fused, network, manual, or geocoder; distinguish observed fixes from geocoded place centroids.
- `provider`, optional altitude/altitudeAccuracy/heading/speed, device/session reference, and quality flags.
- `status`: fresh, stale, unavailable, denied, timeout, or invalid.

Reject NaN, Infinity, out-of-range coordinates, impossible timestamps, negative accuracy, and unknown CRS. Preserve raw provider data separately from normalized values when auditability matters.

## Acquisition workflow
1. Request permission only after a user-visible action and explain why location is needed.
2. Prefer device fused positioning where available; do not assume every browser fix is satellite-only GNSS.
3. Set explicit timeout, maximum age, and high-accuracy preference based on the use case; do not use one universal setting.
4. Capture timestamp and reported accuracy on every update.
5. Treat permission denial, timeout, unsupported API, unavailable signal, and stale cache as distinct states.
6. Stop watchers on logout, component teardown, campaign change, or explicit user stop.
7. Never silently replace a live fix with an IP-derived estimate.

## Quality and freshness
- Define product-specific acceptance thresholds; report accuracy instead of inventing it.
- Use monotonic elapsed time for local interval calculations and UTC wall-clock timestamps for persisted events.
- Detect stale fixes, jumps, impossible speeds, and duplicate samples before using them.
- Do not smooth away real movement; keep raw and filtered tracks separately.
- For NPCs, use explicit simulation state when a character is not physically tracked; do not fabricate device GPS.

## Security
- Location access is opt-in, least-privilege, and revocable.
- Do not expose precise player/device coordinates to other users by default.
- Never log raw coordinates in routine telemetry; redact or coarsen them.
- Do not use IP geolocation as proof of physical presence.

## Verification
Test permission granted/denied/revoked, timeout, no signal, stale cache, inaccurate fix, malformed values, antimeridian, poles, background/resume, watcher cleanup, and device clock skew. Test on real mobile devices in addition to mocks.
