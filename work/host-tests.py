"""Offline integration tests. Compiles a test-only server and a local fake CLI."""
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor
import http.client
import http.server
import json
import os
import re
import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
import time
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parent
TEST = ROOT / "host-test"
CSC = Path(os.environ["SystemRoot"]) / "Microsoft.NET" / "Framework64" / "v4.0.30319" / "csc.exe"
PS = shutil.which("pwsh") or "powershell.exe"

def compile_host():
    TEST.mkdir(exist_ok=True)
    bridge = (ROOT / "bridge.js").read_text(encoding="utf-8")
    (TEST / "app.html").write_text("<!DOCTYPE html><meta charset=utf-8><script>" + bridge + "</script>", encoding="utf-8")
    subprocess.run([PS, "-NoProfile", "-File", str(ROOT/"compile.ps1"), "-TestBuild"], check=True)

def compile_mock():
    src = r'''
using System;
using System.Text;
using System.IO;
using System.Threading;
using System.Diagnostics;
class Mock {
  static int Main(string[] args) {
    if (args.Length == 1 && args[0] == "probe") return 0;
    string flags = String.Join(" ", args);
    string input = new StreamReader(Console.OpenStandardInput(), new UTF8Encoding(false,true)).ReadToEnd().Trim();
    string data = input.Substring(input.LastIndexOf('\n')+1);
    if (!input.Contains("JSON") || !flags.Contains("--ephemeral") || !flags.Contains("--sandbox read-only") ||
        !flags.Contains("--ignore-user-config") || !flags.Contains("--disable shell_tool") ||
        flags.Contains("PrivateTest") || !flags.EndsWith("--output-last-message result.txt -")) return 2;
    if (!Path.GetFileName(Environment.CurrentDirectory).StartsWith("PromptFold-")) return 3;
    if (data.Contains("TestPause")) Thread.Sleep(30000);
    if (data.Contains("TestCrash")) { Console.Error.WriteLine("error: SecretThatMustNotBeShown"); return 7; }
    if (data.Contains("TestChild")) {
      try {
        var p=Process.Start(new ProcessStartInfo(System.Reflection.Assembly.GetExecutingAssembly().Location, "probe") {
             UseShellExecute = false, CreateNoWindow = true
        });
        if (p!=null) { p.WaitForExit(); if (p.ExitCode==0) return 8; }
      } catch (System.ComponentModel.Win32Exception) { }
    }
    File.WriteAllText("result.txt", data.Contains("TestEmpty") ? " " : data, new UTF8Encoding(false));
    return 0;
  }
}
'''
    (TEST/"mock.cs").write_text(src, encoding="utf-8")
    subprocess.run([str(CSC), "/nologo", "/target:exe", "/codepage:65001", "/out:mock.exe", "mock.cs"], cwd=TEST, check=True)

class Host:
    def __init__(self, exe=TEST/"PromptFold.exe", env=None):
        self.p = subprocess.Popen([str(exe), "--no-browser"], stdout=subprocess.PIPE, cwd=exe.parent, env=env)
        self.url = self.p.stdout.readline().decode("ascii").strip()
        u = urlsplit(self.url)
        assert u.scheme == "http" and u.hostname == "127.0.0.1" and u.port and re.fullmatch("session=[0-9a-f]{64}", u.query), self.url
        self.port, self.netloc = u.port, u.netloc
        self.origin = f"http://{u.netloc}"
        self.entry = f"/?{u.query}"
        code, page, headers = self.get(self.entry)
        assert code == 200 and "__PROMPTFOLD_HOST__" not in page
        assert headers["X-Frame-Options"] == "DENY" and "connect-src 'self'" in headers["Content-Security-Policy"]
        self.token = re.search(r"const token\s*=\s*'([0-9a-f]{64})'",page)[1]
        assert self.token not in self.url

    def close(self):
        if self.p.poll() is None:
            self.p.terminate()
            self.p.wait(timeout=5)

    def request(self, method, path, body=None, headers=None):
        c = http.client.HTTPConnection("127.0.0.1", self.port, timeout=20)
        try:
            c.request(method, path, body=body, headers=headers or {})
            r = c.getresponse()
            assert r.getheader("Access-Control-Allow-Origin") is None
            return r.status, r.read().decode("utf-8"), dict(r.headers)
        finally:
            c.close()

    def get(self, path, **headers):
        return self.request("GET",path,headers=headers)

    def post(self, endpoint, data=None, **headers):
        h = {"Origin": self.origin, "X-PromptFold": self.token, "Content-Type":"application/json"}
        h.update(headers)
        body = data if type(data) is bytes else json.dumps({} if data is None else data, ensure_ascii=False).encode("utf-8")
        code, raw, res = self.request("POST","/"+endpoint,body,h)
        assert res["Content-Type"] == "application/json; charset=utf-8"
        obj = json.loads(raw)
        if code != 200: assert obj.get("error"), (code,obj)
        return code, obj

