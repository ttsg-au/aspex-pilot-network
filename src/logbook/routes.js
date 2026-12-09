// Flight logbook routes, all under /logbook.
// Every person has their own logbook and logs in with their own email and password (accounts.js).
//   router     - the logbook pages and their data (logbook login required)
//   pcRouter   - for the "Import Flights" program on the drone PC; checked with that person's upload key
const express = require('express');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const config = require('../config');
const db = require('../db');
const store = require('./store');
const dji = require('./dji');
const sites = require('./sites');
const { importCmd } = require('./pcscript');
const accounts = require('./accounts');

const router = express.Router();
router.use(accounts.pub);                                          // login, set password, forgotten password
router.use((req, res, next) => (!/^\/logbook(\/|$)/.test(req.path) || req.path.startsWith('/logbook/api/pc/')) ? next() : accounts.requireUser(req, res, next));
const pcRouter = express.Router();
const PUB = path.join(__dirname, 'public');
// Changes on every restart (each publish), so browsers and GoDaddy's cache fetch the new scripts.
const VERSION = Date.now().toString(36);
const raw = (limit) => [express.raw({ type: () => true, limit }),
  (req, res, next) => Buffer.isBuffer(req.body) ? next() : fail(res, 'Send the file as raw data (Content-Type: application/octet-stream).')];
const fail = (res, e, code = 400) => res.status(code).type('text').send(String(e?.message || e));

const { sendDoc } = require('./network');
router.use(require('./network').router);                          // Aspex jobs shared with network pilots
router.use(require('./coverage').router);                         // photo coverage check per job
router.use(require('./uploader').router);                         // Aspex Uploader download + upload progress per job
router.use(require('./missions').router);                         // DJI Pilot 2 flight missions per job and block

