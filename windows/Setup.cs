// Hemline-Setup.exe: gets what the app needs, puts it in place and adds the icons. Nothing here needs an administrator,
// apart from the one question about phones, which can be turned down.
using Microsoft.Win32;
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using System.Windows.Forms;

namespace Hemline
{
    class Download
    {
        public string Name, Label, Address, Checksum;
        public long Size;

        public static Dictionary<string, Download> List(string text)
        {
            return text.Split('\n').Select(line => line.Trim()).Where(line => line != "" && line[0] != '#')
                .Select(line => line.Split('|').Select(part => part.Trim()).ToArray())
                .Select(p => new Download { Name = p[0], Label = p[1], Address = p[2], Size = long.Parse(p[3]), Checksum = p[4] })
                .ToDictionary(d => d.Name);
        }

        public bool IsRight(string path)
        {
            if (!File.Exists(path) || new FileInfo(path).Length != Size) return false;
            string[] parts = Checksum.Split(':');
            using (HashAlgorithm algorithm = parts[0] == "sha512" ? (HashAlgorithm)SHA512.Create() : SHA256.Create())
            using (Stream file = File.OpenRead(path))
                return BitConverter.ToString(algorithm.ComputeHash(file)).Replace("-", "").Equals(parts[1], StringComparison.OrdinalIgnoreCase);
        }
    }

    /// <summary>The work itself, without a window. Every step can be stopped and tried again.</summary>
    class Installer
    {
        const long Packages = 190000000, Unpacking = 30000000, Checking = 30000000; // progress is counted in bytes
        static readonly string[] Folders = { "node", "python", "app" };
        readonly Places places;
        readonly string package;
        readonly Dictionary<string, Download> downloads;
        long total = 1, done;

        public volatile bool Stopped;
        /// <summary>What's happening, how far it is, and how far this step goes.</summary>
        public Action<string, double, double> Progress = (text, now, next) => { };

        /// <summary>Closes the running app, right before the new version is put in place.</summary>
        public Action CloseApp;
        /// <summary>Starts the new version and says whether it works. If it doesn't, the old one comes back.</summary>
        public Func<bool> StartApp;

        /// <param name="package">The app files of an update. Without it, the ones that this setup program brought along.</param>
        public Installer(Places places, string package = null)
        {
            this.places = places;
            this.package = package;
            CloseApp = CloseRunning;
            downloads = Download.List(ReadApp("downloads.txt"));
        }

        Stream OpenApp() { return package == null ? Look.Resource("app.zip") : File.OpenRead(package); }

        string ReadApp(string name)
        {
            using (var archive = new ZipArchive(OpenApp(), ZipArchiveMode.Read))
            using (var reader = new StreamReader(archive.Entries.First(e => e.FullName.Replace('\\', '/') == name).Open())) return reader.ReadToEnd();
        }

        const string Releases = "frontend/src/lib/releases.json";
        static string Newest(string releases) { return Regex.Match(releases, "\"version\":\\s*\"([^\"]+)\"").Groups[1].Value; }

        /// <summary>The version of the app on this PC, which can be newer than this program.</summary>
        public static string Installed(Places places)
        {
            string file = Path.Combine(places.App, Releases);
            return File.Exists(file) ? Newest(File.ReadAllText(file)) : "";
        }

        public static bool IsNewer(string version, string than)
        {
            Version a, b;
            return System.Version.TryParse(version, out a) && System.Version.TryParse(than, out b) && a > b;
        }

        public static string Version { get { return Assembly.GetExecutingAssembly().GetCustomAttributes(typeof(AssemblyInformationalVersionAttribute), false).Cast<AssemblyInformationalVersionAttribute>().Select(a => a.InformationalVersion).FirstOrDefault() ?? ""; } }

        string Downloads { get { return Path.Combine(places.Data, "downloads"); } }
        string Model { get { return Path.Combine(places.Data, "data", "models", "ben3", "ben3.onnx"); } }
        string In(string name) { return Path.Combine(places.Program, name); }

