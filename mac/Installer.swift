// Gets what the app needs and puts it in place, at the first start and for every update. Nothing here needs an administrator.
import CryptoKit
import Foundation

struct Download {
    let name, label, checksum: String
    let address: URL
    let size: Int64

    static func list(_ text: String) -> [String: Download] {
        var all: [String: Download] = [:]
        for line in text.split(separator: "\n") where !line.hasPrefix("#") {
            let p = line.split(separator: "|").map { $0.trimmingCharacters(in: .whitespaces) }
            guard p.count == 5, let address = URL(string: p[2]), let size = Int64(p[3]) else { continue }
            all[p[0]] = Download(name: p[0], label: p[1], checksum: p[4], address: address, size: size)
        }
        return all
    }

    func isRight(_ file: URL) -> Bool {
        guard Files.size(file) == size, let handle = try? FileHandle(forReadingFrom: file) else { return false }
        defer { try? handle.close() }
        var hash = SHA256()
        while let block = try? handle.read(upToCount: 1 << 20), !block.isEmpty { hash.update(data: block) }
        return "sha256:" + hash.finalize().map { String(format: "%02x", $0) }.joined() == checksum
    }
}

enum Files {
    static let all = FileManager.default
    static func exists(_ url: URL) -> Bool { all.fileExists(atPath: url.path) }
    static func size(_ url: URL) -> Int64 { ((try? all.attributesOfItem(atPath: url.path))?[.size] as? Int64) ?? -1 }
    static func clear(_ url: URL) throws { if exists(url) { try all.removeItem(at: url) } }
    static func folder(_ url: URL) throws { try all.createDirectory(at: url, withIntermediateDirectories: true) }
    static func text(_ url: URL) -> String { (try? String(contentsOf: url, encoding: .utf8)) ?? "" }
    static func write(_ text: String, _ url: URL) throws { try text.write(to: url, atomically: true, encoding: .utf8) }
}

/// Fetches one file, and carries on where an earlier try stopped.
final class Fetcher: NSObject, URLSessionDataDelegate {
    private let part: URL, wanted: Int64
    private let progress: (Int64) -> Void, stopped: () -> Bool
    private let ended = DispatchSemaphore(value: 0)
    private var file: FileHandle?, have: Int64 = 0, problem: Error?

    private init(_ part: URL, _ wanted: Int64, _ progress: @escaping (Int64) -> Void, _ stopped: @escaping () -> Bool) {
        (self.part, self.wanted, self.progress, self.stopped) = (part, wanted, progress, stopped)
    }

    static func fetch(_ download: Download, to part: URL, stopped: @escaping () -> Bool, progress: @escaping (Int64) -> Void) throws {
        let fetcher = Fetcher(part, download.size, progress, stopped)
        fetcher.have = max(0, Files.size(part))
        if fetcher.have == download.size { return }
        if fetcher.have > download.size { try Files.clear(part); fetcher.have = 0 }
        let settings = URLSessionConfiguration.ephemeral
        settings.timeoutIntervalForRequest = 30
        let session = URLSession(configuration: settings, delegate: fetcher, delegateQueue: nil)
        var request = URLRequest(url: download.address)
        request.setValue("Hemline-Setup", forHTTPHeaderField: "User-Agent")
        if fetcher.have > 0 { request.setValue("bytes=\(fetcher.have)-", forHTTPHeaderField: "Range") }
        let task = session.dataTask(with: request)
        task.resume()
        while fetcher.ended.wait(timeout: .now() + 0.2) == .timedOut { if stopped() { task.cancel() } }
        session.finishTasksAndInvalidate()
        if stopped() { throw Cancelled() }
        if let problem = fetcher.problem { throw problem }
        if fetcher.have != download.size { throw URLError(.networkConnectionLost) }
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse, completionHandler: @escaping (URLSession.ResponseDisposition) -> Void) {
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        do {
            guard status == 200 || status == 206 else { throw URLError(.badServerResponse) }
            if status == 200 { have = 0; try Data().write(to: part) }
            file = try FileHandle(forWritingTo: part)
            try file?.seekToEnd()
            completionHandler(.allow)
        } catch {
            problem = error
            completionHandler(.cancel)
        }
    }

