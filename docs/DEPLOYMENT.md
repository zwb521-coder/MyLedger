# MyLedger 热铁盒静态部署

**后续更新：用户已明确改为Cloudflare Pages，当前正式地址为 [myledger-1nm.pages.dev](https://myledger-1nm.pages.dev/)，离线就绪已由正式Edge/WebKit检查和用户手机确认。** 新部署及当前Supabase回调见 [Cloudflare部署记录](CLOUDFLARE_DEPLOYMENT.md)。本页热铁盒过程和原回调保留为历史；旧站没有删除。

目标站点：[https://zwbjz.rth1.xyz/](https://zwbjz.rth1.xyz/)，域名根目录。项目沿用 Vite `base='./'` + 哈希导航；如以后改为 `/myledger/`，同一产物可放入该目录，但需要调整 Supabase 允许回调，且不同来源/安装存储要重新核对，不能当成原本机库自动搬迁。

**本次结果：33个完整文件已上传，正式入口已加载最新构建。** 用户自行开通会员后PNG/SVG权限恢复，最终ZIP为 `F:\JIZ\release\MyLedger-0.8.0-20261025T082057Z.zip`。当前测试浏览器的sw.js请求被热铁盒403拦截，正式离线尚未就绪；全资源HTTP/MIME检查亦未完成。Supabase正式URL已实际保存。完整证据及人工待办见 [第八阶段验收](STAGE_8_ACCEPTANCE.md)。

## 构建及上传内容

```powershell
cd F:\JIZ
npm ci
npm run typecheck
npm run format:check
npm run build
npm run verify:release
npm run preview
```

Node.js >=22.12，实际开发使用24。只将 `.env.example` 的两项公开配置填入 `.env.production.local`；此机器已使用用户提供的 URL/Publishable Key 配置。它被 Git 忽略，构建时公开值会进入 JS，这是前端 SDK 的设计。禁止 service_role、Secret Key、管理密码进入任何 VITE_ 变量。

`npm run release` 使用 Node 自动构建、检查并生成 `release/MyLedger-0.8.0-日期时间.zip`、ZIP SHA256 和逐文件 SHA256，无需修改 Windows 脚本执行策略。ZIP 顶层直接是 `index.html`、`sw.js`、`manifest.webmanifest`、`version.json`、`favicon.svg`、`icons/`、`assets/`。不得嵌一层 dist 文件夹后遗漏主页；不能上传 `.env`、源代码、SQL、node_modules、测试服务或 JSON 账本备份。

上传前在原应用导出一次自己的完整 JSON，并核对文件可打开、数量和时间正确。不要把自己的备份公开放到托管目录。本阶段自动测试另用隔离账本下载 JSON 再恢复到全新环境，不读取或上传用户账本。

## 热铁盒操作

1. 登录 [热铁盒网页托管](https://host.retiehe.com/)，打开已有 `zwbjz.rth1.xyz` 网站，不新建付费服务。
2. 先保留现有可用的静态文件副本，以便回滚。通过上传菜单选择本次 ZIP，或完整上传 dist 内的文件和目录；入口在网站根目录。官方说明支持 HTML/文件夹/压缩包上传，见 [热铁盒介绍](https://host-intro.retiehe.com/)。具体按钮以后台当前界面为准。
3. 不删除旧 `assets/` 哈希文件；旧标签可能仍需要它们。优先资源先上传、再入口/Manifest/版本、最后 SW，避免半次发布；如后台支持完整目录发布，使用其完整发布流程。确认保存/发布后再验收。
4. HTTPS 打开根入口和 `/#/accounts`，刷新不应出现404。检查 Manifest 是 JSON、sw.js 是 JavaScript、PNG 是图片，均返回200且内容与发布清单相符。
5. 如后台允许设置响应头：index.html、sw.js、Manifest、version.json 使用 no-cache；带哈希的 assets 可长期缓存 immutable。SW 注册本身使用 updateViaCache:none，更新检查绕过 HTTP 缓存。已为精确/sw.js保存JavaScript Content-Type及“不存储”规则；WAF仍返回403，公开响应头生效待复验。
6. 看到“请求可疑”/Request Blocked，应由用户在浏览器完成平台人机验证或联系平台；不能把该页面视为成功部署，也不应停用站点安全防护。终端受到 WAF 拦截不等于用户浏览器必定不可用。

当前套餐额度、流量限制和可能收费以热铁盒后台为准，会员由用户自行开通，代理未代购，也不编造额度。静态托管承载应用文件，Supabase 承载认证和私人账本，两个服务各有自己的额度；大量多年账本和频繁整图投影的性能需实际监测。

## Supabase 生产回调

已在项目YOUR_PROJECT的Authentication → URL Configuration实际保存如下配置；本节同时供复核：

```text
Site URL: https://zwbjz.rth1.xyz/
Redirect URLs:
https://zwbjz.rth1.xyz/
https://zwbjz.rth1.xyz/?recovery=1
```

若实际从 `/index.html` 开始登录，再加完整的 `/index.html` 和 `/index.html?recovery=1`；建议统一使用根入口。保留仍在使用的本地开发允许项，不覆盖其他合法回调。不要填哈希路由；PKCE 查询回到实际静态入口，SDK 再进入应用。正式子目录则填 `https://域名/myledger/` 及其 `?recovery=1`。官方配置依据：[Redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls)。

Email provider/验证设置沿用第七阶段。默认邮件模板保留 ConfirmationURL，发信限制/SMTP按实际项目配置；重置与验证链接必须在发起请求的同一浏览器来源打开。代码里 callbackUrl 自动产生当前部署入口，不硬编码 localhost。Publishable Key 无权设置 Auth 后台 URL，需项目管理员在控制台操作；没有访问权限时不声称已配置。

Stage7 SQL 已由用户执行，**本阶段不再次执行迁移、不重建表、不重置云账本**。原文件 `F:\JIZ\supabase\migrations\202610250001_sync.sql` SHA256：`4D3FE2A86865943EB9BC247B23F8630B9DA7B96ED30C7BD8DDC688EDC4A1B322`。浏览器只用 Publishable Key，RLS和原子 RPC继续保护所属账本。

## 上线后与回滚

用正式 URL 分别在 iPhone Safari/主屏幕和 Windows Edge 登录同一账号，先预览首次同步，核对账户及逐笔原币金额、预算、周期状态，再测试离线记录和重联。安装与检查表见 [PWA 使用](PWA_GUIDE.md)。不能用测试 Auth/本地 PostgreSQL结果代替真实邮件或两台真机结果。

升级失败时保留现有浏览器数据及队列，重新上传完整静态版本。回滚也只换静态产物；本次未改 DB schema，兼容原 schema7。不要回滚到不认识现有 schema 的早期应用，不清站点数据、不运行清库 SQL。现有旧 SW可能继续服务旧入口，等待新版完整下载后通过“更新应用”切换；不要靠注销SW/删除DB处理财务问题。

实际发布、请求状态、测试命令及未执行项统一记入 [第八阶段验收](STAGE_8_ACCEPTANCE.md)。

部署只读检查命令：`npm run check:deployment`。比较dist中的全部公开文件与正式HTTP内容、SHA256及MIME，遇403立即停止，不绕过验证码；当前结果1/33，不能当作全部通过。
