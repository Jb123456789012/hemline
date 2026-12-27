// Runs the app without a window of its own. The hanger in the menu bar opens and closes it.
import AppKit
import ServiceManagement

final class App: NSObject, NSApplicationDelegate, NSMenuDelegate {
    private let icon = NSStatusBar.system.statusItem(withLength: NSStatusItem.variableLength)
    private var phones: NSMenuItem!, login: NSMenuItem!
    private var activity: NSObjectProtocol?
    private var server: Process?, log: FileHandle?, window: BrandWindow?
    private var problem = "", ready = false, wanted: Bool, leaving = false
    private var installing = false, removing: Bool
    private var update: Installer?
    private var trial: ((Bool) -> Void)? // hears whether a new version works

    init(open: Bool, removing: Bool = false) { wanted = open; self.removing = removing }

    func applicationDidFinishLaunching(_ notification: Notification) {
        if let event = NSAppleEventManager.shared().currentAppleEvent, event.paramDescriptor(forKeyword: keyAEPropData)?.enumCodeValue == keyAELaunchedAsLogInItem { wanted = false }
        activity = ProcessInfo.processInfo.beginActivity(options: .userInitiatedAllowingIdleSystemSleep, reason: "Phones can open Hemline")
        makeMenu()
        for (name, action) in [("open", open), ("phones", { self.setPhones(true) }), ("update", startUpdate), ("remove", askToRemove), ("quit", quit)] as [(String, () -> Void)] {
            DistributedNotificationCenter.default().addObserver(forName: Running.name(name), object: nil, queue: .main) { _ in action() }
        }
        if removing { removing = false; askToRemove(); return }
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
        let busy = server == nil || update != nil || removing
        for item in menu.items where item.action != #selector(open) && item.action != #selector(quit) && item.action != #selector(switchLogin) && item.action != #selector(askToRemove) { item.isEnabled = !busy }
        menu.items.first { $0.action == #selector(askToRemove) }?.isEnabled = update == nil && !installing // also when it doesn't start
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
        let show = ActionButton("Show Applications", primary: true) { NSWorkspace.shared.open(URL(fileURLWithPath: "/Applications")); self.quit() }
        // For someone who put the app in the Trash by hand, which leaves everything it installed behind.
        let remove = ActionButton("Remove Hemline") { window.closed = {}; self.askToRemove() }
        window.show(Look.title("One step first"), Look.text("Drag Hemline to your Applications folder, then open it there."), Removal.isNeeded ? Look.row(show, remove) : Look.row(show))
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
        installing = true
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
                self.installing = false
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
        if removing { return } // that window stays in front
        if let window { window.closed = {}; window.close(); self.window = nil }
        if wanted { open() }
    }

    /// It ended without being asked to.
    private func hasStopped() {
        endServer()
        if let trial { trial(false); return }
        removing = false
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
        guard update == nil, !removing, server != nil, Files.exists(Update.package) else { return }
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
        guard update == nil, !removing, on != Places.phones else { return }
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

    // --- Taking it off the Mac again ---

    @objc private func askToRemove() {
        guard update == nil, !installing else { return }
        if let window, window.isVisible, removing { window.makeKeyAndOrderFront(nil); NSApp.activate(ignoringOtherApps: true); return }
        removing = true
        let window = newWindow("Remove Hemline")
        // Whoever changes their mind gets Hemline back as it was. Without it, there's nothing to go back to.
        window.closed = { self.removing = false; if self.server == nil { self.quit() } }
        if Removal.hasClothes { chooseWhatToKeep(in: window, delete: false) }
        else {
            window.show(Look.title("Remove Hemline"), Look.text("This takes Hemline off this Mac."),
                        Look.row(ActionButton("Remove Hemline", primary: true) { self.remove(in: window, clothes: true, had: false) }, ActionButton("Cancel") { window.close() }))
        }
    }

    private func chooseWhatToKeep(in window: BrandWindow, delete: Bool) {
        let choice = Choice(["Keep my clothes and photos", "Delete them too"], selected: delete ? 1 : 0)
        window.show(Look.title("Remove Hemline"), Look.text("What should happen to your clothes and photos?"),
                    Look.option(choice.buttons[0], "They'll stay on this Mac. You'll see them again if you reinstall Hemline."),
                    Look.option(choice.buttons[1], "This includes everyone who uses Hemline on this Mac."),
                    Look.row(ActionButton("Remove Hemline", primary: true) {
                        if choice.selected == 1 { self.confirmDeleting(in: window) } else { self.remove(in: window, clothes: false, had: true) }
                    }, ActionButton("Cancel") { window.close() }))
    }

    /// One more question before anything is gone for good.
    private func confirmDeleting(in window: BrandWindow) {
        let told = Look.small("The copy is one file. You can restore it in Hemline later.")
        let back = ActionButton("Go back", primary: true) { self.chooseWhatToKeep(in: window, delete: true) }
        let all = ActionButton("Delete everything") { self.remove(in: window, clothes: true, had: true) }
        var save: ActionButton!
        save = ActionButton("Save a copy first") {
            let panel = NSSavePanel()
            panel.nameFieldStringValue = "Hemline backup \(ISO8601DateFormatter.string(from: Date(), timeZone: .current, formatOptions: .withFullDate)).zip"
            panel.directoryURL = Files.all.urls(for: .documentDirectory, in: .userDomainMask).first
            guard panel.runModal() == .OK, let file = panel.url else { return }
            if file.path.hasPrefix(Places.root.path + "/") { told.stringValue = "That folder will be deleted too. Choose another one, such as Documents."; return }
            told.stringValue = "Saving. This can take a few minutes."
            let buttons = [back, all, save!]
            buttons.forEach { $0.isEnabled = false }
            window.mayClose = { false }
            DispatchQueue.global(qos: .userInitiated).async {
                let saved = Removal.ask(["backup", file.path], seconds: 3600)
                DispatchQueue.main.async {
                    window.mayClose = { true }
                    buttons.forEach { $0.isEnabled = true }
                    told.stringValue = saved ? "Saved as \(file.lastPathComponent)." : "The copy couldn't be saved. Your clothes and photos are still here. Try another folder or drive."
                }
            }
        }
        save.isEnabled = Files.exists(Places.python)
        window.show(Look.title("Delete everything?"), Look.text("This deletes everyone's clothes, photos and outfits from this Mac. This can't be undone."), save, told, Look.row(back, all))
    }

    private func remove(in window: BrandWindow, clothes: Bool, had: Bool) {
        window.show(Look.title("Removing Hemline"), Look.text("This can take a few minutes."))
        window.mayClose = { false }
        DispatchQueue.global(qos: .userInitiated).async {
            Removal.beforeClosing()
            DispatchQueue.main.sync { self.endServer() }
            var failure: Error?
            do { try Removal.run(clothes: clothes) } catch { failure = error; Installer.log("Removing failed: \(error)") }
            DispatchQueue.main.async {
                window.mayClose = { true }
                window.closed = self.quit
                if failure != nil {
                    window.show(Look.title("Some files couldn't be removed"), Look.text("Your Mac is still using one of Hemline's files. Try again. If that doesn't work, restart the Mac first."),
                                Look.row(ActionButton("Try again", primary: true) { self.remove(in: window, clothes: clothes, had: had) }, ActionButton("Close") { window.close() }))
                    return
                }
                Removal.throwAwayApp { gone in self.removed(in: window, clothes: clothes, had: had, gone: gone) }
            }
        }
    }

    private func removed(in window: BrandWindow, clothes: Bool, had: Bool, gone: Bool) {
        let text = !clothes ? "Your clothes and photos are still on this Mac. You'll see them again if you reinstall Hemline."
            : had ? "Thanks for trying it. Your clothes and photos have been deleted too. If you saved a copy, it's still where you put it." : "Thanks for trying it."
        let last = Look.small((gone ? "" : "There's one more step: drag Hemline from Applications to the Trash.\n\n") + "If you added Hemline to your phone, delete its icon there.")
        let close = ActionButton("Close", primary: true) { window.close() }
        let buttons = clothes ? Look.row(close) : Look.row(close, ActionButton("Show folder") { NSWorkspace.shared.open(Places.data) })
        window.show(Look.title("Hemline has been removed"), Look.text(text), last, buttons)
    }
}
