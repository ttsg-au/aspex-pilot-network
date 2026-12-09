// Flight missions for DJI Pilot 2. Aspex sets a job's flight settings once (drone, camera, height,
// speed, overlaps, margin, course angle, finish and signal-lost actions...). For each block of the site
// the logbook makes a mission file (KMZ) that the pilot imports into Pilot 2, ready to fly - no
// FlightHub 2. Pilots assigned to the job download them from their logbook, for their own drone.
// The settings are kept per job (state 'missions', key 'job:<key>'), separate from the job's text fields.
const express = require('express');
const zlib = require('zlib');
const db = require('../db');
const store = require('./store');
const Mission = require('./public/mission.cjs');

const STATE = 'missions';
const owner = () => db.all('lbUsers').find(u => u.role === 'owner');
const saved = (key) => store.state(STATE, 'job:' + key, null);
const safeName = (s) => String(s || '').replace(/[\\/:*?"<>|]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
const blockLabel = (name) => { const m = /block[ _-]?0*(\d+)/i.exec(name || ''); return m ? 'Block ' + String(+m[1]).padStart(2, '0') : safeName(name) || 'Block'; };

// The site's blocks as mission areas (the whole site as one area if it isn't split into blocks).
function areas(site) {
  if (!site?.boundary?.length) return [];
  const list = site.blocks?.length ? site.blocks.map(b => ({ name: b.name, polys: b.polys })) : [{ name: site.name || 'Site', polys: site.boundary }];
  return list.map((b, i) => ({ i, name: b.name, label: site.blocks?.length ? blockLabel(b.name) : 'Whole site', polys: b.polys }));
}
// What a pilot sees on the job: which drones, and the settings in words. Nothing if Aspex hasn't set them.
function summary(key) {
  const m = saved(key); if (!m?.settings) return null;
  const s = Mission.clean(m.settings);
  return { drones: s.drones.map(d => ({ id: d, label: Mission.DRONES[d].label })), settings: s, dirs: m.dirs || {}, updated: m.updated || '' };
}

// ---------- KMZ / ZIP (stored or deflated, no extra library) ----------
function zip(files) {
  const parts = [], central = []; let off = 0;
  const now = new Date(), dosTime = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
  const dosDate = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8'), data = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data, 'utf8');
    const crc = zlib.crc32(data), comp = zlib.deflateRawSync(data), useDeflate = comp.length < data.length, body = useDeflate ? comp : data;
    const h = Buffer.alloc(30);
    h.writeUInt32LE(0x04034b50, 0); h.writeUInt16LE(20, 4); h.writeUInt16LE(0x0800, 6); h.writeUInt16LE(useDeflate ? 8 : 0, 8);
    h.writeUInt16LE(dosTime, 10); h.writeUInt16LE(dosDate, 12); h.writeUInt32LE(crc, 14); h.writeUInt32LE(body.length, 18);
    h.writeUInt32LE(data.length, 22); h.writeUInt16LE(name.length, 26); h.writeUInt16LE(0, 28);
    const c = Buffer.alloc(46);
    c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(20, 4); c.writeUInt16LE(20, 6); c.writeUInt16LE(0x0800, 8); c.writeUInt16LE(useDeflate ? 8 : 0, 10);
    c.writeUInt16LE(dosTime, 12); c.writeUInt16LE(dosDate, 14); c.writeUInt32LE(crc, 16); c.writeUInt32LE(body.length, 20); c.writeUInt32LE(data.length, 24);
    c.writeUInt16LE(name.length, 28); c.writeUInt32LE(off, 42);
    parts.push(h, name, body); central.push(c, name);
    off += h.length + name.length + body.length;
  }
  const cd = Buffer.concat(central), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16);
  return Buffer.concat([...parts, cd, end]);
}
// dsm: optional { name, data } - the site's terrain file (WGS84 ellipsoid heights), carried inside the KMZ for terrain follow.
const kmz = (polys, settings, drone, direction, dsm) => zip([{ name: 'wpmz/template.kml', data: Mission.templateKml(polys, settings, drone, { direction, dsm: dsm?.name }) },
  ...(dsm ? [{ name: 'wpmz/res/dsm/' + dsm.name, data: dsm.data }] : [])]);
