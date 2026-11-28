// Fonction Vercel : données de marché du token via DEX Screener (sans clé).
// Variable d'environnement requise : SOLANA_TOKEN_MINT

const MINT_RE = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const DEFAULT_MINT = "5r8SA7r2mrvJzTCvtT8k4odoWChmwQLFiCa1FKMfpump"; // adresse publique du token KIBO

module.exports = async function handler(req, res) {
  // Cache partagé par le CDN Vercel : 1 appel fournisseur / 20 s pour tous les visiteurs.
  res.setHeader("Cache-Control", "public, s-maxage=20, stale-while-revalidate=40");

  const mint = process.env.SOLANA_TOKEN_MINT || DEFAULT_MINT;
  const fetchedAt = new Date().toISOString();

  if (!mint || !MINT_RE.test(mint)) {
    return res.status(200).json({
      status: "unavailable",
      reason: "SOLANA_TOKEN_MINT absent ou invalide",
      fetchedAt,
    });
  }

  try {
    const r = await fetch(`https://api.dexscreener.com/tokens/v1/solana/${mint}`, {
      signal: AbortSignal.timeout(8000),
    });
    if (!r.ok) throw new Error(`DEX Screener HTTP ${r.status}`);
    const pairs = await r.json();

    // Paires où notre token est le token de base, la plus liquide d'abord.
    const best = (Array.isArray(pairs) ? pairs : [])
      .filter((p) => p.chainId === "solana" && p.baseToken && p.baseToken.address === mint)
      .sort((a, b) => ((b.liquidity && b.liquidity.usd) || 0) - ((a.liquidity && a.liquidity.usd) || 0))[0];

    if (!best) {
      return res.status(200).json({
        status: "unavailable",
        reason: "Aucune paire indexée par DEX Screener pour ce token.",
        mint,
        fetchedAt,
      });
    }

    return res.status(200).json({
      status: "ok",
      mint,
      fetchedAt,
      token: { name: best.baseToken.name, symbol: best.baseToken.symbol },
      pair: { address: best.pairAddress, dex: best.dexId, url: best.url },
      priceUsd: best.priceUsd ? Number(best.priceUsd) : null,
      change: best.priceChange || {},
      volume: best.volume || {},
      liquidityUsd: (best.liquidity && best.liquidity.usd) ?? null,
      fdv: best.fdv ?? null,
      marketCap: best.marketCap ?? null,
    });
  } catch (e) {
    return res.status(200).json({
      status: "unavailable",
      reason: e instanceof Error ? e.message : "Erreur inconnue",
      mint,
      fetchedAt,
    });
  }
};
