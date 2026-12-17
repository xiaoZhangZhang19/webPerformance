import { chromium } from "playwright";
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";

const executablePath =
  process.env.CHROME_PATH ||
  "/Users/xiaojian/Library/Caches/ms-playwright/chromium-1223/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing";

const pages = [
  ["Swap", "https://app.cetus.zone/swap"],
  ["Limit", "https://app.cetus.zone/limit"],
  ["DCA", "https://app.cetus.zone/dca"],
  ["Margin", "https://app.cetus.zone/margin"],
  ["Token Pro", "https://app.cetus.zone/pro/token"],
  ["LP Pro", "https://app.cetus.zone/pro/lp"],
  ["Pools", "https://app.cetus.zone/pools"],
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

const browser = await chromium.launch({
  executablePath,
  headless: true,
});

const PAGE_GAP_MS = Number(process.env.PAGE_GAP_MS || 45000);
const MAX_ATTEMPTS = Number(process.env.MAX_ATTEMPTS || 4);
const BACKOFF_MS = [30000, 60000, 120000];
const TERMS_STATE = "results/terms-state.json";

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function errorText(error) {
  const message = error instanceof Error ? error.message : String(error);
  return message.split("\n")[0];
}

function isRetryable(error) {
  return /ERR_CONNECTION_CLOSED|ERR_CONNECTION_RESET|ERR_CONNECTION_REFUSED|ERR_TIMED_OUT|ERR_NETWORK_CHANGED|ERR_EMPTY_RESPONSE|ERR_HTTP2_PROTOCOL_ERROR|ERR_ABORTED|ERR_SOCKET_NOT_CONNECTED|Timeout|429|net::/.test(errorText(error));
}

async function clickTermsBox(page, label) {
  const row = page
    .locator("p")
    .filter({ hasText: new RegExp(`^${label}$`) })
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

  await clickTermsBox(page, "Agree to the terms");
  await clickTermsBox(page, "SuiVision");
  const confirm = page.getByRole("button", { name: "Confirm" });
  await confirm.click({ timeout: 10000 });
  await heading.waitFor({ state: "hidden", timeout: 15000 });
  return true;
}

async function acceptTerms(browser) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: "zh-CN",
  });
  const page = await context.newPage();
  try {
    let lastError;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
      try {
        await page.goto("https://app.cetus.zone/swap", { waitUntil: "domcontentloaded", timeout: 60000 });
        lastError = undefined;
        break;
      } catch (error) {
        lastError = error;
        if (!isRetryable(error) || attempt === MAX_ATTEMPTS) break;
        const wait = BACKOFF_MS[attempt - 1] || BACKOFF_MS.at(-1);
        console.log(`terms goto retry ${attempt} after ${wait}ms: ${errorText(error)}`);
        await sleep(wait);
      }
    }
    if (lastError) throw lastError;
    const dismissed = await dismissTerms(page);
    if (!dismissed) throw new Error("条款弹窗没有出现，无法执行关闭");
    const accepted = await page.evaluate(() => {
      const raw = localStorage.getItem("useWebConfigStore");
      return raw ? JSON.parse(raw).state?.isTerm === true : false;
    });
    if (!accepted) throw new Error("关闭弹窗后 isTerm 没有写成 true");
    return await context.storageState();
  } finally {
    await context.close();
  }
}

mkdirSync("results", { recursive: true });

let storageState;
if (existsSync(TERMS_STATE)) {
  storageState = JSON.parse(readFileSync(TERMS_STATE, "utf8"));
  console.log("reuse saved terms acceptance");
} else {
  console.log("closing terms dialog");
  storageState = await acceptTerms(browser);
  writeFileSync(TERMS_STATE, JSON.stringify(storageState));
  console.log("terms closed");
}

const results = [];

function writeResults() {
  let pagesOut = results;
  if (only.size) {
    let previous = [];
    try {
      previous = JSON.parse(readFileSync("results/page-load.json", "utf8")).pages || [];
    } catch {}
    const byName = new Map(previous.map((page) => [page.name, page]));
    for (const page of results) byName.set(page.name, page);
    pagesOut = pages.map(([name]) => byName.get(name)).filter(Boolean);
  }
  writeFileSync("results/page-load.json", JSON.stringify({
    measuredAt: new Date().toISOString(),
    viewport: "1440x900",
    cache: "cold context per page, after terms accepted",
    interactions: "close terms dialog once, then open each page",
    throttling: "none",
    pageGapMs: PAGE_GAP_MS,
    maxAttempts: MAX_ATTEMPTS,
    pages: pagesOut,
  }, null, 2));
}

