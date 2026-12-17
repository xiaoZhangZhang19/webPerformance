import { chromium } from "playwright";
import lighthouse from "lighthouse";
import { launch as launchChrome } from "chrome-launcher";
import desktopConfig from "lighthouse/core/config/desktop-config.js";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync, spawn } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import chromiumPack from "@sparticuz/chromium";

const scriptPath = fileURLToPath(new URL("./lighthouse-pages.mjs", import.meta.url));
const onVercel = Boolean(process.env.VERCEL);
const localChrome =
  "/Users/xiaojian/Library/Caches/ms-playwright/chromium-1223/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing";

const pages = [
  ["Swap", "https://app.cetus.zone/swap"],
  ["Limit", "https://app.cetus.zone/limit"],
  ["DCA", "https://app.cetus.zone/dca"],
  ["Margin", "https://app.cetus.zone/margin"],
  ["Token Pro", "https://app.cetus.zone/pro/token"],
  ["LP Pro", "https://app.cetus.zone/pro/lp"],
  ["CLMM Pools", "https://app.cetus.zone/pools?tab=clmm_pools"],
  ["DLMM Pools", "https://app.cetus.zone/pools?tab=dlmm_pools"],
  ["Farms", "https://app.cetus.zone/farms"],
  ["Vaults", "https://app.cetus.zone/vaults"],
  ["xCETUS", "https://app.cetus.zone/xCetus"],
  ["Stats", "https://app.cetus.zone/stats"],
  ["Mayan", "https://app.cetus.zone/cross-swap/mayan"],
];

const only = new Set(
  (process.env.ONLY || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean),
);
const selected = only.size ? pages.filter(([name]) => only.has(name)) : pages;
const PAGE_GAP_MS = Number(process.env.PAGE_GAP_MS || 45000);
const MAX_ATTEMPTS = Number(process.env.MAX_ATTEMPTS || 4);
const AUDIT_TIMEOUT_MS = Number(process.env.AUDIT_TIMEOUT_MS || 180000);
const WORKER_TRIES = Number(process.env.WORKER_TRIES || 2);
const BACKOFF_MS = [30000, 60000, 120000];
const TERMS_STATE = "results/terms-state.json";
const REPORT_DIR = onVercel ? "/tmp/lighthouse-reports" : "results/lighthouse";
const PROFILE_DIR = onVercel ? "/tmp/lighthouse-profile" : path.resolve("results/lighthouse-profile");

const config = {
  extends: desktopConfig.extends,
  settings: {
    ...desktopConfig.settings,
    disableStorageReset: true,
  },
};

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errorText(error) {
  const message = error instanceof Error ? error.message : String(error);
  return message.split("\n")[0];
}

function isRetryable(error) {
  return /ERR_CONNECTION_CLOSED|ERR_CONNECTION_RESET|ERR_CONNECTION_REFUSED|ERR_TIMED_OUT|ERR_NETWORK_CHANGED|ERR_EMPTY_RESPONSE|ERR_HTTP2_PROTOCOL_ERROR|ERR_ABORTED|ERR_SOCKET_NOT_CONNECTED|Timeout|429|net::|ECONNRESET|PROTOCOL_TIMEOUT/.test(errorText(error));
}

function reportPath(name) {
  return path.join(REPORT_DIR, `${name.toLowerCase().replace(/\s+/g, "-")}.html`);
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

async function clickCheckRow(page, label) {
  const row = page
    .locator("p")
    .filter({ hasText: new RegExp(`^${escapeRegExp(label)}$`) })
    .locator("xpath=..");
  await row.locator("xpath=./div[1]").click();
}

async function dismissTerms(page) {
  const heading = page.getByText("Please read terms before using the service.");
  const shown = await heading
    .waitFor({ state: "visible", timeout: 30000 })
    .then(() => true)
    .catch(() => false);
  if (!shown) return false;
  await clickCheckRow(page, "Agree to the terms");
  await clickCheckRow(page, "SuiVision");
  await page.getByRole("button", { name: "Confirm" }).click({ timeout: 10000 });
  await heading.waitFor({ state: "hidden", timeout: 15000 });
  return true;
}

async function gotoWithRetry(page, url) {
  let lastError;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      return await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60000 });
    } catch (error) {
      lastError = error;
      if (!isRetryable(error) || attempt === MAX_ATTEMPTS) throw error;
      const wait = BACKOFF_MS[attempt - 1] || BACKOFF_MS.at(-1);
      console.log(`goto retry ${attempt} after ${wait}ms: ${errorText(error)}`);
      await sleep(wait);
    }
  }
  throw lastError;
}