    func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive data: Data) {
        do {
            try file?.write(contentsOf: data)
            have += Int64(data.count)
            progress(have)
            if have > wanted { dataTask.cancel() }
        } catch {
            problem = error
            dataTask.cancel()
        }
    }

    func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
        try? file?.close()
        problem = problem ?? error
        ended.signal()
    }
}

/// The work itself, without a window. Every step can be stopped and tried again.
final class Installer {
    private static let folders = ["node", "python", "app"]
    private let packages: Int64 = 150_000_000, unpacking: Int64 = 30_000_000, checking: Int64 = 30_000_000 // progress is counted in bytes
    private let package: URL
    private var downloads: [String: Download] = [:]
    private var total: Int64 = 1, done: Int64 = 0

    private let guarded = NSLock()
    private var isStopped = false
    var stopped: Bool {
        get { guarded.lock(); defer { guarded.unlock() }; return isStopped }
        set { guarded.lock(); isStopped = newValue; guarded.unlock() }
    }

    /// What's happening, how far it is, and how far this step goes.
    var progress: (String?, Double, Double) -> Void = { _, _, _ in }
    /// Closes the running app, right before the new version is put in place.
    var closeApp: () -> Void = {}
    /// Starts the new version and says whether it works. If it doesn't, the old one comes back.
    var startApp: (() -> Bool)?

    init(_ package: URL) { self.package = package }

    private func at(_ name: String) -> URL { Places.program.appendingPathComponent(name) }
    private var fetched: URL { Places.data.appendingPathComponent("downloads") }
    private var model: URL { Places.data.appendingPathComponent("data/models/ben3/ben3.onnx") }

    func run() throws {
        try Files.folder(fetched)
        try Files.folder(Places.program)
        try Files.clear(at("app.new"))
        try unpack("/usr/bin/ditto", ["-x", "-k", package.path, at("app.new").path])
        let version = Places.version(in: at("app.new"))
        Installer.log("Hemline \(version), macOS \(ProcessInfo.processInfo.operatingSystemVersionString), to \(Places.program.path)")
        downloads = Download.list(Files.text(at("app.new/downloads.txt")))
        guard let nodeFile = downloads["node"], let pythonFile = downloads["python"], let modelFile = downloads["model"] else {
            throw PlainError(message: "This copy of Hemline is damaged. Download it again.")
        }

        let packageList = stamp(pythonFile)
        let node = Files.text(at("node/installed.txt")) != nodeFile.checksum
        let python = Files.text(at("python/installed.txt")) != packageList
        let model = Files.size(self.model) != modelFile.size
        try checkSpace((node ? 200_000_000 : 0) + (python ? 1_000_000_000 : 0) + (model ? 450_000_000 : 0) + 200_000_000)
        total = unpacking + checking + (node ? nodeFile.size : 0) + (python ? pythonFile.size + packages : 0) + (model ? modelFile.size : 0)

        if node { try fetch(nodeFile) }
        if python { try fetch(pythonFile) }
        if model { try fetch(modelFile) }

        try say("Unpacking", unpacking)
        if node {
            try Files.clear(at("node.new"))
            try Files.folder(at("node.new"))
            try unpack("/usr/bin/tar", ["-xzf", file(nodeFile).path, "-C", at("node.new").path, "--strip-components", "1", "*/bin/node", "*/LICENSE"])
            try Files.write(nodeFile.checksum, at("node.new/installed.txt"))
        }
        if python {
            try Files.clear(at("python.new"))
            try Files.folder(at("python.new"))
            try unpack("/usr/bin/tar", ["-xzf", file(pythonFile).path, "-C", at("python.new").path, "--strip-components", "1"])
        }
        if model {
            try Files.folder(self.model.deletingLastPathComponent())
            try Files.clear(self.model)
            try Files.all.moveItem(at: file(modelFile), to: self.model)
        }
        done += unpacking
        if python {
            try installPackages()
            try Files.write(packageList, at("python.new/installed.txt"))
        }

        try say("Checking that everything works", checking)
        try check(at(python ? "python.new" : "python"))
        done += checking

        try say("Starting the new version", 0)
        closeApp()
        try swap()
        if let startApp, !startApp() {
            closeApp()
            try Installer.repair()
            throw PlainError(message: "The new version didn't start on this Mac, so Hemline went back to your old version.")
        }
        keep()
        try? Files.clear(fetched)
        Installer.log("Installed")
    }

    // --- Steps ---

