import { openLedgerDatabase, DATABASE_NAME } from './database';
import type { Database } from './database';
import { LedgerRepository } from './repository';

let repository: Promise<LedgerRepository> | undefined;
let connection: Promise<Database> | undefined;
let activeName = DATABASE_NAME;
export function activeDatabaseName() {
  return activeName;
}
export function selectDatabase(ownerId: string | null, guest = false) {
  const name = ownerId
    ? `${DATABASE_NAME}-user-${ownerId}`
    : guest
      ? `${DATABASE_NAME}-guest`
      : DATABASE_NAME;
  if (name === activeName) return;
  void connection?.then((db) => db.close()).catch(() => undefined);
  connection = undefined;
  repository = undefined;
  activeName = name;
}
export function getActiveDatabase(): Promise<Database> {
  if (!connection) {
    const requestedName = activeName;
    connection = openLedgerDatabase(requestedName, (message) => {
      if (requestedName !== activeName) return;
      connection = undefined;
      repository = undefined;
      window.dispatchEvent(new CustomEvent('ledger-storage-notice', { detail: message }));
    })
      .then(async (db) => {
        if (requestedName.includes('-user-')) {
          const tx = db.transaction(['syncMeta', 'appSettings'], 'readwrite');
          const meta = (await tx.objectStore('syncMeta').get('state'))!;
          if (!meta.privacyInitialized) {
            const settings = (await tx.objectStore('appSettings').get('preferences'))!;
            await tx.objectStore('appSettings').put({ ...settings, hideAmounts: true });
            await tx.objectStore('syncMeta').put({ ...meta, privacyInitialized: true });
          }
          await tx.done;
        }
        return db;
      })
      .catch((error) => {
        if (requestedName === activeName) connection = undefined;
        throw error;
      });
  }
  return connection;
}
export function getRepository(): Promise<LedgerRepository> {
  if (!repository) {
    if (!globalThis.indexedDB)
      return Promise.reject(new Error('此浏览器不支持 IndexedDB，请换用支持本地数据库的浏览器。'));
    const requestedName = activeName;
    repository = getActiveDatabase()
      .then(async (db) => {
        const meta = await db.get('syncMeta', 'state');
        if (
          (requestedName === DATABASE_NAME || requestedName === `${DATABASE_NAME}-guest`) &&
          meta?.legacyClaimedBy
        )
          throw new Error(
            '这份原本机账本已归属登录账号，已锁定。请登录所属账号；不会向其他账号展示或合并。',
          );
        return new LedgerRepository(db);
      })
      .catch((error) => {
        if (requestedName === activeName) repository = undefined;
        throw error;
      });
  }
  return repository;
}
export function storageError(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === 'QuotaExceededError')
      return '本机存储空间不足，未能保存。请释放空间后重试，保留当前输入。';
    if (
      ['SecurityError', 'InvalidStateError', 'UnknownError', 'NotAllowedError'].includes(error.name)
    )
      return '浏览器无法访问本地数据库。请检查存储权限或隐私模式，再重试；不会自动清除已有数据。';
    if (error.name === 'VersionError')
      return '数据库来自更新版本的应用，请使用较新版本打开，不能降级覆盖。';
    if (error.name === 'AbortError') return '数据库操作已回滚，未保存此次修改。请重试。';
    return error.message;
  }
  return '本地操作失败，请重试。';
}
