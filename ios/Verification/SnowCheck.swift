import Foundation

/// Deterministic offline checks. No URLSession or CLLocationManager is started.
@main struct SnowCheck {
    @MainActor static func main() async throws {
        let request = SnowFeed.request()
        precondition(request.url?.absoluteString == "https://fallline-whistler.cleverbarge9.chatgpt.site/api/snow")
        precondition(request.httpMethod == "GET" && request.httpBody == nil && request.httpBodyStream == nil)
        precondition(request.value(forHTTPHeaderField: "Accept") == "application/json")
        precondition(request.allHTTPHeaderFields?.count == 1 && !request.httpShouldHandleCookies)
        let config = SnowFeed.configuration()
        precondition(!config.httpShouldSetCookies && config.httpCookieStorage == nil)
        precondition(config.urlCredentialStorage == nil && config.urlCache == nil)

        func response(_ status: Int, _ type: String, _ length: Int = 600,
                      url: URL = SnowFeed.endpoint) -> HTTPURLResponse {
            HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1",
                            headerFields: ["Content-Type":type,"Content-Length":String(length)])!
        }
        try SnowFeed.validate(response(200, "application/json; charset=utf-8"))
        for invalid in [
            response(302, "application/json"),
            response(503, "application/json"),
            response(200, "text/html"),
            response(200, "application/json", SnowFeed.byteLimit + 1),
            response(200, "application/json", url: URL(string: "https://example.invalid/other")!)
        ] {
            do {
                try SnowFeed.validate(invalid)
                preconditionFailure("Bad snow response accepted")
            } catch {}
        }
        for invalid in [Data(), Data("{".utf8), Data("[]".utf8), Data("{}".utf8),
                        Data(repeating: 32, count: SnowFeed.byteLimit + 1)] {
            do {
                _ = try SnowFeed.object(invalid)
                preconditionFailure("Malformed snow data accepted")
            } catch {}
        }

        let fixture = Data(#"{"temperature":-4.5,"stations":[{"name":"Test ridge","depth":null}]}"#.utf8)
        var reads = 0
        var events = [String]()
        let lookup = SnowLookup {
            reads += 1
            await Task.yield()
            return fixture
        }
        precondition(reads == 0, "No automatic snow request")
        let first = lookup.start { event, payload in
            events.append(event)
            let object = payload as? [String: Any]
            let stations = object?["stations"] as? [[String: Any]]
            precondition(object?["temperature"] as? Double == -4.5 && stations?.first?["depth"] is NSNull)
        }
        let duplicate = lookup.start { _,_ in preconditionFailure("Duplicate snow response") }
        await first.value
        await duplicate.value
        precondition(reads == 1 && events == ["snow"])

        let old = lookup.start { _,_ in preconditionFailure("Response leaked to a new page") }
        lookup.cancel()
        let replacement = lookup.start { event,_ in events.append(event) }
        await old.value
        await replacement.value
        precondition(events == ["snow","snow"])

        let offline = SnowLookup { throw URLError(.notConnectedToInternet) }
        await offline.start { event, payload in
            events.append(event)
            precondition(payload as? String == "Snow report unavailable. Try again shortly.")
        }.value
        precondition(events.last == "snowError")
        print("PASS • snow request privacy, JSON limits, errors, coalescing and page reload cancellation")
    }
}
