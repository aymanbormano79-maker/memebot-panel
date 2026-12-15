'use strict';
const OWNER = 'aymanbormano79-maker', REPO = 'memebot-panel';
const BASE = 'https://raw.githubusercontent.com/' + OWNER + '/' + REPO + '/data/';
const DEX = 'https://api.dexscreener.com/tokens/v1/';
const START = 150, SLIP = 0.01, FEE = 0.003, PRIO = 0.02;
const LIVE_MS = 10000, DATA_MS = 5000;
const CHAIN_NAME = { solana: 'Solana', base: 'Base', ethereum: 'Ethereum', bsc: 'BSC' };
const CHAIN_SHORT = { solana: 'SOL', base: 'BASE', ethereum: 'ETH', bsc: 'BSC' };

const S = { data: null, bucket: 0, dataAt: 0, liveAt: 0, live: {}, livePts: [], tokPts: {}, tf: 'LIVE', seenFeed: null, openId: null, firstRender: true, fetchingData: false, fetchingLive: false };
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const chainOf = (o) => ((o && o.chain) || 'solana').toLowerCase();
const keyOf = (chain, addr) => chain + ':' + (chain === 'solana' ? addr : String(addr).toLowerCase());
const now = () => Date.now() / 1000;

function money(v, sign) {
  const a = Math.abs(v), s = a.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return (sign ? (v >= 0 ? '+' : '-') : (v < 0 ? '-' : '')) + '$' + s;
}
function pct(v) { return (v >= 0 ? '+' : '') + v.toFixed(2) + '%'; }
function compact(v) {
  if (!v) return '-';
  if (v >= 1e9) return '$' + (v / 1e9).toFixed(2) + 'B';
  if (v >= 1e6) return '$' + (v / 1e6).toFixed(2) + 'M';
  if (v >= 1e3) return '$' + (v / 1e3).toFixed(1) + 'K';
  return '$' + v.toFixed(0);
}
function price(p) {
  if (!p) return '-';
  if (p >= 1) return '$' + p.toFixed(4);
  const z = Math.floor(-Math.log10(p));
  return '$' + p.toFixed(Math.min(z + 4, 14));
}
function ago(sec) { sec = Math.max(0, Math.round(sec)); return sec < 60 ? sec + ' s' : sec < 3600 ? Math.floor(sec / 60) + ' min' : Math.floor(sec / 3600) + ' h'; }
function badge(o) { const c = chainOf(o); return '<span class="chain ' + esc(c) + '">' + esc(CHAIN_SHORT[c] || c) + '</span>'; }
function hhmm(ts) { const d = new Date(ts * 1000); return d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' }); }

/* ---------------- live position math ---------------- */
function liveOf(p) { return S.live[keyOf(chainOf(p), p.mint)]; }
function posValue(p) {
  const l = liveOf(p), cur = p.current_price;
  if (!l || !l.price || !cur) return { value: p.value_usd, price: cur, live: false };
  const qty = (p.value_usd + PRIO) / (cur * (1 - SLIP) * (1 - FEE));
  const v = Math.max(qty * l.price * (1 - SLIP) * (1 - FEE) - PRIO, 0);
  return { value: v, price: l.price, live: true };
}
function equityNow() {
  const d = S.data; if (!d) return null;
  const ops = d.open_positions || [];
  if (!ops.length) return d.equity;
  return d.cash + ops.reduce((s, p) => s + posValue(p).value, 0);
}

/* ---------------- data fetching ---------------- */
async function getJSON(url) {
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(r.status);
  return r.json();
}
async function fetchData() {
  if (S.fetchingData) return; S.fetchingData = true;
  try {
    const bs = (S.data && S.data.bucket_s) || 20;
    const k = Math.floor((now() - 12) / bs);
    if (k <= S.bucket) return;
    for (const kk of [k, k - 1, k - 2, k - 3, k - 5, k - 8]) {
      if (kk <= S.bucket) break;
      try { const d = await getJSON(BASE + 'd/' + kk + '.json'); applyData(d, kk); return; } catch (e) { /* try older */ }
    }
    if (!S.data) { const d = await getJSON(BASE + 'latest.json?t=' + Date.now()); applyData(d, d.bucket || 0); }
  } catch (e) { console.warn('data', e); } finally { S.fetchingData = false; }
}
async function fetchLive() {
  const d = S.data; if (!d || S.fetchingLive) return;
  const ops = d.open_positions || [];
  if (!ops.length && S.openId == null) return;
  const byChain = {};
  const add = (o) => { if (!o || !o.mint) return; const c = chainOf(o); (byChain[c] = byChain[c] || new Set()).add(o.mint); };
  ops.forEach(add);
  if (S.openId != null) add((d.positions_detail || []).find((x) => x.id === S.openId));
  S.fetchingLive = true;
  try {
    const jobs = [];
    for (const [c, set] of Object.entries(byChain)) {
      const arr = [...set];
      for (let i = 0; i < arr.length; i += 30) jobs.push(getJSON(DEX + c + '/' + arr.slice(i, i + 30).join(',')).then((pairs) => ({ c, pairs })).catch(() => null));
    }
    const res = await Promise.all(jobs);
    const t = now(), best = {};
    for (const r of res) {
      if (!r || !Array.isArray(r.pairs)) continue;
      for (const p of r.pairs) {
        const a = p.baseToken && p.baseToken.address; if (!a || !p.priceUsd) continue;
        const k = keyOf(r.c, a), liq = (p.liquidity && p.liquidity.usd) || 0;
        if (best[k] && best[k].liq >= liq) continue;
        best[k] = { price: +p.priceUsd, liq, mcap: p.marketCap || p.fdv || 0, vol24: (p.volume && p.volume.h24) || 0, vol1: (p.volume && p.volume.h1) || 0, at: t };
      }
    }
    if (Object.keys(best).length) {
      Object.assign(S.live, best); S.liveAt = Date.now();
      for (const [k, v] of Object.entries(best)) { const a = (S.tokPts[k] = S.tokPts[k] || []); a.push({ ts: t, v: v.price }); if (a.length > 400) a.shift(); }
      pushLivePoint(); renderHeadline(); renderPositions(); drawEquity(); if (S.openId != null) renderDetail(false); checkATH();
    }
  } finally { S.fetchingLive = false; }
}
function pushLivePoint() {
  const e = equityNow(); if (e == null) return;
  S.livePts.push({ ts: now(), v: e });
  const cut = now() - 6 * 3600; while (S.livePts.length && S.livePts[0].ts < cut) S.livePts.shift();
  try { localStorage.setItem('livePts', JSON.stringify(S.livePts.slice(-800))); } catch (e) {}
}

function applyData(d, k) {
  const prev = S.data; S.data = d; S.bucket = k; S.dataAt = Date.now();
  // drop live prices for tokens no longer open (keep detail one)
  pushLivePoint();
  renderAll(prev);
  if (S.firstRender) { S.firstRender = false; fetchLive(); }
}

/* ---------------- rendering ---------------- */
function setRoller(el, str) {
  const sig = str.replace(/\d/g, '0');
  if (el.dataset.sig !== sig) {
    el.dataset.sig = sig;
    el.innerHTML = [...str].map((c) => /\d/.test(c) ? '<span class="roll"><span>' + '0123456789'.split('').map((n) => '<i>' + n + '</i>').join('') + '</span></span>' : '<span class="ch">' + esc(c) + '</span>').join('');
    el.offsetHeight; // reflow so the first roll animates
  }
  const cols = el.querySelectorAll('.roll > span'); let i = 0;
  [...str].forEach((c) => { if (/\d/.test(c)) { cols[i].style.transform = 'translateY(-' + (+c * 1.1) + 'em)'; i++; } });
}
function renderHeadline() {
  const d = S.data; if (!d) return;
  const e = equityNow(), start = d.start_balance || START, pnl = e - start, up = pnl >= 0;
  setRoller($('balance'), money(e));
  const pe = $('pnl'); pe.textContent = money(pnl, true) + ' (' + pct((e / start - 1) * 100) + ')'; pe.className = 'pnl ' + (up ? 'up' : 'down');
  const m = $('mult'); m.textContent = (e / start).toFixed(3) + 'x'; m.className = 'mult' + (up ? '' : ' down');
}
function renderStatus() {
  const d = S.data; if (!d) return;
  const on = d.bot_status === 'En marcha';
  $('botdot').className = 'dot ' + (on ? 'on' : 'off');
  const dataAge = d.published_ts ? now() - d.published_ts : (Date.now() - S.dataAt) / 1000;
  let s = (on ? 'Bot en marcha' : 'Bot parado') + ' · datos hace ' + ago(dataAge);
  if (S.liveAt && (d.open_positions || []).length) s += ' · precios hace ' + ago((Date.now() - S.liveAt) / 1000);
  $('botstatus').textContent = s;
  document.querySelectorAll('.pulse').forEach((p) => p.classList.toggle('off', !on));
}
function renderAll(prev) {
  const d = S.data;
  const chains = new Set(['solana']);
  [...(d.positions_detail || []), ...(d.analyst || []), ...(d.feed || [])].forEach((o) => chains.add(chainOf(o)));
  (d.chains || []).forEach((c) => chains.add(String((c && c.chain) || c).toLowerCase()));
  $('chains').textContent = 'Memecoins · ' + (chains.size > 2 ? [...chains].map((c) => CHAIN_SHORT[c] || c.toUpperCase()).join(' · ') : [...chains].map((c) => CHAIN_NAME[c] || c).join(' · '));
  $('sub').textContent = 'Saldo inicial ' + money(d.start_balance || START) + ' · en marcha desde ' + d.started_at + ' · máximo ' + money(d.ath_equity || 0);
  renderHeadline(); renderStatus(); renderAgents(); renderPositions(); renderFeed(); renderClosed(); drawEquity();
  if (S.openId != null) renderDetail(false);
  checkATH();
}
function renderAgents() {
  const d = S.data, sc = d.scanner || {}, ex = d.executor || {}, rk = d.risk || {};
  $('ag-scanner').innerHTML = '<span class="big">' + (sc.pools_scanned_total || 0).toLocaleString('es-ES') + '</span>pools escaneados<br><b>' + (sc.tokens_seen || 0).toLocaleString('es-ES') + '</b> tokens únicos<br>último: <b>' + (sc.last_scan_discovered || 0) + '</b> vistos · <b>' + (sc.last_scan_passed || 0) + '</b> pasan';
  const an = (d.analyst || []).slice(0, 3);
  $('ag-analyst').innerHTML = an.length ? an.map((a) => '<div class="sc"><span><b>' + esc(a.symbol) + '</b>' + badge(a) + '</span><span class="' + (a.score >= 70 ? 'up' : 'down') + '"><b class="' + (a.score >= 70 ? 'up' : 'down') + '">' + Math.round(a.score) + '</b>/100</span></div>').join('') + '<div style="margin-top:2px">compra desde 70/100</div>' : 'Sin puntuaciones aún';
  $('ag-executor').innerHTML = '<span class="big">' + (ex.position_pct || 8) + '% del saldo</span>por operación<br>abiertas: <b>' + (ex.open_count || 0) + '/' + (ex.max_positions || d.max_positions || 0) + '</b>' + (ex.last_buy_symbol ? '<br>última: <b>' + esc(ex.last_buy_symbol) + '</b> ' + money(ex.last_buy_usd) : '');
  $('ag-risk').innerHTML = '<span class="big">-' + (rk.stop_loss_pct || 6) + '% stop</span>trailing stop: sale si cae ' + (rk.trail_pct || 10) + '% desde máximo' + (rk.last_exit_symbol ? '<br>última: <b>' + esc(rk.last_exit_symbol) + '</b> <span class="' + (rk.last_exit_pnl_pct >= 0 ? 'up' : 'down') + '">' + pct(rk.last_exit_pnl_pct) + '</span>' : '');
}
function renderPositions() {
  const d = S.data, ops = d.open_positions || [];
  $('opencount').textContent = ops.length + '/' + (d.max_positions || '-');
  if (!ops.length) { $('positions').innerHTML = '<div class="empty">Sin posiciones abiertas. El bot está buscando la próxima moneda.</div>'; return; }
  $('positions').innerHTML = ops.map((p) => {
    const v = posValue(p), pnl = v.value - p.cost_usd, pp = (v.value / p.cost_usd - 1) * 100, up = pnl >= 0;
    return '<div class="row" data-id="' + p.id + '"><div class="av">' + esc(p.symbol.slice(0, 3)) + '</div><div class="rmain"><b>' + esc(p.symbol) + '</b>' + badge(p) + '<small>' + price(v.price) + ' · entrada ' + esc(p.entry_time.split(' ').pop()) + ' · ' + money(p.cost_usd) + '</small></div><div class="rright">' + money(v.value) + '<small class="' + (up ? 'up' : 'down') + '">' + pct(pp) + ' · ' + money(pnl, true) + '</small></div></div>';
  }).join('');
}
function feedKey(f) { return f.ts + ':' + f.kind + ':' + f.position_id; }
function renderFeed() {
  const items = (S.data.feed || []).slice(0, 15);
  const first = !S.seenFeed; S.seenFeed = S.seenFeed || new Set();
  if (!items.length) { $('feed').innerHTML = '<div class="empty">Todavía no hay operaciones.</div>'; return; }
  $('feed').innerHTML = items.map((f, i) => {
    const k = feedKey(f), isNew = !S.seenFeed.has(k);
    const tag = f.kind === 'buy' ? 'COMPRA' : f.kind === 'stop' ? 'STOP' : 'VENTA';
    let main, right;
    if (f.kind === 'buy') { main = 'Compró <b>' + esc(f.symbol) + '</b>' + badge(f); right = '<span>' + money(f.usd) + '</span><small class="muted">' + (f.pct_of_stack || 8) + '% del saldo</small>'; }
    else { const up = f.pnl_usd >= 0; main = 'Vendió <b>' + esc(f.symbol) + '</b>' + badge(f); right = '<span class="' + (up ? 'up' : 'down') + '">' + pct(f.pnl_pct) + '</span><small class="' + (up ? 'up' : 'down') + '">' + money(f.pnl_usd, true) + '</small>'; }
    return '<div class="fi' + (isNew ? ' new' : '') + '" style="' + (isNew && first ? 'animation-delay:' + (i * 70) + 'ms' : '') + '" data-id="' + f.position_id + '"><span class="tag ' + f.kind + '">' + tag + '</span><div class="rmain">' + main + '<small>' + esc(f.reason || '') + ' · ' + esc((f.time || '').split(' ').pop()) + '</small></div><div class="rright">' + right + '</div></div>';
  }).join('');
  items.forEach((f) => S.seenFeed.add(feedKey(f)));
}
function renderClosed() {
  const d = S.data;
  const cl = (d.positions_detail || []).filter((p) => p.status === 'cerrada').sort((a, b) => b.exit_ts - a.exit_ts).slice(0, 25);
  $('stats').textContent = (d.closed_trades || 0) + ' ops · ' + (d.win_rate || 0) + '% acierto · ' + money(d.realized_pnl || 0, true);
  $('closed').innerHTML = cl.length ? cl.map((p) => { const up = p.pnl_usd >= 0; return '<div class="row" data-id="' + p.id + '"><div class="av">' + esc(p.symbol.slice(0, 3)) + '</div><div class="rmain"><b>' + esc(p.symbol) + '</b>' + badge(p) + '<small>' + esc(p.exit_reason) + ' · ' + esc(p.exit_time.split(' ').pop()) + '</small></div><div class="rright"><span class="' + (up ? 'up' : 'down') + '">' + pct(p.pnl_pct) + '</span><small class="' + (up ? 'up' : 'down') + '">' + money(p.pnl_usd, true) + '</small></div></div>'; }).join('') : '<div class="empty">Aún no hay operaciones cerradas.</div>';
}

/* ---------------- charts ---------------- */
function drawArea(cv, pts, o) {
  o = o || {};
  const dpr = window.devicePixelRatio || 1, W = cv.clientWidth, H = cv.clientHeight;
  if (!W) return;
  cv.width = W * dpr; cv.height = H * dpr;
  const g = cv.getContext('2d'); g.scale(dpr, dpr); g.clearRect(0, 0, W, H);
  if (pts.length < 2) { g.fillStyle = '#55555d'; g.font = '13px -apple-system,sans-serif'; g.textAlign = 'center'; g.fillText(o.empty || 'Esperando datos…', W / 2, H / 2); return; }
  const col = o.color || '#00ff88';
  let t0 = pts[0].ts, t1 = pts[pts.length - 1].ts; if (t1 === t0) t1 = t0 + 1;
  const vals = pts.map((p) => p.v).concat((o.lines || []).map((l) => l.v)).concat((o.markers || []).map((m) => m.v));
  let lo = Math.min(...vals), hi = Math.max(...vals); if (hi - lo < 1e-12) { hi += Math.abs(hi) * 0.01 || 1; lo -= Math.abs(lo) * 0.01 || 1; }
  const pad = (hi - lo) * 0.15; lo -= pad; hi += pad;
  const L = 4, R = W - 4, T = 10, B = H - 18;
  const X = (t) => L + (t - t0) / (t1 - t0) * (R - L), Y = (v) => B - (v - lo) / (hi - lo) * (B - T);
  (o.lines || []).forEach((l) => { if (l.v < lo || l.v > hi) return; g.save(); g.setLineDash([4, 4]); g.strokeStyle = l.color; g.globalAlpha = .55; g.lineWidth = 1; g.beginPath(); g.moveTo(L, Y(l.v)); g.lineTo(R, Y(l.v)); g.stroke(); g.restore(); g.fillStyle = l.color; g.font = '10px -apple-system,sans-serif'; g.textAlign = 'left'; g.fillText(l.label, L + 2, Y(l.v) - 3); });
  const path = () => { g.beginPath(); g.moveTo(X(pts[0].ts), Y(pts[0].v)); for (let i = 1; i < pts.length; i++) { const x0 = X(pts[i - 1].ts), y0 = Y(pts[i - 1].v), x1 = X(pts[i].ts), y1 = Y(pts[i].v), mx = (x0 + x1) / 2; g.bezierCurveTo(mx, y0, mx, y1, x1, y1); } };
  const grad = g.createLinearGradient(0, T, 0, B); grad.addColorStop(0, col + '55'); grad.addColorStop(1, col + '00');
  path(); g.lineTo(X(pts[pts.length - 1].ts), B); g.lineTo(X(pts[0].ts), B); g.closePath(); g.fillStyle = grad; g.fill();
  g.save(); g.shadowColor = col; g.shadowBlur = 12; g.strokeStyle = col; g.lineWidth = 2.2; path(); g.stroke(); g.restore();
  const lp = pts[pts.length - 1]; g.save(); g.shadowColor = col; g.shadowBlur = 14; g.fillStyle = col; g.beginPath(); g.arc(X(lp.ts), Y(lp.v), 3.6, 0, 7); g.fill(); g.restore();
  (o.markers || []).forEach((m) => { if (m.ts < t0 - 1 || m.ts > t1 + 1) return; const x = X(Math.min(Math.max(m.ts, t0), t1)), y = Y(m.v), c = m.kind === 'buy' ? '#00ff88' : '#ff3b5c'; g.fillStyle = c; g.strokeStyle = '#000'; g.lineWidth = 2; g.beginPath(); if (m.kind === 'buy') { g.moveTo(x, y + 2); g.lineTo(x - 6, y + 12); g.lineTo(x + 6, y + 12); } else { g.moveTo(x, y - 2); g.lineTo(x - 6, y - 12); g.lineTo(x + 6, y - 12); } g.closePath(); g.stroke(); g.fill(); g.font = 'bold 10px -apple-system,sans-serif'; g.textAlign = x < L + 24 ? 'left' : x > R - 24 ? 'right' : 'center'; g.fillText(m.kind === 'buy' ? 'COMPRA' : 'VENTA', x < L + 24 ? L : x > R - 24 ? R : x, m.kind === 'buy' ? y + 23 : y - 15); });
  g.fillStyle = '#55555d'; g.font = '10px -apple-system,sans-serif'; g.textAlign = 'left'; g.fillText(hhmm(t0), L, H - 4); g.textAlign = 'right'; g.fillText(hhmm(t1), R, H - 4);
  if (o.fmt) { g.textAlign = 'right'; g.fillText(o.fmt(hi - pad), R, T + 2); g.fillText(o.fmt(lo + pad), R, B - 4); }
}
const TF = { LIVE: 1200, '1H': 3600, '4H': 14400, '1D': 86400, '1W': 604800, ALL: Infinity };
function drawEquity() {
  const d = S.data; if (!d) return;
  const curve = (d.equity_curve_ts || []).map((p) => ({ ts: p.ts, v: p.equity }));
  const lastTs = curve.length ? curve[curve.length - 1].ts : 0;
  const pts = curve.concat(S.livePts.filter((p) => p.ts > lastTs));
  const e = equityNow(); if (e != null) pts.push({ ts: now(), v: e });
  const cut = now() - TF[S.tf];
  let sel = pts.filter((p) => p.ts >= cut);
  const before = pts.filter((p) => p.ts < cut).pop(); if (before && isFinite(cut)) sel.unshift({ ts: cut, v: before.v });
  drawArea($('eq'), sel, { lines: [{ v: d.start_balance || START, color: '#8a8a94', label: '$150' }], fmt: (v) => '$' + v.toFixed(2), empty: 'Sin datos en este periodo' });
}

/* ---------------- detail sheet ---------------- */
function openDetail(id) { S.openId = id; $('sheet').classList.remove('hidden'); renderDetail(true); fetchLive(); }
function closeDetail() { S.openId = null; $('sheet').classList.add('hidden'); }
function renderDetail() {
  const d = S.data, p = (d.positions_detail || []).find((x) => x.id === S.openId);
  if (!p) { $('detail').innerHTML = '<div class="empty">No hay detalle para esta moneda todavía.</div>'; return; }
  const c = chainOf(p), open = p.status === 'abierta', k = keyOf(c, p.mint), l = S.live[k];
  const op = (d.open_positions || []).find((x) => x.id === p.id);
  const pv = op ? posValue(op) : null;
  const cur = open ? (pv ? pv.price : p.current_price) : p.exit_price;
  const chg = (cur / p.entry_price - 1) * 100;
  const pnl = open && pv ? pv.value - p.size_usd : p.pnl_usd, pnlp = open && pv ? (pv.value / p.size_usd - 1) * 100 : p.pnl_pct;
  const age = (p.age_h || 0) + (d.published_ts ? (now() - d.published_ts) / 3600 : 0);
  const mcap = (open && l && l.mcap) || p.mcap, liq = (open && l && l.liq) || p.liquidity, v24 = (l && l.vol24) || p.vol_h24;
  const up = chg >= 0;
  $('detail').innerHTML =
    '<div class="dt-h">' + esc(p.symbol) + badge(p) + '</div><div class="dt-s">' + esc(p.symbol) + ' · ' + esc(CHAIN_NAME[c] || c) + ' · ' + age.toFixed(1) + 'h' + (p.name && p.name !== p.symbol ? ' · ' + esc(p.name) : '') + '</div>' +
    '<div class="dt-p">' + price(cur) + ' <span class="' + (up ? 'up' : 'down') + '" style="font-size:16px">' + pct(chg) + '</span></div>' +
    '<div class="muted">' + (open ? 'Posición abierta' + (pv && pv.live ? ' · precio en vivo' : '') : 'Cerrada ' + esc(p.exit_time) + ' · ' + esc(p.exit_reason)) + '</div>' +
    '<canvas id="pc"></canvas>' +
    '<div class="grid">' +
    kv('Tamaño', money(p.size_usd)) + kv(open ? 'PnL en vivo' : 'PnL', '<span class="' + (pnl >= 0 ? 'up' : 'down') + '">' + money(pnl, true) + ' (' + pct(pnlp) + ')</span>') +
    kv('Market cap', compact(mcap)) + kv('Liquidez', compact(liq)) +
    kv('Holders', p.holders ? p.holders.toLocaleString('es-ES') : '-') + kv('Volumen 24h', compact(v24)) +
    kv('Entrada', esc(p.entry_time.split(' ').pop()) + ' · ' + price(p.entry_price)) + kv(open ? 'Stop / trailing' : 'Salida', open ? price(p.stop_price) + ' / ' + price(p.trail_price) : esc(p.exit_time.split(' ').pop()) + ' · ' + price(p.exit_price)) +
    kv('Puntuación', Math.round(p.score) + '/100') + kv('DEX', esc(p.dex || '-')) +
    '</div><a class="btn" target="_blank" rel="noopener" href="https://dexscreener.com/' + esc(c) + '/' + esc(p.mint) + '">Ver en DexScreener</a>';
  const hist = (p.history || []).map((h) => ({ ts: h.ts, v: h.price }));
  const lastH = hist.length ? hist[hist.length - 1].ts : 0;
  const pts = open ? hist.concat((S.tokPts[k] || []).filter((x) => x.ts > lastH)) : hist;
  const markers = [{ ts: p.entry_ts, v: p.entry_price, kind: 'buy' }]; if (!open && p.exit_ts) markers.push({ ts: p.exit_ts, v: p.exit_price, kind: 'sell' });
  const lines = open ? [{ v: p.stop_price, color: '#ff3b5c', label: 'stop -6%' }, { v: p.trail_price, color: '#ffd23f', label: 'trailing' }] : [];
  requestAnimationFrame(() => drawArea($('pc'), pts, { color: up ? '#00ff88' : '#ff3b5c', markers, lines, fmt: price, empty: 'Sin historial de precio' }));
}
function kv(k, v) { return '<div class="kv"><small>' + k + '</small><b>' + v + '</b></div>'; }

/* ---------------- confetti on new ATH above $150 ---------------- */
function checkATH() {
  const d = S.data; if (!d) return;
  const e = Math.max(equityNow() || 0, d.ath_equity || 0);
  let stored = parseFloat(localStorage.getItem('ath') || 'NaN');
  if (isNaN(stored)) { localStorage.setItem('ath', String(Math.max(START, e))); return; }
  if (e > START && e > stored + 0.01) { localStorage.setItem('ath', String(e)); confetti(); }
}
function confetti() {
  const cv = $('confetti'), g = cv.getContext('2d'), W = cv.width = innerWidth, H = cv.height = innerHeight;
  const cols = ['#00ff88', '#ffffff', '#ffd23f', '#00c2ff'];
  const ps = Array.from({ length: 110 }, () => ({ x: Math.random() * W, y: -20 - Math.random() * H * 0.4, vx: (Math.random() - .5) * 2, vy: 2 + Math.random() * 3, r: Math.random() * 6.28, s: 4 + Math.random() * 5, c: cols[Math.random() * 4 | 0] }));
  const t0 = performance.now();
  (function f(t) { g.clearRect(0, 0, W, H); ps.forEach((p) => { p.x += p.vx; p.y += p.vy; p.r += .1; g.save(); g.translate(p.x, p.y); g.rotate(p.r); g.fillStyle = p.c; g.globalAlpha = Math.max(0, 1 - (t - t0) / 3500); g.fillRect(-p.s / 2, -p.s / 4, p.s, p.s / 2); g.restore(); }); if (t - t0 < 3500) requestAnimationFrame(f); else g.clearRect(0, 0, W, H); })(t0);
}

/* ---------------- events & loop ---------------- */
$('pills').addEventListener('click', (e) => { const b = e.target.closest('button'); if (!b) return; S.tf = b.dataset.tf; document.querySelectorAll('#pills button').forEach((x) => x.classList.toggle('on', x === b)); drawEquity(); });
document.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) return closeDetail(); const r = e.target.closest('[data-id]'); if (r && !r.closest('#sheet')) { const id = +r.dataset.id; if (id) openDetail(id); } });
window.addEventListener('resize', () => { drawEquity(); if (S.openId != null) renderDetail(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { fetchData(); fetchLive(); } });
try { S.livePts = (JSON.parse(localStorage.getItem('livePts') || '[]') || []).filter((p) => p.ts > now() - 6 * 3600); } catch (e) {}
fetchData();
setInterval(() => { if (!document.hidden) fetchData(); }, DATA_MS);
setInterval(() => { if (!document.hidden) fetchLive(); }, LIVE_MS);
setInterval(renderStatus, 1000);
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
