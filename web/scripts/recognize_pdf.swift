import CoreGraphics
import Foundation
import ImageIO
import Vision

func pdfPageImage(source: String, number: Int) throws -> CGImage {
    guard let document = CGPDFDocument(URL(fileURLWithPath: source) as CFURL),
          !document.isEncrypted || document.isUnlocked,
          document.numberOfPages <= 80, let page = document.page(at: number) else {
        throw CocoaError(.fileReadCorruptFile)
    }
    let bounds = page.getBoxRect(.cropBox)
    let rotated = abs(page.rotationAngle) % 180 == 90
    let pageWidth = rotated ? bounds.height : bounds.width
    let pageHeight = rotated ? bounds.width : bounds.height
    guard pageWidth > 0, pageHeight > 0, pageWidth.isFinite, pageHeight.isFinite else {
        throw CocoaError(.fileReadCorruptFile)
    }
    let scale = min(2100 / max(pageWidth, pageHeight), 5)
    let width = max(Int((scale * pageWidth).rounded()), 1)
    let height = max(Int((scale * pageHeight).rounded()), 1)
    guard let context = CGContext(data: nil, width: width, height: height, bitsPerComponent: 8,
                                  bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                  bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else {
        throw CocoaError(.fileReadUnknown)
    }
    let rect = CGRect(x: 0, y: 0, width: width, height: height)
    context.setFillColor(gray: 1, alpha: 1)
    context.fill(rect)
    context.concatenate(page.getDrawingTransform(.cropBox, rect: rect, rotate: 0, preserveAspectRatio: true))
    context.drawPDFPage(page)
    guard let image = context.makeImage() else { throw CocoaError(.fileReadUnknown) }
    return image
}

func recognizeText(in image: CGImage) throws -> String {
    let request = VNRecognizeTextRequest()
    request.recognitionLevel = .accurate
    let supported = try request.supportedRecognitionLanguages()
    let languages = ["zh-Hans", "zh-Hant", "en-US"].filter { supported.contains($0) }
    if !languages.isEmpty { request.recognitionLanguages = languages }
    try VNImageRequestHandler(cgImage: image).perform([request])
    let lines = (request.results ?? []).compactMap { $0.topCandidates(1).first?.string }
    return String(lines.joined(separator: "\n").prefix(6000))
}

do {
    let arguments = CommandLine.arguments
    guard arguments.count >= 4, let page = Int(arguments[3]), (1...80).contains(page) else {
        throw CocoaError(.fileReadCorruptFile)
    }
    let file = URL(fileURLWithPath: arguments[1])
    let image: CGImage
    if file.pathExtension == "png" {
        guard let input = CGImageSourceCreateWithURL(file as CFURL, nil),
              let raster = CGImageSourceCreateImageAtIndex(input, 0, nil) else {
            throw CocoaError(.fileReadCorruptFile)
        }
        image = raster
    } else {
        image = try pdfPageImage(source: arguments[1], number: page)
    }
    let text = try recognizeText(in: image)
    let data = try JSONSerialization.data(withJSONObject: ["page": page, "text": text, "formulas": [] as [String]])
    try data.write(to: URL(fileURLWithPath: arguments[2]), options: .atomic)
} catch {
    fputs("PDF recognition failed\n", stderr)
    exit(1)
}
