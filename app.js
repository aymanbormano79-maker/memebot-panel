'use strict';
const OWNER = 'aymanbormano79-maker', REPO = 'memebot-panel';
const BASE = 'https://raw.githubusercontent.com/' + OWNER + '/' + REPO + '/data/';
const DATA_MS = 5000;
const CH = { solana: 'SOL', base: 'BASE', bsc: 'BSC', ethereum: 'ETH' };
const REG_ES = { OK: 'Mercado OK', CAUTION: 'Precaución', DANGER: 'PELIGRO' };
const S = { data: null, bucket: 0, busy: false };
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const usd = (x, d) => (x == null || isNaN(x)) ? '—' : (x < 0 ? '-' : '') + '$' + Math.abs(x).toFixed(d == null ? 2 : d);
const sgn = (x, d) => (x == null || isNaN(x)) ? '—' : (x >= 0 ? '+' : '-') + '$' + Math.abs(x).toFixed(d == null ? 2 : d);
const pct = (x, d) => (x == null || isNaN(x)) ? '—' : (x >= 0 ? '+' : '') + Number(x).toFixed(d == null ? 2 : d) + '%';
const cls = (x) => x > 0 ? 'pos' : x < 0 ? 'neg' : '';
const num = (x, d) => (x == null || isNaN(x)) ? '—' : Number(x).toLocaleString('es-ES', { maximumFractionDigits: d == null ? 1 : d });
const px = (p) => p == null ? '—' : (p >= 1 ? p.toFixed(4) : Number(p).toPrecision(4));

async function getJSON(u) {
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const to = ctl ? setTimeout(() => ctl.abort(), 12000) : null;
  try {
    const r = await fetch(u, ctl ? { cache: 'no-store', signal: ctl.signal } : { cache: 'no-store' });
    if (!r.ok) throw new Error(r.status);
    return await r.json();
  } finally { if (to) clearTimeout(to); }
}
let lastErr = '';
async function tryBucket() {
  const bs = (S.data && S.data.bucket_s) || 20;
  const k = Math.floor(Date.now() / 1000 / bs);
  if (S.data && k <= S.bucket) return false;
  for (let kk = k; kk > k - 4; kk--) {
    if (S.data && kk <= S.bucket) break;
    try { const d = await getData('d/' + kk + '.json'); apply(d, kk); return true; } catch (e) { lastErr = String(e && e.message || e); }
  }
  return false;
}
async function tryLatest() {
  try {
    const d = await getData('latest.json?t=' + Date.now());
    if (S.data && (d.bucket || 0) < S.bucket) return false;   // never go backwards
    apply(d, d.bucket || 0);
    return true;
  } catch (e) { lastErr = String(e && e.message || e); return false; }
}
async function fetchData() {
  if (S.busy) return; S.busy = true;
  try {
    if (!S.data) {
      // first load: render latest.json as soon as it arrives, in parallel with the newest bucket files
      await Promise.all([tryLatest(), tryBucket()]);
      if (!S.data) await tryLatest();
    } else {
      await tryBucket();
      // if what we show is older than ~25 s, also check latest.json (freshest copy across both CDNs) and keep the newest
      if (Date.now() / 1000 - (S.data.published_ts || S.data.updated_ts || 0) > 25) await tryLatest();
    }
  } catch (e) { console.warn(e); } finally {
    S.busy = false;
    if (!S.data) {
      const el = $('botstatus'); if (el) el.textContent = 'Sin conexión con los datos, reintentando…';
      const sub = $('sub'); if (sub) sub.textContent = 'No se pudieron cargar los datos (' + lastErr + '). Reintento automático.';
    }
  }
}
function apply(d, k) {
  if (!d || typeof d !== 'object' || d.equity == null) return;
  const prev = S.data, prevK = S.bucket;
  S.data = d; S.bucket = Math.max(k || 0, prevK || 0);
  try { render(d); } catch (e) {
    console.error(e);
    const el = $('botstatus'); if (el && el.textContent.indexOf('Conectando') === 0) el.textContent = 'Error al mostrar los datos';
  }
}

function stat(label, val, c) { return '<div class="stat"><small>' + esc(label) + '</small><b class="' + (c || '') + '">' + val + '</b></div>'; }

