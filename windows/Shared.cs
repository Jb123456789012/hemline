// Hemline for Windows. One program with a few jobs: Hemline-Setup.exe installs the app (Setup.cs), and the copy of it
// that setup leaves behind, Hemline.exe, runs the app from the hanger by the clock (Tray.cs). Both can remove it (Uninstall.cs).
// It's built by build.ps1 with the C# compiler that comes with Windows, so it's written in C# 5.
using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Linq;
using System.Net;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Windows.Forms;

[assembly: AssemblyTitle("Hemline")]
[assembly: AssemblyProduct("Hemline")]
[assembly: AssemblyCompany("Hemline")]

namespace Hemline
{
    static class Program
    {
        /// <summary>
        /// Updates from inside the app bring new app files, and this program stays the same. Raise this when they can't do
        /// without a newer one of these: everyone is then asked to download the setup file once more. See docs/developers.md.
        /// </summary>
        public const int Edition = 1;

        [STAThread]
        static int Main(string[] args)
        {
            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            ServicePointManager.SecurityProtocol |= SecurityProtocolType.Tls12;
            bool quiet = args.Contains("--quiet");
            Places places = Places.Find(args);
            Application.SetUnhandledExceptionMode(UnhandledExceptionMode.CatchException);
            Application.ThreadException += (_, e) => Commands.Explain(e.Exception, places);
            bool running = Tray.IsRunning(places);
            if (args.Contains("--uninstall")) return Uninstall.Run(places, quiet, args.Contains("--everything"));
            if (places.IsOwnCopy && !running) Installer.Repair(places);
            if (places.IsInstalledCopy || (places.IsOwnCopy && running)) return Tray.Run(places, args);
            return Setup.Run(places, quiet, args.Contains("--phones"));
        }
    }

    /// <summary>Where everything is kept. The clothes stay out of the program's folder, so an update never touches them.</summary>
    class Places
    {
        public string Program, Data;
        /// <summary>Installed with "--folder", to try setup without touching this PC: no icons, no entry in Windows, other ports.</summary>
        public bool Test;
        public int Port = 3000, ApiPort = 8765;

        public static Places Find(string[] args)
        {
            string here = Path.GetDirectoryName(Application.ExecutablePath);
            string test = Path.Combine(here, "test.txt");
            if (File.Exists(test))
            {
                string[] lines = File.ReadAllLines(test);
                return new Places { Program = here, Data = lines[0], Port = int.Parse(lines[1]), ApiPort = int.Parse(lines[2]), Test = true };
            }
            int folder = Array.IndexOf(args, "--folder");
            if (folder >= 0 && folder + 1 < args.Length)
            {
                string root = Path.GetFullPath(args[folder + 1]);
                return new Places { Program = Path.Combine(root, "Program"), Data = Path.Combine(root, "Data"), Port = 3099, ApiPort = 8799, Test = true };
            }
            string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            return new Places { Program = Path.Combine(local, "Programs", "Hemline"), Data = Path.Combine(local, "Hemline") };
        }

        public string App { get { return Path.Combine(Program, "app"); } }
        public string Exe { get { return Path.Combine(Program, "Hemline.exe"); } }
        public string Node { get { return Path.Combine(Program, "node", "node.exe"); } }
        public string Python { get { return Path.Combine(Program, "python", "python.exe"); } }
        public string Starter { get { return Path.Combine(App, "scripts", "run.mjs"); } }
        public string Log { get { return Path.Combine(Data, "hemline.log"); } }
        public string SetupLog { get { return Path.Combine(Data, "setup.log"); } }
        public bool IsInstalled { get { return File.Exists(Exe) && File.Exists(Starter); } }
        /// <summary>This is the program that setup put on the PC, and not the setup file itself.</summary>
        public bool IsOwnCopy { get { return string.Equals(Path.GetFullPath(Application.ExecutablePath), Path.GetFullPath(Exe), StringComparison.OrdinalIgnoreCase); } }
        public bool IsInstalledCopy { get { return IsInstalled && IsOwnCopy; } }
        /// <summary>For the signals between two copies of this program that run at the same time.</summary>
        public string Signal(string name) { return @"Local\Hemline." + name + (Test ? ".test" : ""); }

        // --- The few choices made outside the app itself ---

