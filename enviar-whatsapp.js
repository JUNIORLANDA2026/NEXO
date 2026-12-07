module.exports = async (req, res) => {
  try {
    if (req.method !== "POST") {
      return res.status(405).json({ ok: false, error: "Method not allowed" });
    }

    const body =
      typeof req.body === "string"
        ? JSON.parse(req.body || "{}")
        : req.body || {};

    const orgId = req.headers["orgid"] || body.orgId || "718294213";
    const { sessionId, message, ticketId } = body;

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
  } catch (err) {
    return res.status(500).json({
      ok: false,
      error: err.message || "Error interno en enviar-whatsapp"
    });
  }
};