const AGENT_METRICS = {
  scanner: (m) => [['Tokens/min', num(m.tokens_per_min, 0)], ['Nuevos/min', num(m.new_tokens_per_min)], ['Nuevas setup', num(m.forwarded_nuevas_last, 0)], ['Universo', num(m.universe, 0)], ['Escaneos', num(m.scans, 0)], ['Vistos', num(m.unique_seen, 0)], ['Enviados', num(m.forwarded_last, 0)], ['API ok/err', num(m.api_ok, 0) + '/' + num(m.api_err, 0)]],
  analyst: (m) => [['Evaluados', num(m.evaluated, 0)], ['Señales', num(m.signals, 0)], ['Tasa', m.pass_rate_pct == null ? '—' : m.pass_rate_pct + '%'], ['Velas', num(m.ohlcv_fetched, 0)], ['Punt. media', num(m.avg_score)], ['Acierto', m.accuracy_pct == null ? '—' : m.accuracy_pct + '%']],
  risk: (m) => [['Recibidas', num(m.signals_received, 0)], ['Aprobadas', num(m.approved, 0)], ['Vetos', num(m.vetoes, 0)], ['Exposición', m.exposure_pct == null ? '—' : m.exposure_pct + '%'], ['Drawdown', m.drawdown_pct == null ? '—' : m.drawdown_pct + '%'], ['Pérdida día', m.day_loss_pct == null ? '—' : m.day_loss_pct + '%']],
  executor: (m) => [['Compras', num(m.buys, 0)], ['Ventas', num(m.sells, 0)], ['Rechazos', num(m.rejects, 0)], ['Desliz. medio', m.avg_slippage_pct == null ? '—' : m.avg_slippage_pct + '%'], ['Señal→fill', m.avg_signal_to_fill_s == null ? '—' : m.avg_signal_to_fill_s + ' s'], ['Efectivo', usd(m.cash)]],
  portfolio: (m) => [['Abiertas', num(m.open, 0)], ['Valor', usd(m.positions_value)], ['Exposición', m.exposure_pct == null ? '—' : m.exposure_pct + '%'], ['Cerradas', num(m.closed, 0)], ['PnL real.', sgn(m.realized_pnl)], ['PnL no real.', sgn(m.unrealized_pnl)]],
  market: (m) => [['Régimen', REG_ES[m.regime] || '—'], ['SOL 1h', pct(m.sol_h1, 1)], ['SOL 24h', pct(m.sol_h24, 1)], ['ETH 1h', pct(m.eth_h1, 1)], ['Suben 1h', m.share_up_h1_pct == null ? '—' : m.share_up_h1_pct + '%'], ['Racha pérd.', num(m.loss_streak, 0)]],
  control: (m) => [['GitHub', m.github_ok == null ? '—' : m.github_ok ? 'conectado' : 'error'], ['Órdenes', num(m.commands_processed, 0)], ['Compras', m.halted ? 'DETENIDAS' : 'activas']],
};

