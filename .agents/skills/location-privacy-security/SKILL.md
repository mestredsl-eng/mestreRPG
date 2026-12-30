---
name: location-privacy-security
description: Use when storing, transmitting, displaying, sharing, retaining, or authorizing access to precise player, device, NPC, or movement location data.
---

# Location Privacy and Security

## Data minimization
Collect only the precision, frequency, and retention required by the feature. Prefer place IDs or coarse regions over exact coordinates when exact coordinates are unnecessary.

## Consent and transparency
Explain purpose, precision, sampling frequency, recipients, retention, and how to stop collection. Make collection visibly active and revocable. Denial must not break unrelated gameplay.

## Access control
Enforce authorization server-side for every read and write. Separate player, campaign, NPC, master/admin, and operational roles. Do not trust client-supplied role, entity ownership, or coordinates.

## Integrity
Validate payload size, ranges, timestamps, accuracy, sequence, entity ownership, and rate limits. Use idempotency keys and replay protection. Treat GPS spoofing as possible; GPS is not strong identity or attendance proof.

## Storage and logs
Encrypt transport and sensitive storage according to project standards. Keep precise coordinates out of application logs, analytics exports, crash reports, and URLs. Define retention and deletion behavior. Audit privileged access without duplicating the precise coordinate in audit messages.

## Threat model
Consider spoofed location, replay, account takeover, unauthorized tracking, cross-campaign leakage, malicious geocoder results, provider abuse, and location inference from public map markers.

## Tests
Unauthorized access, cross-campaign IDOR, forged timestamps, spoofed coordinates, replay, excessive update rate, data export, deletion, and revocation.
