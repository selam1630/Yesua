'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import './lawyer.css';

const API = process.env.NEXT_PUBLIC_API_URL ?? (typeof window === 'undefined' ? 'http://localhost:4000' : window.location.origin);
type Account = { pseudonym: string; isAdmin: boolean; isApprovedVolunteer: boolean; volunteerStatus: 'pending' | 'approved' | 'rejected' | null };
type Request = { id: string; requestedAt: string; timezone: string; platform: string; contactInfo: string; status: 'pending' | 'confirmed' | 'declined' | 'cancelled'; createdAt: string; memberPseudonym: string; isVolunteerRequest: boolean };

export default function LawyerWorkspacePage() {
  const router = useRouter();
  const [account, setAccount] = useState<Account | null>(null);
  const [requests, setRequests] = useState<Request[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [saving, setSaving] = useState(false);
  const [activeRequest, setActiveRequest] = useState('');

  const loadRequests = useCallback(async () => {
    const response = await fetch(`${API}/api/legal-help/consultations`, { credentials: 'include', cache: 'no-store' });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not load consultation requests.');
    setRequests((result.consultations as Request[]).filter((item) => item.isVolunteerRequest));
  }, []);

  useEffect(() => {
    let current = true;
    fetch(`${API}/api/auth/me`, { credentials: 'include', cache: 'no-store' })
      .then(async (response) => {
        if (response.status === 401) { router.replace('/auth#login'); return null; }
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Could not load your account.');
        if (result.user.isAdmin) { router.replace('/admin'); return null; }
        return result.user as Account;
      })
      .then(async (user) => {
        if (!current || !user) return;
        setAccount(user);
        if (user.isApprovedVolunteer) await loadRequests();
      })
      .catch((reason) => { if (current) setError(reason instanceof Error ? reason.message : 'Could not open the volunteer workspace.'); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [loadRequests, router]);

  async function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const split = (key: string) => String(form.get(key) || '').split(',').map((value) => value.trim()).filter(Boolean);
    setSaving(true); setError(''); setNotice('');
    try {
      const response = await fetch(`${API}/api/legal-help/volunteer-applications`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ displayName: form.get('displayName'), credentialsSummary: form.get('credentialsSummary'), focusAreas: split('focusAreas'), languages: split('languages'), bio: form.get('bio') }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not submit your application.');
      setAccount((value) => value ? { ...value, volunteerStatus: 'pending', isApprovedVolunteer: false } : value);
      setNotice(result.message || 'Your application has been sent for review.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not submit your application.'); }
    finally { setSaving(false); }
  }

  async function respond(id: string, status: 'confirmed' | 'declined') {
    setActiveRequest(id); setError(''); setNotice('');
    try {
      const response = await fetch(`${API}/api/legal-help/consultations/${id}/respond`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'include', body: JSON.stringify({ status }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not update this request.');
      setRequests((current) => current.map((request) => request.id === id ? { ...request, status } : request));
      setNotice(status === 'confirmed' ? 'Meeting confirmed. The member can now see the confirmed schedule.' : 'Request declined.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not update this request.'); }
    finally { setActiveRequest(''); }
  }

  async function signOut() {
    try { await fetch(`${API}/api/auth/logout`, { method: 'POST', credentials: 'include' }); }
    finally { router.replace('/'); router.refresh(); }
  }

  if (loading) return <main className="lawyer-state">Opening your volunteer workspace…</main>;
  if (error && !account) return <main className="lawyer-state"><h1>Workspace unavailable</h1><p>{error}</p><a href="/auth#login">Return to sign in</a></main>;
  if (!account) return <main className="lawyer-state">Taking you to sign in…</main>;

  return <main className="lawyer-page">
    <header className="lawyer-header"><a className="lawyer-brand" href="/"><span>H</span> HERVOICE <small>VOLUNTEER WORKSPACE</small></a><div><span>Signed in as <b>{account.pseudonym}</b></span><a href="/dashboard">Member space</a><button onClick={signOut}>Log out ↗</button></div></header>
    <div className="lawyer-content">
      <section className="lawyer-welcome"><span>HUMAN LEGAL SUPPORT</span><h1>Volunteer workspace</h1><p>Manage your volunteer application and meeting requests from one place.</p></section>
      {error && <p className="lawyer-alert error" role="alert">{error}</p>}{notice && <p className="lawyer-alert success" role="status">{notice}</p>}
      {!account.isApprovedVolunteer && account.volunteerStatus === 'pending' && <section className="lawyer-status"><span className="lawyer-status-icon">◷</span><div><span>APPLICATION STATUS</span><h2>Under administrator review</h2><p>Your profile will appear in the member directory after an administrator reviews and approves your credentials. You’ll be able to accept or decline meeting proposals after approval.</p></div></section>}
      {!account.isApprovedVolunteer && account.volunteerStatus !== 'pending' && <section className="lawyer-application"><div className="lawyer-section-heading"><span>JOIN THE VOLUNTEER NETWORK</span><h2>{account.volunteerStatus === 'rejected' ? 'Submit a new application' : 'Apply to volunteer'}</h2><p>Share your professional background for administrator review. Do not include client names, case information, or sensitive personal records.</p></div>
        <form onSubmit={apply}>
          <label>Professional display name<input name="displayName" required minLength={2} maxLength={80} placeholder="Name used in the volunteer directory" /></label>
          <label>Credentials and qualifications<input name="credentialsSummary" required minLength={5} maxLength={500} placeholder="Bar admission, license, or relevant qualifications" /></label>
          <label>Areas of focus<input name="focusAreas" required placeholder="Family law, legal aid, protection orders" /><small>Separate areas with commas.</small></label>
          <label>Languages<input name="languages" required placeholder="Amharic, Afaan Oromo, English" /><small>Separate languages with commas.</small></label>
          <label className="lawyer-bio">Professional bio<textarea name="bio" maxLength={1000} placeholder="Briefly describe your relevant experience. Do not include client details." /></label>
          <div className="lawyer-form-footer"><span>Submission is reviewed by a HERVOICE administrator.</span><button disabled={saving}>{saving ? 'Submitting…' : 'Submit application'} <b>→</b></button></div>
        </form>
      </section>}
      {account.isApprovedVolunteer && <section className="lawyer-requests"><div className="lawyer-section-heading"><span>APPROVED VOLUNTEER</span><h2>Meeting requests</h2><p>Review the proposed time, meeting platform, and contact information. Confirming accepts the proposed appointment; the member then sees it as scheduled.</p></div>
        {requests.length === 0 && <div className="lawyer-empty"><span>✓</span><h3>You’re all caught up</h3><p>New requests from members will appear here.</p></div>}
        <div className="lawyer-request-list">{requests.map((request) => <article className="lawyer-request" key={request.id}>
          <div className="lawyer-request-top"><div><span className="lawyer-request-label">REQUEST FROM</span><h3>{request.memberPseudonym}</h3></div><span className={`lawyer-request-status status-${request.status}`}>{request.status}</span></div>
          <div className="lawyer-request-details"><div><span>PROPOSED TIME</span><strong>{formatTime(request.requestedAt, request.timezone)}</strong></div><div><span>MEETING PLATFORM</span><strong>{request.platform.replaceAll('_', ' ')}</strong></div><div><span>CONTACT FOR ARRANGING MEETING</span><strong>{request.contactInfo}</strong></div></div>
          <p className="lawyer-request-note">The member chose to share this contact detail for scheduling. Use it only to arrange this consultation.</p>
          {request.status === 'pending' && <div className="lawyer-request-actions"><span>Confirm to accept this proposed time, or decline the request.</span><div><button className="lawyer-decline" disabled={activeRequest === request.id} onClick={() => respond(request.id, 'declined')}>Decline</button><button className="lawyer-confirm" disabled={activeRequest === request.id} onClick={() => respond(request.id, 'confirmed')}>{activeRequest === request.id ? 'Updating…' : 'Confirm meeting'}</button></div></div>}
          {request.status === 'confirmed' && <p className="lawyer-confirmed-note">Confirmed. Please coordinate the meeting with the member using the selected platform.</p>}
        </article>)}</div>
      </section>}
      <footer className="lawyer-footer">HERVOICE connects members with human volunteers. It does not provide AI legal advice or host calls and meetings.</footer>
    </div>
  </main>;
}

function formatTime(value: string, timezone: string) {
  try { return new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeStyle: 'short', timeZone: timezone }).format(new Date(value)); }
  catch { return new Date(value).toLocaleString(); }
}