async function readAccepted(page) {
  return page.evaluate(() => {
    const raw = localStorage.getItem("useWebConfigStore");
    return raw ? JSON.parse(raw).state?.isTerm === true : false;
  });
}

async function ensureTermsClosed(page) {
  await gotoWithRetry(page, "https://app.cetus.zone/swap");
  if (await readAccepted(page)) {
    console.log("terms already accepted");
    return;
  }
  if (existsSync(TERMS_STATE)) {
    const state = JSON.parse(readFileSync(TERMS_STATE, "utf8"));
    const origin = state.origins?.find((item) => item.origin === "https://app.cetus.zone");
    if (origin?.localStorage) {
      await page.evaluate((items) => {
        for (const item of items) localStorage.setItem(item.name, item.value);
      }, origin.localStorage);
      await page.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
    }
  }
  if (await readAccepted(page)) {
    console.log("terms already accepted");
    return;
  }
  const dismissed = await dismissTerms(page);
  if (!dismissed) throw new Error("条款弹窗没有出现，也无法从已保存状态恢复");
  const confirmed = await page.evaluate(() => {
    const raw = localStorage.getItem("useWebConfigStore");
    return raw ? JSON.parse(raw).state?.isTerm === true : false;
  });
  if (!confirmed) throw new Error("关闭弹窗后 isTerm 没有写成 true");
  console.log("terms closed");
}

async function dismissRiskDialog(page, url, labels) {
  await gotoWithRetry(page, url);
  const heading = page.getByText("Risk Acknowledgement", { exact: true });
  const shown = await heading
    .waitFor({ state: "visible", timeout: 20000 })
    .then(() => true)
    .catch(() => false);
  if (!shown) return false;
  for (const label of labels) await clickCheckRow(page, label);
  const button = page.getByRole("button", { name: "Continue" });
  if (!(await button.isEnabled())) throw new Error(`风险弹窗的 Continue 仍不可用: ${url}`);
  await button.click();
  await heading.waitFor({ state: "hidden", timeout: 15000 });
  return true;
}