function render(d) {
  const run = d.running, halted = d.halted, reg = (d.regime && d.regime.state) || '?';
  $('botdot').className = 'dot ' + (!run ? 'off' : (halted || reg === 'DANGER') ? 'warn' : 'on');
  $('botstatus').textContent = d.bot_status || '—';
  const rc = $('regime'); rc.className = 'chip ' + reg; rc.textContent = REG_ES[reg] || reg;
  const b = $('banner');
  if (halted) { b.className = 'banner red'; b.textContent = 'COMPRAS DETENIDAS · ' + (d.halt_reason || ''); }
  else if (reg === 'DANGER') { b.className = 'banner red'; b.textContent = 'Mercado peligroso: compras en pausa automática · ' + ((d.regime.reasons || [])[0] || ''); }
  else if (d.test_mode) { b.className = 'banner yel'; b.textContent = 'MODO PRUEBA: no cuenta en las estadísticas'; }
  else b.className = 'banner hidden';
  $('balance').textContent = usd(d.equity);
  const p = $('pnl'); p.className = 'pnl ' + cls(d.pnl_usd); p.textContent = sgn(d.pnl_usd) + ' (' + pct(d.pnl_pct) + ')';
  $('mult').textContent = (d.multiplier || 0).toFixed(2) + 'x';
  $('start').textContent = usd(d.start_balance); $('cash').textContent = usd(d.cash); $('openval').textContent = usd(d.open_value);
  $('sub').textContent = 'Inicio v2: ' + (d.started_at || '—') + ' · actualizado ' + (d.updated_at || '');
  $('stats').innerHTML = [
    stat('Operaciones', num(d.closed_trades, 0)), stat('Ganadas / perdidas', num(d.wins, 0) + ' / ' + num(d.losses, 0)),
    stat('Acierto', (d.win_rate || 0) + '%'), stat('Abiertas', num(d.open_count, 0) + ' / ' + num(d.max_positions, 0)),
    stat('PnL realizado', sgn(d.realized_pnl), cls(d.realized_pnl)), stat('PnL abierto', sgn(d.unrealized_pnl), cls(d.unrealized_pnl)),
    stat('Comisiones+gas', usd(d.fees_paid_usd)), stat('Máx. capital', usd(d.ath_equity)),
  ].join('');
  drawChart(d.equity_curve_ts || [], d.start_balance);
  // agents
  const ag = d.agents || [];
  $('agentsub').textContent = ag.filter((a) => a.status !== 'stopped').length + '/' + ag.length + ' activos';
  $('agents').innerHTML = ag.map((a) => {
    const f = AGENT_METRICS[a.id]; const ms = f ? f(a.metrics || {}) : [];
    return '<div class="agent ' + esc(a.status) + '"><div class="row between"><h3>' + esc(a.name) + '</h3><span class="pill ' + esc(a.status) + '">' + esc(a.status_es) + '</span></div>' +
      '<div class="role">' + esc(a.role) + '</div><div class="last">' + esc(a.last_action) + '</div>' +
      '<div class="mets">' + ms.map((x) => '<div>' + esc(x[0]) + '<b>' + esc(x[1]) + '</b></div>').join('') + '</div>' +
      '<div class="hb">latido hace ' + Math.round(a.heartbeat_age_s) + ' s · ciclos ' + num(a.loops, 0) + (a.errors ? ' · errores ' + a.errors : '') + '</div></div>';
  }).join('') || '<div class="empty">Sin datos de agentes</div>';
  // bus
  const bus = d.bus || {}; const bt = bus.by_topic || {};
  $('bustotal').textContent = num(bus.total, 0) + ' mensajes · ' + num(bus.last_min, 0) + ' en el último minuto';
  const NAMES = { 'scanner.candidates': 'Scanner → Analyst', 'analyst.signal': 'Analyst → Risk', 'risk.order': 'Risk → Executor', 'risk.veto': 'Risk: vetos', 'risk.alert': 'Risk: alertas', 'exec.filled': 'Executor: compras', 'exec.sold': 'Executor: ventas', 'exec.rejected': 'Executor: rechazos', 'pm.exit': 'Portfolio → Executor', 'mi.regime': 'Market → todos', 'control.command': 'Control → todos' };
  const mx = Math.max(1, ...Object.values(bt));
  $('bus').innerHTML = Object.keys(bt).sort((a, z) => bt[z] - bt[a]).map((k) => '<div class="bar"><span>' + esc(NAMES[k] || k) + '</span><div class="track"><div class="fill" style="width:' + (100 * bt[k] / mx).toFixed(1) + '%"></div></div><b>' + num(bt[k], 0) + '</b></div>').join('') +
    '<div class="list small" style="margin-top:8px">' + (bus.recent || []).slice(0, 8).map((m) => '<div class="it"><div class="l"><b>' + esc(m.sender) + '</b> <span class="muted">' + esc(m.topic) + '</span><small>' + esc(m.summary) + '</small></div><div class="r muted">' + esc(m.time) + '</div></div>').join('') + '</div>';
  // positions
  const ops = d.open_positions || [];
  $('opencount').textContent = ops.length ? '(' + ops.length + ')' : '';
  $('positions').innerHTML = ops.map((o) => '<div class="it"><div class="l"><b><span class="tag ch">' + (CH[o.chain] || esc(o.chain)) + '</span>' + esc(o.symbol) + '</b><small>entrada ' + esc(o.entry_time) + ' · ' + usd(o.cost_usd) + ' · ' + px(o.entry_price) + ' → ' + px(o.price) + (o.tp1_done ? ' · TP1 ✓' : '') + '</small></div><div class="r"><b class="' + cls(o.pnl_usd) + '">' + sgn(o.pnl_usd) + '</b><small class="' + cls(o.pnl_pct) + '">' + pct(o.pnl_pct, 1) + ' · ' + num(o.held_min, 0) + ' min</small></div></div>').join('') || '<div class="empty">Sin posiciones abiertas. El bot solo entra cuando una oportunidad pasa todos los filtros.</div>';
  // trades
  $('trades').innerHTML = (d.trades || []).slice(0, 40).map((t) => '<div class="it"><div class="l"><b><span class="tag ' + (t.side === 'COMPRA' ? 'buy' : 'sell') + '">' + esc(t.side) + '</span><span class="tag ch">' + (CH[t.chain] || esc(t.chain)) + '</span>' + esc(t.symbol) + '</b><small>' + esc(t.time) + ' · ' + esc(t.reason) + ' · desliz. ' + (t.slippage_pct == null ? '—' : t.slippage_pct + '%') + '</small></div><div class="r"><b>' + usd(t.usd) + '</b>' + (t.has_pnl ? '<small class="' + cls(t.pnl_usd) + '">' + sgn(t.pnl_usd) + (t.pnl_pct != null ? ' · ' + pct(t.pnl_pct, 1) : '') + '</small>' : '<small>comisión ' + usd((t.fee_usd || 0) + (t.gas_usd || 0), 3) + '</small>') + '</div></div>').join('') || '<div class="empty">Aún no hay operaciones en v2.</div>';
  // decisions
  const DEC = { signal: 'señal', veto: 'veto', approve: 'aprobada', reject: 'descartada', fill_buy: 'compra', fill_sell: 'venta', exit_request: 'salida', forward: 'enviado' };
  $('decisions').innerHTML = (d.decisions || []).slice(0, 30).map((x) => '<div class="it"><div class="l"><b>' + esc(x.agent) + '</b> · ' + esc(DEC[x.decision] || x.decision) + ' · ' + esc(x.symbol || '') + '<small>' + esc(x.reason) + '</small></div><div class="r muted">' + esc(x.time) + '</div></div>').join('') || '<div class="empty">Sin decisiones aún</div>';
  // market + learner
  const r = d.regime || {}; const rd = r.data || {}; const mj = rd.majors || {};
  let h = '<div class="kv">';
  ['SOL', 'ETH', 'BNB'].forEach((s) => { const m = mj[s]; h += '<div><small>' + s + '</small><br><b>' + (m ? '$' + num(m.price, 2) : '—') + '</b> <span class="' + cls(m && m.h1) + '">' + (m ? pct(m.h1, 1) + ' 1h' : '') + '</span> <span class="' + cls(m && m.h24) + '">' + (m ? pct(m.h24, 1) + ' 24h' : '') + '</span></div>'; });
  h += '<div><small>Memecoins seguidas</small><br><b>' + num(rd.memes_tracked, 0) + '</b> · suben ' + (rd.share_up_h1 == null ? '—' : Math.round(rd.share_up_h1 * 100) + '%') + '</div></div>';
  h += '<p class="muted" style="font-size:12px">Motivo: ' + esc((r.reasons || []).join(' · ')) + '</p>';
  const pc = d.param_changes || [];
  h += '<h2 style="margin-top:12px">Aprendizaje (dentro de límites seguros)</h2>' + (pc.length ? '<div class="list small">' + pc.map((c) => '<div class="it"><div class="l"><b>' + esc(c.key) + '</b> ' + esc(c.old) + ' → ' + esc(c.new) + '<small>' + esc(c.reason) + '</small></div><div class="r muted">' + esc(c.time) + '</div></div>').join('') + '</div>' : '<div class="empty">' + esc(((ag.find((a) => a.id === 'risk') || {}).metrics || {}).learner_note || 'Sin ajustes todavía') + '</div>');
  $('market').innerHTML = h;
  // emergency
  const e = d.emergency || {};
  $('e-stop').href = e.stop || '#'; $('e-resume').href = e.resume || '#'; $('e-close').href = e.close_all || '#';
  $('commands').innerHTML = (d.commands || []).map((c) => '<div class="it"><div class="l"><b>' + esc(c.command) + '</b> · ' + esc(c.source) + (c.ref ? ' #' + esc(c.ref) : '') + '<small>' + (c.accepted ? esc(c.note) : 'ignorada: ' + esc(c.note)) + '</small></div><div class="r muted">' + esc(c.time) + '</div></div>').join('');
  // v1
  const v = d.v1_summary;
  $('v1').innerHTML = v ? '<div class="kv"><div><small>Resultado</small><br><b class="neg">' + usd(v.start_balance || 150) + ' → ' + usd(v.final_equity) + '</b></div><div><small>Operaciones</small><br><b>' + num(v.closed_trades, 0) + '</b> · acierto ' + num(v.win_rate_pct) + '%</div><div><small>Ganancia media</small><br><b class="pos">' + sgn(v.avg_win_usd) + '</b></div><div><small>Pérdida media</small><br><b class="neg">' + sgn(v.avg_loss_usd) + '</b></div></div><p class="muted" style="font-size:12px">v1 perseguía subidas, entraba en tokens muy nuevos y sufrió 3 rugs. v2 corrige esto con análisis de velas, anti-estafa estricto y tamaño según riesgo.</p>' : '<div class="empty">—</div>';
}

