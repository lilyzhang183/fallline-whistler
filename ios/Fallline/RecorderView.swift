import SwiftUI
import UniformTypeIdentifiers
import CoreTransferable

extension UTType {
    static var skiGPX: UTType {
        UTType(filenameExtension: "gpx") ?? UTType(importedAs: "com.topografix.gpx", conformingTo: .xml)
    }
}

struct SavedDocument: FileDocument {
    static var readableContentTypes: [UTType] { [.skiGPX, .json] }
    let data: Data
    init(_ string: String) { data = Data(string.utf8) }
    init(configuration: ReadConfiguration) throws {
        guard let bytes = configuration.file.regularFileContents else { throw CocoaError(.fileReadCorruptFile) }
        data = bytes
    }
    func fileWrapper(configuration: WriteConfiguration) throws -> FileWrapper {
        FileWrapper(regularFileWithContents: data)
    }
}

private struct GPXShare: Transferable {
    let data: Data
    let name: String
    static var transferRepresentation: some TransferRepresentation {
        DataRepresentation(exportedContentType: .skiGPX) { item in item.data }
            .suggestedFileName { item in item.name }
    }
}

// Match the map's sRGB palette, including when the recorder opens offline.
private func recorderColor(_ rgb: UInt32) -> Color {
    Color(.sRGB, red: Double((rgb >> 16) & 0xff) / 255,
          green: Double((rgb >> 8) & 0xff) / 255, blue: Double(rgb & 0xff) / 255)
}

private let ink = recorderColor(0x243A5E)
private let hydrangea = recorderColor(0x284B69)
private let muted = recorderColor(0x3E4D62)
private let snow = recorderColor(0xEDF4FA)
private let ice = recorderColor(0xCFE3F1)
private let glacier = recorderColor(0x8FB6D8)
private let denim = recorderColor(0x5F86A6)
private let cream = recorderColor(0xF3F0E9)
private let taupe = recorderColor(0xC7B7AA)

private func clockString(_ seconds: TimeInterval) -> String {
    let t = max(0, Int(seconds))
    return String(format: "%02d:%02d:%02d", t / 3600, (t / 60) % 60, t % 60)
}

private struct ActionStyle: ButtonStyle {
    var fill = ink
    var foreground = Color.white
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.headline)
            .frame(maxWidth: .infinity, minHeight: 52)
            .padding(.horizontal, 3)
            .background(fill, in: RoundedRectangle(cornerRadius: 15, style: .continuous))
            .foregroundStyle(foreground)
            .opacity(configuration.isPressed ? 0.90 : 1)
            .contentShape(Rectangle())
    }
}

private struct Readings: View {
    let totals: Totals
    var live = false
    var speed: Double?

    private func formatted(_ kmh: Double?) -> String {
        kmh.map { String(format: "%.1f", $0) } ?? "—"
    }
    private func value(_ title: String, _ number: String) -> some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(number).font(.title2.weight(.bold)).monospacedDigit().lineLimit(1).minimumScaleFactor(0.7)
            Text(title).font(.subheadline).foregroundStyle(muted)
        }.frame(maxWidth: .infinity, alignment: .leading)
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 12) {
            HStack(spacing: 8) {
                value("Distance", String(format: "%.2f km", totals.distance/1000))
                value("Descent", totals.altitudeCount > 0 ? "\(Int(totals.descent.rounded())) m" : "—")
                value("Runs", totals.altitudeCount > 0 ? String(totals.runs) : "—")
            }
            Divider()
            HStack(spacing: 8) {
                if live { value("Now", formatted(speed)) }
                value("Average", formatted(totals.averageSpeed))
                value("Peak", formatted(totals.peakSpeed))
            }
            Text("GPS speed in km/h · Includes lifts")
                .font(.caption).foregroundStyle(muted)
        }.padding(16).background(.white, in: RoundedRectangle(cornerRadius: 19))
    }
}

