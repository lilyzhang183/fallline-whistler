import SwiftUI
import WebKit
import CoreLocation
import UniformTypeIdentifiers
#if os(iOS)
import UIKit
#endif

@MainActor
final class MapBridge: NSObject, ObservableObject, WKScriptMessageHandler, WKNavigationDelegate {
    @Published var showRecorder = false
    @Published var showExport = false
    @Published var showImport = false
    @Published var mapError = false
    private(set) var exportName = "Fallline-track.gpx"
    private(set) var exportDocument: SavedDocument?
    private var importEvent = "report"
    var exportType: UTType { exportName.hasSuffix(".json") ? .json : .skiGPX }
    var acceptedTypes: [UTType] {
        switch importEvent {
        case "plans": return [.json]
        case "track": return [.skiGPX, .xml]
        default: return [.html, .json]
        }
    }

    private let pageURL = Bundle.main.url(forResource: "Fallline", withExtension: "html")
    private let externalHosts: Set<String> = [
        "www.whistlerblackcomb.com", "www.openskidata.org", "openskimap.org",
        "www.openstreetmap.org", "opendatacommons.org", "github.com", "registry.opendata.aws",
        "eccc-msc.github.io", "api.weather.gc.ca", "open-meteo.com", "creativecommons.org", "whistlerpeak.com"
    ]
    private weak var web: WKWebView?
    private var ready = false
    private var pending: [(String,String)] = []
    private var fetching = false
    private let snow = SnowLookup()
    private lazy var locator = MapLocator { [weak self] event, data in
        // Unlike imported GPX files, a live fix is never queued across reloads.
        guard let self, self.ready, let web = self.web else { return }
        web.callAsyncJavaScript("window.falllineNative(eventName, value)",
            arguments: ["eventName":event, "value":data], in: nil, in: .page) { _ in }
    }
    func scene(active: Bool) { locator.scene(active: active) }

    func makeMap() -> WKWebView {
        let configuration = WKWebViewConfiguration()
        configuration.userContentController.add(self, name: "fallline")
        configuration.preferences.javaScriptCanOpenWindowsAutomatically = false
        let view = WKWebView(frame: .zero, configuration: configuration)
        view.navigationDelegate = self
        view.allowsBackForwardNavigationGestures = false
        #if os(iOS)
        view.scrollView.contentInsetAdjustmentBehavior = .never
        view.scrollView.bounces = false
        #endif
        web = view
        load()
        return view
    }

    func load() {
        locator.end()
        snow.cancel()
        ready = false
        mapError = false
        guard let url = pageURL else {
            Task { @MainActor in self.mapError = true }
            return
        }
        web?.loadFileURL(url, allowingReadAccessTo: url)
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
        // The CLLocationManager and active journal are independent of this process.
        load()
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        ready = true
        let queue = pending
        pending.removeAll()
        for (name, value) in queue { send(name, value) }
    }

