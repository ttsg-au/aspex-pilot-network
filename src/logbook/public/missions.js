// Flight missions for DJI Pilot 2 (shares the main page's globals: $, esc, num, toast, ops, curJob, L, sel...).
// Aspex: a "Flight missions" section on each job - the Pilot 2 settings, a preview of the lines on each
// block, and the mission files to download. Pilots: the job's missions for their drone, ready to import.

const msBlockLabel = (name) => { const m = /block[ _-]?0*(\d+)/i.exec(name || ''); return m ? 'Block ' + String(+m[1]).padStart(2, '0') : name || 'Block'; };
function msAreas(site) {
  if (!site?.boundary?.length) return [];
  const list = site.blocks?.length ? site.blocks : [{ name: site.name || 'Site', polys: site.boundary }];
  return list.map((b, i) => ({ i, name: b.name, label: site.blocks?.length ? msBlockLabel(b.name) : 'Whole site', polys: b.polys, areaHa: b.areaHa ?? site.areaHa }));
}
const msMin = (m) => m < 1 ? '<1' : Math.round(m).toString();
const msUrl = (key, drone, i) => `missions/${encodeURIComponent(key)}/${drone}/${i == null ? 'all.zip' : i + '.kmz'}`;

// ---------- owner: the job's flight settings ----------
let msMap = null, msState = null, msDrone = null;
async function renderMissions(key) {
  const el = $('#jobMissions'); if (!el || myRole !== 'owner') return;
  const j = ops.jobs[key]; if (!j) return;
  let r;
  try { r = await (await fetch(`api/jobs/${encodeURIComponent(key)}/missions`)).json(); } catch { el.innerHTML = '<h4>Flight missions</h4><p class="muted">Couldn’t load the flight settings.</p>'; return; }
  if (curJob !== key) return;
  msState = { key, settings: r.settings, dirs: r.dirs || {}, saved: r.saved, updated: r.updated };
  if (!msDrone || !msState.settings.drones.includes(msDrone)) msDrone = msState.settings.drones[0];
  drawMissions();
}
function drawMissions() {
  const el = $('#jobMissions'); if (!el || !msState) return;
  const { key, settings: s, dirs } = msState, j = ops.jobs[key], site = ops.sites[j?.siteId];
  const areas = msAreas(site), D = Mission.DRONES;
  const opt = (obj, v) => Object.entries(obj).map(([k, l]) => `<option value="${esc(k)}"${String(v) === k ? ' selected' : ''}>${esc(l)}</option>`).join('');
  const fp = Mission.footprint(s, msDrone), d = D[msDrone];
  const plans = areas.map(a => ({ a, p: Mission.plan(a.polys, s, msDrone, dirs[a.i]) }));
  const tot = plans.reduce((t, { p }) => p ? { min: t.min + p.minutes, photos: t.photos + p.photos, km: t.km + p.km } : t, { min: 0, photos: 0, km: 0 });
  const terrainNote = s.heightMode === 'realTimeFollowSurface' ? s.drones.filter(x => !D[x].terrain).map(x => D[x].label) : [];
  el.innerHTML = `<h4>Flight missions for DJI Pilot 2 ${msState.saved ? `<span class="pill ok">Saved${msState.updated ? ' ' + esc(dateOnly(msState.updated.slice(0, 10))) : ''}</span>` : '<span class="pill warn">Not saved yet - pilots can’t download missions until you save</span>'}</h4>
    <div class="muted" style="font-size:12.5px;margin-bottom:8px">Set the flight settings once, as you would in Pilot 2. Each block becomes a mission file pilots import into Pilot 2, which then works out the flight lines itself. Assigned pilots download them from their logbook, for their own drone.</div>
    <div class="form" style="padding:0 0 8px">
      <div class="full"><b style="font-size:12.5px">Drones pilots can use</b><div style="display:flex;gap:14px;flex-wrap:wrap;margin-top:4px">
        ${Object.entries(D).map(([k, v]) => `<label style="display:flex;gap:5px;align-items:center;font-size:13px"><input type="checkbox" data-msd="${k}"${s.drones.includes(k) ? ' checked' : ''}> ${esc(v.label)}</label>`).join('')}</div></div>
      <label>Overlaps and GSD worked out for<select data-ms="lens"><option value="ir"${s.lens === 'ir' ? ' selected' : ''}>Thermal camera</option><option value="wide"${s.lens === 'wide' ? ' selected' : ''}>Wide (visible) camera</option></select></label>
      <label>Photos saved<select data-ms="save">${opt({ 'wide,ir': 'Wide and thermal', ir: 'Thermal only', wide: 'Wide only' }, s.save)}</select></label>
      <label>Altitude mode<select data-ms="heightMode">${opt(Object.fromEntries(Object.entries(Mission.HEIGHTMODE).filter(([k]) => k !== 'dsm')), s.heightMode)}</select></label>
      <label>Flight height (m)<input type="number" step="0.5" data-ms="height" value="${s.height}"></label>
      <label>Flight speed (m/s)<input type="number" step="0.1" data-ms="speed" value="${s.speed}"></label>
      <label>Front overlap (%)<input type="number" data-ms="front" value="${s.front}"></label>
      <label>Side overlap (%)<input type="number" data-ms="side" value="${s.side}"></label>
      <label>Margin outside the block (m)<input type="number" data-ms="margin" value="${s.margin}"></label>
      <label>Course angle (°)<input data-ms="direction" value="${s.direction === 'auto' ? '' : s.direction}" placeholder="auto - along each block’s long side"></label>
      <label>Photo mode<select data-ms="shootType">${opt({ time: 'Timed interval', distance: 'Distance interval' }, s.shootType)}</select></label>
      <label>Safe take-off altitude (m)<input type="number" data-ms="takeoffHeight" value="${s.takeoffHeight}"></label>
      <label>Speed to the first line (m/s)<input type="number" step="0.5" data-ms="transitSpeed" value="${s.transitSpeed}"></label>
      <label>On completion<select data-ms="finishAction">${opt(Mission.FINISH, s.finishAction)}</select></label>
      <label>If the controller signal is lost<select data-ms="rcLost">${opt(Mission.RCLOST, s.rcLost)}</select></label>
      <label style="display:flex;gap:6px;align-items:center;flex-direction:row"><input type="checkbox" data-ms="elevationOptimize"${s.elevationOptimize ? ' checked' : ''}> Elevation optimisation</label>
    </div>
    ${terrainNote.length ? `<p class="pill warn" style="display:inline-block">Real-time terrain follow only works on the Mavic 3E/3T. Missions for ${esc(terrainNote.join(', '))} use height above the take-off point instead.</p>` : ''}
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:6px 0">
      <button class="btn" id="msSave">${msState.saved ? 'Save changes' : 'Save - make the missions available to pilots'}</button>
      ${s.drones.length > 1 ? `<label class="muted" style="font-size:12.5px">Preview for <select id="msDrone">${s.drones.map(k => `<option value="${k}"${k === msDrone ? ' selected' : ''}>${esc(D[k].label)}</option>`).join('')}</select></label>` : ''}
    </div>
    <div class="muted" style="font-size:12.5px;margin:4px 0 8px"><b>${esc(d.label)}</b>, ${fp.lensUsed === 'ir' ? 'thermal' : 'wide'} camera at ${num(s.height, 1)} m: each photo covers ${num(fp.across, 1)} × ${num(fp.along, 1)} m ·
      lines ${num(fp.lineSpacing, 1)} m apart · a photo every ${num(fp.photoSpacing, 1)} m (${num(fp.photoSpacing / s.speed, 2)} s at ${num(s.speed, 1)} m/s)
      ${fp.gsdIr ? ` · thermal GSD ${num(fp.gsdIr, 1)} cm` : ''}${fp.gsdWide ? ` · wide GSD ${num(fp.gsdWide, 2)} cm` : ''}</div>
    ${areas.length ? `<table class="sum"><tr><th>Block</th><th class="n">ha</th><th>Course angle</th><th class="n">Lines</th><th class="n">km</th><th class="n">Minutes</th><th class="n">Photos</th><th>Mission file</th></tr>
      ${plans.map(({ a, p }) => `<tr><td>${esc(a.label)}${a.label !== a.name ? ` <span class="muted" style="font-size:11.5px">${esc(a.name)}</span>` : ''}</td><td class="n">${num(a.areaHa, 1)}</td>
        <td><input data-msdir="${a.i}" value="${dirs[a.i] ?? ''}" placeholder="${p ? p.direction + '° auto' : ''}" style="width:86px;font:inherit;font-size:13px;border:1px solid var(--line);border-radius:6px;padding:2px 5px"></td>
        <td class="n">${p?.lineCount ?? '–'}</td><td class="n">${p ? num(p.km, 1) : '–'}</td><td class="n">${p ? msMin(p.minutes) : '–'}</td>
        <td class="n">${p ? p.photos.toLocaleString('en-AU') : '–'}</td>
        <td>${msState.saved ? s.drones.map(k => `<a class="btn sm ghost" style="margin:0 2px" href="${msUrl(key, k, a.i)}">${esc(D[k].label.replace(/^(Mavic|Matrice) /, 'M'))}</a>`).join('') : '<span class="muted" style="font-size:12px">save first</span>'}</td></tr>`).join('')}
      <tr><td><b>Total</b></td><td></td><td></td><td></td><td class="n"><b>${num(tot.km, 1)}</b></td><td class="n"><b>${msMin(tot.min)}</b></td><td class="n"><b>${tot.photos.toLocaleString('en-AU')}</b></td>
        <td>${msState.saved ? s.drones.map(k => `<a class="btn sm" style="margin:2px" href="${msUrl(key, k)}">All · ${esc(D[k].label.replace(/^(Mavic|Matrice) /, 'M'))}</a>`).join('') : ''}</td></tr></table>
      <div class="muted" style="font-size:12px;margin:4px 0">Photos counts every file saved (wide and thermal are separate files). Minutes are flying time on the lines plus turns, not counting the flight out and back or battery changes. Leave a course angle blank to use the auto angle (along the block’s long side); type an angle to set it for that block.</div>
      <div id="msMap" style="height:380px;border-radius:8px;overflow:hidden;margin-top:6px"></div>
      <div class="muted" style="font-size:12px;margin-top:4px">Preview of the flight lines. Pilot 2 works out the exact lines when the mission is opened on the controller.</div>`
    : '<p class="muted">Choose a site with a boundary (load its KML in the Sites tab) to see the blocks and make missions.</p>'}`;

  const collect = () => {
    const out = { ...msState.settings, drones: [...el.querySelectorAll('[data-msd]:checked')].map(c => c.dataset.msd) };
    el.querySelectorAll('[data-ms]').forEach(i => { out[i.dataset.ms] = i.type === 'checkbox' ? (i.checked ? 1 : 0) : i.value.trim(); });
    if (out.direction === '' || /^auto$/i.test(out.direction)) out.direction = 'auto';
    if (!out.drones.length) out.drones = [msDrone || 'm3t'];
    return out;
  };
  const collectDirs = () => { const o = {}; el.querySelectorAll('[data-msdir]').forEach(i => { if (i.value.trim() !== '' && Number.isFinite(Number(i.value))) o[i.dataset.msdir] = Number(i.value); }); return o; };
  // Changing a setting updates the preview straight away; Save makes it the version pilots download.
  el.querySelectorAll('[data-ms],[data-msd],[data-msdir]').forEach(i => i.onchange = () => {
    msState.settings = Mission.clean(collect()); msState.dirs = collectDirs();
    if (!msState.settings.drones.includes(msDrone)) msDrone = msState.settings.drones[0];
    if (msState.saved) msState.dirty = true;
    drawMissions();
    if (msState.dirty) $('#msSave').textContent = 'Save changes - pilots still have the old settings';
  });
  if ($('#msDrone')) $('#msDrone').onchange = e => { msDrone = e.target.value; drawMissions(); };
  $('#msSave').onclick = async () => {
    const r = await fetch(`api/jobs/${encodeURIComponent(key)}/missions`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ settings: collect(), dirs: collectDirs() }) });
    if (!r.ok) return toast(await r.text(), 3000);
    const x = await r.json(); Object.assign(msState, { settings: x.settings, dirs: x.dirs, saved: true, updated: x.updated, dirty: false });
    toast('Flight settings saved - pilots on this job can download the missions'); drawMissions();
  };
  drawMissionMap(plans, site);
}
function drawMissionMap(plans, site) {
  if (msMap) { msMap.remove(); msMap = null; }
  if (!$('#msMap')) return;
  msMap = L.map('msMap', { scrollWheelZoom: false });
  L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 20, maxNativeZoom: 18, attribution: 'Imagery © Esri' }).addTo(msMap);
  const g = L.featureGroup().addTo(msMap), ll = r => r.map(([x, y]) => [y, x]);
  for (const { a, p } of plans) {
    L.polygon(a.polys.map(poly => poly.map(ll)), { color: '#ffd400', weight: 2, fillOpacity: 0.05 })
      .bindTooltip(esc(a.label), { permanent: plans.length <= 40, direction: 'center', className: 'blk-lbl' }).addTo(g);
    if (!p) continue;
    const path = p.lines.flat();
    L.polyline(ll(path), { color: '#00c2ff', weight: 1.2, opacity: 0.9 })
      .bindPopup(`<b>${esc(a.label)}</b><br>${p.lineCount} lines, ${num(p.km, 1)} km, about ${msMin(p.minutes)} min<br>${p.photos.toLocaleString('en-AU')} photos · course angle ${p.direction}°`).addTo(g);
  }
  if (g.getLayers().length) msMap.fitBounds(g.getBounds().pad(0.05));
  setTimeout(() => { msMap?.invalidateSize(); if (g.getLayers().length) msMap.fitBounds(g.getBounds().pad(0.05)); }, 100);
}

