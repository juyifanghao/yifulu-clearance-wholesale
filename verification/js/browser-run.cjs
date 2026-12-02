"use strict";

const fs = require("node:fs");
const net = require("node:net");
const os = require("node:os");
const path = require("node:path");
const { once } = require("node:events");
const { randomUUID } = require("node:crypto");

// Only fixed log vocabulary crosses the temp-directory boundary. Never copy payloads,
// JVM arguments, environment, exception messages, URLs or arbitrary stdout.
const markers = [
  "Local acceptance host listening", "Tomcat started", "Tomcat initialized",
  "HikariPool-1 - Start completed", "HikariPool-1 - Shutdown",
  "Unrecognized VM option", "Could not create the Java Virtual Machine",
  "A fatal error has been detected", "insufficient memory", "APPLICATION FAILED TO START", "OutOfMemoryError", "BindException",
  "SQLException", "SQLTransientConnectionException", "CommunicationsException",
  "Connection refused", "Shutting down", "Graceful shutdown", "ERROR", "WARN",
];

function projectLogLine(line) {
  const matched = markers.filter(marker => line.includes(marker));
  if (line.startsWith("{")) {
    try {
      const record = JSON.parse(line);
      if (["INFO", "WARN", "ERROR", "DEBUG", "TRACE"].includes(record?.level)) {
        const timestamp = record["@timestamp"];
        const families = ["org.apache.catalina", "org.apache.coyote", "org.springframework",
          "com.zaxxer.hikari", "org.flywaydb", "com.yifulu.market"];
        const logger = families.find(prefix => typeof record.logger_name === "string" && record.logger_name.startsWith(prefix + "."));
        return { level: record.level, logger, markers: matched,
          at: typeof timestamp === "string" && /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,9})?(?:Z|[+-]\d\d:\d\d)$/.test(timestamp)
            ? timestamp : undefined };
      }
    } catch {
      // The byte window may start in the middle of a record.
    }
  }
  return matched.length ? { markers: matched } : null;
}

function readLogEvidence(file) {
  if (!file) return { status: "not-opened" };
  let fd;
  try {
    fd = fs.openSync(file, "r");
    const bytes = fs.fstatSync(fd).size;
    const tail = Buffer.alloc(Math.min(bytes, 16384));
    const count = fs.readSync(fd, tail, 0, tail.length, bytes - tail.length);
    const lines = tail.toString("utf8", 0, count).split(/\r?\n/);
    return {
      bytes, bytesRead: count,
      events: lines.map(projectLogLine).filter(Boolean).slice(-16),
    };
  } catch {
    return { status: "unreadable" };
  } finally {
    if (fd !== undefined) {
      try { fs.closeSync(fd); } catch { /* Preserve the original failure. */ }
    }
  }
}

// Keep an actionable runner source location without Playwright DOM dumps or API bodies.
function describeFailure(err) {
  const stack = String(err?.stack || err);
  const known = ["Timeout", "ERR_CONNECTION_REFUSED", "ECONNREFUSED", "ECONNRESET",
    "ERR_ASSERTION", "Target page, context or browser has been closed", "ENOENT",
    "B010_NO_TOKEN", "B010_NO_HANDLE", "B010_NOT_STOREFRONT", "B010_NO_USER",
    "B010_BANNER_HIDDEN", "B010_ME_ERROR", "B010_HEALTH_ERROR", "B010_PAGE_ERROR"];
  const locations = [...stack.matchAll(/live-behavioral-e2e\.cjs:(\d{1,6}:\d{1,5})/g)]
    .slice(0, 3).map(match => match[1]);
  return { markers: known.filter(term => stack.includes(term)), runnerLocations: locations };
}

function probeListener(port) {
  if (!port) return Promise.resolve("not-assigned");
  return new Promise(resolve => {
    const socket = net.createConnection({ host: "127.0.0.1", port });
    function finish(result) {
      socket.destroy();
      resolve(result);
    }
    socket.setTimeout(350, () => finish("timeout"));
    socket.once("connect", () => finish("accepted"));
    socket.once("error", err => finish(err.code === "ECONNREFUSED" ? "refused" : "error"));
  });
}

class BrowserRun {
  constructor(mode, resultsDir, supervisorId) {
    this.mode = mode;
    this.supervised = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(supervisorId);
    this.file = path.join(resultsDir, `browser-${mode}-failure-${this.supervised ? supervisorId : randomUUID()}.json`);
    this.events = [];
    this.failed = false;
    this.mark("node-start");
    process.once("exit", code => {
      if (this.failed || this.supervised) {
        this.mark("node-exit", { code });
      }
    });
  }

  mark(event, fields = {}) {
    const entry = { at: new Date().toISOString(), event, ...fields };
    this.events.push(entry);
    if (this.failed || this.supervised) this.save();
    return entry;
  }

  allocate(prefix, logName) {
    this.tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
    this.logPath = path.join(this.tempRoot, logName);
    this.logFd = fs.openSync(this.logPath, "a");
    this.mark("temp-created", { directory: path.basename(this.tempRoot) });
  }

