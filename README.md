# HERVOICE

HERVOICE is a survivor-centred support and advocacy prototype. Legal consultations are handled by human volunteers. The AI service only classifies support topics; any future legal information feature must use verified sources and must not replace a lawyer.

## Stack

- `frontend/`: Next.js app
- `backend/`: Node.js + Express API
- `ai-service/`: FastAPI topic classifier
- Neon PostgreSQL

Use synthetic data only for the hackathon. Do not submit real survivor information to this prototype.

## Start locally

Requirements: Node.js 20+, Python 3.11+, Docker Compose, and a Neon PostgreSQL database.

1. Copy `backend/.env.example` to `backend/.env`, then replace `DATABASE_URL` with the connection string from your Neon dashboard. Keep `sslmode=require` enabled. Generate a random `AUTH_JWT_SECRET` of at least 32 characters. Both values are secrets: don't commit them or expose them as `NEXT_PUBLIC_` variables.
2. Copy `frontend/.env.local.example` to `frontend/.env.local`.
3. The API creates the authentication, community, volunteer, and consultation tables automatically at startup. In the Neon SQL Editor, run `backend/src/db/schema.sql` to create any remaining support tables. Re-running it is safe.
4. Run `docker compose up --build` to start the API and AI service. The API connects to Neon; no local PostgreSQL container is started.
5. In another terminal, run `cd frontend && npm install && npm run dev`.
6. Open http://localhost:3000.

The API is at http://localhost:4000 and AI service at http://localhost:8000. The frontend reads `frontend/.env.local`; backend and Neon database configuration lives in `backend/.env`.

## Initial API

- `GET /health` — API health
- `GET /api/posts` — demo stories and published posts
- `POST /api/posts` — create a post and classify its topics
- `GET /api/posts/:postId/comments` — read approved comments for a published post
- `POST /api/posts/:postId/comments` — submit a reply; FastAPI adds approximate topic labels and the reply enters the review queue
- `POST /api/legal-help-requests` — submit a request for a human volunteer
- `POST /api/auth/register` — create an account with a pseudonym, email, and 12+ character password
- `POST /api/auth/login` — sign in; returns an HTTP-only session cookie
- `GET /api/auth/me` — read the current session
- `POST /api/auth/logout` — clear the session cookie
- `GET /api/legal-help/volunteers` — list admin-approved volunteer profiles
- `POST /api/legal-help/volunteer-applications` — apply for admin review
- `POST /api/legal-help/consultations` — propose a time and meeting platform to an approved volunteer
- `GET /api/legal-help/consultations` — view requests as the member or assigned volunteer
- `GET /api/admin/volunteer-applications` — admin-only pending applications
- `PATCH /api/admin/volunteer-applications/:applicationId` — approve or reject a volunteer

Community posts are stored in Neon and published immediately to signed-in community members. The schema is in `backend/src/db/schema.sql`.

Authentication stores a normalized email and bcrypt password hash in Neon. The session is a one-hour, HTTP-only, same-site cookie. Email sign-in is not anonymous; users should only register with an address they are comfortable storing. Password reset and email verification are not implemented.

To set up the first administrator, create the admin account, then look up its UUID in Neon with `SELECT id FROM users WHERE email = lower('your-admin-email');`. Put that UUID in `ADMIN_USER_IDS` in `backend/.env` and restart the backend. Multiple administrator UUIDs can be comma-separated. Do not use an unverified email allowlist for admin access.

Consultation requests contain a proposed time, time zone, chosen platform (phone, WhatsApp, or video call), and contact detail. The member must consent to share the contact detail with the selected volunteer. Requests stay pending until the volunteer confirms or declines; HERVOICE does not host calls or chats. Only the member and selected volunteer can read the request contact detail.

## Safety and privacy scope

- Use pseudonyms; do not ask for legal names, locations, or incident details in demo flows.
- Legal help requests are referrals for a human volunteer, not AI consultations.
- Volunteer profiles remain private until an administrator approves them. Admins must independently verify professional credentials before approval.
- Consultation scheduling is a request workflow; it does not guarantee a slot or provide an in-app call/chat service.
- The classifier is best-effort and not a risk assessment or diagnosis.
- Comment labels are local keyword-based topic suggestions (emotional, legal, health, safety, community, or resource support); they are not advice or moderation decisions.
- New comments remain pending human review. The seeded posts and replies use synthetic demonstration content.
- The prototype does not promise anonymity, emergency response, or secure evidence storage.
- The volunteer request endpoint is demo-only and does not contact or store information about a volunteer request.
- Stories publish immediately without moderator review. Keep the prototype on synthetic data until a moderation process is in place.