/// Small original mountain silhouette for the recorder's hero panel.
private struct AlpineSkyline: View {
    var body: some View {
        Canvas { context, size in
            let layers: [[(CGFloat,CGFloat)]] = [
                [(0,0.83),(0.22,0.58),(0.37,0.72),(0.59,0.39),(0.66,0.46),(0.84,0.18),(1,0.45)],
                [(0,0.61),(0.21,0.77),(0.34,0.69),(0.55,0.81),(0.75,0.54),(0.87,0.63),(1,0.41)],
                [(0,0.86),(0.31,0.73),(0.62,0.96),(0.84,0.74),(0.92,0.79),(1,0.68)]
            ]
            for (i, peaks) in layers.enumerated() {
                var line = Path()
                line.move(to: CGPoint(x: 0, y: size.height))
                for (x,y) in peaks { line.addLine(to: CGPoint(x: x*size.width, y: y*size.height)) }
                line.addLine(to: CGPoint(x: size.width, y: size.height))
                line.closeSubpath()
                context.fill(line, with: .color([glacier.opacity(0.18), denim.opacity(0.37), ink.opacity(0.32)][i]))
            }
        }.allowsHitTesting(false).accessibilityHidden(true)
    }
}

private struct StatusCard: View {
    @ObservedObject var recorder: Recorder
    let date: Date
    private var badge: (String, String) {
        switch recorder.phase {
        case .idle: return ("location.circle.fill", "iPhone GPS")
        case .requesting: return ("location", "Checking access")
        case .paused: return ("pause.circle.fill", "Paused")
        case .recording:
            if let error = recorder.quality(at: date) {
                return ("checkmark.circle.fill", "Ready to lock  ·  ±\(Int(ceil(error))) m")
            }
            return ("location.magnifyingglass", recorder.totals.count > 0 ? "GPS gap · Waiting for a fresh fix" : "Waiting for GPS")
        }
    }
    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            Label(badge.1, systemImage: badge.0)
                .foregroundStyle(ice)
                .font(.subheadline.weight(.semibold))
            if recorder.phase == .idle {
                Text("Track your ski day").font(.title.bold())
                Text("Start outdoors. When you see “Ready to lock”, lock your screen and put your phone away.")
                    .font(.body).fixedSize(horizontal: false, vertical: true)
            } else if recorder.phase == .requesting {
                Text("Allow location access").font(.title2.bold())
                Text("Choose While Using the App with Precise Location on.").font(.body)
            } else {
                Text(clockString(recorder.elapsed(at: date)))
                    .font(.system(size: 45, weight: .semibold, design: .rounded))
                    .monospacedDigit().lineLimit(1).minimumScaleFactor(0.65)
                    .accessibilityLabel("Elapsed time \(clockString(recorder.elapsed(at: date)))")
                Text("\(recorder.totals.count) points  ·  \(recorder.backgroundCount) in background")
                    .font(.subheadline.weight(.medium)).monospacedDigit()
            }
        }
        .foregroundStyle(.white).frame(maxWidth: .infinity, alignment: .leading).padding(21)
        .background { ZStack { LinearGradient(colors: [ink, hydrangea], startPoint: .topLeading, endPoint: .bottomTrailing); AlpineSkyline() } }
        .clipShape(RoundedRectangle(cornerRadius: 22, style: .continuous))
    }
}

struct RecorderBanner: View {
    @ObservedObject var recorder: Recorder
    var show: () -> Void
    var body: some View {
        Button(action: show) {
            TimelineView(.periodic(from: .now, by: 1)) { time in
                HStack(spacing: 8) {
                    Image(systemName: recorder.phase == .paused ? "pause.fill" : "record.circle.fill")
                        .foregroundStyle(recorder.phase == .paused ? Color.orange : Color.red)
                    Text(recorder.phase == .paused ? "Paused" : recorder.phase == .requesting ? "GPS access" :
                            recorder.quality(at: time.date) == nil ? "Checking GPS" : "Recording")
                    Spacer()
                    Text(clockString(recorder.elapsed(at: time.date))).monospacedDigit()
                    Image(systemName: "chevron.up")
                }.font(.subheadline.bold()).padding(.horizontal, 18)
                 .frame(minHeight: 44).foregroundStyle(.white).background(ink)
            }
        }.buttonStyle(.plain).accessibilityHint("Open ski recorder")
    }
}

