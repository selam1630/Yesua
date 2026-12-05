import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import pg from 'pg';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import helmet from 'helmet';
import { rateLimit } from 'express-rate-limit';

const app = express();
const port = Number(process.env.PORT || 4000);
const aiUrl = process.env.AI_SERVICE_URL || 'http://localhost:8000';
const jwtSecret = process.env.AUTH_JWT_SECRET;
const tokenCookie = 'hervoice_session';
const adminUserIds = new Set((process.env.ADMIN_USER_IDS || '').split(',').map((id) => id.trim()).filter(Boolean));
const allowedOrigins = new Set((process.env.FRONTEND_ORIGIN || 'http://localhost:3000')
  .split(',')
  .map((origin) => origin.trim())
  .filter(Boolean));
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_URL ? { rejectUnauthorized: true } : undefined,
  connectionTimeoutMillis: 10000,
});

app.use(helmet());
app.use(cors({ origin: (origin, callback) => callback(null, !origin || allowedOrigins.has(origin)), credentials: true }));
app.use(express.json({ limit: '20kb' }));

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 10, standardHeaders: 'draft-7', legacyHeaders: false });
const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'strict',
  path: '/api',
  maxAge: 60 * 60 * 1000,
};

function issueSession(res, user) {
  const token = jwt.sign({ pseudonym: user.pseudonym }, jwtSecret, {
    subject: user.id,
    issuer: 'hervoice-api',
    audience: 'hervoice-web',
    expiresIn: '1h',
  });
  res.cookie(tokenCookie, token, cookieOptions);
}

function readSession(req) {
  const cookieHeader = req.headers.cookie || '';
  const token = cookieHeader.split(';').map((part) => part.trim()).find((part) => part.startsWith(`${tokenCookie}=`))?.slice(tokenCookie.length + 1);
  if (!token || !jwtSecret) return null;
  try {
    return jwt.verify(decodeURIComponent(token), jwtSecret, { issuer: 'hervoice-api', audience: 'hervoice-web' });
  } catch {
    return null;
  }
}

function requireAuth(req, res, next) {
  const session = readSession(req);
  if (!session) return res.status(401).json({ error: 'Please sign in to continue.' });
  req.user = { id: session.sub, pseudonym: session.pseudonym };
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user || !adminUserIds.has(req.user.id)) return res.status(403).json({ error: 'Administrator access required.' });
  next();
}

app.get('/health', async (_req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', database: 'connected' });
  } catch (error) {
    console.error('Database health check failed:', error.code || error.name || 'unknown error');
    res.status(503).json({ status: 'unavailable', database: 'disconnected' });
  }
});

app.post('/api/auth/register', authLimiter, async (req, res) => {
  if (!jwtSecret || jwtSecret.length < 32) return res.status(503).json({ error: 'Authentication is not configured. Set AUTH_JWT_SECRET to a random value of at least 32 characters.' });
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  const pseudonym = typeof req.body?.pseudonym === 'string' ? req.body.pseudonym.trim().slice(0, 32) : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return res.status(400).json({ error: 'Enter a valid email address.' });
  if (password.length < 12 || password.length > 128) return res.status(400).json({ error: 'Password must be between 12 and 128 characters.' });
  if (pseudonym.length < 2) return res.status(400).json({ error: 'Choose a pseudonym between 2 and 32 characters.' });
  try {
    const passwordHash = await bcrypt.hash(password, 12);
    const result = await pool.query(
      'INSERT INTO users (email, password_hash, pseudonym) VALUES ($1, $2, $3) RETURNING id, pseudonym',
      [email, passwordHash, pseudonym],
    );
    issueSession(res, result.rows[0]);
    return res.status(201).json({ user: result.rows[0] });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'An account with that email already exists.' });
    console.error('Registration failed:', error.code || error.name);
    return res.status(503).json({ error: 'Could not create the account. Confirm the Neon schema has been applied.' });
  }
});

app.post('/api/auth/login', authLimiter, async (req, res) => {
  if (!jwtSecret || jwtSecret.length < 32) return res.status(503).json({ error: 'Authentication is not configured.' });
  const email = typeof req.body?.email === 'string' ? req.body.email.trim().toLowerCase() : '';
  const password = typeof req.body?.password === 'string' ? req.body.password : '';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 || password.length > 128) return res.status(400).json({ error: 'Enter a valid email and password.' });
  try {
    const result = await pool.query('SELECT id, email, password_hash, pseudonym FROM users WHERE email = $1', [email]);
    const user = result.rows[0];
    if (!user || !(await bcrypt.compare(password, user.password_hash))) return res.status(401).json({ error: 'Email or password is incorrect.' });
    issueSession(res, user);
    return res.json({ user: { id: user.id, pseudonym: user.pseudonym } });
  } catch (error) {
    console.error('Login failed:', error.code || error.name);
    return res.status(503).json({ error: 'Sign-in is temporarily unavailable.' });
  }
});

