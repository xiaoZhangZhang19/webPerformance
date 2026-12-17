import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

export const pages = [
  { name: "Swap", fileName: "swap.html", url: "https://app.cetus.zone/swap" },
  { name: "Limit", fileName: "limit.html", url: "https://app.cetus.zone/limit" },
  { name: "DCA", fileName: "dca.html", url: "https://app.cetus.zone/dca" },
  { name: "Margin", fileName: "margin.html", url: "https://app.cetus.zone/margin" },
  { name: "Token Pro", fileName: "token-pro.html", url: "https://app.cetus.zone/pro/token" },
  { name: "LP Pro", fileName: "lp-pro.html", url: "https://app.cetus.zone/pro/lp" },
  { name: "CLMM Pools", fileName: "clmm-pools.html", url: "https://app.cetus.zone/pools?tab=clmm_pools" },
  { name: "DLMM Pools", fileName: "dlmm-pools.html", url: "https://app.cetus.zone/pools?tab=dlmm_pools" },
  { name: "Farms", fileName: "farms.html", url: "https://app.cetus.zone/farms" },
  { name: "Vaults", fileName: "vaults.html", url: "https://app.cetus.zone/vaults" },
  { name: "xCETUS", fileName: "xcetus.html", url: "https://app.cetus.zone/xCetus" },
  { name: "Stats", fileName: "stats.html", url: "https://app.cetus.zone/stats" },
];

const sourceDir = path.resolve("results/lighthouse");
const runtimeDir = "/tmp/lighthouse-reports";

export function resolveReport(fileName) {
  if (process.env.VERCEL) {
    const fresh = path.join(runtimeDir, fileName);
    if (existsSync(fresh)) return fresh;
  }
  const bundled = path.join(sourceDir, fileName);
  return existsSync(bundled) ? bundled : null;
}
const outputDir = path.resolve("public");
const reportDir = path.join(outputDir, "reports");
const templatePath = path.resolve("site/index.template.html");

function extractLighthouse(html) {
  const marker = html.indexOf("window.__LIGHTHOUSE_JSON__");
  if (marker < 0) return null;
  const start = html.indexOf("{", marker);
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < html.length; index += 1) {
    const char = html[index];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) return JSON.parse(html.slice(start, index + 1));
    }
  }
  return null;
}

export function readReport(fileName) {
  const page = pages.find((item) => item.fileName === fileName);
  const source = resolveReport(fileName);
  if (!page || !source) return null;
  const html = readFileSync(source, "utf8");
  return { ...page, ready: true, ...summaryFor(fileName), html };
}

function summaryFor(fileName) {
  const source = resolveReport(fileName);
  if (!source) return { fileName };
  const html = readFileSync(source, "utf8");
  const lhr = extractLighthouse(html);
  if (!lhr) return { fileName };
  const score = lhr.categories?.performance?.score;
  return {
    fileName,
    url: lhr.finalDisplayedUrl || lhr.requestedUrl || "",
    fetchTime: lhr.fetchTime || "",
    formFactor: lhr.configSettings?.formFactor || "",
    score: typeof score === "number" ? Math.round(score * 100) : null,
    lcp: lhr.audits?.["largest-contentful-paint"]?.displayValue || "",
  };
}

function escapeHtml(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function card(page) {
  if (!page.ready) {
    return `<article class="card missing">
      <h2>${escapeHtml(page.name)}</h2>
      <p class="muted">尚未生成</p>
    </article>`;
  }
  const when = page.fetchTime
    ? new Date(page.fetchTime).toLocaleString("zh-CN", { hour12: false })
    : "";
  return `<article class="card">
      <div>
        <h2>${escapeHtml(page.name)}</h2>
        <p class="url">${escapeHtml(page.url)}</p>
      </div>
      <dl>
        <div><dt>性能分</dt><dd>${page.score ?? "—"}</dd></div>
        <div><dt>LCP</dt><dd>${page.lcp || "—"}</dd></div>
        <div><dt>测量时间</dt><dd>${when || "—"}</dd></div>
      </dl>
      <div class="actions">
        <a class="primary" href="reports/${escapeHtml(page.fileName)}">查看报告</a>
        <a href="reports/${escapeHtml(page.fileName)}" download="${escapeHtml(page.fileName)}">下载 HTML</a>
      </div>
    </article>`;
}

export function listReports() {
  const available = new Set(
    existsSync(sourceDir)
      ? readdirSync(sourceDir, { withFileTypes: true })
        .filter((entry) => entry.isFile() && entry.name.endsWith(".html"))
        .map((entry) => entry.name)
      : [],
  );
  return pages.map((page) => {
    if (!available.has(page.fileName) && !resolveReport(page.fileName)) {
      return { ...page, ready: false, score: null, lcp: "", fetchTime: "" };
    }
    return { ...page, ready: true, ...summaryFor(page.fileName) };
  });
}

function build() {
mkdirSync(outputDir, { recursive: true });
rmSync(reportDir, { recursive: true, force: true });
mkdirSync(reportDir, { recursive: true });

const reports = listReports();
for (const page of reports) {
  if (!page.ready) continue;
  cpSync(path.join(sourceDir, page.fileName), path.join(reportDir, page.fileName));
}

const author = process.env.REPORT_AUTHOR || "";
const template = readFileSync(templatePath, "utf8");
const html = template
  .replaceAll("{{author}}", author ? `<p class="meta">测量人：${escapeHtml(author)}</p>` : "")
  .replaceAll("{{generated}}", new Date().toLocaleString("zh-CN", { hour12: false }))
  .replaceAll("{{reports}}", reports.map(card).join("\n"));
writeFileSync(path.join(outputDir, "index.html"), html);
const faviconPath = path.resolve("site/favicon.ico");
if (existsSync(faviconPath)) cpSync(faviconPath, path.join(outputDir, "favicon.ico"));
console.log(`site ready: ${reports.filter((page) => page.ready).length}/${reports.length} reports`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  build();
}
