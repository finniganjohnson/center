# Center brand assets

Brand blue: **#0725eb** (sRGB 7, 37, 235), with a pure-white **#ffffff** tile, approved in Figma November 17, 2026.

- `center-approved.png` is the earlier selected imagegen preview, retained as a historical reference. Its geometry and palette predate the simplified production icon; use `center.json` for the current design.
- `center.json` is the production source of truth: the central dot radius, two band radii and widths, brand color, tile color, and 20% edge opacity.
- `desktop/BuildIcon.swift` renders the dot and bands as native circle geometry. It ensures an exact sRGB brand color and computes the linear opacity fade by radial distance. It produces native app sizes, the web favicon, a transparent mark, a 1024 px master, and `public/brand/brand.css`.

The design has one large, fully opaque brand dot surrounded by two thick concentric bands. On a 1024 px canvas, the center radius is 200, band centerline radii are 280 and 376, and both bands are 64 px thick. The white gaps are 48 px between dot and inner band, and 32 px between bands. Each band has uniform opacity: `1 - 0.8 * radius / maximumBandRadius`, approximately 40.4% for the inner band and 20% for the outer band. All app sizes use the same three shapes.

The source preview was generated with the built-in imagegen tool, refined in Figma, and then simplified for Dock legibility. The final palette uses #0725eb dots on white, with 100% opacity at the center and a linear fade to 20% at the outer edge. The exact production values are enforced by the renderer rather than sampled from the generated preview.

Rebuild with `npm run desktop:build`. Do not edit generated PNGs or `public/brand/brand.css` directly.

## Trying colors

`public/brand/center-icon.svg` is the editable full icon; `public/brand/center-mark.svg` contains the dot and bands with a transparent background. Both are generated from the same geometry as the installed icon. In a copy of either SVG, change both `fill` and `stroke` on the `Brand-mark` group to try another color. Each band's separate `opacity` keeps the radial fade intact. The rounded tile has its own fill.

In Figma, select the imported icon and change the blue entry under **Selection colors**. Duplicate the icon first to compare alternatives side by side. When a new color is approved, update `brandColor` in `assets/brand/center.json` and rebuild to apply it to the app and regenerate every asset.