        string OptionsFile { get { return Path.Combine(Data, "windows.txt"); } }

        public bool Phones
        {
            get { return File.Exists(OptionsFile) && File.ReadAllLines(OptionsFile).Contains("phones=on"); }
            set
            {
                Directory.CreateDirectory(Data);
                File.WriteAllText(OptionsFile, value ? "phones=on\r\n" : "phones=off\r\n");
            }
        }
    }

    /// <summary>A message for the person at the PC. The log has the rest.</summary>
    class PlainError : Exception
    {
        public PlainError(string message, Exception why = null) : base(message, why) { }
    }

    static class Firewall
    {
        const string Rule = "Hemline";

        /// <summary>Whether phones may already reach the app through Windows' firewall.</summary>
        public static bool IsOpen(Places places)
        {
            return places.Test || Commands.Run("netsh", "advfirewall firewall show rule name=\"" + Rule + "\"", 15) == 0;
        }

        /// <summary>
        /// Lets devices on the same network, and the owner's own devices on Tailscale, open the pages. Windows asks for
        /// permission. The part behind the pages stays closed to them, which also keeps Windows from asking about it.
        /// </summary>
        public static bool Open(Places places)
        {
            if (IsOpen(places)) return true;
            string add = "netsh advfirewall firewall add rule name=\"" + Rule + "\" dir=in protocol=TCP ";
            string clear = "netsh advfirewall firewall delete rule name=all program=";
            return AsAdministrator(string.Join(" & ", new[]
            {
                clear + Quote(places.Node), clear + Quote(places.Python),
                add + "action=allow program=" + Quote(places.Node) + " localport=" + places.Port + " remoteip=localsubnet,100.64.0.0/10",
                add + "action=block program=" + Quote(places.Python),
            })) && IsOpen(places);
        }

        public static void Remove(Places places)
        {
            if (!places.Test && IsOpen(places)) AsAdministrator("netsh advfirewall firewall delete rule name=\"" + Rule + "\"");
        }

        static string Quote(string path) { return "\"" + path + "\""; }

        static bool AsAdministrator(string commands)
        {
            try
            {
                var info = new ProcessStartInfo("cmd.exe", "/c \"" + commands + "\"") { UseShellExecute = true, Verb = "runas", WindowStyle = ProcessWindowStyle.Hidden };
                using (Process process = Process.Start(info)) { process.WaitForExit(60000); return process.HasExited; }
            }
            catch (Win32Exception) { return false; } // they chose No
        }
    }

    static class Commands
    {
        /// <summary>Runs a program without a window and hands over what it says, line by line. Null as the exit code: it took too long.</summary>
        public static int? Run(string program, string arguments, int seconds, string folder = null, IDictionary<string, string> environment = null, Action<string> said = null, Func<bool> stop = null)
        {
            var info = new ProcessStartInfo(program, arguments) { UseShellExecute = false, CreateNoWindow = true, RedirectStandardOutput = true, RedirectStandardError = true, StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8 };
            if (folder != null) info.WorkingDirectory = folder;
            Clean(info, environment);
            using (Process process = new Process { StartInfo = info })
            {
                DataReceivedEventHandler hear = (_, e) => { if (e.Data != null && said != null) said(e.Data); };
                process.OutputDataReceived += hear;
                process.ErrorDataReceived += hear;
                try { process.Start(); }
                catch (Win32Exception e) { throw new PlainError(Blocked, e); }
                process.BeginOutputReadLine();
                process.BeginErrorReadLine();
                for (int waited = 0; !process.WaitForExit(200); waited += 200)
                {
                    if (waited < seconds * 1000 && !(stop != null && stop())) continue;
                    try { process.Kill(); } catch (InvalidOperationException) { }
                    return null;
                }
                process.WaitForExit(); // for the last lines
                return process.ExitCode;
            }
        }

        /// <summary>Windows refuses to start a part of the app. Nearly always that's a virus scanner, and it doesn't say so.</summary>
        public const string Blocked = "Something on this PC stopped a part of Hemline, most likely the virus scanner. Look there for a message about Hemline, then try again.";