const fileName = (siteName, a, drone) => `${safeName(siteName) || 'Site'} ${a.label} ${Mission.DRONES[drone].label.replace(/^(Mavic|Matrice) /, 'M')}.kmz`.replace(/\s+/g, ' ');

// ---------- who can download which job's missions ----------
// The owner: their own jobs. A pilot: the Aspex jobs they're assigned to.
function jobAndSite(u, key) {
  if (u.role === 'owner') {
    const ops = store.ops(u.id), j = ops.jobs[key];
    return j ? { name: j.name, site: ops.sites[j.siteId] || null } : null;
  }
  const j = require('./network').jobsFor(u).find(x => x.key === key);
  return j ? { name: j.name, site: j.site } : null;
}

const router = express.Router();                      // mounted after the logbook login check
const fail = (res, msg, code = 400) => res.status(code).type('text').send(msg);
const ownerOnly = (req, res, next) => req.lb.role === 'owner' ? next() : fail(res, 'Only the Aspex account can change the flight settings.', 403);

router.get('/logbook/api/jobs/:key/missions', ownerOnly, (req, res) => {
  const key = store.safeKey(req.params.key);
  if (!key || !store.ops(req.lb.id).jobs[key]) return fail(res, 'Job not found', 404);
  const m = saved(key) || {};
  res.json({ settings: Mission.clean(m.settings), dirs: m.dirs || {}, saved: !!m.settings, updated: m.updated || '' });
});
router.post('/logbook/api/jobs/:key/missions', ownerOnly, express.json({ limit: '50kb' }), (req, res) => {
  const key = store.safeKey(req.params.key);
  if (!key || !store.ops(req.lb.id).jobs[key]) return fail(res, 'Job not found', 404);
  const b = req.body || {}, dirs = {};
  for (const [k, v] of Object.entries(b.dirs || {}).slice(0, 500)) {
    const n = Number(v);
    if (/^\d{1,3}$/.test(k) && v !== '' && v != null && Number.isFinite(n)) dirs[k] = Math.round(((n % 360) + 360) % 360);
  }
  const m = { settings: Mission.clean(b.settings), dirs, updated: new Date().toISOString() };
  store.setState(STATE, 'job:' + key, m);
  res.json({ settings: m.settings, dirs: m.dirs, saved: true, updated: m.updated });
});

// One block's mission, or every block in one zip. :drone is m3t / m4t / ..., :block is the block number in the list.
function prep(req, res) {
  const key = store.safeKey(req.params.key), drone = req.params.drone;
  const js = key && jobAndSite(req.lb, key);
  if (!js) { fail(res, 'That job isn’t one of yours.', 404); return null; }
  const m = saved(key);
  if (!m?.settings) { fail(res, 'Aspex hasn’t set the flight settings for this job yet.', 404); return null; }
  const s = Mission.clean(m.settings);
  if (!Mission.DRONES[drone] || !s.drones.includes(drone)) { fail(res, 'There are no missions for that drone on this job.', 404); return null; }
  const list = areas(js.site);
  if (!list.length) { fail(res, 'The site boundary hasn’t been loaded yet.', 404); return null; }
  return { key, drone, s, dirs: m.dirs || {}, list, site: js.site };
}
router.get('/logbook/missions/:key/:drone/all.zip', (req, res) => {
  const p = prep(req, res); if (!p) return;
  const files = p.list.map(a => ({ name: fileName(p.site.name, a, p.drone), data: kmz(a.polys, p.s, p.drone, p.dirs[a.i]) }));
  res.type('application/zip').attachment(`${safeName(p.site.name) || 'Site'} missions ${Mission.DRONES[p.drone].label}.zip`).send(zip(files));
});
router.get('/logbook/missions/:key/:drone/:block.kmz', (req, res) => {
  const p = prep(req, res); if (!p) return;
  const a = p.list[Number(req.params.block)];
  if (!a) return fail(res, 'No such block.', 404);
  res.type('application/vnd.google-earth.kmz').attachment(fileName(p.site.name, a, p.drone)).send(kmz(a.polys, p.s, p.drone, p.dirs[a.i]));
});

module.exports = { router, summary, areas, zip, kmz, blockLabel };
