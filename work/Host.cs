// Windows .NET Framework 4.8. Build with compile.ps1. No network listener outside loopback.
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Globalization;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Win32.SafeHandles;

[assembly: AssemblyTitle("叠句 PromptFold")]
[assembly: AssemblyProduct("PromptFold")]
[assembly: AssemblyVersion("1.0.0.0")]

internal static class Host
{
    const int MaxBody = 192 * 1024;
#if HOST_TEST_ONLY
    const int CloseSeconds = 2, AiSeconds = 4, IdleSeconds = 15;
#else
    const int CloseSeconds = 18, AiSeconds = 150, IdleSeconds = 600;
#endif
    static readonly UTF8Encoding Utf8 = new UTF8Encoding(false, true);
    static readonly object Gate = new object();
    static readonly Stopwatch Clock = Stopwatch.StartNew();
    static readonly Semaphore Slots = new Semaphore(16, 16);
    static readonly Queue<long> Recent = new Queue<long>();
    static readonly string Token = Secret(), Entry = "/?session=" + Secret();
    static string Authority, Origin, Page, Instructions, Codex;
    static long Deadline;
    static bool Busy, Cancelled, Stopping;
    static Process Child;

    static string Secret()
    {
        byte[] bytes = new byte[32];
        using (RandomNumberGenerator rng = RandomNumberGenerator.Create()) rng.GetBytes(bytes);
        return BitConverter.ToString(bytes).Replace("-", "").ToLowerInvariant();
    }

    static string Resource(string name)
    {
        using (Stream input = Assembly.GetExecutingAssembly().GetManifestResourceStream(name))
        using (StreamReader reader = new StreamReader(input, Utf8)) return reader.ReadToEnd();
    }

    static string FindCodex()
    {
#if HOST_TEST_ONLY
        string mock = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "mock.exe");
        return File.Exists(mock) ? mock : null;
#else
        // Never resolve executables relative to a downloaded EXE, a document or the current folder.
        string local = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
        string root = Path.Combine(local, @"OpenAI\Codex\bin");
        string found = null;
        DateTime latest = DateTime.MinValue;
        try
        {
            if (Directory.Exists(root))
            {
                foreach (string folder in Directory.GetDirectories(root))
                {
                    string path = Path.Combine(folder, "codex.exe");
                    if (File.Exists(path) && File.GetLastWriteTimeUtc(path) > latest)
                    {
                        found = path;
                        latest = File.GetLastWriteTimeUtc(path);
                    }
                }
            }
        }
        catch (IOException) { }
        catch (UnauthorizedAccessException) { }
        if (found != null) return found;
        string[] paths = {
            Path.Combine(root, "codex.exe"),
            Path.Combine(local, @"Programs\Codex\resources\codex.exe"),
            Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile), @".local\bin\codex.exe")
        };
        foreach (string path in paths) if (File.Exists(path)) return path;
        return null;
