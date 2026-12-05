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
const adminEmails = new Set((process.env.ADMIN_EMAILS || '').split(',').map((email) => email.trim().toLowerCase()).filter(Boolean));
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

const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  handler: (_req, res) => res.status(429).json({ error: 'Too many sign-in attempts. Please wait a few minutes and try again.' }),
});
const cookieOptions = {
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'strict',
  path: '/api',
  maxAge: 60 * 60 * 1000,
};

function issueSession(res, user) {
  const token = jwt.sign({ pseudonym: user.pseudonym, isAdmin: isAdmin(user) }, jwtSecret, {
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
  req.user = { id: session.sub, pseudonym: session.pseudonym, isAdmin: session.isAdmin === true };
  next();
}

function requireAdmin(req, res, next) {
  if (!req.user?.isAdmin) return res.status(403).json({ error: 'Administrator access required.' });
  next();
}

function isAdmin(user) {
  return adminUserIds.has(user.id) || (typeof user.email === 'string' && adminEmails.has(user.email.toLowerCase()));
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
    const newUser = { ...result.rows[0], email };
    issueSession(res, newUser);
    return res.status(201).json({ user: { ...result.rows[0], isAdmin: isAdmin(newUser) } });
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
    const volunteerResult = await pool.query('SELECT status FROM volunteer_profiles WHERE user_id = $1', [user.id]);
    const volunteerStatus = volunteerResult.rows[0]?.status || null;
    issueSession(res, user);
    return res.json({ user: { id: user.id, pseudonym: user.pseudonym, isAdmin: isAdmin(user), volunteerStatus } });
  } catch (error) {
    console.error('Login failed:', error.code || error.name);
    return res.status(503).json({ error: 'Sign-in is temporarily unavailable.' });
  }
});

app.get('/api/auth/me', requireAuth, async (req, res) => {
  try {
    const result = await pool.query("SELECT status FROM volunteer_profiles WHERE user_id = $1", [req.user.id]);
    const volunteerStatus = result.rows[0]?.status || null;
    res.json({ user: { id: req.user.id, pseudonym: req.user.pseudonym, isAdmin: req.user.isAdmin, isApprovedVolunteer: volunteerStatus === 'approved', volunteerStatus } });
  } catch (error) {
    console.error('Account details failed:', error.code || error.name || 'unknown error');
    res.status(503).json({ error: 'Account details are temporarily unavailable.' });
  }
});
app.post('/api/auth/logout', (_req, res) => res.clearCookie(tokenCookie, { ...cookieOptions, maxAge: undefined }).json({ status: 'signed-out' }));

const evidenceUpload = express.raw({ type: 'application/octet-stream', limit: '3mb' });
const maxEvidenceFiles = 5;
const allowedEvidenceTypes = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']);

function isAllowedEvidence(buffer, mimeType) {
  if (!Buffer.isBuffer(buffer) || !allowedEvidenceTypes.has(mimeType)) return false;
  if (mimeType === 'application/pdf') return buffer.subarray(0, 5).toString() === '%PDF-';
  if (mimeType === 'image/jpeg') return buffer.length > 3 && buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  if (mimeType === 'image/png') return buffer.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
  return mimeType === 'image/webp' && buffer.length > 12 && buffer.subarray(0, 4).toString() === 'RIFF' && buffer.subarray(8, 12).toString() === 'WEBP';
}

app.post('/api/violence-reports', requireAuth, async (req, res) => {
  const narrative = typeof req.body?.narrative === 'string' ? req.body.narrative.trim() : '';
  const publicationConsent = req.body?.publicationConsent === true;
  if (narrative.length < 20 || narrative.length > 5000) return res.status(400).json({ error: 'Please provide between 20 and 5000 characters of information.' });
  try {
    const result = await pool.query(
      "INSERT INTO violence_reports (reporter_user_id, narrative, publication_consent) VALUES ($1, $2, $3) RETURNING id, status, created_at AS \"createdAt\"",
      [req.user.id, narrative, publicationConsent],
    );
    res.status(201).json({ report: result.rows[0], message: 'Your report was sent privately to the HERVOICE administrators.' });
  } catch (error) {
    console.error('Violence report submission failed:', error.code || error.name || 'unknown error');
    res.status(503).json({ error: 'Could not submit the report.' });
  }
});