def main():
    compile_host()
    (TEST/"mock.exe").unlink(missing_ok=True)
    a = Host()
    try:
        assert a.post("ping") == (200,{"available":False})
        assert a.post("enhance",{"text":"Hello"})[0] == 503
    finally: a.close()
    compile_mock()
    h = Host()
    try:
        assert h.get("/")[0] == 404
        assert h.get(h.entry, Host="other:123")[0] == 403
        assert h.get(h.entry, **{"Sec-Fetch-Site":"cross-site"})[0] == 403
        assert h.post("ping") == (200,{"available":True})
        assert h.post("ping", Origin="https://other.invalid")[0] == 403
        assert h.post("ping", Host="other.invalid")[0] == 403
        assert h.post("ping", **{"X-PromptFold":"BAD"})[0] == 403
        assert h.post("ping", **{"Content-Type":"text/plain"})[0] == 415
        assert h.post("ping", b"{bad")[0] == 400
        assert h.post("ping", b"\xff")[0] == 400
        assert h.post("missing")[0] == 404
        print("PASS: startup, disabled AI, entry token, CSP, Host/Origin/CSRF, content type, invalid JSON and UTF-8")
        for bad in ({}, {"text":" \n\t"}, {"text":7}, {"text":"foo","scene":"bad"}, {"text":"hi","depth":"bad"}):
            assert h.post("enhance",bad)[0] == 400, bad
        for bad in ({"text":"🐱"*10001}, {"text":"x","context":"文"*4001}, {"text":"x"*200000}):
            assert h.post("enhance",bad)[0] == 413
        sample = {"text":'PrivateTest 你好\n"$%& -c 测试 🐱', "context":"按原文", "scene":"code", "depth":"detailed"}
        for data in (sample,dict(sample,text="TestChild"),dict(sample,text="🐱"*10000,context="文"*4000)):
            code,res = h.post("enhance",data)
            assert code == 200 and json.loads(res["result"]) == data, str(res)[:200]
        print("PASS: limits, no CLI argument injection, UTF-8/emoji round trip, stdin, empty workdir, child process blocked")
        code,res = h.post("enhance",{"text":"TestCrash"})
        assert code == 502 and "SecretThatMustNotBeShown" not in str(res)
        assert h.post("enhance",{"text":"TestEmpty"})[0] == 502
        with ThreadPoolExecutor(max_workers=1) as pool:
            slow = pool.submit(h.post,"enhance",{"text":"TestPause"})
            time.sleep(0.4)
            assert h.post("enhance", sample)[0] == 409
            assert h.post("cancel")[0] == 200
            code,res = slow.result(timeout=5)
            assert code == 409 and "已取消" in res["error"], (code,res)
        assert h.post("enhance",{"text":"TestPause"})[0] == 504
        for _ in range(5): assert h.post("enhance", sample)[0] == 200
        assert h.post("enhance", sample)[0] == 429
        print("PASS: error privacy, empty result, concurrency, cancel, timeout, recovery and rate limit")
        assert h.post("close")[0] == 200
        time.sleep(0.5)
        assert h.post("ping")[0] == 200
        time.sleep(2.1)
        assert h.post("ping")[0] == 200
        assert h.post("close")[0] == 200
        assert h.p.wait(timeout=5) == 0
        print("PASS: refresh grace period and shutdown")
    finally: h.close()