app.get('/api/auth/me', requireAuth, async (req, res) => {
  try {
    const result = await pool.query("SELECT status FROM volunteer_profiles WHERE user_id = $1", [req.user.id]);
    const volunteerStatus = result.rows[0]?.status || null;
    res.json({ user: { ...req.user, isAdmin: adminUserIds.has(req.user.id), isApprovedVolunteer: volunteerStatus === 'approved', volunteerStatus } });
  } catch (error) {
    console.error('Account details failed:', error.code || error.name || 'unknown error');
    res.status(503).json({ error: 'Account details are temporarily unavailable.' });
  }
});
app.post('/api/auth/logout', (_req, res) => res.clearCookie(tokenCookie, { ...cookieOptions, maxAge: undefined }).json({ status: 'signed-out' }));

app.get('/api/private/profile', requireAuth, (req, res) => res.json({ user: req.user }));

app.get('/api/posts', requireAuth, async (_req, res) => {
  try {
    const result = await pool.query(
      "SELECT p.id, p.pseudonym AS alias, p.body, p.topics, p.created_at AS \"createdAt\", (SELECT count(*) FROM community_comments c WHERE c.post_id = p.id AND c.moderation_status = 'published') AS \"commentCount\" FROM community_posts p WHERE p.moderation_status = 'published' ORDER BY p.created_at DESC LIMIT 50",
    );
    res.json({ posts: result.rows });
  } catch {
    res.status(503).json({ error: 'Community posts are temporarily unavailable.' });
  }
});

app.get('/api/posts/:postId/comments', requireAuth, async (req, res) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.params.postId)) return res.status(404).json({ error: 'Story not found.' });
  try {
    const result = await pool.query(
      "SELECT c.id, c.pseudonym AS alias, c.body, c.topics, c.created_at AS \"createdAt\" FROM community_comments c JOIN community_posts p ON p.id = c.post_id WHERE c.post_id = $1 AND c.moderation_status = 'published' AND p.moderation_status = 'published' ORDER BY c.created_at ASC LIMIT 100",
      [req.params.postId],
    );
    res.json({ comments: result.rows });
  } catch {
    res.status(503).json({ error: 'Discussion is temporarily unavailable.' });
  }
});