    func webView(_ webView: WKWebView, didFail navigation: WKNavigation!, withError error: Error) {
        locator.end()
        snow.cancel()
        ready = false
        mapError = true
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        locator.end()
        snow.cancel()
        ready = false
        mapError = true
    }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        if url.isFileURL, url.standardizedFileURL == pageURL?.standardizedFileURL {
            decisionHandler(.allow)
            return
        }
        #if os(iOS)
        // Only user-activated links to these exact account pages can open the browser.
        let accountLink = ["https://fallline-whistler.cleverbarge9.chatgpt.site/#account",
                           "https://fallline-whistler.cleverbarge9.chatgpt.site/#privacy"].contains(url.absoluteString)
        if action.navigationType == .linkActivated, url.scheme == "https",
           accountLink || externalHosts.contains(url.host ?? "") {
            UIApplication.shared.open(url)
        }
        #endif
        decisionHandler(.cancel)
    }

    func send(_ event: String, _ value: String) {
        guard ready, let web else {
            pending.removeAll { $0.0 == event }
            pending.append((event, value))
            return
        }
        web.callAsyncJavaScript("window.falllineNative(eventName, value)",
                                arguments: ["eventName":event, "value":value], in: nil, in: .page) { [weak self] result in
            if case .failure = result { self?.mapError = true }
        }
    }

    func showTrack(_ gpx: String) {
        showRecorder = false
        send("track", gpx)
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        guard message.frameInfo.isMainFrame, let pageURL,
              message.frameInfo.request.url?.standardizedFileURL == pageURL.standardizedFileURL,
              let body = message.body as? [String: Any], let action = body["action"] as? String else { return }
        switch action {
        case "findMe":
            guard ready, message.webView === web, let id = body["request"] as? Int else { return }
            locator.begin(id)
        case "endFindMe":
            guard message.webView === web else { return }
            locator.end(body["request"] as? Int)
        case "recorder":
            showRecorder = true
        case "refresh":
            refresh()
        case "snow":
            guard ready, message.webView === web else { return }
            snow.start { [weak self] event, payload in
                guard let self, self.ready, let web = self.web else { return }
                web.callAsyncJavaScript("window.falllineNative(eventName, value)",
                    arguments: ["eventName":event, "value":payload], in: nil, in: .page) { _ in }
            }
        case "gpxFile", "reportFile", "planFile":
            importEvent = action == "gpxFile" ? "track" : action == "planFile" ? "plans" : "report"
            showImport = true
        case "save":
            guard let name = body["name"] as? String,
                  ["Fallline-track.gpx","Fallline-sample.gpx","Fallline-map.json","Fallline-plans.json"].contains(name),
                  let data = body["data"] as? String, data.utf8.count < 16_000_000 else { return }
            exportName = name
            exportDocument = SavedDocument(data)
            showExport = true
        default:
            break
        }
    }

    func imported(_ result: Result<[URL], Error>) {
        guard let url = try? result.get().first else { return }
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        guard let size = try? url.resourceValues(forKeys: [.fileSizeKey]).fileSize, size <= 12_000_000,
              let text = try? String(contentsOf: url, encoding: .utf8), text.utf8.count <= 12_000_000 else {
            send("notice", "Choose a UTF-8 file under 12 MB.")
            return
        }
        send(importEvent, text)
    }

    func exported(_ result: Result<URL, Error>) {
        exportDocument = nil
        switch result {
        case .success(let url): send("notice", "Saved " + url.lastPathComponent)
        case .failure: send("notice", "Could not save the file.")
        }
    }

    /// Public lift and trail refresh. No location or recording is attached.
    private func refresh() {
        guard !fetching else { return }
        fetching = true
        Task {
            defer { fetching = false }
            let configuration = URLSessionConfiguration.ephemeral
            configuration.timeoutIntervalForRequest = 15
            configuration.timeoutIntervalForResource = 22
            configuration.httpShouldSetCookies = false
            configuration.urlCredentialStorage = nil
            let session = URLSession(configuration: configuration)
            defer { session.invalidateAndCancel() }
            let url = URL(string: "https://www.whistlerblackcomb.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx")!
            do {
                let (data, response) = try await session.data(from: url)
                guard let http = response as? HTTPURLResponse, http.statusCode == 200,
                      response.url?.host == url.host, response.url?.scheme == "https", data.count <= 6_000_000,
                      let text = String(data: data, encoding: .utf8) else { throw URLError(.badServerResponse) }
                send("resort", text)
            } catch {
                send("reportError", "Could not reach the resort. Kept your previous snapshot.")
            }
        }
    }
}

#if os(iOS)
struct MountainMap: UIViewRepresentable {
    let bridge: MapBridge
    func makeUIView(context: Context) -> WKWebView { bridge.makeMap() }
    func updateUIView(_ view: WKWebView, context: Context) {}
}
#elseif os(macOS)
// The same web container can also be type-checked with the Mac SDK.
struct MountainMap: NSViewRepresentable {
    let bridge: MapBridge
    func makeNSView(context: Context) -> WKWebView { bridge.makeMap() }
    func updateNSView(_ view: WKWebView, context: Context) {}
}
#endif