  watchJava(proc, port) {
    this.proc = proc;
    this.port = port;
    this.mark("java-spawn", { pid: proc.pid ?? null, port });
    proc.once("error", () => {
      this.spawnError = true;
      this.mark("java-process-error");
    });
    proc.once("exit", (code, signal) => this.mark("java-exit", { code, signal }));
  }

  watchBrowser(browser) {
    this.browser = browser;
    this.mark("browser-connected");
    browser.once("disconnected", () => this.mark("browser-disconnected"));
    return browser;
  }

  async beginCase(id) {
    this.caseId = id;
    if (this.supervised) {
      // Failsafe can still read the last completed observation if Node becomes unresponsive.
      this.lastCaseStart = { at: new Date().toISOString(), caseId: id, log: readLogEvidence(this.logPath),
        exitCode: this.proc.exitCode, signal: this.proc.signalCode, browserConnected: this.browser.isConnected(),
        listener: await probeListener(this.port) };
      this.save();
    }
  }

  async snapshot(event, fields = {}) {
    // Sample process state before waiting on the independent loopback probe.
    const proc = this.proc;
    const state = {
      caseId: this.caseId ?? null, pid: proc?.pid ?? null,
      exitCode: proc?.exitCode ?? null, signal: proc?.signalCode ?? null,
      browserConnected: this.browser?.isConnected() ?? null,
      log: readLogEvidence(this.logPath), ...fields,
    };
    const entry = this.mark(event, state);
    entry.listener = await probeListener(this.port);
    this.save();
  }

  save() {
    if (!this.failed && !this.supervised) return;
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const data = { mode: this.mode, nodePid: process.pid, port: this.port ?? null,
        lastCaseStart: this.lastCaseStart, events: this.events };
      fs.writeFileSync(this.file + ".tmp", JSON.stringify(data, null, 2), { mode: 0o600 });
      fs.renameSync(this.file + ".tmp", this.file);
    } catch {
      console.error("Unable to persist browser failure diagnostics");
    }
  }

  async failure(event, err) {
    this.failed = true;
    await this.snapshot(event, err ? { failure: describeFailure(err) } : {});
  }

  async cleanup() {
    if (!this.closing) this.closing = this.release();
    return this.closing;
  }

  async release() {
    let failedStep;
    const step = async (name, action) => {
      this.mark(name + "-start");
      try {
        await action();
        this.mark(name + "-done");
        return true;
      } catch {
        failedStep ??= name;
        await this.failure(name + "-failed");
        return false;
      }
    };
    if (this.failed) await this.snapshot("before-cleanup");
    if (this.launching) {
      const browser = await this.launching.catch(() => null);
      if (browser) await step("browser-close", () => browser.close());
    }
    const proc = this.proc;
    let javaStopped = true;
    if (proc?.pid && proc.exitCode === null && proc.signalCode === null) {
      javaStopped = await step("java-stop", async () => {
        for (const [signal, ms] of [["SIGTERM", this.mode === "spawn" ? 2000 : 5000], ["SIGKILL", 2000]]) {
          if (proc.exitCode !== null || proc.signalCode !== null) break;
          const controller = new AbortController();
          const timer = setTimeout(() => controller.abort(), ms);
          const exited = once(proc, "exit", { signal: controller.signal }).catch(() => {});
          try {
            this.mark("java-signal", { signal, sent: proc.kill(signal) });
            await exited;
          } finally {
            clearTimeout(timer);
            controller.abort();
          }
        }
        if (proc.exitCode === null && proc.signalCode === null) throw Error("Java still running");
      });
    }
    if (this.logFd !== undefined) await step("log-close", () => fs.closeSync(this.logFd));
    if (!javaStopped) {
      // A failed signal or a closed socket does not establish that the writer has exited.
      await this.snapshot("resources-retained", {
        reason: "java-exit-unconfirmed", schemaRetained: Boolean(this.dropSchema),
        tempRetained: Boolean(this.tempRoot),
      });
    } else {
      if (this.dropSchema) await step("schema-drop", this.dropSchema);
      if (this.failed) await this.snapshot("before-temp-remove");
      if (this.tempRoot) await step("temp-remove", () => fs.rmSync(this.tempRoot, {
        recursive: true, force: true, maxRetries: 3, retryDelay: 100,
      }));
    }
    this.save();
    if (this.failed) {
      console.error("Browser diagnostics: " + path.basename(this.file));
      // Direct CLI runs also expose the projected events on stderr.
      const first = this.events.find(entry => entry.log);
      const last = this.events.findLast(entry => entry.event === "before-temp-remove");
      const timeline = this.events.map(({ at, event, caseId, code, signal, sent, listener }) =>
        ({ at, event, caseId, code, signal, sent, listener }));
      console.error("BROWSER_DIAGNOSTICS " + JSON.stringify({ first, last, timeline }));
    }
    if (failedStep) throw Error("Browser cleanup failed at " + failedStep);
  }
}

module.exports = { BrowserRun, describeFailure };
