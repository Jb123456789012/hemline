// Takes Hemline off the Mac again. The windows for it are in App.swift.
import AppKit
import ServiceManagement

/// It only deletes what Hemline made, by name, so a file that someone else put in one of its folders stays. Programs that
/// Hemline works with, such as Tailscale, stay too.
enum Removal {
    static var hasClothes: Bool {
        let photos = Places.data.appendingPathComponent("storage")
        let found = Files.all.enumerator(at: photos, includingPropertiesForKeys: [.isRegularFileKey])?.contains { ((try? ($0 as? URL)?.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile) == true }
        return Files.exists(Places.data.appendingPathComponent("data/wardrobe.db")) || found == true
    }

    /// Anything of an install, also of one that stopped halfway, or whose app went to the Trash by itself.
    static var isNeeded: Bool { Files.exists(Places.program) || hasClothes }

    /// Has the app's own code do something, see backend/app/leaving.py. False when it didn't work.
    static func ask(_ words: [String], seconds: Double) -> Bool {
        Commands.run(Places.python.path, ["-m", "app.leaving"] + words, seconds: seconds, folder: Places.app.appendingPathComponent("backend"), said: { Installer.log("  " + $0) }) == 0
    }

    /// Asked first, because Tailscale is told by the app's own files.
    static func beforeClosing() {
        if Files.exists(Places.data.appendingPathComponent("data/tailscale.txt")) { _ = ask(["tailscale"], seconds: 60) }
    }

    /// Raises an error when something is still in use. Then it can be started again, and carries on.
    static func run(clothes: Bool) throws {
        try? SMAppService.mainApp.unregister()
        // The picture model can be downloaded again.
        var names = ["downloads", "update", "comfyui", "data/models", "hemline.log", "hemline.old.log", "update.txt", "data/comfyui.log", "data/comfyui.old.log", "data/comfyui-setup.log", "data/tailscale.txt"]
        if clothes { names += ["data", "storage"] }
        for file in [Places.program] + names.map({ Places.data.appendingPathComponent($0) }) { try patiently { try Files.clear(file) } }
        UserDefaults.standard.removePersistentDomain(forName: Hemline.id)
        if let library = Files.all.urls(for: .libraryDirectory, in: .userDomainMask).first, Hemline.id.contains(".") {
            for folder in ["Caches", "HTTPStorages"] { try? Files.clear(library.appendingPathComponent(folder).appendingPathComponent(Hemline.id)) }
        }
        try patiently { try Files.clear(Places.setupLog) }
        rmdir(Places.data.path) // these only go if they're empty
        if !Files.exists(Places.data) {
            try? Files.clear(Places.lock)
            rmdir(Places.root.path)
        }
    }

    /// To the Trash, also when it was opened from the download and the installed one is in Applications.
    static func throwAwayApp(_ then: @escaping (Bool) -> Void) {
        let own = Bundle.main.bundleURL, usual = URL(fileURLWithPath: "/Applications/Hemline.app")
        let app = own.path.hasPrefix("/Volumes/") || own.path.contains("/AppTranslocation/") ? usual : own
        guard Files.exists(app), Bundle(url: app)?.bundleIdentifier == Hemline.id else { then(true); return }
        NSWorkspace.shared.recycle([app]) { _, problem in DispatchQueue.main.async { then(problem == nil) } }
    }

    private static func patiently(_ action: () throws -> Void) throws {
        for attempt in 1... {
            do { try action(); return } catch { if attempt == 10 { throw error } }
            Thread.sleep(forTimeInterval: 0.5)
        }
    }
}
