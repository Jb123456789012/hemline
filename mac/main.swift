// Hemline.app. Opened normally it runs the app. With a word after it, it does one thing and ends:
//   --open, --phones, --update, --quit   passes the wish on to the copy that's running
//   --install                            installs without a window and writes to setup.log
//   --remove                             opens the window that removes Hemline, also when nothing runs
//   --uninstall                          removes the program without a window and keeps the clothes. With --everything, those go too
// --background opens it without showing a page.
import AppKit

let words = Set(CommandLine.arguments.dropFirst())

if words.contains("--quit") { exit(Running.close() ? 0 : 1) }
if words.contains("--install") || words.contains("--uninstall") {
    guard Running.close(), Running.begin() else { exit(1) }
    if words.contains("--uninstall") {
        Removal.beforeClosing()
        do { try Removal.run(clothes: words.contains("--everything")); exit(0) } catch { Installer.log("Removing failed: \(error)"); exit(1) }
    }
    do {
        try Installer.repair()
        try Installer(Places.ownPackage).run()
        exit(0)
    } catch {
        Installer.log("Failed: \(error)")
        exit(1)
    }
}
if !Running.begin() {
    Running.ask(words.contains("--phones") ? "phones" : words.contains("--update") ? "update" : words.contains("--remove") ? "remove" : "open")
    exit(0)
}
if words.contains("--phones") || words.contains("--update") { exit(0) } // meant for a copy that has just closed

_ = NSApplication.shared // first, because the menu bar needs it
let app = App(open: !words.contains("--background"), removing: words.contains("--remove"))
NSApplication.shared.delegate = app
NSApplication.shared.setActivationPolicy(.accessory)
NSApplication.shared.run()
