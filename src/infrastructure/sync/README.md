# 第七阶段同步模块

`auth.ts` 使用官方 supabase-js，只有 URL/Publishable Key，PKCE 静态根回调、15 秒网络超时。AuthProvider 恢复身份后才挂载账号 LedgerProvider；账号库、原本机库、访客库隔离，退出界面锁定不等于存储加密。

`models.ts` 定义关联组、队列、稳定 flight、服务端版本与连续游标。`codec.ts` 编解码账户+基准、完整交易+审计流水、规则+每期、预算、账本财务设置、分类目录。隐私/外观/最近账户偏好不上传，账户仅因普通记账更新并发元数据时不误报账户编辑冲突。

`store.ts` 将持久 flight、ACK、shadow、本地业务数据和游标纳入 IndexedDB 事务。ACK 仅清已确认前缀，期间新写入保留。应用分页前验证完整业务图，失败不推进；旧历史事件不能回退已经确认的较新 shadow。`service.ts` 提供单任务上传/拉取及稳定快照预览；不依赖客户端时钟、Realtime 或固定成功状态。

`cloud.ts` 是唯一 Supabase 业务访问适配器，执行身份检查和 qj_ RPC/实体分页；服务端再次独立验证 auth.uid、RLS、CAS 和财务关系。`conflicts.ts` 连接同一操作及退款/周期依赖关联组；选择云端仅移除明确冲突组，独立新增保留。墓碑不复活、不自动清扫；复杂选择不合法时整体阻止。

`migration.ts` 提供来源归属、预览变化检查、原库保留迁移、安全副本、退出档案与逐库检查清理；不会将已归属另一账号的源账本混入当前账号。跨 IndexedDB 库不宣称单一事务，来源先归属，失败可由同账号重试，原数据保留。

完整云 schema/RLS/RPC 位于 `supabase/migrations/202610250001_sync.sql`，用户已执行。本地实际 PostgreSQL 测试直接执行该文件。配置、测试边界和使用流程见 `docs/SUPABASE_SETUP.md` 与 `docs/STAGE_7_ACCEPTANCE.md`。