function drawChart(pts, start) {
  const c = $('chart'); const dpr = window.devicePixelRatio || 1; const w = c.clientWidth, hh = 180;
  c.width = w * dpr; c.height = hh * dpr; const g = c.getContext('2d'); g.scale(dpr, dpr); g.clearRect(0, 0, w, hh);
  if (!pts.length) return;
  const ys = pts.map((p) => p.equity).concat([start]); let lo = Math.min(...ys), hi = Math.max(...ys);
  const pad = Math.max((hi - lo) * 0.15, start * 0.01); lo -= pad; hi += pad;
  const t0 = pts[0].ts, t1 = Math.max(pts[pts.length - 1].ts, t0 + 1);
  const X = (t) => 6 + (w - 12) * (t - t0) / (t1 - t0), Y = (v) => 8 + (hh - 24) * (1 - (v - lo) / (hi - lo));
  g.strokeStyle = '#333'; g.setLineDash([4, 4]); g.beginPath(); g.moveTo(0, Y(start)); g.lineTo(w, Y(start)); g.stroke(); g.setLineDash([]);
  const last = pts[pts.length - 1].equity; const col = last >= start ? '#00ff88' : '#ff3b5c';
  const grad = g.createLinearGradient(0, 0, 0, hh); grad.addColorStop(0, col + '55'); grad.addColorStop(1, col + '00');
  g.beginPath(); pts.forEach((p, i) => { const x = X(p.ts), y = Y(p.equity); i ? g.lineTo(x, y) : g.moveTo(x, y); });
  g.strokeStyle = col; g.lineWidth = 2; g.shadowColor = col; g.shadowBlur = 8; g.stroke(); g.shadowBlur = 0;
  g.lineTo(X(pts[pts.length - 1].ts), hh); g.lineTo(X(t0), hh); g.closePath(); g.fillStyle = grad; g.fill();
  g.fillStyle = '#7c8a84'; g.font = '11px -apple-system,sans-serif'; g.fillText(pts[0].t, 6, hh - 4);
  const tl = pts[pts.length - 1].t; g.fillText(tl, w - 6 - g.measureText(tl).width, hh - 4);
  $('eqrange').textContent = usd(Math.min(...ys)) + ' – ' + usd(Math.max(...ys));
}

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
document.addEventListener('visibilitychange', () => { if (!document.hidden) fetchData(); });
window.addEventListener('resize', () => { if (S.data) drawChart(S.data.equity_curve_ts || [], S.data.start_balance); });
fetchData();
setInterval(() => { if (!document.hidden) fetchData(); }, DATA_MS);
// watchdog: never stay on "Conectando" while data exists
setInterval(() => { if (!S.data) { S.busy = false; fetchData(); } }, 15000);
window.addEventListener('pageshow', () => fetchData());
window.addEventListener('online', () => fetchData());

