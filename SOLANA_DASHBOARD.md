# Dashboard token Solana — module d'intégration

Affiche prix, variations, volume, liquidité, FDV et graphique en chandeliers du token **KIBO** (Mint : `5r8SA7r2mrvJzTCvtT8k4odoWChmwQLFiCa1FKMfpump`).
Sources : DEX Screener (marché, sans clé) + Birdeye (bougies OHLCV, clé gratuite).
Aucune dépendance npm, aucun build : fonctionne avec le site statique `web/` hébergé sur Vercel.

## Contenu
| Fichier | Rôle |
|---|---|
| `web/api/market.js` | Fonction Vercel : marché via DEX Screener |
| `web/api/ohlcv.js` | Fonction Vercel : bougies via Birdeye (clé côté serveur) |
| `web/solana-section.html` | Section HTML + CSS + JS autonome à coller dans `index.html` |

## Intégration (≈ 5 min)
1. Copier `web/api/market.js` et `web/api/ohlcv.js` dans le dossier `web/api/` du projet
   (Vercel : « Root Directory » du projet = `web`, sinon placer `api/` à la racine déployée).
2. Dans Vercel → Project → Settings → Environment Variables, ajouter :
   - `SOLANA_TOKEN_MINT` = `5r8SA7r2mrvJzTCvtT8k4odoWChmwQLFiCa1FKMfpump`
   - `BIRDEYE_API_KEY` = clé générée sur https://bds.birdeye.so (onglet **Security** → Generate key)
   Puis redéployer. **Ne jamais mettre la clé dans le code ni dans Git.**
3. Coller le contenu de `web/solana-section.html` dans `web/index.html`, à l'endroit voulu.
4. Si le service worker (`sw.js`) met des fichiers en cache, vérifier qu'il ne met pas `/api/*` en cache.

## Test en local
`npx vercel dev` dans `web/` (avec un `.env.local` contenant les deux variables), puis ouvrir la page.
Tester directement : `/api/market` et `/api/ohlcv?interval=5m`.

## Comportement
- Cache CDN : 20 s (marché) et 30 s (bougies), partagé entre tous les visiteurs.
- Si DEX Screener n'a pas de paire exploitable, ou si Birdeye refuse (forfait), la section affiche « indisponible » avec la raison.
- Le graphique n'affiche que de vraies bougies OHLCV (les périodes vides avant le premier échange sont retirées).
- Token de test à très faible liquidité : afficher les horodatages et ne pas présenter les chiffres comme une garantie de valeur.

## Pas encore inclus
Transactions récentes et nombre de holders : à valider selon ce que le forfait Birdeye autorise.
