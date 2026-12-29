import Foundation
import CoreLocation

/// Injected input only. This test never requests a computer's real location.
@MainActor final class GeneratedFeed: LocationFeed {
    var authorizationStatus: CLAuthorizationStatus = .notDetermined
    var precise = true
    var requests = 0
    var starts = 0
    var running = false
    func connect(_ recorder: Recorder) {}
    func requestWhenInUseAuthorization() { requests += 1 }
    func start() { starts += 1; running = true }
    func stop() { running = false }
}

@main struct RecorderCheck {
    @MainActor static func main() throws {
        let dir = FileManager.default.temporaryDirectory.appendingPathComponent("ski-\(UUID())", isDirectory: true)
        defer { try? FileManager.default.removeItem(at: dir) }
        let store = DayStore(folder: dir)
        var now = Date(timeIntervalSince1970: 1_800_000_000)
        func tick(_ dt: Double) { now = now.addingTimeInterval(dt) }
        func point(_ step: Int, _ accuracy: Double = 5) -> CLLocation {
            let x = Double(step)
            return CLLocation(coordinate: CLLocationCoordinate2D(latitude: 50.075+x*0.00011, longitude: -122.948),
                              altitude: 1900-x*4, horizontalAccuracy: accuracy, verticalAccuracy: 5, timestamp: now)
        }
        let gps = GeneratedFeed()
        let r = Recorder(source: gps, store: store, clock: { now })
        r.begin()
        precondition(gps.requests == 0 && gps.starts == 0, "No start when inactive")
        r.scene(active: true, background: false)
        precondition(gps.requests == 0 && gps.starts == 0, "No automatic GPS")
        r.begin()
        precondition(gps.requests == 1 && r.phase == .requesting)
        r.scene(active: false, background: false)
        gps.authorizationStatus = .authorizedAlways // macOS grant for the fake feed only
        r.authorizationChanged()
        precondition(!gps.running, "Wait for foreground after permission")
        r.scene(active: true, background: false)
        precondition(gps.running && gps.starts == 1 && r.phase == .recording)
        r.receive([point(0, 51)])
        precondition(r.totals.count == 0 && r.quality(at: now) == nil)
        r.receive([point(0)])
        precondition(r.totals.count == 1 && r.quality(at: now) == 5)
        r.scene(active: false, background: true)
        for i in 1...7200 {
            tick(4)
            let progress = i % 300
            r.receive([point(progress <= 150 ? progress : 300 - progress)])
        }
        precondition(gps.running && gps.starts == 1 && r.backgroundCount == 7200)
        precondition(r.elapsed(at: now) == 28800 && r.totals.runs == 24 && r.totals.descent == 14400)
        let persisted = try DayStore.load(r.activeFile!)
        precondition(persisted.points.count == 7201 && persisted.totals.descent == 14400)
        precondition(abs((r.speed(at: now) ?? 0) - 11.0) < 0.1)
        precondition(abs((persisted.totals.peakSpeed ?? 0) - 11.0) < 0.1)
        r.scene(active: true, background: false)
        precondition(gps.starts == 1)
        r.pause()
        precondition(!gps.running && r.phase == .paused)
        tick(1790)
        let cached = point(99)
        tick(10)
        r.receive([point(99)])
        precondition(r.totals.count == 7201 && r.elapsed(at: now) == 28800)
        r.begin()
        precondition(gps.running && gps.starts == 2)
        r.receive([cached])
        precondition(r.totals.count == 7201 && r.quality(at: now) == nil && r.speed(at: now) == nil)
        r.receive([point(0)])
        precondition(r.speed(at: now) == nil, "No speed across a pause")
        tick(4)
        r.receive([point(1)])
        r.finish()
        precondition(!gps.running && r.phase == .idle && r.lastSaved != nil && r.days.count == 1)
        let saved = try DayStore.load(r.lastSaved!.url)
        precondition(saved.points.count == 7203 && saved.points[7201].split)
        precondition(saved.totals.seconds == 28804 && saved.totals.runs == 24)
        let gpx = saved.gpx()
        precondition(gpx.utf8.count <= 12_000_000)
        if CommandLine.arguments.count > 1 {
            try gpx.write(toFile: CommandLine.arguments[1], atomically: true, encoding: .utf8)
        }
        print("PASS • eight simulated hours, 7,200 background points, 24 descents, 14,400 m vertical and a separate resume segment")
        let next = Recorder(source: gps, store: store, clock: { now })
        next.scene(active: true, background: false)
        precondition(!gps.running && next.days.count == 1, "No automatic restart")
        gps.authorizationStatus = .denied
        next.begin()
        precondition(!gps.running && next.needsSettings && next.phase == .idle)
        gps.authorizationStatus = .authorizedAlways // macOS grant for the fake feed only
        gps.precise = false
        next.begin()
        precondition(!gps.running && next.needsSettings)
        gps.precise = true
        next.begin()
        tick(4)
        next.receive([point(2)])
        gps.authorizationStatus = .denied
        next.authorizationChanged()
        precondition(!gps.running && next.phase == .paused && next.needsSettings)
        next.finish()
        precondition(next.days.count == 2)
        for day in next.days { next.delete(day) }
        precondition(next.days.isEmpty)

        gps.authorizationStatus = .authorizedAlways
        next.begin()
        next.scene(active: false, background: true)
        next.receive([point(0)])
        tick(90)
        precondition(next.quality(at: now) == nil && next.speed(at: now) == nil)
        next.receive([point(100)])
        precondition(next.totals.seconds == 0 && next.totals.distance == 0 && next.totals.runs == 0)
        precondition(next.totals.descent == 0 && next.totals.peakSpeed == nil)
        var backlog = [CLLocation]()
        for i in 101...115 {
            tick(4)
            backlog.append(point(i))
        }
        next.receive(Array(backlog.reversed()))
        precondition(next.backgroundCount == 17 && next.totals.seconds == 60)
        precondition(next.totals.descent == 60 && next.totals.runs == 1)
        next.locationFailed(NSError(domain: kCLErrorDomain, code: CLError.Code.locationUnknown.rawValue))
        tick(5)
        next.receive([point(120)])
        precondition(next.totals.last?.split == true && next.totals.seconds == 60)
        next.scene(active: true, background: false)
        next.finish()
        let reloaded = try DayStore.load(next.lastSaved!.url)
        precondition(reloaded.points.filter { $0.split }.count == 3)
        precondition(reloaded.totals.peakSpeed == next.totals.peakSpeed)
        precondition(reloaded.totals.averageSpeed == next.totals.averageSpeed)
        print("PASS • GPS gaps, cached resume, delayed background batches and persisted speed")
        print("PASS • foreground-only start, pause, permission loss, approximate-only refusal, reload and local deletion")
    }
}
