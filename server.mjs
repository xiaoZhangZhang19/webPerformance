import { createReadStream, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { listReports, pages, readReport, resolveReport } from "./build-site.mjs";
import { traceLighthouseDeps } from "./lighthouse-deps.mjs";

void traceLighthouseDeps;

const port = Number(process.env.PORT || 4173);
const scriptPath = fileURLToPath(new URL("./worker-boot.mjs", import.meta.url));
const appHtml = readFileSync(fileURLToPath(new URL("./site/app.html", import.meta.url)));
const names = new Set(pages.map((page) => page.name));

const state = {
  running: false,
  target: "",
  startedAt: "",
  exitCode: null,
  log: [],
  child: null,
};

function pushLog(chunk) {
  const text = chunk.toString();
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue;
    state.log.push(line);
  }
  if (state.log.length > 80) state.log.splice(0, state.log.length - 80);
}

function status() {
  return {
    running: state.running,
    target: state.target,
    startedAt: state.startedAt,
    exitCode: state.exitCode,
    log: state.log,
  };
}

function killJob() {
  const child = state.child;
  if (!child || child.killed) return;
  try {
    process.kill(-child.pid, "SIGKILL");
  } catch {
    child.kill("SIGKILL");
  }
}

function startRun(target, response) {
  if (state.running) {
    const error = new Error("已有测量在进行");
    error.status = 409;
    throw error;
  }
  state.running = true;
  state.target = target || "全部页面";
  state.startedAt = new Date().toISOString();
  state.exitCode = null;
  state.log = [`开始测量：${state.target}`];
  const env = { ...process.env, FORCE: "1", LH_WORKER: "1" };
  if (target) env.ONLY = target;
  else delete env.ONLY;
  const child = spawn(process.execPath, [scriptPath], {
    cwd: path.dirname(scriptPath),
    env,
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  state.child = child;
  response.writeHead(200, {
    "content-type": "application/x-ndjson; charset=utf-8",
    "cache-control": "no-cache, no-transform",
    "x-accel-buffering": "no",
  });
  const send = (extra) => {
    if (response.writableEnded || response.destroyed) return;
    response.write(`${JSON.stringify({ ...status(), ...extra })}\n`);
  };
  const sentReports = new Set();
  const emitReport = (line) => {
    const match = /^(.+)\tscore \d+\tLCP /.exec(line);
    if (!match) return;
    const page = pages.find((item) => item.name === match[1]);
    if (!page || sentReports.has(page.fileName)) return;
    const report = readReport(page.fileName);
    if (!report?.html) return;
    sentReports.add(page.fileName);
    send({ report });
  };
  pushLog("测量进程已启动，正在加载 Lighthouse");
  send();
  let childSpoke = false;
  let pending = "";
  const slowTimer = setTimeout(() => {
    if (childSpoke) return;
    pushLog("依赖加载超过 20 秒，仍在继续");
    send();
  }, 20000);
  const onData = (chunk) => {
    childSpoke = true;
    pending += chunk.toString();
    const lines = pending.split(/\r?\n/);
    pending = lines.pop() || "";
    if (!lines.length) return;
    pushLog(lines.join("\n"));
    send();
    for (const line of lines) emitReport(line);
  };
  child.stdout.on("data", onData);
  child.stderr.on("data", (chunk) => {
    childSpoke = true;
    pushLog(chunk);
    send();
  });
  child.on("error", (error) => {
    pushLog(error.message);
    send();
  });
  let finished = false;
  const finish = (code) => {
    if (finished) return;
    finished = true;
    clearTimeout(slowTimer);
    state.running = false;
    state.exitCode = code ?? 1;
    state.child = null;
    if (pending.trim()) {
      pushLog(pending);
      emitReport(pending);
      pending = "";
    }
    for (const line of state.log) emitReport(line);
    pushLog(code === 0 ? "测量结束" : `测量结束，退出码 ${code ?? 1}`);
    send();
    if (!response.writableEnded) response.end();
  };
  child.on("exit", (code) => finish(code));
  response.on("close", () => {
    if (!finished) killJob();
  });
}

function sendJson(response, statusCode, body) {
  const payload = JSON.stringify(body);
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(payload);
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size > 10000) {
        reject(new Error("请求过大"));
        request.destroy();
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      if (!chunks.length) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(new Error("请求不是 JSON"));
      }
    });
    request.on("error", reject);
  });
}

function sendReport(response, fileName, download) {
  const page = pages.find((item) => item.fileName === fileName);
  if (!page) {
    response.writeHead(404);
    response.end("not found");
    return;
  }
  const filePath = resolveReport(page.fileName);
  if (!filePath) {
    response.writeHead(404);
    response.end("report not ready");
    return;
  }
  const headers = {
    "content-type": "text/html; charset=utf-8",
    "content-length": statSync(filePath).size,
    "cache-control": "no-store",
  };
  if (download) headers["content-disposition"] = `attachment; filename="${page.fileName}"`;
  response.writeHead(200, headers);
  createReadStream(filePath).pipe(response);
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url || "/", `http://127.0.0.1:${port}`);
  try {
    if (request.method === "GET" && url.pathname === "/") {
      response.writeHead(200, {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
      });
      response.end(appHtml);
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/reports") {
      sendJson(response, 200, { pages: listReports() });
      return;
    }
    if (request.method === "GET" && url.pathname === "/api/status") {
      sendJson(response, 200, status());
      return;
    }
    if (request.method === "POST" && url.pathname === "/api/run") {
      const body = await readBody(request);
      const name = typeof body.name === "string" ? body.name : "";
      if (name && !names.has(name)) {
        sendJson(response, 400, { error: "未知页面" });
        return;
      }
      startRun(name, response);
      return;
    }
    if (request.method === "POST" && url.pathname === "/api/stop") {
      killJob();
      sendJson(response, 200, status());
      return;
    }
    if (request.method === "GET" && url.pathname.startsWith("/reports/")) {
      sendReport(response, path.basename(url.pathname), url.searchParams.has("download"));
      return;
    }
    response.writeHead(404);
    response.end("not found");
  } catch (error) {
    sendJson(response, error.status || 500, { error: error.message || "服务器错误" });
  }
});

server.requestTimeout = 0;
server.headersTimeout = 0;
server.timeout = 0;
server.listen(port, "127.0.0.1", () => {
  console.log(`report app http://127.0.0.1:${port}`);
});