app.post('/api/posts/:postId/comments', requireAuth, async (req, res) => {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(req.params.postId)) return res.status(404).json({ error: 'Story not found.' });
  const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
  if (body.length < 2 || body.length > 1200) return res.status(400).json({ error: 'Comment must be between 2 and 1200 characters.' });
  try {
    const post = await pool.query("SELECT id FROM community_posts WHERE id = $1 AND moderation_status = 'published'", [req.params.postId]);
    if (!post.rowCount) return res.status(404).json({ error: 'Story not found or not available.' });
    let topics = ['general'];
    try {
      const response = await fetch(`${aiUrl}/classify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: body }) });
      if (response.ok) topics = (await response.json()).topics;
    } catch { /* Classification is optional; do not block a supportive reply. */ }
    const result = await pool.query(
      "INSERT INTO community_comments (post_id, pseudonym, body, topics, moderation_status) VALUES ($1, $2, $3, $4, 'pending') RETURNING id, pseudonym AS alias, body, topics, created_at AS \"createdAt\"",
      [req.params.postId, req.user.pseudonym, body, topics],
    );
    res.status(201).json({ comment: result.rows[0], moderationStatus: 'pending', disclaimer: 'Topic labels are approximate and are not advice.' });
  } catch (error) {
    console.error('Comment submission failed:', error.code || error.name || 'unknown error');
    res.status(503).json({ error: 'Could not submit your comment. Please try again later.' });
  }
});

app.post('/api/posts', requireAuth, async (req, res) => {
  const body = typeof req.body?.body === 'string' ? req.body.body.trim() : '';
  if (body.length < 3 || body.length > 2000) return res.status(400).json({ error: 'Post must be between 3 and 2000 characters.' });
  let topics = ['unclassified'];
  try {
    const response = await fetch(`${aiUrl}/classify`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ text: body }) });
    if (response.ok) topics = (await response.json()).topics;
  } catch { /* Topic labels are optional; never block posting on AI availability. */ }
  try {
    const result = await pool.query(
      "INSERT INTO community_posts (pseudonym, body, topics, moderation_status) VALUES ($1, $2, $3, 'published') RETURNING id, pseudonym AS alias, body, topics, created_at AS \"createdAt\"",
      [req.user.pseudonym, body, topics],
    );
    res.status(201).json({ post: result.rows[0], moderationStatus: 'published' });
  } catch {
    res.status(503).json({ error: 'Could not save the post. Check the database connection and schema.' });
  }
});

app.post('/api/legal-help-requests', (req, res) => {
  const preferredContact = typeof req.body?.preferredContact === 'string' ? req.body.preferredContact.trim() : '';
  if (preferredContact.length < 3 || preferredContact.length > 160) return res.status(400).json({ error: 'Add a contact method (up to 160 characters).' });
  // Demo-only: do not persist contact details until authentication, access controls, and retention are implemented.
  res.status(202).json({ status: 'received-demo-only', message: 'This demo does not contact a volunteer. In the real service, a verified human volunteer would follow up.' });
});

app.get('/api/legal-help/volunteers', requireAuth, async (_req, res) => {
  try {
    const result = await pool.query("SELECT id, display_name AS \"displayName\", credentials_summary AS \"credentialsSummary\", focus_areas AS \"focusAreas\", languages, bio FROM volunteer_profiles WHERE status = 'approved' ORDER BY display_name");
    res.json({ volunteers: result.rows });
  } catch (error) {
    console.error('Volunteer directory failed:', error.code || error.name || 'unknown error');
    res.status(503).json({ error: 'The volunteer directory is temporarily unavailable.' });
  }
});

app.post('/api/legal-help/volunteer-applications', requireAuth, async (req, res) => {
  const displayName = typeof req.body?.displayName === 'string' ? req.body.displayName.trim().slice(0, 80) : '';
  const credentialsSummary = typeof req.body?.credentialsSummary === 'string' ? req.body.credentialsSummary.trim().slice(0, 500) : '';
  const bio = typeof req.body?.bio === 'string' ? req.body.bio.trim().slice(0, 1000) : '';
  const focusAreas = Array.isArray(req.body?.focusAreas) ? req.body.focusAreas.filter((item) => typeof item === 'string').map((item) => item.trim().slice(0, 60)).filter(Boolean).slice(0, 8) : [];
  const languages = Array.isArray(req.body?.languages) ? req.body.languages.filter((item) => typeof item === 'string').map((item) => item.trim().slice(0, 40)).filter(Boolean).slice(0, 8) : [];
  if (displayName.length < 2 || credentialsSummary.length < 5 || focusAreas.length === 0 || languages.length === 0) return res.status(400).json({ error: 'Add your display name, professional credentials, at least one focus area, and language.' });
  try {
    const result = await pool.query(
      `INSERT INTO volunteer_profiles (user_id, display_name, credentials_summary, focus_areas, languages, bio, status)
       VALUES ($1, $2, $3, $4, $5, $6, 'pending')
       ON CONFLICT (user_id) DO UPDATE SET display_name = EXCLUDED.display_name, credentials_summary = EXCLUDED.credentials_summary, focus_areas = EXCLUDED.focus_areas, languages = EXCLUDED.languages, bio = EXCLUDED.bio, status = 'pending', updated_at = now()
       WHERE volunteer_profiles.status <> 'approved'
       RETURNING id, status`,
      [req.user.id, displayName, credentialsSummary, focusAreas, languages, bio],
    );
    if (!result.rowCount) return res.status(409).json({ error: 'Your volunteer profile is already approved. Contact an administrator to update it.' });
    res.status(202).json({ application: result.rows[0], message: 'Application sent for administrator review.' });
  } catch (error) {
    console.error('Volunteer application failed:', error.code || error.name || 'unknown error');
    res.status(503).json({ error: 'Could not submit your application.' });
  }
});

app.get('/api/legal-help/consultations', requireAuth, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT r.id, r.requested_at AS \"requestedAt\", r.timezone, r.platform, r.contact_info AS \"contactInfo\", r.status, r.created_at AS \"createdAt\",
              v.display_name AS \"volunteerName\", seeker.pseudonym AS \"memberPseudonym\", v.user_id AS \"volunteerUserId\"
       FROM consultation_requests r
       JOIN volunteer_profiles v ON v.id = r.volunteer_id
       JOIN users seeker ON seeker.id = r.seeker_id
       WHERE r.seeker_id = $1 OR v.user_id = $1
       ORDER BY r.requested_at DESC LIMIT 50`,
      [req.user.id],
    );
    res.json({ consultations: result.rows.map(({ volunteerUserId, ...row }) => ({ ...row, isVolunteerRequest: volunteerUserId === req.user.id })) });
  } catch (error) {
    console.error('Consultation list failed:', error.code || error.name || 'unknown error');
    res.status(503).json({ error: 'Consultation requests are temporarily unavailable.' });
  }
});

