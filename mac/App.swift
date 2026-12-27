// Runs the app without a window of its own. The hanger in the menu bar opens and closes it.
import AppKit
import ServiceManagement

final class App: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private let icon = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    private var phones: NSMenuItem!, login: NSMenuItem!
    private var activity: NSObjectProtocol?
    private var server: Process?, log: FileHandle?, window: BrandWindow?
    private var problem = "", ready = false, wanted: Bool, leaving = false
    private var update: Installer?
    private var trial: ((Bool) -> Void)? // hears whether a new version works

    init(open: Bool) { wanted = open }

    func applicationDidFinishLaunching(_ notification: Notification) {
        if let event = NSAppleEventManager.shared().currentAppleEvent, event.paramDescriptor(forKeyword: keyAEPropData)?.enumCodeValue == keyAELaunchedAsLogInItem { wanted = false }
        activity = ProcessInfo.processInfo.beginActivity(options: .userInitiatedAllowingIdleSystemSleep, reason: "Phones can open Hemline")
        makeMenu()
        for (name, action) in [("open", open), ("phones", { self.setPhones(true) }), ("update", startUpdate), ("quit", quit)] as [(String, () -> Void)] {
            DistributedNotificationCenter.default().addObserver(forName: Running.name(name), object: nil, queue: .main) { _ in action() }
        }
        do { try Installer.repair() } catch { Installer.log("Repair failed: \(error)") }
        Update.tidyUp()
        if isInWrongPlace { askToMove() }
        else if !Places.isInstalled || Places.isNewer(Places.ownVersion, than: Places.installedVersion) { welcome() }
        else { start() }
    }

    /// Someone opened it again, from Applications or the Dock.
    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        if let window, window.isVisible { window.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true) } else { open() }
        return false
    }

    func applicationWillTerminate(_ notification: Notification) { endServer() }

    // --- The menu ---

    private func makeMenu() {
        let picture = Bundle.main.image(forResource: "menubar.png")
        picture?.size = NSSize(width: 22, height: 18)
        picture?.isTemplate = true
        icon.button?.image = picture
        icon.button?.setAccessibilityLabel("Hemline")
        let menu = NSMenu()
        menu.delegate = self
        menu.autoenablesItems = false
        func add(_ title: String, _ action: Selector, _ key: String = "") -> NSMenuItem {
            let item = menu.addItem(withTitle: title, action: action, keyEquivalent: key)
            item.target = self
            return item
        }
        _ = add("Open Hemline", #selector(open))
        menu.addItem(.separator())
        phones = add("Use It on My Phone", #selector(switchPhones))
        login = add("Open at Login", #selector(switchLogin))
        _ = add("I Forgot the Password…", #selector(removePassword))
        menu.addItem(.separator())
        _ = add("Remove Hemline…", #selector(askToRemove))
        _ = add("Close Hemline", #selector(quit), "q")
        icon.menu = menu
    }

    func menuNeedsUpdate(_ menu: NSMenu) {
        phones.state = Places.phones ? .on : .off
        login.state = SMAppService.mainApp.status == .enabled ? .on : .off
        let busy = server == nil || update != nil
        for item in menu.items where item.action != #selector(open) && item.action != #selector(quit) && item.action != #selector(switchLogin) { item.isEnabled = !busy }
    }

    // --- Setting it up ---

    /// Opened from the downloaded disk image, or by macOS from a hidden copy. It would lose its way there.
    private var isInWrongPlace: Bool {
        let path = Bundle.main.bundlePath
        return path.hasPrefix("/Volumes/") || path.contains("/AppTranslocation/")
    }

    private func newWindow(_ title: String) -> BrandWindow {
        window?.closed = {}
        window?.close()
        let made = BrandWindow(title)
        window = made
        return made
    }

    private func askToMove() {
        let window = newWindow("Hemline")
        window.closed = quit
        window.show(Look.title("One step first"), Look.text("Drag Hemline to your Applications folder, then open it there."),
                    Look.row(ActionButton("Show Applications", primary: true) { NSWorkspace.shared.open(URL(fileURLWithPath: "/Applications")); self.quit() }))
    }

    private func welcome() {
        let window = newWindow("Hemline"), isUpdate = Places.isInstalled
        window.closed = quit
        if isUpdate { install(in: window, isUpdate: true); return }
        let choice = NSButton(checkboxWithTitle: "I want to use it on my phone too", target: nil, action: nil)
        choice.font = .systemFont(ofSize: 14)
        choice.state = Places.phones ? .on : .off
        window.show(Look.title("Welcome to Hemline"), Look.text("Your closet, a daily stylist and virtual try-on, on your own Mac. It's free, and there's no account to make."), choice,
                    ActionButton("Install", primary: true) { Places.phones = choice.state == .on; self.install(in: window, isUpdate: false) },
                    Look.small("This downloads about 700 MB, which takes 5 to 10 minutes on most connections."))
    }

    private func install(in window: BrandWindow, isUpdate: Bool) {
        let step = Look.text("Getting ready"), bar = Bar(), installer = Installer(Places.ownPackage)
        var shown = 0.0, now = 0.0, next = 0.0, closing = false
        window.show(Look.title(isUpdate ? "Updating Hemline" : "Installing Hemline"), step, bar, Look.small("You can keep using your Mac in the meantime."), ActionButton("Cancel") { window.performClose(nil) })
        let clock = Timer.scheduledTimer(withTimeInterval: 0.1, repeats: true) { _ in
            // Some steps don't say how far they are. Then the bar creeps on, so nobody thinks it hangs.
            shown = max(shown, now)
            shown += max(0, next - shown) * 0.002
            bar.value = shown
        }
        window.mayClose = { // closes by itself once the step has stopped
            closing = true
            installer.stopped = true
            step.stringValue = "Stopping"
            return false
        }
        installer.progress = { text, from, to in
            DispatchQueue.main.async {
                if let text, !closing { step.stringValue = text }
                now = from
                next = to
            }
        }
        DispatchQueue.global(qos: .userInitiated).async {
            var failure: Error?
            do { try installer.run() } catch { failure = error; Installer.log("Failed: \(error)") }
            DispatchQueue.main.async {
                clock.invalidate()
                window.mayClose = { true }
                if closing || failure is Cancelled { window.close(); return }
                if let failure {
                    window.show(Look.title("That didn't work"), Look.text(Installer.explain(failure)),
                                Look.row(ActionButton("Try again", primary: true) { self.install(in: window, isUpdate: isUpdate) }, ActionButton("Show details") { NSWorkspace.shared.open(Places.setupLog) }))
                    return
                }
                window.closed = {}
                if isUpdate { self.wanted = true; self.start(); return }
                window.closed = { self.wanted = false; self.start() }
                window.show(Look.title("Hemline is ready"), Look.text("It opens in your browser. You can open or close it with the hanger icon in the menu bar at the top of the screen.\n\nNext time, open Hemline from your Applications folder."),
                            ActionButton("Open Hemline", primary: true) { window.closed = {}; self.wanted = true; self.start() })
            }
        }
    }

    // --- The app ---

    private func start() {
        ready = false
        problem = ""
        if wanted { note() }
        try? Files.folder(Places.data)
        let old = Places.data.appendingPathComponent("hemline.old.log")
        if Files.exists(Places.log) { try? Files.clear(old); try? Files.all.moveItem(at: Places.log, to: old) }
        try? Data().write(to: Places.log)
        let log = try? FileHandle(forWritingTo: Places.log)
        self.log = log
        let process = Process()
        let lines = Lines { line in
            try? log?.write(contentsOf: Data((line + "\n").utf8))
            DispatchQueue.main.async {
                guard process === self.server else { return }
                if line == "Hemline is running." { self.isReady() }
                else if line.hasPrefix("Hemline is already running") { self.problem = "Another copy of Hemline is open on this Mac. Close that one first." }
                else if line.hasPrefix("Port ") { self.problem = "Another program is using the same address as Hemline on this Mac. Restart the Mac, then open Hemline before anything else." }
            }
        }
        process.executableURL = Places.node
        process.arguments = [Places.starter.path, "--no-open"]
        process.environment = Places.environment
        process.currentDirectoryURL = Places.app
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = lines.pipe
        process.standardError = lines.pipe
        process.terminationHandler = { ended in
            lines.finish()
            DispatchQueue.main.async { if ended === self.server { self.hasStopped() } }
        }
        server = process
        do { try process.run() } catch {
            try? log?.write(contentsOf: Data("Node.js didn't start: \(error)\n".utf8))
            DispatchQueue.main.async { if process === self.server { self.hasStopped() } }
        }
    }

    private func isReady() {
        ready = true
        trial?(true)
        if let window { window.closed = {}; window.close(); self.window = nil }
        if wanted { open() }
    }

    /// It ended without being asked to.
    private func hasStopped() {
        endServer()
        if let trial { trial(false); return }
        let window = newWindow("Hemline")
        let message = problem != "" ? problem : ready ? "Hemline stopped. Your clothes and photos are safe." : "Hemline couldn't start. Restarting the Mac often helps."
        window.closed = quit
        window.show(Look.title(ready ? "Hemline stopped" : "Hemline didn't open"), Look.text(message),
                    Look.row(ActionButton("Try again", primary: true) { window.closed = {}; self.wanted = true; self.start() }, ActionButton("Show details") { NSWorkspace.shared.open(Places.log) }))
    }

    /// Waits until it's gone, because the next start uses the same addresses.
    private func endServer() {
        let old = server
        server = nil
        if let old, old.isRunning {
            old.terminate() // scripts/run.mjs then ends the rest
            let end = Date().addingTimeInterval(8)
            while old.isRunning && Date() < end { Thread.sleep(forTimeInterval: 0.02) }
            if old.isRunning { kill(old.processIdentifier, SIGKILL) }
        }
        try? log?.close()
        log = nil
    }

    private func note() {
        let window = newWindow("Hemline")
        window.show(Look.title("Opening Hemline"), Look.text("The first time takes a little longer."))
    }

    @objc private func open() {
        wanted = true
        if ready && server != nil { NSWorkspace.shared.open(URL(string: "http://localhost:\(Hemline.port)")!) }
        else if server != nil && window == nil { note() }
        else if let window { window.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true) }
    }

    /// backend/app/updates.py has fetched and checked the app files of a new version.
    private func startUpdate() {
        guard update == nil, server != nil, Files.exists(Update.package) else { return }
        let installer = Installer(Update.package)
        installer.closeApp = { DispatchQueue.main.sync { self.endServer() } }
        installer.startApp = tryNewVersion
        update = installer
        DispatchQueue.global(qos: .userInitiated).async {
            Update.run(installer)
            DispatchQueue.main.async {
                self.update = nil
                if self.leaving { self.quit() } else if self.server == nil { self.wanted = false; self.start() } // the version from before
            }
        }
    }

    /// From a thread of its own. False when the new version doesn't work within three minutes.
    private func tryNewVersion() -> Bool {
        let heard = DispatchSemaphore(value: 0)
        var works = false
        DispatchQueue.main.sync {
            wanted = false // the page that asked for it comes back by itself
            trial = { good in self.trial = nil; works = good; heard.signal() }
            start()
        }
        _ = heard.wait(timeout: .now() + 180)
        DispatchQueue.main.sync { trial = nil }
        return works
    }

    @objc private func quit() {
        if let update { update.stopped = true; leaving = true; return } // closes once the step has stopped
        NSApp.terminate(nil)
    }

    // --- Choices ---

    @objc private func switchPhones() { setPhones(!Places.phones) }

    private func setPhones(_ on: Bool) {
        guard update == nil, on != Places.phones else { return }
        Places.phones = on
        wanted = false // the page that asked for it comes back by itself
        endServer()
        start()
    }

    @objc private func switchLogin() {
        do {
            if SMAppService.mainApp.status == .enabled { try SMAppService.mainApp.unregister() } else { try SMAppService.mainApp.register() }
        } catch {
            Installer.log("Open at login: \(error)")
            SMAppService.openSystemSettingsLoginItems()
        }
    }

    private func ask(_ title: String, _ text: String, _ buttons: [String]) -> Int {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = text
        buttons.forEach { alert.addButton(withTitle: $0) }
        NSApp.activate(ignoringOtherApps: true)
        return alert.runModal().rawValue - NSApplication.ModalResponse.alertFirstButtonReturn.rawValue
    }

    @objc private func removePassword() {
        guard update == nil, ask("Remove the password?", "This removes the password everyone uses to open Hemline. You'll keep your clothes and photos. You can set a new password in the app, under You.", ["Remove Password", "Cancel"]) == 0 else { return }
        endServer()
        let worked = Commands.run(Places.python.path, ["-m", "app.access"], seconds: 60, folder: Places.app.appendingPathComponent("backend")) == 0
        wanted = true
        start()
        if !worked { _ = ask("The password couldn't be removed", "Restart the Mac and try again.", ["OK"]) }
    }

    @objc private func askToRemove() {
        guard update == nil else { return }
        let answer = ask("Remove Hemline from this Mac?", "You can keep your clothes and photos here, in case you install Hemline again.", ["Remove, Keep My Clothes", "Cancel", "Remove Everything"])
        if answer == 1 { return }
        if answer == 2, ask("Delete everyone's clothes too?", "This deletes the clothes, photos and looks of everyone who uses this Hemline. It can't be undone.", ["Cancel", "Delete Everything"]) != 1 { return }
        endServer()
        Removal.run(everything: answer == 2)
        NSWorkspace.shared.recycle([Bundle.main.bundleURL]) { _, _ in DispatchQueue.main.async { NSApp.terminate(nil) } }
    }
}

enum Removal {
    static func run(everything: Bool) {
        try? SMAppService.mainApp.unregister()
        try? Files.clear(Places.program)
        var names = ["downloads", "update"]
        // Only what the app made itself, by name.
        if everything { names += ["data", "storage", "hemline.log", "hemline.old.log", "setup.log", "update.txt"] }
        for name in names { try? Files.clear(Places.data.appendingPathComponent(name)) }
        if everything {
            UserDefaults.standard.removePersistentDomain(forName: Hemline.id)
            rmdir(Places.data.path) // these only go if they're empty
            try? Files.clear(Places.lock)
            rmdir(Places.root.path)
        }
    }
}