/* ---------- v5: data via jsDelivr (fresh) with raw.githubusercontent fallback ---------- */
const BASES = [
  'https://cdn.jsdelivr.net/gh/' + OWNER + '/' + REPO + '@data/',
  'https://raw.githubusercontent.com/' + OWNER + '/' + REPO + '/data/',
];
async function getData(path) {
  // ask both CDNs in parallel and keep the freshest copy (jsDelivr can lag or cache latest.json; raw can lag on buckets)
  const rs = await Promise.all(BASES.map((b) => getJSON(b + path).catch(() => null)));
  const ok = rs.filter((d) => d && typeof d === 'object');
  if (!ok.length) throw new Error('sin datos');
  ok.sort((a, b) => ((b.published_ts || b.updated_ts || 0) - (a.published_ts || a.updated_ts || 0)));
  return ok[0];
}
var _unusedTB = async function () {
  const bs = (S.data && S.data.bucket_s) || 20;
  const k = Math.floor(Date.now() / 1000 / bs);
  if (S.data && k <= S.bucket) return false;
  for (let kk = k; kk > k - 4; kk--) {
    if (S.data && kk <= S.bucket) break;
    try { const d = await getData('d/' + kk + '.json'); apply(d, kk); return true; } catch (e) { lastErr = String(e && e.message || e); }
  }
  return false;
};
var _unusedTL = async function () {
  try {
    const d = await getData('latest.json?t=' + Date.now());
    if (S.data && (d.bucket || 0) < S.bucket) return false;
    apply(d, d.bucket || 0);
    return true;
  } catch (e) { lastErr = String(e && e.message || e); return false; }
};

