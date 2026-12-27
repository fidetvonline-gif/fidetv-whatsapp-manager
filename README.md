# FideTV WhatsApp Manager

FideTV's own WhatsApp contact reactivation and auto-reply manager.
Original code by FideTV Media Studio — feature-inspired by public WhatsApp
automation tools, no third-party code copied.

## What it does
- Dashboard with pipeline stats
- Contacts: import paste / CSV / VCF, Nigerian number normalisation, dedupe,
  saved name vs WhatsApp display name vs confirmed real name, opt-in/opt-out,
  CSV + vCard (real names) export
- Greeting queue: gradual daily limit, pre-filled `wa.me` links the owner taps
  to send personally — no unofficial automation, no bulk blasting
- Inbox: paste an incoming message; STOP/START and "my name is ..." handled,
  keyword rules prepare a one-tap reply
- Keyword auto-reply rules + message templates
- Broadcast planner: opted-in contacts split into 256-person lists
- Official WhatsApp Cloud API setup screen (IDs only) + server-side webhook
  (`/api/webhook`) with verify-token and optional signature checking
- Optional local access PIN; all data stays in the browser (localStorage)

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
