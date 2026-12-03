# 第七阶段工作设计（进行中）

用户已授权第七阶段，不进入第八阶段。当前 schema v6 / 账本前六阶段真实代码已核查；本阶段不能清库升级，不能覆盖用户账本，不能假报远程测试通过。用户提供的项目公开配置已写 .env.development.local（被忽略，仅开发模式），生产测试构建默认无远程配置，避免旧测试接触用户云账本。项目 https://YOUR_PROJECT.supabase.co。Publishable Key 非管理员能力，SQL migration 需应用后才能真实远程测试；Supabase 插件已建议但未确认连接。不要要求用户提供管理员密钥。

设计约束：

- schema v7 增量增加 syncMeta / syncQueue / syncFlight / syncShadow；原九表保留。所有业务写路径统一通过跨业务+队列表的原子 writeLedger，比较关联组前后差异，并在同事务保存稳定操作 ID。月报缓存与设备隐私不入云。
- 关联组复用第六阶段：账户+基准/调整，逻辑交易+全组审计流水，周期规则+每期，预算，账本设置，分类目录。账户因普通交易仅触碰 updatedAt/version 时不应产生账户编辑冲突。
- 每次上传把待提交队列前缀合并成一个持久 syncFlight（稳定幂等ID、队列ID集、最终各组 patch 和基于服务端版本），新写入另排队。ACK 只清该前缀，未知响应先重试同一 flight。云端对整个批次 CAS + 原子事务 + 幂等回执；不依赖客户端时间。
- RPC 由 auth.uid 授权。云端 ledger 唯一 owner、稳定 ledger UUID；实体表/事件日志及带复合外键的关系投影表；金额/退款/周期验证；所有私表 RLS+最小 GRANT；安全函数固定 search_path、验证当前 owner，禁止前端直接改投影。
- 无待上传时按服务端每账本 revision 游标分页拉取事件；每页整组应用与本地游标同事务提交；首次完整快照分页前后校验 revision 一致，失败不推进。不每次全量联网传输。
- 冲突保存当前本机待上传批次和最新云端完整可验证快照，按完整逻辑操作选择本机/云端/暂缓，不静默 LWW。解决前刷新最新版本，云端再次变化重新提示。保留/导出冲突前本机安全副本；关联图不一致不得强行提交。
- AuthProvider 外包 LedgerProvider。未登录仍用原 qingji-ledger；登录账户用独立 qingji-ledger-user-UID 库，恢复会话完成前不渲染私人账本；切换用户关闭旧连接，重新挂载。退出保护/可明确导出后清缓存，不假称浏览器同源存储加密。
- 首次登录不自动将原匿名本机账本复制到账号库，给迁移确认/合并预览；用 legacyClaimedBy 标记来源归属，另一账号不混入。原本机库保留，迁移前安全备份。空云绝不覆盖本地。账号库恢复会话保留未提交队列。
- hideAmounts/themeMode 设备本地；资产汇率/历史统计口径等账本设置同步。已登录合并导入经过同一队列；绑定云账本时禁用完整替换（用户需求允许），不删除云数据重建。
- 官方 @supabase/supabase-js 已安装；@electric-sql/pglite 仅 dev，实际 PostgreSQL SQL/RLS 集成测试应覆盖两个 auth.uid 与匿名角色。远程 Auth/邮件和托管 Supabase 若未执行须明确未验证，不以 Mock 代替。
- 已查官方 docs：auth.signInWithPassword、resetPasswordForEmail、PKCE、RLS、API keys、functions。客户端邮件回调用根 index.html?code=.. 或根 hash tokens，不需服务端重写；密码恢复成功后 auth.updateUser。

实施记录：上述模块均已落地；实际 PostgreSQL RLS/RPC、双设备离线/冲突、前六阶段完整浏览器回归已执行，最终结果与未验证边界以 STAGE_7_ACCEPTANCE.md、PROGRESS.md 为准。2026-10-25 用户确认初始 SQL 执行成功及应用真实登录成功；迁移文件保持同一份结构，不重复生成。没有 AGENTS；未启用子代理。