app.post('/api/legal-help/consultations', requireAuth, async (req, res) => {
  const volunteerId = typeof req.body?.volunteerId === 'string' ? req.body.volunteerId : '';
  const requestedAt = new Date(req.body?.requestedAt);
  const timezone = typeof req.body?.timezone === 'string' ? req.body.timezone.trim() : '';
  const platform = typeof req.body?.platform === 'string' ? req.body.platform : '';
  const contactInfo = typeof req.body?.contactInfo === 'string' ? req.body.contactInfo.trim().slice(0, 160) : '';
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(volunteerId)) return res.status(400).json({ error: 'Choose an approved volunteer.' });
  if (Number.isNaN(requestedAt.valueOf()) || requestedAt.valueOf() < Date.now() + 30 * 60 * 1000 || requestedAt.valueOf() > Date.now() + 90 * 24 * 60 * 60 * 1000) return res.status(400).json({ error: 'Choose a time at least 30 minutes from now and within the next 90 days.' });
  try { new Intl.DateTimeFormat('en', { timeZone: timezone }); } catch { return res.status(400).json({ error: 'Choose a valid time zone.' }); }
  if (!['phone', 'whatsapp', 'video_call'].includes(platform)) return res.status(400).json({ error: 'Choose phone, WhatsApp, or video call.' });
  if (contactInfo.length < 3) return res.status(400).json({ error: 'Add a phone number or email so the volunteer can arrange the selected platform.' });
  try {
    const result = await pool.query(
      `INSERT INTO consultation_requests (seeker_id, volunteer_id, requested_at, timezone, platform, contact_info)
       SELECT $1, id, $3, $4, $5, $6 FROM volunteer_profiles WHERE id = $2 AND status = 'approved'
       RETURNING id, requested_at AS \"requestedAt\", timezone, platform, status`,
      [req.user.id, volunteerId, requestedAt.toISOString(), timezone, platform, contactInfo],
    );
    if (!result.rowCount) return res.status(404).json({ error: 'That volunteer is no longer available in the directory.' });
    res.status(201).json({ consultation: result.rows[0], message: 'Your proposed time was sent to the volunteer. It is not confirmed until they accept it.' });
  } catch (error) {
    console.error('Consultation request failed:', error.code || error.name || 'unknown error');
    res.status(503).json({ error: 'Could not send the consultation request.' });
  }
});

app.post('/api/legal-help/consultations/:consultationId/respond', requireAuth, async (req, res) => {
  const status = req.body?.status;
  if (!['confirmed', 'declined'].includes(status)) return res.status(400).json({ error: 'Choose confirm or decline.' });
  try {
    const result = await pool.query(
      `UPDATE consultation_requests r SET status = $1, updated_at = now()
       FROM volunteer_profiles v WHERE r.volunteer_id = v.id AND r.id = $2 AND v.user_id = $3 AND v.status = 'approved' AND r.status = 'pending'
       RETURNING r.id, r.status`,
      [status, req.params.consultationId, req.user.id],
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Pending request not found.' });
    res.json({ consultation: result.rows[0] });
  } catch (error) {
    console.error('Consultation response failed:', error.code || error.name || 'unknown error');
    res.status(503).json({ error: 'Could not update the request.' });
  }
});

app.get('/api/admin/volunteer-applications', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const result = await pool.query("SELECT id, user_id AS \"userId\", display_name AS \"displayName\", credentials_summary AS \"credentialsSummary\", focus_areas AS \"focusAreas\", languages, bio, created_at AS \"createdAt\" FROM volunteer_profiles WHERE status = 'pending' ORDER BY created_at ASC");
    res.json({ applications: result.rows });
  } catch (error) {
    console.error('Admin volunteer list failed:', error.code || error.name || 'unknown error');
    res.status(503).json({ error: 'Volunteer applications are unavailable.' });
  }
});