struct RecorderView: View {
    @ObservedObject var recorder: Recorder
    var viewOnMap: (String) -> Void
    var openSettings: () -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var confirmStop = false
    @State private var path: [SavedDay] = []
    @State private var preparing = false
    @State private var readError: String?

    var body: some View {
        NavigationStack(path: $path) {
            ScrollView {
                VStack(alignment: .leading, spacing: 15) {
                    TimelineView(.periodic(from: .now, by: 1)) { context in
                        StatusCard(recorder: recorder, date: context.date)
                    }
                    if let notice = recorder.notice {
                        VStack(alignment: .leading, spacing: 10) {
                            Text(notice).font(.callout).fixedSize(horizontal: false, vertical: true)
                            if recorder.needsSettings {
                                Button("Open Settings", action: openSettings).font(.headline)
                            }
                        }.padding(16).frame(maxWidth: .infinity, alignment: .leading)
                            .background(cream, in: RoundedRectangle(cornerRadius: 16))
                    }
                    controls
                    if let readError { Text(readError).font(.callout).foregroundStyle(.red) }
                    Text("Saved days").font(.title3.bold()).padding(.top, 7)
                    if recorder.days.isEmpty {
                        Label("Your recordings will appear here.", systemImage: "archivebox")
                            .font(.callout).foregroundStyle(muted)
                    } else {
                        LazyVStack(spacing: 9) {
                            ForEach(recorder.days) { day in
                                NavigationLink(value: day) {
                                    HStack(spacing: 15) {
                                        Image(systemName: "figure.skiing.downhill").font(.title3).foregroundStyle(hydrangea)
                                        VStack(alignment: .leading, spacing: 3) {
                                            Text(day.start.formatted(date: .abbreviated, time: .omitted)).font(.headline)
                                            Text(day.start.formatted(date: .omitted, time: .shortened)).font(.subheadline).foregroundStyle(muted)
                                        }
                                        Spacer()
                                        Image(systemName: "chevron.right").foregroundStyle(muted)
                                    }.padding(16).background(.white, in: RoundedRectangle(cornerRadius: 16))
                                }.buttonStyle(.plain)
                            }
                        }
                    }
                    Label("Your routes stay on this iPhone until you share or delete them. Export a copy before removing the app.", systemImage: "lock.shield")
                        .font(.footnote).foregroundStyle(muted).padding(.top, 7)
                }.padding(18)
            }
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if recorder.phase == .recording || recorder.phase == .paused {
                    liveButtons.padding(.horizontal, 18).padding(.vertical, 10).background(snow)
                }
            }
            .background(snow).foregroundStyle(ink)
            .navigationTitle("Ski recorder")
            .toolbar {
                ToolbarItem(placement: .confirmationAction) { Button("Done") { dismiss() } }
            }
            .navigationDestination(for: SavedDay.self) { day in
                DayReview(day: day, recorder: recorder, viewOnMap: viewOnMap)
            }
            .onChange(of: recorder.lastSaved) { _, day in
                if let day { path = [day] }
            }
            .confirmationDialog("Finish this recording?", isPresented: $confirmStop, titleVisibility: .visible) {
                Button("Finish & save") { recorder.finish() }
                Button("Cancel", role: .cancel) {}
            } message: {
                Text(recorder.totals.count == 0 ? "No points yet. Stopping now will leave no track." : "Your route will appear in Saved days.")
            }
        }.tint(hydrangea).preferredColorScheme(.light)
    }

    @ViewBuilder private var controls: some View {
        switch recorder.phase {
        case .idle:
            Button(action: recorder.begin) { Label("Start recording", systemImage: "record.circle") }
                .buttonStyle(ActionStyle())
            Text("Allow location while using the app. Recording can continue with the screen locked. Keep Fallline running.")
                .font(.footnote).foregroundStyle(muted)
        case .requesting:
            Button("Cancel", action: recorder.pause).buttonStyle(ActionStyle(fill: .white, foreground: hydrangea))
        case .recording, .paused:
            TimelineView(.periodic(from: .now, by: 1)) { context in
                Readings(totals: recorder.totals, live: true, speed: recorder.speed(at: context.date))
            }
            if recorder.totals.count > 1 {
                Button(action: preview) { Label(preparing ? "Loading…" : "View route so far", systemImage: "map") }
                    .buttonStyle(ActionStyle(fill: .white, foreground: hydrangea)).disabled(preparing)
            }
            Text(recorder.phase == .paused
                 ? "GPS is off. Resume to start a new segment of the same day."
                 : "Done returns to the map and keeps recording. Don’t swipe Fallline away. Use Pause to save battery during a break.")
                .font(.footnote).foregroundStyle(muted)
        }
    }

    private var liveButtons: some View {
        HStack(spacing: 12) {
            if recorder.phase == .recording {
                Button(action: recorder.pause) { Label("Pause", systemImage: "pause.fill") }
                    .buttonStyle(ActionStyle(fill: .white, foreground: hydrangea))
            } else {
                Button(action: recorder.begin) { Label("Resume", systemImage: "play.fill") }
                    .buttonStyle(ActionStyle())
            }
            Button { confirmStop = true } label: { Label("Finish", systemImage: "stop.fill") }
                .buttonStyle(ActionStyle(fill: taupe, foreground: ink))
        }
    }

    private func preview() {
        guard let url = recorder.activeFile else { return }
        preparing = true
        readError = nil
        Task {
            defer { preparing = false }
            do {
                let xml = try await Task.detached { try DayStore.load(url).gpx() }.value
                viewOnMap(xml)
            } catch { readError = error.localizedDescription }
        }
    }
}

