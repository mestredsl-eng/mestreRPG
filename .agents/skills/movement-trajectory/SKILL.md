---
name: movement-trajectory
description: Use when working with timestamped GPS/GNSS tracks, moving NPCs, player/device trails, stop detection, speed, heading, map matching, or mobility privacy.
---

# Movement and Trajectory Analytics

## Data model
A trajectory is an ordered sequence of fixes for one tracked entity: entity ID, capturedAt UTC, WGS84 coordinate, horizontal accuracy, source, and quality flags. Report fix count, time span, median sampling interval, interval distribution, and missing periods before analysis.

## Cleaning sequence
1. Validate coordinate, timestamp, accuracy, and entity identity.
2. Sort by captured time; handle duplicate timestamps deterministically.
3. Detect gaps and stale periods; do not interpolate long gaps as observed movement.
4. Flag outliers using accuracy-aware distance/time and plausible movement constraints.
5. Preserve raw fixes; produce a separate cleaned/derived series.
6. Compute geodesic distance or use an appropriate projected CRS.
7. Derive speed/heading only when sampling interval and accuracy support it.

A point jump must not automatically become a teleport or a high-speed movement event. Use reported accuracy and sampling cadence to assess plausibility.

## Stops and trips
Use hysteresis and minimum dwell time for stop detection. State thresholds explicitly and tune to sampling interval. Separate observed stops from game-authored NPC schedules or scripted movement. A stop is not proof of presence if the fix is inaccurate or stale.

## Map matching
Map matching is probabilistic inference against a road/path network, not coordinate correction. Preserve raw trace, matched edge, confidence, network version, and algorithm. Do not map-match when network coverage or mode is incompatible. Walking, driving, and game-world movement require distinct networks and rules.

## Privacy
Avoid retaining individual traces longer than needed. Aggregate or coarsen for analytics; restrict exact tracks to authorized roles; provide deletion/retention controls. Never publish identifiable movement histories.

## Verification
Test jitter, drift, sparse fixes, dense fixes, gaps, duplicate/out-of-order timestamps, clock skew, impossible speed, low accuracy, tunnels/urban canyons, and network mismatch. Include adversarial cases near the antimeridian.
