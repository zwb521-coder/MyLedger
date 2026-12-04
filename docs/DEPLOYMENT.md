# MyLedger Cloudflare Pages 静态部署

正式站点：[myledger-1nm.pages.dev](https://myledger-1nm.pages.dev/)。应用使用 Vite 相对基础路径和哈希导航，可构建为纯静态网页。

## 构建与部署包

需要 Node.js 22.12+ 和 npm。在项目目录执行：

```powershell
npm ci
npm run typecheck
npm run format:check
npm run release
```

根据 `.env.example` 创建本机 `.env.production.local`，填写自己的 Supabase URL 和 Publishable Key。环境文件不提交到 GitHub；公开配置会进入前端构建。不要填写 Secret Key、service_role 或管理员密码。

`npm run release` 会构建 `dist/`，校验产物并生成 `release/MyLedger-版本-时间.zip`、ZIP SHA256 和逐文件校验清单。ZIP 顶层为应用入口及静态资源，不应再嵌套一层 dist 目录。部署包不包含源代码、SQL、环境文件、测试服务或真实账本备份。

## Cloudflare Pages 上传

1. 打开 Cloudflare Pages 现有的 `myledger` 项目，创建新的生产部署。
2. 上传完整发布 ZIP，或完整的 dist 文件夹。使用项目的 Direct Upload 流程，不必为每次更新重新创建项目。
3. 等待上传及部署成功后，在正式 HTTPS 地址核对页面、版本和离线准备状态。保留可回滚的旧生产部署。
4. `public/_headers` 会复制到产物根目录，由 Pages 解析。入口、Service Worker、Manifest 和版本文件使用更新检查策略；哈希静态资源使用长期缓存。

当前项目使用 Direct Upload；上传源码至 GitHub 不等于已启用 Git 自动部署。后续如需自动构建，应单独配置并验收部署流程。

## Supabase 回调

在自己的 Supabase 项目 Authentication → URL Configuration 中核对：

```text
Site URL: https://myledger-1nm.pages.dev/
Redirect URLs:
https://myledger-1nm.pages.dev/
https://myledger-1nm.pages.dev/?recovery=1
```

自行部署时换成自己的完整 HTTPS 入口；如使用子目录，回调地址也应包含子目录。不要填写哈希路由，不覆盖仍在使用的其他合法回调。此处为配置说明，本次文档更新未修改云端设置、用户或账本。

数据库安装与升级见 [Supabase 配置](SUPABASE_SETUP.md)。已有项目只执行对应的新增迁移，不重复初始化或重置业务表。

## 上线验收与回滚

```powershell
npm run check:deployment
node scripts/check-pwa-production.mjs https://myledger-1nm.pages.dev/
```

资源检查将正式文件的 HTTP 状态、MIME 和 SHA256 与本地 dist 对比；PWA 检查使用隔离浏览器验证 Service Worker 与离线页面。上述脚本结果不能代替实体 iPhone 主屏幕安装、真实账号两机同步或邮件链路验收。详细步骤见 [安装与离线](PWA_GUIDE.md) 和 [第八阶段验收](STAGE_8_ACCEPTANCE.md)。

已有用户在“设置 → 安装与离线”检查并应用更新。发布前另存完整 JSON 备份；不要把账本备份放入公开仓库或托管目录。不同浏览器或网站来源的数据空间互相独立，应通过同一账号同步或明确确认的备份恢复取回账本。

回滚只切换兼容当前数据库结构的静态版本。保留现有浏览器账本、会话、草稿和待上传队列，不通过清除网站数据处理升级问题。
