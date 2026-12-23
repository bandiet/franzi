// Turns a slow camera pan (a video) into one wide photo.
//   swiftc -O tools/panorama.swift -o /tmp/panorama && /tmp/panorama <video> <out.png> <from s> <to s> [band top 0..1] [band bottom 0..1]
// Measures how far the camera turned between two frames and puts a narrow strip from the middle of every frame side by side.
import AVFoundation
import AppKit

let a = CommandLine.arguments
guard a.count >= 5, let from = Double(a[3]), let to = Double(a[4]) else { print("panorama <video> <out.png> <from> <to> [top] [bottom]"); exit(1) }
let bandTop = a.count > 5 ? Double(a[5])! : 0.34, bandBottom = a.count > 6 ? Double(a[6])! : 0.56

struct Frame { let w: Int, h: Int; var px: [UInt8] }   // BGRA, tightly packed

func frames(_ file: String) async throws -> [Frame] {
  let asset = AVURLAsset(url: URL(fileURLWithPath: file))
  let track = try await asset.loadTracks(withMediaType: .video)[0]
  let reader = try AVAssetReader(asset: asset)
  reader.timeRange = CMTimeRange(start: CMTime(seconds: from, preferredTimescale: 600), end: CMTime(seconds: to, preferredTimescale: 600))
  let out = AVAssetReaderTrackOutput(track: track, outputSettings: [kCVPixelBufferPixelFormatTypeKey as String: kCVPixelFormatType_32BGRA])
  reader.add(out); reader.startReading()
  var list: [Frame] = []
  while let s = out.copyNextSampleBuffer(), let b = CMSampleBufferGetImageBuffer(s) {
    CVPixelBufferLockBaseAddress(b, .readOnly)
    let w = CVPixelBufferGetWidth(b), h = CVPixelBufferGetHeight(b), row = CVPixelBufferGetBytesPerRow(b)
    let base = CVPixelBufferGetBaseAddress(b)!.assumingMemoryBound(to: UInt8.self)
    var px = [UInt8](repeating: 0, count: w * h * 4)
    px.withUnsafeMutableBufferPointer { p in for y in 0..<h { memcpy(p.baseAddress! + y * w * 4, base + y * row, w * 4) } }
    CVPixelBufferUnlockBaseAddress(b, .readOnly)
    list.append(Frame(w: w, h: h, px: px))
  }
  return list
}

/// Edges of the brightness inside the band: mountains, trees and clouds, without the plain sky.
func edges(_ f: Frame) -> [Float] {
  let y0 = Int(bandTop * Double(f.h)), y1 = Int(bandBottom * Double(f.h))
  var g = [Float](repeating: 0, count: f.w * (y1 - y0))
  f.px.withUnsafeBufferPointer { p in
    func l(_ x: Int, _ y: Int) -> Float { let i = (y * f.w + x) * 4; return 0.07 * Float(p[i]) + 0.72 * Float(p[i + 1]) + 0.21 * Float(p[i + 2]) }
    for y in y0..<y1 { for x in 1..<(f.w - 1) { g[(y - y0) * f.w + x] = l(x + 1, y) - l(x - 1, y) + 0.5 * (l(x, min(f.h - 1, y + 1)) - l(x, max(0, y - 1))) } }
  }
  return g
}

/// Shift (dx, dy) that brings b onto a, in pixels with a fraction.
func shift(_ a: [Float], _ b: [Float], _ w: Int, guess: (Int, Int)) -> (Double, Double) {
  let h = a.count / w
  func cost(_ dx: Int, _ dy: Int) -> Double {
    var sum: Float = 0, n = 0
    a.withUnsafeBufferPointer { a in b.withUnsafeBufferPointer { b in
      for y in stride(from: max(0, dy), to: min(h, h + dy), by: 2) {
        for x in max(8, dx + 8)..<min(w - 8, w + dx - 8) { let d = a[y * w + x] - b[(y - dy) * w + x - dx]; sum += d * d; n += 1 }
      }
    } }
    return Double(sum) / Double(max(1, n))
  }
  var best = guess, value = cost(guess.0, guess.1), moved = true
  var seen: [String: Double] = [:]
  func c(_ x: Int, _ y: Int) -> Double { let k = "\(x),\(y)"; if let v = seen[k] { return v }; let v = cost(x, y); seen[k] = v; return v }
  // First a coarse look at every possible shift, then step by step to the best one.
  var tries: [(Int, Int)] = []
  for dx in stride(from: guess.0 - 48, through: guess.0 + 48, by: 4) { for dy in stride(from: guess.1 - 16, through: guess.1 + 16, by: 4) { tries.append((dx, dy)) } }
  for t in tries { let v = c(t.0, t.1); if v < value { value = v; best = t } }
  while moved {
    moved = false
    for (ox, oy) in [(1, 0), (-1, 0), (0, 1), (0, -1), (2, 0), (-2, 0), (4, 0), (-4, 0)] {
      let v = c(best.0 + ox, best.1 + oy)
      if v < value { value = v; best = (best.0 + ox, best.1 + oy); moved = true; break }
    }
  }
  func fine(_ l: Double, _ m: Double, _ r: Double) -> Double { let d = l - 2 * m + r; return d > 0 ? max(-0.5, min(0.5, 0.5 * (l - r) / d)) : 0 }
  return (Double(best.0) + fine(c(best.0 - 1, best.1), value, c(best.0 + 1, best.1)), Double(best.1) + fine(c(best.0, best.1 - 1), value, c(best.0, best.1 + 1)))
}

