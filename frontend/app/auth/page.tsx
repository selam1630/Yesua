'use client';

import { FormEvent, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

const API = process.env.NODE_ENV === 'production'
  ? ''
  : process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';

export default function AuthPage() {
  const router = useRouter();
  const [mode, setMode] = useState<'register' | 'login'>('register');
  const [notice, setNotice] = useState<{ kind: 'success' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (window.location.hash === '#login') setMode('login');
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice(null);
    setBusy(true);
    const form = new FormData(event.currentTarget);
    const payload = Object.fromEntries(form.entries());
    try {
      const response = await fetch(`${API}/api/auth/${mode}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'include', body: JSON.stringify(payload),
      });
      const contentType = response.headers.get('content-type') || '';
      const result = contentType.includes('application/json')
        ? await response.json()
        : { error: await response.text() };
      if (response.status === 429) {
        setNotice({ kind: 'error', text: result.error || 'Too many sign-in attempts. Please wait a few minutes and try again.' });
      } else if (response.status === 409 && mode === 'register') {
        setNotice({ kind: 'error', text: 'An account with this email already exists. Sign in instead, or use another email address.' });
      } else if (response.status === 401 && mode === 'login') {
        setNotice({ kind: 'error', text: 'That email and password don’t match. Check them and try again.' });
      } else if (!response.ok) {
        setNotice({ kind: 'error', text: result.error || 'We couldn’t complete that request. Please try again.' });
      } else {
        router.push(result.user?.isAdmin ? '/admin' : result.user?.volunteerStatus ? '/lawyer' : '/dashboard');
      }
    } catch (error) {
      setNotice({ kind: 'error', text: error instanceof Error ? error.message : 'Could not connect to HERVOICE. Check your connection and try again.' });
    } finally { setBusy(false); }
  }

  return <main className="auth-page">
    <header className="topbar"><a className="brand" href="/"><span className="brand-mark">H</span> HERVOICE</a><a className="quiet-link" href="/">Back to home</a></header>
    <section className="auth-card">
      <span className="section-kicker">Your space, your choice</span>
      <h1>{mode === 'register' ? <>Create your<br /><em>account.</em></> : <>Welcome<br /><em>back.</em></>}</h1>
      <p className="auth-intro">Use a pseudonym in the community. Your email is used to sign in and is not displayed publicly.</p>
      <form onSubmit={submit}>
        {mode === 'register' && <label>Pseudonym<input name="pseudonym" minLength={2} maxLength={32} autoComplete="nickname" required placeholder="What should we call you?" /></label>}
        <label>Email address<input name="email" type="email" autoComplete="email" required placeholder="you@example.com" /></label>
        <label>Password<input name="password" type="password" minLength={12} maxLength={128} autoComplete={mode === 'register' ? 'new-password' : 'current-password'} required placeholder="At least 12 characters" /></label>
        <button className="button button-dark auth-submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'register' ? 'Create account' : 'Sign in'} <span>→</span></button>
      </form>
      {notice && <div className={`auth-notice auth-notice-${notice.kind}`} role={notice.kind === 'error' ? 'alert' : 'status'}><span className="auth-notice-icon" aria-hidden="true">{notice.kind === 'error' ? '!' : '✓'}</span><span>{notice.text}</span>{notice.kind === 'error' && notice.text.includes('already exists') && <button className="notice-action" onClick={() => { setMode('login'); setNotice(null); window.history.replaceState(null, '', '#login'); }}>Sign in</button>}</div>}
      <p className="auth-switch">{mode === 'register' ? 'Already have an account?' : 'New to HERVOICE?'} <button onClick={() => { const nextMode = mode === 'register' ? 'login' : 'register'; setMode(nextMode); setNotice(null); window.history.replaceState(null, '', nextMode === 'login' ? '#login' : '#register'); }}>{mode === 'register' ? 'Sign in' : 'Create account'}</button></p>
      <p className="auth-privacy">Prototype notice: this is a hackathon build. Don’t enter real survivor information. Use an email address only if you’re comfortable storing it in the project’s Neon database.</p>
    </section>
  </main>;
}
