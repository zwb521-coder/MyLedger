# 第七阶段：Supabase 配置与使用

## 0.8.1月度汇率增量（已执行）

已有第七阶段结构的同一项目只执行新增文件：`F:\JIZ\supabase\migrations\202612030001_monthly_rates.sql`，不要重跑初始SQL。文件单事务扩展qj_entities_kind_check及原私有校验函数，沿用原表、索引、RLS、RPC和权限，无DROP TABLE、TRUNCATE或清空业务数据。

已通过真实PostgreSQL隔离测试：旧业务行保持、非法输入拒绝、跨用户RLS及按月冲突。2026-12-03用户回复“更新!”后，已在原项目SQL Editor完整执行新增文件，显示Success；只读检查月汇率校验和实体表RLS均true。随后已发布同一Cloudflare项目0.8.1，健康200，匿名RPC及13业务表均401。不要重复执行已完成迁移。各设备检查应用更新后核对同步；真实两机验收尚待用户完成。

初始SQL字节未变，SHA256：`4d3fe2a86865943eb9bc247b23f8630b9da7b96ed30c7bd8ddc688edc4a1b322`。以下v0.8.0说明保留为历史，细则见 [月度汇率说明](MONTHLY_RATES.md)。

项目代码 v0.8.0，IndexedDB schema v7，沿用第七阶段同步与 SQL。第八阶段新增静态 SW，首次联网完成缓存后支持离线冷启动/刷新；Auth 和所有私人 API 响应不缓存。真实部署状态见 [第八阶段验收](STAGE_8_ACCEPTANCE.md)。

## 项目与公开配置

现有项目：MyLedger，Project URL `https://YOUR_PROJECT.supabase.co`。用户已于 2026-10-25 确认执行迁移成功。不要再次执行同一迁移或新建另一套表。

新项目配置：在 Supabase 创建项目，等待数据库就绪，在项目连接/API 配置中复制 Project URL 和 **Publishable Key**。浏览器只使用 `sb_publishable_…`；不要填 Secret Key、service_role、数据库密码或管理访问令牌。

开发配置 `.env.development.local` 已写入用户提供的公开值，并被 `.gitignore` 排除。模板见项目根 `.env.example`：

```dotenv
VITE_SUPABASE_URL=https://your-project.supabase.co
VITE_SUPABASE_PUBLISHABLE_KEY=sb_publishable_your_public_key
```

```powershell
cd F:\JIZ
npm ci
npm run dev
```

访问 `http://127.0.0.1:5173/#/settings/cloud`。Vite 环境变量变更后重启开发服务。`npm run build` 不读取开发专用文件，使用 `.env.production.local` 中同样两项公开值；此机器已经配置。所有 VITE_ 变量都会进入公开产物，不得存放管理员密钥。

生产回调已于2026-10-25随Cloudflare迁移在管理后台实际更新：Site URL为 `https://myledger-1nm.pages.dev/`；精确Redirect URLs保留热铁盒根地址及其 `?recovery=1`，新增Pages根地址及 `https://myledger-1nm.pages.dev/?recovery=1`，共4项。未改SQL、用户或云账本。正式邮件链路仍需用户验收，未配置SMTP；详见 [Cloudflare部署记录](CLOUDFLARE_DEPLOYMENT.md)。

## 数据库迁移

唯一初始迁移：`F:\JIZ\supabase\migrations\202610250001_sync.sql`。

1. 打开 MyLedger → SQL Editor → New query。
2. 复制该文件全部内容，作为一个查询执行一次。
3. 成功后会出现 13 个 `qj_` 表和 3 个公开 RPC。本迁移适用于新项目，不是可反复重跑的脚本。

迁移在 BEGIN/COMMIT 内创建表、索引、约束、权限及函数，不删除现有表，也不在迁移时清空数据。内部 `qj_private.project` 函数在后续同步 RPC 内按所属账本重建关系投影，全部处于同一事务；完整实体和删除墓碑留在 `qj_entities`。失败回滚整个批次。不要直接调用内部函数或手动改投影表。

