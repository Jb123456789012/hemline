// Hemline.exe: runs the app without a window of its own. The hanger by the clock opens and closes it.
using Microsoft.Win32;
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Text;
using System.Threading;
using System.Windows.Forms;

namespace Hemline
{
    static class Starting
    {
        /// <summary>How the app finds its parts and its data. scripts/run.mjs and backend/app read these.</summary>
        public static Dictionary<string, string> Environment(Places places)
        {
            return new Dictionary<string, string>
            {
                { "WARDROBE_ROOT", places.Data },
                { "HEMLINE_PYTHON", places.Python },
                { "HEMLINE_SETUP", places.Exe },
                { "HEMLINE_PORT", places.Port.ToString() },
                { "HEMLINE_API_PORT", places.ApiPort.ToString() },
                { "HEMLINE_EDITION", Program.Edition.ToString() },
                { "HEMLINE_LOCAL", places.Phones ? "0" : "1" },
                { "HEMLINE_REMOVER", "1" }, // this program knows "--remove"
            };
        }
    }

    class Tray : ApplicationContext
    {
        const string RunKey = @"Software\Microsoft\Windows\CurrentVersion\Run";
        readonly Places places;
        readonly Control ui = new Control();
        readonly NotifyIcon icon;
        readonly ToolStripMenuItem phones, startup;
        readonly List<EventWaitHandle> signals = new List<EventWaitHandle>();
        Job job;
        Process server;
        StreamWriter log;
        Form note;
        string problem = "";
        bool ready, wanted, asking, leaving;
        Installer update;
        Action<bool> trial; // hears whether a new version works

        public static int Run(Places places, string[] args)
        {
            bool first;
            using (var running = new Mutex(true, places.Signal("running"), out first))
            {
                if (!first)
                {
                    // It's already running, so pass the wish on.
                    EventWaitHandle signal;
                    if (EventWaitHandle.TryOpenExisting(places.Signal(args.Contains("--quit") ? "quit" : args.Contains("--phones") ? "phones" : args.Contains("--update") ? "update" : args.Contains("--remove") ? "remove" : "open"), out signal)) using (signal) signal.Set();
                    return 0;
                }
                if (args.Contains("--quit") || args.Contains("--remove")) return 0;
                using (var tray = new Tray(places, !args.Contains("--background"))) Application.Run(tray);
                running.ReleaseMutex();
            }
            return 0;
        }

        public static bool IsRunning(Places places)
        {
            Mutex running;
            if (!Mutex.TryOpenExisting(places.Signal("running"), out running)) return false;
            running.Dispose();
            return true;
        }

        /// <summary>Asks a running Hemline to close and waits until it has. False: it didn't, within half a minute.</summary>
        public static bool Close(Places places)
        {
            for (int i = 0; i < 150; i++)
            {
                if (!IsRunning(places)) return true;
                EventWaitHandle quit; // asked every time, because one that's just starting doesn't listen yet
                if (EventWaitHandle.TryOpenExisting(places.Signal("quit"), out quit)) using (quit) quit.Set();
                Thread.Sleep(200);
            }
            return false;
        }

        Tray(Places places, bool open)
        {
            this.places = places;
            wanted = open;
            ui.CreateControl();
            IntPtr handle = ui.Handle; // made now, so other threads can reach this one
            var menu = new ContextMenuStrip();
            var first = new ToolStripMenuItem("Open Hemline", null, (_, __) => Open());
            first.Font = new Font(first.Font, FontStyle.Bold);
            phones = new ToolStripMenuItem("Use it on my phone", null, (_, __) => { if (places.Phones && update == null) SetPhones(false); else AskForPhones(); });
            startup = new ToolStripMenuItem("Start when Windows starts", null, (_, __) => StartWithWindows(places, !startup.Checked));
            menu.Items.AddRange(new ToolStripItem[] { first, new ToolStripSeparator(), phones, startup, new ToolStripMenuItem("I forgot the password", null, (_, __) => RemovePassword()), new ToolStripSeparator(), new ToolStripMenuItem("Remove Hemline", null, (_, __) => Remove()), new ToolStripMenuItem("Close Hemline", null, (_, __) => Quit()) });
            menu.Opening += (_, __) => { phones.Checked = places.Phones; startup.Checked = StartsWithWindows(); };
            icon = new NotifyIcon { Icon = Look.SmallIcon(), Text = "Hemline", ContextMenuStrip = menu, Visible = true };
            icon.MouseClick += (_, e) => { if (e.Button == MouseButtons.Left) Open(); };
            Hemline.Update.TidyUp(places);
            Listen("open", Open);
            Listen("phones", AskForPhones);
            Listen("update", Update);
            Listen("remove", Remove);
            Listen("quit", Quit);
            Start();
        }

