"""Run three serial failure probes against disposable copies of the built File/Chrome runner."""
import asyncio
import json
import os
from pathlib import Path
import secrets
import shutil
import socket
import tempfile

ROOT = Path(__file__).resolve().parents[2]
JS = Path("verification/js")
RESULTS = Path("verification/results")
PLAYWRIGHT = ROOT / "clients/admin-web/node_modules/playwright-core"

# Install one browser network fault in the disposable runner after B007 succeeds.
# The original case, browser, Java host and all nine assertion bodies still execute.
SHIM = r"""
const { chromium } = require(process.env.PROBE_PLAYWRIGHT);
let armed = false;
const log = console.log;
console.log = (...args) => {
  if (String(args[0]).startsWith("PASS B007 ")) armed = true;
  log(...args);
};
exports.chromium = { launch: async options => {
  const browser = await chromium.launch(options);
  const newContext = browser.newContext.bind(browser);
  browser.newContext = async options => {
    const context = await newContext(options);
    if (armed) {
      armed = false;
      await context.route("**/console/", route => {
        if (process.env.PROBE_LOG_FIXTURE) {
          const fs = require("node:fs"), path = require("node:path");
          const temp = require("node:os").tmpdir();
          const directory = fs.readdirSync(temp).find(name => name.startsWith("yifulu-browser-e2e-"));
          const marker = process.env.PROBE_LOG_FIXTURE;
          const record = { "@timestamp": "2026-01-01T00:00:00Z", level: "WARN",
            logger_name: "com.yifulu.market." + marker, message: "Bearer " + marker, stack_trace: marker };
          fs.appendFileSync(path.join(temp, directory, "server.log"), "X".repeat(17000) + "\n" + JSON.stringify(record) + "\n");
        }
        return route.abort("connectionrefused");
      }, { times: 1 });
    }
    return context;
  };
  return browser;
}};
"""


async def probe(root, kind):
    runtime = root / kind
    runtime.mkdir()
    marker = "PRIVATE_" + secrets.token_hex(16)
    java_options = os.environ.get("JAVA_TOOL_OPTIONS", "") + " -Dprobe.private=" + marker
    env = dict(os.environ, TMP=str(runtime), TMPDIR=str(runtime), TEMP=str(runtime),
               JAVA_TOOL_OPTIONS=java_options.strip(), PLAYWRIGHT_MODULE_PATH=str(PLAYWRIGHT))
    if kind == "early-exit":
        env["JAVA_TOOL_OPTIONS"] += " -XX:InvalidBrowserProbeOption"
    if kind == "case":
        env.update(PLAYWRIGHT_MODULE_PATH=str(root / "fault.cjs"), PROBE_PLAYWRIGHT=str(PLAYWRIGHT), PROBE_LOG_FIXTURE=marker)

    args = ["node", str(root / JS / "live-behavioral-e2e.cjs"), "--spawn"]
    if kind == "supervisor":
        args.append("--supervised")
    proc = await asyncio.create_subprocess_exec(*args, env=env, cwd=root, stdin=asyncio.subprocess.PIPE,
                                               stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.STDOUT)
    lines = []
    try:
        async with asyncio.timeout(200):
            async for raw in proc.stdout:
                line = raw.decode("utf-8", "replace")
                lines.append(line)
                if line.startswith("PASS B001 "):
                    log, = runtime.glob("yifulu-browser-e2e-*/server.log")
                    assert marker in log.read_text(encoding="utf-8", errors="replace")
                    if kind == "supervisor":
                        proc.stdin.close()
            assert await proc.wait() == 1
    finally:
        proc.stdin.close()
        if proc.returncode is None:
            try:
                await asyncio.wait_for(proc.wait(), 18)
            except TimeoutError:
                proc.kill()
                await proc.wait()
    report_line, = [line for line in lines if line.startswith("Browser diagnostics: ")]
    report = root / RESULTS / Path(report_line.split(": ", 1)[1].strip()).name
    raw = report.read_text(encoding="utf-8")
    assert marker not in raw and marker not in "".join(lines)
    events = json.loads(raw)["events"]
    event = {entry["event"]: entry for entry in events}
    names = [entry["event"] for entry in events]
    assert event["node-exit"]["code"] == 1 and "temp-remove-done" in names
    assert not list(runtime.glob("yifulu-browser-e2e-*"))
    assert event["before-temp-remove"]["listener"] == "refused"
    assert event["before-temp-remove"]["log"]["bytesRead"] > 0
    with socket.socket() as sock:
        assert sock.connect_ex(("127.0.0.1", event["java-spawn"]["port"])) != 0
    if kind == "early-exit":
        assert event["runner-failed"]["listener"] == "refused"
        assert event["java-exit"]["code"] == event["runner-failed"]["exitCode"] == 1
        assert any("Unrecognized VM option" in line["markers"] for line in event["runner-failed"]["log"]["events"])
        assert "java-signal" not in names
    else:
        failure = event["case-failed" if kind == "case" else "supervisor-closed"]
        assert failure["listener"] == "accepted" and failure["exitCode"] is None and failure["browserConnected"]
        assert names.index("browser-close-start") < names.index("browser-disconnected") < names.index("java-signal")
        assert names.index("java-signal") < names.index("java-exit") < names.index("temp-remove-done")
        if kind == "case":
            assert failure["log"]["bytes"] > failure["log"]["bytesRead"] == 16384
            assert {"level": "WARN", "logger": "com.yifulu.market", "markers": ["WARN"],
                    "at": "2026-01-01T00:00:00Z"} in failure["log"]["events"], failure["log"]
            summary = json.loads((root / RESULTS / "browser-e2e-summary.json").read_text(encoding="utf-8"))
            assert (summary["passed"], summary["failed"]) == (10, 1)
            assert [c["id"] for c in summary["checks"] if c["result"] == "FAIL"] == ["B008"]
    dest = ROOT / RESULTS / "diagnostic-probes"
    dest.mkdir(exist_ok=True, parents=True)
    shutil.copyfile(report, dest / report.name)
    print(kind, "PASS", report.name, flush=True)


async def main():
    with tempfile.TemporaryDirectory(prefix="browser-diagnostic-probe-") as folder:
        root = Path(folder)
        (root / JS).mkdir(parents=True)
        for name in ["browser-run.cjs", "live-behavioral-e2e.cjs"]:
            shutil.copy2(ROOT / JS / name, root / JS / name)
        for folder in [Path(".build/com"), Path("market-app/src/main/resources/static")]:
            shutil.copytree(ROOT / folder, root / folder)
        (root / "fault.cjs").write_text(SHIM, encoding="utf-8")
        for kind in ["early-exit", "case", "supervisor"]:
            await probe(root, kind)


if __name__ == "__main__":
    asyncio.run(main())