// ---------- pages ----------
// The page uses relative links, so it must be served at /logbook/ (with the slash).
router.get('/logbook', (req, res) => req.originalUrl.split('?')[0].endsWith('/')
  ? res.type('html').set('Cache-Control', 'no-store').send(fs.readFileSync(path.join(PUB, 'index.html'), 'utf8').replace(/\.(cjs|js)"><\/script>/g, `.$1?v=${VERSION}"></script>`))
  : res.redirect('/logbook/'));
router.get('/logbook/help', (req, res) => res.type('html').set('Cache-Control', 'no-cache').send(fs.readFileSync(path.join(PUB, 'help.html'))));
router.get(/^\/logbook\/(geo\.cjs|bb3\.cjs|controlled\.cjs|ops\.js|inv\.js|casa\.js|aspex\.js|approvals\.js|jobpack\.js|coverage\.js|mission\.cjs|missions\.js)$/, (req, res) => res.type('text/javascript').set('Cache-Control', 'public, max-age=31536000, immutable').send(fs.readFileSync(path.join(PUB, req.params[0]))));

// ---------- data ----------
router.get('/logbook/api/logbook', (req, res) => res.json({ flights: store.flights(req.lb.id)
  .sort((a, b) => (a.startUtc || '').localeCompare(b.startUtc || '')).map(store.publicFlight) }));
router.get('/logbook/api/compliance', async (req, res) => {   // each flight checked against the approvals register
  const u = req.lb, extra = u.role === 'owner' ? [] : require('./network').aspexApprovalsFor(u);
  res.json(await require('./compliance').checkFlights(u.id, store.flights(u.id), extra));
});
router.get('/logbook/api/towercheck', (req, res) => {
  if (req.lb.role !== 'owner') return res.status(403).end();
  res.json(store.state('towercheck', 'all', {}));
});
router.get('/logbook/api/inventory', (req, res) => res.json(store.inventory(req.lb.id)));
router.post('/logbook/api/inventory', (req, res) => res.json(store.saveInventory(req.lb.id, req.body || {})));
router.get('/logbook/api/ops', (req, res) => res.json(store.ops(req.lb.id)));
router.post('/logbook/api/ops', express.json({ limit: '2mb' }), (req, res) => {
  const out = store.saveOps(req.lb.id, req.body || {});
  try { require('./network').syncStatuses(req.lb.id, req.body); } catch (e) { console.error('Status sync:', e.message); }
  res.json(out);
});
// ---- approval documents (the PDF or image of the approval itself) ----
const DOC_TYPES = { pdf: 'application/pdf', png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg' };
router.post('/logbook/api/approvals/:key/doc', raw('15mb'), async (req, res) => {
  const key = store.safeKey(req.params.key), d = key && store.opsDoc(req.lb.id, 'approvals', key);
  if (!d) return fail(res, 'Save the approval first.', 404);
  const name = String(req.query.name || 'approval.pdf').replace(/[^\w .()-]/g, '_').slice(0, 200);
  const ext = (name.split('.').pop() || '').toLowerCase();
  if (!DOC_TYPES[ext]) return fail(res, 'Attach a PDF, or a photo (JPG or PNG) of the approval.');
  if (!req.body.length) return fail(res, 'That file is empty.');
  const item = { ...d.item };
  if (item.docFile) db.deleteFile(item.docFile);
  item.docFile = await db.saveFile(req.body, name, DOC_TYPES[ext]);
  item.docName = name; item.docBytes = req.body.length;
  store.putOps(req.lb.id, 'approvals', key, item);
  res.json(store.ops(req.lb.id));
});
router.delete('/logbook/api/approvals/:key/doc', (req, res) => {
  const key = store.safeKey(req.params.key), d = key && store.opsDoc(req.lb.id, 'approvals', key);
  if (!d) return fail(res, 'no such approval', 404);
  const item = { ...d.item };
  if (item.docFile) db.deleteFile(item.docFile);
  delete item.docFile; delete item.docName; delete item.docBytes;
  store.putOps(req.lb.id, 'approvals', key, item);
  res.json(store.ops(req.lb.id));
});
router.get('/logbook/api/approvals/:key/doc', (req, res) => {
  const key = store.safeKey(req.params.key);
  sendDoc(res, key && store.opsDoc(req.lb.id, 'approvals', key)?.item);
});

router.post('/logbook/api/flights/delete', (req, res) => {          // remove flights (e.g. someone else's files imported by mistake)
  const shas = (Array.isArray(req.body?.shas) ? req.body.shas : []).filter(s => /^[\w-]{8,80}$/.test(s)).slice(0, 5000);
  res.json({ deleted: store.deleteFlights(req.lb.id, shas) });
});
router.post('/logbook/api/flights/:sha', (req, res) => {          // CASA fields and notes on one flight
  const f = store.flightBySha(req.lb.id, req.params.sha);
  if (!f) return fail(res, 'no such flight', 404);
  const b = req.body || {}, ch = {};
  const LIM = { pic: 120, otherPilot: 120, opType: 5, serviceable: 3, defect: 2000, notes: 2000 };
  for (const [k, n] of Object.entries(LIM)) if (k in b) ch[k] = store.clean(b[k], n);
  if (ch.opType && !['VLOS', 'EVLOS', 'BVLOS'].includes(ch.opType)) delete ch.opType;
  if (ch.serviceable && !['yes', 'no'].includes(ch.serviceable)) delete ch.serviceable;
  res.json(store.publicFlight(db.update('lbFlights', f.id, ch)));
});
router.post('/logbook/api/sites/:id/kml', raw('20mb'), (req, res) => {
  try { res.json(sites.setBoundary(req.lb.id, store.safeKey(req.params.id), req.body, req.query.name || '')); } catch (e) { fail(res, e); }
});
router.post('/logbook/api/sites/:id/blocks', express.json({ limit: '60mb' }), (req, res) => {
  try { res.json(sites.setBlocks(req.lb.id, store.safeKey(req.params.id), (req.body || {}).files)); } catch (e) { fail(res, e); }
});
router.post('/logbook/api/sites-from-points', express.json({ limit: '2mb' }), (req, res) => {
  try { res.json(sites.sitesFromPoints(req.lb.id, (req.body || {}).sites)); } catch (e) { fail(res, e); }
});
router.get('/logbook/api/near', async (req, res) => {
  const lat = Number(req.query.lat), lon = Number(req.query.lon);
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return fail(res, 'bad position');
  res.json({ name: await sites.nearestPlace(lat, lon) });
});
router.post('/logbook/api/sites/:id/airspace', async (req, res) => {
  try { res.json(await sites.checkAirspace(req.lb.id, store.safeKey(req.params.id), req.query.refresh === '1')); } catch (e) { fail(res, e); }
});

async function track(req) {
  const f = store.flightByFile(req.lb.id, req.params.file + '.txt') || store.flightByFile(req.lb.id, req.params.file);
  if (!f?.trackFile) return null;
  const file = await db.readFile(f.trackFile);
  return file && { f, gj: JSON.parse(file.content.toString('utf8')) };
}
router.get('/logbook/api/track/:file', async (req, res) => {
  const t = await track(req);
  t ? res.type('application/geo+json').send(t.gj) : fail(res, 'no track', 404);
});
router.get('/logbook/kml/:file.kml', async (req, res) => {
  const t = await track(req);
  if (!t) return fail(res, 'no track', 404);
  res.type('application/vnd.google-earth.kml+xml').attachment(req.params.file + '.kml').send(dji.kml(t.f, t.gj));
});
router.get('/logbook/logbook.csv', (req, res) => {
  const rows = store.flights(req.lb.id).sort((a, b) => (a.startUtc || '').localeCompare(b.startUtc || ''));
  res.type('text/csv').attachment(`Aspex flight logbook ${db.today()}.csv`).send(dji.csv(rows));
});

// ---------- import: status, manual upload in the browser, settings ----------
router.get('/logbook/api/import/status', (req, res) => {
  // Network pilots use the owner's (Aspex's) DJI key, so the key counts as set if either has one.
  const dji = !!(req.lb.djiApiKey || '').trim() || !!(db.all('lbUsers').find(u => u.role === 'owner')?.djiApiKey || '').trim();
  res.json({ dji, owner: req.lb.role === 'owner', uploads: store.uploads(req.lb.id).slice(0, 60) });
});
// Files the browser needn't send: already logged, and either not a battery's latest flight or already
// cycle-checked. So dropping a whole folder only uploads what's new plus each battery's latest flight.
router.get('/logbook/api/import/skip', (req, res) => {
  const fl = store.flights(req.lb.id).filter(f => f.file);
  const latest = {};
  for (const f of fl) if (f.batterySn && f.track === 'ok' && (!latest[f.batterySn] || (f.startUtc || '') > (latest[f.batterySn].startUtc || ''))) latest[f.batterySn] = f;
  const wanted = new Set(Object.values(latest).filter(dji.needsCycles).map(f => f.file));
  res.json({ skip: fl.filter(f => dji.isDone(f) && !wanted.has(f.file) && !dji.badFigures(f)).map(f => f.file) });
});
// ---- owner tool: the decryption keys for DJI logs, so a new aircraft's records can be studied ----
// Upload DJI flight records; get back each file's keychains (per-file keys from DJI, not the developer
// key itself) as a JSON file to send to Claude. Nothing is logged or changed.
router.get('/logbook/tools/keys', (req, res) => {
  if (req.lb.role !== 'owner') return res.status(403).type('text').send('Owner only.');
  res.type('html').send(`<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>DJI log keys</title><body style="font:15px system-ui;max-width:640px;margin:30px auto;padding:0 16px">
<h2>DJI log keys (for testing new aircraft)</h2>
<p>Choose the DJI flight record files. Each one's decryption keys are fetched from DJI with your developer key, and you get one file, <b>dji-keychains.json</b>, to send to Claude. Nothing is added to your logbook.</p>
<p><label><input type="checkbox" id="fresh"> Ask DJI again even for files already in the logbook (to test the key)</label></p>
<input type="file" id="f" multiple accept=".txt"><p id="out"></p>
<script>
f.onchange = async () => {
  const all = {}; out.textContent = 'Working…';
  for (const file of f.files) {
    out.textContent = 'Fetching keys for ' + file.name + '…';
    const r = await fetch('../api/tools/keychains?name=' + encodeURIComponent(file.name) + (fresh.checked ? '&fresh=1' : ''), { method: 'POST', headers: { 'Content-Type': 'application/octet-stream' }, body: file });
    const j = await r.json().catch(() => ({ error: 'bad reply' }));
    all[file.name] = j;
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(all)], { type: 'application/json' }));
  a.download = 'dji-keychains.json'; a.click();
  out.innerHTML = 'Done: <b>dji-keychains.json</b> has been downloaded. ' + Object.entries(all).map(([n, j]) => n + (j.error ? ' – ' + j.error : ' ✓')).join('<br>');
};
</script>`);
});
router.post('/logbook/api/tools/keychains', raw('60mb'), async (req, res) => {
  if (req.lb.role !== 'owner') return res.status(403).json({ error: 'owner only' });
  let dept = null;
  try {
    const { DJILog } = await import('dji-log-parser-js');
    const log = new DJILog(new Uint8Array(req.body));
    if (log.version >= 13) dept = log.keychainsRequest().department;
    const sha = require('crypto').createHash('sha256').update(req.body).digest('hex');
    if (log.version < 13) return res.json({ sha, version: log.version, keychains: null, note: 'old format, no keys needed' });
    let keychains = req.query.fresh ? null : store.getKeys(sha);
    if (!keychains) {
      const key = (req.lb.djiApiKey || '').trim();
      if (!key) return res.json({ error: 'no DJI developer key set in Settings' });
      keychains = await dji.fetchKeys(log, key); store.putKeys(sha, keychains);
    }
    res.json({ sha, version: log.version, department: log.keychainsRequest().department, keychains });
  } catch (e) { res.json({ error: String(e?.message || e).slice(0, 200) + (dept != null ? ` (log department ${dept})` : '') }); }
});

router.post('/logbook/api/upload', raw('60mb'), async (req, res) => {   // drag-and-drop .txt files in the browser
  try {
    const name = path.basename(String(req.query.name || ''));
    if (!/^(DJI)?FlightRecord_.*\.txt$/i.test(name)) return fail(res, 'That isn’t a DJI flight record (DJIFlightRecord_….txt)');
    const r = await dji.processFile(req.lb, req.body, name, { cycleCheck: true });   // only browser drops look again for cycles
    const gone = store.state('deletedFiles', req.lb.id, []); if (gone.includes(name)) store.setState('deletedFiles', req.lb.id, gone.filter(n => n !== name));   // dropped in by hand: wanted again
    const line = { file: name, status: r.status, track: r.flight.track, via: 'browser' };
    if (r.status !== 'already had') store.noteUpload(req.lb.id, line);
    res.json({ ...line, summary: summary(r) });
  } catch (e) { fail(res, e, 500); }
});
router.post('/logbook/api/upload-ebee', express.json({ limit: '10mb' }), async (req, res) => {   // one eBee flight, read in the browser
  try {
    const r = await require('./ebee').processFlight(req.lb, req.body || {});
    const line = { file: r.file, status: r.status, track: r.flight.track, via: 'browser' };
    if (r.status !== 'already had') store.noteUpload(req.lb.id, line);
    res.json({ ...line, summary: summary(r) });
  } catch (e) { fail(res, e, e.message && e.message.startsWith('That isn') ? 400 : 500); }
});
// The logbook owner's own pilot details (remote pilot log header).
const PROFILE = { fullName: 120, arn: 20, replNo: 40, replClass: 200, replExpiry: 10, insuranceExpiry: 10, otherQuals: 1000, defaultOpType: 5, remindersOff: 1 };
const reminders = require('./reminders');
router.get('/logbook/api/reminders', async (req, res) => res.json(await reminders.allItems(req.lb)));
router.post('/logbook/api/reminders/send', async (req, res) => {
  try { const r = await reminders.sendTo(db.get('lbUsers', req.lb.id), { force: true }); res.json({ ok: true, to: req.lb.email, sent: r.sent }); }
  catch (e) { fail(res, 'Couldn\u2019t send the email: ' + (e.message || e), 500); }
});
router.get('/logbook/api/profile', (req, res) => res.json({ fullName: req.lb.name, ...(req.lb.profile || {}) }));
router.post('/logbook/api/profile', (req, res) => {
  const p = { ...(req.lb.profile || {}) }, b = req.body || {};
  for (const [k, n] of Object.entries(PROFILE)) if (k in b) p[k] = store.clean(b[k], n);
  res.json(db.update('lbUsers', req.lb.id, { profile: p }).profile);
});
router.get('/logbook/api/settings', (req, res) => {
  const u = req.lb;
  res.json({ name: u.name, email: u.email, role: u.role, dji: !!(u.djiApiKey || '').trim(), djiHint: u.djiApiKey ? '…' + u.djiApiKey.slice(-4) : '', djiKeyLog: u.role === 'owner' ? (u.djiKeyLog || []).slice(0, 5) : [],
    skydio: !!(u.skydioToken || '').trim(), skydioHint: u.skydioToken ? '…' + u.skydioToken.slice(-4) : '', skydioSyncedAt: u.skydioSyncedAt || '', skydioLast: u.skydioLast || null });
});
router.post('/logbook/api/settings', (req, res) => {
  const b = req.body || {}, ch = {};
  if (typeof b.djiApiKey === 'string' && req.lb.role === 'owner' && b.djiApiKey.trim() !== (req.lb.djiApiKey || '')) {   // only the owner sets the DJI key
    // Every change is recorded (when, who, from where) and emailed to the owner, so a change can't go unnoticed.
    ch.djiApiKey = b.djiApiKey.trim().slice(0, 100);
    const was = req.lb.djiApiKey ? '…' + req.lb.djiApiKey.slice(-4) : 'none';
    ch.djiKeyLog = [{ at: new Date().toISOString(), by: req.lb.email, ip: req.ip, from: was, to: '…' + ch.djiApiKey.slice(-4) }, ...(req.lb.djiKeyLog || [])].slice(0, 20);
    require('../mail').send({ to: req.lb.email, subject: 'Your DJI developer key was changed in the logbook',
      text: `The DJI developer key in your Flight Logbook was changed on ${new Date().toLocaleString('en-AU', { timeZone: 'Australia/Sydney' })} (Sydney time), from the key ending ${was} to the key ending ${'…' + ch.djiApiKey.slice(-4)}, by ${req.lb.email} from address ${req.ip}.\n\nIf this wasn't you, change your logbook password straight away and paste your correct key back in (Import flights).` })
      .catch(e => console.error('Key-change email failed:', e.message));
  }
  if (typeof b.skydioToken === 'string') ch.skydioToken = b.skydioToken.trim().slice(0, 200);
  if (b.newUploadKey) ch.uploadKey = require('crypto').randomBytes(18).toString('base64url');
  db.update('lbUsers', req.lb.id, ch);
  res.json({ ok: true });
});
// Moving history across from Drone Logbook CSV exports: preview first, then import.
router.post('/logbook/api/dlb/preview', express.json({ limit: '20mb' }), (req, res) => {
  try { const p = require('./dlb').plan(req.lb, req.body.files); res.json({ ...p, entries: undefined }); } catch (e) { fail(res, e, 400); }
});
router.post('/logbook/api/dlb/import', express.json({ limit: '20mb' }), (req, res) => {
  try { res.json(require('./dlb').commit(req.lb, req.body.files)); } catch (e) { fail(res, e, 400); }
});
router.post('/logbook/api/skydio/sync', async (req, res) => {
  try { res.json(await require('./skydio').sync(db.get('lbUsers', req.lb.id))); }
  catch (e) { res.status(e.status === 401 || e.status === 403 ? 400 : 502).type('text').send(String(e.message || e)); }
});
router.get('/logbook/import-flights.cmd', (req, res) => {
  res.type('application/octet-stream').attachment('Import Flights.cmd').send(importCmd(`${req.protocol}://${req.get('host')}`, req.lb.uploadKey));   // the address you downloaded it from
});