        void Listen(string name, Action action)
        {
            var signal = new EventWaitHandle(false, EventResetMode.AutoReset, places.Signal(name));
            signals.Add(signal);
            ThreadPool.RegisterWaitForSingleObject(signal, (_, __) => OnScreen(action), null, Timeout.Infinite, false);
        }

        void OnScreen(Action action)
        {
            try { ui.BeginInvoke(action); }
            catch (InvalidOperationException) { } // closing
        }

        // --- The app ---

        void Start()
        {
            ready = false;
            problem = "";
            if (wanted) Note("Opening Hemline", "The first time takes a little longer.");
            Directory.CreateDirectory(places.Data);
            try { if (File.Exists(places.Log)) File.Copy(places.Log, Path.Combine(places.Data, "hemline.old.log"), true); }
            catch (IOException) { } // someone is reading it, and the app matters more
            StreamWriter log = this.log = new StreamWriter(new FileStream(places.Log, FileMode.Create, FileAccess.Write, FileShare.ReadWrite | FileShare.Delete), new UTF8Encoding(false)) { AutoFlush = true };
            var info = new ProcessStartInfo(places.Node, "\"" + places.Starter + "\" --no-open") { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true, StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8, WorkingDirectory = places.App };
            Commands.Clean(info, Starting.Environment(places));
            var process = new Process { StartInfo = info, EnableRaisingEvents = true };
            DataReceivedEventHandler hear = (_, e) =>
            {
                if (e.Data == null) return;
                lock (log) if (log.BaseStream != null) log.WriteLine(e.Data);
                if (e.Data == "Hemline is running." || e.Data.StartsWith("Hemline is already running")) OnScreen(() => { if (process == server) Ready(); });
                else if (e.Data.StartsWith("Port ")) problem = "Another program is in the way, because it uses the same address on this PC. Restart the PC, then open Hemline first.";
            };
            process.OutputDataReceived += hear;
            process.ErrorDataReceived += hear;
            process.Exited += (_, __) => OnScreen(() =>
            {
                process.WaitForExit(); // for its last lines
                lock (log) log.Dispose();
                if (process == server) Stopped(process.ExitCode);
            });
            job = new Job();
            server = process;
            try { process.Start(); }
            catch (Win32Exception)
            {
                problem = Commands.Blocked;
                log.Dispose();
                OnScreen(() => { if (process == server) Stopped(-1); });
                return;
            }
            job.Add(process);
            process.BeginOutputReadLine();
            process.BeginErrorReadLine();
        }

        void Ready()
        {
            ready = true;
            if (trial != null) trial(true);
            CloseNote();
            if (wanted) Open();
        }

        /// <summary>It ended without being asked to.</summary>
        void Stopped(int code)
        {
            EndServer();
            if (trial != null) { trial(false); return; }
            if (code == 0 && ready) { Quit(); return; } // another copy of the app was already running, and is open now
            CloseNote();
            var window = new Window("Hemline");
            note = window;
            string message = problem != "" ? problem : ready ? "Hemline stopped. Your clothes and photos are safe." : "Hemline couldn't start. Restarting the PC often helps.";
            window.Page(Look.Title(ready ? "Hemline stopped" : "Hemline didn't open"), Look.Text(message), Look.Row(
                Look.Button("Try again", true, () => { wanted = true; Start(); }),
                Look.Button("Show details", false, () => Process.Start("notepad.exe", "\"" + places.Log + "\""))));
            window.FormClosed += (_, __) => { if (note == window && server == null) Quit(); };
            window.Show();
            window.Activate();
        }

        void EndServer()
        {
            server = null;
            if (job != null) job.Dispose();
            job = null;
            if (log != null) lock (log) log.Dispose(); // now, because the next start uses the same file
            log = null;
        }

        void Restart()
        {
            EndServer();
            Start();
        }

        void Open()
        {
            wanted = true;
            if (ready) Process.Start("http://localhost:" + places.Port);
            else if (server != null && note == null) Note("Opening Hemline", "The first time takes a little longer.");
        }

