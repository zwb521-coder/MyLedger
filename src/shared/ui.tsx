import type { ReactNode } from 'react';
import type { LucideIcon } from 'lucide-react';
import { ArrowUpRight } from 'lucide-react';
import { useSync } from '../app/SyncProvider';
import { useAuth } from '../app/AuthProvider';

export function Card({
  children,
  className = '',
  label,
}: {
  children: ReactNode;
  className?: string;
  label?: string;
}) {
  return (
    <section className={`card ${className}`} aria-label={label}>
      {children}
    </section>
  );
}
export function SectionHeading({
  title,
  note,
  children,
}: {
  title: string;
  note?: string;
  children?: ReactNode;
}) {
  return (
    <div className="section-heading">
      <div>
        <h2>{title}</h2>
        {note && <p className="caption">{note}</p>}
      </div>
      {children}
    </div>
  );
}
export function EmptyState({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <span className="empty-icon">
        <Icon size={28} strokeWidth={1.5} aria-hidden="true" />
      </span>
      <h2>{title}</h2>
      <p>{description}</p>
      {children}
    </div>
  );
}
export function StageTag({ children }: { children: ReactNode }) {
  return <span className="stage-tag">{children}</span>;
}
export function PreviewNotice() {
  const sync = useSync(),
    auth = useAuth();
  return (
    <div className="preview-notice" role="note">
      <span className="status-dot" />
      <p>
        <strong>MyLedger · 本地优先</strong>
        <span>
          {auth.session
            ? `${sync.label} · ${sync.pending} 项待上传`
            : '当前数据仅保存在本设备，尚未同步到云端。'}
        </span>
      </p>
      <a href="#/settings/cloud" className="notice-label">
        {auth.session ? '同步详情' : '登录同步'}
      </a>
    </div>
  );
}
export function PreviewLink({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a className="text-link" href={href}>
      {children}
      <ArrowUpRight size={16} aria-hidden="true" />
    </a>
  );
}
