import type { CloudRecord, SyncFlight, SyncOperation, SyncRecord } from './models';
import { recordsData } from './codec';
import { validateBackupData } from '../../domain/backup';
import { defaultSettings } from '../../domain/models';

// Keep complete local operations together, including refunds and recurring payments.
export function resolutionGroups(
  flights: SyncFlight[],
  queue: SyncOperation[],
  shadow: CloudRecord[] = [],
) {
  const wanted = new Map<string, SyncRecord>();
  const groups: Set<string>[] = [];
  for (const f of flights) {
    for (const r of f.changes) wanted.set(r.key, r);
    groups.push(
      ...(f.operationGroups ?? [f.changes.map((r) => r.key)]).map((keys) => new Set(keys)),
    );
  }
  for (const q of [...queue].sort((a, b) => a.sequence - b.sequence)) {
    for (const r of q.changes) wanted.set(r.key, r);
    groups.push(new Set(q.changes.map((r) => r.key)));
  }
  for (const r of wanted.values()) {
    const transaction = r.body.transactions?.[0];
    for (const id of [
      transaction?.accountId,
      transaction?.toAccountId,
      transaction?.fee?.accountId,
      r.body.recurringRules?.[0].accountId,
    ]) {
      if (id && wanted.has(`account:${id}`) && !shadow.some((s) => s.key === `account:${id}`))
        groups.push(new Set([r.key, `account:${id}`]));
    }
    if (
      transaction?.refundOfTransactionId &&
      wanted.has(`transaction:${transaction.refundOfTransactionId}`)
    )
      groups.push(new Set([r.key, `transaction:${transaction.refundOfTransactionId}`]));
    for (const o of r.body.recurringOccurrences ?? [])
      for (const id of [o.linkedTransactionId, ...o.previousTransactionIds])
        if (id && wanted.has(`transaction:${id}`))
          groups.push(new Set([r.key, `transaction:${id}`]));
  }
  // Connected components also cover several edits to the same logical operation.
  for (let i = 0; i < groups.length; i++)
    for (let j = i + 1; j < groups.length;) {
      if ([...groups[j]].some((key) => groups[i].has(key))) {
        for (const key of groups[j]) groups[i].add(key);
        groups.splice(j, 1);
        i = -1;
        break;
      } else j++;
    }
  return { wanted, groups: groups.map((g) => [...g]) };
}

export function cloudChoiceKeys(
  remote: CloudRecord[],
  shadow: CloudRecord[],
  flights: SyncFlight[],
  queue: SyncOperation[],
) {
  const { wanted, groups } = resolutionGroups(flights, queue, shadow);
  const versions = new Map(shadow.map((r) => [r.key, r.serverVersion]));
  const latest = new Map(remote.map((r) => [r.key, r.serverVersion]));
  const changed = new Set(
    [...wanted.keys()].filter((key) => (versions.get(key) ?? 0) !== (latest.get(key) ?? 0)),
  );
  // A different-ID refund can conflict with another device's refund cap without
  // sharing a CAS key. Identify groups that cannot coexist with the latest cloud
  // graph, so choosing cloud never discards unrelated valid new transactions.
  if (!changed.size) {
    for (const group of groups) {
      const candidate = new Map<string, SyncRecord>(remote.map((r) => [r.key, r]));
      for (const key of group) candidate.set(key, wanted.get(key)!);
      try {
        validateBackupData(recordsData([...candidate.values()], defaultSettings()));
      } catch {
        for (const key of group) changed.add(key);
      }
    }
    // If a relation spans several groups and cannot be isolated, require explicit
    // whole-group choices instead of silently forcing an invalid candidate.
    if (!changed.size) for (const key of wanted.keys()) changed.add(key);
  }
  return {
    wanted,
    groups,
    dropped: new Set(groups.filter((g) => g.some((k) => changed.has(k))).flat()),
  };
}
