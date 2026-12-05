'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import './admin.css';
import './violence-reviews.css';

const API = process.env.NEXT_PUBLIC_API_URL ?? (typeof window === 'undefined' ? 'http://localhost:4000' : window.location.origin);
type Section = 'volunteers' | 'reports' | 'violence';
type VolunteerApplication = { id: string; displayName: string; credentialsSummary: string; focusAreas: string[]; languages: string[]; bio: string };
type Report = { id: string; targetType: 'post' | 'comment'; reason: string; details: string; createdAt: string; authorPseudonym: string; content: string; parentStory: string | null; reporterPseudonym: string };
type ViolenceReport = { id: string; narrative: string; publicationConsent: boolean; status: 'pending' | 'needs_info'; createdAt: string; reporterPseudonym: string; evidence: Array<{ id: string; fileName: string; mimeType: string; sizeBytes: number }> };
type AdminUser = { pseudonym: string };

const reasonLabels: Record<string, string> = {
  personal_information: 'Personal information',
  harassment: 'Harassment',
  unsafe_content: 'Unsafe content',
  other: 'Other concern',
};

export default function AdminPage() {
  const router = useRouter();
  const [user, setUser] = useState<AdminUser | null>(null);
  const [section, setSection] = useState<Section>('volunteers');
  const [ready, setReady] = useState(false);
  const [authError, setAuthError] = useState('');
  const [signingOut, setSigningOut] = useState(false);

  useEffect(() => {
    let current = true;
    fetch(`${API}/api/auth/me`, { credentials: 'include', cache: 'no-store' })
      .then(async (response) => {
        if (response.status === 401) { router.replace('/auth#login'); return null; }
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Could not verify administrator access.');
        if (!result.user?.isAdmin) { router.replace('/dashboard'); return null; }
        return result.user as AdminUser;
      })
      .then((account) => { if (current && account) setUser(account); })
      .catch((error) => { if (current) setAuthError(error instanceof Error ? error.message : 'Could not verify access.'); })
      .finally(() => { if (current) setReady(true); });
    return () => { current = false; };
  }, [router]);

  async function signOut() {
    if (signingOut) return;
    setSigningOut(true);
    try { await fetch(`${API}/api/auth/logout`, { method: 'POST', credentials: 'include' }); }
    finally { router.replace('/'); router.refresh(); }
  }

  if (!ready || (!user && !authError)) return <main className="admin-state">Verifying administrator access…</main>;
  if (authError) return <main className="admin-state"><h1>Admin dashboard unavailable</h1><p>{authError}</p><button onClick={() => router.refresh()}>Try again</button></main>;
  if (!user) return <main className="admin-state">Opening your dashboard…</main>;

  return <div className="admin-app">
    <aside className="admin-sidebar">
      <a className="admin-brand" href="/"><span>H</span><b>HERVOICE<small>ADMINISTRATION</small></b></a>
      <p className="admin-nav-label">REVIEW</p>
      <nav aria-label="Administration sections">
        <button className={section === 'volunteers' ? 'active' : ''} onClick={() => setSection('volunteers')}><span>⚖</span> Volunteer approvals</button>
        <button className={section === 'reports' ? 'active' : ''} onClick={() => setSection('reports')}><span>⚑</span> Community reports</button>
        <button className={section === 'violence' ? 'active' : ''} onClick={() => setSection('violence')}><span>▣</span> Private submissions</button>
      </nav>
      <div className="admin-sidebar-bottom"><small>Signed in as</small><strong>{user.pseudonym}</strong><button onClick={signOut} disabled={signingOut} aria-label={signingOut ? 'Signing out' : 'Log out'}>↗ <span>{signingOut ? 'Signing out…' : 'Log out'}</span></button></div>
    </aside>
    <main className="admin-main">
      <header className="admin-topbar"><span>ADMINISTRATOR WORKSPACE <i>/</i> {section === 'volunteers' ? 'VOLUNTEER APPROVALS' : section === 'reports' ? 'COMMUNITY REPORTS' : 'PRIVATE SUBMISSIONS'}</span><button onClick={signOut} disabled={signingOut}>{signingOut ? 'Signing out…' : 'Log out'} <b>↗</b></button></header>
      <div className="admin-content">
        {section === 'volunteers' ? <VolunteerReviews /> : section === 'reports' ? <CommunityReports /> : <ViolenceReviews />}
        <p className="admin-prototype-note">Private submissions may contain sensitive material. Use files only for this review, keep them confidential, and do not share or download them unless needed. A public post is always a separately written summary and requires the submitter’s consent.</p>
      </div>
    </main>
  </div>;
}

