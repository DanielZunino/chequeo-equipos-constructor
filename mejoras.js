/* MEJORAS CHEQUEO DE EQUIPOS CONSTRUCTOR CENTER · Creado por Daniel Zunino · Integra Prevención SpA
   - Documentos: foto + fecha SOLO la primera vez; silencio mientras estén vigentes; aviso a 15 días; se piden de nuevo al vencer.
   - Identificación más corta (RUT recordado, equipo de siempre, marca y rampla recordadas).
   - Plataforma fluida (sin recargar la pantalla en cada toque, sin saltos al inicio).
   - Envío en cola: funciona sin internet, por partes, con reintentos y sin duplicados.
   - 02-12-2026: documentos en foto o PDF, certificado de anotaciones cada 3 meses, destinatarios fijos + sucursal + buscador, firma más alta. */
(function () {
  'use strict';
  if (typeof S === 'undefined' || typeof render !== 'function' || typeof LS === 'undefined') return;
  const DIAS_DOC = 15, PREF = 'cc_cache_', NOMD = { soap: 'Seguro obligatorio (SOAP)', permiso: 'Permiso de circulación', rt: 'Revisión técnica' }, KD = ['soap', 'permiso', 'rt'];
  const st = document.createElement('style');
  st.textContent = '.docok{background:#E3F4E4;border-radius:12px;padding:10px 12px;margin-top:10px}.docw{background:#FFF0E0;border-radius:12px;padding:10px 12px;margin-top:10px}.doc{margin-top:4px}.doc .ph{margin-top:6px}#net{position:fixed;left:50%;transform:translateX(-50%);top:72px;z-index:30;background:#E65100;color:#fff;font-weight:700;font-size:13px;padding:6px 14px;border-radius:99px;box-shadow:0 3px 10px #0004;display:none;max-width:92vw;text-align:center}.toast{position:fixed;left:16px;right:16px;bottom:90px;z-index:31;max-width:600px;margin:auto;box-shadow:0 4px 18px #0003}';
  document.head.appendChild(st);
  const net = document.createElement('div'); net.id = 'net'; net.textContent = '📵 Sin internet: puedes seguir; se guarda en tu teléfono'; document.body.appendChild(net);
  const pintaNet = () => { net.style.display = navigator.onLine ? 'none' : 'block'; };
  addEventListener('offline', pintaNet); addEventListener('online', () => { pintaNet(); flush(); }); pintaNet();
  const toast = (t, ok) => { const d = document.createElement('div'); d.className = 'info toast' + (ok ? '' : ' x'); d.textContent = t; document.body.appendChild(d); setTimeout(() => d.remove(), 3600); };
  const lsGet = k => { try { return localStorage.getItem(k); } catch (e) { return null; } };
  const lsSet = (k, v) => { try { _setItem.call(localStorage, k, v); } catch (e) {} };
  const lsJ = k => { try { return JSON.parse(lsGet(k)); } catch (e) { return null; } };
  const mi = s => String(s == null ? '' : s).replace(/\D/g, '').replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const _setItem = Storage.prototype.setItem, _remItem = Storage.prototype.removeItem;

  // ---------- almacenamiento local (IndexedDB con respaldo en memoria)
  const mem = {};
  const idb = (() => { let db;
    const open = () => db ? Promise.resolve(db) : new Promise((ok, no) => { const r = indexedDB.open('cc_chequeo', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => { db = r.result; ok(db); }; r.onerror = () => no(r.error); });
    const tx = (m, f) => open().then(d => new Promise((ok, no) => { const t = d.transaction('kv', m), q = f(t.objectStore('kv')); t.oncomplete = () => ok(q && q.result); t.onerror = () => no(t.error); }));
    return { get: k => tx('readonly', s => s.get(k)).catch(() => mem[k]), set: (k, v) => { mem[k] = v; return tx('readwrite', s => s.put(v, k)).catch(() => {}); }, del: k => { delete mem[k]; return tx('readwrite', s => s.delete(k)).catch(() => {}); }, keys: () => tx('readonly', s => s.getAllKeys()).catch(() => Object.keys(mem)) }; })();

  // ---------- red: tiempo máximo + caché de lecturas (para trabajar sin internet)
  const conTimeout = (url, opt, ms) => { const c = new AbortController(), t = setTimeout(() => c.abort(), ms); return fetch(url, Object.assign({ signal: c.signal }, opt)).finally(() => clearTimeout(t)); };
  const venc = d => { if (d && d.ok && !d.nuevo && d.ultimo) KD.forEach(k => { const dv = dias(d.ultimo[k]); if (dv != null && dv < 0) d.ultimo[k] = ''; }); return d; };   // vencido: se pide de nuevo
  window.api = async function (params) {
    const ck = PREF + JSON.stringify(params);
    try {
      const d = await (await conTimeout(SCRIPT_URL + '?' + new URLSearchParams(params), {}, 15000)).json();
      if (d && d.ok) { try { _setItem.call(localStorage, ck, JSON.stringify(d)); } catch (e) {} }
      if (params.rut && d && d.ok) { const u = lsJ('cc_ult_' + rutKey(params.rut)); if (u && u.patente) window.api({ patente: u.patente }).catch(() => {}); }   // deja listo el equipo de siempre para trabajar sin internet
      return venc(d);
    } catch (e) { const c = lsJ(ck); if (c) { c._cache = true; return venc(c); } throw e; }
  };

  // ---------- envío en cola (por partes, con reintentos, sin duplicados)
  const uid = () => (window.crypto && crypto.randomUUID ? crypto.randomUUID() : Date.now().toString(36) + Math.random().toString(36).slice(2)).replace(/-/g, '');
  let PEND = 0; const enCurso = {}, enLinea = new Set(); let DF = {}, docEdit = {};
  async function post(o, ms) { let err; for (let k = 0; k < 3; k++) { try { return await (await conTimeout(SCRIPT_URL, { method: 'POST', body: JSON.stringify(o) }, ms || 20000)).json(); } catch (e) { err = e; if (!navigator.onLine) break; await new Promise(r => setTimeout(r, 700 * (k + 1))); } } throw err; }
  function intentar(id) {
    if (enCurso[id]) return enCurso[id];
    const p = (async () => {
      try {
        if (!navigator.onLine) return null;
        const rec = mem['out_' + id] || await idb.get('out_' + id); if (!rec) return null;
        rec.sent = rec.sent || {}; const txt = JSON.stringify(rec.body), N = 45000, n = Math.ceil(txt.length / N);
        for (let i = 0; i < n; i++) { if (rec.sent[i]) continue; const r = await post({ api: 'parte', envio: id, i, n, d: txt.slice(i * N, (i + 1) * N) }); if (!r || !r.ok) throw 'parte'; rec.sent[i] = 1; await idb.set('out_' + id, rec); prog(i + 1, n); }
        const d = await post({ api: 'commit', envio: id, n }, 70000);
        if (d && d.ok) { await idb.del('out_' + id); PEND = Math.max(0, PEND - 1); return d; }
        if (d && d.faltan) { d.faltan.forEach(i => delete rec.sent[i]); await idb.set('out_' + id, rec); }
        return null;
      } catch (e) { return null; } finally { delete enCurso[id]; }
    })();
    enCurso[id] = p; p.then(d => { if (d) alListo(id, d); }); return p;
  }
  const prog = (i, n) => { const e = document.getElementById('prog-env'); if (e) e.textContent = 'Enviando… ' + Math.round(i / n * 100) + '%'; };
  async function enviarCola(body) {
    const id = body.envio;
    clearTimeout(_gt); await idb.set('out_' + id, { id, body, t: Date.now() }); idb.del('draft_media'); PEND++; enLinea.add(id);
    let d = null; try { d = await Promise.race([intentar(id), new Promise(r => setTimeout(() => r(null), 22000))]); } finally { enLinea.delete(id); }
    return d || { ok: true, pendiente: true, codigo: '', link: '', enviados: [], sinCorreo: [], _envio: id };
  }
  function alListo(id, d) {
    if (S.fin && S.fin.pendiente && S.fin._envio === id) { S.fin = Object.assign({}, d, { resultado: S.fin.resultado }); $('#app').innerHTML = vFin(); VOZ.say('Tu chequeo se envió correctamente.'); }
    else if (!enLinea.has(id)) toast('✅ Chequeo pendiente enviado' + (d.codigo ? ': ' + d.codigo : ''), true);
  }
  async function flush() { if (!navigator.onLine) return; const ks = (await idb.keys()).filter(k => String(k).startsWith('out_')); PEND = ks.length; ks.forEach(k => intentar(String(k).slice(4))); }
  window.reintentarEnvio = () => { toast('Intentando enviar…', true); flush(); };
  setInterval(flush, 20000); setTimeout(flush, 1500);

  const _say = VOZ.say; VOZ.say = function (t, e) { if (S.fin && S.fin.pendiente && /Chequeo enviado/.test(t)) t = 'Chequeo guardado en tu teléfono. Se enviará solo cuando tengas internet.'; return _say(t, e); };
  const _vFin = window.vFin;
  window.vFin = function () { const f = S.fin || {};
    if (!f.ok) return '<div class="card center"><div class="spin"></div><p>Enviando informe…</p><div id="prog-env" class="mut small"></div><p class="small mut">Si no hay buena señal, se guarda en tu teléfono y se envía solo.</p></div>';
    if (f.pendiente) return '<div class="card center"><div class="big">📲</div><h2>Chequeo guardado en tu teléfono</h2><p class="m">Aún no hay buena señal. <b>Se enviará solo</b> apenas tengas internet. Puedes cerrar la app o revisar otro equipo.</p><div class="info" id="prog-env">Pendiente de envío…</div><div style="height:10px"></div><button class="btn am" onclick="reintentarEnvio()">Reintentar ahora</button><div style="height:10px"></div><button class="btn gh" onclick="nuevo()">Revisar otro equipo</button></div>';
    return _vFin(); };
  const _vRut = window.vRut;
  window.vRut = function () { const h = _vRut(); return (PEND ? '<div class="info w" style="margin-bottom:12px">📲 Tienes ' + PEND + ' chequeo(s) guardado(s) esperando internet. Se envían solos.</div>' : '') + h; };

  // ---------- borrador liviano (se escribe en pausa; las fotos van a IndexedDB, no al localStorage)
  let _gt;
  const guardaYa = () => { if (S.paso >= pasoFin()) return; try { const c = Object.assign({}, S); ['fin', 'enviando', 'fotos', 'firma', '_ultVoz'].forEach(k => delete c[k]); _setItem.call(localStorage, LS, JSON.stringify(c)); } catch (e) {} idb.set('draft_media', { fotos: S.fotos, firma: S.firma, DF, docEdit }); };
  Storage.prototype.setItem = function (k, v) { if (this === localStorage && k === LS) { clearTimeout(_gt); _gt = setTimeout(guardaYa, 400); return; } return _setItem.call(this, k, v); };
  Storage.prototype.removeItem = function (k) { if (this === localStorage && k === LS) clearTimeout(_gt); return _remItem.call(this, k); };
  addEventListener('pagehide', guardaYa); document.addEventListener('visibilitychange', () => { if (document.hidden) guardaYa(); });
  const _seguir = window.seguir;
  window.seguir = async function () { S.fotos = {}; _seguir(); const m = await idb.get('draft_media'); if (m) { S.fotos = m.fotos || {}; S.firma = m.firma || ''; DF = m.DF || {}; docEdit = m.docEdit || {}; render(); } };
  const _desc = window.descartar; window.descartar = function () { idb.del('draft_media'); S._envio = null; DF = {}; docEdit = {}; _desc(); };

  // ---------- fotos más livianas y rápidas
  async function comprime(file, max, q) {
    let src, w, h;
    try { src = await createImageBitmap(file, { imageOrientation: 'from-image' }); w = src.width; h = src.height; }
    catch (e) { src = await new Promise((ok, no) => { const im = new Image(), u = URL.createObjectURL(file); im.onload = () => { URL.revokeObjectURL(u); ok(im); }; im.onerror = no; im.src = u; }); w = src.width; h = src.height; }
    const r = Math.min(1, max / Math.max(w, h)), c = document.createElement('canvas'); c.width = Math.round(w * r); c.height = Math.round(h * r); c.getContext('2d').drawImage(src, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', q).split(',')[1];
  }

  // ---------- pantalla estable: no salta al inicio si sigues en el mismo paso
  let _paso = null; const _render = window.render;
  window.render = function () { const p = S.paso, sc = window.scrollY, igual = _paso === p; _render(); _paso = p; if (igual) window.scrollTo(0, sc); };

  // ---------- toques sin recargar la pantalla
  function pintaItem(k) {
    const v = S.res[k] || '', box = document.getElementById('it-' + k.replace('.', '-')); if (!box) return;
    box.className = 'item' + (v ? ' v-' + v : '');
    box.querySelectorAll('.opts button').forEach(b => { const m = /'(B|R|M|NA)'\)/.exec(b.getAttribute('onclick') || ''), x = m && m[1]; b.className = x && x === v ? 'on ' + x : ''; });
    const det = box.querySelector('.det'); if (!det) return; det.classList.toggle('on', v === 'R' || v === 'M'); det.querySelectorAll('.info.x').forEach(e => e.remove());
    const [bid, iid] = k.split('.'), b = bloques().find(x => x.id === bid), it = b && b.items.find(x => x.id === iid);
    if (v === 'M' && it && it.crit) { const d = document.createElement('div'); d.className = 'info x'; d.style.marginTop = '8px'; d.innerHTML = '🛑 <b>Ítem crítico en mal estado:</b> el equipo NO debe operar hasta que se repare.'; det.appendChild(d); }
  }
  window.marca = function (k, v) {
    S.res[k] = v; pintaItem(k); guarda();
    if (v === 'R' || v === 'M') setTimeout(() => { const t = document.querySelector('#it-' + k.replace('.', '-') + ' textarea'); if (t && !t.value) t.focus({ preventScroll: true }); }, 300);
    const [bid, iid] = k.split('.'), b = bloques().find(x => x.id === bid), it = b.items.find(x => x.id === iid);
    if (v === 'M' && it.crit) VOZ.say('Atención. ' + it.t + ' es un punto crítico. Si está malo, el equipo no debe operar. Cuenta qué encontraste y saca una foto.');
    else if (v === 'R' || v === 'M') VOZ.say('Cuenta brevemente qué encontraste.');
    else if (b.items.every(x => S.res[bid + '.' + x.id])) VOZ.say('¡Bien! Terminaste esta parte. Toca siguiente.');
    else VOZ.stop();
  };
  window.todoBien = function (bid) { const b = bloques().find(x => x.id === bid); b.items.forEach(it => { const k = bid + '.' + it.id; if (!S.res[k]) { S.res[k] = 'B'; pintaItem(k); } }); guarda(); };
  const phHtml = k => { const f = S.fotos[k]; return '<label>📷 ' + (f ? 'Cambiar foto' : 'Agregar foto') + '<input type="file" accept="image/*" capture="environment" class="hide" onchange="foto(\'' + k + '\',this)"></label>' + (f ? '<img src="data:image/jpeg;base64,' + f + '">' : ''); };
  window.foto = function (k, inp) { const file = inp.files && inp.files[0]; if (!file) return;
    if (!S.fotos[k] && Object.keys(S.fotos).length >= 6) { alertaUI('Máximo 6 fotos por chequeo.'); return; }
    comprime(file, 900, 0.65).then(b => { S.fotos[k] = b; const ph = document.querySelector('#it-' + k.replace('.', '-') + ' .ph'); if (ph) ph.innerHTML = phHtml(k); guarda(); }).catch(() => alertaUI('No se pudo leer la foto. Intenta de nuevo.')); };
  window.togRep = function (k) { const i = S.rep.indexOf(k); if (i >= 0) S.rep.splice(i, 1); else S.rep.push(k); const on = S.rep.indexOf(k) >= 0;
    document.querySelectorAll('.who:not(.lock)').forEach(w => { if ((w.getAttribute('onclick') || '').indexOf("'" + k + "'") >= 0) { w.classList.toggle('on', on); w.querySelector('.ck').textContent = on ? '✓' : ''; } }); guarda(); };

  // ---------- identificación más corta
  const resetDoc = () => { DF = {}; docEdit = {}; };
  const _elT = window.elegirTipo; window.elegirTipo = function (t) { if (S.tipo !== t) resetDoc(); S._edit = 0; _elT(t); };
  const _nuevo = window.nuevo; window.nuevo = function () { resetDoc(); S._envio = null; S._edit = 0; _nuevo(); };
  const _bus = window.buscarRut;
  window.buscarRut = async function () { await _bus(); if (S.persona && S.paso >= 1) { try { _setItem.call(localStorage, 'cc_rut', S.rut); } catch (e) {} } };
  try { if (!S.rut) S.rut = lsGet('cc_rut') || ''; } catch (e) {}
  const _pick = window.pickPat;
  window.pickPat = async function (v, manual) {
    if (patKey(v) !== patKey(S.patente)) { resetDoc(); Object.assign(S, { soap: '', permiso: '', rt: '', prox: '', marca: '', rampla: '', km: '', litros: '' }); if (S.tipo === 'tracto' && v !== '__otra') S.rampla = lsGet('cc_rampla_' + patKey(v)) || ''; }
    S._edit = 0; await _pick(v, manual);
    if (S.patente && S.patente !== '__otra' && S.eqInfo && !S.eqInfo.nuevo && S.persona) { try { _setItem.call(localStorage, 'cc_ult_' + rutKey(S.rut), JSON.stringify({ tipo: S.tipo, patente: S.patente, energia: S.energia })); } catch (e) {} }
  };
  const _vOp = window.vOperador;
  window.vOperador = function () { let h = _vOp(); const u = lsJ('cc_ult_' + rutKey(S.rut)), eq = u && S.equipos.find(x => x.t === u.tipo && patKey(x.p) === patKey(u.patente));
    if (eq && !S.tipo) { const card = '<div class="card"><h3>⚡ Mi equipo de siempre</h3><button class="eq" onclick="atajo()">' + SVG[eq.t] + '<div><b>' + esc(TIPOS[eq.t].t) + ' ' + esc(eq.p) + '</b><span>' + esc(eq.m || '') + '</span><span class="sug">Toca para empezar el chequeo</span></div></button></div>';
      const i = h.indexOf('<div class="card"><h3>¿Qué equipo'); if (i >= 0) h = h.slice(0, i) + card + h.slice(i); }
    return h; };
  window.atajo = async function () { const u = lsJ('cc_ult_' + rutKey(S.rut)); if (!u) return; window.elegirTipo(u.tipo); if (u.energia) S.energia = u.energia; S.paso = 2; await window.pickPat(u.patente); };
  window.miles = el => { el.value = mi(el.value).slice(0, 9); };
  const esNuevo = () => S.patente === '__otra' || (S.eqInfo && S.eqInfo.nuevo) || (S.patente && !S.equipos.some(x => patKey(x.p) === patKey(S.patente)));
  function vDatos() {
    const T = TIPOS[S.tipo], tr = S.tipo === 'tracto';
    if (!esNuevo() && S.marca && (!tr || S.rampla) && !S._edit)
      return '<div class="info" style="display:flex;align-items:center;gap:8px;flex-wrap:wrap">🚛 <b>' + esc(S.marca) + '</b>' + (tr ? ' · Rampla <b>' + esc(patKey(S.rampla)) + '</b>' : '') + '<button class="why" style="margin-left:auto" onclick="editaDatos()">Cambiar</button></div>';
    return '<label class="l">Marca / modelo</label><input id="marca" value="' + esc(S.marca) + '" placeholder="' + (S.tipo === 'grua' ? 'Ej: Toyota 2,5 t' : 'Ej: Volvo FH 500') + '" oninput="S.marca=this.value;guarda()">' +
      (tr ? '<label class="l">Patente de la rampla</label><input id="rampla" value="' + esc(S.rampla) + '" placeholder="Ej: PWYL36" style="text-transform:uppercase" oninput="S.rampla=this.value;guarda()">' : '');
  }
  window.editaDatos = () => { S._edit = 1; const d = document.getElementById('datos'); if (d) d.innerHTML = vDatos(); };
  window.vEquipo = function () {
    const T = TIPOS[S.tipo], lista = S.equipos.filter(x => x.t === S.tipo).sort((a, b) => (b.s === S.sucursal) - (a.s === S.sucursal) || a.p.localeCompare(b.p)), info = S.eqInfo, U = info && info.ultimo;
    const otra = S.patente && !lista.some(x => patKey(x.p) === patKey(S.patente));
    return '<div class="card"><div class="bh"><div class="ic">' + (S.tipo === 'grua' ? '🏗️' : '🚛') + '</div><div><h2>Datos del equipo</h2><div class="mut small">' + T.t + '</div></div></div>' +
      '<label class="l">' + (S.tipo === 'grua' ? 'Código o patente de la grúa' : 'Patente') + '</label>' +
      (lista.length ? '<select id="selPat" onchange="pickPat(this.value)"><option value="">— Elige de la lista —</option>' + lista.map(x => '<option value="' + esc(x.p) + '" ' + (patKey(S.patente) === patKey(x.p) ? 'selected' : '') + '>' + esc(x.p) + (x.m ? ' · ' + esc(x.m) : '') + (x.s ? ' · ' + esc(x.s) : '') + (x.al ? ' · ⚠️' + x.al : '') + '</option>').join('') + '<option value="__otra" ' + (otra ? 'selected' : '') + '>➕ Otra (no está en la lista)</option></select>' : '') +
      '<input id="pat" class="' + (lista.length && !otra ? 'hide' : '') + '" placeholder="' + (S.tipo === 'grua' ? 'Ej: N°4 o HVHL42' : 'Ej: SHRZ60') + '" value="' + esc(S.patente === '__otra' ? '' : S.patente) + '" style="margin-top:8px;text-transform:uppercase" onchange="pickPat(this.value,1)">' +
      '<div id="eqinfo">' + (info ? vEqInfo(info) : '') + '</div><div id="datos">' + vDatos() + '</div>' +
      '<div class="row2"><div><label class="l">' + (T.km ? 'Kilometraje actual' : 'Horómetro actual') + '</label><input inputmode="numeric" value="' + esc(mi(S.km)) + '" placeholder="' + (U && U.km ? 'Último: ' + esc(mi(U.km)) : (T.km ? 'km' : 'horas')) + '" oninput="miles(this);S.km=this.value;pintaInd()"></div>' +
      '<div><label class="l">Próximo cambio de aceite</label><input inputmode="numeric" value="' + esc(mi(S.prox)) + '" placeholder="' + (T.km ? 'km del adhesivo' : 'horas del adhesivo') + '" oninput="miles(this);S.prox=this.value;pintaInd()"></div></div>' +
      (usaComb() ? '<label class="l">' + (S.energia === 'gas' ? 'Cilindros de gas usados' : 'Litros de combustible cargados') + ' desde el último chequeo <span class="mut small">(opcional)</span></label><input inputmode="decimal" value="' + esc(S.litros) + '" placeholder="' + (S.energia === 'gas' ? 'Ej: 2' : 'Ej: 180') + '" oninput="S.litros=this.value;pintaInd()">' : '') +
      '<div id="ind">' + vInd() + '</div></div>' + vDocs();
  };

  // ---------- documentos: foto la primera vez, después silencio hasta 15 días antes del vencimiento
  const infoDoc = k => (S.eqInfo && S.eqInfo.docs && S.eqInfo.docs[k]) || null;
  function estDoc(k) {
    const inf = infoDoc(k), dv = dias(S[k]);
    if (DF[k] || docEdit[k]) return 'edit';
    if (inf && inf.resp && S[k] && dv != null && iso(S[k]) === iso(inf.f)) { if (dv > DIAS_DOC) return 'ok'; if (dv >= 0) return 'pronto'; }
    return 'falta';
  }
  const badgeF = s => { const dv = dias(s); return dv == null ? '' : dv < 0 ? '<span class="badge b-x">VENCIDO</span>' : dv <= DIAS_AVISO ? '<span class="badge b-w">vence en ' + dv + ' días</span>' : '<span class="badge b-ok">vigente</span>'; };
  function vDoc(k) {
    const e = estDoc(k), inf = infoDoc(k), dv = dias(S[k]), f = DF[k], t = NOMD[k];
    if (e === 'ok') return '<div class="docok"><b>✅ ' + t + '</b><div class="small mut">Vigente hasta ' + esc(S[k]) + ' · respaldo guardado' + (inf && inf.resp !== true ? ' · <a href="' + esc(inf.resp) + '" target="_blank">ver</a>' : '') + '</div><button class="why" onclick="docEditar(\'' + k + '\')">Renovar documento</button></div>';
    if (e === 'pronto') return '<div class="docw"><b>⚠️ ' + t + '</b> <span class="badge b-w">vence en ' + dv + ' días</span><div class="small">Vence el ' + esc(S[k]) + '. Cuando lo renueves, sube el nuevo.</div><button class="btn gh" style="padding:9px;font-size:14px;margin-top:6px" onclick="docEditar(\'' + k + '\')">📷 Subir documento renovado</button></div>';
    return '<label class="l">' + t + ' <span id="b-' + k + '">' + badgeF(S[k]) + '</span></label><input type="date" value="' + iso(S[k]) + '" onchange="fechaDoc(\'' + k + '\',this.value)">' +
      '<div class="ph"><label>📷 ' + (f ? 'Cambiar foto' : 'Foto del documento') + '<input type="file" accept="image/*" capture="environment" class="hide" onchange="fotoDoc(\'' + k + '\',this)"></label>' + (f ? '<img src="data:image/jpeg;base64,' + f + '">' : '<span class="small mut">Obligatoria esta vez</span>') + '</div>' +
      (docEdit[k] ? '<button class="why" onclick="docCancelar(\'' + k + '\')">Cancelar</button>' : '');
  }
  function vDocs() {
    if (!TIPOS[S.tipo].km) return '';
    const todo = KD.every(k => estDoc(k) === 'ok');
    return '<div class="card" id="docs"><h3>📄 Documentos del vehículo</h3><p class="m">' + (todo ? '✅ Tus documentos ya están respaldados y vigentes: no hace falta subirlos otra vez.' : 'Saque una foto o adjunte el PDF de cada documento y anote su vencimiento. Se pide <b>solo esta vez</b>; después el sistema le avisa 15 días antes de que venza.') + '</p>' +
      KD.map(k => '<div class="doc" id="doc-' + k + '">' + vDoc(k) + '</div>').join('') + '</div>';
  }
  const pintaDoc = k => { const e = document.getElementById('doc-' + k); if (e) e.innerHTML = vDoc(k); guarda(); };
  window.fechaDoc = (k, v) => { S[k] = v ? dd(aFecha(v)) : ''; const b = document.getElementById('b-' + k); if (b) b.innerHTML = badgeF(S[k]); guarda(); };
  window.docEditar = k => { docEdit[k] = 1; pintaDoc(k); };
  window.docCancelar = k => { delete docEdit[k]; delete DF[k]; const i = infoDoc(k); if (i && i.f) S[k] = i.f; pintaDoc(k); };
  window.fotoDoc = (k, inp) => { const file = inp.files && inp.files[0]; if (!file) return; comprime(file, 1400, 0.72).then(b => { DF[k] = b; pintaDoc(k); }).catch(() => alertaUI('No se pudo leer la foto. Intenta de nuevo.')); };
  const _val = window.validar;
  window.validar = function () { const e = _val(); if (e) return e;
    if (S.paso === 2 && TIPOS[S.tipo].km) for (const k of KD) { const s = estDoc(k); if ((s === 'falta' || s === 'edit') && !DF[k]) { const el = document.querySelector('#doc-' + k); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); return 'Falta la foto de: ' + NOMD[k] + '. Se pide solo esta vez.'; } }
    return ''; };
  const _ev = window.evaluar;
  window.evaluar = function () {
    const E = _ev(); if (!TIPOS[S.tipo].km) return E;
    const NM = { 'SOAP': 'soap', 'Permiso de circulación': 'permiso', 'Revisión técnica': 'rt' };
    E.al = E.al.filter(a => { const k = NM[a.item]; if (!k || a.nivel !== 'Documento' || !/^Vence el/.test(a.det || '')) return true; const dv = dias(S[k]); return dv != null && dv <= DIAS_DOC; });
    const crit = E.al.some(a => a.nivel === 'Crítica'), med = E.al.some(a => a.nivel === 'Media' || a.nivel === 'Documento');
    E.resultado = crit ? 'NO APTO' : med ? 'APTO CON OBSERVACIONES' : 'APTO';
    E.mensaje = crit ? 'El equipo NO debe operar hasta corregir las fallas críticas. Avisa de inmediato a tu jefatura.' : med ? 'Puede operar con precaución. Las observaciones deben corregirse pronto.' : '¡Equipo en buenas condiciones! Buen trabajo revisándolo.';
    return E;
  };

  // ---------- enviar: siempre llega o queda guardado en el teléfono
  window.enviar = async function () {
    if (S.enviando) return; S.enviando = true;
    const E = evaluar(), bl = bloques(), id = S._envio || (S._envio = uid());
    const fotos = Object.keys(S.fotos).map(k => { const [b, i] = k.split('.'), bb = bl.find(x => x.id === b), it = bb && bb.items.find(x => x.id === i); return { item: it ? it.t : k, b64: S.fotos[k] }; });
    const body = { envio: id, rut: S.rut, nombre: S.persona.nombre, cargo: S.persona.cargo, sucursal: S.sucursal, tipo: S.tipo, energia: S.energia ? { gas: 'Gas', electrica: 'Eléctrica', diesel: 'Diésel' }[S.energia] : '',
      patente: S.patente, marca: S.marca, rampla: patKey(S.rampla), km: S.km, prox: S.prox, soap: S.soap, permiso: S.permiso, rt: S.rt, lic: S.persona.lic, licVence: S.persona.licVence,
      resultado: E.resultado, mensaje: E.mensaje, pct: E.pct, aseo: E.aseo, alertas: E.al, okItems: E.okItems, obs: S.obs, reportar: S.rep, firma: S.firma, fotos, docFotos: TIPOS[S.tipo].km ? docsOut() : {}, hojaVida: hvOut(),
      ind: (() => { const I = indicadores(); return { rec: I.recTxt || '', litros: S.litros || '', rend: I.rend || '', unidad: I.unidad || '', prom: I.prom || '', faltan: I.faltan == null ? '' : I.faltan, faltanTxt: I.faltanTxt || '', fechaEst: I.fechaEst || '' }; })(),
      bloques: bl.map(b => ({ t: b.t, items: b.items.map(it => ({ t: it.t, crit: it.crit, v: S.res[b.id + '.' + it.id] || '', c: S.com[b.id + '.' + it.id] || '' })) })) };
    if (S.tipo === 'tracto' && S.rampla) { try { _setItem.call(localStorage, 'cc_rampla_' + patKey(S.patente), patKey(S.rampla)); } catch (e) {} }
    S.paso = pasoFin(); S.fin = null; render();
    const d = await enviarCola(body);
    S.enviando = false; try { localStorage.removeItem(LS); } catch (e) {} idb.del('draft_media');
    S.fin = d.pendiente ? { ok: true, pendiente: true, _envio: id, resultado: E.resultado } : Object.assign(d, { resultado: E.resultado });
    $('#app').innerHTML = vFin(); $('#foot').classList.add('hide'); $('#bar').style.width = '100%';
    VOZ.say(E.resultado === 'NO APTO' ? 'Chequeo enviado. Recuerda: no operes este equipo y avisa de inmediato a tu jefatura.' : '¡Chequeo enviado! Gracias por revisar tu equipo. Trabaja seguro.');
  };

  // ---------- abrir sin internet (service worker)
  if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});

  // ======================================================================
  // MEJORAS 02-12-2026 · Creado por Daniel Zunino · Integra Prevención SpA
  // - Documentos: sacar foto o adjuntar archivo (foto o PDF).
  // - Certificado de anotaciones vigentes del conductor: se pide cada 3 meses.
  // - A quién se reporta: fijos + encargados de la sucursal del equipo + buscador de la nómina.
  // - Firma más alta. Íconos más claros.
  // ======================================================================
  const st2 = document.createElement('style');
  st2.textContent = 'canvas#cv{height:240px!important}.up{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin-top:8px}.upb{display:flex;align-items:center;justify-content:center;gap:6px;border:2px dashed #90A4AE;border-radius:12px;padding:11px 6px;font-weight:800;font-size:14px;color:#16426F;cursor:pointer;background:#fff;text-align:center}.upimg{display:block;max-height:120px;border-radius:10px;margin-top:8px}.pdfok{margin-top:8px;background:#E3F4E4;color:#2E7D32;font-weight:800;border-radius:10px;padding:9px 12px}.sec{font-size:12.5px;font-weight:800;color:#64748B;text-transform:uppercase;letter-spacing:.4px;margin:14px 0 6px}.busca{margin-top:6px}.res .who{border-style:dashed}';
  document.head.appendChild(st2);

  // ---------- íconos más claros
  const ICO = { patas: '<svg viewBox="0 0 48 48" width="42" height="42"><rect x="2" y="4" width="44" height="7" rx="1.5" fill="#546E7A"/><rect x="2" y="4" width="44" height="2.2" rx="1" fill="#78909C"/><path d="M14 11h14l-2 4H16z" fill="#37474F"/><rect x="16" y="15" width="10" height="17" rx="1" fill="#455A64"/><rect x="16" y="15" width="3" height="17" fill="#5C7380"/><circle cx="21" cy="19" r="1" fill="#263238"/><circle cx="21" cy="24" r="1" fill="#263238"/><circle cx="21" cy="29" r="1" fill="#263238"/><rect x="18" y="32" width="6" height="8" fill="#90A4AE"/><rect x="18" y="32" width="2" height="8" fill="#B0BEC5"/><path d="M12 40h18l2 4H10z" fill="#263238"/><rect x="26" y="17" width="6" height="6" rx="1" fill="#37474F"/><path d="M32 20h7v9" stroke="#F5A623" stroke-width="2.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/><rect x="36.5" y="28" width="5" height="6" rx="2" fill="#E65100"/></svg>', amarre: '<svg viewBox="0 0 48 48" width="42" height="42"><path d="M2 30 C10 30 12 26 16 26 L34 26 C38 26 40 22 44 18" stroke="#F5A623" stroke-width="6" fill="none" stroke-linecap="round"/><path d="M2 30 C10 30 12 26 16 26 L34 26 C38 26 40 22 44 18" stroke="#FFD180" stroke-width="1.4" fill="none" stroke-linecap="round" transform="translate(0,-1.6)"/><rect x="16" y="19" width="15" height="14" rx="2" fill="#78909C"/><rect x="16" y="19" width="15" height="3.5" rx="1.5" fill="#B0BEC5"/><circle cx="23.5" cy="27" r="4.2" fill="#455A64"/><circle cx="23.5" cy="27" r="1.6" fill="#CFD8DC"/><path d="M19 19 L15 9 h17 l-3 10" fill="#90A4AE" stroke="#546E7A" stroke-width="1"/><rect x="17" y="7" width="13" height="3.5" rx="1.7" fill="#263238"/><path d="M44 18 L44 34 a4 4 0 0 1 -8 0 v-2" stroke="#37474F" stroke-width="3.2" fill="none" stroke-linecap="round"/></svg>', direccion: '<svg viewBox="0 0 48 48" width="42" height="42"><circle cx="24" cy="24" r="19" fill="none" stroke="#263238" stroke-width="5.5"/><circle cx="24" cy="24" r="19" fill="none" stroke="#546E7A" stroke-width="1.6" stroke-dasharray="3 4"/><path d="M6 21 L17 22 M42 21 L31 22 M24 31 L24 42" stroke="#37474F" stroke-width="6" stroke-linecap="round"/><circle cx="24" cy="24" r="7.5" fill="#37474F"/><circle cx="24" cy="24" r="4.5" fill="#455A64"/><circle cx="24" cy="24" r="2" fill="#F5A623"/></svg>', cinturon: '<svg viewBox="0 0 48 48" width="42" height="42"><path d="M10 2 L30 34" stroke="#455A64" stroke-width="8" stroke-linecap="round"/><path d="M10 2 L30 34" stroke="#607D8B" stroke-width="2" stroke-dasharray="2 3"/><path d="M26 30 l8 -3 4 8 -8 3z" fill="#B0BEC5" stroke="#78909C"/><rect x="28" y="32" width="17" height="12" rx="3" fill="#C62828"/><rect x="28" y="32" width="17" height="3.5" rx="2" fill="#E57373"/><rect x="33" y="37.5" width="8" height="3" rx="1.5" fill="#fff"/></svg>', tablero: '<svg viewBox="0 0 48 48" width="42" height="42"><rect x="2" y="8" width="44" height="32" rx="7" fill="#263238"/><rect x="4" y="10" width="40" height="28" rx="5.5" fill="#37474F"/><path d="M11 31 A13 13 0 0 1 37 31" fill="none" stroke="#ECEFF1" stroke-width="2.4"/><path d="M33.5 21.5 A13 13 0 0 1 37 31" fill="none" stroke="#EF5350" stroke-width="2.6"/><path d="M24 31 L31 21" stroke="#F5A623" stroke-width="2.6" stroke-linecap="round"/><circle cx="24" cy="31" r="2.6" fill="#ECEFF1"/><circle cx="9" cy="15" r="2" fill="#66BB6A"/><circle cx="39" cy="15" r="2" fill="#FFA726"/><rect x="18" y="34" width="12" height="2.5" rx="1.2" fill="#90A4AE"/></svg>', quinta: '<svg viewBox="0 0 48 48" width="42" height="42"><path d="M24 4 A20 20 0 1 1 23.9 4 Z" fill="#455A64"/><path d="M24 7 A17 17 0 1 1 23.9 7 Z" fill="#607D8B"/><path d="M16 46 L22 26 h4 L32 46 z" fill="#ECEFF1"/><circle cx="24" cy="24" r="5" fill="#F5A623" stroke="#263238" stroke-width="1.5"/><circle cx="24" cy="24" r="2" fill="#263238"/><rect x="29" y="21" width="9" height="6" rx="1.5" fill="#37474F"/></svg>', huinchas: '<svg viewBox="0 0 48 48" width="42" height="42"><rect x="3" y="6" width="42" height="34" rx="2" fill="#ECEFF1" stroke="#B0BEC5"/><rect x="3" y="30" width="42" height="6" fill="#fff" stroke="#CFD8DC"/><path d="M3 36 L7 30 H13 L9 36 Z M15 36 L19 30 H25 L21 36 Z M27 36 L31 30 H37 L33 36 Z M39 36 L43 30 H45 V36 Z" fill="#E53935"/><rect x="39" y="6" width="6" height="24" fill="#fff" stroke="#CFD8DC"/><path d="M39 10 h6 v5 h-6z M39 20 h6 v5 h-6z" fill="#E53935"/><circle cx="10" cy="42" r="3" fill="#263238"/><circle cx="36" cy="42" r="3" fill="#263238"/></svg>', horquillas: '🏗️', cortinas: '🚛', a_cabina: '🚫', a_pedales: '🧽', a_ruedas: '🛞', cilindro: '🛢️', valvula: '💨' };
  try { [].concat(B_CAMION, [B_CARGA_A4, B_ENGANCHE_A5], B_GRUA, Object.values(B_ENERGIA)).filter(Boolean).forEach(b => (b.items || []).forEach(it => { if (ICO[it.id]) it.e = ICO[it.id]; })); } catch (e) {}

  // ---------- subir documento: foto o archivo (imagen o PDF)
  const MAXPDF = 8 * 1024 * 1024, HVK = '_hv';
  const leeArchivo = file => {
    if (/pdf/i.test(file.type) || /\.pdf$/i.test(file.name || '')) {
      if (file.size > MAXPDF) return Promise.reject('grande');
      return new Promise((ok, no) => { const r = new FileReader(); r.onload = () => ok('PDF:' + String(r.result).split(',')[1]); r.onerror = no; r.readAsDataURL(file); });
    }
    return comprime(file, 1400, 0.72);
  };
  const upBtns = (k, fn) => '<div class="up"><label class="upb">📷 Sacar foto<input type="file" accept="image/*" capture="environment" class="hide" onchange="' + fn + '(\'' + k + '\',this)"></label><label class="upb">📎 Adjuntar archivo o foto<input type="file" accept="image/*,application/pdf" class="hide" onchange="' + fn + '(\'' + k + '\',this)"></label></div>';
  const prev = f => !f ? '' : String(f).indexOf('PDF:') === 0 ? '<div class="pdfok">📄 PDF adjunto ✓</div>' : '<img class="upimg" src="data:image/jpeg;base64,' + f + '">';
  const errArch = e => alertaUI(e === 'grande' ? 'El PDF es muy pesado (máximo 8 MB). Saque una foto en su lugar.' : 'No se pudo leer el archivo. Intente de nuevo.');
  vDoc = function (k) {
    const e = estDoc(k), inf = infoDoc(k), dv = dias(S[k]), f = DF[k], t = NOMD[k];
    if (e === 'ok') return '<div class="docok"><b>✅ ' + t + '</b><div class="small mut">Vigente hasta ' + esc(S[k]) + ' · respaldo guardado' + (inf && inf.resp !== true ? ' · <a href="' + esc(inf.resp) + '" target="_blank">ver</a>' : '') + '</div><button class="why" onclick="docEditar(\'' + k + '\')">Renovar documento</button></div>';
    if (e === 'pronto') return '<div class="docw"><b>⚠️ ' + t + '</b> <span class="badge b-w">vence en ' + dv + ' días</span><div class="small">Vence el ' + esc(S[k]) + '. Cuando lo renueve, suba el nuevo.</div><button class="btn gh" style="padding:9px;font-size:14px;margin-top:6px" onclick="docEditar(\'' + k + '\')">⬆️ Subir documento renovado</button></div>';
    return '<label class="l">' + t + ' <span id="b-' + k + '">' + badgeF(S[k]) + '</span></label><input type="date" value="' + iso(S[k]) + '" onchange="fechaDoc(\'' + k + '\',this.value)">' + upBtns(k, 'fotoDoc') +
      (f ? prev(f) : '<div class="small mut" style="margin-top:4px">Foto o PDF · obligatorio solo esta vez</div>') + (docEdit[k] ? '<button class="why" onclick="docCancelar(\'' + k + '\')">Cancelar</button>' : '');
  };
  window.fotoDoc = (k, inp) => { const file = inp.files && inp.files[0]; if (!file) return; leeArchivo(file).then(b => { DF[k] = b; const el = document.getElementById('doc-' + k); if (el) el.innerHTML = vDoc(k); guarda(); }).catch(errArch); };

  // ---------- certificado de anotaciones vigentes (cada 3 meses)
  const hvDue = () => !S.hv || !S.hv.vence || dias(S.hv.vence) <= 0;
  function vHV() {
    if (!TIPOS[S.tipo] || !TIPOS[S.tipo].km) return '';
    const f = DF[HVK], tit = '<h3>🪪 Certificado de anotaciones vigentes</h3>';
    if (!hvDue() && !f) { const dv = dias(S.hv.vence); return '<div class="card" id="hv">' + tit + '<div class="docok"><b>✅ Al día</b><div class="small mut">Subido el ' + esc(S.hv.f) + ' · se pedirá de nuevo el ' + esc(S.hv.vence) + (dv <= 15 ? ' (en ' + dv + ' días)' : '') + '</div></div></div>'; }
    return '<div class="card" id="hv">' + tit + '<p class="m">' + (S.hv ? 'Ya pasaron 3 meses desde el último. ' : '') + 'Suba su <b>certificado de anotaciones vigentes</b> (hoja de vida del conductor). Se pide <b>cada 3 meses</b>. Se saca gratis y en línea con su ClaveÚnica.</p><a class="btn gh" href="https://www.chileatiende.gob.cl/fichas/13661-hoja-de-vida-del-conductor" target="_blank" rel="noopener" style="display:block;text-decoration:none;text-align:center;padding:11px;font-size:15px;margin-top:4px">🌐 Sacar mi certificado aquí (gratis)</a><div class="small mut" style="margin-top:6px">Descárguelo y luego súbalo aquí abajo:</div>' + upBtns(HVK, 'fotoHV') + (f ? prev(f) : '') + '</div>';
  }
  window.fotoHV = (k, inp) => { const file = inp.files && inp.files[0]; if (!file) return; leeArchivo(file).then(b => { DF[HVK] = b; const el = document.getElementById('hv'); if (el) el.outerHTML = vHV(); guarda(); VOZ.say('Listo, certificado agregado.'); }).catch(errArch); };
  const _vDocs2 = vDocs; vDocs = function () { return _vDocs2() + vHV(); };
  window.docsOut = () => { const o = {}; KD.forEach(k => { const v = DF[k]; if (v) o[k] = String(v).indexOf('PDF:') === 0 ? { b64: String(v).slice(4), mime: 'application/pdf' } : v; }); return o; };
  window.hvOut = () => { const v = DF[HVK]; if (!v || !TIPOS[S.tipo] || !TIPOS[S.tipo].km) return null; const pdf = String(v).indexOf('PDF:') === 0;
    S.hv = { f: dd(new Date()), vence: dd(new Date(Date.now() + 90 * 864e5)) }; return { b64: pdf ? String(v).slice(4) : v, mime: pdf ? 'application/pdf' : 'image/jpeg' }; };
  const _api2 = window.api; window.api = async function (p) { const d = await _api2(p); if (p && p.rut && d && d.ok) S.hv = d.hojaVida || null; return d; };
  const _val2 = window.validar;
  window.validar = function () { const e = _val2(); if (e) return e;
    if (S.paso === 2 && TIPOS[S.tipo] && TIPOS[S.tipo].km && hvDue() && !DF[HVK]) { const el = document.getElementById('hv'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); return 'Falta el certificado de anotaciones vigentes. Se pide cada 3 meses.'; }
    return ''; };

  // ---------- a quién se reporta: fijos + encargados de la sucursal del equipo + buscador
  const tk = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter(w => w.length > 1 && ['de', 'del', 'la', 'las', 'los', 'el', 'y'].indexOf(w) < 0);
  const sucScore = (a, b) => { const A = tk(a), B = tk(b); if (!A.length || !B.length) return 0; const ab = A.every(w => B.indexOf(w) >= 0), ba = B.every(w => A.indexOf(w) >= 0); return ab && ba ? 2 : (ab || ba) ? 1 : 0; };
  const eqSuc = () => { const e = (S.equipos || []).find(x => patKey(x.p) === patKey(S.patente)); return (S.eqInfo && S.eqInfo.ultimo && S.eqInfo.ultimo.suc) || (e && e.s) || S.sucursal || ''; };
  const RE_JEF = /gerente|encargad|jefe|supervisor|administrador/i;
  function deSucursal() {
    const suc = eqSuc(), L = (S.enc || []).filter(g => g.sucursal !== 'Todas' && RE_JEF.test(g.cargo)).map(g => ({ g, s: sucScore(g.sucursal, suc) })).filter(x => x.s > 0);
    const max = L.reduce((m, x) => Math.max(m, x.s), 0), gs = g => /(gerente|encargad[oa])\s+(de\s+)?sucursal/i.test(g.cargo) ? 0 : 1; return L.filter(x => x.s === max).map(x => x.g).sort((p, q) => gs(p) - gs(q));
  }
  const fila = g => { const on = S.rep.indexOf(g.key) >= 0, lock = g.sucursal === 'Todas';
    return '<div class="who ' + (on ? 'on' : '') + ' ' + (lock ? 'lock' : '') + '" onclick="' + (lock ? '' : 'togRep(\'' + g.key + '\')') + '"><div class="ck">' + (on ? '✓' : '') + '</div><div><b>' + esc(ordena(g.nombre)) + '</b><span>' + esc(g.cargo) + (g.sucursal && g.sucursal !== 'Todas' ? ' · ' + esc(g.sucursal) : '') + (g.resp ? ' · <b style="color:var(--ok)">su jefatura</b>' : '') + (lock ? ' · recibe siempre el informe' : '') + (!g.mail ? ' · <b style="color:var(--warn)">sin correo en la planilla</b>' : '') + '</span></div></div>'; };
  window.vReporte = function () {
    const fijos = (S.enc || []).filter(g => g.sucursal === 'Todas'), suc = deSucursal();
    if (S._repPat !== S.patente) {
      S._repPat = S.patente; const pre = suc.filter(g => /(gerente|encargad[oa])\s+(de\s+)?sucursal/i.test(g.cargo));
      S.rep = fijos.map(g => g.key).concat((S.enc || []).filter(g => g.resp).map(g => g.key), pre.map(g => g.key)).filter((x, i, a) => a.indexOf(x) === i);
    }
    const vistos = fijos.concat(suc).map(g => g.key);
    const extra = (S.enc || []).filter(g => S.rep.indexOf(g.key) >= 0 && vistos.indexOf(g.key) < 0);
    return '<div class="card"><div class="bh"><div class="ic">📤</div><div><h2>¿A quién se le envía el informe?</h2><div class="mut small">Toque para marcar o desmarcar</div></div></div>' +
      '<div class="sec">Siempre reciben el informe</div>' + fijos.map(fila).join('') +
      (suc.length ? '<div class="sec">Sucursal del equipo · ' + esc(eqSuc()) + '</div>' + suc.map(fila).join('') : '') +
      '<div id="repadd">' + (extra.length ? '<div class="sec">Agregados por usted</div>' + extra.map(fila).join('') : '') + '</div>' +
      '<div class="sec">Agregar a otra persona</div><input class="busca" id="busca" placeholder="🔎 Escriba nombre, cargo o sucursal" autocomplete="off" oninput="buscaRep(this.value)"><div id="repres" class="res"></div></div>' +
      '<div class="card"><h3>✍️ Su firma</h3><p class="m">Firma que revisó el equipo y que lo informado es real.</p><canvas id="cv"></canvas><button class="why" onclick="borraFirma()">Borrar firma</button></div>';
  };
  window.buscaRep = function (q) {
    const box = document.getElementById('repres'); if (!box) return; const Q = tk(q); if (!Q.length || String(q).trim().length < 2) { box.innerHTML = ''; return; }
    const L = (S.enc || []).filter(g => S.rep.indexOf(g.key) < 0 && (() => { const T = tk(g.nombre + ' ' + g.cargo + ' ' + g.sucursal); return Q.every(w => T.some(x => x.indexOf(w) === 0)); })()).slice(0, 8);
    box.innerHTML = L.length ? L.map(g => '<div class="who" onclick="addRep(\'' + g.key + '\')"><div class="ck" style="color:#16426F;border-color:#16426F">+</div><div><b>' + esc(ordena(g.nombre)) + '</b><span>' + esc(g.cargo) + (g.sucursal ? ' · ' + esc(g.sucursal) : '') + (!g.mail ? ' · <b style="color:var(--warn)">sin correo</b>' : '') + '</span></div></div>').join('') : '<div class="mut small" style="padding:6px 2px">No se encontró en la nómina.</div>';
  };
  window.addRep = function (k) {
    if (S.rep.indexOf(k) < 0) S.rep.push(k);
    const fijos = (S.enc || []).filter(g => g.sucursal === 'Todas'), vistos = fijos.concat(deSucursal()).map(g => g.key), extra = (S.enc || []).filter(g => S.rep.indexOf(g.key) >= 0 && vistos.indexOf(g.key) < 0);
    const a = document.getElementById('repadd'); if (a) a.innerHTML = extra.length ? '<div class="sec">Agregados por usted</div>' + extra.map(fila).join('') : '';
    const b = document.getElementById('busca'); if (b) b.value = ''; const r = document.getElementById('repres'); if (r) r.innerHTML = '';
    guarda(); VOZ.say('Agregado.');
  };


  // ---------- nombres: la nómina viene como Apellido Apellido Nombre(s) -> "Orlando Medina"
  const esDaniel = n => /^daniel zunino urrutia$/i.test(String(n || '').trim());
  const NOMBRES_PILA = new Set('juan jose luis carlos jorge pedro francisco manuel miguel raul cristian christian claudio patricio sergio hector mario victor oscar ricardo rodrigo daniel pablo andres alejandro eduardo fernando felipe diego gonzalo marcelo mauricio roberto rafael sebastian nicolas matias ignacio javier alberto arturo hugo ivan jaime julio leonardo marcos nelson omar orlando ramon rene rolando ruben samuel tomas vicente waldo william alexis bastian benjamin camilo cesar cristobal david emilio enrique esteban fabian gabriel guillermo gustavo joaquin jonathan jhonatan kevin luciano mariano martin maximiliano rodolfo alvaro angel antonio armando boris bruno edgardo eric erick elias felix freddy gerardo german hernan israel jesus lautaro leandro lorenzo osvaldo pascual ramiro raimundo santiago segundo yeison yerko sandrino maria ana carolina claudia patricia marcela veronica paola francisca javiera catalina valentina camila constanza daniela fernanda gabriela karina karen lorena monica nicole pamela paula sandra silvia susana viviana ximena alejandra andrea angela barbara beatriz carmen cecilia cristina elizabeth gloria isabel jessica jacqueline katherine laura leticia liliana lucia luisa macarena margarita maritza marta natalia nancy rosa sofia teresa valeria yasna yesenia yolanda marcia gisselle giselle scarlette josefa antonia fabiola alexandra rocio solange tamara vanessa yoselyn yeraldy ruth alexia amaya yosmarly josette'.split(' '));
  const esPila = w => NOMBRES_PILA.has(String(w || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase());
  const nombreFirst = w => w.length >= 3 && esPila(w[0]) && !esPila(w[2]);
  const pila = n => { const w = String(n || '').trim().split(/\s+/); if (w.length < 3) return w.join(' '); if (nombreFirst(w)) return w[0] + ' ' + (w.length >= 4 ? w[w.length - 2] : w[1]); return w[2] + ' ' + w[0]; };
  const ordena = n => { const w = String(n || '').trim().split(/\s+/); if (w.length < 3 || nombreFirst(w)) return String(n || '').trim(); return w.slice(2).join(' ') + ' ' + w.slice(0, 2).join(' '); };
  const _vOp3 = window.vOperador;
  window.vOperador = function () { let h = _vOp3(); const p = S.persona; if (!p) return h;
    h = h.replace('¡Hola, ' + esc(p.nombre.split(' ')[0]) + '!', '¡Hola, ' + esc(pila(p.nombre)) + '!');
    // Mi equipo de siempre: opción de descartarlo
    h = h.replace('<h3>⚡ Mi equipo de siempre</h3>', '<div style="display:flex;align-items:center;gap:8px"><h3 style="margin:0;flex:1">⚡ Mi equipo de siempre</h3><button class="why" onclick="descartaEquipo()">✕ Descartar</button></div><div style="height:8px"></div>');
    return h; };
  window.descartaEquipo = function () { try { localStorage.removeItem('cc_ult_' + rutKey(S.rut)); } catch (e) {} render(); VOZ.say('Listo. Elija el equipo que va a revisar.'); };
  const _say3 = VOZ.say; VOZ.say = function (t, e) { if (S.persona && typeof t === 'string') { const f = S.persona.nombre.split(' ')[0]; if (t.indexOf('Hola ' + f + '.') === 0) t = 'Hola ' + pila(S.persona.nombre) + '.' + t.slice(('Hola ' + f + '.').length); } return _say3(t, e); };


  // ---------- patentes escritas a mano: quedan grabadas al tiro en el sistema (hoja Equipos) para todos
  const _pick4 = window.pickPat;
  window.pickPat = async function (v, manual) {
    if (manual && v && v !== '__otra') v = patKey(v);
    await _pick4(v, manual);
    const k = patKey(S.patente);
    if (manual && k && S.tipo && !(S.equipos || []).some(x => patKey(x.p) === k)) {
      S.equipos.push({ p: k, t: S.tipo, m: S.marca || '', s: S.sucursal || '', f: '', res: '', al: 0 }); render();
      api({ nuevo: k, tipo: S.tipo, rut: S.rut }).then(d => { if (d && d.nuevo) toast('✅ Patente ' + k + ' grabada en el sistema', true); }).catch(() => {});
    }
  };

  // ---------- manito que indica en orden lo que hay que hacer
  const stM = document.createElement('style');
  stM.textContent = '#mano{position:absolute;z-index:40;font-size:38px;line-height:1;pointer-events:none;filter:drop-shadow(0 3px 4px #0006);display:none}#mano span{display:inline-block;animation:manoB .9s ease-in-out infinite}@keyframes manoB{0%,100%{transform:translateY(0)}50%{transform:translateY(-9px)}}#mano.ab span{animation-name:manoA}@keyframes manoA{0%,100%{transform:translateY(0)}50%{transform:translateY(9px)}}';
  document.head.appendChild(stM);
  const mano = document.createElement('div'); mano.id = 'mano'; mano.innerHTML = '<span>👆</span>'; document.body.appendChild(mano);
  const q = s => document.querySelector(s), visible = el => el && !el.classList.contains('hide') && el.getBoundingClientRect().width > 0;
  function objetivo() {
    const p = S.paso, next = q('#bNext');
    if (S.enviando || p >= pasoFin()) return null;
    if (p === 0) { const r = q('#rut'); return r && rutKey(r.value).length < 7 ? r : q('#bRut'); }
    if (p === 1) { if (!S.tipo) return q('#app .eq'); if (S.tipo === 'grua' && !S.energia) return q('#app .chip'); return next; }
    if (p === 2) {
      if (!patKey(S.patente) || S.patente === '__otra') { const pt = q('#pat'); return visible(pt) ? pt : q('#selPat'); }
      if (!S.km) return q('#app input[oninput*="S.km="]');
      if (TIPOS[S.tipo] && TIPOS[S.tipo].km) {
        for (const k of KD) { const s = estDoc(k); if ((s === 'falta' || s === 'edit') && (!S[k] || !DF[k])) { const box = q('#doc-' + k); if (!box) continue; return !S[k] ? box.querySelector('input[type=date]') : box.querySelector('.upb'); } }
        if (hvDue() && !DF[HVK]) { const h = q('#hv .upb'); if (h) return h; }
      }
      return next;
    }
    if (p < pasoResumen()) { const b = bloques()[p - 3]; if (b) for (const it of b.items) { const k = b.id + '.' + it.id, v = S.res[k], box = q('#it-' + k.replace('.', '-')); if (!box) continue;
      if (!v) return box.querySelector('.opts'); if ((v === 'R' || v === 'M') && !(S.com[k] || '').trim()) return box.querySelector('textarea'); }
      return next; }
    if (p === pasoReporte() && !S.firma) return q('#cv');
    return next;
  }
  function ponMano() {
    let el = null; try { el = objetivo(); } catch (e) {}
    if (!visible(el)) { mano.style.display = 'none'; return; }
    const r = el.getBoundingClientRect(), fijo = !!el.closest('#foot');
    mano.style.position = fijo ? 'fixed' : 'absolute'; mano.className = fijo ? 'ab' : ''; mano.firstChild.textContent = fijo ? '👇' : '👆';
    const x = r.left + r.width / 2 - 18 + (fijo ? 0 : scrollX), y = (fijo ? r.top - 46 : r.bottom - 8 + scrollY);
    mano.style.left = Math.max(4, Math.min(innerWidth - 44, x)) + 'px'; mano.style.top = y + 'px'; mano.style.display = 'block';
  }
  setInterval(ponMano, 600); addEventListener('scroll', ponMano, { passive: true }); addEventListener('resize', ponMano);
  document.addEventListener('click', () => setTimeout(ponMano, 60), true); document.addEventListener('input', () => setTimeout(ponMano, 60), true);


  // ---------- certificado: fecha del certificado + declaración de anotaciones (si tiene, explicación obligatoria y alerta)
  const stH = document.createElement('style'); stH.textContent = '.upb.sel{border-style:solid;border-color:#16426F;background:#EEF4FB}.upb.sel.si{border-color:#E65100;background:#FFF0E0;color:#E65100}'; document.head.appendChild(stH);
  window.hvAnot = true;
  vHV = function () {
    if (!TIPOS[S.tipo] || !TIPOS[S.tipo].km) return '';
    const f = DF[HVK], tit = '<h3>🪪 Certificado de anotaciones vigentes</h3>';
    if (!hvDue() && !f) { const dv = dias(S.hv.vence), an = /^s/i.test(S.hv.an || '');
      return '<div class="card" id="hv">' + tit + '<div class="' + (an ? 'docw' : 'docok') + '"><b>' + (an ? '⚠️ Al día · con anotaciones declaradas' : '✅ Al día') + '</b><div class="small mut">Certificado del ' + esc(S.hv.fc || S.hv.f) + ' · se pedirá de nuevo el ' + esc(S.hv.vence) + (dv <= 15 ? ' (en ' + dv + ' días)' : '') + '</div>' + (an && S.hv.ex ? '<div class="small" style="margin-top:4px">Explicación: ' + esc(S.hv.ex) + '</div>' : '') + '</div></div>'; }
    const an = S.hvAn;
    return '<div class="card" id="hv">' + tit + '<p class="m">' + (S.hv ? 'Ya pasaron 3 meses desde el último. ' : '') + 'Suba su <b>certificado de anotaciones vigentes</b> (hoja de vida del conductor). Se pide <b>cada 3 meses</b>. Se saca gratis y en línea con su ClaveÚnica.</p>' +
      '<a class="btn gh" href="https://www.chileatiende.gob.cl/fichas/13661-hoja-de-vida-del-conductor" target="_blank" rel="noopener" style="display:block;text-decoration:none;text-align:center;padding:11px;font-size:15px;margin-top:4px">🌐 Sacar mi certificado aquí (gratis)</a><div class="small mut" style="margin-top:6px">Descárguelo y luego súbalo aquí abajo:</div>' +
      upBtns(HVK, 'fotoHV') + (f ? prev(f) : '') +
      '<label class="l">Fecha del certificado</label><input type="date" id="hvf" value="' + iso(S.hvF) + '" onchange="hvFecha(this.value)">' +
      '<label class="l">¿El certificado tiene anotaciones?</label><div class="up" id="hvan"><button type="button" class="upb' + (an === 'no' ? ' sel' : '') + '" onclick="hvAn(\'no\')">✅ No tiene</button><button type="button" class="upb' + (an === 'si' ? ' sel si' : '') + '" onclick="hvAn(\'si\')">⚠️ Sí tiene</button></div>' +
      (an === 'si' ? '<label class="l">Explique sus anotaciones (obligatorio)</label><textarea id="hvex" placeholder="Por ejemplo: parte por exceso de velocidad del año 2024, ya pagado" oninput="S.hvEx=this.value;guarda()">' + esc(S.hvEx || '') + '</textarea><div class="info w" style="margin-top:6px">⚠️ Esto quedará como alerta en el informe para su jefatura.</div>' : '') + '</div>';
  };
  const pintaHV = () => { const el = document.getElementById('hv'); if (el) el.outerHTML = vHV(); guarda(); };
  window.hvFecha = v => { S.hvF = v ? dd(aFecha(v)) : ''; guarda(); const dv = dias(S.hvF);
    if (dv != null && dv < -90) alertaUI('Ese certificado tiene más de 3 meses. Saque uno nuevo con el botón de arriba.'); else if (dv != null && dv > 0) alertaUI('La fecha del certificado no puede ser futura.'); };
  window.hvAn = x => { S.hvAn = x; pintaHV(); if (x === 'si') { VOZ.say('Explique brevemente sus anotaciones. Quedará como alerta en el informe.'); setTimeout(() => { const t = document.getElementById('hvex'); if (t) t.focus({ preventScroll: true }); }, 200); } else VOZ.say('Perfecto.'); };
  const _hvOut3 = window.hvOut;
  window.hvOut = () => { const o = _hvOut3(); if (!o) return o; const fc = aFecha(S.hvF) || new Date();
    o.fecha = S.hvF; o.an = S.hvAn; o.ex = S.hvAn === 'si' ? (S.hvEx || '').trim() : '';
    S.hv = Object.assign({}, S.hv, { fc: dd(fc), an: S.hvAn === 'si' ? 'Sí' : 'No', ex: o.ex, vence: dd(new Date(fc.getTime() + 90 * 864e5)) }); S.hvF = ''; S.hvAn = ''; S.hvEx = ''; return o; };
  const _val3 = window.validar;
  window.validar = function () { const e = _val3(); if (e) return e;
    if (S.paso === 2 && TIPOS[S.tipo] && TIPOS[S.tipo].km && hvDue()) { const dv = dias(S.hvF), ir = id => { const el = document.getElementById(id); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' }); };
      if (!S.hvF) { ir('hvf'); return 'Indique la fecha del certificado de anotaciones.'; }
      if (dv < -90) { ir('hvf'); return 'El certificado tiene más de 3 meses: saque uno nuevo.'; }
      if (dv > 0) { ir('hvf'); return 'La fecha del certificado no puede ser futura.'; }
      if (!S.hvAn) { ir('hvan'); return 'Indique si el certificado tiene anotaciones.'; }
      if (S.hvAn === 'si' && !(S.hvEx || '').trim()) { ir('hvex'); return 'Explique las anotaciones del certificado.'; } }
    return ''; };
  const _ev3 = window.evaluar;
  window.evaluar = function () {
    const E = _ev3(); if (!TIPOS[S.tipo] || !TIPOS[S.tipo].km) return E;
    if (hvDue() || DF[HVK]) { if (S.hvAn === 'si') E.al.push({ nivel: 'Media', item: 'Conductor declara anotaciones en su hoja de vida', det: (S.hvEx || '').trim() }); }
    else if (S.hv && /^s/i.test(S.hv.an || '')) E.al.push({ nivel: 'Leve', item: 'Conductor con anotaciones declaradas (certificado del ' + (S.hv.fc || S.hv.f) + ')', det: S.hv.ex || '' });
    const orden = { 'Crítica': 0, 'Documento': 1, 'Media': 2, 'Leve': 3 }; E.al.sort((a, b) => orden[a.nivel] - orden[b.nivel]);
    const crit = E.al.some(a => a.nivel === 'Crítica'), med = E.al.some(a => a.nivel === 'Media' || a.nivel === 'Documento');
    E.resultado = crit ? 'NO APTO' : med ? 'APTO CON OBSERVACIONES' : 'APTO';
    E.mensaje = crit ? 'El equipo NO debe operar hasta corregir las fallas críticas. Avisa de inmediato a tu jefatura.' : med ? 'Puede operar con precaución. Las observaciones deben corregirse pronto.' : '¡Equipo en buenas condiciones! Buen trabajo revisándolo.';
    return E;
  };
  const _obj2 = objetivo;
  objetivo = function () { const r = _obj2();
    if (S.paso === 2 && TIPOS[S.tipo] && TIPOS[S.tipo].km && hvDue() && DF[HVK] && r === q('#bNext')) {
      if (!S.hvF) return q('#hvf'); if (!S.hvAn) return q('#hvan'); if (S.hvAn === 'si' && !(S.hvEx || '').trim()) return q('#hvex'); }
    return r; };


  // ---------- dibujos de equipos (tracto con rampla, camión A4, grúa horquilla) y portada
  try { SVG.camion = "<svg viewBox=\"0 0 120 70\" width=\"92\" height=\"58\"><ellipse cx=\"60\" cy=\"66\" rx=\"56\" ry=\"2.5\" fill=\"#000\" opacity=\".08\"/><rect x=\"3\" y=\"10\" width=\"72\" height=\"38\" rx=\"2\" fill=\"#FFF8EA\" stroke=\"#F5A623\" stroke-width=\"1.5\"/><rect x=\"3\" y=\"8\" width=\"72\" height=\"4\" rx=\"1.5\" fill=\"#F5A623\"/><rect x=\"3\" y=\"48\" width=\"112\" height=\"4\" fill=\"#37474F\"/><g transform=\"translate(76 52) scale(0.72) translate(-76 -52)\"><path d=\"M76 -4 H116 Q128 -4 131 8 L136 30 L136 46 L76 46 Z\" fill=\"#16426F\"/><path d=\"M76 -4 H116 Q124 -4 126 2 H76 Z\" fill=\"#0D2B4E\"/><path d=\"M110 5 H122 Q127 5 129 12 L131.5 22 H110 Z\" fill=\"#BFE3FF\"/><path d=\"M114 7 L121 20\" stroke=\"#fff\" stroke-width=\"1.6\" opacity=\".7\"/><rect x=\"82\" y=\"6\" width=\"24\" height=\"12\" rx=\"2\" fill=\"#1E5A8F\"/><path d=\"M76 28 H136\" stroke=\"#F5A623\" stroke-width=\"4\"/><path d=\"M108 5 V44\" stroke=\"#0D2B4E\" stroke-width=\"1.2\" opacity=\".6\"/><rect x=\"109\" y=\"31\" width=\"5\" height=\"2\" rx=\"1\" fill=\"#0D2B4E\"/><rect x=\"130\" y=\"33\" width=\"7\" height=\"5\" rx=\"1\" fill=\"#FFE082\"/><rect x=\"123\" y=\"41\" width=\"15\" height=\"6\" rx=\"1.5\" fill=\"#37474F\"/><rect x=\"133\" y=\"2\" width=\"3\" height=\"13\" rx=\"1\" fill=\"#263238\"/></g><circle cx=\"20\" cy=\"58\" r=\"7\" fill=\"#263238\"/><circle cx=\"20\" cy=\"58\" r=\"3.85\" fill=\"#90A4AE\"/><circle cx=\"20\" cy=\"58\" r=\"1.4\" fill=\"#455A64\"/><circle cx=\"36\" cy=\"58\" r=\"7\" fill=\"#263238\"/><circle cx=\"36\" cy=\"58\" r=\"3.85\" fill=\"#90A4AE\"/><circle cx=\"36\" cy=\"58\" r=\"1.4\" fill=\"#455A64\"/><circle cx=\"102\" cy=\"58\" r=\"7\" fill=\"#263238\"/><circle cx=\"102\" cy=\"58\" r=\"3.85\" fill=\"#90A4AE\"/><circle cx=\"102\" cy=\"58\" r=\"1.4\" fill=\"#455A64\"/></svg>"; SVG.tracto = "<svg viewBox=\"0 0 120 70\" width=\"92\" height=\"58\"><ellipse cx=\"60\" cy=\"66\" rx=\"56\" ry=\"2.5\" fill=\"#000\" opacity=\".08\"/><rect x=\"2\" y=\"12\" width=\"72\" height=\"34\" rx=\"2\" fill=\"#ECEFF1\" stroke=\"#B0BEC5\"/><path d=\"M9 15 V44 M16 15 V44 M23 15 V44 M30 15 V44 M37 15 V44 M44 15 V44 M51 15 V44 M58 15 V44 M65 15 V44 M72 15 V44\" stroke=\"#CFD8DC\" stroke-width=\"1.3\"/><rect x=\"2\" y=\"10\" width=\"72\" height=\"3.5\" rx=\"1.5\" fill=\"#90A4AE\"/><rect x=\"2\" y=\"46\" width=\"72\" height=\"4\" fill=\"#455A64\"/><path d=\"M2 50 h72\" stroke=\"#E53935\" stroke-width=\"1.8\" stroke-dasharray=\"5 4\"/><circle cx=\"46\" cy=\"58\" r=\"6.5\" fill=\"#263238\"/><circle cx=\"46\" cy=\"58\" r=\"3.575\" fill=\"#90A4AE\"/><circle cx=\"46\" cy=\"58\" r=\"1.3\" fill=\"#455A64\"/><circle cx=\"60\" cy=\"58\" r=\"6.5\" fill=\"#263238\"/><circle cx=\"60\" cy=\"58\" r=\"3.575\" fill=\"#90A4AE\"/><circle cx=\"60\" cy=\"58\" r=\"1.3\" fill=\"#455A64\"/><rect x=\"70\" y=\"50\" width=\"46\" height=\"3\" fill=\"#37474F\"/><g transform=\"translate(77 52) scale(0.72) translate(-77 -52)\"><path d=\"M77 -4 H117 Q129 -4 132 8 L137 30 L137 46 L77 46 Z\" fill=\"#16426F\"/><path d=\"M77 -4 H117 Q125 -4 127 2 H77 Z\" fill=\"#0D2B4E\"/><path d=\"M111 5 H123 Q128 5 130 12 L132.5 22 H111 Z\" fill=\"#BFE3FF\"/><path d=\"M115 7 L122 20\" stroke=\"#fff\" stroke-width=\"1.6\" opacity=\".7\"/><rect x=\"83\" y=\"6\" width=\"24\" height=\"12\" rx=\"2\" fill=\"#1E5A8F\"/><path d=\"M77 28 H137\" stroke=\"#F5A623\" stroke-width=\"4\"/><path d=\"M109 5 V44\" stroke=\"#0D2B4E\" stroke-width=\"1.2\" opacity=\".6\"/><rect x=\"110\" y=\"31\" width=\"5\" height=\"2\" rx=\"1\" fill=\"#0D2B4E\"/><rect x=\"131\" y=\"33\" width=\"7\" height=\"5\" rx=\"1\" fill=\"#FFE082\"/><rect x=\"124\" y=\"41\" width=\"15\" height=\"6\" rx=\"1.5\" fill=\"#37474F\"/><rect x=\"134\" y=\"2\" width=\"3\" height=\"13\" rx=\"1\" fill=\"#263238\"/></g><circle cx=\"86\" cy=\"58\" r=\"7\" fill=\"#263238\"/><circle cx=\"86\" cy=\"58\" r=\"3.85\" fill=\"#90A4AE\"/><circle cx=\"86\" cy=\"58\" r=\"1.4\" fill=\"#455A64\"/><circle cx=\"108\" cy=\"58\" r=\"7\" fill=\"#263238\"/><circle cx=\"108\" cy=\"58\" r=\"3.85\" fill=\"#90A4AE\"/><circle cx=\"108\" cy=\"58\" r=\"1.4\" fill=\"#455A64\"/></svg>"; SVG.grua = "<svg viewBox=\"0 0 120 70\" width=\"92\" height=\"58\"><ellipse cx=\"60\" cy=\"66\" rx=\"50\" ry=\"2.5\" fill=\"#000\" opacity=\".08\"/><rect x=\"86\" y=\"4\" width=\"5\" height=\"54\" fill=\"#455A64\"/><rect x=\"92\" y=\"10\" width=\"4\" height=\"48\" fill=\"#607D8B\"/><rect x=\"85\" y=\"40\" width=\"13\" height=\"6\" fill=\"#37474F\"/><rect x=\"96\" y=\"56\" width=\"22\" height=\"3\" fill=\"#263238\"/><rect x=\"96\" y=\"44\" width=\"3\" height=\"15\" fill=\"#263238\"/><rect x=\"100\" y=\"51\" width=\"18\" height=\"4\" fill=\"#A1887F\"/><rect x=\"101\" y=\"38\" width=\"16\" height=\"13\" rx=\"1\" fill=\"#D7CCC8\" stroke=\"#A1887F\"/><path d=\"M42 10 H80 L84 14\" stroke=\"#263238\" stroke-width=\"3\" fill=\"none\"/><path d=\"M46 10 V36 M78 10 V34\" stroke=\"#263238\" stroke-width=\"3\"/><path d=\"M24 36 Q24 30 32 30 H46 L50 36 H84 V56 H24 Z\" fill=\"#F5A623\"/><path d=\"M24 36 Q24 30 32 30 H40 V56 H24 Z\" fill=\"#E09310\"/><rect x=\"52\" y=\"24\" width=\"10\" height=\"13\" rx=\"3\" fill=\"#37474F\"/><rect x=\"50\" y=\"34\" width=\"16\" height=\"4\" rx=\"2\" fill=\"#263238\"/><path d=\"M70 36 L76 22\" stroke=\"#263238\" stroke-width=\"2.4\" stroke-linecap=\"round\"/><circle cx=\"76\" cy=\"21\" r=\"2.5\" fill=\"#263238\"/><rect x=\"30\" y=\"26\" width=\"5\" height=\"5\" rx=\"1\" fill=\"#FFB300\"/><rect x=\"31.5\" y=\"22\" width=\"2\" height=\"4\" fill=\"#263238\"/><circle cx=\"36\" cy=\"57\" r=\"8\" fill=\"#263238\"/><circle cx=\"36\" cy=\"57\" r=\"4.4\" fill=\"#90A4AE\"/><circle cx=\"36\" cy=\"57\" r=\"1.6\" fill=\"#455A64\"/><circle cx=\"74\" cy=\"56\" r=\"9\" fill=\"#263238\"/><circle cx=\"74\" cy=\"56\" r=\"4.95\" fill=\"#90A4AE\"/><circle cx=\"74\" cy=\"56\" r=\"1.8\" fill=\"#455A64\"/></svg>"; } catch (e) {}
  const PORTADA = "<div style=\"display:flex;align-items:flex-end;justify-content:center;gap:6px;margin-bottom:6px\"><svg viewBox=\"0 0 250 100\" style=\"width:70%;max-width:260px;height:auto\"><ellipse cx=\"125\" cy=\"96\" rx=\"118\" ry=\"3\" fill=\"#000\" opacity=\".08\"/><rect x=\"4\" y=\"14\" width=\"160\" height=\"56\" rx=\"3\" fill=\"#ECEFF1\" stroke=\"#B0BEC5\"/><path d=\"M14 18 V68 M24 18 V68 M34 18 V68 M44 18 V68 M54 18 V68 M64 18 V68 M74 18 V68 M84 18 V68 M94 18 V68 M104 18 V68 M114 18 V68 M124 18 V68 M134 18 V68 M144 18 V68 M154 18 V68\" stroke=\"#CFD8DC\" stroke-width=\"1.6\"/><rect x=\"4\" y=\"12\" width=\"160\" height=\"5\" rx=\"2\" fill=\"#90A4AE\"/><rect x=\"26\" y=\"30\" width=\"116\" height=\"16\" rx=\"3\" fill=\"#16426F\"/><text x=\"84\" y=\"41.5\" font-family=\"Arial\" font-weight=\"700\" font-size=\"9.5\" fill=\"#fff\" text-anchor=\"middle\">CONSTRUCTOR CENTER</text><rect x=\"4\" y=\"70\" width=\"160\" height=\"6\" fill=\"#455A64\"/><path d=\"M4 76 h160\" stroke=\"#E53935\" stroke-width=\"2.4\" stroke-dasharray=\"7 5\"/><rect x=\"62\" y=\"76\" width=\"4\" height=\"9\" fill=\"#37474F\"/><rect x=\"58\" y=\"85\" width=\"12\" height=\"2.5\" fill=\"#263238\"/><circle cx=\"112\" cy=\"88\" r=\"9\" fill=\"#263238\"/><circle cx=\"112\" cy=\"88\" r=\"4.95\" fill=\"#90A4AE\"/><circle cx=\"112\" cy=\"88\" r=\"1.8\" fill=\"#455A64\"/><circle cx=\"132\" cy=\"88\" r=\"9\" fill=\"#263238\"/><circle cx=\"132\" cy=\"88\" r=\"4.95\" fill=\"#90A4AE\"/><circle cx=\"132\" cy=\"88\" r=\"1.8\" fill=\"#455A64\"/><circle cx=\"152\" cy=\"88\" r=\"9\" fill=\"#263238\"/><circle cx=\"152\" cy=\"88\" r=\"4.95\" fill=\"#90A4AE\"/><circle cx=\"152\" cy=\"88\" r=\"1.8\" fill=\"#455A64\"/><rect x=\"160\" y=\"78\" width=\"78\" height=\"5\" fill=\"#37474F\"/><path d=\"M176 28 H216 Q228 28 231 40 L236 62 L236 78 L176 78 Z\" fill=\"#16426F\"/><path d=\"M176 28 H216 Q224 28 226 34 H176 Z\" fill=\"#0D2B4E\"/><path d=\"M210 37 H222 Q227 37 229 44 L231.5 54 H210 Z\" fill=\"#BFE3FF\"/><path d=\"M214 39 L221 52\" stroke=\"#fff\" stroke-width=\"1.6\" opacity=\".7\"/><rect x=\"182\" y=\"38\" width=\"24\" height=\"12\" rx=\"2\" fill=\"#1E5A8F\"/><path d=\"M176 60 H236\" stroke=\"#F5A623\" stroke-width=\"4\"/><path d=\"M208 37 V76\" stroke=\"#0D2B4E\" stroke-width=\"1.2\" opacity=\".6\"/><rect x=\"209\" y=\"63\" width=\"5\" height=\"2\" rx=\"1\" fill=\"#0D2B4E\"/><rect x=\"230\" y=\"65\" width=\"7\" height=\"5\" rx=\"1\" fill=\"#FFE082\"/><rect x=\"223\" y=\"73\" width=\"15\" height=\"6\" rx=\"1.5\" fill=\"#37474F\"/><rect x=\"233\" y=\"34\" width=\"3\" height=\"13\" rx=\"1\" fill=\"#263238\"/><circle cx=\"192\" cy=\"88\" r=\"10\" fill=\"#263238\"/><circle cx=\"192\" cy=\"88\" r=\"5.5\" fill=\"#90A4AE\"/><circle cx=\"192\" cy=\"88\" r=\"2\" fill=\"#455A64\"/><circle cx=\"226\" cy=\"88\" r=\"10\" fill=\"#263238\"/><circle cx=\"226\" cy=\"88\" r=\"5.5\" fill=\"#90A4AE\"/><circle cx=\"226\" cy=\"88\" r=\"2\" fill=\"#455A64\"/></svg><svg viewBox=\"0 0 120 70\" style=\"width:28%;max-width:105px;height:auto\"><ellipse cx=\"60\" cy=\"66\" rx=\"50\" ry=\"2.5\" fill=\"#000\" opacity=\".08\"/><rect x=\"86\" y=\"4\" width=\"5\" height=\"54\" fill=\"#455A64\"/><rect x=\"92\" y=\"10\" width=\"4\" height=\"48\" fill=\"#607D8B\"/><rect x=\"85\" y=\"40\" width=\"13\" height=\"6\" fill=\"#37474F\"/><rect x=\"96\" y=\"56\" width=\"22\" height=\"3\" fill=\"#263238\"/><rect x=\"96\" y=\"44\" width=\"3\" height=\"15\" fill=\"#263238\"/><rect x=\"100\" y=\"51\" width=\"18\" height=\"4\" fill=\"#A1887F\"/><rect x=\"101\" y=\"38\" width=\"16\" height=\"13\" rx=\"1\" fill=\"#D7CCC8\" stroke=\"#A1887F\"/><path d=\"M42 10 H80 L84 14\" stroke=\"#263238\" stroke-width=\"3\" fill=\"none\"/><path d=\"M46 10 V36 M78 10 V34\" stroke=\"#263238\" stroke-width=\"3\"/><path d=\"M24 36 Q24 30 32 30 H46 L50 36 H84 V56 H24 Z\" fill=\"#F5A623\"/><path d=\"M24 36 Q24 30 32 30 H40 V56 H24 Z\" fill=\"#E09310\"/><rect x=\"52\" y=\"24\" width=\"10\" height=\"13\" rx=\"3\" fill=\"#37474F\"/><rect x=\"50\" y=\"34\" width=\"16\" height=\"4\" rx=\"2\" fill=\"#263238\"/><path d=\"M70 36 L76 22\" stroke=\"#263238\" stroke-width=\"2.4\" stroke-linecap=\"round\"/><circle cx=\"76\" cy=\"21\" r=\"2.5\" fill=\"#263238\"/><rect x=\"30\" y=\"26\" width=\"5\" height=\"5\" rx=\"1\" fill=\"#FFB300\"/><rect x=\"31.5\" y=\"22\" width=\"2\" height=\"4\" fill=\"#263238\"/><circle cx=\"36\" cy=\"57\" r=\"8\" fill=\"#263238\"/><circle cx=\"36\" cy=\"57\" r=\"4.4\" fill=\"#90A4AE\"/><circle cx=\"36\" cy=\"57\" r=\"1.6\" fill=\"#455A64\"/><circle cx=\"74\" cy=\"56\" r=\"9\" fill=\"#263238\"/><circle cx=\"74\" cy=\"56\" r=\"4.95\" fill=\"#90A4AE\"/><circle cx=\"74\" cy=\"56\" r=\"1.8\" fill=\"#455A64\"/></svg></div>";
  const stI = document.createElement('style'); stI.textContent = '.it-h .e svg{display:block}.eq svg{flex:0 0 92px;height:58px}'; document.head.appendChild(stI);
  const _vRut4 = window.vRut; window.vRut = function () { return _vRut4().replace('<div class="big">🚛🔧</div>', PORTADA); };

  // ---------- dibujos v3 (proporciones reales)
  try { SVG.camion = "<svg viewBox=\"0 0 120 70\" width=\"92\" height=\"58\"><ellipse cx=\"60\" cy=\"66.5\" rx=\"57\" ry=\"2\" fill=\"#000\" opacity=\".12\"/><rect x=\"4\" y=\"16\" width=\"76\" height=\"34\" rx=\"2\" fill=\"#FFF8EA\" stroke=\"#E0A030\"/><path d=\"M14 19 V48 M24 19 V48 M34 19 V48 M44 19 V48 M54 19 V48 M64 19 V48 M74 19 V48\" stroke=\"#FBE3B5\" stroke-width=\"1.1\"/><rect x=\"4\" y=\"14\" width=\"76\" height=\"3.5\" rx=\"1.5\" fill=\"#F5A623\"/><rect x=\"4\" y=\"50\" width=\"114\" height=\"4\" fill=\"#37474F\"/><rect x=\"4\" y=\"54\" width=\"4\" height=\"6\" fill=\"#263238\"/><path d=\"M7.199999999999999 59.7 A8.8 8.8 0 0 1 24.8 59.7\" fill=\"none\" stroke=\"#263238\" stroke-width=\"2.6\"/><circle cx=\"16\" cy=\"59.7\" r=\"6.3\" fill=\"#1C1C1C\"/><circle cx=\"16\" cy=\"59.7\" r=\"3.9\" fill=\"#C9D1D6\"/><circle cx=\"16\" cy=\"59.7\" r=\"3.9\" fill=\"none\" stroke=\"#8A979E\" stroke-width=\"0.6\"/><circle cx=\"16\" cy=\"59.7\" r=\"1.6\" fill=\"#6B7A82\"/><circle cx=\"18.7\" cy=\"59.7\" r=\"0.3\" fill=\"#59666D\"/><circle cx=\"17.9\" cy=\"61.6\" r=\"0.3\" fill=\"#59666D\"/><circle cx=\"16\" cy=\"62.4\" r=\"0.3\" fill=\"#59666D\"/><circle cx=\"14.1\" cy=\"61.6\" r=\"0.3\" fill=\"#59666D\"/><circle cx=\"13.3\" cy=\"59.7\" r=\"0.3\" fill=\"#59666D\"/><circle cx=\"14.1\" cy=\"57.8\" r=\"0.3\" fill=\"#59666D\"/><circle cx=\"16\" cy=\"57\" r=\"0.3\" fill=\"#59666D\"/><circle cx=\"17.9\" cy=\"57.8\" r=\"0.3\" fill=\"#59666D\"/><circle cx=\"31\" cy=\"59.7\" r=\"6.3\" fill=\"#1C1C1C\"/><circle cx=\"31\" cy=\"59.7\" r=\"3.9\" fill=\"#C9D1D6\"/><circle cx=\"31\" cy=\"59.7\" r=\"3.9\" fill=\"none\" stroke=\"#8A979E\" stroke-width=\"0.6\"/><circle cx=\"31\" cy=\"59.7\" r=\"1.6\" fill=\"#6B7A82\"/><circle cx=\"33.7\" cy=\"59.7\" r=\"0.3\" fill=\"#59666D\"/><circle cx=\"32.9\" cy=\"61.6\" r=\"0.3\" fill=\"#59666D\"/><circle cx=\"31\" cy=\"62.4\" r=\"0.3\" fill=\"#59666D\"/><circle cx=\"29.1\" cy=\"61.6\" r=\"0.3\" fill=\"#59666D\"/><circle cx=\"28.3\" cy=\"59.7\" r=\"0.3\" fill=\"#59666D\"/><circle cx=\"29.1\" cy=\"57.8\" r=\"0.3\" fill=\"#59666D\"/><circle cx=\"31\" cy=\"57\" r=\"0.3\" fill=\"#59666D\"/><circle cx=\"32.9\" cy=\"57.8\" r=\"0.3\" fill=\"#59666D\"/><path d=\"M83 19.6 Q83 18 85 18 H109.4 Q113.4 18 114.4 22.8 L116 42.8 V58 H113.8 A8.8 8.8 0 0 0 96.2 58 H83 Z\" fill=\"#16426F\"/><path d=\"M83 19.6 Q83 18 85 18 H109.4 Q112 18 112.7 20.8 H83 Z\" fill=\"#0D2B4E\"/><path d=\"M106.1 24.4 H112.7 Q113.9 24.4 114.2 27.6 L115.2 36.4 H106.1 Z\" fill=\"#BFE3FF\"/><path d=\"M108.1 25.6 L111.4 35.2\" stroke=\"#fff\" stroke-width=\"1.2\" opacity=\".75\"/><rect x=\"85.6\" y=\"24.8\" width=\"16.5\" height=\"8\" rx=\"1.5\" fill=\"#1E5A8F\"/><path d=\"M104.8 24.4 V56.4\" stroke=\"#0B2440\" stroke-width=\"1\"/><rect x=\"101.5\" y=\"40\" width=\"2.3\" height=\"1.6\" rx=\".8\" fill=\"#0B2440\"/><path d=\"M83 42.8 H116\" stroke=\"#F5A623\" stroke-width=\"2.8\"/><rect x=\"110.7\" y=\"44.8\" width=\"5\" height=\"6.8\" rx=\"1\" fill=\"#0B2440\"/><path d=\"M111.1 46.4 H115.5\" stroke=\"#5C7A99\" stroke-width=\".8\"/><path d=\"M111.1 48.2 H115.5\" stroke=\"#5C7A99\" stroke-width=\".8\"/><path d=\"M111.1 50 H115.5\" stroke=\"#5C7A99\" stroke-width=\".8\"/><rect x=\"113.4\" y=\"46.8\" width=\"3\" height=\"2.8\" rx=\"1\" fill=\"#FFE082\"/><rect x=\"109.4\" y=\"53.2\" width=\"7.3\" height=\"6.4\" rx=\"1.5\" fill=\"#37474F\"/><rect x=\"115\" y=\"22\" width=\"1.7\" height=\"10.4\" rx=\"1\" fill=\"#263238\"/><rect x=\"101.5\" y=\"57.2\" width=\"4.6\" height=\"2\" fill=\"#263238\"/><circle cx=\"105\" cy=\"59.7\" r=\"6.3\" fill=\"#1C1C1C\"/><circle cx=\"105\" cy=\"59.7\" r=\"3.9\" fill=\"#C9D1D6\"/><circle cx=\"105\" cy=\"59.7\" r=\"3.9\" fill=\"none\" stroke=\"#8A979E\" stroke-width=\"0.6\"/><circle cx=\"105\" cy=\"59.7\" r=\"1.6\" fill=\"#6B7A82\"/><circle cx=\"107.7\" cy=\"59.7\" r=\"0.3\" fill=\"#59666D\"/><circle cx=\"106.9\" cy=\"61.6\" r=\"0.3\" fill=\"#59666D\"/><circle cx=\"105\" cy=\"62.4\" r=\"0.3\" fill=\"#59666D\"/><circle cx=\"103.1\" cy=\"61.6\" r=\"0.3\" fill=\"#59666D\"/><circle cx=\"102.3\" cy=\"59.7\" r=\"0.3\" fill=\"#59666D\"/><circle cx=\"103.1\" cy=\"57.8\" r=\"0.3\" fill=\"#59666D\"/><circle cx=\"105\" cy=\"57\" r=\"0.3\" fill=\"#59666D\"/><circle cx=\"106.9\" cy=\"57.8\" r=\"0.3\" fill=\"#59666D\"/></svg>"; SVG.tracto = "<svg viewBox=\"150 22 136 78\" width=\"92\" height=\"58\"><ellipse cx=\"145\" cy=\"96.8\" rx=\"140\" ry=\"2.4\" fill=\"#000\" opacity=\".12\"/><rect x=\"6\" y=\"30\" width=\"220\" height=\"45\" rx=\"2\" fill=\"#F4F6F8\" stroke=\"#B0BEC5\"/><path d=\"M18 33 V73 M30 33 V73 M42 33 V73 M54 33 V73 M66 33 V73 M78 33 V73 M90 33 V73 M102 33 V73 M114 33 V73 M126 33 V73 M138 33 V73 M150 33 V73 M162 33 V73 M174 33 V73 M186 33 V73 M198 33 V73 M210 33 V73 M222 33 V73 \" stroke=\"#DDE3E7\" stroke-width=\"1.4\"/><rect x=\"6\" y=\"28\" width=\"220\" height=\"4\" rx=\"1.5\" fill=\"#90A4AE\"/><rect x=\"6\" y=\"30\" width=\"3\" height=\"45\" fill=\"#B0BEC5\"/><rect x=\"223\" y=\"30\" width=\"3\" height=\"45\" fill=\"#B0BEC5\"/><rect x=\"6\" y=\"75\" width=\"220\" height=\"5\" fill=\"#4B5A62\"/><path d=\"M6 77.5 h220\" stroke=\"#E53935\" stroke-width=\"2\" stroke-dasharray=\"7 5\"/><rect x=\"96\" y=\"80\" width=\"56\" height=\"3\" rx=\"1\" fill=\"#B0BEC5\"/><rect x=\"6\" y=\"80\" width=\"5\" height=\"10\" fill=\"#263238\"/><rect x=\"30\" y=\"80\" width=\"62\" height=\"3\" fill=\"#37474F\"/><circle cx=\"40\" cy=\"87.5\" r=\"8.5\" fill=\"#1C1C1C\"/><circle cx=\"40\" cy=\"87.5\" r=\"5.3\" fill=\"#C9D1D6\"/><circle cx=\"40\" cy=\"87.5\" r=\"5.3\" fill=\"none\" stroke=\"#8A979E\" stroke-width=\"0.9\"/><circle cx=\"40\" cy=\"87.5\" r=\"2.2\" fill=\"#6B7A82\"/><circle cx=\"43.7\" cy=\"87.5\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"42.6\" cy=\"90.1\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"40\" cy=\"91.2\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"37.4\" cy=\"90.1\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"36.3\" cy=\"87.5\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"37.4\" cy=\"84.9\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"40\" cy=\"83.8\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"42.6\" cy=\"84.9\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"61\" cy=\"87.5\" r=\"8.5\" fill=\"#1C1C1C\"/><circle cx=\"61\" cy=\"87.5\" r=\"5.3\" fill=\"#C9D1D6\"/><circle cx=\"61\" cy=\"87.5\" r=\"5.3\" fill=\"none\" stroke=\"#8A979E\" stroke-width=\"0.9\"/><circle cx=\"61\" cy=\"87.5\" r=\"2.2\" fill=\"#6B7A82\"/><circle cx=\"64.7\" cy=\"87.5\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"63.6\" cy=\"90.1\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"61\" cy=\"91.2\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"58.4\" cy=\"90.1\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"57.3\" cy=\"87.5\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"58.4\" cy=\"84.9\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"61\" cy=\"83.8\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"63.6\" cy=\"84.9\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"82\" cy=\"87.5\" r=\"8.5\" fill=\"#1C1C1C\"/><circle cx=\"82\" cy=\"87.5\" r=\"5.3\" fill=\"#C9D1D6\"/><circle cx=\"82\" cy=\"87.5\" r=\"5.3\" fill=\"none\" stroke=\"#8A979E\" stroke-width=\"0.9\"/><circle cx=\"82\" cy=\"87.5\" r=\"2.2\" fill=\"#6B7A82\"/><circle cx=\"85.7\" cy=\"87.5\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"84.6\" cy=\"90.1\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"82\" cy=\"91.2\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"79.4\" cy=\"90.1\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"78.3\" cy=\"87.5\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"79.4\" cy=\"84.9\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"82\" cy=\"83.8\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"84.6\" cy=\"84.9\" r=\"0.5\" fill=\"#59666D\"/><rect x=\"168\" y=\"80\" width=\"4\" height=\"8\" fill=\"#5C6B73\"/><rect x=\"165\" y=\"88\" width=\"10\" height=\"2.4\" rx=\"1\" fill=\"#263238\"/><rect x=\"172\" y=\"81\" width=\"5\" height=\"3\" fill=\"#F5A623\"/><rect x=\"192\" y=\"79\" width=\"90\" height=\"5\" fill=\"#37474F\"/><rect x=\"196\" y=\"75\" width=\"22\" height=\"4\" fill=\"#263238\"/><rect x=\"219\" y=\"80\" width=\"18\" height=\"10\" rx=\"3\" fill=\"#B0BEC5\"/><rect x=\"219\" y=\"80\" width=\"18\" height=\"3\" rx=\"1.5\" fill=\"#ECEFF1\"/><path d=\"M193 87.5 A11.5 11.5 0 0 1 215 87.5\" fill=\"none\" stroke=\"#263238\" stroke-width=\"3.5\"/><circle cx=\"204\" cy=\"87.5\" r=\"8.5\" fill=\"#1C1C1C\"/><circle cx=\"204\" cy=\"87.5\" r=\"5.3\" fill=\"#C9D1D6\"/><circle cx=\"204\" cy=\"87.5\" r=\"5.3\" fill=\"none\" stroke=\"#8A979E\" stroke-width=\"0.9\"/><circle cx=\"204\" cy=\"87.5\" r=\"2.2\" fill=\"#6B7A82\"/><circle cx=\"207.7\" cy=\"87.5\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"206.6\" cy=\"90.1\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"204\" cy=\"91.2\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"201.4\" cy=\"90.1\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"200.3\" cy=\"87.5\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"201.4\" cy=\"84.9\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"204\" cy=\"83.8\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"206.6\" cy=\"84.9\" r=\"0.5\" fill=\"#59666D\"/><path d=\"M239 30 H247 V40 H239 Z\" fill=\"#0D2B4E\"/><path d=\"M239 32.2 Q239 30 241.5 30 H272.6 Q277.6 30 278.9 36.6 L281 64.1 V85 H277 A11 11 0 0 0 255 85 H239 Z\" fill=\"#16426F\"/><path d=\"M239 32.2 Q239 30 241.5 30 H272.6 Q276 30 276.8 33.9 H239 Z\" fill=\"#0D2B4E\"/><path d=\"M268.4 38.8 H276.8 Q278.3 38.8 278.7 43.2 L280 55.3 H268.4 Z\" fill=\"#BFE3FF\"/><path d=\"M270.9 40.5 L275.1 53.7\" stroke=\"#fff\" stroke-width=\"1.2\" opacity=\".75\"/><rect x=\"242.4\" y=\"39.4\" width=\"21\" height=\"11\" rx=\"1.5\" fill=\"#1E5A8F\"/><path d=\"M266.7 38.8 V82.8\" stroke=\"#0B2440\" stroke-width=\"1\"/><rect x=\"262.5\" y=\"60.3\" width=\"2.9\" height=\"1.6\" rx=\".8\" fill=\"#0B2440\"/><path d=\"M239 64.1 H281\" stroke=\"#F5A623\" stroke-width=\"3.9\"/><rect x=\"274.3\" y=\"66.9\" width=\"6.3\" height=\"9.4\" rx=\"1\" fill=\"#0B2440\"/><path d=\"M274.7 69.1 H280.4\" stroke=\"#5C7A99\" stroke-width=\".8\"/><path d=\"M274.7 71.5 H280.4\" stroke=\"#5C7A99\" stroke-width=\".8\"/><path d=\"M274.7 74 H280.4\" stroke=\"#5C7A99\" stroke-width=\".8\"/><rect x=\"277.6\" y=\"69.6\" width=\"3.8\" height=\"3.9\" rx=\"1\" fill=\"#FFE082\"/><rect x=\"272.6\" y=\"78.4\" width=\"9.2\" height=\"8.8\" rx=\"1.5\" fill=\"#37474F\"/><rect x=\"279.7\" y=\"35.5\" width=\"2.1\" height=\"14.3\" rx=\"1\" fill=\"#263238\"/><rect x=\"262.5\" y=\"83.9\" width=\"5.9\" height=\"2\" fill=\"#263238\"/><circle cx=\"266\" cy=\"87.5\" r=\"8.5\" fill=\"#1C1C1C\"/><circle cx=\"266\" cy=\"87.5\" r=\"5.3\" fill=\"#C9D1D6\"/><circle cx=\"266\" cy=\"87.5\" r=\"5.3\" fill=\"none\" stroke=\"#8A979E\" stroke-width=\"0.9\"/><circle cx=\"266\" cy=\"87.5\" r=\"2.2\" fill=\"#6B7A82\"/><circle cx=\"269.7\" cy=\"87.5\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"268.6\" cy=\"90.1\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"266\" cy=\"91.2\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"263.4\" cy=\"90.1\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"262.3\" cy=\"87.5\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"263.4\" cy=\"84.9\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"266\" cy=\"83.8\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"268.6\" cy=\"84.9\" r=\"0.5\" fill=\"#59666D\"/></svg>"; SVG.grua = "<svg viewBox=\"0 0 120 70\" width=\"92\" height=\"58\"><ellipse cx=\"62\" cy=\"66.5\" rx=\"52\" ry=\"2\" fill=\"#000\" opacity=\".12\"/><rect x=\"86\" y=\"4\" width=\"5\" height=\"54\" fill=\"#455A64\"/><rect x=\"92\" y=\"10\" width=\"4\" height=\"48\" fill=\"#607D8B\"/><rect x=\"85\" y=\"38\" width=\"13\" height=\"7\" rx=\"1\" fill=\"#37474F\"/><rect x=\"96\" y=\"60\" width=\"22\" height=\"3\" fill=\"#263238\"/><rect x=\"96\" y=\"44\" width=\"3\" height=\"19\" fill=\"#263238\"/><rect x=\"100\" y=\"55\" width=\"18\" height=\"5\" fill=\"#A1887F\"/><rect x=\"101\" y=\"40\" width=\"16\" height=\"15\" rx=\"1\" fill=\"#D7CCC8\" stroke=\"#A1887F\"/><path d=\"M101 47 h16\" stroke=\"#A1887F\"/><path d=\"M42 10 H80 L84 14\" stroke=\"#263238\" stroke-width=\"3\" fill=\"none\"/><path d=\"M46 10 V38 M78 10 V36\" stroke=\"#263238\" stroke-width=\"3\"/><path d=\"M22 40 Q22 32 31 32 H46 L50 38 H84 V56 H22 Z\" fill=\"#F5A623\"/><path d=\"M22 40 Q22 32 31 32 H40 V56 H22 Z\" fill=\"#E09310\"/><rect x=\"52\" y=\"25\" width=\"10\" height=\"14\" rx=\"3\" fill=\"#37474F\"/><rect x=\"50\" y=\"36\" width=\"16\" height=\"4\" rx=\"2\" fill=\"#263238\"/><path d=\"M70 38 L76 24\" stroke=\"#263238\" stroke-width=\"2.4\" stroke-linecap=\"round\"/><circle cx=\"76\" cy=\"23\" r=\"2.5\" fill=\"#263238\"/><rect x=\"29\" y=\"27\" width=\"5\" height=\"5\" rx=\"1\" fill=\"#FFB300\"/><rect x=\"30.5\" y=\"23\" width=\"2\" height=\"4\" fill=\"#263238\"/><circle cx=\"35\" cy=\"58.5\" r=\"8\" fill=\"#1C1C1C\"/><circle cx=\"35\" cy=\"58.5\" r=\"5\" fill=\"#C9D1D6\"/><circle cx=\"35\" cy=\"58.5\" r=\"5\" fill=\"none\" stroke=\"#8A979E\" stroke-width=\"0.8\"/><circle cx=\"35\" cy=\"58.5\" r=\"2.1\" fill=\"#6B7A82\"/><circle cx=\"38.4\" cy=\"58.5\" r=\"0.4\" fill=\"#59666D\"/><circle cx=\"37.4\" cy=\"60.9\" r=\"0.4\" fill=\"#59666D\"/><circle cx=\"35\" cy=\"61.9\" r=\"0.4\" fill=\"#59666D\"/><circle cx=\"32.6\" cy=\"60.9\" r=\"0.4\" fill=\"#59666D\"/><circle cx=\"31.6\" cy=\"58.5\" r=\"0.4\" fill=\"#59666D\"/><circle cx=\"32.6\" cy=\"56.1\" r=\"0.4\" fill=\"#59666D\"/><circle cx=\"35\" cy=\"55.1\" r=\"0.4\" fill=\"#59666D\"/><circle cx=\"37.4\" cy=\"56.1\" r=\"0.4\" fill=\"#59666D\"/><circle cx=\"73\" cy=\"57.5\" r=\"9\" fill=\"#1C1C1C\"/><circle cx=\"73\" cy=\"57.5\" r=\"5.6\" fill=\"#C9D1D6\"/><circle cx=\"73\" cy=\"57.5\" r=\"5.6\" fill=\"none\" stroke=\"#8A979E\" stroke-width=\"0.9\"/><circle cx=\"73\" cy=\"57.5\" r=\"2.3\" fill=\"#6B7A82\"/><circle cx=\"76.9\" cy=\"57.5\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"75.7\" cy=\"60.2\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"73\" cy=\"61.4\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"70.3\" cy=\"60.2\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"69.1\" cy=\"57.5\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"70.3\" cy=\"54.8\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"73\" cy=\"53.6\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"75.7\" cy=\"54.8\" r=\"0.5\" fill=\"#59666D\"/></svg>"; } catch (e) {}
  const PORTADA3 = "<div style=\"display:flex;align-items:flex-end;justify-content:center;gap:6px;margin-bottom:6px\"><svg viewBox=\"0 0 290 100\" style=\"width:72%;max-width:290px;height:auto\"><ellipse cx=\"145\" cy=\"96.8\" rx=\"140\" ry=\"2.4\" fill=\"#000\" opacity=\".12\"/><rect x=\"6\" y=\"30\" width=\"220\" height=\"45\" rx=\"2\" fill=\"#F4F6F8\" stroke=\"#B0BEC5\"/><path d=\"M18 33 V73 M30 33 V73 M42 33 V73 M54 33 V73 M66 33 V73 M78 33 V73 M90 33 V73 M102 33 V73 M114 33 V73 M126 33 V73 M138 33 V73 M150 33 V73 M162 33 V73 M174 33 V73 M186 33 V73 M198 33 V73 M210 33 V73 M222 33 V73 \" stroke=\"#DDE3E7\" stroke-width=\"1.4\"/><rect x=\"6\" y=\"28\" width=\"220\" height=\"4\" rx=\"1.5\" fill=\"#90A4AE\"/><rect x=\"6\" y=\"30\" width=\"3\" height=\"45\" fill=\"#B0BEC5\"/><rect x=\"223\" y=\"30\" width=\"3\" height=\"45\" fill=\"#B0BEC5\"/><text x=\"112\" y=\"58\" font-family=\"Arial,Helvetica,sans-serif\" font-weight=\"800\" font-size=\"15\" fill=\"#16426F\" text-anchor=\"middle\" letter-spacing=\".5\">CONSTRUCTOR CENTER</text><rect x=\"40\" y=\"62\" width=\"144\" height=\"2.5\" fill=\"#F5A623\"/><rect x=\"6\" y=\"75\" width=\"220\" height=\"5\" fill=\"#4B5A62\"/><path d=\"M6 77.5 h220\" stroke=\"#E53935\" stroke-width=\"2\" stroke-dasharray=\"7 5\"/><rect x=\"96\" y=\"80\" width=\"56\" height=\"3\" rx=\"1\" fill=\"#B0BEC5\"/><rect x=\"6\" y=\"80\" width=\"5\" height=\"10\" fill=\"#263238\"/><rect x=\"30\" y=\"80\" width=\"62\" height=\"3\" fill=\"#37474F\"/><circle cx=\"40\" cy=\"87.5\" r=\"8.5\" fill=\"#1C1C1C\"/><circle cx=\"40\" cy=\"87.5\" r=\"5.3\" fill=\"#C9D1D6\"/><circle cx=\"40\" cy=\"87.5\" r=\"5.3\" fill=\"none\" stroke=\"#8A979E\" stroke-width=\"0.9\"/><circle cx=\"40\" cy=\"87.5\" r=\"2.2\" fill=\"#6B7A82\"/><circle cx=\"43.7\" cy=\"87.5\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"42.6\" cy=\"90.1\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"40\" cy=\"91.2\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"37.4\" cy=\"90.1\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"36.3\" cy=\"87.5\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"37.4\" cy=\"84.9\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"40\" cy=\"83.8\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"42.6\" cy=\"84.9\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"61\" cy=\"87.5\" r=\"8.5\" fill=\"#1C1C1C\"/><circle cx=\"61\" cy=\"87.5\" r=\"5.3\" fill=\"#C9D1D6\"/><circle cx=\"61\" cy=\"87.5\" r=\"5.3\" fill=\"none\" stroke=\"#8A979E\" stroke-width=\"0.9\"/><circle cx=\"61\" cy=\"87.5\" r=\"2.2\" fill=\"#6B7A82\"/><circle cx=\"64.7\" cy=\"87.5\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"63.6\" cy=\"90.1\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"61\" cy=\"91.2\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"58.4\" cy=\"90.1\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"57.3\" cy=\"87.5\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"58.4\" cy=\"84.9\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"61\" cy=\"83.8\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"63.6\" cy=\"84.9\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"82\" cy=\"87.5\" r=\"8.5\" fill=\"#1C1C1C\"/><circle cx=\"82\" cy=\"87.5\" r=\"5.3\" fill=\"#C9D1D6\"/><circle cx=\"82\" cy=\"87.5\" r=\"5.3\" fill=\"none\" stroke=\"#8A979E\" stroke-width=\"0.9\"/><circle cx=\"82\" cy=\"87.5\" r=\"2.2\" fill=\"#6B7A82\"/><circle cx=\"85.7\" cy=\"87.5\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"84.6\" cy=\"90.1\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"82\" cy=\"91.2\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"79.4\" cy=\"90.1\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"78.3\" cy=\"87.5\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"79.4\" cy=\"84.9\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"82\" cy=\"83.8\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"84.6\" cy=\"84.9\" r=\"0.5\" fill=\"#59666D\"/><rect x=\"168\" y=\"80\" width=\"4\" height=\"8\" fill=\"#5C6B73\"/><rect x=\"165\" y=\"88\" width=\"10\" height=\"2.4\" rx=\"1\" fill=\"#263238\"/><rect x=\"172\" y=\"81\" width=\"5\" height=\"3\" fill=\"#F5A623\"/><rect x=\"192\" y=\"79\" width=\"90\" height=\"5\" fill=\"#37474F\"/><rect x=\"196\" y=\"75\" width=\"22\" height=\"4\" fill=\"#263238\"/><rect x=\"219\" y=\"80\" width=\"18\" height=\"10\" rx=\"3\" fill=\"#B0BEC5\"/><rect x=\"219\" y=\"80\" width=\"18\" height=\"3\" rx=\"1.5\" fill=\"#ECEFF1\"/><path d=\"M193 87.5 A11.5 11.5 0 0 1 215 87.5\" fill=\"none\" stroke=\"#263238\" stroke-width=\"3.5\"/><circle cx=\"204\" cy=\"87.5\" r=\"8.5\" fill=\"#1C1C1C\"/><circle cx=\"204\" cy=\"87.5\" r=\"5.3\" fill=\"#C9D1D6\"/><circle cx=\"204\" cy=\"87.5\" r=\"5.3\" fill=\"none\" stroke=\"#8A979E\" stroke-width=\"0.9\"/><circle cx=\"204\" cy=\"87.5\" r=\"2.2\" fill=\"#6B7A82\"/><circle cx=\"207.7\" cy=\"87.5\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"206.6\" cy=\"90.1\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"204\" cy=\"91.2\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"201.4\" cy=\"90.1\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"200.3\" cy=\"87.5\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"201.4\" cy=\"84.9\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"204\" cy=\"83.8\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"206.6\" cy=\"84.9\" r=\"0.5\" fill=\"#59666D\"/><path d=\"M239 30 H247 V40 H239 Z\" fill=\"#0D2B4E\"/><path d=\"M239 32.2 Q239 30 241.5 30 H272.6 Q277.6 30 278.9 36.6 L281 64.1 V85 H277 A11 11 0 0 0 255 85 H239 Z\" fill=\"#16426F\"/><path d=\"M239 32.2 Q239 30 241.5 30 H272.6 Q276 30 276.8 33.9 H239 Z\" fill=\"#0D2B4E\"/><path d=\"M268.4 38.8 H276.8 Q278.3 38.8 278.7 43.2 L280 55.3 H268.4 Z\" fill=\"#BFE3FF\"/><path d=\"M270.9 40.5 L275.1 53.7\" stroke=\"#fff\" stroke-width=\"1.2\" opacity=\".75\"/><rect x=\"242.4\" y=\"39.4\" width=\"21\" height=\"11\" rx=\"1.5\" fill=\"#1E5A8F\"/><path d=\"M266.7 38.8 V82.8\" stroke=\"#0B2440\" stroke-width=\"1\"/><rect x=\"262.5\" y=\"60.3\" width=\"2.9\" height=\"1.6\" rx=\".8\" fill=\"#0B2440\"/><path d=\"M239 64.1 H281\" stroke=\"#F5A623\" stroke-width=\"3.9\"/><rect x=\"274.3\" y=\"66.9\" width=\"6.3\" height=\"9.4\" rx=\"1\" fill=\"#0B2440\"/><path d=\"M274.7 69.1 H280.4\" stroke=\"#5C7A99\" stroke-width=\".8\"/><path d=\"M274.7 71.5 H280.4\" stroke=\"#5C7A99\" stroke-width=\".8\"/><path d=\"M274.7 74 H280.4\" stroke=\"#5C7A99\" stroke-width=\".8\"/><rect x=\"277.6\" y=\"69.6\" width=\"3.8\" height=\"3.9\" rx=\"1\" fill=\"#FFE082\"/><rect x=\"272.6\" y=\"78.4\" width=\"9.2\" height=\"8.8\" rx=\"1.5\" fill=\"#37474F\"/><rect x=\"279.7\" y=\"35.5\" width=\"2.1\" height=\"14.3\" rx=\"1\" fill=\"#263238\"/><rect x=\"262.5\" y=\"83.9\" width=\"5.9\" height=\"2\" fill=\"#263238\"/><circle cx=\"266\" cy=\"87.5\" r=\"8.5\" fill=\"#1C1C1C\"/><circle cx=\"266\" cy=\"87.5\" r=\"5.3\" fill=\"#C9D1D6\"/><circle cx=\"266\" cy=\"87.5\" r=\"5.3\" fill=\"none\" stroke=\"#8A979E\" stroke-width=\"0.9\"/><circle cx=\"266\" cy=\"87.5\" r=\"2.2\" fill=\"#6B7A82\"/><circle cx=\"269.7\" cy=\"87.5\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"268.6\" cy=\"90.1\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"266\" cy=\"91.2\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"263.4\" cy=\"90.1\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"262.3\" cy=\"87.5\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"263.4\" cy=\"84.9\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"266\" cy=\"83.8\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"268.6\" cy=\"84.9\" r=\"0.5\" fill=\"#59666D\"/></svg><svg viewBox=\"0 0 120 70\" style=\"width:26%;max-width:105px;height:auto\"><ellipse cx=\"62\" cy=\"66.5\" rx=\"52\" ry=\"2\" fill=\"#000\" opacity=\".12\"/><rect x=\"86\" y=\"4\" width=\"5\" height=\"54\" fill=\"#455A64\"/><rect x=\"92\" y=\"10\" width=\"4\" height=\"48\" fill=\"#607D8B\"/><rect x=\"85\" y=\"38\" width=\"13\" height=\"7\" rx=\"1\" fill=\"#37474F\"/><rect x=\"96\" y=\"60\" width=\"22\" height=\"3\" fill=\"#263238\"/><rect x=\"96\" y=\"44\" width=\"3\" height=\"19\" fill=\"#263238\"/><rect x=\"100\" y=\"55\" width=\"18\" height=\"5\" fill=\"#A1887F\"/><rect x=\"101\" y=\"40\" width=\"16\" height=\"15\" rx=\"1\" fill=\"#D7CCC8\" stroke=\"#A1887F\"/><path d=\"M101 47 h16\" stroke=\"#A1887F\"/><path d=\"M42 10 H80 L84 14\" stroke=\"#263238\" stroke-width=\"3\" fill=\"none\"/><path d=\"M46 10 V38 M78 10 V36\" stroke=\"#263238\" stroke-width=\"3\"/><path d=\"M22 40 Q22 32 31 32 H46 L50 38 H84 V56 H22 Z\" fill=\"#F5A623\"/><path d=\"M22 40 Q22 32 31 32 H40 V56 H22 Z\" fill=\"#E09310\"/><rect x=\"52\" y=\"25\" width=\"10\" height=\"14\" rx=\"3\" fill=\"#37474F\"/><rect x=\"50\" y=\"36\" width=\"16\" height=\"4\" rx=\"2\" fill=\"#263238\"/><path d=\"M70 38 L76 24\" stroke=\"#263238\" stroke-width=\"2.4\" stroke-linecap=\"round\"/><circle cx=\"76\" cy=\"23\" r=\"2.5\" fill=\"#263238\"/><rect x=\"29\" y=\"27\" width=\"5\" height=\"5\" rx=\"1\" fill=\"#FFB300\"/><rect x=\"30.5\" y=\"23\" width=\"2\" height=\"4\" fill=\"#263238\"/><circle cx=\"35\" cy=\"58.5\" r=\"8\" fill=\"#1C1C1C\"/><circle cx=\"35\" cy=\"58.5\" r=\"5\" fill=\"#C9D1D6\"/><circle cx=\"35\" cy=\"58.5\" r=\"5\" fill=\"none\" stroke=\"#8A979E\" stroke-width=\"0.8\"/><circle cx=\"35\" cy=\"58.5\" r=\"2.1\" fill=\"#6B7A82\"/><circle cx=\"38.4\" cy=\"58.5\" r=\"0.4\" fill=\"#59666D\"/><circle cx=\"37.4\" cy=\"60.9\" r=\"0.4\" fill=\"#59666D\"/><circle cx=\"35\" cy=\"61.9\" r=\"0.4\" fill=\"#59666D\"/><circle cx=\"32.6\" cy=\"60.9\" r=\"0.4\" fill=\"#59666D\"/><circle cx=\"31.6\" cy=\"58.5\" r=\"0.4\" fill=\"#59666D\"/><circle cx=\"32.6\" cy=\"56.1\" r=\"0.4\" fill=\"#59666D\"/><circle cx=\"35\" cy=\"55.1\" r=\"0.4\" fill=\"#59666D\"/><circle cx=\"37.4\" cy=\"56.1\" r=\"0.4\" fill=\"#59666D\"/><circle cx=\"73\" cy=\"57.5\" r=\"9\" fill=\"#1C1C1C\"/><circle cx=\"73\" cy=\"57.5\" r=\"5.6\" fill=\"#C9D1D6\"/><circle cx=\"73\" cy=\"57.5\" r=\"5.6\" fill=\"none\" stroke=\"#8A979E\" stroke-width=\"0.9\"/><circle cx=\"73\" cy=\"57.5\" r=\"2.3\" fill=\"#6B7A82\"/><circle cx=\"76.9\" cy=\"57.5\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"75.7\" cy=\"60.2\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"73\" cy=\"61.4\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"70.3\" cy=\"60.2\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"69.1\" cy=\"57.5\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"70.3\" cy=\"54.8\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"73\" cy=\"53.6\" r=\"0.5\" fill=\"#59666D\"/><circle cx=\"75.7\" cy=\"54.8\" r=\"0.5\" fill=\"#59666D\"/></svg></div>";
  const _vRut5 = window.vRut; window.vRut = function () { return _vRut5().replace(PORTADA, PORTADA3); };

  render();
})();