// One-off move from the old PC logbook ("Logbook export for website.json.gz").
router.post('/logbook/api/migrate', raw('100mb'), async (req, res) => {
  try {
    const uid = req.lb.id;
    let buf = req.body;
    if (buf[0] === 0x1f && buf[1] === 0x8b) buf = zlib.gunzipSync(buf);
    const b = JSON.parse(buf.toString('utf8'));
    const out = { flights: 0, tracks: 0, keys: 0, skipped: 0 };
    const keyByFile = {};
    for (const [name, k] of Object.entries(b.keys || {})) keyByFile[name.replace(/\.keychains\.json$/, '')] = k;
    for (const f of b.logbook?.flights || []) {
      if (!f.sha256) continue;
      if (store.flightBySha(uid, f.sha256)) { out.skipped++; continue; }
      const base = (f.file || '').replace(/\.txt$/i, '');
      const { job, ...entry } = f;
      if (b.ops?.flightJob?.[f.sha256]) entry.jobId = b.ops.flightJob[f.sha256];
      const gj = b.tracks?.[base];
      if (gj && f.track === 'ok') { entry.trackFile = await db.saveFile(Buffer.from(JSON.stringify(gj)), base + '.geojson', 'application/geo+json'); out.tracks++; }
      store.putFlight(uid, entry); out.flights++;
      if (keyByFile[base]) { store.putKeys(f.sha256, keyByFile[base]); out.keys++; }
    }
    store.renumber(uid);
    // extra per-flight figures worked out later from the original files (e.g. battery cycle counts)
    for (const [sha, extra] of Object.entries(b.flightExtras || {})) {
      const f = store.flightBySha(uid, sha);
      if (f && extra && Number.isFinite(extra.batteryCycles)) { db.update('lbFlights', f.id, { batteryCycles: extra.batteryCycles }); out.extras = (out.extras || 0) + 1; }
    }
    if (b.inventory) store.saveInventory(uid, b.inventory);
    for (const kind of ['clients', 'sites', 'jobs']) {
      for (const [key, item] of Object.entries(b.ops?.[kind] || {})) if (store.safeKey(key) && item) store.putOps(uid, kind, key, item);
    }
    for (const f of b.logbook?.flights || []) {                    // job links for flights that were already here
      const jobId = b.ops?.flightJob?.[f.sha256], cur = jobId && store.flightBySha(uid, f.sha256);
      if (cur && !cur.jobId) db.update('lbFlights', cur.id, { jobId });
    }
    await db.flush();
    store.noteUpload(uid, { file: 'old PC logbook', status: `moved ${out.flights} flights, ${out.tracks} tracks`, via: 'migration' });
    res.json(out);
  } catch (e) { fail(res, e, 500); }
});

