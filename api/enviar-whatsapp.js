let cachedToken = null;
let tokenExpiresAt = 0;

async function getZohoAccessToken() {
  if (cachedToken && Date.now() < tokenExpiresAt) {
    return { access_token: cachedToken };
  }

  const tokenParams = new URLSearchParams({
    grant_type: "refresh_token",
    client_id: process.env.ZOHO_CLIENT_ID,
    client_secret: process.env.ZOHO_CLIENT_SECRET,
    refresh_token: process.env.ZOHO_REFRESH_TOKEN
  });

  const tokenRes = await fetch("https://accounts.zoho.com/oauth/v2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: tokenParams.toString()
  });

  const tokenData = await tokenRes.json();
  if (tokenData.access_token) {
    cachedToken = tokenData.access_token;
    tokenExpiresAt = Date.now() + 50 * 60 * 1000;
  }
  return tokenData;
}

export default async function handler(req, res) {
  if (req.method === "HEAD" || req.method === "GET" || req.method === "OPTIONS") {
    return res.status(200).json({ ok: true, status: "Webhook NEXO activo" });
  }

  if (req.method !== "POST") {
    return res.status(200).json({ ok: true, ignored: true });
  }

  const body =
    typeof req.body === "string"
      ? JSON.parse(req.body || "{}")
      : req.body || {};

  if (!body || (Array.isArray(body) && body.length === 0) || Object.keys(body).length === 0) {
    return res.status(200).json({ ok: true, verified: true });
  }

  const items = Array.isArray(body) ? body : [body];

  try {
    let lastResult = null;

    for (const item of items) {
      const payload = item.payload || item;
      const cf = payload.cf || {};

      const orgId =
        req.headers["orgid"] ||
        item.orgId ||
        payload.orgId ||
        process.env.ZOHO_ORG_ID ||
        "718294213";

      const sessionId =
        payload.sessionId ||
        cf.cf_session_id_whatsapp ||
        payload.cf_session_id_whatsapp;

      const message =
        payload.message ||
        cf.cf_respuesta_nexo ||
        payload.cf_respuesta_nexo;

      const ticketId = payload.ticketId || payload.id;

      if (!message || (!sessionId && !ticketId)) {
        continue;
      }

      const tokenData = await getZohoAccessToken();

      if (!tokenData.access_token) {
        return res.status(200).json({
          ok: false,
          step: "oauth",
          detail: tokenData
        });
      }

      const targetUrl = sessionId
        ? `https://desk.zoho.com/api/v1/im/sessions/${sessionId}/messages`
        : `https://desk.zoho.com/api/v1/tickets/${ticketId}/sendReply`;

      const zohoPayload = sessionId
        ? { type: "text", text: String(message).trim() }
        : { channel: "WHATSAPP", content: String(message).trim(), isForward: false };

      const sendRes = await fetch(targetUrl, {
        method: "POST",
        headers: {
          Authorization: `Zoho-oauthtoken ${tokenData.access_token}`,
          orgId: String(orgId),
          "Content-Type": "application/json"
        },
        body: JSON.stringify(zohoPayload)
      });

      const rawText = await sendRes.text();
      let parsed;
      try {
        parsed = rawText ? JSON.parse(rawText) : {};
      } catch {
        parsed = rawText;
      }

      lastResult = {
        ok: sendRes.ok,
        status: sendRes.status,
        targetUrl,
        response: parsed
      };
    }

    return res.status(200).json(lastResult || { ok: true, status: "Webhook NEXO activo" });
  } catch (err) {
    return res.status(200).json({
      ok: false,
      error: err.message
    });
  }
}
