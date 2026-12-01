import AppKit

// The approved custom brand mark. Interface icons still use local Font Awesome.
// Circle geometry is defined in assets/brand/center.json; colors and opacity
// are rendered exactly instead of inheriting generated-image artifacts.
struct Band: Decodable {
    let radius: CGFloat
    let width: CGFloat
}

struct Identity: Decodable {
    let brandColor: String
    let tileColor: String
    let edgeOpacity: CGFloat
    let centerRadius: CGFloat
    let bands: [Band]
}

let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
let identity = try JSONDecoder().decode(Identity.self, from: Data(contentsOf: root.appendingPathComponent("assets/brand/center.json")))
let reach = identity.bands.map(\.radius).max()!

func opacity(at radius: CGFloat) -> CGFloat {
    1 - (1 - identity.edgeOpacity) * min(radius / reach, 1)
}

func color(_ hex: String, alpha: CGFloat = 1) -> NSColor {
    let rgb = UInt32(hex.dropFirst(), radix: 16)!
    return NSColor(srgbRed: CGFloat((rgb >> 16) & 255) / 255,
                   green: CGFloat((rgb >> 8) & 255) / 255,
                   blue: CGFloat(rgb & 255) / 255, alpha: alpha)
}

func circleBounds(radius: CGFloat) -> CGRect {
    CGRect(x: 512 - radius, y: 512 - radius, width: radius * 2, height: radius * 2)
}

func drawMark(tile: Bool) {
    if tile {
        let shape = NSBezierPath(roundedRect: NSRect(x: 64, y: 64, width: 896, height: 896), xRadius: 196, yRadius: 196)
        color(identity.tileColor).setFill()
        shape.fill()
    }
    let context = NSGraphicsContext.current!.cgContext
    color(identity.brandColor).setFill()
    context.fillEllipse(in: circleBounds(radius: identity.centerRadius))
    for band in identity.bands {
        color(identity.brandColor, alpha: opacity(at: band.radius)).setStroke()
        context.setLineWidth(band.width)
        context.strokeEllipse(in: circleBounds(radius: band.radius))
    }
}

func bitmap(width: Int, height: Int, draw: () -> Void) -> NSBitmapImageRep {
    let raw = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: width, pixelsHigh: height,
                                bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
    let image = raw.retagging(with: .sRGB)!
    NSGraphicsContext.saveGraphicsState()
    NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: image)!
    draw()
    NSGraphicsContext.restoreGraphicsState()
    return image
}

func render(base: Int, scale: Int, tile: Bool = true) -> NSBitmapImageRep {
    let side = base * scale
    return bitmap(width: side, height: side) {
        NSGraphicsContext.current!.cgContext.scaleBy(x: CGFloat(side) / 1024, y: CGFloat(side) / 1024)
        drawMark(tile: tile)
    }
}

func save(_ image: NSBitmapImageRep, to url: URL) throws {
    try image.representation(using: .png, properties: [:])!.write(to: url)
}

func svg(tile: Bool) -> String {
    func number(_ value: CGFloat) -> String {
        String(format: "%.6f", locale: Locale(identifier: "en_US_POSIX"), Double(value))
    }
    let bands = identity.bands.enumerated().map { index, band in
        return "    <circle id=\"Band-\(index + 1)\" cx=\"512\" cy=\"512\" r=\"\(number(band.radius))\" fill=\"none\" stroke-width=\"\(number(band.width))\" opacity=\"\(number(opacity(at: band.radius)))\"/>"
    }.joined(separator: "\n")
    let background = tile ? "  <rect id=\"Background\" x=\"64\" y=\"64\" width=\"896\" height=\"896\" rx=\"196\" fill=\"\(identity.tileColor)\"/>\n" : ""
    return """
    <svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
      <title>Center \(tile ? "app icon" : "brand mark")</title>
      <!-- Change both Brand-mark fill and stroke to recolor the mark while preserving the opacity fade. -->
    \(background)  <g id="Brand-mark" fill="\(identity.brandColor)" stroke="\(identity.brandColor)">
        <circle id="Center-dot" cx="512" cy="512" r="\(number(identity.centerRadius))" stroke="none"/>
    \(bands)
      </g>
    </svg>

    """
}

let arguments = CommandLine.arguments
guard arguments.count == 3 else { fatalError("Usage: BuildIcon.swift <iconset-directory> <web-brand-directory>") }
let output = URL(fileURLWithPath: arguments[1], isDirectory: true)
let web = URL(fileURLWithPath: arguments[2], isDirectory: true)
for directory in [output, web] { try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true) }
for base in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let name = "icon_\(base)x\(base)\(scale == 2 ? "@2x" : "").png"
        try save(render(base: base, scale: scale), to: output.appendingPathComponent(name))
    }
}
try save(render(base: 64, scale: 4, tile: false), to: web.appendingPathComponent("center-mark.png"))
try save(render(base: 32, scale: 4), to: web.appendingPathComponent("center-icon.png"))
try save(render(base: 512, scale: 2), to: web.appendingPathComponent("center-icon-1024.png"))
try svg(tile: true).write(to: web.appendingPathComponent("center-icon.svg"), atomically: true, encoding: .utf8)
try svg(tile: false).write(to: web.appendingPathComponent("center-mark.svg"), atomically: true, encoding: .utf8)
// Generate the web token from the same identity as the native icon.
try ":root { --brand: \(identity.brandColor); }\n".write(to: web.appendingPathComponent("brand.css"), atomically: true, encoding: .utf8)

// A 1x contact sheet shows the geometry at actual display sizes.
let sheet = bitmap(width: 760, height: 340) {
    NSColor(calibratedRed: 0.125, green: 0.122, blue: 0.110, alpha: 1).setFill()
    NSBezierPath(rect: NSRect(x: 0, y: 0, width: 760, height: 340)).fill()
    let labels: [NSAttributedString.Key: Any] = [.font: NSFont.systemFont(ofSize: 12), .foregroundColor: NSColor(calibratedWhite: 0.8, alpha: 1)]
    ("Center · icon at display sizes" as NSString).draw(at: NSPoint(x: 32, y: 300), withAttributes: labels)
    for (base, x) in [(16, 40), (32, 110), (64, 200), (128, 320), (256, 490)] {
        let icon = NSImage(size: NSSize(width: base, height: base))
        icon.addRepresentation(render(base: base, scale: 1))
        icon.draw(in: NSRect(x: x, y: 40, width: base, height: base))
        ("\(base) px" as NSString).draw(at: NSPoint(x: x, y: 18), withAttributes: labels)
    }
}
try save(sheet, to: output.deletingLastPathComponent().appendingPathComponent("center-icon-sizes.png"))
