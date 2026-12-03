import { createContext, useContext, useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import type { Session } from '@supabase/supabase-js';
import { authClient, configurationError, callbackUrl } from '../infrastructure/sync/auth';
import { selectDatabase, activeDatabaseName } from '../infrastructure/storage/client';
import { beginOperation } from '../pwa/changes';

interface AuthState {
  session: Session | null;
  ready: boolean;
  locked: boolean;
  error: string;
  recovery: boolean;
  scope: string;
  finishRecovery: () => void;
  localMode: () => void;
  signOut: () => Promise<void>;
}
const AuthContext = createContext<AuthState | null>(null);
export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null),
    [ready, setReady] = useState(!authClient),
    [locked, setLocked] = useState(
      () =>
        !!authClient &&
        (localStorage.getItem('qingji-locked') === 'yes' ||
          !!localStorage.getItem('qingji-last-owner')),
    ),
    [error, setError] = useState(''),
    [recovery, setRecovery] = useState(false),
    [scope, setScope] = useState(activeDatabaseName());
  useEffect(() => {
    if (!authClient) return;
    let live = true;
    const set = (next: Session | null) => {
      if (!live) return;
      selectDatabase(
        next?.user.id ?? null,
        !next && localStorage.getItem('qingji-guest') === 'yes',
      );
      setScope(activeDatabaseName());
      setSession(next);
      setReady(true);
      if (next) {
        setLocked(false);
        localStorage.setItem('qingji-last-owner', next.user.id);
        localStorage.removeItem('qingji-locked');
      }
    };
    const query = new URLSearchParams(location.search);
    if (query.get('error_description')) setError(query.get('error_description')!);
    void authClient.auth
      .getSession()
      .then(({ data, error }) => {
        if (error && live) setError(error.message);
        set(data.session);
      })
      .catch((failure) => {
        if (live) {
          setError((failure as Error).message);
          setReady(true);
        }
      });
    const { data } = authClient.auth.onAuthStateChange((event, next) => {
      if (
        event === 'PASSWORD_RECOVERY' ||
        (next && new URLSearchParams(location.search).has('recovery'))
      )
        setRecovery(true);
      if (event === 'SIGNED_OUT') {
        setLocked(true);
        localStorage.setItem('qingji-locked', 'yes');
      }
      set(next);
    });
    return () => {
      live = false;
      data.subscription.unsubscribe();
    };
  }, []);
  async function signOut() {
    if (!authClient) return;
    const { error } = await authClient.auth.signOut({ scope: 'local' });
    if (error) throw new Error(error.message);
    localStorage.setItem('qingji-locked', 'yes');
    setLocked(true);
    selectDatabase(null, true);
    setSession(null);
    setRecovery(false);
  }
  function localMode() {
    selectDatabase(null, true);
    setScope(activeDatabaseName());
    localStorage.setItem('qingji-guest', 'yes');
    localStorage.removeItem('qingji-locked');
    localStorage.removeItem('qingji-last-owner');
    setLocked(false);
  }
  function finishRecovery() {
    setRecovery(false);
    const url = new URL(location.href);
    url.search = '';
    url.hash = '#/settings/cloud';
    history.replaceState(null, '', url);
  }
  return (
    <AuthContext.Provider
      value={{ session, ready, locked, error, recovery, scope, finishRecovery, localMode, signOut }}
    >
      {children}
    </AuthContext.Provider>
  );
}
export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('AuthProvider missing');
  return value;
}
export function AuthForm() {
  const auth = useAuth();
  const [mode, setMode] = useState<'login' | 'signup' | 'reset' | 'password'>('login'),
    [email, setEmail] = useState(''),
    [password, setPassword] = useState(''),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(''),
    [message, setMessage] = useState('');
  const actual = auth.recovery ? 'password' : mode;
  return (
    <section className="card">
      <h2>
        {actual === 'signup'
          ? '邮箱注册'
          : actual === 'reset'
            ? '找回密码'
            : actual === 'password'
              ? '设置新密码'
              : '登录云账本'}
      </h2>
      {configurationError() ? (
        <p className="field-help">{configurationError()}</p>
      ) : (
        <form
          className="finance-form"
          onSubmit={async (e) => {
            e.preventDefault();
            if (busy) return;
            const finish = beginOperation(e.currentTarget);
            let saved = false;
            setBusy(true);
            setError('');
            setMessage('');
            try {
              if (!authClient) throw new Error('云端尚未配置');
              let result;
              if (actual === 'signup')
                result = await authClient.auth.signUp({
                  email,
                  password,
                  options: { emailRedirectTo: callbackUrl() },
                });
              else if (actual === 'reset')
                result = await authClient.auth.resetPasswordForEmail(email, {
                  redirectTo: callbackUrl(true),
                });
              else if (actual === 'password')
                result = await authClient.auth.updateUser({ password });
              else result = await authClient.auth.signInWithPassword({ email, password });
              if (result.error) throw result.error;
              saved = true;
              setPassword('');
              if (actual === 'password') auth.finishRecovery();
              setMessage(
                actual === 'signup'
                  ? '注册请求已提交；如需验证，请查看邮箱并在同一浏览器完成。'
                  : actual === 'reset'
                    ? '如该邮箱可接收重置邮件，将收到密码重置链接。'
                    : actual === 'password'
                      ? '密码已更新。'
                      : '登录成功，原本机账本不会自动上传或覆盖。',
              );
            } catch (failure) {
              const text = (failure as Error).message;
              setError(
                text.includes('Invalid login')
                  ? '邮箱或密码不正确。'
                  : text.includes('Email not confirmed')
                    ? '邮箱尚未验证，请先完成验证。'
                    : text.includes('fetch') || text.includes('abort')
                      ? '网络异常或登录超时，请重试；本地账本仍保留。'
                      : text,
              );
            } finally {
              finish(saved);
              setBusy(false);
            }
          }}
        >
          <fieldset className="plain-fieldset stage6-fields" disabled={busy}>
            {actual !== 'password' && (
              <label>
                邮箱
                <input
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </label>
            )}
            {actual !== 'reset' && (
              <label>
                {actual === 'password' ? '新密码' : '密码'}
                <input
                  type="password"
                  minLength={6}
                  required
                  autoComplete={actual === 'login' ? 'current-password' : 'new-password'}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </label>
            )}
          </fieldset>
          {error && (
            <p className="form-error" role="alert">
              {error}
            </p>
          )}
          {message && <p role="status">{message}</p>}
          <button className="button button-primary" disabled={busy}>
            {busy
              ? '正在处理…'
              : actual === 'signup'
                ? '注册'
                : actual === 'reset'
                  ? '发送重置邮件'
                  : actual === 'password'
                    ? '更新密码'
                    : '登录'}
          </button>
        </form>
      )}
      {!auth.recovery && (
        <div className="stage6-actions">
          <button className="button button-secondary" onClick={() => setMode('login')}>
            邮箱登录
          </button>
          <button className="button button-secondary" onClick={() => setMode('signup')}>
            注册账号
          </button>
          <button className="button button-secondary" onClick={() => setMode('reset')}>
            忘记密码
          </button>
        </div>
      )}
      <p className="field-help">注册验证和密码重置链接，请在发起请求的同一浏览器中打开。</p>
    </section>
  );
}
