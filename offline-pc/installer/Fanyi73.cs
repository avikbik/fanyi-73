// Fānyì 73 for Windows: the program the Start menu and Desktop shortcuts open (installed by Fanyi73-Setup.exe).
// It serves the app from its own folder on this PC only (http://localhost:7373, no internet needed), opens it in its
// own window with Microsoft Edge or Google Chrome, and stops by itself when that window is closed. No black window.
// The browser keeps the app's data (progress, voice packs) in its own folder: %LOCALAPPDATA%\Fanyi73\Browser.
// Built with the C# compiler that comes with Windows (.NET Framework 4), so it needs nothing else installed.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Net;
using System.Text;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: System.Reflection.AssemblyTitle("Fanyi 73")]
[assembly: System.Reflection.AssemblyProduct("Fanyi 73")]
[assembly: System.Reflection.AssemblyCopyright("(c) Bikash Thapa. All rights reserved.")]
[assembly: System.Reflection.AssemblyVersion("1.0.0.0")]

static class Fanyi73 {
  const int Port = 7373;
  static readonly string Url = "http://localhost:" + Port + "/fanyi-73/";
  static string Home, Root, Data, Profile, LogFile;
  static byte[] PcId;
  static readonly Dictionary<string, string> Types = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase) {
    {".html","text/html; charset=utf-8"},{".js","text/javascript"},{".mjs","text/javascript"},{".json","application/json"},
    {".wasm","application/wasm"},{".webmanifest","application/manifest+json"},{".png","image/png"},{".css","text/css"},
    {".wav","audio/wav"},{".txt","text/plain; charset=utf-8"},{".gz","application/gzip"},{".svg","image/svg+xml"},
    {".jpg","image/jpeg"},{".woff2","font/woff2"},{".ico","image/x-icon"},{".mp3","audio/mpeg"}};

  static void Log(string s) {
    try { File.AppendAllText(LogFile, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss") + "  " + s + Environment.NewLine); } catch { }
  }

  [STAThread]
  static int Main(string[] args) {
    Home = AppDomain.CurrentDomain.BaseDirectory;
    Root = Path.GetFullPath(Path.Combine(Home, "site"));
    Data = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Fanyi73");
    Profile = Path.Combine(Data, "Browser");
    try { Directory.CreateDirectory(Profile); } catch { }
    LogFile = Path.Combine(Data, "launcher.log");
    try { if (File.Exists(LogFile) && new FileInfo(LogFile).Length > 200000) File.Delete(LogFile); } catch { }
    bool noBrowser = Environment.GetEnvironmentVariable("FANYI_NO_BROWSER") == "1";
    Log("start " + Home);

    if (!Directory.Exists(Root)) { Fail("Fanyi 73's files are missing from " + Root + ". Please install it again."); return 2; }
    string browser = FindBrowser();
    if (browser == null && !noBrowser) {
      Fail("Fanyi 73 needs Microsoft Edge or Google Chrome, and neither was found on this PC.\n\nWindows 10 and 11 normally include Microsoft Edge. Please ask your IT team to install it.");
      return 3;
    }

    HttpListener listener = new HttpListener();
    listener.Prefixes.Add("http://localhost:" + Port + "/");
    try { listener.Start(); }
    catch (Exception e) {
      // Already running (opened twice): open another window and leave the running copy to serve it.
      if (IsOurs()) { Log("already running"); if (!noBrowser) OpenWindow(browser); return 0; }
      Log("port busy: " + e.Message);
      Fail("Fanyi 73 couldn't start because another program on this PC is using its port (" + Port + "). Restart the PC and try again.");
      return 4;
    }
    PcId = Encoding.UTF8.GetBytes("{\"id\":\"" + MachineId() + "\"}");
    Thread server = new Thread(delegate () { Serve(listener); });
    server.IsBackground = true; server.Start();
    Log("serving " + Root);

    if (noBrowser) {
      // Tests: run until the stop file appears.
      string stop = Path.Combine(Data, "stop");
      try { File.Delete(stop); } catch { }
      while (!File.Exists(stop)) Thread.Sleep(500);
      try { File.Delete(stop); } catch { }
      return 0;
    }
    OpenWindow(browser);
    // Wait while the app's window is open. The browser holds the file "lockfile" in its data folder while it runs.
    string lockFile = Path.Combine(Profile, "lockfile");
    DateTime started = DateTime.Now;
    while (!Locked(lockFile) && (DateTime.Now - started).TotalSeconds < 30) Thread.Sleep(500);
    int free = 0;
    while (free < 3) { Thread.Sleep(1000); free = Locked(lockFile) ? 0 : free + 1; }
    Log("window closed, stopping");
    try { listener.Stop(); } catch { }
    return 0;
  }

  static bool Locked(string f) {
    if (!File.Exists(f)) return false;
    try { using (new FileStream(f, FileMode.Open, FileAccess.ReadWrite, FileShare.None)) { } return false; }
    catch (IOException) { return true; }
    catch { return false; }
  }

  static string FindBrowser() {
    string pf = Environment.GetEnvironmentVariable("ProgramFiles") ?? "", pf86 = Environment.GetEnvironmentVariable("ProgramFiles(x86)") ?? "",
      la = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
    string[] list = {
      Path.Combine(pf86, @"Microsoft\Edge\Application\msedge.exe"), Path.Combine(pf, @"Microsoft\Edge\Application\msedge.exe"),
      Path.Combine(pf, @"Google\Chrome\Application\chrome.exe"), Path.Combine(pf86, @"Google\Chrome\Application\chrome.exe"),
      Path.Combine(la, @"Google\Chrome\Application\chrome.exe") };
    foreach (string b in list) if (b.Length > 0 && File.Exists(b)) return b;
    return null;
  }

  static void OpenWindow(string browser) {
    string a = "--app=" + Url + " --user-data-dir=\"" + Profile + "\" --no-first-run --no-default-browser-check --disable-background-mode" +
      " --disable-features=msEdgeStartupBoost,msImplicitSignin --autoplay-policy=no-user-gesture-required --window-size=1100,860";
    Log("open " + browser);
    try { Process.Start(new ProcessStartInfo(browser, a) { UseShellExecute = false }); }
    catch (Exception e) { Log("browser failed: " + e.Message); Fail("Fanyi 73 couldn't open its window: " + e.Message); }
  }

  static bool IsOurs() {
    try {
      HttpWebRequest r = (HttpWebRequest)WebRequest.Create("http://localhost:" + Port + "/__pcid");
      r.Timeout = 3000; r.Proxy = null;
      using (WebResponse res = r.GetResponse()) using (StreamReader sr = new StreamReader(res.GetResponseStream())) return sr.ReadToEnd().Contains("\"id\"");
    } catch { return false; }
  }

  // This computer's own fixed id, for the product code (the app turns it into a Request ID; it never leaves this PC).
  // The same as the CD starter (tools/server.ps1) reads, so a code works with either.
  static string MachineId() {
    string id = "";
    try {
      using (RegistryKey k = RegistryKey.OpenBaseKey(RegistryHive.LocalMachine, RegistryView.Registry64).OpenSubKey(@"SOFTWARE\Microsoft\Cryptography"))
        if (k != null) id = Convert.ToString(k.GetValue("MachineGuid"));
    } catch { }
    StringBuilder sb = new StringBuilder();
    foreach (char c in id ?? "") if (char.IsLetterOrDigit(c) && c < 128 || c == '-') sb.Append(c);
    return sb.ToString();
  }

  static void Serve(HttpListener l) {
    while (l.IsListening) {
      HttpListenerContext ctx;
      try { ctx = l.GetContext(); } catch { return; }
      ThreadPool.QueueUserWorkItem(delegate (object o) { Handle((HttpListenerContext)o); }, ctx);
    }
  }

  static void Handle(HttpListenerContext ctx) {
    HttpListenerResponse res = ctx.Response;
    try {
      string path = Uri.UnescapeDataString(ctx.Request.Url.AbsolutePath);
      if (path == "/" || path == "/fanyi-73") { res.Redirect(Url); res.Close(); return; }
      if (path == "/__pcid") { res.ContentType = "application/json"; res.Headers.Add("Cache-Control", "no-store"); res.ContentLength64 = PcId.Length; res.OutputStream.Write(PcId, 0, PcId.Length); res.Close(); return; }
      string file = Path.GetFullPath(Path.Combine(Root, path.TrimStart('/').Replace('/', '\\')));
      if (!file.StartsWith(Root + "\\", StringComparison.OrdinalIgnoreCase) && !file.Equals(Root, StringComparison.OrdinalIgnoreCase)) { res.StatusCode = 403; res.Close(); return; }
      if (Directory.Exists(file)) file = Path.Combine(file, "index.html");
      if (!File.Exists(file)) { res.StatusCode = 404; res.Close(); return; }
      string type;
      res.ContentType = Types.TryGetValue(Path.GetExtension(file), out type) ? type : "application/octet-stream";
      res.Headers.Add("Cache-Control", "no-cache");
      using (FileStream fs = File.OpenRead(file)) { res.ContentLength64 = fs.Length; fs.CopyTo(res.OutputStream, 1 << 20); }
      res.Close();
    } catch { try { res.Abort(); } catch { } }
  }

  static void Fail(string msg) {
    Log("error: " + msg);
    try { MessageBox.Show(msg, "Fanyi 73", MessageBoxButtons.OK, MessageBoxIcon.Warning); } catch { }
  }
}
