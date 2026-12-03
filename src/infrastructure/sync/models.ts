import type { BackupData } from '../../domain/backup';
export type SyncKind =
  'account' | 'transaction' | 'budget' | 'rule' | 'settings' | 'catalog' | 'rate';
export interface SyncRecord {
  key: string;
  kind: SyncKind;
  id: string;
  body: Partial<BackupData>;
}
export interface CloudRecord extends SyncRecord {
  serverVersion: number;
}
export interface SyncOperation {
  id: string;
  sequence: number;
  createdAt: string;
  changes: SyncRecord[];
}
export interface SyncFlight {
  id: string;
  queueIds: string[];
  changes: (SyncRecord & { baseVersion: number })[];
  createdAt: string;
  operationGroups?: string[][];
}
export interface SyncMeta {
  key: 'state';
  deviceId: string;
  ownerId: string | null;
  ledgerId: string | null;
  cursor: number;
  lastSyncedAt: string | null;
  localSequence?: number;
  legacyClaimedBy?: string;
  importedLegacy?: string[];
  privacyInitialized?: boolean;
  monthlyRatesInitialized?: boolean;
  conflict?: { flightId: string; message: string };
}
export interface CloudPage {
  revision: number;
  changes: { revision: number; operationId: string; records: CloudRecord[] }[];
}
export interface CloudLedger {
  id: string;
  revision: number;
  ownerId: string;
}
export interface CloudTransport {
  ledger(): Promise<CloudLedger>;
  records(ledgerId: string, afterKey: string, limit: number): Promise<CloudRecord[]>;
  pull(ledgerId: string, cursor: number, limit: number): Promise<CloudPage>;
  push(
    ledgerId: string,
    flight: SyncFlight,
  ): Promise<{
    status: 'ok' | 'conflict';
    revision: number;
    records: CloudRecord[];
    message?: string;
  }>;
}
