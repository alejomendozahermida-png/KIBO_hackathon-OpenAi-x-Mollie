/* KIBO — vrai cours du token sur Solana dans le wallet (via /api/market et /api/ohlcv).
   Si l'API ne répond pas, le graphique de démo reste affiché avec sa pastille « démo ». */
(() => {
  const RANGE_OF = { '7J': '1h', '1M': '1d', '3M': '7d', Tout: '30d' };
  const LABEL = { '7J': '1 h', '1M': '1 j', '3M': '7 j', Tout: '30 j' };
  const cache = {};
  let market = null;
  const demoDraw = drawPrice;

  const fmt = n => (n == null || !Number.isFinite(n) ? '—' : n < 0.01 ? `$${Number(n).toPrecision(3)}` : `$${n.toFixed(4)}`);
  const usd0 = n => (n == null ? '—' : `${Math.round(n).toLocaleString('fr-FR')} $`);
  async function getJSON(url) {
    const r = await fetch(url, { cache: 'no-store' });
    if (!r.ok) throw new Error(String(r.status));
    return r.json();
  }
  const real = () => market && market.status === 'ok';

  function paintMeta() {
    const chip = $('#v-wallet-demo') || $('[data-v="wallet"] .chartpanel h3 .chip');
    if (chip) { chip.id = 'v-wallet-demo'; chip.hidden = real(); }
    $$('#ranges button').forEach(b => { b.dataset.label ??= b.textContent; b.textContent = real() ? LABEL[b.dataset.r] : b.dataset.label; });
    let note = $('#mktNote');
    if (!note) {
      note = document.createElement('p'); note.id = 'mktNote'; note.className = 'demo';
      $('#ranges').after(note);
    }
    note.textContent = '';
    if (!real()) return;
    note.append(`Vol. 24 h ${usd0(market.volume && market.volume.h24)} · `);
    const a = document.createElement('a');
    a.href = market.pair.url; a.target = '_blank'; a.rel = 'noreferrer';
    a.textContent = `${market.pair.dex} ↗`;
    a.style.color = 'inherit';
    note.append(a);
  }

  function drawReal(points) {
    const box = $('#plot'), W = box.clientWidth || 326, H = 150, pad = 14;
    const v = points.length > 1 ? points : [points[0], points[0]];
    const mn = Math.min(...v.map(p => p.v)), mx = Math.max(...v.map(p => p.v));
    const X = i => (i / (v.length - 1)) * W;
    const Y = x => (mx === mn ? H / 2 : H - pad - ((x - mn) / (mx - mn)) * (H - 2 * pad));
    const line = 'M' + v.map((p, i) => `${X(i).toFixed(1)},${Y(p.v).toFixed(1)}`).join(' L');
    const last = v.length - 1;
    box.innerHTML = `<svg viewBox="0 0 ${W} ${H}">
      <path d="${line} L${W},${H} L0,${H}Z" fill="${C.coral}"/>
      <path d="${line}" fill="none" stroke="${C.ink}" stroke-width="2" stroke-linejoin="round"/>
      <circle cx="${X(last)}" cy="${Y(v[last].v)}" r="6" fill="${C.ink}" stroke="${C.white}" stroke-width="2"/>
      <line id="cl" y1="0" y2="${H}" stroke="${C.ink}" stroke-opacity=".35" opacity="0"/><circle id="cd" r="6" fill="${C.white}" stroke="${C.ink}" stroke-width="2.5" opacity="0"/></svg>`;
    const delta = (a, b) => { const p = a ? (b / a - 1) * 100 : 0; $('#pxDelta').textContent = (p >= 0 ? '+' : '−') + Math.abs(p).toFixed(1).replace('.', ',') + ' %'; };
    const reset = () => { $('#px').textContent = fmt(market.priceUsd ?? v[last].v); delta(v[0].v, v[last].v); };
    reset();
    const s = box.firstElementChild, cl = $('#cl', s), cd = $('#cd', s);
    const move = e => {
      const b = s.getBoundingClientRect(), i = Math.round(Math.max(0, Math.min(1, (e.clientX - b.left) / b.width)) * last);
      cl.setAttribute('x1', X(i)); cl.setAttribute('x2', X(i)); cl.setAttribute('opacity', 1);
      cd.setAttribute('cx', X(i)); cd.setAttribute('cy', Y(v[i].v)); cd.setAttribute('opacity', 1);
      $('#px').textContent = fmt(v[i].v); delta(v[0].v, v[i].v);
    };
    s.addEventListener('pointermove', move); s.addEventListener('pointerdown', move);
    s.addEventListener('pointerleave', () => { cl.setAttribute('opacity', 0); cd.setAttribute('opacity', 0); reset(); });
  }

  drawPrice = () => {
    if (!real()) return demoDraw();
    const k = range, c = cache[k];
    if (!c) {
      drawReal([{ v: market.priceUsd }]);
      getJSON(`/api/ohlcv?range=${RANGE_OF[k]}`)
        .then(d => { cache[k] = d; }, () => { cache[k] = { status: 'unavailable', candles: [] }; })
        .then(() => { if (range === k) drawPrice(); });
      return;
    }
    const pts = (c.candles || []).map(x => ({ v: Number(x.close), t: x.time }));
    drawReal(pts.length ? pts : [{ v: market.priceUsd }]);
  };

  async function refresh() {
    try { market = await getJSON('/api/market'); } catch (e) { market = null; }
    Object.keys(cache).forEach(k => delete cache[k]);
    paintMeta();
    if ($('[data-v="wallet"]').classList.contains('on')) drawPrice();
  }
  refresh();
  setInterval(refresh, 30000);
})();