let sem = DispatchSemaphore(value: 0)
_ = Task {
  let list = try await frames(a[1])
  let w = list[0].w, h = list[0].h
  print("\(list.count) frames, \(w) x \(h)")
  var gs = [[Float]](repeating: [], count: list.count)
  gs.withUnsafeMutableBufferPointer { p in let q = UnsafeMutableBufferPointer(rebasing: p[...]); DispatchQueue.concurrentPerform(iterations: list.count) { q[$0] = edges(list[$0]) } }
  // Measured over 6 frames at once and divided: small errors do not add up.
  let step = 6
  var marks: [(Double, Double)] = [(0, 0)], keys = [0], guess = (0, 0)
  var k = 0
  while k + step < list.count {
    let s = shift(gs[k], gs[k + step], w, guess: guess)
    guess = (Int(s.0.rounded()), Int(s.1.rounded()))
    marks.append((marks.last!.0 + s.0, marks.last!.1 + s.1)); k += step; keys.append(k)
    if ProcessInfo.processInfo.environment["SHOW"] != nil { print(String(format: "%4d  %6.1f %6.1f", k, s.0, s.1)) }
  }
  func at(_ i: Int) -> (Double, Double) {
    let j = min(i / step, marks.count - 1), n = min(j + 1, marks.count - 1), t = n == j ? 0 : Double(i - keys[j]) / Double(step)
    return (marks[j].0 + (marks[n].0 - marks[j].0) * t, marks[j].1 + (marks[n].1 - marks[j].1) * t)
  }
  let last = keys.last!, pos = (0...last).map(at)
  let xs = pos.map { $0.0 }, ys = pos.map { $0.1 }
  let minX = xs.min()!, maxX = xs.max()!, minY = ys.min()!, maxY = ys.max()!
  print(String(format: "turn %.0f px to the side, %.0f px up and down", maxX - minX, maxY - minY))
  let W = Int((maxX - minX).rounded()) + w, top = Int(maxY.rounded(.up)), bottom = Int(minY.rounded(.down)) + h, H = bottom - top
  // Two passes: narrow strips keep the details sharp, wide strips even out the jumps in exposure a phone makes while turning.
  func mosaic(_ half: Double) -> [Float] {
    var sum = [Float](repeating: 0, count: W * H * 3), weight = [Float](repeating: 0, count: W * H)
    for i in 0...last {
      let ox = xs[i] - minX, oy = ys[i], f = list[i], forward = xs[0] < xs[last]
      let left = i == (forward ? 0 : last), right = i == (forward ? last : 0)
      let mid = ox + Double(w) / 2
      let lo = left ? 0 : max(0, Int(mid - half)), hi = right ? W - 1 : min(W - 1, Int(mid + half))
      f.px.withUnsafeBufferPointer { p in
        for X in max(lo, Int(ox.rounded(.up)))...min(hi, Int(ox) + w - 2) {
          let d = Double(X) - mid
          let wt = Float((left && d < 0) || (right && d > 0) ? 1 : max(0.0001, 1 - abs(d) / half))
          let sx = Double(X) - ox, x0 = Int(sx), fx = Float(sx - Double(x0))
          for Y in 0..<H {
            let sy = Double(Y + top) - oy, y0 = Int(sy.rounded(.down)), fy = Float(sy - Double(y0))
            if y0 < 0 || y0 + 1 >= h || x0 < 0 || x0 + 1 >= w { continue }
            let o = (Y * W + X), i0 = (y0 * w + x0) * 4, i1 = i0 + w * 4
            for c in 0..<3 {
              let v = (Float(p[i0 + c]) * (1 - fx) + Float(p[i0 + 4 + c]) * fx) * (1 - fy) + (Float(p[i1 + c]) * (1 - fx) + Float(p[i1 + 4 + c]) * fx) * fy
              sum[o * 3 + c] += v * wt
            }
            weight[o] += wt
          }
        }
      }
    }
    for o in 0..<(W * H) { let n = max(weight[o], 0.00001); for c in 0..<3 { sum[o * 3 + c] /= n } }
    return sum
  }
  func soften(_ v: [Float], _ r: Int) -> [Float] {   // three box blurs, close to a Gaussian
    var a = v, b = v
    func pass(_ src: [Float], _ dst: inout [Float], _ n: Int, _ m: Int, _ dn: Int, _ dm: Int) {
      for j in 0..<m { for c in 0..<3 {
        var s: Float = 0
        for k in -r...r { s += src[j * dm + max(0, min(n - 1, k)) * dn + c] }
        for i in 0..<n { dst[j * dm + i * dn + c] = s / Float(2 * r + 1); s += src[j * dm + min(n - 1, i + r + 1) * dn + c] - src[j * dm + max(0, i - r) * dn + c] }
      } }
    }
    for _ in 0..<3 { pass(a, &b, W, H, 3, W * 3); pass(b, &a, H, W, W * 3, 3) }
    return a
  }
  let sharp = mosaic(26), even = mosaic(210)
  var difference = sharp
  for i in 0..<difference.count { difference[i] = even[i] - sharp[i] }
  difference = soften(difference, 34)
  let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: W, pixelsHigh: H, bitsPerSample: 8, samplesPerPixel: 3, hasAlpha: false, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: W * 3, bitsPerPixel: 24)!
  let d = rep.bitmapData!
  for o in 0..<(W * H) { for c in 0..<3 { d[o * 3 + 2 - c] = UInt8(max(0, min(255, (sharp[o * 3 + c] + difference[o * 3 + c]).rounded()))) } }
  try rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: a[2]))
  print("\(a[2])  \(W) x \(H)")
  sem.signal()
}
sem.wait()
