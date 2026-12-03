import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Eye, EyeOff, X } from 'lucide-react';
import { useLedger } from '../app/LedgerProvider';
import type { Currency, Minor } from '../domain/models';
import { formatMoney } from '../domain/money';

export function Money({
  minor,
  currency,
  placeholder = '—',
  signed = false,
}: {
  minor: Minor | null;
  currency: Currency;
  placeholder?: string;
  signed?: boolean;
}) {
  const { snapshot } = useLedger();
  if (snapshot.settings.hideAmounts)
    return (
      <span className="money-masked" aria-label="金额已隐藏">
        ••••
      </span>
    );
  return (
    <span className="money-value">
      {minor === null
        ? placeholder
        : `${signed && BigInt(minor) > 0n ? '+' : ''}${formatMoney(minor, currency)}`}
    </span>
  );
}
export function PrivacyButton() {
  const { snapshot, run, busy } = useLedger();
  const [error, setError] = useState('');
  const hidden = snapshot.settings.hideAmounts;
  return (
    <span className="privacy-control">
      <button
        className="icon-button"
        aria-label={hidden ? '显示金额' : '隐藏金额'}
        aria-pressed={hidden}
        disabled={busy}
        onClick={async () => {
          setError('');
          try {
            await run(
              (repo) => repo.settings({ hideAmounts: !hidden }),
              hidden ? '金额已显示' : '金额已隐藏',
            );
          } catch (failure) {
            setError((failure as Error).message);
          }
        }}
      >
        {hidden ? <EyeOff size={20} /> : <Eye size={20} />}
      </button>
      {error && (
        <span role="alert" className="inline-error">
          {error}
        </span>
      )}
    </span>
  );
}
export function Modal({
  title,
  children,
  onClose,
  busy = false,
  className = '',
}: {
  title: string;
  children: ReactNode;
  onClose: () => void;
  busy?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const previousFocus =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    ref.current?.showModal();
    ref.current?.querySelector<HTMLElement>('input, select, textarea')?.focus();
    return () => {
      ref.current?.close();
      document.body.style.overflow = overflow;
      previousFocus?.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      className={`finance-dialog ${className}`}
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose();
      }}
    >
      <div className="dialog-header">
        <h2>{title}</h2>
        <button
          type="button"
          className="icon-button"
          aria-label="关闭弹窗"
          disabled={busy}
          onClick={onClose}
        >
          <X size={21} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function DateTime({ value }: { value: string | null }) {
  if (!value) return <>尚未核对</>;
  return (
    <time dateTime={value}>
      {new Intl.DateTimeFormat('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      }).format(new Date(value))}
    </time>
  );
}
