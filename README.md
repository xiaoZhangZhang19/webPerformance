# Cetus 性能测试

测量 [Cetus](https://app.cetus.zone/swap) 各页面的加载性能，使用 Lighthouse 桌面预设，输出原生 HTML 报告。可以在本机页面上发起测量、查看和下载，也可以把已生成的报告部署到 Vercel。

测量必须在本机 Chrome 上跑，结果对应当时这台电脑的网络。Vercel 只负责打开和下载已经生成的 HTML，不能在云端重跑测试。

## 环境

- Node.js `>= 22.19`
- 可访问 `https://app.cetus.zone`

```bash
npm install
npx playwright install chromium
```

如果 Chrome 不在本机默认路径，先设置：

```bash
export CHROME_PATH="/path/to/Google Chrome for Testing"
```

## 本机页面

```bash
npm start
```

打开 http://127.0.0.1:4173 。

- **跑全部页面**：测量下面 13 个页面。页面之间间隔 45 秒，全量大约 20 分钟。
- **跑这一页**：只测选中的页面。
- 测量过程中可以 **停止**。
- 结束后可以 **查看报告**（Lighthouse 原生页面）或 **下载 HTML**。

测量前会关闭条款弹窗、Margin / Pro 的风险确认，以及兑换组件提示。不会填写金额、连接钱包或发起交易。

## 命令行

```bash
FORCE=1 npm run lighthouse
```

只测部分页面：

```bash
ONLY="Swap,Margin" FORCE=1 npm run lighthouse
```

`ONLY` 的名称要和下面的页面名一致。已有同名 HTML 时，不加 `FORCE=1` 会跳过。

报告写在 `results/lighthouse/`。

## 页面

| 名称 | 地址 |
|---|---|
| Swap | https://app.cetus.zone/swap |
| Limit | https://app.cetus.zone/limit |
| DCA | https://app.cetus.zone/dca |
| Margin | https://app.cetus.zone/margin |
| Token Pro | https://app.cetus.zone/pro/token |
| LP Pro | https://app.cetus.zone/pro/lp |
| CLMM Pools | https://app.cetus.zone/pools?tab=clmm_pools |
| DLMM Pools | https://app.cetus.zone/pools?tab=dlmm_pools |
| Farms | https://app.cetus.zone/farms |
| Vaults | https://app.cetus.zone/vaults |
| xCETUS | https://app.cetus.zone/xCetus |
| Stats | https://app.cetus.zone/stats |
| Mayan | https://app.cetus.zone/cross-swap/mayan |

## 部署到 Vercel

先完成本机测量，确认 `results/lighthouse/` 里已有 HTML，再在项目目录执行：

```bash
npm i -g vercel
vercel login
vercel --prod
```

第一次执行时，目录选当前项目，其余设置保持默认。构建会执行 `node build-site.mjs`，发布目录是 `public`。终端给出的网址可以查看和下载这些报告。

测出新结果后，再执行一次 `vercel --prod`。同事要发布自己的结果，在自己的电脑上测完后同样执行 `vercel --prod`，各自使用自己的 Vercel 项目。

可选：页面上显示测量人。

```bash
REPORT_AUTHOR=你的名字 vercel --prod
```

`results/lighthouse-profile/` 是测量用的浏览器配置，里面有本机登录态，不会上传。