    private func say(_ text: String, _ size: Int64) throws {
        if stopped { throw Cancelled() }
        Installer.log(text)
        progress(text, Double(done) / Double(total), Double(done + size) / Double(total))
    }

    private func checkSpace(_ needed: Int64) throws {
        // The first number counts what macOS would clear away by itself, but it's 0 now and then. The second one is always there.
        let withCleared = (try? Places.data.resourceValues(forKeys: [.volumeAvailableCapacityForImportantUsageKey]))?.volumeAvailableCapacityForImportantUsage ?? 0
        guard let unused = (try? Files.all.attributesOfFileSystem(forPath: Places.data.path))?[.systemFreeSize] as? Int64 else { return }
        let free = max(withCleared, unused)
        if free >= needed { return }
        throw PlainError(message: String(format: "There isn't enough free space. Hemline needs %.1f GB while it installs, and this Mac has %.1f GB left. Free up some space, then try again.", Double(needed) / 1e9, Double(free) / 1e9))
    }

    private func file(_ download: Download) -> URL { fetched.appendingPathComponent(download.name) }

    private func fetch(_ download: Download) throws {
        try say(download.label, download.size)
        let path = file(download), part = path.appendingPathExtension("part"), before = done
        var attempt = 0
        while !download.isRight(path) {
            attempt += 1
            do {
                try Fetcher.fetch(download, to: part, stopped: { self.stopped }) { have in
                    let now = Double(before + have) / Double(self.total)
                    self.progress(nil, now, now)
                }
                guard download.isRight(part) else {
                    try Files.clear(part)
                    throw URLError(.cannotDecodeContentData)
                }
                try Files.clear(path)
                try Files.all.moveItem(at: part, to: path)
            } catch let error as URLError {
                Installer.log("Attempt \(attempt), \(download.address): \(error.localizedDescription)")
                if attempt == 5 { throw PlainError(message: "The download stopped. Check that this Mac is connected to the internet, then press Try again. It picks up where it left off.") }
                for _ in 0..<attempt * 20 where !stopped { Thread.sleep(forTimeInterval: 0.1) }
                if stopped { throw Cancelled() }
            }
        }
        done += download.size
    }

    private func unpack(_ program: String, _ arguments: [String]) throws {
        guard Commands.run(program, arguments, seconds: 300, stop: { stopped }, said: { Installer.log("  " + $0) }) == 0 else {
            if stopped { throw Cancelled() }
            throw PlainError(message: "Hemline couldn't be unpacked. Check that this Mac has enough free space, then try again.")
        }
    }

    private func installPackages() throws {
        try say("Setting up the photo tools", packages)
        let backend = at("app.new/backend")
        let count = Double(Files.text(backend.appendingPathComponent("constraints.txt")).split(separator: "\n").count)
        let list = ["-m", "pip", "install", "--isolated", "--disable-pip-version-check", "--no-warn-script-location", "--no-input", "--progress-bar", "off", "--only-binary=:all:", "--cache-dir", fetched.appendingPathComponent("pip").path, "-r", "requirements.txt", "-c", "constraints.txt"]
        for attempt in 1...3 {
            var seen = 0.0
            let code = Commands.run(at("python.new/bin/python3").path, list, seconds: 1800, folder: backend, stop: { stopped }) { [self] line in
                Installer.log("  " + line)
                guard line.hasPrefix("Collecting ") else { return }
                seen += 1
                progress(nil, (Double(done) + Double(packages) * 0.7 * min(1, seen / count)) / Double(total), Double(done + packages) / Double(total))
            }
            if stopped { throw Cancelled() }
            if code == 0 { break }
            if attempt == 3 { throw PlainError(message: "Some files couldn't be downloaded. Check that this Mac is connected to the internet, then press Try again.") }
            Thread.sleep(forTimeInterval: 3)
        }
        done += packages
    }

    /// Starts the parts that come from others, so a problem shows up now and not at the first photo.
    private func check(_ python: URL) throws {
        var ready = false
        Commands.run(python.appendingPathComponent("bin/python3").path, ["-c", "import app.main; from app import config, imaging; config.ensure_directories(); imaging.warm_up(); print('Ready')"], seconds: 300, folder: at("app.new/backend"), stop: { stopped }) {
            Installer.log("  " + $0)
            if $0 == "Ready" { ready = true }
        }
        if stopped { throw Cancelled() }
        if !ready { throw PlainError(message: "Everything downloaded, but part of Hemline won't start on this Mac. Restart the Mac and try again. If it still doesn't work, press Show details to see why.") }
    }

