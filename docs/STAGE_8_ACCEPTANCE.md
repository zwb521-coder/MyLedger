# 第八阶段验收记录

日期：2026-10-25，项目 `F:\JIZ`，v0.8.0。当前正式地址 **https://myledger-1nm.pages.dev/**，用户明确要求改用Cloudflare Pages；原热铁盒站点保留。本页按实际结果更新，部分实体安装/真实两机及邮件项目尚未验收，不能称作“八阶段全部完成”。

最新部署结果：Cloudflare后台34/34文件上传成功；33个公开文件HTTP/MIME/SHA256全部通过，1个_headers由平台解析。Edge/WebKit对正式域名的注册、32个静态缓存键、断网关闭页面后重新打开、10个页面离线访问全部通过。用户手机Safari已明确确认离线资源准备完成。Supabase Site URL已改新域名，新增两项精确回调且保留两项旧回调，共4项；SQL/财务数据未变。完整发布包、哈希、报告和迁移数据边界见 [Cloudflare部署记录](CLOUDFLARE_DEPLOYMENT.md)。下文热铁盒403与旧包过程保留为历史，已不代表新站状态。

## 交付内容

- [x] 审核当前实现、阶段文档、schema7、完整 SQL 和既有测试；不重新初始化、不清库、不改财务模型。
- [x] MyLedger 相对 Manifest、standalone、scope/start_url/id、192/512/maskable/Apple180图标，沿用原蓝色记账图形。
- [x] VitePWA injectManifest/Workbox 公开静态白名单、全部懒加载资源离线缓存；无 Supabase/API/Auth运行时缓存、无登录查询缓存键。
- [x] 就绪/离线/检查失败反馈、安装说明；手动更新，草稿与保存中保护，不强刷其他标签；分 scope 回收旧缓存，不操作业务库。
- [x] 页面/设置分块及 PNG生成按需加载；页面加载失败提示；iPhone/iPad/Windows、深浅色/减少动画沿用并测试。
- [x] 生产公开 Supabase 配置、构建校验脚本、ZIP及SHA256打包流程、热铁盒/回调/安装/离线/备份教程。
- [x] Cloudflare正式部署34文件成功（33公开资源及_headers控制文件）；旧站保留。
- [x] 新站正式Service Worker200/JavaScript，全资源HTTP/MIME/内容检查通过，Edge/WebKit真实离线冷启动通过，用户手机离线就绪已确认。
- [x] 真实Supabase后台Site URL已更新，4项精确Redirect URLs已保存（新旧域名各2项）。
- [ ] 真实邮件验证及找回密码链路。
- [ ] 实体 iPhone 主屏幕安装、软键盘、安全区域、下载分享与 Windows 两机实际同步。

## 数据保护

IndexedDB 仍 schema7/13仓库；原 `qingji-ledger`、guest/UID库名、账户/交易/流水稳定 ID 保留。JSON格式2/schema6。原 SQL SHA256 为 `4D3FE2A86865943EB9BC247B23F8630B9DA7B96ED30C7BD8DDC688EDC4A1B322`，本阶段校验未变，不再次执行迁移。SW和更新代码不调用 deleteDatabase，不删除队列。

所有造数/恢复/清理仅在4173/4174/4175测试上下文；不访问用户5173或实际托管账号的财务数据。生产代码包含真实公开项目 URL/Publishable Key，无管理员凭据；云联调的 Auth协议替身只在loopback测试服务，SQL/RLS/原子财务 RPC实际在 PostgreSQL 引擎运行。

## 自动化执行记录（最终本地交付）

| 检查                                  | 实际结果                                 | 边界                                                                                                   |
| ------------------------------------- | ---------------------------------------- | ------------------------------------------------------------------------------------------------------ |
| `npm run test:unit`                   | 272/272通过                              | 含原财务规则、仓储、迁移、备份、两actor PostgreSQL权限/CAS/幂等及3项PWA缓存边界                        |
| 原功能完整Edge/WebKit回归             | 154项逐项验证：149首轮通过+5单独复测通过 | 同时运行多套浏览器时5项WebKit加载超时；单独1 worker复测全部通过，不修改财务断言                        |
| `npm run test:cloud:browser`          | 16/16通过                                | 官方SDK+测试Auth协议+真实PostgreSQL；离线冷启动写账、跨刷新队列、另一隔离设备下载，非实体两机/真实邮件 |
| PWA专项                               | 最终20/20通过                            | 真实SW、切换构建、Edge/WebKit、首次安装失败后同页重试及公开路径诊断；非实体安装                        |
| `npm run typecheck`                   | 通过                                     | TS严格检查，包含PWA配置/测试                                                                           |
| 生产构建、`verify:release`、`release` | 全部通过                                 | 33公开文件807015字节，ZIP约263kB，实际公开云配置，原SQL未变                                            |
| 格式/依赖审计                         | format:check通过；npm安装审计0漏洞       | 新增打包使用fflate开发依赖，不修改Windows脚本执行策略                                                  |

