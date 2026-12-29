import Foundation
import Combine
import CoreLocation

/// Separate the device API from the recording rules so they can be tested without GPS.
@MainActor
protocol LocationFeed: AnyObject {
    var authorizationStatus: CLAuthorizationStatus { get }
    var precise: Bool { get }
    func connect(_ recorder: Recorder)
    func requestWhenInUseAuthorization()
    func start()
    func stop()
}

@MainActor
final class PhoneGPS: NSObject, LocationFeed, @preconcurrency CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    private weak var recorder: Recorder?
    var authorizationStatus: CLAuthorizationStatus { manager.authorizationStatus }
    var precise: Bool {
        #if os(iOS)
        return manager.accuracyAuthorization == .fullAccuracy
        #else
        return true
        #endif
    }

    func connect(_ recorder: Recorder) {
        self.recorder = recorder
        manager.desiredAccuracy = kCLLocationAccuracyBest
        // We filter drift in Swift. A hardware movement threshold cannot
        // distinguish a stationary skier with good reception from a GPS gap.
        manager.distanceFilter = kCLDistanceFilterNone
        #if os(iOS)
        manager.activityType = .fitness
        manager.pausesLocationUpdatesAutomatically = false
        manager.showsBackgroundLocationIndicator = true
        #endif
        manager.delegate = self
    }
    func requestWhenInUseAuthorization() { manager.requestWhenInUseAuthorization() }
    func start() {
        #if os(iOS)
        manager.allowsBackgroundLocationUpdates = true
        #endif
        manager.startUpdatingLocation()
    }
    func stop() {
        manager.stopUpdatingLocation()
        #if os(iOS)
        manager.allowsBackgroundLocationUpdates = false
        #endif
    }
    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        recorder?.authorizationChanged()
    }
    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        recorder?.receive(locations)
    }
    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        recorder?.locationFailed(error)
    }
}

/// Lives at app scope. The map and its JavaScript process can suspend independently.
@MainActor
final class Recorder: ObservableObject {
    enum Phase { case idle, requesting, recording, paused }
    @Published private(set) var phase: Phase = .idle
    @Published private(set) var totals = Totals()
    @Published private(set) var signal: Fix?
    @Published private(set) var backgroundCount = 0
    @Published private(set) var days: [SavedDay] = []
    @Published private(set) var notice: String?
    @Published private(set) var needsSettings = false
    @Published private(set) var lastSaved: SavedDay?

    private let location: LocationFeed
    private let store: DayStore
    private let clock: () -> Date
    private var log: DayLog?
    private var filter: FixFilter?
    private var foreground = false
    private var inBackground = false
    private var started: Date?
    private var previousTime: TimeInterval = 0

    init(source: LocationFeed? = nil, store: DayStore = DayStore(), clock: @escaping () -> Date = Date.init) {
        self.location = source ?? PhoneGPS()
        self.store = store
        self.clock = clock
        location.connect(self)
        reload()
    }

    func elapsed(at date: Date) -> TimeInterval {
        previousTime + (started.map { max(0, date.timeIntervalSince($0)) } ?? 0)
    }

    func quality(at date: Date) -> Double? {
        guard phase == .recording, let signal, date.timeIntervalSince1970 - signal.time < FixFilter.gap else { return nil }
        return signal.accuracy
    }

    func speed(at date: Date) -> Double? {
        guard quality(at: date) != nil, let last = totals.last, let signal,
              last.time >= (started?.timeIntervalSince1970 ?? .infinity) else { return nil }
        guard signal.time - last.time < 4 else { return 0 }
        guard date.timeIntervalSince1970 - last.time < 8 else { return nil }
        return totals.currentSpeed
    }

    func scene(active: Bool, background: Bool) {
        foreground = active
        inBackground = background
        if active && (phase == .requesting || phase == .recording) { checkPermission() }
        if background {
            do { try log?.flush() } catch { storageFailure() }
        }
    }

    /// Called only from the Start or Resume button.
    func begin() {
        guard foreground, phase == .idle || phase == .paused else { return }
        needsSettings = false
        notice = nil
        lastSaved = nil
        phase = .requesting
        if location.authorizationStatus == .notDetermined {
            location.requestWhenInUseAuthorization()
        } else {
            checkPermission()
        }
    }

    func authorizationChanged() {
        guard phase == .requesting || phase == .recording else { return }
        checkPermission()
    }