        public void Run()
        {
            Directory.CreateDirectory(Downloads);
            Directory.CreateDirectory(places.Program);
            string version = Newest(ReadApp(Releases));
            Log("Hemline " + version + ", Windows " + Environment.OSVersion.Version + ", to " + places.Program);
            if (!Environment.Is64BitOperatingSystem) throw new PlainError("Hemline needs a 64-bit version of Windows, and this PC has a 32-bit one.");

            string packages = Stamp();
            bool node = Mark("node") != downloads["node"].Checksum, python = Mark("python") != packages;
            bool model = !File.Exists(Model) || new FileInfo(Model).Length != downloads["model"].Size;
            CheckSpace((node ? 200000000L : 0) + (python ? 1100000000L : 0) + (model ? 450000000L : 0) + 200000000L);
            total = Unpacking + Checking + (node ? downloads["node"].Size : 0) + (python ? downloads["python"].Size + Packages : 0) + (model ? downloads["model"].Size : 0);

            if (node) Fetch("node");
            if (python) Fetch("python");
            if (model) Fetch("model");

            Say("Unpacking", Unpacking);
            Clear(In("app.new"));
            using (Stream app = OpenApp()) Unzip(app, "", In("app.new"));
            if (node)
            {
                Clear(In("node.new"));
                Directory.CreateDirectory(In("node.new"));
                File.Copy(Fetched("node"), In(@"node.new\node.exe"));
                File.WriteAllText(In(@"node.new\installed.txt"), downloads["node"].Checksum);
            }
            if (python)
            {
                Clear(In("python.new"));
                using (Stream file = File.OpenRead(Fetched("python"))) Unzip(file, "tools/", In("python.new"));
            }
            if (model)
            {
                Directory.CreateDirectory(Path.GetDirectoryName(Model));
                if (File.Exists(Model)) File.Delete(Model);
                File.Move(Fetched("model"), Model);
            }
            done += Unpacking;
            if (python)
            {
                InstallPackages();
                File.WriteAllText(In(@"python.new\installed.txt"), packages);
            }

            Say("Checking that everything works", Checking);
            Check(In(python ? "python.new" : "python"));
            done += Checking;

            if (places.Test)
            {
                File.WriteAllLines(In("test.txt"), new[] { places.Data, places.Port.ToString(), places.ApiPort.ToString() });
                string pages = In(@"app.new\frontend\.next\routes-manifest.json"); // knows where the backend is
                File.WriteAllText(pages, File.ReadAllText(pages).Replace("127.0.0.1:8765", "127.0.0.1:" + places.ApiPort));
            }

            Say("Starting the new version", 0);
            CloseApp();
            Swap();
            if (StartApp != null && !Works())
            {
                CloseApp();
                Repair(places);
                throw new PlainError("The new version didn't start on this PC, so Hemline went back to your old version.");
            }
            Keep();
            CopyItself();
            if (!places.Test) Register(version);
            Clear(Downloads);
            Log("Installed");
        }

        // --- Steps ---

        bool Works()
        {
            try { return StartApp(); }
            catch (Exception e) { Log("The new version didn't start: " + e); return false; }
        }

        void Say(string text, long size)
        {
            if (Stopped) throw new OperationCanceledException();
            Log(text);
            Progress(text, (double)done / total, (double)(done + size) / total);
        }

        void CheckSpace(long needed)
        {
            var drive = new DriveInfo(Path.GetPathRoot(places.Data));
            if (drive.AvailableFreeSpace >= needed) return;
            throw new PlainError(string.Format("There isn't enough free space. Hemline needs {0:0.0} GB while it installs, and drive {1} has {2:0.0} GB left. Free up some space, then try again.", needed / 1e9, drive.Name.TrimEnd('\\'), drive.AvailableFreeSpace / 1e9));
        }

        string Fetched(string name) { return Path.Combine(Downloads, name); }