/// Private live position for the map. This has no reference to the recorder,
/// its journal, the account service or the resort report request.
@MainActor
protocol MapLocationFeed: AnyObject {
    var status: CLAuthorizationStatus { get }
    func attach(_ locator: MapLocator)
    func requestAccess()
    func start()
    func stop()
}

@MainActor
private final class ForegroundGPS: NSObject, MapLocationFeed, @preconcurrency CLLocationManagerDelegate {
    private let manager = CLLocationManager()
    private weak var locator: MapLocator?
    var status: CLAuthorizationStatus { manager.authorizationStatus }
    func attach(_ locator: MapLocator) {
        self.locator = locator
        manager.desiredAccuracy = kCLLocationAccuracyBest
        manager.distanceFilter = kCLDistanceFilterNone
        #if os(iOS)
        manager.allowsBackgroundLocationUpdates = false
        #endif
        manager.delegate = self
    }
    func requestAccess() { manager.requestWhenInUseAuthorization() }
    func start() { manager.startUpdatingLocation() }
    func stop() { manager.stopUpdatingLocation() }
    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        locator?.authorizationChanged()
    }
    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        locator?.receive(locations)
    }
    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        // Core Location can report a temporary unknown position while it
        // acquires its first fix. Keep listening until the fix deadline.
        let code = (error as? CLError)?.code
        if code != .locationUnknown { locator?.failed(code == .denied ? 1 : 2) }
    }
}

/// WebKit and the app scene both have to be active. The web request ID also
/// prevents late responses for an earlier watch from moving the new marker.
@MainActor
final class MapLocator {
    typealias Deliver = (String, [String: Double]) -> Void
    private let deliver: Deliver
    private let clock: () -> Date
    private let create: () -> MapLocationFeed
    private var feed: MapLocationFeed?
    private var request: Int?
    private var active = false
    private var asking = false
    private var receiving = false
    private var since = 0.0
    private var newest = 0.0
    private var timeout: Task<Void,Never>?

    init(source: MapLocationFeed? = nil, clock: @escaping () -> Date = Date.init,
         deliver: @escaping Deliver) {
        self.create = { source ?? ForegroundGPS() }
        self.clock = clock
        self.deliver = deliver
    }

    func scene(active: Bool) {
        self.active = active
        if active { reconcile() } else { suspend() }
    }

    func begin(_ id: Int) {
        if request != id {
            suspend()
            request = id
        }
        reconcile()
    }

    func end(_ id: Int? = nil) {
        guard id == nil || id == request else { return }
        request = nil
        suspend()
        asking = false
        feed = nil
    }

    private func suspend() {
        timeout?.cancel()
        timeout = nil
        if receiving {
            receiving = false
            feed?.stop()
        }
        newest = 0
    }

    func authorizationChanged() {
        if feed?.status != .notDetermined { asking = false }
        reconcile()
    }

    private func reconcile() {
        guard active, request != nil else { return }
        if feed == nil {
            let source = create()
            feed = source
            source.attach(self)
        }
        guard let feed else { return }
        switch feed.status {
        case .notDetermined:
            if !asking {
                asking = true
                feed.requestAccess()
            }
        case .authorizedWhenInUse, .authorizedAlways:
            guard !receiving else { return }
            receiving = true
            since = clock().timeIntervalSince1970
            armTimeout()
            feed.start()
        default:
            failed(1)
        }
    }

    private func armTimeout() {
        timeout?.cancel()
        timeout = Task { [weak self] in
            do { try await Task.sleep(nanoseconds: 15_000_000_000) } catch { return }
            guard !Task.isCancelled else { return }
            self?.failed(3)
        }
    }

