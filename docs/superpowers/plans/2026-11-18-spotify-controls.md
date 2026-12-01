# Faster Spotify Controls Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Remove status/script overhead from play/pause and skip commands.

**Architecture:** A serial native Apple Event command worker operates independently of the existing status/volume script worker. The UI keeps ordered commands and rejects obsolete snapshots before refreshing confirmed state.

**Tech Stack:** Swift/AppKit/Carbon, WebKit, vanilla JavaScript, Node tests.

**Spec:** ../specs/2026-11-18-spotify-controls-design.md

## Constraints and review focus

Keep consent explicit, commands allowlisted, work off the main thread, and delivery single-attempt. Preserve rapid clicks, prevent stale replies from reverting intent, reconcile failures, preserve navigation behavior, and suppress queued native work on shutdown.

## Implementation

- [x] Add failing UI tests for commands bypassing pending reads, immediate pause feedback, ordered rapid skips/toggles, stale replies after acknowledgement, and failure without replay.
- [x] Add native tests for Spotify event codes and targets, no interaction, finite timeout, reply errors, and send failures.
- [x] Implement native transport in desktop/SpotifyController.swift and independent UI transport handling in public/spotify.js. Retain status and volume behavior.
- [x] Run the focused tests and full npm test suite; build and verify the installed desktop app, preserving pending notes through normal quit.
- [x] Exercise installed playback, record acknowledgement timing without conflating it with audio latency, and update docs/desktop.md with verified results.

Independent review identified and verified fixes for overlapping volume acknowledgements and preservation of committed volume changes after transport failure. Final suite: 59 passed, including the opt-in native permission check. Installed native replies: 0.3–11 ms; no audible-latency claim.

## Volume follow-up

- [x] Add native property-event and validation tests, plus UI regressions for live dragging, coalescing, stale snapshots, failure, mute, and release flushing.
- [x] Send volume through native Apple Events with an independent UI pending slot and 50 ms drag throttle.
- [x] Replace the full-page volume popup with a persistent slider and mute button; remove obsolete popup handlers/tests.
- [x] Review, run the full suite, install, verify the inline layout and native volume updates, restore original volume, and record results.

Volume follow-up verified: 66 tests passed, independent review had no actionable findings, installed assets/signature verified. Inline full-page slider, native bottom-bar drag, and full-page mute/restoration were observed; original volume restored to 100%, playback stayed paused. First live native volume acknowledgement was approximately 11 ms.