        void Fetch(string name)
        {
            Download file = downloads[name];
            Say(file.Label, file.Size);
            string path = Fetched(name), part = path + ".part";
            if (!file.IsRight(path))
            {
                for (int attempt = 1; ; attempt++)
                {
                    try
                    {
                        Continue(file, part);
                        if (file.IsRight(part)) break;
                        File.Delete(part);
                        throw new IOException("The file that arrived isn't the right one: " + file.Address);
                    }
                    catch (Exception e)
                    {
                        if (!(e is WebException || e is IOException)) throw;
                        Log("Attempt " + attempt + ": " + e.Message);
                        if (attempt == 5) throw new PlainError("The download stopped. Check that this PC is connected to the internet, then press Try again. It picks up where it left off.", e);
                        for (int i = 0; i < attempt * 20 && !Stopped; i++) Thread.Sleep(100);
                        if (Stopped) throw new OperationCanceledException();
                    }
                }
                if (File.Exists(path)) File.Delete(path);
                File.Move(part, path);
            }
            done += file.Size;
        }

        void Continue(Download file, string part)
        {
            long have = File.Exists(part) ? new FileInfo(part).Length : 0;
            if (have == file.Size) return;
            if (have > file.Size) { File.Delete(part); have = 0; }
            var request = (HttpWebRequest)WebRequest.Create(file.Address);
            request.UserAgent = "Hemline-Setup";
            request.Timeout = request.ReadWriteTimeout = 30000;
            if (have > 0) request.AddRange(have);
            using (var response = (HttpWebResponse)request.GetResponse())
            {
                if (response.StatusCode != HttpStatusCode.PartialContent) have = 0;
                using (Stream from = response.GetResponseStream())
                using (var to = new FileStream(part, have > 0 ? FileMode.Append : FileMode.Create))
                {
                    var block = new byte[1 << 17];
                    for (int read; (read = from.Read(block, 0, block.Length)) > 0;)
                    {
                        if (Stopped) throw new OperationCanceledException();
                        to.Write(block, 0, read);
                        have += read;
                        double now = (double)(done + have) / total;
                        Progress(null, now, now);
                    }
                }
            }
            if (have != file.Size) throw new IOException("The connection closed at " + have + " of " + file.Size);
        }

        static void Unzip(Stream stream, string inside, string folder)
        {
            string root = Path.GetFullPath(folder) + "\\";
            using (var archive = new ZipArchive(stream, ZipArchiveMode.Read))
                foreach (ZipArchiveEntry entry in archive.Entries)
                {
                    string name = Uri.UnescapeDataString(entry.FullName.Replace('\\', '/'));
                    if (!name.StartsWith(inside) || name.EndsWith("/")) continue;
                    name = name.Substring(inside.Length);
                    if (name.StartsWith("include/") || name.StartsWith("libs/")) continue; // for people who write programs
                    string path = Path.GetFullPath(Path.Combine(root, name));
                    if (!path.StartsWith(root, StringComparison.OrdinalIgnoreCase)) throw new IOException("Not a safe name: " + name);
                    Directory.CreateDirectory(Path.GetDirectoryName(path));
                    entry.ExtractToFile(path, true);
                }
        }

        void InstallPackages()
        {
            Say("Setting up the photo tools", Packages);
            string backend = In(@"app.new\backend");
            int count = File.ReadLines(Path.Combine(backend, "constraints.txt")).Count(), seen = 0;
            Action<string> said = line =>
            {
                Log("  " + line);
                if (!line.StartsWith("Collecting ")) return;
                seen++;
                Progress(null, (done + Packages * 0.7 * Math.Min(1, (double)seen / count)) / total, (double)(done + Packages) / total);
            };
            const string pip = "-m pip install --isolated --disable-pip-version-check --no-warn-script-location --no-input --progress-bar off --only-binary=:all: ";
            foreach (string list in new[] { "-r windows-runtime.txt", "-r requirements.txt -c constraints.txt" })
            {
                for (int attempt = 1; ; attempt++)
                {
                    int? code = Commands.Run(In(@"python.new\python.exe"), pip + list, 1800, backend, null, said, () => Stopped);
                    if (Stopped) throw new OperationCanceledException();
                    if (code == 0) break;
                    if (attempt == 3) throw new PlainError("Some files couldn't be downloaded. Check that this PC is connected to the internet, then press Try again.");
                    Thread.Sleep(3000);
                }
            }
            done += Packages;
        }

