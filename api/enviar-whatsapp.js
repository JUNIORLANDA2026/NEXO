let cachedAccessToken = null;
let cachedRefreshToken = null;
let tokenExpiresAt = 0;

async function zohoTokenRequest(params) {
  const res = await fetch("https://accounts.zoho.com/oauth/v2/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString()
  });
  return res.json();
}

async function getAccessToken() {
  if (cachedAccessToken && Date.now() < tokenExpiresAt) {
    return { token: cachedAccessToken };
  }

  const client_id = process.env.ZOHO_CLIENT_ID?.trim();
  const client_secret = process.env.ZOHO_CLIENT_SECRET?.trim();
  const refresh_token = cachedRefreshToken || process.env.ZOHO_REFRESH_TOKEN?.trim();

  const missing = [
    !client_id && "ZOHO_CLIENT_ID",
    !client_secret && "ZOHO_CLIENT_SECRET",
    !refresh_token && "ZOHO_REFRESH_TOKEN"
  ].filter(Boolean);

  if (missing.length > 0) {
    return {
      error: {
        message: "Faltan variables de entorno requeridas",
        missing,
        vercelEnv: process.env.VERCEL_ENV || null
      }
    };
  }

  const data = await zohoTokenRequest({
    grant_type: "refresh_token",
    client_id,
    client_secret,
    refresh_token
  });

  if (data.access_token) {
    cachedAccessToken = data.access_token;
    if (data.refresh_token) cachedRefreshToken = data.refresh_token;
    tokenExpiresAt = Date.now() + 50 * 60 * 1000;
    return { token: cachedAccessToken };
  }

  return { error: { grant_type: "refresh_token", detail: data } };
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(200).json({ ok: true, status: "NEXO IM activo" });
  }

  let body = {};
  try {
    body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
  } catch {
    return res.status(400).json({ ok: false, error: "JSON inválido en el cuerpo de la solicitud" });
  }

  const payload = body.payload || body;

  const rawOrgId = String(req.headers["orgid"] || body.orgId || payload.orgId || "").trim();
  const orgId = /^\d+$/.test(rawOrgId) ? rawOrgId : (process.env.ZOHO_ORG_ID || "718294213");

  const sessionId = String(body.sessionId || payload.sessionId || "").trim();
  const channelId = String(body.channelId || payload.channelId || "13081000000016181").trim();
  const message = String(body.message || body.text || payload.message || payload.text || "").trim();

  if (!sessionId || !message) {
    return res.status(400).json({
      ok: false,
      error: "Envía sessionId y message",
      received: { hasSessionId: Boolean(sessionId), hasMessage: Boolean(message) }
    });
  }

  const auth = await getAccessToken();
  if (!auth.token) {
    return res.status(200).json({ ok: false, step: "oauth", detail: auth.error });
  }

  const imUrl = (
    process.env.ZOHO_IM_SEND_URL ||
    `https://desk.zoho.com/api/v1/im/sessions/${sessionId}/messages`
  ).replace("{sessionId}", sessionId);

  const zRes = await fetch(imUrl, {
    method: "POST",
    headers: {
      Authorization: `Zoho-oauthtoken ${auth.token}`,
      orgId,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      sessionId,
      channelId,
      messageType: "TEXT",
      text: message
    })
  });

  const raw = await zRes.text();
  let parsed;
  try {
    parsed = raw ? JSON.parse(raw) : {};
  } catch {
    parsed = raw;
  }

  return res.status(200).json({
    ok: zRes.ok,
    status: zRes.status,
    endpointUsed: imUrl,
    response: parsed
  });
}