升级保护曾发现提交事件与React之间的微任务时序造成已保存表单误判，已修正为保留提交事件任务的来源表单；相关Edge测试再次通过。PWA首轮另外有测试刷新等待竞态及测试中误把Response.ok当方法，修正测试后12项通过。失败、重跑均真实记录，不用测试重试隐藏失败。

共 **462项不同测试逐项验证**。部署前文件验证已在Edge/WebKit通过：真实下载完整JSON到文件，再在全新浏览器上下文的空账本选择文件并确认合并，逐组比较账户/交易稳定ID和原币余额。原stage6测试进一步覆盖费用、退款/换汇关联、预算/周期及设置全图恢复。用户真实备份仍由用户在原应用导出保存，不会上传公开站点。

入口JS约235kB/gzip76kB，共用最大JS约318kB/gzip88kB，原单包约703kB/gzip201kB。页面/设置/PNG按需执行，但首次SW会下载全部公开资源以支持所有页面离线使用，不能将入口大小等同首屏总传输。没有修改财务计算或用余额缓存牺牲精度。

## 生产与人工项目

再次复核（2026-10-25 20:26，UTC+8）：在正式根入口、实际08:20:54.816Z构建点击“检查应用更新”，新产生的错误明确为注册/sw.js时HTTP403。独立GET同址也返回403、Content-Type:text/html、Cache-Control:no-store，响应头日期为12:26:28 UTC。后台只读确认sw.js约17KB且存在；精确/sw.js的Content-Type:text/javascript; charset=utf-8及“不存储”规则仍已保存，无屏蔽操作。本轮没有改配置或账本。后台下载未成功取得文件，本次未完成线上字节一致性复核；不能把本地通过等同正式离线通过。新截图stage8-offline-recheck-20261025.jpg，正式离线安装仍未恢复。


手机最新复验：用户已确认实际构建08:20:54.816Z，完整错误为“TypeError: Script https://zwbjz.rth1.xyz/sw.js load failed”。终端2026-10-25 08:36:33 UTC对同一公开脚本再次得到403及HTML类型。因此当前问题位于脚本加载/托管访问层，手机的具体HTTP码未直接取得，不能声称手机一定也是403。正常公开JS请求需要由平台恢复可用；未停用安全防护或伪造200响应。

本地另补充所有Cache.open/match/put与异步写入错误的公开文件/错误名称诊断，保留首个具体HTTP错误，安装失败绝不返回假响应。注入真实Cache.put的QuotaExceededError后验证失败提示及恢复安装；PWA最终22/22通过，typecheck、生产构建和发布校验通过，总计464项不同测试已逐项验证。新版诊断包MyLedger-0.8.0-20261025T083359Z.zip，SHA256 b53a7cff8a1721d21120efd7c3938f19412b8cf0aa79d612e740d792925dbbc2，33文件807315字节。本轮确认脚本加载失败后未继续上传这个诊断构建；线上仍为已确认的08:20:54.816Z版本。后文082057包及上传截图对应线上构建，不冒充083359已部署。

手机复验：用户先反馈Safari“下载失败”，后提供完整错误“TypeError: Cannot update a null/nonexistent service worker registration”。确认需要处理注册检查后又失效的竞态，不把它直接等同测试浏览器的/sw.js HTTP403。修复在update拒绝该类失效错误时重新注册固定脚本/作用域；HTTP及网络错误仍原样提示，不注销SW、不清缓存或账本。安装页显示构建时间，供识别旧代码。最终20项Edge/WebKit真实SW测试全通过；本次新增4项分别覆盖失效对象回退及安装页手动检测已有注册的新版本。过程中只register的实现未触发已有版本更新，被新增测试检出并修正；最终保留正常update和失效专用回退。

用户自行开通会员后，PNG/SVG权限恢复。原27项文本和另外6项图标/Manifest均上传成功；最终更新按先24个assets、后index.html/version.json/sw.js执行。保留原404.html及旧哈希文件；托管旧sw.js曾重命名为sw-before-mime-fix.js作为静态回滚副本，未操作账本。后台代码视图和正式页面DOM都确认最新入口为 `assets/index-CMdGhSrQ.js`。

