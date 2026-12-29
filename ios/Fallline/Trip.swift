import Foundation

/// All distances and elevations are metres, and timestamps are seconds since 1970.
struct Fix: Codable, Equatable {
    let latitude: Double
    let longitude: Double
    let elevation: Double?
    let time: Double
    let accuracy: Double
    var split: Bool = false

    var isUsable: Bool {
        (-90...90).contains(latitude) && (-180...180).contains(longitude)
            && (0...50).contains(accuracy) && time.isFinite && time > 0
            && (elevation.map { (-1000...10000).contains($0) } ?? true)
    }

    func metres(to other: Fix) -> Double {
        let r = Double.pi / 180
        let y = sin((other.latitude - latitude) * r / 2)
        let x = sin((other.longitude - longitude) * r / 2)
        let a = y*y + x*x*cos(latitude*r)*cos(other.latitude*r)
        return 12_742_000 * asin(min(1, sqrt(max(0, a))))
    }
}

/// At a pause or after loss of GPS, retain the next point without joining it
/// to the last segment. Signal timestamps include useful stationary fixes.
struct FixFilter {
    static let gap: TimeInterval = 30
    let started: TimeInterval
    private(set) var last: Fix?
    private(set) var signal: Fix?
    private var newest: TimeInterval = 0

    init(started: TimeInterval) { self.started = started }

    mutating func interrupt() { signal = nil }

    mutating func accept(_ raw: Fix, now: TimeInterval, batched: Bool = false) -> Fix? {
        guard raw.time >= started, raw.time > newest, raw.time <= now + 1,
              batched || now - raw.time < Self.gap else { return nil }
        guard raw.isUsable else {
            // Do not invent movement while accuracy is poor.
            interrupt()
            return nil
        }
        var p = raw
        p.split = signal.map { p.time - $0.time >= Self.gap } ?? true
        if let last {
            let seconds = p.time - last.time
            guard seconds >= 0.8 else { return nil }
            if !p.split {
                let d = last.metres(to: p)
                guard d / seconds <= 55 else { return nil }
                signal = p
                newest = p.time
                let precision = max(5, min(20, 0.55 * max(last.accuracy, p.accuracy)))
                guard d >= precision else { return nil }
            }
        }
        last = p
        signal = p
        newest = p.time
        return p
    }
}

/// Running totals, using the same 12 m reversal and 30 m minimum as the Mac chart.
struct Totals {
    private(set) var distance = 0.0
    private(set) var seconds = 0.0
    // Horizontal kilometres per hour, derived locally from the recorded points.
    private(set) var currentSpeed: Double?
    private(set) var peakSpeed: Double?
    var averageSpeed: Double? { seconds > 0 ? 3.6 * distance / seconds : nil }
    private(set) var count = 0
    private(set) var altitudeCount = 0
    private(set) var last: Fix?
    private var summit: Double?
    private var bottom: Double?
    private var descending = false
    private var completedRuns = 0
    private var completedDrop = 0.0

    private var slope: Double {
        guard descending, let summit, let bottom, summit - bottom >= 30 else { return 0 }
        return summit - bottom
    }
    var runs: Int { completedRuns + (slope > 0 ? 1 : 0) }
    var descent: Double { completedDrop + slope }

    private mutating func finishRun() {
        if slope > 0 {
            completedDrop += slope
            completedRuns += 1
        }
        descending = false
        summit = nil
        bottom = nil
    }

    mutating func add(_ p: Fix) {
        currentSpeed = nil
        if let last, !p.split, p.time >= last.time {
            let d = last.metres(to: p)
            let dt = p.time - last.time
            distance += d
            seconds += dt
            if dt >= 0.8, d / dt <= 55 {
                let speed = 3.6 * d / dt
                currentSpeed = speed
                peakSpeed = max(peakSpeed ?? 0, speed)
            }
        } else {
            finishRun()
        }
        count += 1
        last = p
        guard let z = p.elevation else { return }
        altitudeCount += 1
        if descending {
            bottom = min(bottom ?? z, z)
            if let bottom, z >= bottom + 12 {
                finishRun()
                summit = z
                self.bottom = z
            }
        } else {
            summit = max(summit ?? z, z)
            if let summit, summit - z >= 12 {
                descending = true
                bottom = z
            }
        }
    }
}

struct SavedDay: Identifiable, Hashable {
    let url: URL
    let start: Date
    var id: String { url.lastPathComponent }
    var filename: String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = TimeZone(identifier: "America/Vancouver")
        formatter.dateFormat = "yyyy-MM-dd_HHmmss"
        return "Fallline-" + formatter.string(from: start) + ".gpx"
    }
}

struct SkiTrack {
    var points: [Fix] = []
    var totals = Totals()
    mutating func add(_ fix: Fix) {
        points.append(fix)
        totals.add(fix)
    }

