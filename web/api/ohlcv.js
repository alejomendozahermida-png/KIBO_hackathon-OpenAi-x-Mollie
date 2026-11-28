// Fonction Vercel : bougies OHLCV du token KIBO.
// Birdeye si BIRDEYE_API_KEY est définie (clé côté serveur), sinon GeckoTerminal (gratuit, sans clé).
// ?range=1h|1d|7d|30d (préféré) ou ?interval=1m|5m|15m (ancien format).

const MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const DEFAULT_MINT = "5r8SA7r2mrvJzTCvtT8k4odoWChmwQLFiCa1FKMfpump"; // adresse publique du token KIBO
const RANGES = {
  "1h": { seconds: 3600, birdeye: "1m", gecko: ["minute", 1, 60] },
  "1d": { seconds: 86400, birdeye: "5m", gecko: ["minute", 5, 288] },
  "7d": { seconds: 604800, birdeye: "1H", gecko: ["hour", 1, 168] },
  "30d": { seconds: 2592000, birdeye: "4H", gecko: ["hour", 4, 180] },
};
const LEGACY = { "1m": "1h", "5m": "1d", "15m": "7d" };

async function birdeye(mint, apiKey, range) {
  const now = Math.floor(Date.now() / 1000);
  const url = new URL("https://public-api.birdeye.so/defi/ohlcv");
  url.searchParams.set("address", mint);
  url.searchParams.set("type", RANGES[range].birdeye);
  url.searchParams.set("time_from", String(now - RANGES[range].seconds));
  url.searchParams.set("time_to", String(now));
  const r = await fetch(url, {
    headers: { accept: "application/json", "X-API-KEY": apiKey, "x-chain": "solana" },
    signal: AbortSignal.timeout(8000),
  });
  if (!r.ok) throw new Error(`Birdeye HTTP ${r.status}`);
  const json = await r.json();
  if (json.success === false) throw new Error(json.message || "Réponse Birdeye en échec");
  return ((json.data && json.data.items) || []).map((i) => ({ time: i.unixTime, open: i.o, high: i.h, low: i.l, close: i.c, volume: i.v }));
}

async function geckoterminal(mint, range) {
  const pairs = await (await fetch(`https://api.dexscreener.com/tokens/v1/solana/${mint}`, { signal: AbortSignal.timeout(8000) })).json();
  const pool = (Array.isArray(pairs) ? pairs : []).find((p) => p.chainId === "solana" && p.baseToken && p.baseToken.address === mint);
  if (!pool) throw new Error("Aucune paire indexée pour ce token.");
  const [timeframe, aggregate, limit] = RANGES[range].gecko;
  const r = await fetch(
    `https://api.geckoterminal.com/api/v2/networks/solana/pools/${pool.pairAddress}/ohlcv/${timeframe}?aggregate=${aggregate}&limit=${limit}`,
    { headers: { accept: "application/json" }, signal: AbortSignal.timeout(8000) },
  );
  if (!r.ok) throw new Error(`GeckoTerminal HTTP ${r.status}`);
  const json = await r.json();
  const list = (json.data && json.data.attributes && json.data.attributes.ohlcv_list) || [];
  return list.map(([time, open, high, low, close, volume]) => ({ time, open, high, low, close, volume })).reverse();
}

module.exports = async function handler(req, res) {
  res.setHeader("Cache-Control", "public, s-maxage=30, stale-while-revalidate=60");
  const q = req.query || {};
  const range = RANGES[q.range] ? q.range : LEGACY[q.interval] || "1d";
  const mint = process.env.SOLANA_TOKEN_MINT || DEFAULT_MINT;
  const apiKey = process.env.BIRDEYE_API_KEY;
  const fetchedAt = new Date().toISOString();
  const fail = (reason) => res.status(200).json({ status: "unavailable", reason, range, fetchedAt, candles: [] });
  if (!MINT_RE.test(mint)) return fail("SOLANA_TOKEN_MINT invalide");

  try {
    let source = "geckoterminal";
    let candles;
    if (apiKey) {
      try {
        candles = await birdeye(mint, apiKey, range);
        source = "birdeye";
      } catch (e) {
        candles = await geckoterminal(mint, range); // Birdeye refuse (forfait, quota) : on bascule
      }
    } else {
      candles = await geckoterminal(mint, range);
    }
    // Les périodes vides avant le premier échange ne sont pas de vraies bougies.
    const first = candles.findIndex((c) => c.volume > 0);
    candles = first === -1 ? [] : candles.slice(first);
    if (!candles.length) return fail("Aucun échange sur cette période.");
    return res.status(200).json({ status: "ok", mint, range, source, fetchedAt, candles });
  } catch (e) {
    return fail(e instanceof Error ? e.message : "Erreur inconnue");
  }
};