app.get('/api/violence-reports', requireAuth, async (req, res) => {
  try {
    const result = await pool.query(
      `SELECT r.id, r.status, r.created_at AS \"createdAt\", r.review_note AS \"reviewNote\", r.published_post_id AS \"publishedPostId\",
              (SELECT count(*) FROM violence_report_evidence e WHERE e.report_id = r.id)::int AS \"evidenceCount\"
       FROM violence_reports r WHERE r.reporter_user_id = $1 ORDER BY r.created_at DESC LIMIT 50`,
      [req.user.id],
    );
    res.json({ reports: result.rows });
  } catch (error) {
    console.error('Violence report status lookup failed:', error.code || error.name || 'unknown error');
    res.status(503).json({ error: 'Could not load your report statuses.' });
  }
});

app.post('/api/violence-reports/:reportId/evidence', requireAuth, evidenceUpload, async (req, res) => {
  const file = req.body;
  const mimeType = typeof req.headers['x-evidence-type'] === 'string' ? req.headers['x-evidence-type'].toLowerCase() : '';
  let fileName = typeof req.headers['x-evidence-name'] === 'string' ? req.headers['x-evidence-name'] : 'evidence';
  try { fileName = decodeURIComponent(fileName); } catch { return res.status(400).json({ error: 'Invalid file name.' }); }
  fileName = fileName.replace(/[\\/\x00-\x1f\x7f]/g, '_').slice(0, 120) || 'evidence';
  if (!isAllowedEvidence(file, mimeType)) return res.status(400).json({ error: 'Use a PDF, JPEG, PNG, or WebP evidence file (up to 3 MB each).' });
  try {
    const report = await pool.query("SELECT id FROM violence_reports WHERE id = $1 AND reporter_user_id = $2 AND status = 'pending'", [req.params.reportId, req.user.id]);
    if (!report.rowCount) return res.status(404).json({ error: 'Open report not found.' });
    const count = await pool.query('SELECT count(*)::int AS count FROM violence_report_evidence WHERE report_id = $1', [req.params.reportId]);
    if (count.rows[0].count >= maxEvidenceFiles) return res.status(400).json({ error: `A report can include up to ${maxEvidenceFiles} files.` });
    const result = await pool.query(
      'INSERT INTO violence_report_evidence (report_id, file_name, mime_type, file_data) VALUES ($1, $2, $3, $4) RETURNING id, file_name AS \"fileName\", mime_type AS \"mimeType\", octet_length(file_data)::int AS \"sizeBytes\"',
      [req.params.reportId, fileName, mimeType, file],
    );
    res.status(201).json({ evidence: result.rows[0] });
  } catch (error) {
    console.error('Evidence upload failed:', error.code || error.name || 'unknown error');
    res.status(503).json({ error: 'Could not store the evidence file.' });
  }
});

app.post('/api/violence-reports/:reportId/follow-up', requireAuth, async (req, res) => {
  const followUp = typeof req.body?.narrative === 'string' ? req.body.narrative.trim() : '';
  if (followUp.length < 10 || followUp.length > 3000) return res.status(400).json({ error: 'Please provide between 10 and 3000 characters.' });
  try {
    const result = await pool.query(
      "UPDATE violence_reports SET narrative = left(narrative || E'\\n\\nAdditional information from reporter:\\n' || $1, 8000), status = 'pending', review_note = NULL, reviewed_at = NULL, reviewed_by = NULL WHERE id = $2 AND reporter_user_id = $3 AND status = 'needs_info' RETURNING id, status",
      [followUp, req.params.reportId, req.user.id],
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Report awaiting more information not found.' });
    res.json({ report: result.rows[0], message: 'Additional information sent for private review.' });
  } catch (error) {
    console.error('Report follow-up failed:', error.code || error.name || 'unknown error');
    res.status(503).json({ error: 'Could not submit additional information.' });
  }
});

app.get('/api/admin/violence-reports', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const result = await pool.query(
      `SELECT r.id, r.narrative, r.publication_consent AS \"publicationConsent\", r.status, r.created_at AS \"createdAt\",
              reporter.pseudonym AS \"reporterPseudonym\",
              COALESCE((SELECT json_agg(json_build_object('id', e.id, 'fileName', e.file_name, 'mimeType', e.mime_type, 'sizeBytes', octet_length(e.file_data)) ORDER BY e.created_at)
                        FROM violence_report_evidence e WHERE e.report_id = r.id), '[]'::json) AS evidence
       FROM violence_reports r JOIN users reporter ON reporter.id = r.reporter_user_id
       WHERE r.status IN ('pending', 'needs_info') ORDER BY r.created_at ASC LIMIT 100`,
    );
    res.json({ reports: result.rows });
  } catch (error) {
    console.error('Admin violence report list failed:', error.code || error.name || 'unknown error');
    res.status(503).json({ error: 'Violence reports are unavailable.' });
  }
});