function VolunteerReviews() {
  const [applications, setApplications] = useState<VolunteerApplication[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const response = await fetch(`${API}/api/admin/volunteer-applications`, { credentials: 'include', cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not load applications.');
      setApplications(result.applications);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not load applications.'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function review(id: string, status: 'approved' | 'rejected') {
    setBusyId(id); setError(''); setNotice('');
    try {
      const response = await fetch(`${API}/api/admin/volunteer-applications/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, credentials: 'include', body: JSON.stringify({ status }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not update the application.');
      setApplications((current) => current.filter((application) => application.id !== id));
      setNotice(`Volunteer application ${status}.`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not update the application.'); }
    finally { setBusyId(''); }
  }

  return <section>
    <div className="admin-heading"><span>VOLUNTEER MANAGEMENT</span><h1>Volunteer approvals</h1><p>Review credentials and professional details before a volunteer becomes available to members.</p></div>
    {error && <p className="admin-alert error" role="alert">{error}</p>}{notice && <p className="admin-alert success" role="status">{notice}</p>}
    {loading && <p className="admin-empty">Loading volunteer applications…</p>}
    {!loading && applications.length === 0 && <div className="admin-empty"><span>✓</span><h2>All caught up</h2><p>No volunteer applications are waiting for review.</p></div>}
    <div className="admin-card-list">{applications.map((application) => <article className="admin-card" key={application.id}>
      <header><span className="admin-avatar">{application.displayName.slice(0, 1).toUpperCase()}</span><div><h2>{application.displayName}</h2><small>Volunteer application · submitted for review</small></div><span className="admin-status">PENDING</span></header>
      <div className="admin-details"><p><b>Credentials</b>{application.credentialsSummary}</p><p><b>Focus areas</b>{application.focusAreas.join(', ') || 'Not provided'}</p><p><b>Languages</b>{application.languages.join(', ') || 'Not provided'}</p>{application.bio && <p className="admin-bio"><b>About</b>{application.bio}</p>}</div>
      <footer><span>Verify credentials independently before approval.</span><div><button className="admin-reject" disabled={busyId === application.id} onClick={() => review(application.id, 'rejected')}>Reject</button><button className="admin-approve" disabled={busyId === application.id} onClick={() => review(application.id, 'approved')}>{busyId === application.id ? 'Saving…' : 'Approve volunteer'}</button></div></footer>
    </article>)}</div>
  </section>;
}

function CommunityReports() {
  const [reports, setReports] = useState<Report[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const response = await fetch(`${API}/api/admin/community-reports`, { credentials: 'include', cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not load reports.');
      setReports(result.reports);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not load reports.'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function decide(id: string, decision: 'dismiss' | 'hide_content') {
    setBusyId(id); setError(''); setNotice('');
    try {
      const response = await fetch(`${API}/api/admin/community-reports/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, credentials: 'include', body: JSON.stringify({ decision }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not resolve the report.');
      setReports((current) => current.filter((report) => report.id !== id));
      setNotice(decision === 'dismiss' ? 'Report dismissed.' : 'Reported content hidden from the community.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not resolve the report.'); }
    finally { setBusyId(''); }
  }

  return <section>
    <div className="admin-heading"><span>COMMUNITY SAFETY</span><h1>Community reports</h1><p>Review reports about published stories and comments. Dismiss a report or hide the reported content.</p></div>
    {error && <p className="admin-alert error" role="alert">{error}</p>}{notice && <p className="admin-alert success" role="status">{notice}</p>}
    {loading && <p className="admin-empty">Loading community reports…</p>}
    {!loading && reports.length === 0 && <div className="admin-empty"><span>✓</span><h2>No reports waiting</h2><p>New reports from community members will appear here.</p></div>}
    <div className="admin-card-list">{reports.map((report) => <article className="admin-card report-card" key={report.id}>
      <header><span className="report-flag">⚑</span><div><h2>{report.targetType === 'post' ? 'Reported story' : 'Reported comment'}</h2><small>Reported by {report.reporterPseudonym} · {new Date(report.createdAt).toLocaleString()}</small></div><span className="report-reason">{reasonLabels[report.reason] || report.reason}</span></header>
      {report.parentStory && <div className="report-parent"><b>Story context</b><p>{report.parentStory}</p></div>}
      <blockquote>{report.content}</blockquote>
      <p className="report-author">Posted by <strong>{report.authorPseudonym}</strong></p>
      {report.details && <div className="report-details"><b>Additional detail</b><p>{report.details}</p></div>}
      <footer><span>Choose an action after reviewing the content.</span><div><button className="admin-reject" disabled={busyId === report.id} onClick={() => decide(report.id, 'dismiss')}>Dismiss report</button><button className="admin-hide" disabled={busyId === report.id} onClick={() => decide(report.id, 'hide_content')}>{busyId === report.id ? 'Saving…' : 'Hide content'}</button></div></footer>
    </article>)}</div>
  </section>;
}

function ViolenceReviews() {
  const [reports, setReports] = useState<ViolenceReport[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busyId, setBusyId] = useState('');
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [summaries, setSummaries] = useState<Record<string, string>>({});

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try {
      const response = await fetch(`${API}/api/admin/violence-reports`, { credentials: 'include', cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not load private submissions.');
      setReports(result.reports);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not load private submissions.'); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void load(); }, [load]);

  async function download(report: ViolenceReport, file: ViolenceReport['evidence'][number]) {
    setBusyId(file.id); setError('');
    try {
      const response = await fetch(`${API}/api/admin/violence-reports/${report.id}/evidence/${file.id}`, { credentials: 'include', cache: 'no-store' });
      if (!response.ok) { const result = await response.json(); throw new Error(result.error || 'Could not download evidence.'); }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a'); anchor.href = url; anchor.download = file.fileName; anchor.click();
      URL.revokeObjectURL(url);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not download evidence.'); }
    finally { setBusyId(''); }
  }

  async function review(report: ViolenceReport, decision: 'request_info' | 'reject' | 'close_private' | 'publish') {
    setBusyId(report.id); setError(''); setNotice('');
    try {
      const response = await fetch(`${API}/api/admin/violence-reports/${report.id}`, {
        method: 'PATCH', headers: { 'content-type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ decision, note: notes[report.id] || '', publishedSummary: summaries[report.id] || '' }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not save the review.');
      setReports((current) => current.filter((item) => item.id !== report.id));
      setNotice(decision === 'publish' ? 'A new anonymized summary was published. The original submission remains private.' : decision === 'request_info' ? 'Requested additional information from the submitter.' : decision === 'reject' ? 'Submission rejected; it remains private.' : 'Submission closed privately.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not save the review.'); }
    finally { setBusyId(''); }
  }

  return <section>
    <div className="admin-heading"><span>PRIVATE ADMIN REVIEW</span><h1>Violence submissions</h1><p>Assess private reports and supporting files. Evidence is never posted to the community feed.</p></div>
    {error && <p className="admin-alert error" role="alert">{error}</p>}{notice && <p className="admin-alert success" role="status">{notice}</p>}
    {loading && <p className="admin-empty">Loading private submissions…</p>}
    {!loading && reports.length === 0 && <div className="admin-empty"><span>✓</span><h2>No submissions waiting</h2><p>New private submissions will appear here for human review.</p></div>}
    <div className="admin-card-list">{reports.map((report) => <article className="admin-card violence-review-card" key={report.id}>
      <header><span className="report-flag">▣</span><div><h2>Private violence report</h2><small>Submitted by {report.reporterPseudonym} · {new Date(report.createdAt).toLocaleString()}</small></div><span className="report-reason">{report.status === 'needs_info' ? 'FOLLOW-UP' : 'PENDING'}</span></header>
      <p className="violence-admin-narrative">{report.narrative}</p>
      <div className="violence-admin-evidence"><strong>Private evidence · {report.evidence.length} file(s)</strong>{report.evidence.length === 0 && <small>No files attached</small>}{report.evidence.map((file) => <button key={file.id} disabled={busyId === file.id} onClick={() => download(report, file)}>↓ {file.fileName} <small>{(file.sizeBytes / 1024).toFixed(0)} KB · {file.mimeType}</small></button>)}</div>
      <p className="violence-admin-consent">Publication consent: <strong>{report.publicationConsent ? 'Given for an anonymized summary only' : 'Not given'}</strong></p>
      <label className="violence-admin-label">Private note to submitter / follow-up request<textarea value={notes[report.id] || ''} maxLength={1000} onChange={(event) => setNotes((current) => ({ ...current, [report.id]: event.target.value }))} placeholder="For a follow-up request, specify what information is needed. Do not enter this note into the community post." /></label>
      {report.publicationConsent && <label className="violence-admin-label">New anonymized community summary<textarea value={summaries[report.id] || ''} minLength={20} maxLength={2000} onChange={(event) => setSummaries((current) => ({ ...current, [report.id]: event.target.value }))} placeholder="Write a separate, non-identifying summary. Do not copy evidence, names, dates, or identifying details." /></label>}
      <footer className="violence-admin-actions"><span>Only publish if the summary is non-identifying and the report gives enough context.</span><div><button className="admin-reject" disabled={busyId === report.id} onClick={() => review(report, 'request_info')}>Request information</button><button className="admin-reject" disabled={busyId === report.id} onClick={() => review(report, 'close_private')}>Close privately</button><button className="admin-reject" disabled={busyId === report.id} onClick={() => review(report, 'reject')}>Reject</button>{report.publicationConsent && <button className="admin-approve" disabled={busyId === report.id || (summaries[report.id] || '').trim().length < 20} onClick={() => review(report, 'publish')}>{busyId === report.id ? 'Saving…' : 'Publish summary'}</button>}</div></footer>
    </article>)}</div>
  </section>;
}
