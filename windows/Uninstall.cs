// Takes Hemline off the PC again. Someone can start it from the Start menu, from Installed apps in Windows, from the hanger
// by the clock, from the app itself or by opening Hemline-Setup.exe once more.
using Microsoft.Win32;
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Threading;
using System.Windows.Forms;

namespace Hemline
{
    /// <summary>
    /// The work itself, without a window. It only deletes what Hemline made, by name, so a file that someone else put in one
    /// of its folders stays. Programs that Hemline works with, such as Tailscale or a ComfyUI that was there before, stay too.
    /// </summary>
    static class Removal
    {
        static readonly string[] Parts = { "app", "node", "python" };

        /// <summary>Whether there's anything of the program to remove, also when an earlier try stopped halfway.</summary>
        public static bool IsNeeded(Places places)
        {
            return File.Exists(places.Exe) || Parts.Any(name => Directory.Exists(Path.Combine(places.Program, name)));
        }

        public static bool HasClothes(Places places)
        {
            string photos = Path.Combine(places.Data, "storage");
            return File.Exists(Path.Combine(places.Data, "data", "wardrobe.db")) || (Directory.Exists(photos) && Directory.EnumerateFiles(photos, "*", SearchOption.AllDirectories).Any());
        }

        /// <summary>Raises a PlainError when something is still in use. Then it can be started again, and carries on.</summary>
        /// <param name="clothes">Delete everyone's clothes and photos too.</param>
        public static void Run(Places places, bool clothes, Action<string, double> progress)
        {
            progress("Closing Hemline", 0);
            // Asked first, because Tailscale is told by the app's own files.
            if (File.Exists(Path.Combine(places.Data, "data", "tailscale.txt"))) Ask(places, "tailscale", 60);
            if (!Tray.Close(places)) throw new PlainError("Hemline is still open. Right-click the hanger by the clock, choose Close Hemline, then try again.");

            var folders = new List<string>();
            foreach (string name in Parts) folders.AddRange(new[] { name, name + ".new", name + ".old" }.Select(n => Path.Combine(places.Program, n)));
            // The try-on program and the picture model can be downloaded again. They're many times larger than the clothes.
            folders.AddRange(new[] { "downloads", "update", "comfyui", @"data\models" }.Select(n => Path.Combine(places.Data, n)));
            var files = new List<string> { Path.Combine(places.Program, "trial.txt") };
            files.AddRange(new[] { "hemline.log", "hemline.old.log", "windows.txt", "update.txt", @"data\comfyui.log", @"data\comfyui.old.log", @"data\comfyui-setup.log", @"data\tailscale.txt" }.Select(n => Path.Combine(places.Data, n)));
            if (clothes) folders.AddRange(new[] { "data", "storage" }.Select(n => Path.Combine(places.Data, n)));

            folders = folders.Where(Directory.Exists).ToList();
            for (int i = 0; i < folders.Count; i++)
            {
                progress("Removing the files", 0.05 + 0.85 * i / folders.Count);
                DeleteFolder(folders[i]);
            }
            foreach (string file in files) DeleteFile(file);

            if (!places.Test)
            {
                if (Firewall.IsOpen(places))
                {
                    progress("Windows now asks whether Windows Command Processor may make changes. This removes the permission for your phone. Choose Yes.", 0.95);
                    Firewall.Remove(places);
                }
                // Last, so Windows still lists Hemline when something above didn't work.
                Shortcuts.Remove();
                Tray.StartWithWindows(places, false);
                Registry.CurrentUser.DeleteSubKeyTree(Uninstall.Key, false);
            }
            DeleteFile(places.SetupLog);
            progress("Removing the files", 1);
            DeleteTheRest(places);
        }

        /// <summary>Has the app's own code do something, see backend/app/leaving.py. False when it didn't work.</summary>
        public static bool Ask(Places places, string what, int seconds)
        {
            if (!File.Exists(places.Python)) return false;
            try { return Commands.Run(places.Python, "-m app.leaving " + what, seconds, Path.Combine(places.App, "backend"), Starting.Environment(places), line => Log(places, "  " + line)) == 0; }
            catch (PlainError) { return false; }
        }

        static void DeleteFolder(string folder)
        {
            // By Windows' own command: it also deletes read-only files and very long names, and of a link only the link.
            for (int attempt = 1; Directory.Exists(folder); attempt++)
            {
                Commands.Run("cmd.exe", "/d /c rd /s /q \"\\\\?\\" + folder + "\"", 1800);
                if (!Directory.Exists(folder)) return;
                if (attempt == 20) throw new PlainError(InUse);
                Thread.Sleep(500); // a virus scanner can hold files for a moment
            }
        }