| 表                                | 作用                                                  |
| --------------------------------- | ----------------------------------------------------- |
| qj_ledgers                        | auth.users 所有权、稳定 UUID、schema、服务端 revision |
| qj_entities                       | 关联组完整数据、服务端实体版本、墓碑及原始审计流水    |
| qj_changes                        | 每账本连续增量事件；按 revision 分页                  |
| qj_receipts                       | 稳定操作 ID、请求摘要及成功回执，防止重复扣款         |
| qj_accounts / qj_entries          | 账户、基准/核对、原币流水和交易关联                   |
| qj_transactions                   | 收支、同币转账、异币换汇、手续费、原消费退款关联      |
| qj_categories                     | 当前分类目录及历史引用分类                            |
| qj_budgets / qj_budget_categories | 月总预算、分类预算                                    |
| qj_rules / qj_occurrences         | 周期规则和唯一规则日期付款状态                        |
| qj_settings                       | 默认币种、确认资产汇率、统计口径                      |

全部财务表启用 RLS。authenticated 只被授予所属账本 SELECT，匿名无私表读取/写入权限，前端不能直接 INSERT/UPDATE/DELETE。三个授权 RPC 为 `qj_ensure_ledger`、`qj_pull`、`qj_push`，每个都独立以 `auth.uid()` 校验 owner；写函数锁定账本后执行 CAS、整组关系验证和幂等处理。内部函数不向客户端开放，SECURITY DEFINER 的 search_path 固定为空。

## 邮箱、验证和密码重置

在 Supabase Authentication 开启 Email 登录。Authentication → URL Configuration 中配置 Site URL 和 Redirect URLs。本地可填：

```text
Site URL: http://127.0.0.1:5173/
Redirect URLs:
http://127.0.0.1:5173/
http://127.0.0.1:5173/?recovery=1
```