async function ensurePopupsClosed(page) {
  const pending = await page.evaluate(() => {
    const leverage = JSON.parse(localStorage.getItem("useLeverageStore") || "{}");
    const pro = JSON.parse(localStorage.getItem("useProListStore") || "{}");
    const web = JSON.parse(localStorage.getItem("useWebConfigStore") || "{}");
    return {
      margin: leverage.state?.isShowLeverageRickModal !== false,
      pro: pro.state?.isShowTokenRickModal !== false,
      tip: web.state?.showSwapWidgetTips !== false,
    };
  });

  if (pending.tip) {
    const tip = page.getByText("You can quickly call out swap widget");
    let visible = await tip
      .waitFor({ state: "visible", timeout: 8000 })
      .then(() => true)
      .catch(() => false);
    if (!visible) {
      await gotoWithRetry(page, "https://app.cetus.zone/pools?tab=clmm_pools");
      visible = await tip
        .waitFor({ state: "visible", timeout: 20000 })
        .then(() => true)
        .catch(() => false);
    }
    if (!visible) throw new Error("兑换组件提示还开着，但页面上没有找到关闭按钮");
    await tip.locator("xpath=ancestor::*[.//button][1]").locator("button").last().click();
    await tip.waitFor({ state: "hidden", timeout: 5000 });
    const remembered = await page.evaluate(() => {
      const raw = localStorage.getItem("useWebConfigStore");
      return raw ? JSON.parse(raw).state?.showSwapWidgetTips === false : false;
    });
    if (!remembered) throw new Error("兑换组件提示关闭后没有记住");
    console.log("swap widget tip closed");
  } else {
    console.log("swap widget tip already closed");
  }

  if (pending.margin) {
    const closed = await dismissRiskDialog(page, "https://app.cetus.zone/margin", [
      "I acknowledge and accept all the risk.",
      "Don't remind me again",
    ]);
    if (!closed) throw new Error("Margin 风险弹窗没有出现，也无法从已保存状态跳过");
    const remembered = await page.evaluate(() => {
      const raw = localStorage.getItem("useLeverageStore");
      return raw ? JSON.parse(raw).state?.isShowLeverageRickModal === false : false;
    });
    if (!remembered) throw new Error("Margin 风险弹窗关闭后没有记住");
    console.log("margin risk dialog closed");
  } else {
    console.log("margin risk dialog already closed");
  }

  if (pending.pro) {
    const closed = await dismissRiskDialog(page, "https://app.cetus.zone/pro/token", [
      "I acknowledge the risk",
      "Don't show this alert again",
    ]);
    if (!closed) throw new Error("Pro 风险弹窗没有出现，也无法从已保存状态跳过");
    const remembered = await page.evaluate(() => {
      const raw = localStorage.getItem("useProListStore");
      return raw ? JSON.parse(raw).state?.isShowTokenRickModal === false : false;
    });
    if (!remembered) throw new Error("Pro 风险弹窗关闭后没有记住");
    console.log("pro risk dialog closed");
  } else {
    console.log("pro risk dialog already closed");
  }
}

async function clearHttpCache(page) {
  const client = await page.context().newCDPSession(page);
  try {
    await client.send("Network.clearBrowserCache");
  } finally {
    await client.detach();
  }
}

function withTimeout(promise, ms, label = "lighthouse") {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label} timeout ${ms}ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