app.get('/api/admin/violence-reports/:reportId/evidence/:evidenceId', requireAuth, requireAdmin, async (req, res) => {
  try {
    const result = await pool.query(
      'SELECT e.file_name AS \"fileName\", e.mime_type AS \"mimeType\", e.file_data AS \"fileData\" FROM violence_report_evidence e WHERE e.id = $1 AND e.report_id = $2',
      [req.params.evidenceId, req.params.reportId],
    );
    if (!result.rowCount) return res.status(404).json({ error: 'Evidence file not found.' });
    const file = result.rows[0];
    res.set({ 'Content-Type': file.mimeType, 'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.fileName)}`, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': 'sandbox' });
    res.send(file.fileData);
  } catch (error) {
    console.error('Admin evidence retrieval failed:', error.code || error.name || 'unknown error');
    res.status(503).json({ error: 'Could not retrieve evidence.' });
  }
});

app.patch('/api/admin/violence-reports/:reportId', requireAuth, requireAdmin, async (req, res) => {
  const decision = req.body?.decision;
  const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 1000) : '';
  const summary = typeof req.body?.publishedSummary === 'string' ? req.body.publishedSummary.trim() : '';
  if (!['request_info', 'reject', 'close_private', 'publish'].includes(decision)) return res.status(400).json({ error: 'Choose a valid review decision.' });
  if (decision === 'request_info' && note.length < 5) return res.status(400).json({ error: 'Explain what additional information is needed.' });
  if (decision === 'publish' && (summary.length < 20 || summary.length > 2000)) return res.status(400).json({ error: 'The public summary must be between 20 and 2000 characters.' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const found = await client.query("SELECT id, reporter_user_id, publication_consent FROM violence_reports WHERE id = $1 AND status IN ('pending', 'needs_info') FOR UPDATE", [req.params.reportId]);
    const report = found.rows[0];
    if (!report) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Open report not found.' }); }
    if (decision === 'publish' && !report.publication_consent) { await client.query('ROLLBACK'); return res.status(409).json({ error: 'The reporter did not consent to publishing a summary.' }); }
    let publishedPostId = null;
    if (decision === 'publish') {
      const post = await client.query("INSERT INTO community_posts (pseudonym, body, topics, moderation_status) VALUES ('HERVOICE · Community', $1, ARRAY['community_report'], 'published') RETURNING id", [summary]);
      publishedPostId = post.rows[0].id;
    }
    const status = decision === 'request_info' ? 'needs_info' : decision === 'reject' ? 'rejected' : decision === 'publish' ? 'published' : 'closed_private';
    await client.query('UPDATE violence_reports SET status = $1, review_note = $2, reviewed_by = $3, reviewed_at = now(), published_post_id = $4 WHERE id = $5', [status, note || null, req.user.id, publishedPostId, report.id]);
    await client.query('COMMIT');
    res.json({ report: { id: report.id, status, publishedPostId } });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Admin violence report review failed:', error.code || error.name || 'unknown error');
    res.status(503).json({ error: 'Could not save the review decision.' });
  } finally { client.release(); }
});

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

app.post('/api/community/reports', requireAuth, async (req, res) => {
  const targetType = req.body?.targetType;
  const targetId = typeof req.body?.targetId === 'string' ? req.body.targetId : '';
  const reason = req.body?.reason;
  const details = typeof req.body?.details === 'string' ? req.body.details.trim().slice(0, 300) : '';
  if (!['post', 'comment'].includes(targetType) || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetId)) return res.status(400).json({ error: 'Choose a valid story or comment to report.' });
  if (!['personal_information', 'harassment', 'unsafe_content', 'other'].includes(reason)) return res.status(400).json({ error: 'Choose a report reason.' });
  const table = targetType === 'post' ? 'community_posts' : 'community_comments';
  try {
    const content = await pool.query(`SELECT id FROM ${table} WHERE id = $1 AND moderation_status = 'published'`, [targetId]);
    if (!content.rowCount) return res.status(404).json({ error: 'That content is not available to report.' });
    const result = await pool.query(
      "INSERT INTO community_reports (reporter_user_id, target_type, target_id, reason, details) VALUES ($1, $2, $3, $4, $5) RETURNING id, status",
      [req.user.id, targetType, targetId, reason, details],
    );
    res.status(201).json({ report: result.rows[0], message: 'Report sent to administrators for review.' });
  } catch (error) {
    if (error.code === '23505') return res.status(409).json({ error: 'You have already reported this content.' });
    console.error('Community report failed:', error.code || error.name || 'unknown error');
    res.status(503).json({ error: 'Could not submit your report.' });
  }
});

