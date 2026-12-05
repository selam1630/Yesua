'use client';

import { FormEvent, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';

const API = process.env.NODE_ENV === 'production'
  ? ''
  : process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:4000';
const REVIEWED_ON = '5 December 2026';

type User = { id: string; pseudonym: string; isAdmin: boolean; isApprovedVolunteer: boolean; volunteerStatus: string | null };
type Post = { id: string; alias: string; body: string; topics: string[]; createdAt: string; commentCount?: number };
type Comment = { id: string; alias: string; body: string; topics: string[]; createdAt: string };
type Section = 'overview' | 'community' | 'resources' | 'legal' | 'campaigns' | 'safety';

const navigation: { id: Section; label: string; icon: string }[] = [
  { id: 'overview', label: 'Overview', icon: '⌂' },
  { id: 'community', label: 'Community', icon: '◌' },
  { id: 'resources', label: 'Support directory', icon: '✳' },
  { id: 'legal', label: 'Human legal help', icon: '⚖' },
  { id: 'campaigns', label: 'Campaigns & updates', icon: '↗' },
  { id: 'safety', label: 'Privacy & safety', icon: '⌑' },
];

export default function DashboardPage() {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [active, setActive] = useState<Section>('overview');
  const [posts, setPosts] = useState<Post[]>([]);
  const [postsLoading, setPostsLoading] = useState(false);
  const [postError, setPostError] = useState('');
  const [postMessage, setPostMessage] = useState('');
  const [posting, setPosting] = useState(false);

  useEffect(() => {
    let activeRequest = true;
    fetch(`${API}/api/auth/me`, { credentials: 'include', cache: 'no-store' })
      .then(async (response) => {
        if (response.status === 401) {
          router.replace('/auth');
          return null;
        }
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Could not load your account.');
        return result.user as User;
      })
      .then((account) => {
        if (!activeRequest || !account) return;
        if (account.isAdmin) { router.replace('/admin'); return; }
        if (account.volunteerStatus) { router.replace('/lawyer'); return; }
        setUser(account);
      })
      .catch((reason) => { if (activeRequest) setError(reason instanceof Error ? reason.message : 'Could not connect to HERVOICE.'); })
      .finally(() => { if (activeRequest) setLoading(false); });
    return () => { activeRequest = false; };
  }, [router]);

  useEffect(() => {
    const requestedSection = new URLSearchParams(window.location.search).get('section');
    if (requestedSection && navigation.some((item) => item.id === requestedSection)) {
      setActive(requestedSection as Section);
    }
  }, []);

  useEffect(() => {
    if (active !== 'community') return;
    let activeRequest = true;
    setPostsLoading(true);
    setPostError('');
    fetch(`${API}/api/posts`, { credentials: 'include', cache: 'no-store' })
      .then(async (response) => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || 'Community posts are unavailable.');
        return result.posts as Post[];
      })
      .then((items) => { if (activeRequest) setPosts(items); })
      .catch((reason) => { if (activeRequest) setPostError(reason instanceof Error ? reason.message : 'Could not load community posts.'); })
      .finally(() => { if (activeRequest) setPostsLoading(false); });
    return () => { activeRequest = false; };
  }, [active]);

  async function signOut() {
    try { await fetch(`${API}/api/auth/logout`, { method: 'POST', credentials: 'include' }); }
    finally { router.replace('/'); router.refresh(); }
  }

  function quickExit() {
    window.location.replace('https://www.google.com/');
  }

  async function submitPost(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    setPostMessage('');
    setPostError('');
    setPosting(true);
    const form = new FormData(formElement);
    try {
      const response = await fetch(`${API}/api/posts`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ body: form.get('body') }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not submit your story.');
      formElement.reset();
      setPosts((current) => [{ ...result.post, commentCount: 0 }, ...current]);
      setPostMessage('Your story is now posted and visible to signed-in community members.');
    } catch (reason) {
      setPostError(reason instanceof Error ? reason.message : 'Could not connect to HERVOICE.');
    } finally { setPosting(false); }
  }

  if (loading) return <main className="dashboard-state"><p>Opening your space…</p></main>;
  if (error) return <main className="dashboard-state"><section><h1>We couldn’t load your dashboard.</h1><p>{error}</p><button className="dashboard-primary" onClick={() => router.refresh()}>Try again</button></section></main>;
  if (!user) return <main className="dashboard-state"><p>Taking you to sign in…</p></main>;
  const availableNavigation = navigation;

  return <div className="dashboard-app">
    <aside className="dashboard-sidebar">
      <a className="dashboard-brand" href="/"><span className="dashboard-brand-mark">H</span><span>HERVOICE<small>SUPPORT &amp; CONNECTION</small></span></a>
      <div className="sidebar-caption">YOUR SPACE</div>
      <nav className="dashboard-nav" aria-label="Dashboard sections">
        {availableNavigation.map((item) => <button key={item.id} className={active === item.id ? 'active' : ''} aria-current={active === item.id ? 'page' : undefined} onClick={() => setActive(item.id)}><span className="nav-icon">{item.icon}</span><span>{item.label}</span>{item.id === 'campaigns' && <span className="nav-new">NEW</span>}</button>)}
        <a className="dashboard-nav-link report-violence-link" href="/report-violence"><span className="nav-icon">⚑</span><span>Report violence</span></a>
      </nav>
      <div className="sidebar-help"><span className="sidebar-help-icon">✳</span><strong>Need a person?</strong><p>Legal consultations are handled by human volunteers.</p><button onClick={() => setActive('legal')}>See legal support <span>→</span></button></div>
      <div className="sidebar-profile"><span className="profile-avatar">{user.pseudonym.slice(0, 1).toUpperCase()}</span><span className="profile-name">{user.pseudonym}<small>Community member</small></span><button aria-label="Sign out" title="Sign out" onClick={signOut}>↗</button></div>
    </aside>
    <main className="dashboard-main">
      <header className="dashboard-header"><div className="dashboard-breadcrumb">HERVOICE <span>/</span> {availableNavigation.find((item) => item.id === active)?.label || 'Volunteer approvals'}</div><div className="header-actions"><span className="header-privacy"><i /> Private space</span><button className="dashboard-logout" onClick={signOut}><span aria-hidden="true">↗</span> Log out</button><button className="quick-exit" onClick={quickExit} aria-label="Quick exit to a neutral page">Quick Exit <span aria-hidden="true">↗</span></button></div></header>
      <div className="dashboard-content">
        {active === 'overview' && <Overview user={user} setActive={setActive} />}
        {active === 'community' && <Community posts={posts} loading={postsLoading} error={postError} message={postMessage} posting={posting} onSubmit={submitPost} />}
        {active === 'resources' && <Resources />}
        {active === 'legal' && <LegalHelp user={user} />}
        {active === 'campaigns' && <Campaigns />}
        {active === 'safety' && <Safety />}
      </div>
    </main>
  </div>;
}