        static void DeleteFile(string file)
        {
            for (int attempt = 1; File.Exists(file); attempt++)
            {
                try { File.SetAttributes(file, FileAttributes.Normal); File.Delete(file); }
                catch (Exception e)
                {
                    if (!(e is IOException || e is UnauthorizedAccessException)) throw;
                    if (attempt == 20) throw new PlainError(InUse, e);
                    Thread.Sleep(500);
                }
            }
        }

        const string InUse = "Windows is still using one of Hemline's files. Try again. If that doesn't work, restart the PC first.";

        /// <summary>A program can't delete itself while it runs, so this waits until it has ended. The folders only go if they're empty.</summary>
        static void DeleteTheRest(Places places)
        {
            if (!places.IsOwnCopy)
            {
                DeleteFile(places.Exe);
                DeleteFile(Path.Combine(places.Program, "test.txt"));
                foreach (string folder in new[] { places.Program, places.Data }) if (Directory.Exists(folder) && !Directory.EnumerateFileSystemEntries(folder).Any()) DeleteFolder(folder);
                return;
            }
            string exe = "\"" + places.Exe + "\"";
            string after = "for /l %i in (1,1,30) do @if exist " + exe + " (ping -n 2 127.0.0.1 >nul & del /q " + exe + ")";
            after = string.Join(" & ", new[] { after, "del /q \"" + Path.Combine(places.Program, "test.txt") + "\"", "rmdir \"" + places.Program + "\"", "rmdir \"" + places.Data + "\"" });
            AppDomain.CurrentDomain.ProcessExit += (_, __) => Process.Start(new ProcessStartInfo("cmd.exe", "/d /c \"" + after + "\"") { UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = Path.GetTempPath() });
        }