app.get('/api/admin/community-reports', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const result = await pool.query(
      `SELECT r.id, r.target_type AS \"targetType\", r.target_id AS \"targetId\", r.reason, r.details, r.created_at AS \"createdAt\",
              COALESCE(p.pseudonym, c.pseudonym) AS \"authorPseudonym\", COALESCE(p.body, c.body) AS content,
              parent.body AS \"parentStory\", reporter.pseudonym AS \"reporterPseudonym\"
       FROM community_reports r
       LEFT JOIN community_posts p ON r.target_type = 'post' AND p.id = r.target_id
       LEFT JOIN community_comments c ON r.target_type = 'comment' AND c.id = r.target_id
       LEFT JOIN community_posts parent ON r.target_type = 'comment' AND parent.id = c.post_id
       JOIN users reporter ON reporter.id = r.reporter_user_id
       WHERE r.status = 'pending' ORDER BY r.created_at ASC LIMIT 100`,
    );
    res.json({ reports: result.rows });
  } catch (error) {
    console.error('Admin reports list failed:', error.code || error.name || 'unknown error');
    res.status(503).json({ error: 'Community reports are unavailable.' });
  }
});

app.patch('/api/admin/community-reports/:reportId', requireAuth, requireAdmin, async (req, res) => {
  const decision = req.body?.decision;
  if (!['dismiss', 'hide_content'].includes(decision)) return res.status(400).json({ error: 'Choose dismiss or hide content.' });
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const reportResult = await client.query('SELECT id, target_type, target_id FROM community_reports WHERE id = $1 AND status = $2 FOR UPDATE', [req.params.reportId, 'pending']);
    const report = reportResult.rows[0];
    if (!report) { await client.query('ROLLBACK'); return res.status(404).json({ error: 'Pending report not found.' }); }
    if (decision === 'hide_content') {
      const table = report.target_type === 'post' ? 'community_posts' : 'community_comments';
      await client.query(`UPDATE ${table} SET moderation_status = 'hidden' WHERE id = $1`, [report.target_id]);
    }
    const status = decision === 'hide_content' ? 'resolved' : 'dismissed';
    await client.query('UPDATE community_reports SET status = $1, reviewed_by = $2, reviewed_at = now() WHERE id = $3', [status, req.user.id, report.id]);
    await client.query('COMMIT');
    res.json({ report: { id: report.id, status } });
  } catch (error) {
    await client.query('ROLLBACK');
    console.error('Admin report review failed:', error.code || error.name || 'unknown error');
    res.status(503).json({ error: 'Could not resolve the report.' });
  } finally { client.release(); }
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
      CREATE TABLE IF NOT EXISTS violence_reports (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        reporter_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        narrative TEXT NOT NULL CHECK (char_length(narrative) BETWEEN 20 AND 8000),
        publication_consent BOOLEAN NOT NULL DEFAULT false,
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'needs_info', 'rejected', 'closed_private', 'published')),
        review_note TEXT,
        reviewed_by UUID REFERENCES users(id) ON DELETE SET NULL,
        reviewed_at TIMESTAMPTZ,
        published_post_id UUID REFERENCES community_posts(id) ON DELETE SET NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS violence_report_evidence (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        report_id UUID NOT NULL REFERENCES violence_reports(id) ON DELETE CASCADE,
        file_name TEXT NOT NULL CHECK (char_length(file_name) BETWEEN 1 AND 120),
        mime_type TEXT NOT NULL CHECK (mime_type IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
        file_data BYTEA NOT NULL,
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
    await pool.query(`
      CREATE TABLE IF NOT EXISTS community_reports (
        id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        reporter_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        target_type TEXT NOT NULL CHECK (target_type IN ('post', 'comment')),
        target_id UUID NOT NULL,
        reason TEXT NOT NULL CHECK (reason IN ('personal_information', 'harassment', 'unsafe_content', 'other')),
        details TEXT NOT NULL DEFAULT '' CHECK (char_length(details) <= 300),
        status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'resolved', 'dismissed')),
        reviewed_by UUID REFERENCES users(id),
        reviewed_at TIMESTAMPTZ,
        created_at TIMESTAMPTZ NOT NULL DEFAULT now()
      )
    `);
    await pool.query("CREATE UNIQUE INDEX IF NOT EXISTS community_reports_open_unique ON community_reports (reporter_user_id, target_type, target_id) WHERE status = 'pending'");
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
  app.listen(port, '0.0.0.0', () => console.log(`HERVOICE API listening on ${port}`));
}

start();