    // While this file is there, the new folders are on trial: the old ones are kept, and repair() brings them back.
    private static let trial = Places.program.appendingPathComponent("trial.txt")

    /// Puts the new folders in place, all of them or none, so the app always works.
    private func swap() throws {
        for name in Installer.folders { try Files.clear(at(name + ".old")) }
        try Files.write("", Installer.trial)
        do {
            for name in Installer.folders where Files.exists(at(name + ".new")) {
                if Files.exists(at(name)) { try Files.all.moveItem(at: at(name), to: at(name + ".old")) }
                try Files.all.moveItem(at: at(name + ".new"), to: at(name))
            }
        } catch {
            try Installer.repair()
            throw error
        }
    }

    private func keep() {
        try? Files.clear(Installer.trial)
        for name in Installer.folders { try? Files.clear(at(name + ".old")) }
    }

    /// Goes back to the version before, after an update that didn't work or that the Mac was switched off in.
    static func repair() throws {
        guard Files.exists(trial) else { return }
        for name in folders {
            let current = Places.program.appendingPathComponent(name), old = Places.program.appendingPathComponent(name + ".old")
            guard Files.exists(old) else { continue }
            try Files.clear(current)
            try Files.all.moveItem(at: old, to: current)
        }
        try Files.clear(trial)
    }

    /// Changes when the app needs other packages, so that most updates skip them.
    private func stamp(_ python: Download) -> String {
        let lists = ["requirements.txt", "constraints.txt"].map { Files.text(at("app.new/backend/" + $0)) }
        return SHA256.hash(data: Data((python.checksum + lists.joined()).utf8)).map { String(format: "%02x", $0) }.joined()
    }

    static func log(_ text: String) {
        let format = DateFormatter()
        format.dateFormat = "yyyy-MM-dd HH:mm:ss "
        let line = Data((format.string(from: Date()) + text + "\n").utf8)
        if !Files.exists(Places.setupLog) { try? Files.folder(Places.data); try? Data().write(to: Places.setupLog) }
        guard let file = try? FileHandle(forWritingTo: Places.setupLog) else { return }
        _ = try? file.seekToEnd()
        try? file.write(contentsOf: line)
        try? file.close()
    }

    static func explain(_ problem: Error) -> String {
        (problem as? PlainError)?.message ?? "Something went wrong. Press Try again. If it keeps happening, press Show details to see why."
    }
}

/// An update started from the app itself, maybe on a phone, so there's no window. The app reads how far it is from a small
/// file, see backend/app/updates.py. The old version keeps running until the new one is ready to be put in place.
enum Update {
    static let folder = Places.data.appendingPathComponent("update")
    static let package = folder.appendingPathComponent("app.zip")
    static let note = Places.data.appendingPathComponent("update.txt")

    /// When Hemline opens, no update is running. A note that says so is from when the Mac was switched off.
    static func tidyUp() {
        if Files.exists(note), !Files.text(note).hasPrefix("failed") {
            try? Files.write("failed\nThe update didn't finish. Hemline still works as before. Try again.", note)
        }
    }

    static func run(_ installer: Installer) {
        let guarded = NSLock(), ended = DispatchSemaphore(value: 0), told = DispatchSemaphore(value: 0)
        var text = "Getting ready", now = 0.0, next = 0.0
        installer.progress = { what, from, to in
            guarded.lock()
            text = what ?? text
            now = max(now, from)
            next = to
            guarded.unlock()
        }
        Thread.detachNewThread {
            repeat {
                guarded.lock()
                now += max(0, next - now) * 0.01 // some steps don't say how far they are
                let content = String(format: "%.3f\n", now) + text
                guarded.unlock()
                try? Files.write(content, note)
            } while ended.wait(timeout: .now() + 0.5) == .timedOut
            told.signal()
        }
        var problem: String?
        do { try installer.run() } catch {
            Installer.log("Failed: \(error)")
            problem = (error as? PlainError)?.message ?? "The update didn't work. Hemline still works as before. Try again."
        }
        ended.signal()
        told.wait()
        if let problem { try? Files.write("failed\n" + problem, note) } else { try? Files.clear(note) }
    }
}
