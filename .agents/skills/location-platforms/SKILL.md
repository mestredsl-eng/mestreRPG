---
name: location-platforms
description: Use when implementing browser, Android, iOS, desktop, background, or permission-based location acquisition and synchronization.
---

# Location Platforms and Device Integration

## Platform adapters
Keep platform-specific acquisition behind a typed adapter. The domain layer consumes normalized fixes and status events; it must not depend directly on browser or mobile APIs.

## Browser
Use the Geolocation API only in a secure context and after user intent. Handle unsupported browsers, permission query limitations, denied permission, timeout, stale cache, and watcher lifecycle. Use `watchPosition` only while required and always call `clearWatch`.

## Mobile
Use platform-native permission and background-location APIs. Request foreground access first; request background access only when a feature truly requires it and explain the benefit. Respect OS indicators, battery constraints, approximate-location settings, and app lifecycle.

## Synchronization
- Attach client-generated event ID, entity/session ID, capturedAt, receivedAt, sequence number, and idempotency key.
- Treat capturedAt and server receivedAt separately.
- Reject replayed/duplicate events idempotently.
- Handle offline queues, retries with bounded backoff, and out-of-order delivery.
- Never let a late event overwrite a newer trusted fix.
- Reconcile clock skew and device/session changes.

## NPC distinction
A fictional NPC's location is authoritative game state, not a physical GPS reading. A real player's device location may inform optional mechanics only with explicit consent. Model NPC position, player/device position, destination, and job application location as separate concepts.

## Verification
Test secure/insecure contexts, permission transitions, background/foreground, app termination, offline recovery, duplicate delivery, reordered updates, device replacement, and battery-safe watcher shutdown.