        /// <summary>For anything that nobody saw coming, instead of the technical window that Windows shows.</summary>
        public static void Explain(Exception problem, Places places)
        {
            try { File.AppendAllText(places.SetupLog, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss ") + problem + "\r\n"); } catch (IOException) { }
            MessageBox.Show(problem is PlainError ? problem.Message : problem is Win32Exception ? Blocked : "Something unexpected went wrong. Your clothes and photos are safe. Restart the PC, then open Hemline again.", "Hemline");
        }

        /// <summary>Another Python or Node.js on this PC must not get mixed up with the app's own.</summary>
        public static void Clean(ProcessStartInfo info, IDictionary<string, string> environment)
        {
            foreach (string name in info.EnvironmentVariables.Keys.Cast<string>().ToArray())
                if (name.StartsWith("PYTHON", StringComparison.OrdinalIgnoreCase) || name.StartsWith("NODE_", StringComparison.OrdinalIgnoreCase)) info.EnvironmentVariables.Remove(name);
            info.EnvironmentVariables["PYTHONUTF8"] = "1";
            info.EnvironmentVariables["PYTHONNOUSERSITE"] = "1";
            if (environment == null) return;
            foreach (KeyValuePair<string, string> pair in environment) info.EnvironmentVariables[pair.Key] = pair.Value;
        }
    }

    /// <summary>Everything started inside it ends with this program, also when this program crashes.</summary>
    class Job : IDisposable
    {
        IntPtr handle;

        public Job()
        {
            handle = CreateJobObject(IntPtr.Zero, null);
            var limits = new ExtendedLimits();
            limits.Basic.LimitFlags = 0x2000; // kill on close
            int size = Marshal.SizeOf(limits);
            IntPtr memory = Marshal.AllocHGlobal(size);
            try
            {
                Marshal.StructureToPtr(limits, memory, false);
                if (!SetInformationJobObject(handle, 9, memory, (uint)size)) throw new Win32Exception();
            }
            finally { Marshal.FreeHGlobal(memory); }
        }

        public void Add(Process process) { AssignProcessToJobObject(handle, process.Handle); }

        public void Dispose()
        {
            if (handle != IntPtr.Zero) CloseHandle(handle);
            handle = IntPtr.Zero;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct BasicLimits
        {
            public long PerProcessUserTimeLimit, PerJobUserTimeLimit;
            public uint LimitFlags;
            public UIntPtr MinimumWorkingSetSize, MaximumWorkingSetSize;
            public uint ActiveProcessLimit;
            public UIntPtr Affinity;
            public uint PriorityClass, SchedulingClass;
        }

        [StructLayout(LayoutKind.Sequential)]
        struct ExtendedLimits
        {
            public BasicLimits Basic;
            public ulong Read1, Read2, Read3, Read4, Read5, Read6;
            public UIntPtr ProcessMemoryLimit, JobMemoryLimit, PeakProcessMemoryUsed, PeakJobMemoryUsed;
        }

        [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)] static extern IntPtr CreateJobObject(IntPtr attributes, string name);
        [DllImport("kernel32.dll", SetLastError = true)] static extern bool SetInformationJobObject(IntPtr job, int kind, IntPtr info, uint size);
        [DllImport("kernel32.dll", SetLastError = true)] static extern bool AssignProcessToJobObject(IntPtr job, IntPtr process);
        [DllImport("kernel32.dll", SetLastError = true)] static extern bool CloseHandle(IntPtr handle);
    }

    /// <summary>The look of the app, for the few windows outside it.</summary>
    static class Look
    {
        public static readonly Color Accent = Color.FromArgb(0x5c, 0x12, 0x26), Ink = Color.FromArgb(0x26, 0x0d, 0x13), Muted = Color.FromArgb(0x70, 0x5a, 0x5e), Line = Color.FromArgb(0xdd, 0xd1, 0xd2);

        public static Stream Resource(string name) { return Assembly.GetExecutingAssembly().GetManifestResourceStream(name); }
        public static Icon Icon() { using (Stream s = Resource("hemline.ico")) return new Icon(s); }
        public static Icon SmallIcon() { using (Stream s = Resource("hemline.ico")) return new Icon(s, SystemInformation.SmallIconSize); }

        public static Label Title(string text) { return new Label { Text = text, AutoSize = true, Font = new Font("Georgia", 21f), ForeColor = Ink, Margin = new Padding(0, 0, 0, 10) }; }

        public static Label Text(string text, bool small = false)
        {
            return new Label { Text = text, AutoSize = true, MaximumSize = new Size(350, 0), Font = new Font("Segoe UI", small ? 9f : 10.5f), ForeColor = small ? Muted : Ink, Margin = new Padding(small ? 3 : 2, 0, 0, small ? 10 : 16), UseMnemonic = false };
        }

        public static Button Button(string text, bool primary, Action click)
        {
            var button = new Button { Text = text, AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, Padding = new Padding(14, 6, 14, 6), Margin = new Padding(6, 4, 4, 0), Font = new Font("Segoe UI Semibold", 10.5f), FlatStyle = FlatStyle.Flat, UseVisualStyleBackColor = false };
            button.BackColor = primary ? Accent : Color.White;
            button.ForeColor = primary ? Color.White : Ink;
            button.FlatAppearance.BorderColor = primary ? Accent : Line;
            button.Click += (_, __) => click();
            return button;
        }

        public static FlowLayoutPanel Row(params Control[] controls)
        {
            var row = new FlowLayoutPanel { AutoSize = true, AutoSizeMode = AutoSizeMode.GrowAndShrink, WrapContents = false, Margin = new Padding(0) };
            row.Controls.AddRange(controls);
            return row;
        }
    }

    /// <summary>A window with the brand on the left and one thing to read or do on the right.</summary>
    class Window : Form
    {
        readonly FlowLayoutPanel page;

        public Window(string title)
        {
            SuspendLayout();
            AutoScaleDimensions = new SizeF(96f, 96f);
            AutoScaleMode = AutoScaleMode.Dpi;
            Text = title;
            Icon = Look.Icon();
            BackColor = Color.White;
            ClientSize = new Size(660, 400);
            FormBorderStyle = FormBorderStyle.FixedSingle;
            MaximizeBox = false;
            StartPosition = FormStartPosition.CenterScreen;
            var art = new PictureBox { Bounds = new Rectangle(0, 0, 240, 400), SizeMode = PictureBoxSizeMode.StretchImage, BackColor = Look.Accent, AccessibleName = "Hemline" };
            using (Stream s = Look.Resource("art.png")) art.Image = new Bitmap(s);
            page = new FlowLayoutPanel { Bounds = new Rectangle(272, 44, 372, 340), FlowDirection = FlowDirection.TopDown, WrapContents = false };
            Controls.Add(page);
            Controls.Add(art);
            ResumeLayout(false);
            PerformAutoScale();
        }

        /// <summary>How much larger things are drawn on this screen.</summary>
        protected float Zoom { get { return page.Width / 372f; } }

        public void Page(params Control[] controls)
        {
            page.SuspendLayout();
            foreach (Control old in page.Controls.Cast<Control>().ToArray()) old.Dispose();
            page.Controls.Clear();
            foreach (Control control in controls)
            {
                // Sizes in dots; the fonts grow by themselves.
                if (Zoom != 1f) control.Scale(new SizeF(Zoom, Zoom));
                if (control is Label && !control.MaximumSize.IsEmpty) control.MaximumSize = new Size((int)(350 * Zoom), 0);
                page.Controls.Add(control);
            }
            page.ResumeLayout(true);
            Button first = Buttons(page).FirstOrDefault();
            AcceptButton = first;
            if (first != null) first.Select();
        }

        protected static IEnumerable<Button> Buttons(Control parent)
        {
            foreach (Control child in parent.Controls)
            {
                if (child is Button) yield return (Button)child;
                foreach (Button button in Buttons(child)) yield return button;
            }
        }
    }

    class Bar : Control
    {
        double value;
        public Bar() { Size = new Size(350, 6); Margin = new Padding(6, 4, 0, 18); DoubleBuffered = true; AccessibleRole = AccessibleRole.ProgressBar; AccessibleName = "Progress"; }
        public double Value
        {
            get { return value; }
            set { this.value = Math.Max(0, Math.Min(1, value)); AccessibleDescription = (int)(this.value * 100) + "%"; Invalidate(); }
        }
        protected override void OnPaint(PaintEventArgs e)
        {
            e.Graphics.Clear(Color.FromArgb(0xec, 0xe4, 0xe4));
            using (var brush = new SolidBrush(Look.Accent)) e.Graphics.FillRectangle(brush, 0, 0, (float)(Width * value), Height);
        }
    }
}