        /// <summary>Starts the parts that come from others, so a problem shows up now and not at the first photo.</summary>
        void Check(string python)
        {
            const string test = "import app.main; from app import config, imaging; config.ensure_directories(); imaging.warm_up(); print('Ready')";
            bool ready = false;
            Commands.Run(Path.Combine(python, "python.exe"), "-c \"" + test + "\"", 300, In(@"app.new\backend"), Starting.Environment(places), line => { Log("  " + line); ready |= line == "Ready"; }, () => Stopped);
            if (Stopped) throw new OperationCanceledException();
            if (!ready) throw new PlainError("Everything downloaded, but part of Hemline won't start on this PC. Restart the PC and try again. If it still doesn't work, press Show details to see why.");
        }

        void CloseRunning()
        {
            if (!Tray.Close(places)) throw new PlainError("Hemline is still open. Right-click the hanger icon by the clock, choose Close Hemline, then try again.");
        }

        // While this file is there, the new folders are on trial: the old ones are kept, and Repair brings them back.
        static string Trial(Places places) { return Path.Combine(places.Program, "trial.txt"); }

        /// <summary>Puts the new folders in place, all of them or none, so the app always works.</summary>
        void Swap()
        {
            foreach (string name in Folders) Clear(In(name + ".old"));
            File.WriteAllText(Trial(places), "");
            try
            {
                foreach (string name in Folders.Where(name => Directory.Exists(In(name + ".new"))))
                {
                    // A virus scanner can hold new files for a moment.
                    Patiently(() => { if (Directory.Exists(In(name))) Directory.Move(In(name), In(name + ".old")); });
                    Patiently(() => Directory.Move(In(name + ".new"), In(name)));
                }
            }
            catch (PlainError)
            {
                Repair(places);
                throw;
            }
        }

        void Keep()
        {
            File.Delete(Trial(places));
            foreach (string name in Folders) try { Clear(In(name + ".old")); } catch (PlainError) { } // the next update takes it away
        }

        /// <summary>Goes back to the version before, after an update that didn't work or that the PC was switched off in.</summary>
        public static void Repair(Places places)
        {
            if (!File.Exists(Trial(places))) return;
            foreach (string name in Folders)
            {
                string current = Path.Combine(places.Program, name), old = current + ".old";
                if (!Directory.Exists(old)) continue;
                Clear(current);
                Patiently(() => Directory.Move(old, current));
            }
            File.Delete(Trial(places));
        }

        void CopyItself()
        {
            if (string.Equals(Path.GetFullPath(Application.ExecutablePath), Path.GetFullPath(places.Exe), StringComparison.OrdinalIgnoreCase)) return;
            // Copied by hand: File.Copy would take the "from the internet" mark along, and Windows would warn at every start.
            Patiently(() =>
            {
                using (Stream from = new FileStream(Application.ExecutablePath, FileMode.Open, FileAccess.Read, FileShare.Read))
                using (Stream to = File.Create(places.Exe)) from.CopyTo(to);
            });
        }

        void Register(string version)
        {
            if (package == null) foreach (string folder in Shortcuts.Folders) Shortcuts.Create(folder, places); // an update leaves removed icons alone
            using (RegistryKey key = Registry.CurrentUser.CreateSubKey(Uninstall.Key))
            {
                key.SetValue("DisplayName", "Hemline");
                key.SetValue("DisplayVersion", version);
                key.SetValue("Publisher", "Hemline");
                key.SetValue("DisplayIcon", places.Exe);
                key.SetValue("InstallLocation", places.Program);
                key.SetValue("UninstallString", "\"" + places.Exe + "\" --uninstall");
                key.SetValue("QuietUninstallString", "\"" + places.Exe + "\" --uninstall --quiet");
                key.SetValue("NoModify", 1);
                key.SetValue("NoRepair", 1);
                key.SetValue("EstimatedSize", (int)(new DirectoryInfo(places.Program).EnumerateFiles("*", SearchOption.AllDirectories).Sum(f => f.Length) / 1024));
            }
        }

        // --- Small things ---