function Overview({ user, setActive }: { user: User; setActive: (section: Section) => void }) {
  return <>
    <aside className="crisis-support" aria-label="Immediate support information"><span className="crisis-mark" aria-hidden="true">!</span><div><strong>Need immediate support?</strong><p>In Ethiopia, call the gender-based violence support hotline at <a href="tel:7711">7711</a>. If you are in immediate danger, contact local emergency services or someone you trust. HERVOICE is not an emergency service.</p></div><a className="crisis-call" href="tel:7711">Call 7711 <span aria-hidden="true">↗</span></a></aside>
    <section className="overview-welcome"><div><span className="dashboard-eyebrow">YOUR SUPPORT DASHBOARD</span><h1>Welcome back, <em className="pseudonym-display">{user.pseudonym}.</em></h1><p>Choose a place to begin. You are in control of what you read and share.</p></div></section>
    <div className="overview-grid">
      <section className="featured-petition">
        <div className="feature-topline"><span className="feature-label"><i /> FEATURED CAMPAIGN</span><span className="feature-reviewed">SOURCE REVIEWED {REVIEWED_ON.toUpperCase()}</span></div>
        <div className="petition-content"><div className="petition-symbol">ት</div><div className="petition-copy"><span className="petition-organizer">TISEMA ETHIOPIA · #ትሰማ</span><h2>Call for a national response to violence against women and girls</h2><p>The campaign asks Ethiopia to recognize violence against women and girls, including femicide and sexual violence, as a national crisis requiring a coordinated response.</p><div className="petition-actions"><a className="dashboard-primary" href="https://www.tisemaethiopia.com/demand" target="_blank" rel="noreferrer">Read the campaign &amp; petition <span>↗</span></a><span className="external-note">Opens Tisema Ethiopia</span></div></div></div>
        <div className="feature-source">Source: Tisema Ethiopia</div>
      </section>
      <section className="current-updates"><div className="section-title-row"><div><span className="dashboard-eyebrow">FROM VERIFIED ORGANIZATIONS</span><h2>Current information</h2></div><button className="view-all" onClick={() => setActive('campaigns')}>All updates <span>→</span></button></div>
        <article className="update-card"><span className="update-type">ONGOING PROJECT · ETHIOPIA</span><h3>Improving legal and support responses to SGBV</h3><p>NEWA lists a national project with UN Women covering 2025–2029, focused on survivor-centred services and institutional response.</p><a href="https://newaethiopia.org/programs/ongoing-projects/" target="_blank" rel="noreferrer">Read NEWA’s project information ↗</a></article>
        <article className="update-card update-card-soft"><span className="update-type">WOMEN’S PARTICIPATION · 2026</span><h3>Political inclusion and safety</h3><p>NEWA lists work on women’s participation and violence against women in politics through December 2026.</p><a href="https://newaethiopia.org/programs/ongoing-projects/" target="_blank" rel="noreferrer">Read NEWA’s project information ↗</a></article>
      </section>
    </div>
    <section className="quick-access"><div className="section-title-row"><div><span className="dashboard-eyebrow">EXPLORE HERVOICE</span><h2>Where would you like to go?</h2></div></div><div className="quick-grid">
      <button className="quick-card" onClick={() => setActive('community')}><span className="quick-icon quick-green">◌</span><strong>Community</strong><small>Read and share stories</small><span className="quick-arrow">↗</span></button>
      <button className="quick-card" onClick={() => setActive('resources')}><span className="quick-icon quick-orange">✳</span><strong>Support directory</strong><small>Find trusted organizations</small><span className="quick-arrow">↗</span></button>
      <button className="quick-card" onClick={() => setActive('legal')}><span className="quick-icon quick-plum">⚖</span><strong>Human legal help</strong><small>Connect with people, not AI</small><span className="quick-arrow">↗</span></button>
    </div></section>
    <div className="dashboard-footer-note"><span>✳</span> HERVOICE is a prototype. Campaigns and support services are provided by the linked organizations.</div>
  </>;
}

