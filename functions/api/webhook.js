// Official WhatsApp Cloud API webhook (Cloudflare Pages Function).
// Secrets are read from the server environment only — never from the frontend:
//   WHATSAPP_VERIFY_TOKEN   - token you also paste into Meta's webhook setup
//   WHATSAPP_ACCESS_TOKEN   - Meta access token (server-side only)
//   WHATSAPP_PHONE_NUMBER_ID
//   WHATSAPP_APP_SECRET     - optional, for X-Hub-Signature-256 verification
// Free route only: replies inside the 24-hour service window after a user
// messages first. No marketing/template blasting is implemented here.

const RULES = [
  { keys: ["hello", "hi", "hey"], reply: "Hello! Welcome to FideTV. How can we help you today?" },
  { keys: ["save"], reply: "Thank you! Please reply with your full name so we save you correctly." },
  { keys: ["website", "web design"], reply: "FideTV builds professional websites. Tell us about your business and what the site should do." },
  { keys: ["live", "stream", "livestream"], reply: "We cover livestreams for events in Akwa Ibom. What is the event and date?" },
];

async function verifySignature(request, rawBody, appSecret) {
  const header = request.headers.get("x-hub-signature-256") || "";
  if (!appSecret) return true; // signature check activates once secret is set
  if (!header.startsWith("sha256=")) return false;
  const key = await crypto.subtle.importKey(
    "raw", new TextEncoder().encode(appSecret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(rawBody));
  const hex = [...new Uint8Array(sig)].map(b => b.toString(16).padStart(2, "0")).join("");
  return hex === header.slice(7);
}

async function sendText(env, to, body) {
  if (!env.WHATSAPP_ACCESS_TOKEN || !env.WHATSAPP_PHONE_NUMBER_ID) return false;
  const res = await fetch(
    `https://graph.facebook.com/v21.0/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp", to, type: "text", text: { body },
      }),
    });
  return res.ok;
}

export async function onRequestGet({ request, env }) {
  const url = new URL(request.url);
  const mode = url.searchParams.get("hub.mode");
  const token = url.searchParams.get("hub.verify_token");
  const challenge = url.searchParams.get("hub.challenge");
  if (mode === "subscribe" && env.WHATSAPP_VERIFY_TOKEN && token === env.WHATSAPP_VERIFY_TOKEN) {
    return new Response(challenge || "", { status: 200 });
  }
  return new Response("Forbidden", { status: 403 });
}

export async function onRequestPost({ request, env }) {
  const raw = await request.text();
  if (!(await verifySignature(request, raw, env.WHATSAPP_APP_SECRET))) {
    return new Response("Bad signature", { status: 401 });
  }
  let payload;
  try { payload = JSON.parse(raw); } catch { return new Response("Bad JSON", { status: 400 }); }

  for (const entry of payload.entry || []) {
    for (const change of entry.changes || []) {
      const value = change.value || {};
      for (const msg of value.messages || []) {
        if (msg.type !== "text") continue;
        const from = msg.from;
        const text = (msg.text?.body || "").trim();
        const low = text.toLowerCase();
        if (/\bstop\b|unsubscribe/.test(low)) {
          await sendText(env, from, "You have been removed and will not receive more messages from us. Thank you.");
          continue;
        }
        const nameMatch = text.match(/my name is\s+([A-Za-z][A-Za-z'’\- ]{1,60})/i);
        if (nameMatch) {
          await sendText(env, from, `Thank you, ${nameMatch[1].trim()}! Your name is noted. How can FideTV help you today?`);
          continue;
        }
        const rule = RULES.find(r => r.keys.some(k => low.includes(k)));
        await sendText(env, from, rule ? rule.reply
          : "Hello! Thank you for messaging FideTV. How can we help you today?");
      }
    }
  }
  return new Response("EVENT_RECEIVED", { status: 200 });
}