    private func checkPermission() {
        switch location.authorizationStatus {
        case .authorizedWhenInUse, .authorizedAlways:
            guard location.precise else {
                blocked("Turn on Precise Location for Fallline, then try again.")
                return
            }
            guard foreground, phase == .requesting else { return }
            let now = clock()
            if log == nil {
                do {
                    log = try store.newLog(start: now)
                    totals = Totals()
                    backgroundCount = 0
                    previousTime = 0
                } catch {
                    phase = .idle
                    notice = "Cannot start a file on this iPhone. Check free storage and try again."
                    return
                }
            }
            filter = FixFilter(started: now.timeIntervalSince1970)
            started = now
            signal = nil
            phase = .recording
            location.start()
        case .notDetermined:
            if phase == .recording { blocked("Location permission changed. Start again when ready.") }
        default:
            blocked("Check Location Services. Allow Fallline to use your location while using the app and enable Precise Location.")
        }
    }

    private func blocked(_ text: String) {
        pause()
        notice = text
        needsSettings = true
    }

    private func stopGPS() {
        location.stop()
        previousTime = elapsed(at: clock())
        started = nil
        signal = nil
        filter = nil
    }

    func pause() {
        guard phase == .recording || phase == .requesting else { return }
        stopGPS()
        phase = log == nil ? .idle : .paused
        do { try log?.flush() } catch { storageFailure() }
    }

    func finish() {
        guard phase != .idle else { return }
        stopGPS()
        let url = log?.url
        do { try log?.close() } catch { storageFailure(); return }
        log = nil
        phase = .idle
        needsSettings = false
        reload()
        lastSaved = days.first { $0.id == url?.lastPathComponent }
        if lastSaved != nil {
            notice = "Saved on this iPhone. You can replay the track or export a GPX below."
        } else if totals.count == 0 {
            notice = "No GPS points were recorded. Try again outdoors."
        }
    }

    private func storageFailure() {
        stopGPS()
        try? log?.close()
        log = nil
        phase = .idle
        reload()
        notice = "Recording stopped because a point could not be saved. Check free storage and look for the partial track below."
    }

    private func reload() {
        do { days = try store.list(excluding: log?.url) }
        catch { notice = "Saved recordings could not be read. Unlock this iPhone and try again." }
    }

    func delete(_ day: SavedDay) {
        guard day.id != log?.url.lastPathComponent, days.contains(day) else { return }
        do {
            try store.remove(day)
            if lastSaved == day { lastSaved = nil }
            notice = "Recording removed from this iPhone."
            reload()
        } catch { notice = "Could not delete this recording." }
    }

    var activeFile: URL? { log?.url }

    func receive(_ locations: [CLLocation]) {
        guard phase == .recording, let log else { return }
        let now = clock().timeIntervalSince1970
        // While locked, Core Location may deliver several fixes together.
        // Preserve an ordered backlog only when the batch ends in a fresh fix.
        let batch = locations.sorted { $0.timestamp < $1.timestamp }
        let freshBatch = batch.count > 1 && batch.last.map {
            (-1..<FixFilter.gap).contains(now - $0.timestamp.timeIntervalSince1970)
        } == true
        for loc in batch {
            let validAltitude = (0...45).contains(loc.verticalAccuracy) && (-1000...10000).contains(loc.altitude)
            let point = Fix(latitude: loc.coordinate.latitude, longitude: loc.coordinate.longitude,
                            elevation: validAltitude ? loc.altitude : nil,
                            time: loc.timestamp.timeIntervalSince1970, accuracy: loc.horizontalAccuracy)
            guard point.time > (log.totals.last?.time ?? 0),
                  let fix = filter?.accept(point, now: now, batched: freshBatch) else { continue }
            do { try log.append(fix) } catch { storageFailure(); return }
            totals = log.totals
            if inBackground { backgroundCount += 1 }
            if totals.count >= 60_000 {
                finish()
                notice = "This recording reached 60,000 points. Review the saved track and start another to continue."
                return
            }
        }
        signal = filter?.signal
    }

    func locationFailed(_ error: Error) {
        guard phase == .recording || phase == .requesting else { return }
        if (error as? CLError)?.code == .denied {
            blocked("Location access stopped. Check Location Services and Fallline permissions.")
        } else {
            // A retry continues the same journal in a separate segment.
            filter?.interrupt()
            signal = nil
        }
    }
}
