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
- 结束后可以 **查看报告**（Lighthouse 原生页面）或 **下载 HTML**。刚跑完的报告保存在当前浏览器里，分数、查看和下载都用这一份，刷新后还在。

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

代码推到 GitHub 后，在 Vercel 里导入这个仓库。框架选 Other，Build Command 用 `node build-site.mjs`，不要另外设置 Output Directory。安装命令保持仓库里的 `vercel.json`。

部署完成后，页面上的 **跑全部页面** 和 **跑这一页** 会在 Vercel 的 Chrome 里测量，网络是 Vercel 的，不是访问者自己的网络。浏览器会一直等待这次测量，日志在结束前持续更新。跑完的 HTML 保存在当前浏览器里，分数、查看和下载都用这次的结果，不会退回部署时的旧报告。单页一般可以跑完。全部 13 页大约 20 分钟，平台单次运行上限是 300 秒，全量可能被中途切断。要得到自己网络下的结果，仍在本机执行 `npm start`。

新代码需要重新部署后才会生效。`results/lighthouse-profile/` 不会上传。
