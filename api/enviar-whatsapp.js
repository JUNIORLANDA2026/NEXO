let cachedToken = null;
let tokenExpiresAt = 0;

function normalizeText(value) {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) {
    return value.map((item) => normalizeText(item)).filter(Boolean).join("\n").trim();
  }
  if (typeof value === "object") {
    return (value.value ?? value.label ?? value.name ?? JSON.stringify(value)).toString().trim();
  }
  return String(value).trim();
}

function normalizeScalar(value) {
  if (value === null || value === undefined) return "";
  if (Array.isArray(value)) return normalizeScalar(value[0]);
  if (typeof value === "object") {
    return (value.value ?? value.id ?? "").toString().trim();
  }
  return String(value).trim();
}

async function getZohoAccessToken(forceRefresh = false) {
  if (!forceRefresh && process.env.ZOHO_ACCESS_TOKEN?.trim()) {
    return { access_token: process.env.ZOHO_ACCESS_TOKEN.trim(), source: "env" };
  }
  if (!forceRefresh && cachedToken && Date.now() < tokenExpiresAt) {
    return { access_token: cachedToken, source: "cache" };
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
  return { ...tokenData, source: "oauth" };
}

async function postToZoho(targetUrl, orgId, accessToken, payload) {
  const res = await fetch(targetUrl, {
    method: "POST",
    headers: {
      Authorization: `Zoho-oauthtoken ${accessToken}`,
      orgId: String(orgId),
      "Content-Type": "application/json"
    },
    body: JSON.stringify(payload)
  });

  const rawText = await res.text();
  let parsed;
  try {
    parsed = rawText ? JSON.parse(rawText) : {};
  } catch {
    parsed = rawText;
  }
  return { res, parsed };
}

function buildTargets(sessionId, ticketId, message) {
  const targets = [];
  if (sessionId) {
    const imUrl = `https://desk.zoho.com/api/v1/im/sessions/${sessionId}/messages`;
    targets.push(
      { targetUrl: imUrl, body: { type: "text", content: message } },
      { targetUrl: imUrl, body: { content: message } }
    );
  }
  if (ticketId) {
    targets.push({
      targetUrl: `https://desk.zoho.com/api/v1/tickets/${ticketId}/sendReply`,
      body: { channel: "WHATSAPP", content: message, isForward: false }
    });
  }
  return targets;
}

export default async function handler(req, res) {
  if (["HEAD", "GET", "OPTIONS"].includes(req.method)) {
    return res.status(200).json({ ok: true, status: "Webhook NEXO activo" });
  }
  if (req.method !== "POST") {
    return res.status(200).json({ ok: true, ignored: true });
  }

  let body;
  try {
    body = typeof req.body === "string" ? JSON.parse(req.body || "{}") : req.body || {};
  } catch (err) {
    console.error("NEXO JSON parse error:", err.message);
    return res.status(400).json({ ok: false, error: "Invalid JSON body" });
  }

  if (!body || (Array.isArray(body) && body.length === 0) || Object.keys(body).length === 0) {
    return res.status(200).json({ ok: true, verified: true });
  }

  const items = Array.isArray(body) ? body : [body];

  try {
    const results = [];

    for (const item of items) {
      const payload = item?.payload || item?.data || item || {};
      const cf = payload?.cf || payload?.customFields || {};
      const meta = payload?.meta || {};

      const orgId =
        req.headers["orgid"] ||
        item?.orgId ||
        payload?.orgId ||
        process.env.ZOHO_ORG_ID ||
        "718294213";

      const sessionId = normalizeScalar(
        item?.sessionId ?? payload?.sessionId ?? cf?.cf_session_id_whats_app ?? cf?.cf_session_id_whatsapp
      );
      const message = normalizeText(
        item?.message ?? item?.text ?? item?.reply ?? payload?.message ?? payload?.reply ?? cf?.cf_respuesta_nexo
      );
      const ticketId = normalizeScalar(
        item?.ticketId ?? payload?.ticketId ?? meta?.DESK_TICKET_ID ?? payload?.id
      );

      if (!message || (!sessionId && !ticketId)) {
        continue;
      }

      let tokenData = await getZohoAccessToken(false);
      if (!tokenData.access_token) {
        console.error("NEXO OAuth failed:", JSON.stringify(tokenData));
        return res.status(200).json({ ok: false, step: "oauth", detail: tokenData });
      }

      const targets = buildTargets(sessionId, ticketId, message);
      let lastOutcome = null;

      for (const target of targets) {
        let { res: zRes, parsed } = await postToZoho(
          target.targetUrl,
          orgId,
          tokenData.access_token,
          target.body
        );

        if (zRes.status === 401 && tokenData.source === "env") {
          tokenData = await getZohoAccessToken(true);
          if (tokenData.access_token) {
            ({ res: zRes, parsed } = await postToZoho(
              target.targetUrl,
              orgId,
              tokenData.access_token,
              target.body
            ));
          }
        }

        lastOutcome = {
          ok: zRes.ok,
          status: zRes.status,
          sessionId: sessionId || null,
          ticketId: ticketId || null,
          targetUrl: target.targetUrl,
          response: parsed
        };

        console.log("NEXO Zoho attempt:", {
          targetUrl: target.targetUrl,
          status: zRes.status,
          ok: zRes.ok
        });

        if (zRes.ok || (zRes.status !== 422 && zRes.status !== 404)) {
          break;
        }
      }

      if (lastOutcome) {
        results.push(lastOutcome);
      }
    }

    if (results.length === 0) {
      return res.status(200).json({ ok: true, status: "Webhook NEXO activo", skipped: true });
    }

    return res.status(200).json({
      ok: results.every((r) => r.ok),
      results
    });
  } catch (err) {
    console.error("NEXO handler error:", err.message);
    return res.status(200).json({ ok: false, error: err.message });
  }
}