/* ---------- trades: list near the top + detail sheet ---------- */
S.tab = 'open';
S.openTrade = null;
const SETUP_ES = { principal: 'principal', nuevas: 'nuevas' };
function tradeRow(h) {
  const closed = h.status === 'cerrada';
  const tag = h.setup === 'nuevas' ? '<span class="tag nw">NUEVAS</span>' : '';
  const right = '<b class="' + cls(h.pnl_usd) + '">' + sgn(h.pnl_usd) + '</b><small class="' + cls(h.pnl_pct) + '">' + pct(h.pnl_pct, 1) + '</small>';
  const line2 = closed
    ? 'compra ' + esc(h.buy_time) + ' @ ' + px(h.buy_price) + ' · venta ' + esc(h.sell_time) + ' @ ' + px(h.sell_price)
    : 'compra ' + esc(h.buy_time) + ' @ ' + px(h.buy_price) + ' · ahora ' + px(h.sell_price);
  const line3 = closed ? esc(h.exit_reason) : 'abierta · ' + num(h.held_min, 0) + ' min · máx ' + pct(h.peak_pct, 1);
  return '<div class="it trade" data-id="' + h.id + '"><div class="l"><b>#' + h.id + ' <span class="tag ch">' + (CH[h.chain] || esc(h.chain)) + '</span>' + tag + esc(h.symbol) +
    ' <span class="tag ' + (closed ? 'sell' : 'buy') + '">' + (closed ? 'CERRADA' : 'ABIERTA') + '</span></b><small>' + line2 + '</small><small>' + line3 + ' · ' + usd(h.size_usd) + '</small></div><div class="r">' + right + '</div></div>';
}
function renderTrades(d) {
  const hist = d.history || [];
  const open = hist.filter((h) => h.status === 'abierta');
  const closed = hist.filter((h) => h.status === 'cerrada');
  $('tabopen').textContent = open.length; $('tabclosed').textContent = closed.length;
  const list = S.tab === 'open' ? open : S.tab === 'closed' ? closed : hist;
  $('history').innerHTML = list.map(tradeRow).join('') || '<div class="empty">' + (S.tab === 'open' ? 'No hay posiciones abiertas ahora mismo.' : 'Todavía no hay operaciones cerradas.') + '</div>';
  const bs = d.by_setup || [];
  $('setups').innerHTML = bs.length ? bs.map((b) => '<div class="setup"><b>' + (b.setup === 'nuevas' ? 'Setup nuevas (10–60 min)' : 'Setup principal') + '</b><small>' +
    b.closed + ' cerradas · ' + b.wins + 'G / ' + b.losses + 'P · <span class="' + cls(b.pnl_usd) + '">' + sgn(b.pnl_usd) + '</span>' + (b.open ? ' · ' + b.open + ' abierta(s)' : '') + '</small></div>').join('') : '';
  if (S.openTrade != null) showTrade(S.openTrade, false);
}
function kv(k, v, c) { return '<div><small>' + esc(k) + '</small><b class="' + (c || '') + '">' + v + '</b></div>'; }
function showTrade(id, open) {
  const d = S.data; if (!d) return;
  const h = (d.history || []).find((x) => x.id === id); if (!h) return;
  S.openTrade = id;
  const closed = h.status === 'cerrada';
  let b = '<h2>#' + h.id + ' ' + esc(h.symbol) + ' <span class="tag ch">' + (CH[h.chain] || esc(h.chain)) + '</span>' + (h.setup === 'nuevas' ? '<span class="tag nw">NUEVAS</span>' : '') + '</h2>';
  b += '<div class="big ' + cls(h.pnl_usd) + '">' + sgn(h.pnl_usd) + ' <small>' + pct(h.pnl_pct, 2) + '</small></div><div class="muted" style="font-size:12px">' + (closed ? 'Resultado final' : 'PnL abierto (estimado al vender ahora)') + '</div>';
  b += '<div class="kv" style="margin-top:10px">' +
    kv('Estado', closed ? 'Cerrada' : 'Abierta') + kv('Tamaño', usd(h.size_usd)) +
    kv('Hora de compra', esc(h.buy_time)) + kv('Precio de compra', px(h.buy_price)) +
    kv('Precio ejecutado compra', px(h.buy_fill_price)) + kv('Deslizamiento compra', h.buy_slippage_pct == null ? '—' : h.buy_slippage_pct + '%') +
    kv(closed ? 'Hora de venta' : 'Última actualización', closed ? esc(h.sell_time) : '—') + kv(closed ? 'Precio de venta' : 'Precio actual', px(h.sell_price)) +
    kv('Motivo de salida', closed ? esc(h.exit_reason) : '—') + kv('Duración', num(h.held_min, 1) + ' min') +
    kv('Máximo alcanzado', pct(h.peak_pct, 1)) + kv('Comisiones + gas', usd(h.fees_usd, 3)) +
    kv('Puntuación Analyst', h.score == null ? '—' : num(h.score)) + kv('Setup', esc(SETUP_ES[h.setup] || h.setup)) + '</div>';
  if ((h.sells || []).length) {
    b += '<h2 style="margin-top:12px">Ventas</h2><div class="list small">' + h.sells.map((s) => '<div class="it"><div class="l"><b>' + esc(s.reason) + '</b><small>' + esc(s.time) + ' @ ' + px(s.price) + '</small></div><div class="r">' + usd(s.usd) + '<small class="' + cls(s.pnl_usd) + '">' + sgn(s.pnl_usd) + '</small></div></div>').join('') + '</div>';
  }
  b += '<p style="margin-top:10px"><a class="lnk" target="_blank" rel="noopener" href="' + esc(h.url) + '">Ver en DexScreener</a></p>';
  $('sheetbody').innerHTML = b;
  $('sheet').classList.remove('hidden');
}
document.addEventListener('click', (e) => {
  const t = e.target.closest ? e.target.closest('.tab, .trade, #sheetx') : null;
  if (!t) { if (e.target.id === 'sheet') { $('sheet').classList.add('hidden'); S.openTrade = null; } return; }
  if (t.classList.contains('tab')) {
    S.tab = t.getAttribute('data-tab');
    document.querySelectorAll('.tab').forEach((x) => x.classList.toggle('on', x === t));
    if (S.data) renderTrades(S.data);
  } else if (t.classList.contains('trade')) {
    showTrade(+t.getAttribute('data-id'), true);
  } else if (t.id === 'sheetx') { $('sheet').classList.add('hidden'); S.openTrade = null; }
});

/* ---------- live agent activity ---------- */
function renderActivity(d) {
  const a = d.activity || [];
  $('actsub').textContent = a.length ? 'último mensaje ' + a[0].time : '';
  $('activity').innerHTML = a.slice(0, 30).map((m) => '<div class="it"><div class="l"><b>' + esc(m.sender) + '</b> <span class="muted">' + esc(m.topic) + '</span><small>' + esc(m.summary) + '</small></div><div class="r muted">' + esc(m.time) + '</div></div>').join('') || '<div class="empty">Sin mensajes todavía</div>';
}
const _render = render;
render = function (d) {
  _render(d);
  try { renderTrades(d); } catch (e) { console.error(e); }
  try { renderActivity(d); } catch (e) { console.error(e); }
};
