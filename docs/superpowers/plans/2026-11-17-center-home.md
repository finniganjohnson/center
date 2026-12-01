# Center home implementation plan

**Goal:** Open Center on its blue dot and two rings; let the dot open the existing agents board.

**Approach:** Use two views in the existing document, with `#home` and `#agents` navigation. This keeps the live feed and board state intact. Reuse the generated brand SVG's circle elements so the home geometry follows the existing brand source. No dependencies or native navigation changes are needed.

**Opening behavior:** The rings expand and contract gently, with a short stagger, then settle. Play once per app launch/browser tab using session storage, with an in-memory fallback if storage is unavailable. Respect reduced motion. Navigation remains available during the animation.

**Navigation:** On each visit from Home, move the original logo SVG into the transition layer and expand its dot and both rings together over 900 ms, until the center covers the furthest viewport corner. Preserve the current ring transforms if the opening ripple is still playing. Fade the entire mark and outgoing home text while the live agents page fades in beneath. Returning Home uses a separate 550 ms ease-out shrink, with the background and outgoing page fading immediately. Entry remains 900 ms. Keep agent cards inert until the transition finishes, then focus the destination page landmark. Completion or cancellation restores the same SVG to its original place. Navigating again during a transition settles immediately on the latest destination; resizing or enabling reduced motion finishes and cleans up the animation. Direct links on initial load skip the effect.

**Scope:** Preserve the existing appearance controls, agent actions, and live state. Add a small Home link on the agent view. Keep the current user edits intact.

- [x] Add the home view, accessible dot link, and return navigation.
- [x] Add responsive styles and the one-time ring animation.
- [x] Allow the existing brand SVG through the local asset server.
- [x] Check the existing test suite, navigation, keyboard focus, themes, reduced motion, and the desktop build.
- [x] Update the README and install the verified desktop build.

## Verification

All seven existing Node tests pass; JavaScript syntax and diff whitespace checks pass. The SVG asset responds with HTTP 200 and `image/svg+xml`. Chrome showed a changing ring scale during the first opening, identity transforms after settling, and no replay of the opening ripple after returning home or reloading. Enter on the dot opened the board and moved focus into it. Home now focuses the page landmark, avoiding an unwanted selected outline around the dot; keyboard users can Tab to the dot. The inactive-session setting survived a round trip. Light and dark appearances were visually checked. Reduced motion is covered by the existing global CSS override (source reviewed; OS preference not changed). Responsive sizing uses viewport bounds; a separate mobile viewport was not exercised.

The desktop build and installation passed signature verification. The installed WebKit app rendered the logo and opened the existing board from the dot. It was left on Home. Screenshot: `work/center-home.jpg`.

The entry transition was sampled in Chrome: the original dot and both rings expanded together, opacity decreased, and the board faded in. During the transition, exactly one logo SVG remained in the document, with both rings and the center inside the moving layer and no replacement circle. Completion restored the logo to Home, removed the overlay, and restored card interaction. Browser Back during the transition also restored the logo and Home. All seven existing tests and syntax checks pass. The updated desktop build passed signature verification, was installed, and completed the transition and return to Home with the logo restored. Reduced-motion skipping and resize cleanup were reviewed in source; those environment changes were not separately exercised. Recorded preview: `work/center-logo-zoom.gif`.

The reverse transition was sampled in Chrome from a direct agent-page load: the full logo shrank while its opacity increased, and the agent page faded out. Completion restored the single original SVG on Home and focused the page, without selecting the dot. Interrupting the return with browser Back restored an interactive agent page and removed the overlay. The desktop build and installation passed signature verification, and both transitions completed in the installed WebKit app. All seven existing tests and syntax/whitespace checks pass. Reverse preview: `work/center-return.gif`.