async function clearCacheOnPort(port) {
  const browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`);
  try {
    const context = browser.contexts()[0];
    const page = context.pages()[0] || (await context.newPage());
    await clearHttpCache(page);
  } finally {
    await browser.close();
  }
}

async function auditPage(chrome, name, url) {
  let lastError;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      await clearCacheOnPort(chrome.port);
      console.log(`${name}\tstart`);
      const result = await withTimeout(
        lighthouse(url, { port: chrome.port, output: "html", logLevel: "error" }, config),
        AUDIT_TIMEOUT_MS,
      );
      if (!result?.lhr || typeof result.report !== "string") {
        throw new Error("Lighthouse 没有返回 HTML 报告");
      }
      const file = reportPath(name);
      writeFileSync(file, result.report);
      const score = Math.round((result.lhr.categories.performance?.score || 0) * 100);
      const lcp = result.lhr.audits["largest-contentful-paint"]?.displayValue || "";
      console.log(`${name}\tscore ${score}\tLCP ${lcp}\t${file}`);
      return;
    } catch (error) {
      lastError = error;
      if (errorText(error).includes("lighthouse timeout")) {
        console.log(`${name}\tTIMEOUT\t${errorText(error)}`);
        try {
          chrome.kill();
        } catch {}
        process.exit(2);
      }
      if (!isRetryable(error) || attempt === MAX_ATTEMPTS) throw error;
      const wait = BACKOFF_MS[attempt - 1] || BACKOFF_MS.at(-1);
      console.log(`${name}\tattempt ${attempt}\t${errorText(error)}`);
      console.log(`${name}\tretry ${attempt + 1} after ${wait}ms`);
      await sleep(wait);
    }
  }
  throw lastError;
}

function killProfileChrome() {
  try {
    execFileSync("pkill", ["-f", `user-data-dir=${PROFILE_DIR}`], { stdio: "ignore" });
  } catch {}
}

async function chromeExecutable() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  if (onVercel) {
    chromiumPack.setGraphicsMode = false;
    console.log("extracting chromium");
    const executable = await chromiumPack.executablePath();
    console.log(`chromium ready ${executable}`);
    return executable;
  }
  return localChrome;
}

function chromeFlags() {
  if (!onVercel) return ["--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check"];
  return [...chromiumPack.args, "--no-first-run", "--no-default-browser-check"];
}

function runWorker(name) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [scriptPath], {
      cwd: path.dirname(scriptPath),
      env: { ...process.env, ONLY: name, LH_WORKER: "1" },
      stdio: "inherit",
    });
    const timer = setTimeout(() => {
      console.log(`${name}\tTIMEOUT kill worker`);
      child.kill("SIGKILL");
      killProfileChrome();
    }, AUDIT_TIMEOUT_MS + 60000);
    child.on("exit", (code) => {
      clearTimeout(timer);
      resolve(code ?? 1);
    });
  });
}

async function runBatch() {
  mkdirSync(REPORT_DIR, { recursive: true });
  let ran = false;
  for (const [name] of selected) {
    const file = reportPath(name);
    if (existsSync(file) && process.env.FORCE !== "1") {
      console.log(`${name}\tskip ${file}`);
      continue;
    }
    if (ran) {
      console.log(`wait ${PAGE_GAP_MS}ms before next page`);
      await sleep(PAGE_GAP_MS);
    }
    ran = true;
    let code = 1;
    for (let attempt = 1; attempt <= WORKER_TRIES; attempt += 1) {
      killProfileChrome();
      await sleep(1000);
      code = await runWorker(name);
      if (code === 0 && existsSync(file)) break;
      console.log(`${name}\tworker exit ${code}`);
      if (attempt < WORKER_TRIES) {
        console.log(`${name}\tretry worker after ${PAGE_GAP_MS}ms`);
        await sleep(PAGE_GAP_MS);
      }
    }
    if (code !== 0) console.log(`${name}\tFAILED`);
  }
}

async function runWorkerMain() {
  process.stdout._handle?.setBlocking?.(true);
  console.log(`worker start ${selected.map(([name]) => name).join(",")}`);
  mkdirSync(REPORT_DIR, { recursive: true });
  mkdirSync(PROFILE_DIR, { recursive: true });

  console.log("launching chrome");
  const chrome = await withTimeout(launchChrome({
    chromePath: await chromeExecutable(),
    userDataDir: PROFILE_DIR,
    port: 9333,
    chromeFlags: chromeFlags(),
    maxConnectionRetries: 40,
  }), 60000, "启动 Chrome");
  console.log(`chrome ready port ${chrome.port}`);

  let browser;
  try {
    browser = await chromium.connectOverCDP(`http://127.0.0.1:${chrome.port}`, { timeout: 20000 });
    const context = browser.contexts()[0];
    const page = context.pages()[0] || (await context.newPage());
    await page.setViewportSize({ width: 1350, height: 940 });
    console.log("opening page to close dialogs");
    await ensureTermsClosed(page);
    await ensurePopupsClosed(page);
    await browser.close();
    browser = undefined;

    for (let index = 0; index < selected.length; index += 1) {
      if (index > 0) {
        console.log(`wait ${PAGE_GAP_MS}ms before next page`);
        await sleep(PAGE_GAP_MS);
      }
      const [name, url] = selected[index];
      try {
        await auditPage(chrome, name, url);
      } catch (error) {
        console.log(`${name}\tFAILED\t${errorText(error)}`);
        process.exitCode = 1;
      }
    }
  } finally {
    await browser?.close().catch(() => {});
    chrome.kill();
  }
}

if (process.env.LH_WORKER === "1") {
  await runWorkerMain();
} else {
  await runBatch();
}