app.patch('/api/admin/volunteer-applications/:applicationId', requireAuth, requireAdmin, async (req, res) => {
  const status = req.body?.status;
  if (!['approved', 'rejected'].includes(status)) return res.status(400).json({ error: 'Choose approve or reject.' });
  try {
    const result = await pool.query("UPDATE volunteer_profiles SET status = $1, reviewed_at = now(), updated_at = now() WHERE id = $2 AND status = 'pending' RETURNING id, status", [status, req.params.applicationId]);
    if (!result.rowCount) return res.status(404).json({ error: 'Pending application not found.' });
    res.json({ application: result.rows[0] });
  } catch (error) {
    console.error('Volunteer review failed:', error.code || error.name || 'unknown error');
    res.status(503).json({ error: 'Could not review the application.' });
  }
});

app.use((_req, res) => res.status(404).json({ error: 'Not found' }));

async function start() {
  try {
    await pool.query(`
      CREATE TABLE IF NOT EXISTS users (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        email TEXT NOT NULL UNIQUE,
        password_hash TEXT NOT NULL,
        pseudonym TEXT NOT NULL CHECK (char_length(pseudonym) BETWEEN 2 AND 32),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS community_posts (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        pseudonym TEXT NOT NULL CHECK (char_length(pseudonym) <= 32),
        body TEXT NOT NULL CHECK (char_length(body) BETWEEN 3 AND 2000),
        topics TEXT[] NOT NULL DEFAULT '{}',
        moderation_status TEXT NOT NULL DEFAULT 'pending' CHECK (moderation_status IN ('pending', 'published', 'hidden')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS community_comments (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        post_id UUID NOT NULL REFERENCES community_posts(id) ON DELETE CASCADE,
        pseudonym TEXT NOT NULL CHECK (char_length(pseudonym) <= 32),
        body TEXT NOT NULL CHECK (char_length(body) BETWEEN 2 AND 1200),
        topics TEXT[] NOT NULL DEFAULT '{}',
        moderation_status TEXT NOT NULL DEFAULT 'pending' CHECK (moderation_status IN ('pending', 'published', 'hidden')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS volunteer_profiles (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id UUID NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
        display_name TEXT NOT NULL CHECK (char_length(display_name) BETWEEN 2 AND 80),
        credentials_summary TEXT NOT NULL CHECK (char_length(credentials_summary) BETWEEN 5 AND 500),
        focus_areas TEXT[] NOT NULL DEFAULT '{}',
        languages TEXT[] NOT NULL DEFAULT '{}',
        bio TEXT NOT NULL DEFAULT '',
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
        reviewed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS consultation_requests (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        seeker_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        volunteer_id UUID NOT NULL REFERENCES volunteer_profiles(id) ON DELETE CASCADE,
        requested_at TIMESTAMPTZ NOT NULL,
        timezone TEXT NOT NULL,
        platform TEXT NOT NULL CHECK (platform IN ('phone', 'whatsapp', 'video_call')),
        contact_info TEXT NOT NULL CHECK (char_length(contact_info) BETWEEN 3 AND 160),
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'confirmed', 'declined', 'cancelled')),
        created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    const demoPosts = [
      ['10000000-0000-4000-8000-000000000001', 'Demo · Sunrise', 'Sample story: I was unsure where to look for support. Reading about trusted organizations helped me understand a few options.', ['resources', 'community']],
      ['10000000-0000-4000-8000-000000000002', 'Demo · BlueSky', 'Sample story: It helped to learn that I can choose when and how much I share with someone I trust.', ['emotional_support', 'community']],
    ];
    for (const [id, pseudonym, body, topics] of demoPosts) {
      await pool.query("INSERT INTO community_posts (id, pseudonym, body, topics, moderation_status) VALUES ($1, $2, $3, $4, 'published') ON CONFLICT (id) DO NOTHING", [id, pseudonym, body, topics]);
    }
    const demoComments = [
      ['20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001', 'Demo · Hope', 'Sample reply: You deserve support, and you can take this at your own pace.', ['emotional_support']],
      ['20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000001', 'Demo · Cedar', 'Sample reply: Would it help to look at the support directory together?', ['resources']],
      ['20000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000002', 'Demo · River', 'Sample reply: You get to decide what feels right for you.', ['emotional_support']],
    ];
    for (const [id, postId, pseudonym, body, topics] of demoComments) {
      await pool.query("INSERT INTO community_comments (id, post_id, pseudonym, body, topics, moderation_status) VALUES ($1, $2, $3, $4, $5, 'published') ON CONFLICT (id) DO NOTHING", [id, postId, pseudonym, body, topics]);
    }
    console.log('Authentication and community tables are ready.');
  } catch (error) {
    console.error('Could not initialize authentication table:', error.code || error.name || 'unknown error');
  }
  app.listen(port, () => console.log(`HERVOICE API listening on ${port}`));
}

start();
