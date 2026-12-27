// Hemline for Mac: where everything is kept, running other programs, and the look of the few windows outside the app.
import AppKit

enum Hemline {
    /// Updates from inside the app bring new app files, and this program stays the same. Raise this when they can't do
    /// without a newer one of these: everyone is then asked to download the setup file once more. See docs/developers.md.
    static let edition = 1
    static let port = 3000, apiPort = 8765
    static let id = Bundle.main.bundleIdentifier ?? "io.github.jb123456789012.hemline"
}

/// A message for the person at the Mac. The log has the rest.
struct PlainError: Error { let message: String }
struct Cancelled: Error {}

/// The clothes stay out of the program's folder, so an update never touches them.
enum Places {
    static let root = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Hemline")
    static let program = root.appendingPathComponent("Program")
    static let data = root.appendingPathComponent("Wardrobe")
    static let app = program.appendingPathComponent("app")
    static let node = program.appendingPathComponent("node/bin/node")
    static let python = program.appendingPathComponent("python/bin/python3")
    static let starter = app.appendingPathComponent("scripts/run.mjs")
    static let log = data.appendingPathComponent("hemline.log")
    static let setupLog = data.appendingPathComponent("setup.log")
    static let lock = root.appendingPathComponent("running.lock")
    static var isInstalled: Bool { [node, python, starter].allSatisfy { FileManager.default.fileExists(atPath: $0.path) } }

    /// The app files inside this program, for the first install.
    static var ownPackage: URL { Bundle.main.url(forResource: "app", withExtension: "zip")! }
    static var ownVersion: String { Bundle.main.infoDictionary?["CFBundleShortVersionString"] as? String ?? "" }

    /// The version of the app on this Mac, which can be newer than this program.
    static var installedVersion: String { version(in: app) }

    static func version(in app: URL) -> String {
        guard let file = try? Data(contentsOf: app.appendingPathComponent("frontend/src/lib/releases.json")),
              let releases = try? JSONSerialization.jsonObject(with: file) as? [[String: Any]] else { return "" }
        return releases.first?["version"] as? String ?? ""
    }

    static func isNewer(_ version: String, than other: String) -> Bool {
        version.compare(other, options: .numeric) == .orderedDescending
    }

    /// Whether other devices may open the app.
    static var phones: Bool {
        get { UserDefaults.standard.object(forKey: "phones") as? Bool ?? true }
        set { UserDefaults.standard.set(newValue, forKey: "phones"); UserDefaults.standard.synchronize() }
    }

    /// How the app finds its parts and its data. scripts/run.mjs and backend/app read these. Another Python or Node.js on
    /// this Mac must not get mixed up with the app's own.
    static var environment: [String: String] {
        var all = ProcessInfo.processInfo.environment.filter { name, _ in
            !["PYTHON", "NODE_", "DYLD_", "__PYVENV", "VIRTUAL_ENV"].contains { name.hasPrefix($0) }
        }
        all["PYTHONUTF8"] = "1"
        all["PYTHONNOUSERSITE"] = "1"
        all["WARDROBE_ROOT"] = data.path
        all["HEMLINE_PYTHON"] = python.path
        all["HEMLINE_SETUP"] = Bundle.main.executablePath
        all["HEMLINE_PORT"] = String(Hemline.port)
        all["HEMLINE_API_PORT"] = String(Hemline.apiPort)
        all["HEMLINE_EDITION"] = String(Hemline.edition)
        all["HEMLINE_LOCAL"] = phones ? "0" : "1"
        all["HEMLINE_REMOVER"] = "1" // this program knows "--remove"
        return all
    }
}

/// Makes sure that one copy runs at a time, and passes wishes on to it.
enum Running {
    private static var held: Int32 = -1

    /// False when another copy already runs.
    static func begin() -> Bool {
        try? FileManager.default.createDirectory(at: Places.root, withIntermediateDirectories: true)
        let file = open(Places.lock.path, O_CREAT | O_RDWR | O_CLOEXEC, 0o600)
        guard file >= 0 else { return true }
        if flock(file, LOCK_EX | LOCK_NB) != 0 { close(file); return false }
        held = file
        return true
    }

    static func end() {
        if held >= 0 { close(held) }
        held = -1
    }

    static func name(_ wish: String) -> Notification.Name { Notification.Name("\(Hemline.id).\(wish)") }

