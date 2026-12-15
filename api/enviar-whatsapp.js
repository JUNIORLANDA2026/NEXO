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
  const code = process.env.ZOHO_GRANT_CODE?.trim();

  const missing = [
    !client_id && "ZOHO_CLIENT_ID",
    !client_secret && "ZOHO_CLIENT_SECRET",
    !refresh_token && !code && "ZOHO_REFRESH_TOKEN o ZOHO_GRANT_CODE"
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

  if (refresh_token) {
    const data = await zohoTokenRequest({
      grant_type: "refresh_token",
      client_id,
      client_secret,
      refresh_token
    });

    if (data.access_token) {
      cachedAccessToken = data.access_token;
      if (data.refresh_token) {
        cachedRefreshToken = data.refresh_token;
      }
      tokenExpiresAt = Date.now() + 50 * 60 * 1000;
      return {
        token: cachedAccessToken,
        saveThisAs_ZOHO_REFRESH_TOKEN: data.refresh_token || undefined
      };
    }

    return {
      error: {
        grant_type: "refresh_token",
        detail: data
      }
    };
  }

  if (code) {
    const data = await zohoTokenRequest({
      grant_type: "authorization_code",
      client_id,
      client_secret,
      code
    });

    if (data.access_token) {
      cachedAccessToken = data.access_token;
      if (data.refresh_token) {
        cachedRefreshToken = data.refresh_token;
      }
      tokenExpiresAt = Date.now() + 50 * 60 * 1000;
      return {
        token: cachedAccessToken,
        saveThisAs_ZOHO_REFRESH_TOKEN: data.refresh_token || undefined
      };
    }

    return {
      error: {
        grant_type: "authorization_code",
        detail: data
      }
    };
  }

  return { error: { message: "No fue posible obtener access_token" } };
}

export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(200).json({ ok: true, status: "NEXO activo" });
  }

  const body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
  const orgId = String(req.headers["orgid"] || body.orgId || process.env.ZOHO_ORG_ID || "718294213");
  const ticketId = String(body.ticketId || "").trim();
  const message = String(body.message || body.text || "").trim();

  if (!ticketId || !message) {
    return res.status(400).json({ ok: false, error: "Envía ticketId y message" });
  }

  const auth = await getAccessToken();
  if (!auth.token) {
    return res.status(200).json({ ok: false, step: "oauth", detail: auth.error });
  }

  const zRes = await fetch(`https://desk.zoho.com/api/v1/tickets/${ticketId}/sendReply`, {
    method: "POST",
    headers: {
      Authorization: `Zoho-oauthtoken ${auth.token}`,
      orgId,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({
      channel: "WHATSAPP",
      content: message,
      isForward: false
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
    saveThisAs_ZOHO_REFRESH_TOKEN: auth.saveThisAs_ZOHO_REFRESH_TOKEN,
    response: parsed
  });
}