        /// <summary>Changes when the app needs other packages, so that most updates skip them.</summary>
        string Stamp()
        {
            var text = new StringBuilder(downloads["python"].Checksum);
            foreach (string name in new[] { "requirements.txt", "constraints.txt", "windows-runtime.txt" }) text.Append(ReadApp("backend/" + name));
            using (SHA256 algorithm = SHA256.Create()) return BitConverter.ToString(algorithm.ComputeHash(Encoding.UTF8.GetBytes(text.ToString())));
        }

        string Mark(string name)
        {
            string path = In(Path.Combine(name, "installed.txt"));
            return File.Exists(path) ? File.ReadAllText(path) : "";
        }

        static void Clear(string folder) { Patiently(() => { if (Directory.Exists(folder)) Directory.Delete(folder, true); }); }

        static void Patiently(Action action)
        {
            for (int attempt = 1; ; attempt++)
            {
                try { action(); return; }
                catch (Exception e)
                {
                    if (!(e is IOException || e is UnauthorizedAccessException)) throw;
                    if (attempt == 20) throw new PlainError("Windows is still using one of Hemline's files. Restart the PC, then open this setup again.", e);
                    Thread.Sleep(500);
                }
            }
        }

        public void Log(string text)
        {
            lock (downloads) File.AppendAllText(places.SetupLog, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss ") + text + "\r\n");
        }
    }

    static class Shortcuts
    {
        public static readonly string[] Folders = { Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory), Environment.GetFolderPath(Environment.SpecialFolder.Programs) };

        static string In(string folder) { return Path.Combine(folder, "Hemline.lnk"); }

        public static void Create(string folder, Places places)
        {
            Type type = Type.GetTypeFromProgID("WScript.Shell");
            object shell = Activator.CreateInstance(type);
            object link = type.InvokeMember("CreateShortcut", BindingFlags.InvokeMethod, null, shell, new object[] { In(folder) });
            Action<string, string> set = (name, value) => link.GetType().InvokeMember(name, BindingFlags.SetProperty, null, link, new object[] { value });
            set("TargetPath", places.Exe);
            set("WorkingDirectory", places.Program);
            set("Description", "Your closet and daily stylist");
            link.GetType().InvokeMember("Save", BindingFlags.InvokeMethod, null, link, null);
        }

        public static void Remove() { foreach (string folder in Folders) File.Delete(In(folder)); }
    }

    static class Setup
    {
        public static int Run(Places places, bool quiet, bool phones)
        {
            if (!quiet)
            {
                using (var window = new SetupWindow(places)) Application.Run(window);
                return 0;
            }
            var installer = new Installer(places);
            try
            {
                installer.Run();
                if (phones) places.Phones = Firewall.Open(places);
                return 0;
            }
            catch (Exception e)
            {
                installer.Log("Failed: " + e);
                return 1;
            }
        }


    }

    /// <summary>
    /// An update started from the app itself, maybe on a phone, so there's no window. The app reads how far it is from a small
    /// file, see backend/app/updates.py. The old version keeps running until the new one is ready to be put in place.
    /// </summary>
    static class Update
    {
        const string Stopped = "failed\nThe update didn't finish. Hemline still works as before. Try again.";
        public static string Package(Places places) { return Path.Combine(places.Data, "update", "app.zip"); }
        static string Note(Places places) { return Path.Combine(places.Data, "update.txt"); }

        /// <summary>When Hemline opens, no update is running. A note that says so is from when the PC was switched off.</summary>
        public static void TidyUp(Places places)
        {
            if (File.Exists(Note(places)) && !File.ReadAllText(Note(places)).StartsWith("failed")) File.WriteAllText(Note(places), Stopped);
        }

        public static bool Run(Places places, Installer installer)
        {
            string note = Note(places), text = "Getting ready", problem = null;
            double now = 0, next = 0;
            var ended = new ManualResetEvent(false);
            Action<string> write = content => { try { File.WriteAllText(note, content); } catch (IOException) { } }; // being read
            installer.Progress = (what, from, to) => { text = what ?? text; now = Math.Max(now, from); next = to; };
            var reporter = new Thread(() =>
            {
                do
                {
                    now += Math.Max(0, next - now) * 0.01; // some steps don't say how far they are
                    write(now.ToString("0.000", CultureInfo.InvariantCulture) + "\n" + text);
                }
                while (!ended.WaitOne(500));
            }) { IsBackground = true };
            reporter.Start();
            try { installer.Run(); }
            catch (Exception e)
            {
                installer.Log("Failed: " + e);
                problem = e is PlainError ? e.Message : "The update didn't work. Hemline still works as before. Try again.";
            }
            ended.Set();
            reporter.Join();
            if (problem != null) write("failed\n" + problem);
            else File.Delete(note);
            return problem == null;
        }
    }

