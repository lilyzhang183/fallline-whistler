import SwiftUI
import WebKit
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
        "www.openstreetmap.org", "opendatacommons.org", "github.com", "registry.opendata.aws"
    ]
    private weak var web: WKWebView?
    private var ready = false
    private var pending: [(String,String)] = []
    private var fetching = false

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
        mapError = true
    }
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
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
        if action.navigationType == .linkActivated, url.scheme == "https", externalHosts.contains(url.host ?? "") {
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
        case "recorder":
            showRecorder = true
        case "refresh":
            refresh()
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

    /// The only in-app network request. No location or recording is attached.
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