        /// <summary>backend/app/updates.py has fetched and checked the app files of a new version.</summary>
        void Update()
        {
            string package = Hemline.Update.Package(places);
            if (update != null || !File.Exists(package)) return;
            icon.Text = "Hemline is updating";
            new Thread(() =>
            {
                try
                {
                    update = new Installer(places, package) { CloseApp = () => ui.Invoke((Action)EndServer), StartApp = TryNewVersion };
                    Hemline.Update.Run(places, update);
                }
                catch (Exception e) { File.WriteAllText(Path.Combine(places.Data, "update.txt"), "failed\nThe update can't be read. Try again."); File.AppendAllText(places.SetupLog, e + "\r\n"); }
                OnScreen(() =>
                {
                    update = null;
                    icon.Text = "Hemline";
                    if (leaving) Quit();
                    else if (server == null) Start(); // the version from before
                });
            }) { IsBackground = true }.Start();
        }

        /// <summary>From a thread of its own. False when the new version doesn't work within three minutes.</summary>
        bool TryNewVersion()
        {
            bool works = false;
            using (var heard = new ManualResetEvent(false))
            {
                try
                {
                    ui.Invoke((Action)(() =>
                    {
                        wanted = false; // the page that asked for it comes back by itself
                        trial = good => { trial = null; works = good; heard.Set(); };
                        Start();
                    }));
                    heard.WaitOne(180000);
                }
                finally { ui.Invoke((Action)(() => trial = null)); }
            }
            return works;
        }

        void Quit()
        {
            if (update != null) { update.Stopped = leaving = true; return; } // closes once the step has stopped
            EndServer();
            icon.Visible = false;
            ExitThread();
        }

        // --- Choices ---

        /// <summary>In a program of its own, because this one has to close for it.</summary>
        void Remove() { if (update == null) Process.Start(places.Exe, "--uninstall"); }

        void AskForPhones()
        {
            if (places.Phones || asking || update != null) return;
            if (Firewall.IsOpen(places)) { SetPhones(true); return; }
            asking = true;
            var window = new Window("Hemline");
            window.Page(
                Look.Title("Use it on your phone"),
                Look.Text("Windows now asks whether Windows Command Processor may make changes. That lets phones on your own Wi-Fi open Hemline. Choose Yes."),
                Look.Row(Look.Button("Continue", true, () => { bool open = Firewall.Open(places); window.Close(); if (open) SetPhones(true); }), Look.Button("Not now", false, window.Close)));
            window.FormClosed += (_, __) => asking = false;
            window.TopMost = true;
            window.Show();
            window.Activate();
        }

        void SetPhones(bool on)
        {
            places.Phones = on;
            wanted = false; // the page that asked for it comes back by itself
            Restart();
        }

        void RemovePassword()
        {
            if (update != null) return;
            if (MessageBox.Show("This removes the password that everyone uses to open Hemline. Your clothes and photos stay. You can set a new one in the app, under You.", "Hemline", MessageBoxButtons.OKCancel, MessageBoxIcon.None) != DialogResult.OK) return;
            EndServer();
            bool worked = Commands.Run(places.Python, "-m app.access", 60, Path.Combine(places.App, "backend"), Starting.Environment(places)) == 0;
            wanted = true;
            Start();
            if (!worked) MessageBox.Show("The password couldn't be removed. Restart the PC and try again.", "Hemline");
        }

        bool StartsWithWindows() { using (RegistryKey key = Registry.CurrentUser.OpenSubKey(RunKey)) return key != null && key.GetValue("Hemline") != null; }

        public static void StartWithWindows(Places places, bool on)
        {
            using (RegistryKey key = Registry.CurrentUser.CreateSubKey(RunKey))
            {
                if (on) key.SetValue("Hemline", "\"" + places.Exe + "\" --background");
                else key.DeleteValue("Hemline", false);
            }
            // Where Windows keeps that someone switched it off in Task Manager.
            if (!on) using (RegistryKey key = Registry.CurrentUser.OpenSubKey(@"Software\Microsoft\Windows\CurrentVersion\Explorer\StartupApproved\Run", true)) if (key != null) key.DeleteValue("Hemline", false);
        }

        // --- The small window while it starts ---

        void Note(string title, string text)
        {
            CloseNote();
            var window = new Window(title);
            window.Page(Look.Title(title), Look.Text(text));
            window.FormClosed += (_, __) => { if (note == window) note = null; };
            note = window;
            window.Show();
        }

        void CloseNote()
        {
            Form old = note;
            note = null;
            if (old != null) old.Close();
        }

        protected override void Dispose(bool disposing)
        {
            EndServer();
            icon.Dispose();
            foreach (EventWaitHandle signal in signals) signal.Dispose();
            base.Dispose(disposing);
        }
    }
}