如果使用 `localhost`、局域网地址或子目录，必须另加实际的完整入口，例如 `https://你的域名/记账/` 及 `https://你的域名/记账/?recovery=1`。生产使用明确的实际入口，不填写 `#/settings/cloud`。本应用邮件验证回到根 index.html 的 query code，重置回到同入口加 recovery；哈希仅用于应用内导航，无需服务器重写 `/auth/callback`。配置要求见 [Supabase Redirect URLs](https://supabase.com/docs/guides/auth/redirect-urls)。

邮件模板使用 Supabase 默认 `{{ .ConfirmationURL }}` 验证链接，不改成未实现的服务端 `/auth/confirm` 路径；模板变量说明见 [Email Templates](https://supabase.com/docs/guides/auth/auth-email-templates)。

应用支持邮箱注册、密码登录、忘记密码和恢复会话。重置邮件返回后显示新密码表单，成功调用 updateUser 后退出恢复状态。使用 PKCE，验证/重置链接应在发起请求的同一个浏览器和来源中打开；跨浏览器失败时回原浏览器重新申请。过期、密码错误、邮箱未验证和网络错误会显示，不改变本机账本。

托管默认邮件服务有发送限制，公开使用应配置自己的 SMTP，参见 [Password-based Auth](https://supabase.com/docs/guides/auth/passwords)。本轮未配置 SMTP、未真实发送注册/重置邮件；自动化中的邮件响应是测试替身，不能证明真实邮件链路成功。不要把邮箱密码或数据库管理密码发送到聊天。

## 首次同步

1. 先在“设置 → 数据管理”导出原本机完整 JSON，下载到独立文件。
2. 进入“设置 → 登录与云同步”登录账号。登录后切换到该账号独立本地库，原本机记录保留，不会自动上传。
3. 如有“发现原本机账本”，选择“预览迁移”。核对数量及关联组冲突，确认后合并进当前账号本机库。迁移来源被归属并锁定给当前账号，其他账号不会看到这份来源。
4. 点击“预览首次同步”。云端为空时上传本机；本机为空时下载云端；两端均有数据时按第六阶段真实 JSON 合并规则预览，显式审阅同 ID 冲突。
5. 预览后任一端发生变化会要求重新预览。确认后保存安全副本并绑定稳定云账本；完整上传取得回执且已追平服务端游标，才显示“已同步”。

初次上传中断会保留完整本机数据和持久 flight；刷新/重新登录后重试同一操作 ID。不能用空云覆盖已有本地数据。尚未绑定时的本地操作也在队列中，首次绑定时整组纳入上传。

## 日常同步与离线

IndexedDB 优先。新增、修改、删除、账户、预算、周期确认及汇率变更与 outbox 在同一本地事务中提交，失败共同回滚。联网后上传持久队列、校验回执，再拉取连续服务端游标；每页完整验证并应用成功后才推进游标。账号库以 `qingji-ledger-user-UID` 隔离；原匿名库与访客库分开。

登录、启动、网络恢复、进入前台、本地提交、手动重试会尝试同步。前台每 15 秒检查一次增量，无需依赖 Realtime。一次只运行一个同步任务；跨标签页通过持久 flight/服务端幂等/CAS 保证重复请求安全。服务端已保存但丢失回执时，稳定 ID 重试不会再扣款。

断网时可以继续收支、转账、换汇、退款、预算及周期操作，界面显示本地保存、等待同步。生产版首次联网缓存完成后可离线冷启动。官方 SDK 仍使用本设备缓存会话，过期且无法刷新时可能要求联网重新登录；不假报云端已同步。云端失败不撤销本地交易，关闭 App 不保证后台上传。

## 冲突与删除

相同 ID 基于旧 serverVersion 修改时进入冲突状态，不做最后写入覆盖。进入“查看并处理冲突”，查看本机/云端金额、日期、分类、账户、备注、修改时间和字段差异。金额隐藏时不展示敏感对比，先由本设备主动显示。

每个冲突关联组选择本机或云端，也可暂不处理；暂缓保留本机队列和云端原版。转账/换汇包含双方全部流水，退款、周期关联组按完整关联关系处理。独立的新交易继续保留，不随“选择云端”误删。处理前保存安全副本，再检查当前云端版本；云端再次改变时要求重新处理。选择后的完整图若不合法则阻止提交，需调整关联选择。

删除保留交易主体和全部旧流水墓碑，不做不安全的过期清扫。离线旧版本不能复活已删交易；云端删除与本机编辑冲突时，应保留云端，如需记账另建新 ID。删除带退款的原消费仍遵守原业务保护；删除周期付款会同事务重置每期，下一次确认生成新尝试 ID。

## 备份和退出

普通 JSON 完整业务格式沿用 formatVersion 2 / business schemaVersion 6，保持与第六阶段兼容；IndexedDB 的 v7 是新增同步元数据，不是新业务文件格式。新增 sync 摘要列出未上传实体键和操作数，不导出 token、密钥、认证会话或可执行同步队列。导入只恢复业务，摘要不控制云同步。合并导入经过相同 outbox；绑定云账本后前后端均禁用完整替换，不删除云端重建。

金额隐藏、外观、最近使用账户为设备本地偏好；新账号设备默认隐藏金额。资产参考汇率同步，历史交易原币金额与实际换汇成交比率不重写。分类沿用前六阶段固定及历史引用目录，本阶段没有新增自定义分类编辑器。

退出会显示未同步数量。可以保留受应用界面锁定的本地缓存，重新登录所属账号继续；这不是磁盘加密，同源脚本/浏览器开发工具仍能读取缓存。公共电脑可选择清理：先生成并下载完整退出备份，确认已保存并输入“清理当前账号缓存”。文件主 data 可直接按普通备份导入；deviceArchive 内另含本账号原迁移来源的独立 backup 及安全副本。需要恢复某个来源时，将其 backup 对象单独保存为 JSON 后通过数据管理预览导入。

备份后发生业务修改会拒绝清理，需重新备份。只清理本账号库与已归属它的迁移来源；不清其他账号或云端账本。跨多个 IndexedDB 库不可能是一个事务，逐库重新检查备份后清理；中断时已经清理的数据也在退出档案中，未清理部分保留，需再次检查。

## iPhone 与 Windows 验收

两设备使用同一 HTTPS 站点及同一账号；手机上的 127.0.0.1 指向手机本身，不能访问电脑。不同来源的原本机库各自隔离。正式地址是 `https://zwbjz.rth1.xyz/`，生产 URL 配置及真机清单见 [部署](DEPLOYMENT.md) 和 [安装](PWA_GUIDE.md)。

- Windows 备份后迁移上传，iPhone 登录并下载，核对每个账户的 MYR/CNY 原币余额、预算和周期状态。
- 两设备分别新增不同交易，前台等待或手动同步，确认均存在且不重复。
- 在已加载的 iPhone 页面断网，新增收支/同币转账/异币换汇，恢复网络检查另一设备；核对本金不算收支、费用一次、退款到账月。
- 两端先同步同一笔 RM15 支出，再同时离线改为 RM18/RM20。先恢复 Windows，后恢复手机，检查冲突对比和三种处理入口。
- 一端删账，另一端离线改账，再联网确认不能复活旧交易。测试周期付款并发确认只保留一笔有效支出。
- 隐藏金额和深浅色各设备独立；退出后访客或另一个账号不能在应用中看到前一账号账本。

自动化命令、真实/未验证边界及限制见 `STAGE_7_ACCEPTANCE.md`。