def loopback_cli():
    """Use actual Codex CLI with isolated fake credentials, a local provider and a local proxy sink."""
    known = list((Path(os.environ["LOCALAPPDATA"])/"OpenAI"/"Codex"/"bin").glob("*/codex.exe"))
    if known: cli = max(known,key=lambda path:path.stat().st_mtime).resolve()
    elif shutil.which("codex.exe"): cli = Path(shutil.which("codex.exe")).resolve()
    else: raise SystemExit("Could not find Codex CLI on this Windows installation.")
    assert cli.is_file()
    TEST.mkdir(exist_ok=True)
    fixture = "TEST_INPUT_Loopback"
    output = "中文模拟返回 + Loopback"
    key = secrets.token_hex(16)
    calls, tools = [], []
    class Mock(http.server.BaseHTTPRequestHandler):
        def log_message(self, *args): pass
        def do_CONNECT(self):
            calls.append("blocked-proxy")
            self.send_error(403)
        def do_GET(self):
            calls.append("blocked-get")
            self.send_error(404)
        def do_POST(self):
            if self.path != "/v1/responses" or self.headers.get("Authorization") != "Bearer " + key:
                calls.append("blocked-nonmock")
                self.send_error(403)
                return
            body = self.rfile.read(int(self.headers.get("Content-Length",0)))
            if fixture.encode() not in body:
                calls.append("unexpected-input")
                self.send_error(400)
                return
            calls.append("mock")
            for t in json.loads(body).get("tools", []):
                if t.get("type") == "namespace":
                    tools.extend(t["name"]+"."+fn["name"] for fn in t["tools"])
                else:
                    tools.append(t.get("name",t.get("type")))
            item = dict(type="message",id="msg_mock",role="assistant",status="completed",
                        content=[dict(type="output_text",text=output,annotations=[])])
            response = dict(id="resp_mock", object="response", model="gpt-5.4", created_at=1800000000,
                            status="completed", output=[item], usage=dict(input_tokens=20,output_tokens=7,total_tokens=27))
            events = [
                dict(type="response.created", response=dict(response,output=[],status="in_progress")),
                dict(type="response.output_item.added", output_index=0, item=dict(item, content=[], status="in_progress")),
                dict(type="response.output_text.delta", output_index=0,content_index=0,item_id="msg_mock",delta=output),
                dict(type="response.output_item.done", output_index=0, item=item),
                dict(type="response.completed",response=response)]
            payload = "".join("event: " + ev["type"] + "\ndata: " + json.dumps(ev,ensure_ascii=False) + "\n\n" for ev in events).encode()
            self.send_response(200)
            self.send_header("Content-Type","text/event-stream")
            self.send_header("Content-Length",str(len(payload)))
            self.end_headers()
            self.wfile.write(payload)

    with tempfile.TemporaryDirectory(dir=TEST,prefix="loopback-") as scratch, \
        http.server.ThreadingHTTPServer(("127.0.0.1",0),Mock) as provider:
        scratch = Path(scratch).resolve()
        thread = threading.Thread(target=provider.serve_forever,daemon=True)
        thread.start()
        endpoint = f"http://127.0.0.1:{provider.server_port}"
        # Construct the test process environment from scratch. No user config, profile or login is copied.
        env = {k:os.environ[k] for k in ("SystemRoot","WINDIR","SystemDrive","COMSPEC","PROCESSOR_ARCHITECTURE") if k in os.environ}
        env.update({k:str(scratch) for k in ("CODEX_HOME","CODEX_SQLITE_HOME","USERPROFILE","APPDATA","LOCALAPPDATA","HOME","TMP","TEMP","XDG_CONFIG_HOME")})
        env.update(PATH=str(Path(env["SystemRoot"])/"System32"), OPENAI_BASE_URL=endpoint+"/v1", OPENAI_API_KEY=key,
                   CODEX_API_KEY=key, PROMPTFOLD_TEST_KEY=key, OTEL_SDK_DISABLED="true",
                   HTTP_PROXY=endpoint, HTTPS_PROXY=endpoint, ALL_PROXY=endpoint, NO_PROXY="127.0.0.1,localhost")
        config = ("--disable enable_request_compression -c cli_auth_credentials_store='file' -c analytics.enabled=false "
                  "-c feedback.enabled=false -c check_for_update_on_startup=false -c model='gpt-5.4' "
                  "-c model_provider='foldmock' -c model_providers.foldmock.name='FoldMock' "
                  f"-c model_providers.foldmock.base_url='{endpoint}/v1' "
                  "-c model_providers.foldmock.wire_api='responses' -c model_providers.foldmock.requires_openai_auth=false "
                  "-c model_providers.foldmock.supports_websockets=false -c model_providers.foldmock.env_key='PROMPTFOLD_TEST_KEY' ")
        code = (ROOT/"Host.cs").read_text(encoding="utf-8")
        assert code.count('Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "mock.exe")') == 1
        assert code.count("exec --ignore-user-config") == 1
        code = code.replace('Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "mock.exe")', '@"'+str(cli)+'"')
        code = code.replace("exec --ignore-user-config",config+"exec --ignore-user-config").replace("AiSeconds = 4,","AiSeconds = 12,")
        code = code.replace("message = errors.ToString().ToLowerInvariant();","message = errors.ToString().ToLowerInvariant(); File.WriteAllText(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, \"stderr.log\"),message);")
        (scratch/"Host.cs").write_text(code, encoding="utf-8")
        bridge = (ROOT/"bridge.js").read_text(encoding="utf-8")
        (scratch/"app.html").write_text("<script>"+bridge+"</script>",encoding="utf-8")
        (scratch/"instructions.txt").write_text("Loopback test only. Return a short message, no tools.",encoding="utf-8")
        subprocess.run([str(CSC),"/nologo","/target:winexe","/platform:x64","/codepage:65001","/define:HOST_TEST_ONLY",
                        "/reference:System.Web.Extensions.dll","/reference:System.Windows.Forms.dll","/resource:app.html,app.html",
                        "/resource:instructions.txt,instructions.txt","/out:PromptFold.exe","Host.cs"], cwd=scratch,check=True)
        h = Host(scratch/"PromptFold.exe",env)
        try:
            status,res = h.post("enhance", {"text":fixture})
            print("Loopback requests:",calls,"Tools advertised:",tools)
            if status != 200 and (scratch/"stderr.log").is_file():
                print((scratch/"stderr.log").read_text(encoding="utf-8").replace(key,"[test]")[-1600:])
            assert status == 200 and res["result"] == output, (status,res)
            assert calls.count("mock") == 1
            assert set(tools) <= {"message_user.request_user_input"}, "Unexpected CLI tools, check before use."
            print("PASS: isolated real CLI to local mock Responses stream, Windows job, UTF-8 final message")
        finally:
            h.close()
            provider.shutdown()

if __name__ == "__main__":
    if "--loopback-cli" in sys.argv: loopback_cli()
    else: main()