/// A local north-up sketch allows a locked-screen walk test outside the ski map.
private struct RouteSketch: View {
    let points: [Fix]
    var body: some View {
        Canvas { context, size in
            guard let first = points.first, let last = points.last else { return }
            let lonScale = max(0.001, cos(first.latitude * .pi/180))
            let minLon = points.reduce(first.longitude) { min($0, $1.longitude) }
            let maxLon = points.reduce(first.longitude) { max($0, $1.longitude) }
            let minLat = points.reduce(first.latitude) { min($0, $1.latitude) }
            let maxLat = points.reduce(first.latitude) { max($0, $1.latitude) }
            let midLon = (minLon + maxLon) / 2, midLat = (minLat + maxLat) / 2
            let scale = min((size.width - 44) / max(0.0001,(maxLon-minLon)*lonScale),
                            (size.height - 44) / max(0.0001,maxLat-minLat))
            func position(_ point: Fix) -> CGPoint {
                CGPoint(x: size.width / 2 + (point.longitude-midLon)*lonScale*scale,
                        y: size.height / 2 - (point.latitude-midLat)*scale)
            }
            var grid = Path()
            for col in stride(from: 0.0, through: size.width, by: 26) {
                grid.move(to: CGPoint(x: col, y: 0))
                grid.addLine(to: CGPoint(x: col, y: size.height))
            }
            for row in stride(from: 0.0, through: size.height, by: 26) {
                grid.move(to: CGPoint(x: 0, y: row))
                grid.addLine(to: CGPoint(x: size.width, y: row))
            }
            context.stroke(grid, with: .color(ice.opacity(0.12)), lineWidth: 1)
            var route = Path()
            for (i, point) in points.enumerated() {
                if point.split || i == 0 { route.move(to: position(point)) }
                else { route.addLine(to: position(point)) }
            }
            context.stroke(route, with: .color(glacier), style: StrokeStyle(lineWidth: 3.5, lineCap: .round, lineJoin: .round))
            for (point, color) in [(first, Color.green), (last, Color.orange)] {
                let p = position(point)
                let circle = Path(ellipseIn: CGRect(x: p.x - 5, y: p.y - 5, width: 10, height: 10))
                context.fill(circle, with: .color(color))
                context.stroke(circle, with: .color(.white), lineWidth: 2)
            }
        }
        .frame(height: 205).background(ink).clipShape(RoundedRectangle(cornerRadius: 19))
        .accessibilityLabel("Route preview. Green marks the start and orange marks the end.")
    }
}