    class SetupWindow : Window
    {
        readonly Places places;
        readonly bool update;
        Installer installer;
        bool closing, phones = true;

        public SetupWindow(Places places) : base("Hemline Setup")
        {
            this.places = places;
            update = places.IsInstalled;
            Load += (_, __) => Welcome();
            FormClosing += (_, e) =>
            {
                if (installer == null) return;
                installer.Stopped = closing = true; // closes by itself once the step has stopped
                e.Cancel = true;
            };
        }

        void Welcome()
        {
            string installed = Installer.Installed(places);
            if (Installer.IsNewer(installed, Installer.Version))
            {
                Page(Look.Title("You already have a newer version"), Look.Text("This PC has version " + installed + ", and this file is version " + Installer.Version + ". There's nothing to install."), Look.Button("Open Hemline", true, () => { Process.Start(places.Exe); Close(); }));
                return;
            }
            if (update)
            {
                Page(Look.Title("Update Hemline"), Look.Text("This updates Hemline to version " + Installer.Version + ". You'll keep your clothes, photos and settings."), Look.Button("Update", true, Start));
                return;
            }
            var choice = new CheckBox { Text = "I want to use it on my phone too", Checked = phones, AutoSize = true, Font = new System.Drawing.Font("Segoe UI", 10.5f), ForeColor = Look.Ink, Margin = new Padding(6, 2, 0, 2) };
            choice.CheckedChanged += (_, __) => phones = choice.Checked;
            Page(
                Look.Title("Install Hemline"),
                Look.Text("Your closet, a daily stylist and virtual try-on, on your own PC. It's free, and there's no account to make."),
                choice,
                Look.Text("Windows asks about this once, at the end. Choose Yes.", true),
                Look.Button("Install", true, Start),
                Look.Text("\r\nThis downloads about 700 MB, which takes 5 to 10 minutes on most connections.", true));
        }

        void Start()
        {
            var step = Look.Text("Getting ready");
            var bar = new Bar();
            Page(Look.Title(update ? "Updating Hemline" : "Installing Hemline"), step, bar, Look.Text("You can keep using your PC in the meantime.", true), Look.Button("Cancel", false, () => { step.Text = "Stopping"; Close(); }));
            double shown = 0, now = 0, next = 0;
            var clock = new System.Windows.Forms.Timer { Interval = 100 };
            clock.Tick += (_, __) =>
            {
                // Some steps don't say how far they are. Then the bar creeps on, so nobody thinks it hangs.
                shown = Math.Max(shown, now) + Math.Max(0, next - Math.Max(shown, now)) * 0.002;
                bar.Value = shown;
            };
            clock.Start();
            installer = new Installer(places);
            installer.Progress = (text, from, to) => BeginInvoke((Action)(() =>
            {
                if (text != null) step.Text = text;
                now = from;
                next = to;
            }));
            Installer work = installer;
            new Thread(() =>
            {
                Exception problem = null;
                try { work.Run(); }
                catch (Exception e)
                {
                    problem = e;
                    try { work.Log("Failed: " + e); } catch (IOException) { }
                }
                BeginInvoke((Action)(() =>
                {
                    clock.Dispose();
                    installer = null;
                    if (closing || problem is OperationCanceledException) Close();
                    else if (problem == null) Finish();
                    else Failed(problem);
                }));
            }) { IsBackground = true }.Start();
        }