function summary(r) {
  const f = r.flight;
  if (r.status === 'already had') return 'already in the logbook' + (r.note ? ` (${r.note})` : '');
  if (r.status === 'cycles checked') return `already in the logbook; battery ${f.batteryCycles != null ? f.batteryCycles + ' charge cycles' : '-'} (${f.batteryCyclesNote || 'no cycle count'})`;
  if (!f.isFlight) return f.track === 'error' ? 'could not read: ' + (f.error || '') : 'motor start, no take-off';
  const t = { ok: 'track ok', 'no key': 'no GPS track yet - add the DJI key in Settings', 'key error': 'DJI refused the key request' }[f.track] || f.track;
  return `${f.flightNo || ''} ${f.durationMin} min, ${t}`.trim();
}

// ---------- the drone PC's Import Flights program ----------
pcRouter.use('/logbook/api/pc', (req, res, next) => {
  const u = accounts.byUploadKey(req.get('x-logbook-key') || '');
  if (!u || u.disabled) return fail(res, 'Upload key not accepted. Download Import Flights again from the logbook’s Import window.', 401);
  req.lb = u;
  next();
});
pcRouter.use(require('./uploader').pc);                           // Aspex Uploader: version, app, job list, progress reports
pcRouter.post('/logbook/api/pc/need', express.json({ limit: '5mb' }), (req, res) => {
  const byFile = new Map(store.flights(req.lb.id).map(f => [f.file, f]));
  const gone = new Set(store.state('deletedFiles', req.lb.id, []));     // deleted on purpose: don't send them again
  const need = (req.body?.files || []).filter(x => {
    const f = byFile.get(x.name);
    return !gone.has(x.name) && (!f || !dji.isDone(f) || dji.badFigures(f) || (f.bytes && x.bytes && f.bytes !== x.bytes));
  }).map(x => x.name);
  res.json({ need });
});
pcRouter.post('/logbook/api/pc/upload', raw('60mb'), async (req, res) => {
  try {
    const name = path.basename(String(req.query.name || ''));
    if (!/^(DJI)?FlightRecord_.*\.txt$/i.test(name)) return fail(res, 'not a DJI flight record');
    const r = await dji.processFile(req.lb, req.body, name);
    if (r.status !== 'already had') store.noteUpload(req.lb.id, { file: name, status: r.status, track: r.flight.track, via: 'drone PC' });
    res.json({ status: r.status, summary: summary(r) });
  } catch (e) { fail(res, e, 500); }
});
pcRouter.post('/logbook/api/pc/done', express.json(), (req, res) => {
  const b = req.body || {};
  store.noteUpload(req.lb.id, { file: 'Import Flights run', status: `${Number(b.copied) || 0} copied from controller, ${Number(b.sent) || 0} sent${b.failed ? `, ${Number(b.failed)} failed` : ''}`, via: 'drone PC', summaryLine: true });
  res.json({ ok: true });
});

module.exports = { router, pcRouter, admin: accounts.admin };