private struct DayReview: View {
    let day: SavedDay
    @ObservedObject var recorder: Recorder
    let viewOnMap: (String) -> Void
    @Environment(\.dismiss) private var dismiss
    @State private var track: SkiTrack?
    @State private var xml = ""
    @State private var showDelete = false
    @State private var showSave = false
    @State private var message: String?
    @State private var loadError: String?

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 15) {
                if let track {
                    Label("Saved on this iPhone", systemImage: "checkmark.circle.fill")
                        .font(.headline).foregroundStyle(hydrangea)
                    Text(day.start.formatted(date: .abbreviated, time: .shortened)).font(.subheadline).foregroundStyle(muted)
                    RouteSketch(points: track.points)
                    HStack {
                        Text(clockString(track.totals.seconds) + " track time")
                        Spacer()
                        Text("\(track.totals.count) points")
                    }.font(.subheadline.weight(.medium)).foregroundStyle(muted)
                    if recorder.lastSaved == day {
                        Text("\(recorder.backgroundCount) points saved in the background").font(.subheadline).foregroundStyle(muted)
                    }
                    Readings(totals: track.totals)
                    if track.points.count > 1 {
                        Button { viewOnMap(xml) } label: { Label("Open in My day", systemImage: "map.fill") }
                            .buttonStyle(ActionStyle())
                    }
                    ShareLink(item: GPXShare(data: Data(xml.utf8), name: day.filename), preview: SharePreview(day.filename)) {
                        Label("Share GPX", systemImage: "square.and.arrow.up")
                    }.buttonStyle(ActionStyle(fill: .white, foreground: hydrangea))
                    Button { showSave = true } label: { Label("Save GPX to Files", systemImage: "folder") }
                        .buttonStyle(ActionStyle(fill: .white, foreground: hydrangea))
                    if let message { Text(message).font(.callout) }
                    Text("GPX contains precise places and times. To review your day on the web, save to Files, then choose My day → Import GPX in your browser. Nothing syncs automatically.")
                        .font(.footnote).foregroundStyle(muted)
                    Text("GPS speed is estimated between points. Average speed includes stops between those points. Pauses and signal gaps are excluded. Runs and descent use available altitude.")
                        .font(.footnote).foregroundStyle(muted)
                } else if let loadError {
                    Text(loadError).foregroundStyle(.red)
                } else { ProgressView("Reading GPS points…").frame(maxWidth: .infinity) }
                Button("Delete recording", role: .destructive) { showDelete = true }
                    .font(.headline).frame(maxWidth: .infinity, minHeight: 44)
            }.padding(18)
        }
        .background(snow).foregroundStyle(ink)
        .navigationTitle("Saved route")
        .task(id: day.id) {
            let url = day.url
            do {
                let (loaded, text) = try await Task.detached {
                    let day = try DayStore.load(url)
                    return (day, day.gpx())
                }.value
                xml = text
                track = loaded
            } catch { loadError = error.localizedDescription }
        }
        .fileExporter(isPresented: $showSave, document: SavedDocument(xml), contentType: .skiGPX,
                      defaultFilename: day.filename) { result in
            do { message = "Saved " + (try result.get()).lastPathComponent }
            catch { message = "The export could not be completed. Your recording is still saved here." }
        }
        .confirmationDialog("Delete this saved route?", isPresented: $showDelete, titleVisibility: .visible) {
            Button("Delete from iPhone", role: .destructive) { recorder.delete(day); dismiss() }
            Button("Cancel", role: .cancel) {}
        } message: { Text("This cannot be undone. Previously exported files are kept.") }
    }
}
