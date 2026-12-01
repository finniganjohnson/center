# Center — theme brief

## The idea

A calm, personal place inside the computer where I can see my agents, wander into other things, and easily return to the task at hand.

The app should help preserve continuity when my attention moves. Returning should feel easy: I can recognize what I was doing, see what needs me, and take the next small step.

**User's words:** “Somewhere where I can get distracted by things, but the app helps me return to the task at hand.”

## Confirmed name

**The app is called Center.** The user has confirmed this choice.

Center emphasizes returning, orientation, and a steady place amid several streams of work. The personal desk or cubicle metaphor still informs the atmosphere.

Possible supporting line: **“A place to come back to.”** This describes the product's purpose; it does not need to become a large headline in the interface.

## Feel

Grounded, calm, and a little cozy. Think of a tidy desk under a warm lamp, with a few useful things left exactly where you need them. The workspace can feel lived in without becoming cluttered.

Use warmth through color, spacing, typography, and restrained detail. The main view should feel familiar after repeated use. Leave room for curiosity and movement between tasks, with a stable point of return.

## Visual direction

- **Surfaces:** warm charcoal, soft stone, or parchment; gently distinguish the desk from the cards resting on it. Start by warming the existing dark theme.
- **Text:** warm off-white with readable secondary text. Use clear, comfortable type sizes and short labels.
- **Brand color:** `#0725eb`, confirmed in Figma November 17, 2026. The canonical value is in `assets/brand/center.json`; the icon build generates the web `--brand` token in `public/brand/brand.css`. Existing dashboard sage accents remain in place until a separate interface color pass. Preserve distinct blue, amber, green, and red status signals, paired with text labels.
- **Shape:** modest corner rounding, soft borders, and subtle depth. Give each task a recognizable place.
- **Motion:** brief, gentle transitions for meaningful changes. Keep the resting screen still and respect reduced-motion preferences.
- **Density:** enough space to breathe, with the active work and useful controls visible immediately. Give task content more space than branding.
- **Interface icons:** use the existing local Font Awesome assets consistently. The app's brand icon follows the custom direction below.

## Approved app icon

Refined November 17, 2026 after visual iteration and a Dock legibility review. The earlier reference is `assets/brand/center-approved.png`; the current production geometry is `assets/brand/center.json`.

Use one very large solid brand dot with two thick concentric bands wrapping around it on a pure-white rounded tile. On the 1024 px canvas, the dot has radius 200, the bands have centerline radii 280 and 376, and both bands are 64 px thick. Keep the white gaps between all three shapes clear.

All three shapes use the same brand blue, `#0725eb`. The center dot is fully opaque. Each band has one uniform opacity, determined by its centerline radius: `alpha = 1 - 0.8 * radius / maximumBandRadius`. This gives approximately 40.4% opacity for the inner band and 20% for the outer band. The tile is pure white (`#ffffff`); the exterior is transparent. Production assets are rendered in sRGB to preserve the exact color values and clean edges.

All sizes use the same dot and two bands. `desktop/BuildIcon.swift` produces the native iconset, web favicon, transparent mark, 1024 px master, brand CSS token, and display-size preview sheet.

The intended meaning: **attention can wander, and there is always a center to return to.**

## Attention and returning

The central design question is: **“When I come back after getting distracted, can I quickly find my way?”**

A promising interaction to explore is one persistent **current task** or **return point**, chosen by the user. Other agents remain available around it. An agent asking for input should be visible without automatically replacing that return point.

A return point could show the task title and a direct “Back to…” action. Later, it might include a trustworthy note about where I left off or the next step. Any such note needs an explicit source or user input; the current status feed alone cannot establish what I intended to do next.

Treat this as a possible next feature, separate from the initial visual refresh. It is not functionality the prototype already provides.

## Voice

Short, ordinary, reassuring language. No guilt about time away or pressure to optimize every moment.

Useful examples:

- “On your desk”
- “Back to the website”
- “Needs your input”
- “Ready when you are”

Status wording must remain accurate: a finished turn does not necessarily mean successful work.

## Suggested first pass for the main chat

Use this brief to refine the existing desktop app's visual identity and copy under the confirmed name **Center**, including the app icon direction above. Keep the Codex and Claude integrations, session navigation, and native app behavior working.

Make a small, reviewable visual pass first: warmer surfaces, quieter branding, clearer task hierarchy, and a consistent status treatment. Then assess whether a user-selected return point would make coming back to work easier.

The measure of success is simple: **after attention wanders, the app makes returning feel natural.**