        void Finish()
        {
            if (!update && phones)
            {
                Page(Look.Title("Almost there"), Look.Text("Windows will ask if Windows Command Processor can make changes. Choose Yes so your phone can open Hemline at home."));
                Update();
                places.Phones = Firewall.Open(places);
                Activate();
            }
            Page(
                Look.Title("Hemline is ready"),
                Look.Text(update ? "Version " + Installer.Version + " is on this PC." : "Next time, open it with the hanger icon on your desktop."),
                Look.Button("Open Hemline", true, () => { Process.Start(places.Exe); Close(); }));
        }

        void Failed(Exception problem)
        {
            string message = problem is PlainError ? problem.Message : "Something went wrong. Press Try again. If it keeps happening, press Show details to see why.";
            Page(Look.Title("That didn't work"), Look.Text(message), Look.Row(Look.Button("Try again", true, Start), Look.Button("Show details", false, () => Process.Start("notepad.exe", "\"" + places.SetupLog + "\""))));
        }
    }

    static class Uninstall
    {
        public const string Key = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\Hemline";

        public static int Run(Places places, bool quiet)
        {
            if (!places.IsInstalledCopy) return 1;
            if (quiet) { Remove(places, false); return 0; }
            using (var window = new Window("Remove Hemline"))
            {
                Action<bool> remove = everything =>
                {
                    if (everything && MessageBox.Show(window, "This deletes the clothes, photos and looks of everyone who uses this Hemline. It can't be undone.", "Remove Hemline", MessageBoxButtons.OKCancel, MessageBoxIcon.Warning, MessageBoxDefaultButton.Button2) != DialogResult.OK) return;
                    window.Page(Look.Title("Removing Hemline"), Look.Text("This takes a moment."));
                    window.Update();
                    Remove(places, everything);
                    window.Page(Look.Title("Hemline has been removed"), Look.Text(everything ? "Everything has been deleted from this PC." : "Your clothes and photos are still here. You'll see them again if you reinstall Hemline."), Look.Button("Close", true, window.Close));
                };
                window.Load += (_, __) => window.Page(
                    Look.Title("Remove Hemline"),
                    Look.Text("Do you want to keep your clothes and photos on this PC, in case you install Hemline again?"),
                    Look.Button("Remove Hemline, keep my clothes", true, () => remove(false)),
                    Look.Button("Remove everything", false, () => remove(true)),
                    Look.Button("Cancel", false, window.Close));
                Application.Run(window);
            }
            return 0;
        }

        static void Remove(Places places, bool everything)
        {
            Tray.Close(places);
            Firewall.Remove(places);
            if (!places.Test)
            {
                Shortcuts.Remove();
                Registry.CurrentUser.DeleteSubKeyTree(Key, false);
                Tray.StartWithWindows(places, false);
            }
            var folders = new List<string>();
            foreach (string name in new[] { "app", "node", "python" }) folders.AddRange(new[] { name, name + ".new", name + ".old" }.Select(n => Path.Combine(places.Program, n)));
            folders.AddRange(new[] { "downloads", "update" }.Select(n => Path.Combine(places.Data, n)));
            // Only what the app made itself, by name.
            if (everything) folders.AddRange(new[] { "data", "storage", "comfyui" }.Select(n => Path.Combine(places.Data, n)));
            foreach (string folder in folders)
                for (int attempt = 0; attempt < 20 && Directory.Exists(folder); attempt++)
                {
                    try { Directory.Delete(folder, true); }
                    catch (Exception e) { if (!(e is IOException || e is UnauthorizedAccessException)) throw; Thread.Sleep(300); }
                }
            if (everything) foreach (string name in new[] { "hemline.log", "hemline.old.log", "setup.log", "windows.txt", "update.txt" }) File.Delete(Path.Combine(places.Data, name));
            // This program can't delete itself while it runs. The folders only go if they're empty.
            string after = string.Format("ping -n 4 127.0.0.1 >nul & del /q \"{0}\" & del /q \"{1}\" & rmdir \"{2}\"{3}", places.Exe, Path.Combine(places.Program, "test.txt"), places.Program, everything ? " & rmdir \"" + places.Data + "\"" : "");
            AppDomain.CurrentDomain.ProcessExit += (_, __) => Process.Start(new ProcessStartInfo("cmd.exe", "/c \"" + after + "\"") { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Path.GetTempPath() });
        }
    }
}
