// Prepares film for the web, without sound. Needs only macOS.
//   swiftc -O tools/film.swift -o /tmp/film
//   /tmp/film loop   <video> <out.mp4> <from s> <to s> <fade s> <bits per second>   a clip whose end melts into its beginning
//   /tmp/film frames <video> <folder> <from s> <to s> <count>                       numbered PNG stills
import AVFoundation
import AppKit
import CoreImage

let a = CommandLine.arguments
guard a.count >= 7 else { print("film loop <video> <out.mp4> <from> <to> <fade> <bitrate>\nfilm frames <video> <folder> <from> <to> <count>"); exit(1) }
let from = Double(a[4])!, to = Double(a[5])!
let context = CIContext(options: [.workingColorSpace: NSNull(), .outputColorSpace: NSNull()])   // colours pass through untouched

func open(_ file: String, _ start: Double, _ end: Double, _ format: OSType) async throws -> (AVAssetReader, AVAssetReaderTrackOutput, CGSize, Float) {
  let asset = AVURLAsset(url: URL(fileURLWithPath: file))
  let track = try await asset.loadTracks(withMediaType: .video)[0]
  let (size, rate) = try await track.load(.naturalSize, .nominalFrameRate)
  let reader = try AVAssetReader(asset: asset)
  reader.timeRange = CMTimeRange(start: CMTime(seconds: start, preferredTimescale: 600), end: CMTime(seconds: end, preferredTimescale: 600))
  let out = AVAssetReaderTrackOutput(track: track, outputSettings: [kCVPixelBufferPixelFormatTypeKey as String: format])
  out.alwaysCopiesSampleData = false
  reader.add(out); reader.startReading()
  return (reader, out, size, rate)
}

func loop() async throws {
  let fade = Double(a[6])!, bits = Int(a[7])!
  // The clip shows from+fade ... to. In its last `fade` seconds the frames from ... from+fade come up through it, so the end runs into the start.
  let yuv = kCVPixelFormatType_420YpCbCr8BiPlanarVideoRange
  let (first, main, size, rate) = try await open(a[2], from + fade, to, yuv), (second, over, _, _) = try await open(a[2], from, from + fade, yuv)
  let url = URL(fileURLWithPath: a[3]); try? FileManager.default.removeItem(at: url)
  let writer = try AVAssetWriter(outputURL: url, fileType: .mp4); writer.shouldOptimizeForNetworkUse = true
  let colour = [AVVideoColorPrimariesKey: AVVideoColorPrimaries_ITU_R_709_2, AVVideoTransferFunctionKey: AVVideoTransferFunction_ITU_R_709_2, AVVideoYCbCrMatrixKey: AVVideoYCbCrMatrix_ITU_R_709_2]
  let input = AVAssetWriterInput(mediaType: .video, outputSettings: [AVVideoCodecKey: AVVideoCodecType.h264, AVVideoWidthKey: size.width, AVVideoHeightKey: size.height, AVVideoColorPropertiesKey: colour,
    AVVideoCompressionPropertiesKey: [AVVideoAverageBitRateKey: bits, AVVideoProfileLevelKey: AVVideoProfileLevelH264HighAutoLevel, AVVideoMaxKeyFrameIntervalDurationKey: 4]])
  let adaptor = AVAssetWriterInputPixelBufferAdaptor(assetWriterInput: input, sourcePixelBufferAttributes: [kCVPixelBufferPixelFormatTypeKey as String: yuv, kCVPixelBufferWidthKey as String: size.width, kCVPixelBufferHeightKey as String: size.height])
  writer.add(input); writer.startWriting(); writer.startSession(atSourceTime: .zero)
  let fps = Double(rate), length = to - from - fade
  var n = 0
  while let s = main.copyNextSampleBuffer(), let b = CMSampleBufferGetImageBuffer(s) {
    var frame = b
    let left = length - Double(n) / fps
    if left < fade, let o = over.copyNextSampleBuffer(), let ob = CMSampleBufferGetImageBuffer(o) {
      let t = 1 - left / fade, soft = t * t * (3 - 2 * t)
      var made: CVPixelBuffer?
      CVPixelBufferPoolCreatePixelBuffer(nil, adaptor.pixelBufferPool!, &made)
      let mix = CIImage(cvPixelBuffer: b).applyingFilter("CIDissolveTransition", parameters: ["inputTargetImage": CIImage(cvPixelBuffer: ob), "inputTime": soft])
      context.render(mix, to: made!)
      frame = made!
    }
    while !input.isReadyForMoreMediaData { try await Task.sleep(nanoseconds: 2_000_000) }
    adaptor.append(frame, withPresentationTime: CMTime(value: CMTimeValue(n), timescale: CMTimeScale(fps.rounded())))
    n += 1
  }
  withExtendedLifetime((first, second)) {}   // the readers must stay alive until here
  input.markAsFinished(); await writer.finishWriting()
  print("\(a[3])  \(n) frames, \((try FileManager.default.attributesOfItem(atPath: a[3])[.size] as! Int) / 1000) kB")
}

func frames() async throws {
  let count = Int(a[6])!, folder = URL(fileURLWithPath: a[3])
  try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
  let g = AVAssetImageGenerator(asset: AVURLAsset(url: URL(fileURLWithPath: a[2]))); g.appliesPreferredTrackTransform = true
  g.requestedTimeToleranceBefore = .zero; g.requestedTimeToleranceAfter = .zero
  for i in 0..<count {
    let t = from + (to - from) * Double(i) / Double(max(1, count - 1))
    let image = try await g.image(at: CMTime(seconds: t, preferredTimescale: 6000)).image
    try NSBitmapImageRep(cgImage: image).representation(using: .png, properties: [:])!.write(to: folder.appendingPathComponent(String(format: "%02d.png", i)))
  }
  print("\(count) stills in \(a[3])")
}

let sem = DispatchSemaphore(value: 0)
_ = Task { do { if a[1] == "loop" { try await loop() } else { try await frames() } } catch { print(error); exit(1) }; sem.signal() }
sem.wait()
