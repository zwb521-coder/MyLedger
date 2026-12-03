# IndexedDB 本地存储（沿用前六阶段，第七阶段扩展）

当前 schema v7，原九仓库保留，增量新增 syncMeta、syncQueue、syncFlight、syncShadow，共十三仓库。原始账户、交易、流水、周期及偏好不重建；备份业务格式仍为 v6（没有同步内部表），新增非执行性 sync 摘要。以下前六阶段设计仍适用，但其中“无云同步”仅描述当时阶段。

第七阶段所有业务写入统一经过 write-ledger.ts：前后关联组变化与 outbox 同事务提交；流水多记录仍复用原 writeTransaction，远端应用绕过 outbox 但同事务校验/安装/推进游标。原本机来源归属后禁止旧匿名仓储继续写入，防止旧标签页改写已迁移来源。账号库设置默认金额隐藏，设备隐私不参与共享设置同步。云绑定账本禁用完整替换，合并恢复仍通过统一 outbox。业务操作需等待事务完成，不把网络同步失败误报成本地保存失败。

`database.ts`：schema v7、十三个对象仓库及增量升级。`repository.ts`：账户、余额基准、核对调整、状态、排序与设置的原子事务、快照及索引历史查询入口。`transaction-repository.ts`：真实交易、成组流水、退款上限及删除保护，导出同一事务内 writeTransaction 供周期付款复用。`budget-repository.ts`：预算原子保存及月报可用性。`recurring-repository.ts`：到期物化/状态/确认，正式支出与每期同事务。`backup-repository.ts`：完整读取、图验证、预览变化保护、事务恢复与安全副本。`client.ts`：连接、账号库切换及浏览器错误转换。页面通过 LedgerProvider 或仓储入口读取，不直接写 IndexedDB。

所有写入等待事务完成后才报告成功。账户与对应初始/调整分录同事务提交，失败整组回滚；核对操作使用稳定幂等键，账户写入检查版本防止同机多标签页静默覆盖。该机制只用于当前本机，尚无 Supabase 或云端冲突处理。

升级不得删除数据库或重置已有记录；v1→v2 只增加索引，v2→v3 新增 transactions 表及关联索引，旧基准、调整和设置不重写。交易新建有稳定幂等 ID；编辑递增版本，旧分录保留删除标记，新分录完整入账；删除同时标记整组，连同费用撤销。遇到更高数据库版本时拒绝降级并提示。后续同步队列需与业务修改纳入同一事务，届时增量迁移已有账本，不能清库。

v3→v4 只增加流水 businessDate 索引，historyRange 按包含两端的日期范围读取交易和调整。可选旧字段兼容及异常交易隔离由只读 stored-transactions.ts 完成，原数据不改写。查询失败有重试；快速切换范围丢弃旧请求结果。首次共享快照/写入后仍读取完整账本以维持余额，普通导航复用快照，搜索只扫描已选范围的内存记录。

v4→v5 只新增 budgets 与 monthlyReports 表，各有唯一 month 索引；旧四表和设置保留。预算稳定月键、币种/非负金额校验、乐观版本检查及事务完成确认；复制上月配置由用户再次保存为本月独立记录。月报先计算后幂等登记元数据，不存金额缓存。设置新增可选 statisticsBasis（缺省 reference，用户确认的当前参考估算）；保存偏好保留原未知扩展字段。快照包含预算和月报，成功写入后同机重读，使各分析界面更新。迁移及并发/失败回滚见 tests/unit/budget-storage.test.ts。

v5→v6 只新增 recurringRules、recurringOccurrences、safetyBackups，唯一 ruleDate 与 linkedTransactionId 防重复关联。Provider 在打开/前台重读前补全到期计划，未确认不扣款；确认、交易编辑/删除联动都纳入交易写事务，失败整组回滚。默认 JSON 合并按稳定 ID/关联组预览，冲突不静默覆盖；完整替换要求二次确认，写事务内先保留安全副本、比对预览数据未变、验证完整关系再提交，失败回滚全部表。没有清库升级、Supabase 或系统推送。完整规则见 docs/STAGE_6_ACCEPTANCE.md。