async function measureOnce(name, url) {
  const started = Date.now();
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
    locale: "zh-CN",
    storageState,
  });
  const page = await context.newPage();
  await page.addInitScript(() => {
    window.__lcp = [];
    window.__cls = 0;
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          window.__lcp.push({
            start: entry.startTime,
            size: entry.size,
            url: entry.url || "",
            tag: entry.element ? entry.element.tagName : "",
            text: entry.element
              ? (entry.element.innerText || "").replace(/\s+/g, " ").slice(0, 80)
              : "",
          });
        }
      }).observe({ type: "largest-contentful-paint", buffered: true });
    } catch {}
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          if (!entry.hadRecentInput) window.__cls += entry.value;
        }
      }).observe({ type: "layout-shift", buffered: true });
    } catch {}
  });

  try {
    const response = await page.goto(url, { waitUntil: "load", timeout: 60000 });
    await page.waitForTimeout(2500);
    const termsVisible = await page
      .getByText("Please read terms before using the service.")
      .isVisible()
      .catch(() => false);
    if (termsVisible) throw new Error("条款弹窗仍然打开");
    const metrics = await page.evaluate(() => {
      const nav = performance.getEntriesByType("navigation")[0];
      const paints = performance.getEntriesByType("paint");
      const fcp = paints.find((item) => item.name === "first-contentful-paint");
      const resources = performance.getEntriesByType("resource");
      let transfer = 0;
      let decoded = 0;
      let jsCount = 0;
      let jsTransfer = 0;
      let jsDecoded = 0;
      let hiddenTransfer = 0;
      for (const resource of resources) {
        const isJs = /\.js(\?|$)/.test(resource.name) || resource.initiatorType === "script";
        if (resource.transferSize > 0) {
          transfer += resource.transferSize;
          if (isJs) jsTransfer += resource.transferSize;
        } else {
          hiddenTransfer += 1;
        }
        decoded += resource.decodedBodySize || 0;
        if (isJs) {
          jsCount += 1;
          jsDecoded += resource.decodedBodySize || 0;
        }
      }
      const lcp = window.__lcp.at(-1) || null;
      return {
        ttfb: nav ? Math.round(nav.responseStart - nav.requestStart) : null,
        fcp: fcp ? Math.round(fcp.startTime) : null,
        dcl: nav ? Math.round(nav.domContentLoadedEventEnd) : null,
        load: nav ? Math.round(nav.loadEventEnd) : null,
        lcp: lcp ? Math.round(lcp.start) : null,
        lcpLabel: lcp ? lcp.text || lcp.url || lcp.tag : "",
        cls: Math.round((window.__cls || 0) * 1000) / 1000,
        resources: resources.length,
        transfer,
        decoded,
        hiddenTransfer,
        jsCount,
        jsTransfer,
        jsDecoded,
        preload: document.querySelectorAll('link[rel="modulepreload"]').length,
        dom: document.getElementsByTagName("*").length,
        title: document.title,
      };
    });
    console.log(
      `${name}\tFCP ${metrics.fcp}ms\tLCP ${metrics.lcp}ms\tload ${metrics.load}ms\tJS ${metrics.jsCount}`,
    );
    return {
      name,
      url,
      finalUrl: page.url(),
      status: response ? response.status() : null,
      termsClosed: true,
      elapsedMs: Date.now() - started,
      ...metrics,
    };
  } finally {
    await page.close({ runBeforeUnload: false }).catch(() => {});
    await context.close();
  }
}

for (let index = 0; index < selected.length; index += 1) {
  if (index > 0) {
    console.log(`wait ${PAGE_GAP_MS}ms before next page`);
    await sleep(PAGE_GAP_MS);
  }
  const [name, url] = selected[index];
  let recorded;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      recorded = await measureOnce(name, url);
      recorded.attempts = attempt;
      break;
    } catch (error) {
      const retry = isRetryable(error) && attempt < MAX_ATTEMPTS;
      console.log(`${name}\tattempt ${attempt}\t${errorText(error)}`);
      if (!retry) {
        recorded = {
          name,
          url,
          error: error instanceof Error ? error.message : String(error),
          attempts: attempt,
        };
        break;
      }
      const wait = BACKOFF_MS[attempt - 1] || BACKOFF_MS.at(-1);
      console.log(`${name}\tretry ${attempt + 1} after ${wait}ms`);
      await sleep(wait);
    }
  }
  results.push(recorded);
  writeResults();
}

await browser.close();
console.log("wrote results/page-load.json");