    func gpx() -> String {
        let iso = ISO8601DateFormatter()
        iso.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        var s = """
        <?xml version="1.0" encoding="UTF-8"?>
        <gpx version="1.1" creator="Fallline iPhone" xmlns="http://www.topografix.com/GPX/1/1">
        <trk><name>Fallline ski day</name><trkseg>

        """
        s.reserveCapacity(points.count * 110 + 300)
        for (index, p) in points.enumerated() {
            if index != 0 && p.split { s += "</trkseg><trkseg>\n" }
            s += "<trkpt lat=\"\(p.latitude)\" lon=\"\(p.longitude)\">"
            if let z = p.elevation { s += "<ele>\(z)</ele>" }
            s += "<time>\(iso.string(from: Date(timeIntervalSince1970: p.time)))</time></trkpt>\n"
        }
        return s + "</trkseg></trk></gpx>\n"
    }
}

enum LogError: LocalizedError {
    case cannotCreate, noPoints
    var errorDescription: String? {
        switch self {
        case .cannotCreate: return "Could not save on this iPhone. Check available storage."
        case .noPoints: return "This file contains no readable GPS points."
        }
    }
}

/// The file remains available to the recorder while the phone is locked.
/// No open file, shared defaults or JavaScript timer is needed to rebuild a day.
struct DayStore {
    let folder: URL
    init(folder: URL? = nil) {
        self.folder = folder ?? FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("SkiDays", isDirectory: true)
    }
    func newLog(start: Date) throws -> DayLog {
        let fm = FileManager.default
        try fm.createDirectory(at: folder, withIntermediateDirectories: true)
        #if os(iOS)
        var directory = folder
        var resources = URLResourceValues()
        resources.isExcludedFromBackup = true
        try directory.setResourceValues(resources)
        #endif
        let name = "\(Int(start.timeIntervalSince1970))_\(UUID().uuidString).jsonl"
        let url = folder.appendingPathComponent(name)
        var attrs: [FileAttributeKey: Any] = [.posixPermissions: 0o600]
        #if os(iOS)
        attrs[.protectionKey] = FileProtectionType.completeUntilFirstUserAuthentication
        #endif
        guard fm.createFile(atPath: url.path, contents: nil, attributes: attrs) else { throw LogError.cannotCreate }
        return try DayLog(url: url)
    }
    func list(excluding current: URL? = nil) throws -> [SavedDay] {
        guard FileManager.default.fileExists(atPath: folder.path) else { return [] }
        let urls = try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: [.fileSizeKey])
        return urls.compactMap { url -> SavedDay? in
            guard url.lastPathComponent != current?.lastPathComponent, url.pathExtension == "jsonl",
                  let stamp = url.lastPathComponent.split(separator: "_").first,
                  let date = Double(stamp), date.isFinite, date > 0,
                  let bytes = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, bytes > 0 else { return nil }
            return SavedDay(url: url, start: Date(timeIntervalSince1970: date))
        }.sorted { $0.start > $1.start }
    }

    static func load(_ url: URL) throws -> SkiTrack {
        let data = try Data(contentsOf: url)
        let decoder = JSONDecoder()
        var track = SkiTrack()
        var startSegment = true
        for line in data.split(separator: 0x0A) {
            guard var point = try? decoder.decode(Fix.self, from: line), point.isUsable,
                  (track.totals.last?.time ?? 0) < point.time else {
                // A damaged record (including a truncated final write) cannot join two segments.
                startSegment = true
                continue
            }
            if startSegment { point.split = true }
            track.add(point)
            startSegment = false
        }
        guard !track.points.isEmpty else { throw LogError.noPoints }
        return track
    }

    func remove(_ day: SavedDay) throws {
        guard day.url.deletingLastPathComponent().resolvingSymlinksInPath().standardizedFileURL.path == folder.resolvingSymlinksInPath().standardizedFileURL.path,
              day.url.pathExtension == "jsonl" else { throw CocoaError(.fileWriteNoPermission) }
        try FileManager.default.removeItem(at: day.url)
    }
}

final class DayLog {
    let url: URL
    private let handle: FileHandle
    private let encoder = JSONEncoder()
    private(set) var totals = Totals()
    private var pending = 0
    private var closed = false

    init(url: URL) throws {
        self.url = url
        handle = try FileHandle(forWritingTo: url)
    }
    func append(_ fix: Fix) throws {
        var record = try encoder.encode(fix)
        record.append(0x0A)
        try handle.write(contentsOf: record)
        totals.add(fix)
        pending += 1
        if pending >= 12 || fix.split { try flush() }
    }
    func flush() throws {
        if !closed && pending > 0 {
            try handle.synchronize()
            pending = 0
        }
    }
    func close() throws {
        guard !closed else { return }
        try flush()
        try handle.close()
        closed = true
        if totals.count == 0 { try FileManager.default.removeItem(at: url) }
    }
    deinit { try? close() }
}
