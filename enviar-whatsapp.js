export default async function handler(req, res) {
  if (req.method !== "POST") {
    return res.status(405).json({ ok: false, error: "Method not allowed" });
  }

  const orgId = req.headers["orgid"] || req.body?.orgId || "718294213";
  const { sessionId, message, ticketId } = req.body || {};

  if (!sessionId || !message) {
    return res.status(400).json({
      ok: false,
      error: "Faltan los campos obligatorios: sessionId y message"
    });
  }

  return res.status(200).json({
    ok: true,
    orgId,
    sessionId,
    ticketId: ticketId || null,
    message
  });
}