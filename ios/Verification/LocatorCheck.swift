import Foundation
import CoreLocation

/// Synthetic callbacks only. No CLLocationManager is created.
@MainActor private final class TestMapFeed: MapLocationFeed {
    var status: CLAuthorizationStatus = .notDetermined
    var attached = 0
    var asks = 0
    var starts = 0
    var stops = 0
    func attach(_ locator: MapLocator) { attached += 1 }
    func requestAccess() { asks += 1 }
    func start() { starts += 1 }
    func stop() { stops += 1 }
}

@main struct LocatorCheck {
    @MainActor static func main() {
        let source = TestMapFeed()
        var now = Date(timeIntervalSince1970: 1_800_000_000)
        var calls = [(String,[String:Double])]()
        let locator = MapLocator(source: source, clock: { now }) { event, data in
            calls.append((event,data))
        }
        func point(latitude: Double = 50.085, accuracy: Double = 6, age: Double = 0) -> CLLocation {
            CLLocation(coordinate: CLLocationCoordinate2D(latitude: latitude, longitude: -122.94),
                       altitude: 1585, horizontalAccuracy: accuracy, verticalAccuracy: 10,
                       timestamp: now.addingTimeInterval(-age))
        }

        locator.scene(active: true)
        precondition(source.attached == 0 && source.asks == 0 && source.starts == 0)
        locator.scene(active: false)
        locator.begin(1)
        precondition(source.asks == 0 && source.starts == 0)
        locator.scene(active: true)
        locator.begin(1)
        precondition(source.asks == 1 && source.starts == 0)
        locator.scene(active: false)
        source.status = .authorizedAlways // macOS fake feed only
        locator.authorizationChanged()
        precondition(source.starts == 0)
        locator.scene(active: true)
        locator.authorizationChanged()
        precondition(source.starts == 1 && source.stops == 0)
        locator.receive([point(age: 2), point(latitude: 99), point(accuracy: -1)])
        precondition(calls.isEmpty)
        now = now.addingTimeInterval(3)
        locator.receive([point(), point(latitude: 50.06, age: 1)])
        precondition(calls.count == 1 && calls[0].0 == "locatorFix")
        precondition(calls[0].1 == ["lat":50.085,"lon":-122.94,"time":1_800_000_003_000,
                                     "accuracy":6,"request":1])
        locator.receive([point(), point(age: 1)])
        precondition(calls.count == 1)
        locator.scene(active: false)
        now = now.addingTimeInterval(120)
        locator.receive([point()])
        locator.failed(2)
        precondition(calls.count == 1 && source.stops == 1)
        locator.scene(active: true)
        locator.receive([point(age: 1)])
        precondition(calls.count == 1 && source.starts == 2)
        locator.begin(2)
        locator.end(1)
        locator.receive([point()])
        precondition(calls.count == 2 && calls[1].1["request"] == 2)
        locator.failed(2)
        locator.failed(3)
        precondition(calls[2].0 == "locatorError" && calls[2].1 == ["request":2,"code":2])
        precondition(calls[3].0 == "locatorError" && calls[3].1 == ["request":2,"code":3])
        source.status = .denied
        locator.authorizationChanged()
        precondition(calls[4].0 == "locatorError" && calls[4].1 == ["request":2,"code":1])
        now = now.addingTimeInterval(2)
        locator.receive([point()])
        source.status = .authorizedAlways // macOS fake feed only
        locator.authorizationChanged()
        locator.scene(active: true)
        precondition(calls.count == 5 && source.starts == 3 && source.stops == 3)
        locator.begin(3)
        locator.end(3)
        locator.scene(active: false)
        locator.scene(active: true)
        locator.receive([point()])
        precondition(calls.count == 5 && source.starts == 4 && source.stops == 4)
        print("PASS • private foreground location, stale fixes, request IDs, permission loss, timeout and stop")
    }
}
