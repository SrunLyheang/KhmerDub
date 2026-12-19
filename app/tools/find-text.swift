import Foundation
import Vision

struct Box: Codable { let text: String; let x, y, w, h: Double; let conf: Float }
struct Frame: Codable { let file: String; let boxes: [Box] }

for file in CommandLine.arguments.dropFirst() {
  let request = VNRecognizeTextRequest()
  request.recognitionLevel = .accurate
  request.recognitionLanguages = ["zh-Hans", "zh-Hant", "en-US"]
  var boxes: [Box] = []
  do {
    try VNImageRequestHandler(url: URL(fileURLWithPath: file)).perform([request])
    for o in request.results ?? [] {
      guard let best = o.topCandidates(1).first, best.confidence >= 0.5 else { continue }
      let b = o.boundingBox
      boxes.append(Box(text: best.string, x: b.minX, y: 1 - b.maxY, w: b.width, h: b.height, conf: best.confidence))
    }
  } catch {
    FileHandle.standardError.write("\(file): \(error)\n".data(using: .utf8)!)
    exit(1)
  }
  print(String(data: try! JSONEncoder().encode(Frame(file: file, boxes: boxes)), encoding: .utf8)!)
}
