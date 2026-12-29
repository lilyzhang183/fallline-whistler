import Foundation

// Offline executable. Run from the project directory with the command in README.md.
private func expect(_ condition: Bool, _ test: String) {
    if !condition { print("Failed: " + test); exit(1) }
}
private let epoch = 1_800_000_000.0
private func fix(_ seconds: Double, _ delta: Double, _ alt: Double?, accuracy: Double = 5) -> Fix {
    Fix(latitude: 50.07 + delta, longitude: -122.95, elevation: alt, time: epoch + seconds, accuracy: accuracy)
}
private func exercise() throws {
    let temp = FileManager.default.temporaryDirectory.appendingPathComponent("test-\(UUID())", isDirectory: true)
    defer { try? FileManager.default.removeItem(at: temp) }
    let store = DayStore(folder: temp)
    let start = Date(timeIntervalSince1970: epoch)
    let log = try store.newLog(start: start)
    let url = log.url
    var filter = FixFilter(started: epoch)
    func admit(_ p: Fix) -> Fix? { filter.accept(p, now: max(p.time, epoch)) }
    expect(admit(fix(-1, 0, 2000)) == nil, "cached fix before start")
    expect(admit(fix(0, 0, 2000, accuracy: -1)) == nil, "invalid fix")
    expect(admit(fix(0, 0, 2000, accuracy: 51)) == nil, "weak signal")
    expect(admit(fix(0, 50, 2000)) == nil, "invalid latitude")
    expect(filter.accept(fix(10,0,2000), now: epoch) == nil, "future sample")
    expect(filter.accept(fix(1,0,2000), now: epoch+124) == nil, "stale sample")
    let first = admit(fix(0, 0, 2000))!
    expect(first.split, "first point marks segment")
    try log.append(first)
    expect(admit(first) == nil, "duplicate")
    expect(admit(fix(1,0.000001,1999)) == nil, "stationary drift")
    expect(admit(fix(2,0.3,1960)) == nil, "impossible speed")
    try log.append(admit(fix(10, 0.001, 1940))!)
    try log.append(admit(fix(20, 0.002, 1949))!)
    try log.append(admit(fix(30, 0.003, 1910))!)
    try log.append(admit(fix(40, 0.004, 1930))!)
    expect(log.totals.runs == 1 && log.totals.descent == 90, "reversal hysteresis")
    try log.flush()
    expect(try store.list(excluding: url).isEmpty, "active recording omitted")
    expect(try DayStore.load(url).points.count == 5, "readable while recording")
    filter = FixFilter(started: epoch + 60)
    expect(admit(fix(59,0.02,1850)) == nil, "no point from a pause")
    let afterPause = admit(fix(61, 0.02, 1800))!
    expect(afterPause.split, "resume segment")
    try log.append(afterPause)
    try log.append(admit(fix(71, 0.021, 1760))!)
    let afterGap = admit(fix(200, 0.2, nil))!
    expect(afterGap.split, "GPS gap segment")
    try log.append(afterGap)
    try log.close()
    try log.close()
    let saved = try store.list()
    expect(saved.count == 1, "one saved day")
    let track = try DayStore.load(saved[0].url)
    let t = track.totals
    expect(t.count == 8 && t.altitudeCount == 7 && t.runs == 2 && t.descent == 130, "saved totals")
    expect(t.seconds == 50 && abs(t.distance - 556) < 1, "excludes jumps and pauses")
    expect(abs((t.averageSpeed ?? 0) - 40.03) < 0.1, "average km/h excludes pause and signal loss")
    expect(abs((t.peakSpeed ?? 0) - 40.03) < 0.1 && t.currentSpeed == nil, "speed never spans a gap")
    let xml = track.gpx()
    expect(xml.components(separatedBy: "<trkseg>").count == 4, "GPX segments")
    expect(xml.components(separatedBy: "<ele>").count == 8, "no invented height")
    _ = try XMLDocument(xmlString: xml)
    if CommandLine.arguments.count > 1 {
        try xml.write(toFile: CommandLine.arguments[1], atomically: true, encoding: .utf8)
    }
    let interrupted = try FileHandle(forWritingTo: url)
    try interrupted.seekToEnd()
    try interrupted.write(contentsOf: Data("{\"latitude\":50.".utf8))
    try interrupted.close()
    expect(try DayStore.load(url).points == track.points, "incomplete final write")
    let empty = try store.newLog(start: start)
    try empty.close()
    expect(try store.list().count == 1, "discard empty session")
    try store.remove(saved[0])
    expect(try store.list().isEmpty, "delete selected recording")
    print("PASS • signal checks, pauses, interrupted write, recovery, deletion and GPX segments")

    // Compare with the same synthetic Roundhouse day used in the Mac interface.
    let fixture = URL(fileURLWithPath: "Verification/Example.gpx")
    let doc = try XMLDocument(contentsOf: fixture)
    let nodes = try doc.nodes(forXPath: "//*[local-name()='trkpt']")
    let iso = ISO8601DateFormatter()
    iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    var original = SkiTrack()
    for (index, node) in nodes.enumerated() {
        let item = node as! XMLElement
        let lat = Double(item.attribute(forName: "lat")!.stringValue!)!
        let lon = Double(item.attribute(forName: "lon")!.stringValue!)!
        let z = Double(item.elements(forName: "ele")[0].stringValue!)!
        let date = iso.date(from: item.elements(forName: "time")[0].stringValue!)!
        original.add(Fix(latitude: lat, longitude: lon, elevation: z, time: date.timeIntervalSince1970,
                         accuracy: 5, split: index == 0))
    }
    let stats = original.totals
    expect(stats.count == 732 && stats.runs == 3, "Mac point and run counts")
    expect(round(stats.distance) == 13204 && round(stats.descent) == 1375, "Mac distances")
    let roundTrip = try XMLDocument(xmlString: original.gpx())
    expect(try roundTrip.nodes(forXPath: "//*[local-name()='trkpt']").count == 732, "round trip")
    print("PASS • Mac sample: 732 points, 3 runs, 13,204 m travelled, 1,375 m descent")
}
try exercise()
