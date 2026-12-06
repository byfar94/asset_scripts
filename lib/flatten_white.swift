// Flattens an image with transparency onto pure white and saves it as a JPG.
// Usage: swift flatten_white.swift <in.png> <out.jpg>
// Keeps the pixel size and the colour profile of the input.
import Foundation
import CoreGraphics
import ImageIO
import UniformTypeIdentifiers

let a = CommandLine.arguments
guard a.count == 3 else {
  FileHandle.standardError.write("usage: flatten_white.swift <in> <out.jpg>\n".data(using: .utf8)!)
  exit(2)
}
func fail(_ msg: String) -> Never {
  FileHandle.standardError.write((msg + "\n").data(using: .utf8)!)
  exit(1)
}
guard let src = CGImageSourceCreateWithURL(URL(fileURLWithPath: a[1]) as CFURL, nil),
      let img = CGImageSourceCreateImageAtIndex(src, 0, nil) else { fail("cannot read \(a[1])") }
let w = img.width, h = img.height
var space = img.colorSpace ?? CGColorSpace(name: CGColorSpace.sRGB)!
if space.model != .rgb { space = CGColorSpace(name: CGColorSpace.sRGB)! }
guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
                          space: space, bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue)
else { fail("cannot create drawing context") }
ctx.setFillColor(red: 1, green: 1, blue: 1, alpha: 1)
ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
ctx.draw(img, in: CGRect(x: 0, y: 0, width: w, height: h))
guard let flat = ctx.makeImage(),
      let dest = CGImageDestinationCreateWithURL(URL(fileURLWithPath: a[2]) as CFURL,
                                                 UTType.jpeg.identifier as CFString, 1, nil)
else { fail("cannot create \(a[2])") }
CGImageDestinationAddImage(dest, flat, [kCGImageDestinationLossyCompressionQuality: 0.92] as CFDictionary)
if !CGImageDestinationFinalize(dest) { fail("cannot write \(a[2])") }
