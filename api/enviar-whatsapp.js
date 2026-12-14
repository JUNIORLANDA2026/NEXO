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
    tokenExpiresAt = Date.now() + 50 * 60 * 1000; // 50 minutos
  }
  return tokenData;
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  const body =
    typeof req.body === "string"
      ? JSON.parse(req.body || "{}")
      : req.body || {};

  const orgId = req.headers["orgid"] || body.orgId || "718294213";
  const { sessionId, message, ticketId } = body;

  if (!message || (!sessionId && !ticketId)) {
    return res.status(400).json({
      ok: false,
      error: "Faltan parámetros: message y (sessionId o ticketId)"
    });
  }

  try {
    const tokenData = await getZohoAccessToken();

    if (!tokenData.access_token) {
      return res.status(429).json({
        ok: false,
        step: "oauth",
        detail: tokenData
      });
    }

    const targetUrl = sessionId
      ? `https://desk.zoho.com/api/v1/im/sessions/${sessionId}/messages`
      : `https://desk.zoho.com/api/v1/tickets/${ticketId}/sendReply`;

    const payload = sessionId
      ? { type: "text", text: message }
      : { channel: "WHATSAPP", content: message, isForward: false };

    const sendRes = await fetch(targetUrl, {
      method: "POST",
      headers: {
        Authorization: `Zoho-oauthtoken ${tokenData.access_token}`,
        orgId: String(orgId),
        "Content-Type": "application/json"
      },
      body: JSON.stringify(payload)
    });

    const rawText = await sendRes.text();
    let parsed;
    try {
      parsed = rawText ? JSON.parse(rawText) : {};
    } catch {
      parsed = rawText;
    }

    return res.status(sendRes.status).json({
      ok: sendRes.ok,
      status: sendRes.status,
      targetUrl,
      response: parsed
    });
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err.message
    });
  }
}