        public static void Log(Places places, string text)
        {
            try { File.AppendAllText(places.SetupLog, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss ") + text + "\r\n"); }
            catch (IOException) { }
        }
    }

    static class Uninstall
    {
        public const string Key = @"Software\Microsoft\Windows\CurrentVersion\Uninstall\Hemline";

        /// <param name="everything">Without a window: also delete the clothes.</param>
        public static int Run(Places places, bool quiet, bool everything)
        {
            if (!Removal.IsNeeded(places)) return 1;
            if (!quiet)
            {
                bool first;
                using (var open = new Mutex(true, places.Signal("removing"), out first))
                {
                    if (!first) return 0; // the window is open already
                    using (var window = new RemoveWindow(places)) Application.Run(window);
                    open.ReleaseMutex();
                }
                return 0;
            }
            try { Removal.Run(places, everything, (_, __) => { }); return 0; }
            catch (Exception e) { Removal.Log(places, "Removing failed: " + e); return 1; }
        }
    }

    class RemoveWindow : Window
    {
        readonly Places places;
        readonly bool hasClothes;
        bool working, clothes;

        public RemoveWindow(Places places) : base("Remove Hemline")
        {
            this.places = places;
            hasClothes = Removal.HasClothes(places);
            Load += (_, __) => { if (hasClothes) Choose(); else JustAsk(); };
            Shown += (_, __) => { TopMost = true; Activate(); TopMost = false; }; // it can be asked for from the browser, which is in front then
            FormClosing += (_, e) => e.Cancel = working && e.CloseReason == CloseReason.UserClosing;
        }

        void Choose()
        {
            RadioButton keep = Choice("Keep my clothes and photos", !clothes), delete = Choice("Delete them too", clothes);
            Page(
                Look.Title("Remove Hemline"),
                Look.Text("What should happen to your clothes and photos?"),
                keep, Under("They'll stay on this PC. You'll see them again if you reinstall Hemline."),
                delete, Under("This includes everyone who uses Hemline on this PC."),
                Look.Row(
                    Look.Button("Remove Hemline", true, () => { clothes = delete.Checked; if (clothes) Confirm(); else Start(); }),
                    Look.Button("Cancel", false, Close)));
            (clothes ? delete : keep).Select();
        }

        static RadioButton Choice(string text, bool on)
        {
            return new RadioButton { Text = text, Checked = on, AutoSize = true, Font = new Font("Segoe UI Semibold", 10.5f), ForeColor = Look.Ink, Margin = new Padding(6, 0, 0, 0) };
        }

        static Label Under(string text)
        {
            Label label = Look.Text(text, true);
            label.MaximumSize = new Size(326, 0);
            label.Margin = new Padding(24, 0, 0, 12);
            return label;
        }

        /// <summary>For someone who never got as far as adding clothes.</summary>
        void JustAsk()
        {
            clothes = true; // the empty folders for them go too
            Page(Look.Title("Remove Hemline"), Look.Text("This takes Hemline off this PC."), Look.Row(Look.Button("Remove Hemline", true, Start), Look.Button("Cancel", false, Close)));
        }

        /// <summary>One more question before anything is gone for good.</summary>
        void Confirm()
        {
            Label saved = Look.Text("The copy is one file. You can restore it in Hemline later.", true);
            Button save = Look.Button("Save a copy first", false, () => Save(saved));
            save.Enabled = File.Exists(places.Python);
            Page(
                Look.Title("Delete everything?"),
                Look.Text("This deletes everyone's clothes, photos and outfits from this PC. This can't be undone."),
                save, saved,
                Look.Row(Look.Button("Go back", true, Choose), Look.Button("Delete everything", false, Start)));
        }

        void Save(Label told)
        {
            string path;
            using (var dialog = new SaveFileDialog { Title = "Save a copy", FileName = "Hemline backup " + DateTime.Now.ToString("yyyy-MM-dd") + ".zip", Filter = "Hemline backup|*.zip", InitialDirectory = Environment.GetFolderPath(Environment.SpecialFolder.MyDocuments) })
            {
                if (dialog.ShowDialog(this) != DialogResult.OK) return;
                path = Path.GetFullPath(dialog.FileName);
            }
            foreach (string own in new[] { places.Program, places.Data })
                if (path.StartsWith(Path.GetFullPath(own) + "\\", StringComparison.OrdinalIgnoreCase)) { told.Text = "That folder will be deleted too. Choose another one, such as Documents."; return; }
            told.Text = "Saving. This can take a few minutes.";
            Work(() => { if (!Removal.Ask(places, "backup \"" + path + "\"", 3600)) throw new PlainError("The copy couldn't be saved. Your clothes and photos are still here. Try another folder or drive."); },
                problem => told.Text = problem == null ? "Saved as " + Path.GetFileName(path) + "." : Message(problem));
        }

        void Start()
        {
            var step = Look.Text("Closing Hemline");
            var bar = new Bar();
            Page(Look.Title("Removing Hemline"), step, bar, Look.Text("This can take a few minutes.", true));
            Work(() => Removal.Run(places, clothes, (text, now) => BeginInvoke((Action)(() => { step.Text = text; bar.Value = now; }))),
                problem => { if (problem == null) Finish(); else Failed(problem); });
        }

        /// <summary>Away from the window, so it stays awake. Nothing can be pressed in the meantime.</summary>
        void Work(Action work, Action<Exception> then)
        {
            working = true;
            foreach (Button button in Buttons(this)) button.Enabled = false;
            new Thread(() =>
            {
                Exception problem = null;
                try { work(); }
                catch (Exception e) { problem = e; Removal.Log(places, "Failed: " + e); }
                BeginInvoke((Action)(() =>
                {
                    working = false;
                    foreach (Button button in Buttons(this)) button.Enabled = true;
                    then(problem);
                }));
            }) { IsBackground = true }.Start();
        }

        static string Message(Exception problem) { return problem is PlainError ? problem.Message : "Something went wrong. Restart the PC, then try again."; }

        void Finish()
        {
            Activate();
            Button close = Look.Button("Close", true, Close);
            Label rest = Look.Text("If you added Hemline to your phone, delete its icon there.", true);
            if (clothes)
                Page(Look.Title("Hemline has been removed"), Look.Text("Thanks for trying it." + (hasClothes ? " Your clothes and photos have been deleted too. If you saved a copy, it's still where you put it." : "")), rest, close);
            else
                Page(Look.Title("Hemline has been removed"), Look.Text("Your clothes and photos are still on this PC. You'll see them again if you reinstall Hemline."), rest,
                    Look.Row(close, Look.Button("Show folder", false, () => Process.Start("explorer.exe", "\"" + places.Data + "\""))));
        }

        void Failed(Exception problem)
        {
            Page(Look.Title("Some files couldn't be removed"), Look.Text(Message(problem)), Look.Row(Look.Button("Try again", true, Start), Look.Button("Close", false, Close)));
        }
    }
}
