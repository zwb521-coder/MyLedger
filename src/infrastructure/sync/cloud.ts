import type { SupabaseClient } from '@supabase/supabase-js';
import type { CloudLedger, CloudPage, CloudRecord, CloudTransport, SyncFlight } from './models';
export class CloudRepository implements CloudTransport {
  constructor(
    private client: SupabaseClient,
    private ownerId: string,
  ) {}
  private async own() {
    const { data, error } = await this.client.auth.getSession();
    if (error || data.session?.user.id !== this.ownerId)
      throw new Error('登录身份已变化，请重新登录当前账号。');
  }
  async ledger(): Promise<CloudLedger> {
    await this.own();
    const { data, error } = await this.client.rpc('qj_ensure_ledger');
    if (error)
      throw new Error(
        error.code === 'PGRST202'
          ? '云端 SQL 尚未安装，请先执行第七阶段 migration。'
          : error.message,
      );
    if (
      !data ||
      data.ownerId !== this.ownerId ||
      data.schemaVersion !== 1 ||
      !Number.isSafeInteger(data.revision)
    )
      throw new Error('云端账本归属或 schema 不受支持。');
    return data;
  }
  async records(ledgerId: string, afterKey: string, limit: number): Promise<CloudRecord[]> {
    await this.own();
    const { data, error } = await this.client
      .from('qj_entities')
      .select('entity_key,kind,entity_id,body,server_version')
      .eq('ledger_id', ledgerId)
      .gt('entity_key', afterKey)
      .order('entity_key')
      .limit(limit);
    if (error) throw new Error(error.message);
    return (data ?? []).map((r) => ({
      key: r.entity_key,
      kind: r.kind,
      id: r.entity_id,
      body: r.body,
      serverVersion: Number(r.server_version),
    }));
  }
  async pull(ledgerId: string, cursor: number, limit: number): Promise<CloudPage> {
    await this.own();
    const { data, error } = await this.client.rpc('qj_pull', {
      p_ledger: ledgerId,
      p_cursor: cursor,
      p_limit: limit,
    });
    if (error) throw new Error(error.message);
    if (!Number.isSafeInteger(data?.revision) || !Array.isArray(data?.changes))
      throw new Error('云端增量数据格式无效。');
    return data;
  }
  async push(ledgerId: string, flight: SyncFlight) {
    await this.own();
    const { data, error } = await this.client.rpc('qj_push', {
      p_ledger: ledgerId,
      p_operation: flight.id,
      p_changes: flight.changes,
    });
    if (error) throw new Error(error.message);
    if (
      !['ok', 'conflict'].includes(data?.status) ||
      !Number.isSafeInteger(data?.revision) ||
      !Array.isArray(data?.records)
    )
      throw new Error('未取得有效云端回执，本地操作继续保留。');
    if (data.status === 'conflict')
      data.message = data.message?.includes('Deleted transactions')
        ? '云端已删除此交易，旧版本不能复活；请保留云端版本。'
        : data.message?.includes('Entity version')
          ? '此记录已被另一设备修改，请比较并选择保留版本。'
          : data.message?.includes('monthly rate')
            ? '月度汇率数据未通过云端校验，请更新应用并检查该月份汇率。'
            : data.message?.includes('qj_entities_kind_check') &&
                flight.changes.some((r) => r.kind === 'rate')
              ? '云端尚未安装月度汇率增量迁移，本地汇率和待同步操作已保留。'
              : '云端关联校验未通过，请检查退款上限、周期付款或完整转账关联组。';
    return data as Awaited<ReturnType<CloudTransport['push']>>;
  }
}