正式应用入口和设置/安装页面可以打开；但本次测试浏览器“安装与离线 → 检查应用更新 → 离线检查详情”明确报错：`Failed to register a ServiceWorker ... /sw.js: A bad HTTP response code (403) was received when fetching the script.` 用户多次完成验证码后，入口可用而SW仍被平台保护拦截。首页导航另出现动态模块加载失败，终端对该已部署HomePage-Bbg_Dnbn.js的只读请求也返回403，正式全部页面导航未验收通过。没有停用安全防护，也没有自动完成验证码。终端只读检查曾得到SW的200及与dist一致SHA256，但该次缺少Content-Type；后续又返回403，不能把其中一次200当成浏览器安装成功。

![正式安装页的Service Worker 403错误](screenshots/stage8-production-sw-403.jpg)

热铁盒已保存精确 `/sw.js` 页面规则：Content-Type为 `text/javascript; charset=utf-8`、缓存“不存储”。由于WAF的403仍先行出现，响应头规则的公开生效尚未验证。`npm run check:deployment` 在第一个文件403时停止：仅检查1/33项，报告 `release/deployment-check.json`，不是全资源验收通过。待平台允许正常Service Worker与公开静态请求后，再检查33文件内容/MIME和正式离线冷启动；用户手机Safari结果单独记录，不把测试浏览器限制直接推定为所有设备不可用。

交付包：`F:\JIZ\release\MyLedger-0.8.0-20261025T082057Z.zip`。SHA256：`38531f63d22563091a682c3ed1a3045547cb3ca0ffac027cce4c31d02a38e36f`；同目录有ZIP和逐文件校验清单。全部33文件、807015字节，顶层index.html，无账本备份、源代码或环境文件。修复了首次安装失败及注册检查后失效的Safari竞态，可在同页重新注册，不刷新或清除账本；最终PWA20项通过，既有云同步16项已通过。

已在用户登录的Supabase项目Authentication → URL Configuration保存：Site URL `https://zwbjz.rth1.xyz/`；精确允许 `https://zwbjz.rth1.xyz/` 和 `https://zwbjz.rth1.xyz/?recovery=1`，页面显示Total URLs 2。未读取管理员密钥、未重跑SQL、未写入真实测试交易。匿名Auth健康200、RPC及13表401检查通过。真实生产账号邮件回调及两真机同步仍未冒充通过。

## 验收方式

先备份；在正式HTTPS入口检查安装页就绪及图标，从iPhone主屏幕启动；Windows同网址同账号登录，核对已同步；离线关页重开记账并重联，核对只上传一次；更新提示取消后草稿保留，再保存后更新，余额与待上传队列不变。完整步骤和设备记录见 [PWA_GUIDE.md](PWA_GUIDE.md)。

## 已知限制

- iOS系统后台、存储回收、主屏幕独立存储、文件/分享、软键盘/Home Indicator需实体设备确认；不提供假系统推送。
- 本地缓存和账号界面锁不是加密；浏览器清站点数据/系统回收可能丢失未上传记录，需要独立JSON备份。
- 旧标签版本无法确认时保守保留静态缓存；不会为省空间删除旧账本。缓存失效且离线时须联网补资源。
- 初次全快照、复杂关系验证和服务器投影仍有完整扫描成本；既有2万笔样本测试不能代表多年真机/超大云账本性能。
- VitePWA内使用inlineDynamicImports产生上游弃用提示，构建及SW执行通过；没有屏蔽该提示。静态托管按平台实际套餐；会员由用户自行开通，代理没有购买服务。

文件入口：`src/pwa/`、`src/app/PageBoundary.tsx`、`vite.config.ts`、`scripts/{build-test,build-pwa-test,prepare-production,verify-release,package-release}.mjs`、`tests/pwa.browser.ts`/`pwa-server.mjs`/`auth.browser.ts`、各配置/图标及本阶段文档。原财务计算和生产SQL未改写。

修复版构建：0.8.0-2026-10-25T08:20:54.816Z，入口assets/index-CoNJAsxb.js。24个assets先上传，随后index.html/version.json/sw.js上传完成；全部原图标/Manifest不变，旧哈希资源保留。上传证据：screenshots/stage8-safari-fix-upload.jpg。正式最新构建载入与手机重试结果仍以实际检查为准。

后台version.json代码视图已确认08:20:54.816Z，证据screenshots/stage8-safari-fix-build.jpg。原浏览器reload仍载入较早入口；从根入口重新导航又遇平台验证码，本轮未代答或绕过，因此未声称最新代码在正式浏览器离线安装成功。手机应先保存未提交表单，再重新打开页面并核对构建时间后测试。
