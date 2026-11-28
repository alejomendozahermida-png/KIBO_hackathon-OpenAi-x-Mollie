/* KIBO — branchement sur Supabase.
   Chargé après le script de l'app : il remplace les données de démo par les vraies et redirige les actions
   vers les Edge Functions. Sans connexion, l'écran de connexion propose aussi la démo. */
(() => {
  const SUPABASE_URL = 'https://zcjfviwumhoeqcgwmdwm.supabase.co';
  const SUPABASE_KEY = 'sb_publishable_oqmsC1F5gKhQVG4WZu8feA_D3l9P7g6'; // clé publique « publishable », faite pour le navigateur
  if (!window.supabase) return; // hors ligne au premier chargement : la démo reste utilisable
  const sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY);
  const PALETTE = ['coral', 'peri', 'sun', 'cyan', 'sage'];
  const KIND = { deposit_credit: 'Dépôt Mollie', stake: 'Mise', stake_refund: 'Mise rendue', reward: 'Reward', pot_share: 'Part du pot' };
  const KIND_COLOR = { deposit_credit: 'sun', stake: 'coral', stake_refund: 'cyan', reward: 'cyan', pot_share: 'peri' };
  const parisDay = (d = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Paris' }).format(d);
  const spanDays = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5) + 1;
  const initial = name => (name || '?').trim().charAt(0).toUpperCase();
  const ago = iso => {
    const m = Math.round((Date.now() - Date.parse(iso)) / 60000);
    if (m < 60) return `il y a ${Math.max(1, m)} min`;
    if (m < 1440) return `il y a ${Math.round(m / 60)} h`;
    return new Date(iso).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' });
  };

  let live = false, uid = null, me = null, myGroups = [], ownerOf = {};

  /* ---------- Petites aides d'interface ---------- */
  const toastEl = document.createElement('div');
  toastEl.setAttribute('role', 'status');
  toastEl.style.cssText = 'position:absolute;left:16px;right:16px;bottom:110px;z-index:70;background:var(--strong);color:var(--on-strong);border-radius:18px;padding:14px 16px;font-size:15px;line-height:1.4;display:none';
  $('#app').appendChild(toastEl);
  let toastTimer;
  function toast(msg) {
    toastEl.textContent = msg; toastEl.style.display = 'block';
    clearTimeout(toastTimer); toastTimer = setTimeout(() => { toastEl.style.display = 'none'; }, 4200);
  }
  async function call(name, body) {
    const { data, error } = await sb.functions.invoke(name, { body });
    if (error) {
      let msg = 'Connexion impossible. Réessaie.';
      try { const j = await error.context.json(); msg = j.error || j.message || msg; } catch (e) { /* réponse non JSON */ }
      throw new Error(msg);
    }
    return data;
  }
  const busy = (btn, on, label) => { if (!btn) return; btn.disabled = on; if (label) btn.dataset.label ??= btn.innerHTML; btn.innerHTML = on ? (label || btn.innerHTML) : (btn.dataset.label || btn.innerHTML); };

  /* ---------- Écran de connexion ---------- */
  const auth = document.createElement('section');
  auth.className = 'view v-full v-peri';
  auth.dataset.v = 'auth';
  auth.setAttribute('aria-label', 'Connexion');
  auth.innerHTML = `<div class="scroll" style="padding-bottom:32px">
      <div class="art"><img src="${LOGO}" alt="Logo KIBO"></div>
      <h2>Kibo</h2>
      <form id="authForm" style="margin-top:24px">
        <div class="field"><label for="aEmail" style="color:var(--ink)">Email</label><input class="input" id="aEmail" type="email" autocomplete="email" required></div>
        <div class="field"><label for="aPass" style="color:var(--ink)">Mot de passe</label><input class="input" id="aPass" type="password" autocomplete="current-password" minlength="6" required></div>
        <p id="aMsg" role="alert" style="min-height:22px;font-size:15px;margin:-8px 4px 16px"></p>
        <button class="btn light" type="submit" id="aLogin">Se connecter</button>
        <button class="btn" type="button" id="aSignup" style="margin-top:8px;background:rgba(255,255,255,.3);color:var(--ink)">Créer un compte</button>
        <button class="btn" type="button" id="aDemo" style="margin-top:8px;height:44px;font-size:16px;color:var(--ink)">Voir la démo</button>
      </form>
    </div>`;
  $('#app').insertBefore(auth, $('#party'));

  const authMsg = t => { $('#aMsg').textContent = t; };
  $('#authForm').addEventListener('submit', async e => {
    e.preventDefault();
    busy($('#aLogin'), true, 'Connexion…');
    const { error } = await sb.auth.signInWithPassword({ email: $('#aEmail').value.trim(), password: $('#aPass').value });
    busy($('#aLogin'), false);
    if (error) authMsg(error.message.includes('confirm') ? 'Confirme d\'abord ton email (lien reçu).' : 'Email ou mot de passe incorrect.');
  });
  $('#aSignup').addEventListener('click', async () => {
    const email = $('#aEmail').value.trim(), password = $('#aPass').value;
    if (!email || password.length < 6) return authMsg('Email et mot de passe de 6 caractères minimum.');
    busy($('#aSignup'), true, 'Création…');
    const { data, error } = await sb.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } });
    busy($('#aSignup'), false);
    if (error) return authMsg(error.message);
    if (!data.session) authMsg('Compte créé. Ouvre le lien reçu par email pour l\'activer.');
  });
  $('#aDemo').addEventListener('click', () => { stack = [onboarded ? 'home' : 'onboard']; render(); show(stack[0]); });

  /* ---------- Chargement des données ---------- */
  async function loadAll() {
    const day = parisDay();
    const [prof, wallet, parts, proofs, groups, ledger] = await Promise.all([
      sb.from('profiles').select('id, username').eq('id', uid).maybeSingle(),
      sb.from('wallet_summary').select('balance_kibo, total_deposited_cents').eq('user_id', uid).maybeSingle(),
      sb.from('challenge_participants').select('challenge_id, stake_cents, outcome, challenges(id, mode, group_id, owner_id, title, proof_source, proof_rule, target_value, unit, stake_cents, start_date, end_date, status)').eq('user_id', uid),
      sb.from('proofs').select('challenge_id, day, status, value, taken_at').eq('user_id', uid),
      sb.from('group_members').select('group_id, groups(id, name)').eq('user_id', uid),
      sb.from('token_ledger').select('kind, amount_kibo, created_at, challenge_id, challenges(title)').eq('user_id', uid).eq('status', 'confirmed').order('created_at', { ascending: false }).limit(40),
    ]);
    me = prof.data;
    balance = Math.round(Number(wallet.data?.balance_kibo ?? 0) * 100) / 100;
    myGroups = (groups.data ?? []).map(g => g.groups).filter(Boolean);
    const myProofs = proofs.data ?? [];

    const groupIds = myGroups.map(g => g.id);
    const joinable = groupIds.length
      ? (await sb.from('challenges').select('id, mode, group_id, owner_id, title, proof_source, proof_rule, target_value, unit, stake_cents, start_date, end_date, status').in('group_id', groupIds).eq('status', 'draft')).data ?? []
      : [];
    const mineIds = new Set((parts.data ?? []).map(p => p.challenge_id));
    const allGroupChallenges = [...(parts.data ?? []).map(p => p.challenges).filter(c => c && c.mode === 'group'), ...joinable.filter(c => !mineIds.has(c.id))];
    const gcIds = allGroupChallenges.map(c => c.id);
    const members = gcIds.length ? (await sb.from('challenge_participants').select('challenge_id, user_id, stake_cents, profiles(username)').in('challenge_id', gcIds)).data ?? [] : [];

    ownerOf = {};
    const list = [];
    (parts.data ?? []).forEach((p, i) => { if (p.challenges) list.push(toObj(p.challenges, p, myProofs, members, day, i)); });
    joinable.filter(c => !mineIds.has(c.id)).forEach((c, i) => list.push(toObj(c, null, myProofs, members, day, i + list.length)));
    OBJ.length = 0; OBJ.push(...list);
    if (!OBJ.includes(current)) current = OBJ[0] ?? current;

    MOVES.length = 0;
    MOVES.push(...(ledger.data ?? []).map(l => ({
      color: KIND_COLOR[l.kind] || 'sage',
      name: l.challenges?.title ? `${KIND[l.kind]} · ${l.challenges.title}` : KIND[l.kind],
      date: new Date(l.created_at).toLocaleDateString('fr-FR', { day: 'numeric', month: 'short' }),
      value: Math.round(Number(l.amount_kibo) * 100) / 100,
    })));

    streak = streakFrom(myProofs, day);
    weeksFrom(myProofs, list, day);
    await loadFeed(gcIds);
    paintProfile();
  }

  function toObj(c, part, myProofs, members, day, i) {
    const mine = myProofs.filter(p => p.challenge_id === c.id);
    const todayProof = mine.find(p => p.day === day);
    const people = members.filter(m => m.challenge_id === c.id);
    let status = 'run';
    if (!part) status = 'join';
    else if (c.status === 'draft') status = 'draft';
    else if (c.status === 'settled' || part.outcome !== 'active') status = part.outcome === 'failed' ? 'ko' : 'ok';
    ownerOf[c.id] = c.owner_id === uid;
    return {
      id: c.id,
      mode: c.mode,
      color: PALETTE[i % PALETTE.length],
      name: c.title,
      src: c.proof_source,
      unit: c.unit || '',
      value: Number(todayProof?.value ?? 0),
      target: c.target_value === null ? null : Number(c.target_value),
      done: mine.filter(p => p.status === 'valid' || p.status === 'to_review').length,
      total: spanDays(c.start_date, c.end_date),
      stake: c.stake_cents / 100,
      status,
      today: todayProof && ['valid', 'to_review'].includes(todayProof.status) ? 'done' : 'todo',
      at: todayProof ? new Date(todayProof.taken_at).toTimeString().slice(0, 5) : '',
      rule: c.proof_rule,
      members: people.map(m => initial(m.profiles?.username)),
      pot: c.mode === 'group' ? people.reduce((s, m) => s + m.stake_cents, 0) / 100 : null,
      endDate: c.end_date,
    };
  }

  function streakFrom(proofs, day) {
    const valid = new Set(proofs.filter(p => p.status === 'valid' || p.status === 'to_review').map(p => p.day));
    let n = 0;
    let d = valid.has(day) ? day : new Date(Date.parse(`${day}T12:00:00Z`) - 864e5).toISOString().slice(0, 10);
    while (valid.has(d)) { n++; d = new Date(Date.parse(`${d}T12:00:00Z`) - 864e5).toISOString().slice(0, 10); }
    return n;
  }

  function weeksFrom(proofs, objs, day) {
    const end = Date.parse(`${day}T12:00:00Z`);
    WEEKS.length = 0;
    for (let w = 7; w >= 0; w--) {
      const to = end - w * 7 * 864e5, from = to - 6 * 864e5;
      let expected = 0, ok = 0;
      objs.filter(o => o.status !== 'join' && o.status !== 'draft').forEach(o => {
        const s = Date.parse(`${o.endDate}T12:00:00Z`) - (o.total - 1) * 864e5, e = Date.parse(`${o.endDate}T12:00:00Z`);
        for (let t = Math.max(from, s); t <= Math.min(to, e); t += 864e5) expected++;
      });
      ok = proofs.filter(p => (p.status === 'valid' || p.status === 'to_review') && Date.parse(`${p.day}T12:00:00Z`) >= from && Date.parse(`${p.day}T12:00:00Z`) <= to).length;
      WEEKS.push({ l: `S${8 - w}`, v: expected ? Math.min(100, Math.round(ok / expected * 100)) : 0 });
    }
  }

  async function loadFeed(gcIds) {
    FEED.length = 0;
    if (!gcIds.length) return;
    const [{ data: rows }, { data: myVotes }] = await Promise.all([
      sb.from('proofs').select('id, user_id, day, status, value, source, storage_path, ai_confidence, ai_verdict, taken_at, challenges(title, unit), profiles!proofs_user_id_fkey(username)')
        .in('challenge_id', gcIds).order('taken_at', { ascending: false }).limit(20),
      sb.from('proof_votes').select('proof_id, approve').eq('voter_id', uid),
    ]);
    const voted = new Map((myVotes ?? []).map(v => [v.proof_id, v.approve ? 'yes' : 'no']));
    const paths = (rows ?? []).map(r => r.storage_path).filter(Boolean);
    const urls = paths.length ? (await sb.storage.from('proofs').createSignedUrls(paths, 3600)).data ?? [] : [];
    const urlOf = new Map(urls.map(u => [u.path, u.signedUrl]));
    (rows ?? []).forEach(r => {
      const name = r.profiles?.username || 'Membre';
      const base = { proofId: r.id, who: initial(name), name, obj: r.challenges?.title || '', ago: ago(r.taken_at), cheers: 0, img: urlOf.get(r.storage_path) || null };
      if (r.status === 'to_review' && r.user_id !== uid) {
        FEED.push({ ...base, kind: 'review', conf: String(r.ai_confidence ?? '').replace('.', ','), why: r.ai_verdict?.raison || '', vote: voted.get(r.id) });
      } else if (r.source === 'strava') {
        FEED.push({ ...base, kind: 'strava', km: `${String(r.value ?? 0).replace('.', ',')} km`, time: r.day, pace: 'Strava' });
      } else if (r.value !== null && r.source === 'health') {
        FEED.push({ ...base, kind: 'steps', steps: Math.round(Number(r.value)).toLocaleString('fr-FR') });
      } else {
        FEED.push({ ...base, kind: 'photo', color: 'peri' });
      }
    });
  }

  function paintProfile() {
    const name = me?.username || 'Moi';
    $$('.me').forEach(el => { el.textContent = initial(name); });
    const who = $('.who h3'); if (who) who.textContent = name.split('-')[0];
    const handle = $('.who small'); if (handle) handle.textContent = `@${name}`;
  }

  /* ---------- Groupe : créer, inviter, rejoindre ---------- */
  function paintGroupHead() {
    const g = myGroups[0];
    const title = $('[data-v="group"] .hero h2');
    const box = $('#groupSetup') || (() => {
      const d = document.createElement('div'); d.id = 'groupSetup';
      $('[data-v="group"] .hero').appendChild(d); return d;
    })();
    if (!live) { box.innerHTML = ''; return; }
    if (g) {
      title.textContent = g.name;
      box.innerHTML = '';
      return;
    }
    title.textContent = 'Groupe';
    box.innerHTML = `<form id="groupForm" style="display:flex;gap:8px;margin-top:16px"><label class="sr" for="gName" style="position:absolute;left:-9999px">Nom du groupe</label>
      <input class="input" id="gName" placeholder="Nom du groupe" minlength="2" maxlength="40" required style="flex:1"><button class="round dark" aria-label="Créer le groupe">${icon('plus')}</button></form>`;
    $('#groupForm').addEventListener('submit', async e => {
      e.preventDefault();
      const id = crypto.randomUUID();
      const { error } = await sb.from('groups').insert({ id, name: $('#gName').value.trim(), created_by: uid });
      if (error) return toast('Création impossible. Réessaie.');
      await refresh('group'); toast('Groupe créé. Invite tes amis avec le bouton Inviter.');
    });
  }
  async function invite() {
    const g = myGroups[0];
    if (!g) return toast('Crée d\'abord un groupe.');
    const link = `${location.origin}${location.pathname}?join=${g.id}`;
    try {
      if (navigator.share) await navigator.share({ title: 'KIBO', text: `Rejoins « ${g.name} » sur KIBO`, url: link });
      else { await navigator.clipboard.writeText(link); toast('Lien d\'invitation copié.'); }
    } catch (e) { /* partage annulé */ }
  }

  /* ---------- Actions redirigées vers le serveur ---------- */
  const usesCamera = o => o.src !== 'strava';
  const fileInput = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/*' });
  fileInput.setAttribute('capture', 'environment');
  fileInput.hidden = true;
  document.body.appendChild(fileInput);
  let lastVerdict = null;

  async function compress(file) {
    const img = await createImageBitmap(file);
    const s = Math.min(1, 1280 / Math.max(img.width, img.height));
    const cv = Object.assign(document.createElement('canvas'), { width: Math.round(img.width * s), height: Math.round(img.height * s) });
    cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
    return await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.82));
  }
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0];
    fileInput.value = '';
    if (!file) { $('#shutter').disabled = false; return; }
    $('#camFeed').classList.add('scanning');
    $('#camRule').innerHTML = '<b>L\'œil vérifie ta photo…</b>';
    try {
      const path = `${uid}/${current.id}/${parisDay()}.jpg`;
      const up = await sb.storage.from('proofs').upload(path, await compress(file), { upsert: true, contentType: 'image/jpeg' });
      if (up.error) throw new Error('Envoi de la photo impossible.');
      lastVerdict = await call('verify-proof', { challenge_id: current.id });
      const v = lastVerdict;
      $('#verdict h3').textContent = { valid: 'Preuve validée', rejected: 'Preuve refusée', to_review: current.mode === 'group' ? 'Ton groupe va voter' : 'Pas sûr, reprends la photo' }[v.status];
      $('#verdict .conf b').textContent = String(v.confiance).replace('.', ',');
      $('#verdict .grab').insertAdjacentHTML('afterend', '');
      let why = $('#verdict p.why'); if (!why) { why = document.createElement('p'); why.className = 'why'; $('#verdict h3').after(why); }
      why.textContent = v.raison;
      $('#verdict').classList.add('show'); buzz(20);
    } catch (err) {
      toast(err.message); $('#shutter').disabled = false; resetCamera();
    } finally {
      $('#camFeed').classList.remove('scanning');
    }
  });

  async function refresh(view) {
    await loadAll();
    render();
    if (view) { stack = [view]; show(view); }
    paintGroupHead(); paintCreate();
  }

  // Formulaire de création : choix « Moi seul » ou un groupe
  function paintCreate() {
    let f = $('#forWho');
    if (!live || !myGroups.length) { if (f) f.remove(); return; }
    if (!f) {
      f = document.createElement('div'); f.className = 'field'; f.id = 'forWho';
      $('[data-v="create"] .field').before(f);
    }
    f.innerHTML = `<span class="fl" id="whoL">Pour</span><div class="chips" role="radiogroup" aria-labelledby="whoL" data-group="who">
      <button class="pick" role="radio" aria-checked="true" data-val="solo">Moi seul</button>
      ${myGroups.map(g => `<button class="pick" role="radio" aria-checked="false" data-val="${g.id}">${esc(g.name)}</button>`).join('')}</div>`;
  }

  async function createChallenge() {
    const template = document.querySelector('[data-template].selected')?.dataset.template || 'custom';
    const src = checked('src')?.dataset.val || 'photo';
    const title = $('#cTitle').value.trim();
    const targetOn = !$('#goalTargetField').hidden;
    const target = targetOn ? Number($('#goalTarget').value) : null;
    const unit = targetOn ? $('#goalUnit').value : null;
    const rule = $('#goalRule').value.trim();
    if (!title || !rule || (targetOn && (!Number.isFinite(target) || target <= 0))) {
      toast('Renseigne le nom, la preuve et une cible valide.');
      return;
    }
    const who = $('#forWho') ? checked('who')?.dataset.val : 'solo';
    const body = {
      action: 'create', mode: who && who !== 'solo' ? 'group' : 'solo',
      group_id: who && who !== 'solo' ? who : null, title,
      proof_source: src, proof_rule: rule, target_value: target, unit,
      stake_cents: Number(checked('stake').dataset.val) * 100,
      days: Number(checked('dur').dataset.val),
    };
    await call('challenge', body);
    await refresh('home');
    toast(body.mode === 'group' ? 'Défi créé. Lance-le quand ton groupe a rejoint.' : 'Défi lancé. Première preuve aujourd\'hui.');
  }

  function selectGoalTemplate(t) {
    const defs = {
      run: ['Course à pied','strava',true,5,'km','Distance par jour','Une course synchronisée depuis Strava'],
      gym: ['Musculation / salle','photo',false,1,'pages','Cible','Photo de toi dans une salle de sport avec un équipement visible'],
      screen: ['Temps d’écran','photo',true,120,'min','Temps maximum par jour','Capture du rapport Temps d’écran de l’iPhone montrant la durée totale'],
      water: ['Consommation d’eau','photo',true,8,'verres','Verres par jour','Photo des verres d’eau consommés dans la journée; l’IA en compte le nombre'],
      wake: ['Réveil','photo',false,1,'pages','Cible','Photo de toi face au miroir de la salle de bain dès ton réveil'],
      custom: ['','photo',true,1,'pages','Cible personnalisée','Décris la preuve attendue'],
    };
    const [title,src,hasTarget,target,unit,label,rule]=defs[t];
    if (t === 'screen') fileInput.removeAttribute('capture'); else fileInput.setAttribute('capture','environment');
    $$('[data-template]').forEach(b=>b.classList.toggle('selected',b.dataset.template===t));
    $('#cTitle').value=title;
    $('#goalSourceField').hidden=t!=='custom';
    $('#goalTargetField').hidden=!hasTarget;
    $('#goalTargetLabel').textContent=label;
    $('#goalTarget').value=target;
    $('#goalUnit').value=unit;
    $('#goalRule').value=rule;
    $('#goalHint').textContent=t==='screen'?'La PWA ne lit pas Screen Time directement : importe une capture du rapport iPhone comme preuve.':t==='water'?'Prends une photo où les verres consommés sont visibles ensemble.':'';
    const radio=$(`[data-group="src"] [data-val="${src}"]`);
    if(radio) { $$('[data-group="src"] [role="radio"]').forEach(x=>x.setAttribute('aria-checked',String(x===radio))); }
  }
  document.addEventListener('click',e=>{
    const t=e.target.closest('[data-template]');
    if(t){e.preventDefault();selectGoalTemplate(t.dataset.template);}
  });

  // Redéfinitions : actives seulement une fois connecté
  const demo = { castVote, renderDetail, shoot, renderWallet };
  renderWallet = () => {
    demo.renderWallet();
    const chip = $('[data-v="wallet"] .money .m:nth-child(2) .chip');
    if (chip) chip.hidden = live;
    if (live) $('#balEur').textContent = eur(balance);
  };
  castVote = (i, val) => {
    if (!live) return demo.castVote(i, val);
    const p = FEED[i];
    p.vote = val; renderGroup();
    call('cast-vote', { proof_id: p.proofId, approve: val === 'yes' })
      .then(r => { buzz(20); if (r.status !== 'to_review') toast(r.status === 'valid' ? 'Preuve validée par le groupe.' : 'Preuve refusée par le groupe.'); })
      .catch(err => { p.vote = undefined; renderGroup(); toast(err.message); });
  };
  shoot = () => {
    if (!live) return demo.shoot();
    $('#shutter').disabled = true;
    fileInput.click();
    setTimeout(() => { if (!fileInput.files.length && !$('#camFeed').classList.contains('scanning')) $('#shutter').disabled = false; }, 1500);
  };
  renderDetail = () => {
    demo.renderDetail();
    const o = current;
    if (!o) return;
    if (usesCamera(o) && o.status === 'run' && o.today !== 'done') {
      $('#detailDock').innerHTML = `<button class="btn light" data-go="camera">${icon('camera')}Prendre la photo</button>`;
    }
    if (!live) return;
    if (o.status === 'draft') {
      $('#detailDock').innerHTML = ownerOf[o.id]
        ? `<button class="btn cyan" id="lockBtn">Lancer le défi · ${o.members.length} membre${o.members.length > 1 ? 's' : ''}</button>`
        : '<button class="btn ghost" disabled>En attente du lancement</button>';
    }
    if (o.status === 'join') $('#detailDock').innerHTML = `<button class="btn cyan" id="joinBtn">Rejoindre · ${o.stake} €</button>`;
  };

  document.addEventListener('click', async e => {
    if (!live) return;
    const t = e.target.closest('button'); if (!t || t.disabled) return;
    const intercept = fn => { e.stopImmediatePropagation(); e.preventDefault(); return fn(); };
    try {
      if (t.dataset.sync || t.id === 'syncBtn') return intercept(async () => {
        const o = t.dataset.sync ? OBJ.find(x => x.id === t.dataset.sync) : current;
        if (usesCamera(o)) { current = o; stack = ['home', 'detail']; render(); return go('camera'); }
        busy(t, true, 'Synchronisation…');
        const r = await call('strava-sync', {});
        if (!r.connected) { const { url } = await call('strava-connect', {}); location.href = url; return; }
        const res = r.results.find(x => x.challenge_id === o.id);
        await refresh();
        if (res?.status === 'valid') { const left = OBJ.filter(x => x.status === 'run' && x.today === 'todo').length; show('home'); celebrate(OBJ.find(x => x.id === o.id) || o, left); }
        else toast(res ? `${String(res.km).replace('.', ',')} km aujourd'hui sur ${res.target}.` : 'Aucune course Strava aujourd\'hui.');
        busy(t, false);
      });
      if (t.id === 'vDone') return intercept(async () => {
        const ok = lastVerdict?.status === 'valid';
        await refresh('home');
        if (ok) { const o = OBJ.find(x => x.id === current.id) || current; celebrate(o, OBJ.filter(x => x.status === 'run' && x.today === 'todo').length); }
      });
      if (t.id === 'payBtn') return intercept(async () => {
        busy(t, true, 'Ouverture de Mollie…');
        const { checkout_url } = await call('create-deposit', { amount_cents: Number(checked('dep').dataset.val) * 100 });
        location.href = checkout_url;
      });
      if (t.id === 'cfYes') return intercept(async () => {
        $('#confirm').close();
        busy($('#launchBtn'), true, 'Lancement…');
        try { await createChallenge(); } finally { busy($('#launchBtn'), false); }
      });
      if (t.id === 'lockBtn') return intercept(async () => { await call('challenge', { action: 'lock', challenge_id: current.id }); await refresh('home'); toast('C\'est parti ! Personne ne peut plus quitter le défi.'); });
      if (t.id === 'joinBtn') return intercept(async () => { await call('challenge', { action: 'join', challenge_id: current.id }); await refresh('group'); toast('Tu as rejoint le défi.'); });
      if (t.getAttribute('aria-label') === 'Inviter un membre') return intercept(invite);
      if (t.id === 'logoutBtn') return intercept(async () => { await sb.auth.signOut(); });
    } catch (err) {
      busy(t, false); toast(err.message);
    }
  }, true);

  /* ---------- Session ---------- */
  function addLogout() {
    if ($('#logoutBtn')) return;
    const list = $$('[data-v="profile"] .list').pop();
    list?.insertAdjacentHTML('beforeend', `<button class="lrow" id="logoutBtn"><span class="sq" style="background:var(--card-2);color:var(--text)">${icon('back')}</span><div><strong>Se déconnecter</strong></div></button>`);
  }

  async function onSession(session) {
    if (!session) {
      live = false; uid = null;
      stack = ['auth']; show('auth');
      return;
    }
    if (live && uid === session.user.id) return;
    live = true; uid = session.user.id;
    addLogout();
    const params = new URLSearchParams(location.search);
    const join = params.get('join');
    if (join) await sb.from('group_members').insert({ group_id: join, user_id: uid }); // déjà membre : ignoré
    try {
      await refresh(params.get('depot') ? 'wallet' : join ? 'group' : (onboarded ? 'home' : 'onboard'));
    } catch (err) {
      toast('Chargement impossible. Vérifie ta connexion.');
    }
    if (params.get('depot')) toast('Paiement reçu : tes KIBO arrivent dès que Mollie confirme.');
    if (params.get('strava') === 'ok') { toast('Strava connecté.'); call('strava-sync', {}).then(() => refresh()).catch(() => {}); }
    if (params.get('strava') && params.get('strava') !== 'ok') toast('Connexion Strava annulée.');
    if ([...params.keys()].length) history.replaceState(null, '', location.pathname);
  }

  sb.auth.onAuthStateChange((_event, session) => { setTimeout(() => onSession(session), 0); });
})();
