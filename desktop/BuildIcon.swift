import AppKit

// The user's custom Center brand mark. Interface icons still use local Font Awesome.
// Deterministic jitter keeps the printed texture stable across every build.
struct DitherRandom {
    var state: UInt64 = 217
    mutating func next() -> CGFloat {
        state = state &* 6364136223846793005 &+ 1442695040888963407
        return CGFloat(state >> 32) / CGFloat(UInt32.max)
    }
}

func drawMark(base: Int, tile: Bool) {
    if tile {
        let shape = NSBezierPath(roundedRect: NSRect(x: 64, y: 64, width: 896, height: 896), xRadius: 196, yRadius: 196)
        NSGradient(starting: NSColor(calibratedRed: 0.20, green: 0.19, blue: 0.16, alpha: 1),
                   ending: NSColor(calibratedRed: 0.12, green: 0.115, blue: 0.10, alpha: 1))!.draw(in: shape, angle: -90)
    }
    let spacing: CGFloat = base <= 16 ? 145 : base <= 32 ? 88 : base <= 64 ? 55 : 29
    let dotRadius: CGFloat = base <= 16 ? 24 : base <= 32 ? 15 : base <= 64 ? 9 : 5.8
    let reach: CGFloat = 340
    let extent = Int(reach / spacing)
    var random = DitherRandom()
    for row in -extent...extent {
        for column in -extent...extent {
            let x = CGFloat(column) * spacing + (random.next() - 0.5) * spacing * 0.65
            let y = CGFloat(row) * spacing + (random.next() - 0.5) * spacing * 0.65
            let radius = sqrt(x * x + y * y)
            let threshold = 0.05 + 0.95 * exp(-pow(radius / 220, 2))
            let sample = random.next()
            guard radius > 85, radius < reach, sample < threshold else { continue }
            let size = dotRadius * (0.85 + random.next() * 0.3)
            NSColor(calibratedRed: 0.93, green: 0.89, blue: 0.81, alpha: 0.72 + random.next() * 0.28).setFill()
            NSBezierPath(ovalIn: NSRect(x: 512 + x - size, y: 512 + y - size, width: size * 2, height: size * 2)).fill()
        }
    }
    let anchor: CGFloat = base <= 16 ? 90 : base <= 32 ? 65 : 49
    NSColor(calibratedRed: 0.66, green: 0.73, blue: 0.59, alpha: 1).setFill()
    NSBezierPath(ovalIn: NSRect(x: 512 - anchor, y: 512 - anchor, width: anchor * 2, height: anchor * 2)).fill()
}

func bitmap(width: Int, height: Int, draw: () -> Void) -> NSBitmapImageRep {
    let image = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: width, pixelsHigh: height,
                                bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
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
        drawMark(base: base, tile: tile)
    }
}

func save(_ image: NSBitmapImageRep, to url: URL) throws {
    try image.representation(using: .png, properties: [:])!.write(to: url)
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

// A 1x contact sheet verifies the actual small-size geometry, not a scaled-down master.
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