function Community({ posts, loading, error, message, posting, onSubmit }: { posts: Post[]; loading: boolean; error: string; message: string; posting: boolean; onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  return <>
    <PageHeading eyebrow="COMMUNITY" title="Stories and connection" text="Stories appear immediately to signed-in community members. This hackathon prototype uses synthetic content only. Do not share real survivor experiences or identifying details." />
    <div className="community-layout"><section className="share-story-panel"><span className="panel-kicker">SHARE AT YOUR OWN PACE</span><h2>Would you like to share?</h2><p>Your story will be visible to signed-in community members as soon as you post it.</p><form onSubmit={onSubmit}><label htmlFor="story-body">Your story or supportive message</label><textarea id="story-body" name="body" required minLength={3} maxLength={2000} placeholder="Share only what feels safe for you. Please do not include names, addresses, or identifying details." /><label className="direct-share-confirm"><input type="checkbox" name="confirm_public" required /> I understand this will be posted immediately for signed-in members.</label><div className="form-under"><span>3–2,000 characters</span><button className="dashboard-primary" disabled={posting}>{posting ? 'Posting…' : 'Post story'} <span>→</span></button></div></form>{message && <p className="inline-success" role="status">{message}</p>}{error && <p className="inline-error" role="alert">{error}</p>}</section><section className="community-feed"><div className="section-title-row"><div><span className="dashboard-eyebrow">COMMUNITY VOICES</span><h2>Recent stories</h2></div></div>{loading && <p className="feed-state">Loading community stories…</p>}{error && !loading && <p className="feed-state">{error}</p>}{!loading && !error && posts.length === 0 && <p className="feed-state">No stories have been shared yet. You can be the first to post a synthetic sample.</p>}{!loading && !error && posts.map((post) => <article className="feed-post" key={post.id}><div className="feed-person"><span>{post.alias.slice(0, 1).toUpperCase()}</span><div><strong>{post.alias}</strong><small>{post.alias.startsWith('Demo ·') ? 'Sample story · Synthetic data' : 'Community member'}</small></div></div><p>“{post.body}”</p><div className="feed-tags">{(post.topics || []).map((topic) => <span key={topic}>{topic.replaceAll('_', ' ')}</span>)}</div><DiscussionThread post={post} /></article>)}</section></div>
  </>;
}

function DiscussionThread({ post }: { post: Post }) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [sending, setSending] = useState(false);
  const [comments, setComments] = useState<Comment[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [classifiedTopics, setClassifiedTopics] = useState<string[]>([]);
  const [loaded, setLoaded] = useState(false);

  async function toggleDiscussion() {
    const nextOpen = !open;
    setOpen(nextOpen);
    setError('');
    if (!nextOpen || loaded) return;
    setLoading(true);
    try {
      const response = await fetch(`${API}/api/posts/${post.id}/comments`, { credentials: 'include', cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not load replies.');
      setComments(result.comments);
      setLoaded(true);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not load replies.'); }
    finally { setLoading(false); }
  }

  async function submitComment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    setError(''); setNotice(''); setSending(true);
    try {
      const response = await fetch(`${API}/api/posts/${post.id}/comments`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'include', body: JSON.stringify({ body: form.get('body') }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not submit your reply.');
      setClassifiedTopics(result.comment.topics || []);
      setNotice('Your reply was categorized and sent for human review. It will appear in the discussion after approval.');
      formElement.reset();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not submit your reply.'); }
    finally { setSending(false); }
  }

  return <div className="discussion"><button className="discussion-toggle" onClick={toggleDiscussion} aria-expanded={open}><span>♡</span> {open ? 'Hide discussion' : `View discussion (${post.commentCount ?? 0})`} <b>{open ? '−' : '+'}</b></button><ReportAction targetType="post" targetId={post.id} />{open && <div className="discussion-panel">{loading && <p className="feed-state">Loading replies…</p>}{error && <p className="inline-error" role="alert">{error}</p>}{!loading && !error && comments.length === 0 && <p className="discussion-empty">No approved replies yet. You can leave a kind, supportive comment.</p>}{comments.map((comment) => <article className="discussion-comment" key={comment.id}><div className="comment-byline"><strong>{comment.alias}</strong><small>{comment.alias.startsWith('Demo ·') ? 'Synthetic example' : 'Community member'}</small></div><p>{comment.body}</p><div className="feed-tags">{(comment.topics || []).map((topic) => <span key={topic}>{topic.replaceAll('_', ' ')}</span>)}</div><ReportAction targetType="comment" targetId={comment.id} /></article>)}<form className="comment-form" onSubmit={submitComment}><label htmlFor={`comment-${post.id}`}>Leave a supportive reply</label><textarea id={`comment-${post.id}`} name="body" required minLength={2} maxLength={1200} placeholder="Respond with care. Avoid sharing anyone’s identifying details." /><div className="form-under"><span>AI labels are approximate topic suggestions only.</span><button className="dashboard-primary" disabled={sending}>{sending ? 'Sending…' : 'Comment'} <span>→</span></button></div></form>{notice && <p className="inline-success" role="status">{notice}{classifiedTopics.length > 0 && <> Topic labels: <strong>{classifiedTopics.map((topic) => topic.replaceAll('_', ' ')).join(', ')}</strong>.</>}</p>}</div>}</div>;
}

function ReportAction({ targetType, targetId }: { targetType: 'post' | 'comment'; targetId: string }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true); setError(''); setMessage('');
    try {
      const response = await fetch(`${API}/api/community/reports`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ targetType, targetId, reason: form.get('reason'), details: form.get('details') }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not send the report.');
      setMessage('Report sent for administrator review.'); setOpen(false);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not send the report.'); }
    finally { setBusy(false); }
  }

  return <div className="community-report-action">
    {!message && <button type="button" className="report-trigger" onClick={() => { setOpen((value) => !value); setError(''); }}>{open ? 'Cancel report' : 'Report'}</button>}
    {message && <span className="report-sent" role="status">{message}</span>}
    {open && <form className="report-form" onSubmit={submit}>
      <label>Reason<select name="reason" required defaultValue=""><option value="" disabled>Select a reason</option><option value="personal_information">Personal information</option><option value="harassment">Harassment</option><option value="unsafe_content">Unsafe content</option><option value="other">Other concern</option></select></label>
      <label>Optional details<textarea name="details" maxLength={300} placeholder="Share a brief reason for the report." /></label>
      {error && <p className="inline-error" role="alert">{error}</p>}
      <button type="submit" className="report-submit" disabled={busy}>{busy ? 'Sending…' : 'Send report'}</button>
    </form>}
  </div>;
}

function Resources() {
  return <>
    <PageHeading eyebrow="SUPPORT DIRECTORY" title="Find an organization" text="These organizations describe services on their own websites. Availability and eligibility can vary; contact them directly to confirm what is currently offered." />
    <div className="resource-grid">
      <ResourceCard category="SHELTER & MULTI-SERVICE SUPPORT" title="Ethiopia Network of Women Shelters" body="ENWS describes a network offering shelter, healthcare, counselling, legal aid, and economic empowerment support through member organizations." href="https://enwsethiopia.org/" source="ENWS official website" />
      <ResourceCard category="LEGAL AID & WOMEN’S RIGHTS" title="Ethiopian Women Lawyers’ Association" body="EWLA reports free legal aid and advocacy work for women and girls. Contact EWLA directly to ask about current eligibility and availability." href="https://ewla-et.org/" source="EWLA official website" />
      <ResourceCard category="REFUGEE & ASYLUM SEEKER SUPPORT" title="UNHCR Ethiopia: violence support" body="UNHCR Ethiopia describes referral pathways for health, psychosocial, legal, and safe-space support for refugees and asylum seekers affected by violence." href="https://help.unhcr.org/ethiopia/services/violence/" source="UNHCR Ethiopia" />
      </div>
    <p className="directory-footnote">Last reviewed: {REVIEWED_ON}. If you are in immediate danger, contact a trusted person or local emergency service directly.</p>
  </>;
}

function ResourceCard({ category, title, body, href, source }: { category: string; title: string; body: string; href: string; source: string }) {
  return <article className="resource-card"><span className="resource-card-icon">✳</span><span className="resource-category">{category}</span><h2>{title}</h2><p>{body}</p><a href={href} target="_blank" rel="noreferrer">Visit {source} ↗</a></article>;
}

type Volunteer = { id: string; displayName: string; credentialsSummary: string; focusAreas: string[]; languages: string[]; bio: string };
type Consultation = { id: string; requestedAt: string; timezone: string; platform: string; contactInfo: string; status: string; volunteerName: string; memberPseudonym: string; isVolunteerRequest: boolean };

function LegalHelp({ user }: { user: User }) {
  const [volunteers, setVolunteers] = useState<Volunteer[]>([]);
  const [consultations, setConsultations] = useState<Consultation[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [selectedVolunteerId, setSelectedVolunteerId] = useState('');

  async function loadLegalData() {
    setLoading(true); setError('');
    try {
      const [directoryResponse, consultationsResponse] = await Promise.all([
        fetch(`${API}/api/legal-help/volunteers`, { credentials: 'include', cache: 'no-store' }),
        fetch(`${API}/api/legal-help/consultations`, { credentials: 'include', cache: 'no-store' }),
      ]);
      const directory = await directoryResponse.json();
      const requests = await consultationsResponse.json();
      if (!directoryResponse.ok) throw new Error(directory.error || 'Could not load approved volunteers.');
      if (!consultationsResponse.ok) throw new Error(requests.error || 'Could not load consultation requests.');
      setVolunteers(directory.volunteers);
      setSelectedVolunteerId((current) => current || directory.volunteers[0]?.id || '');
      setConsultations(requests.consultations);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not connect to legal support.'); }
    finally { setLoading(false); }
  }

  useEffect(() => { void loadLegalData(); }, []);

  async function requestConsultation(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    const requestedLocal = String(form.get('requestedAt') || '');
    setBusy(true); setError(''); setMessage('');
    try {
      const response = await fetch(`${API}/api/legal-help/consultations`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ volunteerId: selectedVolunteerId, requestedAt: new Date(requestedLocal).toISOString(), timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, platform: form.get('platform'), contactInfo: form.get('contactInfo') }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not send your request.');
      setMessage(result.message);
      formElement.reset();
      await loadLegalData();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not send your request.'); }
    finally { setBusy(false); }
  }

  async function applyAsVolunteer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const split = (key: string) => String(form.get(key) || '').split(',').map((item) => item.trim()).filter(Boolean);
    setBusy(true); setError(''); setMessage('');
    try {
      const response = await fetch(`${API}/api/legal-help/volunteer-applications`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'include',
        body: JSON.stringify({ displayName: form.get('displayName'), credentialsSummary: form.get('credentialsSummary'), focusAreas: split('focusAreas'), languages: split('languages'), bio: form.get('bio') }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not submit your application.');
      setMessage(result.message);
      await loadLegalData();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not submit your application.'); }
    finally { setBusy(false); }
  }

  async function respondToRequest(id: string, status: 'confirmed' | 'declined') {
    setError(''); setMessage('');
    try {
      const response = await fetch(`${API}/api/legal-help/consultations/${id}/respond`, { method: 'POST', headers: { 'content-type': 'application/json' }, credentials: 'include', body: JSON.stringify({ status }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not update request.');
      setMessage(`Request ${status}.`);
      await loadLegalData();
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not update request.'); }
  }

  const selectedVolunteer = volunteers.find((item) => item.id === selectedVolunteerId);

  return <>
    <PageHeading eyebrow="HUMAN LEGAL SUPPORT" title="Talk to a person" text="Only administrator-approved legal volunteers appear here. Choose a person, propose a time, and select how you’d prefer to meet. The volunteer must confirm before it is scheduled." />
    {error && <p className="inline-error" role="alert">{error}</p>}{message && <p className="inline-success" role="status">{message}</p>}{loading && <p className="feed-state">Loading the approved volunteer directory…</p>}
    {!loading && volunteers.length === 0 && <section className="no-volunteers"><span>⚖</span><h2>No approved volunteers listed yet</h2><p>Check back later or visit the Ethiopian Women Lawyers’ Association directly for current legal aid information.</p><a href="https://ewla-et.org/" target="_blank" rel="noreferrer">Visit EWLA ↗</a></section>}
    {volunteers.length > 0 && <div className="legal-booking-layout"><section className="approved-volunteers"><div className="section-title-row"><div><span className="dashboard-eyebrow">APPROVED BY HERVOICE ADMIN</span><h2>Choose a volunteer</h2></div></div>{volunteers.map((volunteer) => <button key={volunteer.id} className={`volunteer-card ${selectedVolunteerId === volunteer.id ? 'selected' : ''}`} onClick={() => setSelectedVolunteerId(volunteer.id)}><span className="volunteer-avatar">{volunteer.displayName.slice(0, 1).toUpperCase()}</span><span className="volunteer-detail"><strong>{volunteer.displayName}</strong><small>{volunteer.credentialsSummary}</small><span className="volunteer-tags">{volunteer.focusAreas.map((area) => <i key={area}>{area}</i>)}</span><span className="volunteer-languages">Languages: {volunteer.languages.join(', ')}</span></span><span className="verified-mark" title="Approved by HERVOICE admin">✓</span></button>)}</section>
      <section className="booking-panel"><span className="panel-kicker">REQUEST A CONSULTATION</span><h2>{selectedVolunteer ? `Meet with ${selectedVolunteer.displayName}` : 'Choose a volunteer'}</h2><p>Your proposed time is not confirmed until the volunteer accepts. Do not include details about your case in this request.</p><form onSubmit={requestConsultation}><label>Date and time<input name="requestedAt" type="datetime-local" required min={getMinimumAppointmentTime()} /></label><label>Preferred meeting platform<select name="platform" required defaultValue="video_call"><option value="video_call">Video call</option><option value="phone">Phone call</option><option value="whatsapp">WhatsApp call</option></select></label><label>Contact detail for arranging the meeting<input name="contactInfo" required maxLength={160} placeholder="Email address or phone number" /></label><label className="booking-consent"><input type="checkbox" required /> I agree to share this contact detail with my selected volunteer for scheduling.</label><button className="dashboard-primary" disabled={busy || !selectedVolunteerId}>{busy ? 'Sending…' : 'Request this time'} <span>→</span></button></form><small className="booking-privacy">Contact details are visible only to you, the selected volunteer, and HERVOICE administrators. HERVOICE does not provide an in-app call or chat.</small></section></div>}
    {!user.isApprovedVolunteer && <MemberConsultations consultations={consultations.filter((item) => !item.isVolunteerRequest)} />}
    {user.volunteerStatus === 'pending' && <section className="application-status"><span className="panel-kicker">VOLUNTEER APPLICATION</span><h2>Application under review</h2><p>An administrator is reviewing the credentials you submitted. Your profile will appear to members only after approval.</p><a className="dashboard-primary" href="/lawyer">Open volunteer workspace <span>→</span></a></section>}
    {user.isApprovedVolunteer && <section className="application-status"><span className="panel-kicker">APPROVED VOLUNTEER</span><h2>Manage your volunteer work</h2><p>View and respond to consultation requests in your lawyer workspace.</p><a className="dashboard-primary" href="/lawyer">Open volunteer workspace <span>→</span></a></section>}
    {!user.isApprovedVolunteer && user.volunteerStatus !== 'pending' && <section className="volunteer-application"><span className="panel-kicker">ARE YOU A LEGAL PROFESSIONAL?</span><h2>Volunteer with HERVOICE</h2><p>Share your professional credentials for administrator review. Do not enter client or case details.</p><a className="dashboard-primary" href="/lawyer">Apply to volunteer <span>→</span></a></section>}
    <div className="legal-principles"><h2>Human support, survivor choice</h2><ul><li>HERVOICE AI does not provide legal consultations or advice.</li><li>A consultation request is shared only with the chosen volunteer and remains pending until they confirm.</li><li>Do not include case details in scheduling forms. Use synthetic data for this hackathon prototype.</li></ul></div>
  </>;
}

function VolunteerRequests({ consultations, onRespond }: { consultations: Consultation[]; onRespond: (id: string, status: 'confirmed' | 'declined') => void }) {
  return <section className="volunteer-requests"><div className="section-title-row"><div><span className="dashboard-eyebrow">VOLUNTEER SCHEDULE</span><h2>Consultation requests</h2></div></div>{consultations.length === 0 && <p className="feed-state">No consultation requests yet.</p>}{consultations.map((request) => <article className="consultation-card" key={request.id}><div><span className={`consultation-status status-${request.status}`}>{request.status}</span><h3>Request from {request.memberPseudonym}</h3><p>{formatAppointment(request.requestedAt, request.timezone)} · {request.platform.replaceAll('_', ' ')}</p><p>Contact: {request.contactInfo}</p></div>{request.status === 'pending' && <div className="consultation-actions"><button onClick={() => onRespond(request.id, 'confirmed')}>Confirm</button><button onClick={() => onRespond(request.id, 'declined')}>Decline</button></div>}</article>)}</section>;
}

function MemberConsultations({ consultations }: { consultations: Consultation[] }) {
  return <section className="volunteer-requests"><div className="section-title-row"><div><span className="dashboard-eyebrow">YOUR SCHEDULE</span><h2>Consultation requests</h2></div></div>{consultations.length === 0 && <p className="feed-state">You don’t have any consultation requests yet.</p>}{consultations.map((request) => <article className="consultation-card" key={request.id}><div><span className={`consultation-status status-${request.status}`}>{request.status}</span><h3>{request.volunteerName}</h3><p>{formatAppointment(request.requestedAt, request.timezone)} · {request.platform.replaceAll('_', ' ')}</p>{request.status === 'pending' && <p>Waiting for the volunteer to confirm the proposed time.</p>}{request.status === 'confirmed' && <p>Confirmed. The volunteer will arrange the meeting using the contact detail you provided.</p>}</div></article>)}</section>;
}

function getMinimumAppointmentTime() {
  const date = new Date(Date.now() + 30 * 60 * 1000);
  const localDate = new Date(date.getTime() - date.getTimezoneOffset() * 60000);
  return localDate.toISOString().slice(0, 16);
}

function formatAppointment(instant: string, timezone: string) {
  try { return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: timezone }).format(new Date(instant)); }
  catch { return new Date(instant).toLocaleString(); }
}

function VolunteerAdmin() {
  const [applications, setApplications] = useState<Array<{ id: string; displayName: string; credentialsSummary: string; focusAreas: string[]; languages: string[]; bio: string }>>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busyId, setBusyId] = useState('');

  async function loadApplications() {
    setLoading(true); setError('');
    try {
      const response = await fetch(`${API}/api/admin/volunteer-applications`, { credentials: 'include', cache: 'no-store' });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not load volunteer applications.');
      setApplications(result.applications);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not load applications.'); }
    finally { setLoading(false); }
  }

  useEffect(() => { void loadApplications(); }, []);

  async function review(id: string, status: 'approved' | 'rejected') {
    setBusyId(id); setError(''); setMessage('');
    try {
      const response = await fetch(`${API}/api/admin/volunteer-applications/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, credentials: 'include', body: JSON.stringify({ status }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || 'Could not update application.');
      setMessage(`Application ${status}.`);
      setApplications((current) => current.filter((item) => item.id !== id));
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Could not update application.'); }
    finally { setBusyId(''); }
  }

  return <><PageHeading eyebrow="ADMINISTRATION" title="Volunteer approvals" text="Review professional credentials before a volunteer profile becomes visible to members. Verify credentials independently before approving." />{error && <p className="inline-error" role="alert">{error}</p>}{message && <p className="inline-success" role="status">{message}</p>}{loading && <p className="feed-state">Loading applications…</p>}{!loading && applications.length === 0 && <p className="feed-state">No volunteer applications are waiting for review.</p>}{applications.map((application) => <article className="admin-application" key={application.id}><div className="admin-app-header"><span className="volunteer-avatar">{application.displayName.slice(0, 1).toUpperCase()}</span><div><h2>{application.displayName}</h2><span>Application submitted for review</span></div></div><p><strong>Credentials:</strong> {application.credentialsSummary}</p><p><strong>Focus areas:</strong> {application.focusAreas.join(', ')}</p><p><strong>Languages:</strong> {application.languages.join(', ')}</p>{application.bio && <p>{application.bio}</p>}<div className="admin-review-actions"><button disabled={busyId === application.id} onClick={() => review(application.id, 'approved')}>Approve volunteer</button><button disabled={busyId === application.id} onClick={() => review(application.id, 'rejected')}>Reject</button></div></article>)}</>;
}

function Campaigns() {
  return <>
    <PageHeading eyebrow="CAMPAIGNS & UPDATES" title="Information and collective action" text="Campaign links take you to their organizers. Check the source for current status, details, and participation requirements." />
    <section className="campaign-feature"><div className="campaign-stamp">#ትሰማ<br />TISEMA</div><div><span className="campaign-label">FEATURED PETITION · SOURCE REVIEWED {REVIEWED_ON.toUpperCase()}</span><h2>Violence against women and girls as a national crisis</h2><p>Tisema Ethiopia’s campaign calls for a coordinated national response to violence against women and girls, including femicide and sexual violence, and invites people to sign its petition.</p><a className="dashboard-primary" href="https://www.tisemaethiopia.com/demand" target="_blank" rel="noreferrer">Read the demand &amp; take action ↗</a></div></section>
    <div className="campaign-updates"><h2>Current information</h2><article><span>NEWA · PROJECT PERIOD 2025–2029</span><h3>Improving legal and service response to SGBV</h3><p>NEWA lists a national project focused on survivor-centred services and institutional response in conflict-affected areas, with UN Women as partner.</p><a href="https://newaethiopia.org/programs/ongoing-projects/" target="_blank" rel="noreferrer">Open NEWA’s ongoing projects ↗</a></article><article><span>NEWA · PROJECT PERIOD THROUGH DECEMBER 2026</span><h3>Women’s political inclusion and safety</h3><p>NEWA lists work to advance women’s participation and address violence against women in politics during the 2026 electoral cycle.</p><a href="https://newaethiopia.org/programs/ongoing-projects/" target="_blank" rel="noreferrer">Open NEWA’s ongoing projects ↗</a></article></div>
  </>;
}

function Safety() {
  return <>
    <PageHeading eyebrow="PRIVACY & SAFETY" title="Your safety comes first" text="A few important limits to know while using this prototype." />
    <div className="safety-grid"><article><span>01</span><h2>Use a pseudonym</h2><p>Your email is stored for sign-in and is not shown on community posts. Do not use identifying details in your story.</p></article><article><span>02</span><h2>Stories post immediately</h2><p>Stories are visible to signed-in members as soon as they are posted. Comments are held for review before they appear.</p></article><article><span>03</span><h2>External links leave HERVOICE</h2><p>Campaign and service links open sites operated by other organizations. Check their privacy and safety information.</p></article><article><span>04</span><h2>No emergency response</h2><p>This prototype is not monitored for emergencies and cannot guarantee anonymity, confidentiality, or secure evidence storage.</p></article></div>
  </>;
}

function PageHeading({ eyebrow, title, text }: { eyebrow: string; title: string; text: string }) {
  return <section className="page-heading"><span className="dashboard-eyebrow">{eyebrow}</span><h1>{title}</h1><p>{text}</p></section>;
}
