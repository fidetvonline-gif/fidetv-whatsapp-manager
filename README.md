# FideTV WhatsApp Manager

FideTV's own WhatsApp contact reactivation and auto-reply manager.
Original code by FideTV Media Studio — feature-inspired by public WhatsApp
automation tools, no third-party code copied.

## What it does
Full SaaS-style sidebar app (original implementation; feature flow comparable
to public WhatsApp automation tools, no third-party code/assets/text copied):
- Dashboard: pipeline stats, 7-day activity chart, onboarding checklist,
  recent contacts, live connection status
- Connect: honest official-API connection flow + checklist (no fake QR login)
- Contacts: import paste / CSV / VCF with groups + tags, Nigerian number
  normalisation, dedupe, saved vs display vs confirmed real name,
  opt-in/opt-out, search/filter, CSV + vCard (real names) export
- Greeting queue: gradual daily limit, pre-filled `wa.me` links the owner taps
  to send personally — no unofficial automation, no bulk blasting
- Inbox: paste an incoming message; STOP/START and "my name is ..." handled,
  workflows + keyword rules prepare a one-tap reply
- Campaigns: opted-in audiences (all / confirmed / group), scheduling,
  gradual one-tap sending with progress, broadcast planner (256-person lists)
- Automations: keyword auto-reply rules + message templates + stats
- Workflow builder: trigger → condition → action (reply / tag / group),
  with a message tester; runs in Inbox matching
- Lead pages: save-my-number page designer with preview, share link,
  embed code and downloadable standalone HTML
- Analytics: reactivation funnel, per-group and campaign performance
- Integrations: Cloud API, Google Contacts/Sheets exports, website embed
- API Gateway: official Cloud API setup (IDs only), webhook URL + verify
  token generator, server health (`/api/health`), example webhook event,
  template cost calculator; server-side webhook (`/api/webhook`) with
  verify-token and optional signature checking
- Settings: business number/name, save-my-number link, local PIN,
  backup/restore JSON, danger zone
- Data syncs to Cloudflare D1 backend; localStorage offline cache, older saves auto-migrate

## Safety rules built in
- No QR-session/unofficial automation (ban risk)
- No access token in the frontend — secrets live in Cloudflare Pages env only
- Free route only: service replies inside the 24-hour window / Meta test
  number. Marketing templates to thousands are paid and not enabled.
- STOP always opts a contact out permanently

## Deploy (Cloudflare Pages)
1. Create Pages project `fidetv-whatsapp-manager`, output dir `.`
2. Attach custom domain `whatsapp.fidetv.online`
3. Set secrets: `WHATSAPP_VERIFY_TOKEN`, and when the Meta app exists
   `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`
4. In Meta app → WhatsApp → Configuration, set callback URL
   `https://whatsapp.fidetv.online/api/webhook` and the same verify token.

© FideTV Media Studio — https://fidelissibe.fidetv.online/

## Backend (Cloudflare Pages Functions + D1)
Own backend, no third-party code: `functions/api/[[path]].js` REST API +
`functions/_lib/core.js`, schema `migrations/0001_init.sql`
(contacts, messages, campaigns, rules, templates, workflows, activity,
settings, sessions). Frontend syncs to D1 via `/api/state`, localStorage is
offline cache/fallback; first connect migrates local data up automatically.
Server PIN auth (hashed in D1 or `ADMIN_PIN` secret, HttpOnly session cookie).
Official Cloud API send: `/api/send` (24h service window only),
`/api/send-template` (opted-in only); webhook stores inbound messages,
STOP/name capture, keyword+workflow auto-reply. No token in frontend.

### One-time Cloudflare setup (dashboard)
1. Workers & Pages -> D1 SQL Database -> Create database ->
   name `fidetv-whatsapp-manager`.
2. Pages project `fidetv-whatsapp-manager` -> Settings -> Bindings ->
   Add -> D1 database -> Variable name `DB` -> select that database -> Save.
   (Repeat for Preview if offered.) Redeploy latest production deployment.
   Schema auto-creates on first API/health call; optionally run
   `migrations/0001_init.sql` in D1 Console.
3. Verify `https://whatsapp.fidetv.online/api/health` shows `"dbConnected":true`.
4. Open the app -> Settings -> set server PIN (first time), then log in with it.
5. Secrets (Settings -> Variables and Secrets): `WHATSAPP_VERIFY_TOKEN`,
   later `WHATSAPP_ACCESS_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, `WHATSAPP_APP_SECRET`.
   CLI alternative: `npx wrangler d1 create fidetv-whatsapp-manager`, put the
   returned `database_id` in `wrangler.toml`, `npx wrangler d1 migrations apply
   fidetv-whatsapp-manager --remote`.

Tests: `node --experimental-sqlite tests/backend.test.mjs`