// ---------- pilot: the job's missions ----------
const msPick = {};                          // job key -> drone chosen
function missionsView(j) {
  const m = j.missions;
  if (!m || !j.site?.boundary) return '';
  const areas = msAreas(j.site), drone = msPick[j.key] && m.drones.some(d => d.id === msPick[j.key]) ? msPick[j.key] : m.drones[0].id;
  const s = m.settings, fp = Mission.footprint(s, drone);
  return `<div class="ms-pilot" style="margin:0 14px 12px;padding:10px 12px;border:1px solid var(--line);border-radius:8px">
    <b>Flight missions for DJI Pilot 2</b> <span class="muted" style="font-size:12px">- set up by Aspex, ready to fly</span>
    <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;margin:8px 0">
      <label>Your drone <select data-msp>${m.drones.map(d => `<option value="${d.id}"${d.id === drone ? ' selected' : ''}>${esc(d.label)}</option>`).join('')}</select></label>
      <a class="btn sm" href="${msUrl(j.key, drone)}">Download all ${areas.length} mission${areas.length === 1 ? '' : 's'} (zip)</a></div>
    <div class="muted" style="font-size:12.5px">${s.height} m ${s.heightMode === 'realTimeFollowSurface' && Mission.DRONES[drone].terrain ? 'above the ground (real-time terrain follow)' : 'above the take-off point'} · ${s.speed} m/s ·
      ${s.front}% front / ${s.side}% side overlap (${s.lens === 'ir' ? 'thermal' : 'wide'} camera) · ${s.margin} m margin${fp.gsdIr ? ` · thermal GSD ${num(fp.gsdIr, 1)} cm` : ''}</div>
    <details style="margin-top:6px"><summary style="cursor:pointer;font-size:13px">One block at a time</summary>
      <div style="display:flex;gap:6px;flex-wrap:wrap;margin-top:6px">${areas.map(a => `<a class="btn sm ghost" style="margin:0" href="${msUrl(j.key, drone, a.i)}">${esc(a.label)}</a>`).join('')}</div></details>
    <div class="muted" style="font-size:12.5px;margin-top:8px"><b>Loading them into Pilot 2:</b> unzip, then copy the .kmz files onto the controller (USB cable, or a microSD card in the controller).
      In Pilot 2 open <b>Flight Route</b>, tap the <b>import</b> button, choose <b>KMZ/KML</b>, and pick the file for the block. Check the lines cover the block before you fly. Don’t change the overlaps, height or speed.</div></div>`;
}
function bindMissionsView(card, j) {
  card.querySelector('[data-msp]')?.addEventListener('change', e => { msPick[j.key] = e.target.value; renderAspex(); });
}