    func failed(_ code: Int) {
        guard let request, active, receiving || code == 1 else { return }
        if code == 1 { end() }
        deliver("locatorError", ["code": Double(code), "request": Double(request)])
    }

    func receive(_ batch: [CLLocation]) {
        guard let request, active, receiving else { return }
        let now = clock().timeIntervalSince1970
        guard let fix = batch.filter({ loc in
            let stamp = loc.timestamp.timeIntervalSince1970
            return stamp >= since && stamp > newest && stamp <= now + 1 && now - stamp < 15
                && CLLocationCoordinate2DIsValid(loc.coordinate)
                && loc.horizontalAccuracy.isFinite && loc.horizontalAccuracy > 0
        }).max(by: { $0.timestamp < $1.timestamp }) else { return }
        newest = fix.timestamp.timeIntervalSince1970
        armTimeout()
        deliver("locatorFix", ["lat":fix.coordinate.latitude, "lon":fix.coordinate.longitude,
                               "accuracy":fix.horizontalAccuracy, "time":newest * 1000,
                               "request":Double(request)])
    }
}

/// Fixed public endpoint. Redirects cannot turn a snow lookup into a request
/// to another host. No page-supplied URL, headers or personal data are used.
private final class SnowRedirectPolicy: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask,
                    willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        completionHandler(nil)
    }
}

enum SnowFeed {
    static let endpoint = URL(string: "https://fallline-whistler.cleverbarge9.chatgpt.site/api/snow")!
    static let byteLimit = 1_048_576

    static func configuration() -> URLSessionConfiguration {
        let config = URLSessionConfiguration.ephemeral
        config.httpCookieAcceptPolicy = .never
        config.httpShouldSetCookies = false
        config.httpCookieStorage = nil
        config.urlCredentialStorage = nil
        config.urlCache = nil
        config.timeoutIntervalForRequest = 15
        config.timeoutIntervalForResource = 22
        return config
    }

    static func request() -> URLRequest {
        var request = URLRequest(url: endpoint, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 15)
        request.httpMethod = "GET"
        request.httpShouldHandleCookies = false
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        return request
    }

    static func read() async throws -> Data {
        let session = URLSession(configuration: configuration(), delegate: SnowRedirectPolicy(), delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        let (bytes, response) = try await session.bytes(for: request())
        try validate(response)
        var data = Data()
        for try await byte in bytes {
            guard data.count < byteLimit else { throw URLError(.dataLengthExceedsMaximum) }
            data.append(byte)
        }
        return data
    }

    static func validate(_ response: URLResponse) throws {
        guard let http = response as? HTTPURLResponse, http.statusCode == 200,
              http.url == endpoint, http.mimeType?.lowercased() == "application/json",
              http.expectedContentLength <= Int64(byteLimit) else { throw URLError(.badServerResponse) }
    }

    static func object(_ data: Data) throws -> [String: Any] {
        guard data.count <= byteLimit,
              let value = try JSONSerialization.jsonObject(with: data) as? [String: Any],
              !value.isEmpty else { throw URLError(.cannotParseResponse) }
        return value
    }
}

/// Share one lookup across rapid taps. A page reload cancels delivery.
@MainActor
final class SnowLookup {
    private let read: () async throws -> Data
    private var pending: Task<Void,Never>?
    init(read: @escaping () async throws -> Data = SnowFeed.read) { self.read = read }

    func cancel() {
        pending?.cancel()
        pending = nil
    }

    @discardableResult
    func start(_ deliver: @escaping (String, Any) -> Void) -> Task<Void,Never> {
        if let pending { return pending }
        let task = Task { [weak self, read] in
            let result: (String, Any)
            do {
                let data = try await read()
                result = ("snow", try SnowFeed.object(data))
            } catch {
                result = ("snowError", "Snow report unavailable. Try again shortly.")
            }
            guard !Task.isCancelled, let self else { return }
            self.pending = nil
            deliver(result.0, result.1)
        }
        pending = task
        return task
    }
}
