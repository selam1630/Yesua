'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import './report-violence.css';

const API = process.env.NODE_ENV === 'production'
  ? ''
  : process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
const MAX_FILES = 5;
const MAX_FILE_BYTES = 3 * 1024 * 1024;
type Report = { id: string; status: string; createdAt: string; reviewNote: string | null; publishedPostId: string | null; evidenceCount: number };
const statusText: Record<string, string> = { pending: 'Under private review', needs_info: 'More information requested', rejected: 'Not published', closed_private: 'Closed privately', published: 'An anonymized summary was published' };

export default function ReportViolencePage() {
  const router = useRouter();
  const [reports, setReports] = useState<Report[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const loadReports = useCallback(async () => {
    const response = await fetch(`${API}/api/violence-reports`, { credentials: 'include', cache: 'no-store' });
    if (response.status === 401) { router.replace('/auth#login'); return; }
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not load your private reports.');
    setReports(result.reports);
  }, [router]);

  useEffect(() => {
    let current = true;
    loadReports().catch((reason) => { if (current) setError(reason instanceof Error ? reason.message : 'Could not load the report page.'); })
      .finally(() => { if (current) setLoading(false); });
    return () => { current = false; };
  }, [loadReports]);


  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const selected = form.getAll('evidence').filter((item): item is File => item instanceof File && item.size > 0);
    if (selected.length > MAX_FILES) { setError(`Choose no more than ${MAX_FILES} files.`); return; }
    if (selected.some((file) => file.size > MAX_FILE_BYTES)) { setError('Each file must be 3 MB or smaller.'); return; }
    setSaving(true); setError(''); setNotice('');
    try {
      const response = await fetch(`${API}/api/violence-reports`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ narrative: form.get('narrative'), publicationConsent: form.get('publicationConsent') === 'on' }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not submit the report.');
      const reportId = result.report.id as string;
      let uploaded = 0;
      for (const file of selected) {
        const upload = await fetch(`${API}/api/violence-reports/${reportId}/evidence`, {
          method: 'POST', credentials: 'include', headers: { 'content-type': 'application/octet-stream', 'x-evidence-name': encodeURIComponent(file.name), 'x-evidence-type': file.type }, body: file,
        });
        const uploadResult = await upload.json();
        if (!upload.ok) throw new Error(`${uploadResult.error || 'An evidence file could not be uploaded.'} Your report was created and ${uploaded} file(s) uploaded.`);
        uploaded += 1;
      }
      setNotice(`Private report submitted${selected.length ? ` with ${uploaded} evidence file(s)` : ''}. An administrator will review it.`);
      formElement.reset();
      await loadReports();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not submit the report.'); }
    finally { setSaving(false); }
  }

  async function sendFollowUp(event: FormEvent<HTMLFormElement>, reportId: string) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const files = form.getAll('followUpEvidence').filter((item): item is File => item instanceof File && item.size > 0);
    if (files.length > MAX_FILES || files.some((file) => file.size > MAX_FILE_BYTES)) { setError('Choose up to 5 evidence files, each 3 MB or smaller.'); return; }
    setSaving(true); setError(''); setNotice('');
    try {
      const response = await fetch(`${API}/api/violence-reports/${reportId}/follow-up`, { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'include', body: JSON.stringify({ narrative: form.get('narrative') }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not send additional information.');
      for (const file of files) {
        const upload = await fetch(`${API}/api/violence-reports/${reportId}/evidence`, { method: 'POST', credentials: 'include', headers: { 'content-type': 'application/octet-stream', 'x-evidence-name': encodeURIComponent(file.name), 'x-evidence-type': file.type }, body: file });
        const uploadResult = await upload.json();
        if (!upload.ok) throw new Error(uploadResult.error || 'Could not upload an additional evidence file.');
      }
      setNotice('Additional information sent for review.'); formElement.reset(); await loadReports();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not send additional information.'); }
    finally { setSaving(false); }
  }

  return <main className="violence-page">
    <aside className="violence-sidebar">
      <a className="violence-sidebar-brand" href="/"><span>H</span><strong>HERVOICE<small>SUPPORT &amp; CONNECTION</small></strong></a>
      <span className="violence-sidebar-label">YOUR SPACE</span>
      <nav className="violence-sidebar-nav" aria-label="Dashboard navigation">
        <a href="/dashboard?section=overview"><span>⌂</span>Overview</a>
        <a href="/dashboard?section=community"><span>◌</span>Community</a>
        <a href="/dashboard?section=resources"><span>✳</span>Support directory</a>
        <a href="/dashboard?section=legal"><span>⚖</span>Human legal help</a>
        <a href="/dashboard?section=campaigns"><span>↗</span>Campaigns &amp; updates</a>
        <a href="/dashboard?section=safety"><span>⌑</span>Privacy &amp; safety</a>
        <a className="active" href="/report-violence" aria-current="page"><span>⚑</span>Report violence</a>
      </nav>
      <div className="violence-sidebar-support"><strong>Need a person?</strong><p>Legal consultations are handled by human volunteers.</p><a href="/dashboard?section=legal">See legal support <span>→</span></a></div>
    </aside>
    <div className="violence-workspace">
    <header className="violence-header"><a href="/" className="violence-brand"><span>H</span> HERVOICE</a><a href="/dashboard">Back to your space</a></header>
    <div className="violence-content">
      <section className="violence-intro"><span>PRIVATE SUBMISSION</span><h1>Report violence</h1><p>Share information and supporting files privately with HERVOICE administrators. Nothing here is added to the community feed automatically.</p></section>
      <aside className="violence-prototype-warning"><strong>Hackathon prototype</strong><p>Use synthetic examples and files only. Do not upload real survivor details, identity documents, intimate images, medical records, or other sensitive evidence. This prototype is not a secure evidence repository or emergency service.</p></aside>
      {error && <p className="violence-alert error" role="alert">{error}</p>}{notice && <p className="violence-alert success" role="status">{notice}</p>}
      <section className="violence-form-card"><h2>Private report details</h2><p className="violence-form-lede">An administrator will assess the information. Avoid names and identifying details in this prototype.</p>
        <form onSubmit={submit}>
          <label htmlFor="violence-narrative">What would you like administrators to know?</label>
          <textarea id="violence-narrative" name="narrative" required minLength={20} maxLength={5000} placeholder="Use a synthetic example. You may describe what information the example evidence demonstrates." />
          <label className="evidence-label" htmlFor="violence-evidence">Attach synthetic supporting files <small>PDF, JPEG, PNG, or WebP · up to 5 files · 3 MB each</small></label>
          <input id="violence-evidence" name="evidence" type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" />
          <label className="violence-consent"><input name="publicationConsent" type="checkbox" /> If administrators decide the information is suitable, I consent to them publishing a separate anonymized summary. The original report and evidence must remain private.</label>
          <div className="violence-submit-row"><span>Publication is optional and requires your consent.</span><button disabled={saving}>{saving ? 'Sending privately…' : 'Send private report'} <b>→</b></button></div>
        </form>
      </section>
      <section className="violence-status-section"><div className="violence-section-heading"><span>YOUR SUBMISSIONS</span><h2>Report status</h2></div>{loading && <p className="violence-empty">Loading your report status…</p>}{!loading && reports.length === 0 && <p className="violence-empty">Your private submissions will appear here.</p>}
        {reports.map((report) => <article className="violence-report-status" key={report.id}><div><strong>{statusText[report.status] || report.status}</strong><small>{new Date(report.createdAt).toLocaleString()} · {report.evidenceCount} evidence file(s)</small>{report.reviewNote && <p>{report.reviewNote}</p>}{report.publishedPostId && <a href="/dashboard">View the published summary in the community section</a>}</div>
          {report.status === 'needs_info' && <form onSubmit={(event) => sendFollowUp(event, report.id)}><label>Additional information<textarea name="narrative" minLength={10} maxLength={3000} required placeholder="Respond to the administrator’s request using synthetic information." /></label><label className="evidence-label">Additional synthetic evidence<input name="followUpEvidence" type="file" multiple accept="application/pdf,image/jpeg,image/png,image/webp" /></label><button disabled={saving}>{saving ? 'Sending…' : 'Send follow-up'}</button></form>}
        </article>)}
      </section>
      <p className="violence-privacy-note">Private reports are visible to the submitting account and authorized administrators. Community members will see only a new anonymized summary if you opted in and an administrator publishes one.</p>
    </div>
    </div>
  </main>;
}