    static func ask(_ wish: String) {
        DistributedNotificationCenter.default().postNotificationName(name(wish), object: nil, userInfo: nil, deliverImmediately: true)
    }

    /// Asks a running Hemline to close and waits until it has. False: it didn't, within half a minute.
    static func close() -> Bool {
        for _ in 0..<150 {
            if begin() { end(); return true }
            ask("quit") // every time, because one that's just starting doesn't listen yet
            Thread.sleep(forTimeInterval: 0.2)
        }
        return false
    }

    private static func close(_ file: Int32) { Darwin.close(file) }
}

/// Hands over what a program says, line by line.
final class Lines {
    let pipe = Pipe()
    private var rest = Data()
    private let ended = DispatchSemaphore(value: 0)

    init(_ said: @escaping (String) -> Void) {
        pipe.fileHandleForReading.readabilityHandler = { [self] handle in
            let new = handle.availableData
            if new.isEmpty {
                handle.readabilityHandler = nil
                if !rest.isEmpty { said(String(decoding: rest, as: UTF8.self)) }
                ended.signal()
                return
            }
            rest.append(new)
            while let end = rest.firstIndex(of: 10) {
                said(String(decoding: rest[rest.startIndex..<end], as: UTF8.self))
                rest = Data(rest[(end + 1)...])
            }
        }
    }

    /// For the last lines, after the program ended.
    func finish() { _ = ended.wait(timeout: .now() + 2) }
}

enum Commands {
    /// Runs a program and waits for it. Nil: it took too long, was stopped or couldn't start.
    @discardableResult
    static func run(_ program: String, _ arguments: [String], seconds: Double, folder: URL? = nil, stop: () -> Bool = { false }, said: @escaping (String) -> Void = { _ in }) -> Int32? {
        let process = Process(), lines = Lines(said)
        process.executableURL = URL(fileURLWithPath: program)
        process.arguments = arguments
        process.environment = Places.environment
        process.currentDirectoryURL = folder
        process.standardInput = FileHandle.nullDevice
        process.standardOutput = lines.pipe
        process.standardError = lines.pipe
        do { try process.run() } catch { said("\(program) didn't start: \(error)"); return nil }
        let end = Date().addingTimeInterval(seconds)
        while process.isRunning {
            if Date() > end || stop() {
                process.terminate()
                Thread.sleep(forTimeInterval: 1)
                if process.isRunning { kill(process.processIdentifier, SIGKILL) }
                return nil
            }
            Thread.sleep(forTimeInterval: 0.05)
        }
        lines.finish()
        return process.terminationStatus
    }
}

enum Look {
    static let accent = NSColor(srgbRed: 0x5c / 255, green: 0x12 / 255, blue: 0x26 / 255, alpha: 1)
    static let ink = NSColor(srgbRed: 0x26 / 255, green: 0x0d / 255, blue: 0x13 / 255, alpha: 1)
    static let muted = NSColor(srgbRed: 0x70 / 255, green: 0x5a / 255, blue: 0x5e / 255, alpha: 1)
    static let width: CGFloat = 350

    static func text(_ text: String, size: CGFloat = 14, color: NSColor = ink) -> NSTextField {
        let label = NSTextField(wrappingLabelWithString: text)
        label.font = .systemFont(ofSize: size)
        label.textColor = color
        label.isSelectable = false
        label.preferredMaxLayoutWidth = width
        label.widthAnchor.constraint(lessThanOrEqualToConstant: width).isActive = true
        return label
    }

    static func small(_ words: String) -> NSTextField { text(words, size: 12, color: muted) }

    /// A choice with an explanation under it.
    static func option(_ button: NSButton, _ words: String) -> NSStackView {
        let label = small(words)
        label.preferredMaxLayoutWidth = width - 20
        let indented = NSStackView(views: [label])
        indented.edgeInsets = NSEdgeInsets(top: 0, left: 20, bottom: 0, right: 0)
        let column = NSStackView(views: [button, indented])
        column.orientation = .vertical
        column.alignment = .leading
        column.spacing = 4
        return column
    }

    static func title(_ words: String) -> NSTextField {
        let label = text(words)
        label.font = NSFont(name: "Georgia", size: 27) ?? .systemFont(ofSize: 27)
        return label
    }

    static func row(_ views: NSView...) -> NSStackView {
        let row = NSStackView(views: views)
        row.spacing = 10
        return row
    }
}

