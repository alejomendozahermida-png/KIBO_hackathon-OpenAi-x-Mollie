// Fonction Vercel : bougies OHLCV du token via Birdeye.
// Variables d'environnement requises : SOLANA_TOKEN_MINT, BIRDEYE_API_KEY
// La clé reste côté serveur : elle n'est jamais envoyée au navigateur.

const MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const STEPS = { "1m": 60, "5m": 300, "15m": 900 };

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "public, s-maxage=30, stale-while-revalidate=60");

  const mint = process.env.SOLANA_TOKEN_MINT;
  const apiKey = process.env.BIRDEYE_API_KEY;
  const fetchedAt = new Date().toISOString();
  const interval = STEPS[req.query && req.query.interval] ? req.query.interval : "5m";
  const fail = (reason) =>
    res.status(200).json({ status: "unavailable", reason, interval, fetchedAt, candles: [] });

  if (!mint || !MINT_RE.test(mint)) return fail("SOLANA_TOKEN_MINT absent ou invalide");
  if (!apiKey) return fail("BIRDEYE_API_KEY absente");

  try {
    const now = Math.floor(Date.now() / 1000);
    const url = new URL("https://public-api.birdeye.so/defi/ohlcv");
    url.searchParams.set("address", mint);
    url.searchParams.set("type", interval);
    url.searchParams.set("time_from", String(now - STEPS[interval] * 500));
    url.searchParams.set("time_to", String(now));

    const r = await fetch(url, {
      headers: { accept: "application/json", "X-API-KEY": apiKey, "x-chain": "solana" },
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error(`Birdeye HTTP ${r.status}`);
    const json = await r.json();
    if (json.success === false) throw new Error(json.message || "Réponse Birdeye en échec");

    let candles = ((json.data && json.data.items) || []).map((i) => ({
      time: i.unixTime, open: i.o, high: i.h, low: i.l, close: i.c, volume: i.v,
    }));
    // Birdeye complète les périodes vides par des bougies plates (volume 0) :
    // on coupe tout ce qui précède le premier échange réel.
    const first = candles.findIndex((c) => c.volume > 0);
    candles = first === -1 ? [] : candles.slice(first);

    if (!candles.length) return fail("Aucune bougie avec volume pour cette période.");
    return res.status(200).json({ status: "ok", mint, interval, fetchedAt, candles });
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Erreur inconnue");
  }
};