#endif
    }

    static void Launch(string url)
    {
        foreach (Environment.SpecialFolder folder in new[] { Environment.SpecialFolder.ProgramFilesX86, Environment.SpecialFolder.ProgramFiles })
        {
            string edge = Path.Combine(Environment.GetFolderPath(folder), @"Microsoft\Edge\Application\msedge.exe");
            if (!File.Exists(edge)) continue;
            try
            {
                using (Process.Start(new ProcessStartInfo(edge, "--app=" + url) { UseShellExecute = false })) { }
                return;
            }
            catch (System.ComponentModel.Win32Exception) { }
        }
        using (Process.Start(new ProcessStartInfo(url) { UseShellExecute = true })) { }
    }

    [STAThread]
    static int Main(string[] args)
    {
        bool silent = args.Length == 1 && args[0] == "--no-browser";
        TcpListener server = new TcpListener(IPAddress.Loopback, 0);
        try
        {
            Page = Resource("app.html").Replace("__PROMPTFOLD_HOST__", Token);
            Instructions = Resource("instructions.txt").Trim();
            Codex = FindCodex();
            server.ExclusiveAddressUse = true;
            server.Start(24);
            Authority = "127.0.0.1:" + ((IPEndPoint)server.LocalEndpoint).Port;
            Origin = "http://" + Authority;
            Deadline = Clock.ElapsedMilliseconds + IdleSeconds * 1000L;
            if (silent)
            {
                using (StreamWriter output = new StreamWriter(Console.OpenStandardOutput(), Utf8))
                    output.WriteLine(Origin + Entry);
            }
            else Launch(Origin + Entry);

            while (true)
            {
                lock (Gate)
                {
                    if (Clock.ElapsedMilliseconds >= Deadline)
                    {
                        Stopping = true;
                        CancelLocked();
                        // Give the request worker time to delete its private result file.
                        if (Busy) Monitor.Wait(Gate, 3500);
                        break;
                    }
                }
                if (!server.Server.Poll(250000, SelectMode.SelectRead)) continue;
                TcpClient client = server.AcceptTcpClient();
                if (Slots.WaitOne(0)) ThreadPool.QueueUserWorkItem(Serve, client);
                else client.Close();
            }
            return 0;
        }
        catch (Exception)
        {
            if (!silent) MessageBox.Show("启动失败。请检查本机浏览器和本地回环连接是否可用。", "叠句 PromptFold", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
        finally { server.Stop(); }
    }

    static void Serve(object state)
    {
        try
        {
            using (TcpClient client = (TcpClient)state)
            {
                client.ReceiveTimeout = 5000;
                client.SendTimeout = 5000;
                using (NetworkStream stream = client.GetStream())
                {
                    try { Request(stream); }
                    catch (BadRequest e)
                    {
                        Error(stream, e.Code, e.Message);
                        // Flush the rejection even when a client is still sending a rejected body.
                        client.Client.Shutdown(SocketShutdown.Send);
                        client.ReceiveTimeout = 300;
                        byte[] discard = new byte[8192];
                        long until = Clock.ElapsedMilliseconds + 300;
                        for (int left = MaxBody * 2; left > 0 && Clock.ElapsedMilliseconds < until;)
                        {
                            int n = stream.Read(discard, 0, discard.Length);
                            if (n == 0) break;
                            left -= n;
                        }
                    }
                    catch (IOException) { }
                    catch (Exception) { Error(stream, 500, "本次请求未完成，请重试。"); }
                }
            }
        }
        catch (Exception) { /* Client closed or navigated away. */ }
        finally { Slots.Release(); }
    }

    sealed class BadRequest : Exception
    {
        public readonly int Code;
        public BadRequest(int code, string msg) : base(msg) { Code = code; }
    }

    static bool HeaderIs(Dictionary<string, string> headers, string name, string value)
    {
        string actual;
        return headers.TryGetValue(name, out actual) && actual == value;
    }

    // One request per connection. Do not accept chunking, pipelining, duplicate headers or absolute URLs.
    static void Request(NetworkStream stream)
    {
        const int HeaderLimit = 16384;
        long end = Clock.ElapsedMilliseconds + 8000;
        byte[] buffer = new byte[HeaderLimit];
        int total = 0, split = -1;
        while (split < 0)
        {
            if (total == HeaderLimit || Clock.ElapsedMilliseconds > end) throw new BadRequest(400, "请求头无效。");
            int n = stream.Read(buffer, total, HeaderLimit - total);
            if (n == 0) return;
            int start = Math.Max(0, total - 3);
            total += n;
            for (int i = start; i <= total - 4; i++)
                if (buffer[i] == 13 && buffer[i+1] == 10 && buffer[i+2] == 13 && buffer[i+3] == 10)
                { split = i; break; }
        }
        string[] rows = Encoding.ASCII.GetString(buffer, 0, split).Split(new[] { "\r\n" }, StringSplitOptions.None);
        string[] first = rows[0].Split(' ');
        if (first.Length != 3 || first[2] != "HTTP/1.1") throw new BadRequest(400, "请求无效。");
        var headers = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        for (int i = 1; i < rows.Length; i++)
        {
            int p = rows[i].IndexOf(':');
            if (p < 1) throw new BadRequest(400, "请求头无效。");
            string key = rows[i].Substring(0,p);
            if (headers.ContainsKey(key) || key.Trim() != key) throw new BadRequest(400, "请求头无效。");
            headers[key] = rows[i].Substring(p+1).Trim();
        }
        if (!HeaderIs(headers, "Host", Authority) || headers.ContainsKey("Transfer-Encoding"))
            throw new BadRequest(403, "访问被拒绝。");
        string path = first[1];
        if (first[0] == "GET")
        {
            if (path != Entry) throw new BadRequest(404, "请从叠句程序打开页面。");
            if (HeaderIs(headers, "Sec-Fetch-Site", "cross-site")) throw new BadRequest(403, "访问被拒绝。");
            lock (Gate) Deadline = Clock.ElapsedMilliseconds + IdleSeconds * 1000L;
            Reply(stream, 200, "text/html", Page);
            return;
        }
        if (first[0] != "POST" || !HeaderIs(headers, "X-PromptFold", Token) || !HeaderIs(headers, "Origin", Origin))
            throw new BadRequest(403, "会话验证失败，请重新打开叠句。");
        string type, rawLength;
        int length;
        if (!headers.TryGetValue("Content-Type", out type) || !String.Equals(type.Split(';')[0].Trim(), "application/json", StringComparison.OrdinalIgnoreCase))
            throw new BadRequest(415, "需要 JSON 格式。");
        if (!headers.TryGetValue("Content-Length", out rawLength) || !int.TryParse(rawLength, NumberStyles.None, CultureInfo.InvariantCulture, out length))
            throw new BadRequest(400, "请求长度无效。");
        if (length > MaxBody) throw new BadRequest(413, "文字太长，请分段优化。");
        byte[] body = new byte[length];
        int received = total - split - 4;
        if (received > length) throw new BadRequest(400, "请求长度无效。");
        Buffer.BlockCopy(buffer, split + 4, body, 0, received);
        while (received < length)
        {
            if (Clock.ElapsedMilliseconds > end) throw new BadRequest(408, "读取超时。");
            int n = stream.Read(body, received, length - received);
            if (n == 0) return;
            received += n;
        }
        Dictionary<string, object> data;
        try
        {
            var json = new JavaScriptSerializer { RecursionLimit = 4, MaxJsonLength = MaxBody };
            data = json.DeserializeObject(Utf8.GetString(body)) as Dictionary<string, object>;
        }
        catch (Exception) { data = null; }
        if (data == null) throw new BadRequest(400, "请输入有效的文字。");
        if (path == "/enhance") { Enhance(stream, data); return; }
        lock (Gate)
        {
            if (path == "/close") Deadline = Math.Min(Deadline, Clock.ElapsedMilliseconds + CloseSeconds * 1000L);
            else if (path == "/ping") Deadline = Clock.ElapsedMilliseconds + IdleSeconds * 1000L;
            else if (path == "/cancel") CancelLocked();
            else throw new BadRequest(404, "接口不存在。");
        }
        Json(stream, 200, new { available = Codex != null && File.Exists(Codex) });
    }

    static void Reply(NetworkStream s, int code, string type, string content)
    {
        byte[] bytes = Utf8.GetBytes(content);
        string header = "HTTP/1.1 " + code + (code == 200 ? " OK" : " Error") +
            "\r\nContent-Type: " + type + "; charset=utf-8\r\nContent-Length: " + bytes.Length +
            "\r\nCache-Control: no-store\r\nReferrer-Policy: no-referrer\r\nX-Content-Type-Options: nosniff" +
            "\r\nCross-Origin-Resource-Policy: same-origin\r\nCross-Origin-Opener-Policy: same-origin" +
            "\r\nX-Frame-Options: DENY\r\nPermissions-Policy: microphone=(), camera=(), geolocation=()" +
            "\r\nContent-Security-Policy: default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; " +
            "img-src 'self' data: blob:; font-src data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'" +
            "\r\nConnection: close\r\n\r\n";
        byte[] head = Encoding.ASCII.GetBytes(header);
        s.Write(head, 0, head.Length);
        s.Write(bytes, 0, bytes.Length);
    }

    static void Json(NetworkStream stream, int status, object value)
    {
        Reply(stream, status, "application/json", new JavaScriptSerializer().Serialize(value));
    }

    static void Error(NetworkStream stream, int status, string error)
    {
        Json(stream, status, new { error = error });
    }

    static string Field(Dictionary<string, object> data, string key, string fallback)
    {
        object value;
        if (!data.TryGetValue(key, out value)) return fallback;
        if (!(value is string)) throw new BadRequest(400, "输入格式错误。");
        return (string)value;
    }

    static void Enhance(NetworkStream stream, Dictionary<string, object> data)
    {
        string text = Field(data, "text", ""), context = Field(data, "context", "");
        string scene = Field(data, "scene", "auto"), depth = Field(data, "depth", "standard");
        if (String.IsNullOrWhiteSpace(text)) throw new BadRequest(400, "先写下你想做的事。");
        if (text.Length > 20000 || context.Length > 4000) throw new BadRequest(413, "原文最多 20000 字，补充要求最多 4000 字。");
        if (Array.IndexOf(new[] { "auto", "general", "code", "writing", "study", "image", "analysis" }, scene) < 0 ||
            Array.IndexOf(new[] { "short", "standard", "detailed" }, depth) < 0) throw new BadRequest(400, "场景或详略选项无效。");
        if (Codex == null || !File.Exists(Codex)) throw new BadRequest(503, "未找到 Codex CLI，可切换至本地模式。");
        string payload = new JavaScriptSerializer().Serialize(new { text, scene, depth, context });
        lock (Gate)
        {
            if (Stopping || Busy) throw new BadRequest(409, "已有一条优化任务，请稍后再试。");
            long now = Clock.ElapsedMilliseconds;
            while (Recent.Count > 0 && Recent.Peek() <= now - 60000) Recent.Dequeue();
            if (Recent.Count >= 12) throw new BadRequest(429, "一分钟最多优化 12 次，请稍后再试。");
            Recent.Enqueue(now);
            Busy = true;
            Cancelled = false;
            Deadline = now + IdleSeconds * 1000L;
        }
        string result;
        try { result = RunCodex(Instructions + "\n\n" + payload + "\n"); }
        catch (BadRequest) { throw; }
        catch (Exception)
        {
            lock (Gate) if (Cancelled) throw new BadRequest(409, "已取消优化。");
            throw new BadRequest(502, "无法启动 Codex 或读取结果，请检查本机安装与临时目录。");
        }
        finally
        {
            lock (Gate) { Child = null; Busy = false; Monitor.PulseAll(Gate); }
        }
        Json(stream, 200, new { result });
    }

    static void Kill(Process p)
    {
        if (p == null) return;
        try { if (!p.HasExited) p.Kill(); } catch (Exception) { }
    }

    static void CancelLocked()
    {
        if (!Busy) return;
        Cancelled = true;
        Kill(Child);
    }

    // Do not rely on a particular CLI version to honor tool feature switches. Before it gets
    // any input, put this run in its own Windows job that cannot spawn another process.
    [StructLayout(LayoutKind.Sequential)]
    struct JobLimits
    {
        public long ProcessTime, JobTime;
        public uint Flags;
        public UIntPtr MinWorkingSet, MaxWorkingSet;
        public uint MaxProcesses;
        public UIntPtr Affinity;
        public uint PriorityClass, SchedulingClass;
        public ulong ReadOps, WriteOps, OtherOps, ReadBytes, WriteBytes, OtherBytes;
        public UIntPtr ProcessMemory, JobMemory, PeakProcessMemory, PeakJobMemory;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode)]
    static extern SafeFileHandle CreateJobObject(IntPtr attributes, string name);
    [DllImport("kernel32.dll")]
    static extern bool SetInformationJobObject(SafeFileHandle job, int infoClass, ref JobLimits limits, int size);
    [DllImport("kernel32.dll")]
    static extern bool AssignProcessToJobObject(SafeFileHandle job, IntPtr process);

    // All switches are constants. No user content enters a command line, file name or shell.
    const string Options = "--no-daemon -a never --disable shell_tool --disable unified_exec --disable apps " +
        "--disable plugins --disable memories --disable hooks --disable multi_agent --disable multi_agent_v2 " +
        "--disable mcp_connection_sharing --disable enable_mcp_apps --disable goals --disable image_generation " +
        "--disable view_image --disable computer_use --disable browser_use --disable browser_use_external " +
        "--disable sleep_tool --disable skill_mcp_dependency_install --disable shell_snapshot --disable code_mode_host " +
        "--disable command_sessions_world_state --disable pets --disable tool_suggest --disable defer_goal_tools " +
        "--enable skip_host_skill_discovery -c web_search='disabled' -c project_doc_max_bytes=0 " +
        "exec --ignore-user-config --skip-git-repo-check --ephemeral --sandbox read-only --color never " +
        "--output-last-message result.txt -";

    static string RunCodex(string prompt)
    {
        string dir = Path.Combine(Path.GetTempPath(), "PromptFold-" + Guid.NewGuid().ToString("N"));
        string output = Path.Combine(dir, "result.txt");
        Directory.CreateDirectory(dir);
        try
        {
            var start = new ProcessStartInfo(Codex, Options)
            {
                UseShellExecute = false, CreateNoWindow = true, WorkingDirectory = dir,
                RedirectStandardInput = true, RedirectStandardOutput = true, RedirectStandardError = true,
                StandardOutputEncoding = Encoding.UTF8, StandardErrorEncoding = Encoding.UTF8
            };
            using (var job = CreateJobObject(IntPtr.Zero, null))
            using (var p = new Process { StartInfo = start })
            {
                StringBuilder errors = new StringBuilder();
                p.OutputDataReceived += delegate { };
                p.ErrorDataReceived += delegate(object sender, DataReceivedEventArgs e)
                {
                    if (e.Data != null) lock (errors)
                        if (errors.Length < 16384) errors.AppendLine(e.Data.Substring(0, Math.Min(1024, e.Data.Length)));
                };
                lock (Gate)
                {
                    if (Cancelled || Stopping) throw new BadRequest(409, "已取消优化。");
                    p.Start();
                    Child = p;
                }
                try
                {
                    // JOB_OBJECT_LIMIT_ACTIVE_PROCESS | JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE
                    var limits = new JobLimits { Flags = 0x00000008 | 0x00002000, MaxProcesses = 1 };
                    if (job.IsInvalid || !SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf(limits)) ||
                        !AssignProcessToJobObject(job, p.Handle))
                        throw new BadRequest(503, "系统未能限制 Codex 的子进程，本次未发送文字。请使用本地模式。");
                    p.BeginOutputReadLine();
                    p.BeginErrorReadLine();
                    byte[] bytes = Utf8.GetBytes(prompt);
                    Stream input = p.StandardInput.BaseStream;
                    // Writing on a worker also bounds execution if the CLI never drains stdin.
                    ThreadPool.QueueUserWorkItem(delegate
                    {
                        try { using (input) input.Write(bytes, 0, bytes.Length); }
                        catch (Exception) { /* The CLI exited early or was stopped. */ }
                    });
                    if (!p.WaitForExit(AiSeconds * 1000))
                    {
                        Kill(p);
                        throw new BadRequest(504, "Codex 响应超时，请稍后重试或使用本地模式。");
                    }
                    lock (Gate) if (Cancelled) throw new BadRequest(409, "已取消优化。");
                    if (p.ExitCode != 0 || !File.Exists(output))
                    {
                        string message;
                        lock (errors) message = errors.ToString().ToLowerInvariant();
                        if (message.Contains("unexpected argument") || message.Contains("unknown feature"))
                            throw new BadRequest(502, "当前 Codex CLI 不支持所需选项，请更新后再试。");
                        if (message.Contains("unauthorized") || message.Contains("not logged in") || message.Contains("401"))
                            throw new BadRequest(502, "请先在 Codex 中登录，再重试 AI 优化。");
                        if (message.Contains("usage limit") || message.Contains("429"))
                            throw new BadRequest(429, "Codex 额度或请求频率受限，可稍后重试或使用本地模式。");
                        throw new BadRequest(502, "Codex 未能完成优化。请检查登录、网络及可用额度，或切换至本地模式。");
                    }
                    if (new FileInfo(output).Length > 512 * 1024) throw new BadRequest(502, "返回结果太长，请分段优化。");
                    string result = File.ReadAllText(output, Utf8).Trim();
                    if (result.Length == 0) throw new BadRequest(502, "Codex 返回了空内容，请重试。");
                    return result;
                }
                finally
                {
                    Kill(p);
                    try { p.WaitForExit(1500); } catch (Exception) { }
                    lock (Gate) Child = null;
                }
            }
        }
        finally
        {
            try { File.Delete(output); Directory.Delete(dir, false); } catch (Exception) { }
        }
    }
}
