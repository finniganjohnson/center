# Faster local Spotify controls

The user approved improving local play/pause and skipping after observing slow responses. Each command currently waits behind polling, starts osascript, and rereads all metadata before acknowledging the click.

Use native Apple Events for play/pause, next, and previous, on a separate serial worker queue. Keep the existing script for status and volume to bound the change. Preserve the existing origin checks, fixed commands, process-ID permission checks, and explicit-only connection consent. Commands must never be automatically retried.

The UI sends transport commands independently of reads, preserves every transport click in order, and immediately reflects play/pause intent. Reads started before a command or while commands are outstanding cannot overwrite that intent. Reconcile using fresh status reads after commands, with a short follow-up for asynchronous track changes. A failed command clears queued transport actions and shows the observed connection/error state. Navigation and backgrounding do not cancel committed actions.

Alternatives: Spotify Web API adds account authorization and network dependence; the user chose local control. Replacing all status scripting is a larger change than needed for the reported controls lag. Native commands plus existing reads is the selected implementation slice; measure its benefit before expanding it.

Verify with UI race/order/failure tests, native event construction and error tests without real playback, the full suite, a desktop build, and an installed-app playback check. Do not claim audio latency from acknowledgement timings alone.

## Volume follow-up

The user confirmed the faster transport and requested the same improvement for volume, plus an always-visible full-page slider matching the bottom bar. Extend native commands to set Spotify's `pVol` property, validating an integer 0–100 before sending. The script remains the status reader. Volume uses an independent UI pending slot: first drag input sends immediately, subsequent continuous inputs are limited to one send per 50 ms and replace unsent values; release, keyboard, and mute flush the latest target. Preserve transport order and independent command failures. Status reconciliation must protect the latest volume intent then accept Spotify's rounded value.

Replace the full-page popup with an inline range, percent label, and mute/restoration speaker button. Remove popup focus/Escape handlers so Escape follows page navigation. Reuse the existing local icons. Verify actual native volume changes and both player surfaces, restoring the original volume afterward.
