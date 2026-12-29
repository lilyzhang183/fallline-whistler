import SwiftUI
#if os(iOS)
import UIKit
#endif

@main
struct FalllineApp: App {
    var body: some Scene {
        WindowGroup { HomeView() }
    }
}

struct HomeView: View {
    @StateObject private var recorder = Recorder()
    @StateObject private var bridge = MapBridge()
    @Environment(\.scenePhase) private var phase

    var body: some View {
        VStack(spacing: 0) {
            if recorder.phase != .idle {
                RecorderBanner(recorder: recorder) { bridge.showRecorder = true }
            }
            MountainMap(bridge: bridge)
                .overlay {
                    if bridge.mapError {
                        VStack(spacing: 20) {
                            Text("The map could not open.").font(.headline)
                            Button("Try again", action: bridge.load)
                            Button("Open ski recorder") { bridge.showRecorder = true }
                        }.frame(maxWidth: .infinity, maxHeight: .infinity).background(.white)
                    }
                }
        }
        .preferredColorScheme(.light)
        .onChange(of: phase, initial: true) { _, newPhase in
            bridge.scene(active: newPhase == .active)
            recorder.scene(active: newPhase == .active, background: newPhase == .background)
        }
        .sheet(isPresented: $bridge.showRecorder) {
            RecorderView(recorder: recorder, viewOnMap: bridge.showTrack) {
                #if os(iOS)
                if let url = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(url) }
                #endif
            }.presentationDragIndicator(.visible)
        }
        .fileImporter(isPresented: $bridge.showImport, allowedContentTypes: bridge.acceptedTypes,
                      allowsMultipleSelection: false, onCompletion: bridge.imported)
        .fileExporter(isPresented: $bridge.showExport, document: bridge.exportDocument,
                      contentType: bridge.exportType, defaultFilename: bridge.exportName, onCompletion: bridge.exported)
    }
}