final class ActionButton: NSButton {
    private let press: () -> Void

    init(_ title: String, primary: Bool = false, _ press: @escaping () -> Void) {
        self.press = press
        super.init(frame: .zero)
        self.title = title
        bezelStyle = .rounded
        controlSize = .large
        font = .systemFont(ofSize: 14, weight: .medium)
        target = self
        action = #selector(pressed)
        if primary {
            keyEquivalent = "\r"
            bezelColor = Look.accent
        }
    }

    required init?(coder: NSCoder) { fatalError() }
    @objc private func pressed() { press() }
}

/// Round buttons, of which one is chosen.
final class Choice: NSObject {
    private(set) var buttons: [NSButton] = []
    var selected: Int { buttons.firstIndex { $0.state == .on } ?? 0 }

    init(_ titles: [String], selected: Int) {
        super.init()
        for (index, title) in titles.enumerated() {
            let button = NSButton(radioButtonWithTitle: title, target: self, action: #selector(choose))
            button.font = .systemFont(ofSize: 14, weight: .medium)
            button.state = index == selected ? .on : .off
            buttons.append(button)
        }
    }

    @objc private func choose(_ chosen: NSButton) { for button in buttons { button.state = button === chosen ? .on : .off } }
}

final class Bar: NSView {
    var value = 0.0 { didSet { needsDisplay = true; setAccessibilityValue(value) } }

    init() {
        super.init(frame: .zero)
        widthAnchor.constraint(equalToConstant: Look.width).isActive = true
        heightAnchor.constraint(equalToConstant: 6).isActive = true
        setAccessibilityElement(true)
        setAccessibilityRole(.progressIndicator)
        setAccessibilityLabel("Progress")
    }

    required init?(coder: NSCoder) { fatalError() }

    override func draw(_ dirtyRect: NSRect) {
        NSColor(srgbRed: 0xec / 255, green: 0xe4 / 255, blue: 0xe4 / 255, alpha: 1).setFill()
        NSBezierPath(roundedRect: bounds, xRadius: 3, yRadius: 3).fill()
        Look.accent.setFill()
        var part = bounds
        part.size.width *= min(1, max(0, value))
        NSBezierPath(roundedRect: part, xRadius: 3, yRadius: 3).fill()
    }
}

/// A window with the brand on the left and one thing to read or do on the right.
class BrandWindow: NSWindow, NSWindowDelegate {
    private let page = NSStackView()
    var closed: () -> Void = {}
    var mayClose: () -> Bool = { true }

    init(_ title: String) {
        super.init(contentRect: NSRect(x: 0, y: 0, width: 660, height: 400), styleMask: [.titled, .closable, .miniaturizable], backing: .buffered, defer: false)
        self.title = title
        isReleasedWhenClosed = false
        appearance = NSAppearance(named: .aqua) // the colors are the brand's, also in dark mode
        backgroundColor = .white
        delegate = self
        let content = NSView(), art = NSImageView()
        art.image = Bundle.main.image(forResource: "art.png")
        art.imageScaling = .scaleAxesIndependently
        art.setAccessibilityLabel("Hemline")
        page.orientation = .vertical
        page.alignment = .leading
        page.spacing = 16
        for view in [art, page] {
            view.translatesAutoresizingMaskIntoConstraints = false
            content.addSubview(view)
        }
        NSLayoutConstraint.activate([
            content.widthAnchor.constraint(equalToConstant: 660), content.heightAnchor.constraint(equalToConstant: 400),
            art.leadingAnchor.constraint(equalTo: content.leadingAnchor), art.topAnchor.constraint(equalTo: content.topAnchor),
            art.widthAnchor.constraint(equalToConstant: 240), art.heightAnchor.constraint(equalToConstant: 400),
            page.leadingAnchor.constraint(equalTo: art.trailingAnchor, constant: 34), page.topAnchor.constraint(equalTo: content.topAnchor, constant: 46),
        ])
        contentView = content
        center()
    }

    func show(_ views: NSView...) {
        page.arrangedSubviews.forEach { $0.removeFromSuperview() }
        views.forEach(page.addArrangedSubview)
        NSApp.activate(ignoringOtherApps: true)
        makeKeyAndOrderFront(nil)
    }

    func windowShouldClose(_ sender: NSWindow) -> Bool { mayClose() }
    func windowWillClose(_ notification: Notification) { closed() }
}
