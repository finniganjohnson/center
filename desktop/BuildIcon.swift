import AppKit

let arguments = CommandLine.arguments
guard arguments.count == 3 else { fatalError("Usage: BuildIcon.swift <bell.svg> <iconset-directory>") }
let svg = try String(contentsOfFile: arguments[1], encoding: .utf8).replacingOccurrences(of: "currentColor", with: "#b1e299")
guard let bell = NSImage(data: Data(svg.utf8)) else { fatalError("Could not load the local Font Awesome bell") }
let output = URL(fileURLWithPath: arguments[2], isDirectory: true)
try FileManager.default.createDirectory(at: output, withIntermediateDirectories: true)

for base in [16, 32, 128, 256, 512] {
    for scale in [1, 2] {
        let side = base * scale
        guard let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: side, pixelsHigh: side,
                                          bitsPerSample: 8, samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                          colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0),
              let context = NSGraphicsContext(bitmapImageRep: bitmap) else { fatalError("Could not create icon bitmap") }
        NSGraphicsContext.saveGraphicsState()
        NSGraphicsContext.current = context
        context.cgContext.scaleBy(x: CGFloat(side) / 1024, y: CGFloat(side) / 1024)
        let tile = NSBezierPath(roundedRect: NSRect(x: 64, y: 64, width: 896, height: 896), xRadius: 190, yRadius: 190)
        NSGradient(starting: NSColor(calibratedRed: 0.14, green: 0.19, blue: 0.15, alpha: 1),
                   ending: NSColor(calibratedRed: 0.06, green: 0.08, blue: 0.06, alpha: 1))!.draw(in: tile, angle: -90)
        bell.draw(in: NSRect(x: 288, y: 256, width: 448, height: 512))
        NSGraphicsContext.restoreGraphicsState()
        let name = "icon_\(base)x\(base)\(scale == 2 ? "@2x" : "").png"
        try bitmap.representation(using: .png, properties: [:])!.write(to: output.appendingPathComponent(name))
    }
}
