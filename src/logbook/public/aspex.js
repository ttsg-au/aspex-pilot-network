// Aspex jobs shared with network pilots.
// Pilots: an "Aspex jobs" tab with each job they're assigned to (acknowledge, documents, own checks, flights).
// Aspex (owner): a "Network pilots" section on each job, with their acknowledgments, checks and flights.
// Shares globals with the main page script ($, esc, num, hrs, toast, dateOnly, timeOnly, model, L...).

let aspexJobs = [], myRole = '';

// Site safety requirements a job can call for (ticked per job; shown to pilots as "required on site").
const SAFETY = [
  ['swms', '📄', 'Site SWMS read and followed'], ['induction', '🎓', 'Site induction completed'], ['whitecard', '🪪', 'White Card'],
  ['signin', '📝', 'Sign in / out with site office'], ['boots', '👢', 'Safety footwear'], ['hivis', '🦺', 'Hi-vis (long sleeve or vest)'],
  ['longs', '👖', 'Long sleeves and long pants'], ['glasses', '🕶️', 'Safety glasses (tinted)'], ['sun', '🧢', 'Sun protection - hat, sunscreen, sunglasses'],
  ['hardhat', '⛑️', 'Hard hat'], ['gloves', '🧤', 'Gloves'], ['cones', '🚧', 'Traffic cones to mark the landing area'],
  ['pad', '🎯', 'Landing pad'], ['firstaid', '🩹', 'First aid kit incl. snake-bite bandages'], ['water', '💧', 'Plenty of water / heat stress plan'],
  ['fire', '🧯', 'Fire extinguisher'], ['comms', '📞', 'Phone/UHF + site emergency contacts'], ['insects', '🦟', 'Insect repellent'],
  ['vehicle', '🚗', 'Site vehicle rules (speed limit, beacon/flag)'], ['electrical', '⚡', "Electrical hazard - don't touch panels, inverters, cabling; stay out of HV yards"],
  ['lone', '👤', 'Lone worker check-ins'], ['observer', '👀', 'Visual observer'], ['powerlines', '🗼', 'Overhead power lines on site'],
];
// The rule that goes with "Overhead power lines on site" (shown on the job and in the job pack).
const POWERLINE_RULE = `<div class="pl-rule" style="margin-top:8px;padding:8px 10px;border-left:4px solid #b3261e;background:#fdf1f0">
  <b>🗼 Overhead power lines on this site.</b> Before flying, check the site on Google satellite view and ask the site contact where the significant power lines run - the sites are too big to walk. Drone obstacle sensors often can't see wires.
  <ul style="margin:4px 0 0 18px;padding:0">
    <li><b>High-voltage lines</b> (steel towers or large poles, long insulator strings): <b>do not cross them</b> - never fly over, under or through them. Plan flights to stay on one side. Expect compass and signal interference near them.</li>
    <li><b>Smaller power lines:</b> unless the site sets a different rule, programme the flight to clear them by <b>at least 5 m above the wires</b>. Never fly under them or between the wires.</li>
  </ul></div>`;
const safetyList = j => (j.safety || '').split('|').filter(k => SAFETY.some(s => s[0] === k));
function safetyView(j) {
  const on = new Set(safetyList(j));
  if (!on.size && !j.safetyNotes && !j.siteContactPhone) return '';
  return `<div class="safety-view">
    ${j.siteContactName || j.siteContactPhone ? `<div class="contact">📞 <b>Site contact:</b> ${esc(j.siteContactName || '')} ${j.siteContactPhone ? `<a href="tel:${esc(j.siteContactPhone.replace(/\s/g, ''))}">${esc(j.siteContactPhone)}</a>` : ''}</div>` : ''}
    ${on.size ? `<b>Required on site</b><div class="sicons">${SAFETY.filter(s => on.has(s[0])).map(s => `<span class="sicon"><span>${s[1]}</span>${esc(s[2])}</span>`).join('')}</div>` : ''}
    ${on.has('powerlines') ? POWERLINE_RULE : ''}
    ${j.safetyNotes ? `<div class="muted" style="white-space:pre-wrap;margin-top:6px">${esc(j.safetyNotes)}</div>` : ''}</div>`;
}
// Editor inside the job form (your jobs, or a pilot's own jobs).
function safetyEditor(j, key) {
  const on = new Set(safetyList(j));
  return `<h4>Site safety and contact</h4>
    <div class="form" style="padding:0 0 8px">
      <label>Site contact (usually the O&amp;M manager)<input data-f="siteContactName" value="${esc(j.siteContactName || '')}" placeholder="name"></label>
      <label>Site contact phone<input data-f="siteContactPhone" value="${esc(j.siteContactPhone || '')}" placeholder="04xx xxx xxx"></label>
    </div>
    <div class="muted" style="font-size:12px;margin-bottom:6px">Tick what's required on this site${myRole === 'owner' ? ' - network pilots see these on the job' : ''}:</div>
    <div class="sicons edit">${SAFETY.map(s => `<label class="sicon${on.has(s[0]) ? ' on' : ''}"><input type="checkbox" data-safety="${s[0]}"${on.has(s[0]) ? ' checked' : ''}><span>${s[1]}</span>${esc(s[2])}</label>`).join('')}</div>
    <label class="full" style="display:block;margin-top:8px;font-size:12px;color:var(--muted)">Other site requirements<textarea data-f="safetyNotes" rows="2" style="width:100%" placeholder="e.g. amber beacon on vehicles, report to the O&M office on arrival, no access to block 7">${esc(j.safetyNotes || '')}</textarea></label>`;
}
function bindSafety(root, key) {
  root.querySelectorAll('[data-safety]').forEach(c => c.onchange = async () => {
    c.closest('.sicon').classList.toggle('on', c.checked);
    const val = [...root.querySelectorAll('[data-safety]:checked')].map(x => x.dataset.safety).join('|');
    await saveOps({ jobs: { [key]: { safety: val } } });
  });
}

async function loadAspexJobs() {
  try { aspexJobs = (await (await fetch('api/aspex-jobs')).json()).jobs || []; } catch { aspexJobs = []; }
  const btn = document.querySelector('nav.tabs button[data-v=aspex]');
  if (btn) btn.hidden = !aspexJobs.length;
}
const post = (url, body) => fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });
const fmtRange = (a, b) => a ? `${dateOnly(a)}${b && b !== a ? ' – ' + dateOnly(b) : ''}` : 'dates to be confirmed';
const daysOf = j => {
  const set = new Set(j.flights.map(f => f.startLocal.slice(0, 10)));
  if (j.start) for (let d = j.start; d <= (j.end || j.start) && set.size < 60; d = new Date(Date.parse(d) + 864e5).toISOString().slice(0, 10)) set.add(d);
  return [...set].sort();
};

// ---------- pilot: Aspex jobs tab ----------
// The day on site, as numbered steps: the same order as Aspex Uploader and the pilot guide.
function daySteps(j, p) {
  const step = (n, title, body) => `<li><div class="st-n">${n}</div><div><b>${title}</b><div class="st-b">${body}</div></div></li>`;
  return `<div class="daysteps"><h3>Every flying day, before you leave site</h3><ol>
    ${step(1, 'Back up every SD card to your SSD', `Open <b>Aspex Uploader</b> on your PC, choose this job and click <b>Back up card</b>, one card at a time. It sorts the photos into a folder for each block on your SSD (Block 01, Block 02 …).
      <div class="muted">First time on this PC? <a href="aspex-uploader-setup.cmd">Download Aspex Uploader Setup</a> and double-click it. Mac: follow the Mac part of the pilot guide.</div>`)}
    ${step(2, 'Import today’s flight logs', `Plug in the controller, switch the drone on, then run <b>Import Flights</b> (or click <b>Run Import Flights</b> in Aspex Uploader).
      <div><button class="btn sm ghost" data-import>Import flights</button> <span class="muted">First time on this PC? <a href="import-flights.cmd">Download Import Flights</a> and save it to your desktop.</span></div>`)}
    ${step(3, 'Check photo coverage', `Click below, then choose a <b>Block folder on your SSD</b> (for example <b>Block 14</b>), <b>not the SD card</b>. Red is a gap: re-fly it while you’re still on site, back up that card, and check again.
      <div><button class="btn sm" data-cov>Check photo coverage</button></div>`)}
    ${step(4, 'Upload overnight', `In Aspex Uploader click <b>Start upload</b> and leave it running. It carries on by itself after dropouts and restarts.<div data-up></div>`)}
    ${step(5, 'Message Kimberly', `When the upload says <b>0 differences found</b>, click <b>Copy today’s message</b> in Aspex Uploader and send it to Kimberly the same day.`)}
    </ol>
    <div class="st-done">${p.completeAt ? `Flying marked complete ${dateOnly(p.completeAt)}. <a href="#" data-undo>Undo</a>`
      : (j.flights || []).length ? `<b>Last day on the job?</b> Once every card is uploaded: <button class="btn sm" data-complete>Flying complete - let Aspex know</button> and send the <b>JOB COMPLETE</b> message from Aspex Uploader.`
      : '<span class="muted">When every card for the job is uploaded, you’ll mark the job complete here.</span>'}</div>
    <div class="muted" style="font-size:12px;margin-top:6px">Keep every card and your SSD untouched until Aspex confirms the analysis is done.</div></div>`;
}
function renderAspex() {
  const v = $('#v-aspex');
  v.innerHTML = aspexJobs.map((j, i) => {
    const p = j.progress || {}, acked = !!p.ackAt;
    const flights = j.flights || [], mins = flights.reduce((s, f) => s + (f.durationMin || 0), 0);
    return `<div class="panel aj" data-i="${i}" style="margin-bottom:14px">
      <h2>${esc(j.name || 'Aspex job')} <span class="hint">${fmtRange(j.start, j.end)}${j.site ? ' · ' + esc(j.site.name || '') + (j.site.areaHa ? ` (${num(j.site.areaHa, 0)} ha)` : '') : ''}</span>
        ${p.completeAt ? '<span class="pill ok">Flying complete</span>' : acked ? '<span class="pill">Accepted</span>' : '<span class="pill warn">Please read and accept</span>'}</h2>
      <div style="padding:12px 14px">
        ${j.rate ? `<div style="margin-bottom:8px"><b>Your rate:</b> ${esc(j.rate)}</div>` : ''}
        <div class="basis"><b>Operating basis: ${esc(j.basis.label)}.</b> ${esc(j.basis.text)}</div>
        ${safetyView(j)}
        ${aspexApprovalsView(j)}
        ${acked ? `<p class="muted" style="margin:8px 0 0">You accepted this on ${dateOnly(p.ackAt)}.</p>` : `
          <div class="acks">${j.basis.acks.map((a, k) => `<label><input type="checkbox" data-ack="${k}"> ${esc(a)}</label>`).join('')}</div>
          ${j.swmsUrl ? `<p><a class="btn sm ghost" href="${esc(j.swmsUrl)}" target="_blank" rel="noopener">Open the site SWMS</a></p>` : '<p class="pill warn">The SWMS hasn’t been attached yet - Aspex will add it.</p>'}
          <button class="btn" data-accept>Accept this job</button>`}
      </div>
      ${acked ? `${typeof missionsView === 'function' ? missionsView(j) : ''}<div style="padding:0 14px 12px">${daySteps(j, p)}</div>
        <div class="form2" style="padding:0 14px 12px">
          <div><b>Documents and data</b><div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:6px">
            ${j.swmsUrl ? `<a class="btn sm" href="${esc(j.swmsUrl)}" target="_blank" rel="noopener">Site SWMS (applies on site)</a>` : ''}
            ${j.dropboxUrl ? `<a class="btn sm ghost" href="${esc(j.dropboxUrl)}" target="_blank" rel="noopener">Dropbox job folder</a>` : ''}
            ${j.site?.boundary ? `<a class="btn sm ghost" href="aspex-jobs/${encodeURIComponent(j.key)}/site.kml">Site boundary (KML)</a>` : ''}
            <button class="btn sm" data-pack>Job pack (print / PDF)</button></div></div>
          <div><b>Aspex capture settings</b><div class="muted" style="white-space:pre-wrap;margin-top:6px">${esc(j.capture || 'None given - see the job folder.')}</div></div>
        </div>
        <div style="padding:0 14px 12px"><b>Your own pre-flight checks</b> <span class="muted">- your aircraft and operational checklists are your own; tick each day you completed them</span>
          <div class="days">${daysOf(j).map(d => `<label><input type="checkbox" data-day="${d}"${p.days?.[d] ? ' checked' : ''}> ${dateOnly(d)}</label>`).join('')}</div></div>
        <div style="padding:0 14px 12px"><b>Your flights on this job - ${flights.length} flights, ${hrs(mins)} h</b>
          <span class="muted">(shared with Aspex: take-off on this site during the job)</span>
          <table class="sum">${flights.map(f => `<tr><td>${dateOnly(f.startLocal)} ${timeOnly(f.startLocal)}</td><td>${esc(f.flightNo || '')}</td><td>${esc(model(f.aircraftModel))}</td>
            <td class="n">${num(f.durationMin, 1)} min</td><td>${f.serviceable === 'no' ? '<span class="pill bad">Defect</span> ' + esc(f.defect || '') : ''}</td></tr>`).join('') || '<tr><td class="muted">None yet - they appear here after you import them.</td></tr>'}</table>
        </div>` : ''}
    </div>`;
  }).join('') || '<div class="panel"><div class="empty">No Aspex jobs assigned to you.</div></div>';

  v.querySelectorAll('.aj').forEach(card => {
    const j = aspexJobs[card.dataset.i], url = 'api/aspex-jobs/' + encodeURIComponent(j.key);
    bindAspexApprovals(card, j);
    if (typeof bindMissionsView === 'function') bindMissionsView(card, j);
    card.querySelector('[data-pack]')?.addEventListener('click', () => openJobPack(packFromAspex(j)));
    card.querySelector('[data-cov]')?.addEventListener('click', () => openCoverage({ key: j.key, title: j.name }));
    card.querySelector('[data-import]')?.addEventListener('click', () => $('#importBtn').click());
    loadUploads(j.key, card.querySelector('[data-up]'));
    card.querySelector('[data-accept]')?.addEventListener('click', async () => {
      const ticks = [...card.querySelectorAll('[data-ack]')].map(c => c.checked);
      const r = await post(url + '/ack', { ticks });
      if (!r.ok) return toast(await r.text(), 2500);
      toast('Job accepted'); await loadAspexJobs(); renderAspex();
    });
    card.querySelectorAll('[data-day]').forEach(c => c.onchange = async () => {
      const r = await post(url + '/day', { date: c.dataset.day, done: c.checked });
      if (r.ok) { j.progress = await r.json(); toast('Saved'); }
    });
    card.querySelector('[data-complete]')?.addEventListener('click', async () => { await post(url + '/complete'); toast('Aspex can see this job is complete'); await loadAspexJobs(); renderAspex(); });
    card.querySelector('[data-undo]')?.addEventListener('click', async e => { e.preventDefault(); await post(url + '/complete', { undo: true }); await loadAspexJobs(); renderAspex(); });
  });
}

// ---------- owner: network pilots on a job ----------
let netJobs = null, netMap = null;
async function renderJobNetwork(key) {
  const el = $('#jobNet'); if (!el || myRole !== 'owner') return;
  const j = ops.jobs[key]; if (!j) return;
  if (!netJobs) { try { netJobs = (await (await fetch('api/network-jobs')).json()).jobs; } catch { netJobs = []; } }
  const net = j.networkJobId ? await (await fetch(`api/jobs/${encodeURIComponent(key)}/network`)).json() : { pilots: [] };
  if (curJob !== key) return;
  const linked = j.networkJobId && netJobs.find(n => n.id === j.networkJobId);
  el.innerHTML = `<h4>Send to network pilots</h4>
    <div class="form" style="padding:0 0 10px">
      <div class="muted" style="grid-column:1/-1">The town, state, days needed, day rate, respond-by date and requirements are in the job details at the top. <b>Send to pilots</b> opens the pilot list with the email written from this job, which you can edit before sending. Click <b>Assign</b> for the pilots you want, and they see this job in their logbook.</div>
      <label class="full">Site SWMS (link to the document - applies to everyone on site)<span><div class="linkrow"><input data-n="swmsUrl" value="${esc(j.swmsUrl || '')}" placeholder="paste the SWMS link (e.g. Dropbox)"></div></span></label>
      <label class="full">Aspex capture settings for pilots<textarea data-n="capture" rows="3" placeholder="e.g. 70% forward / 30% side overlap, GSD 3.3 cm, terrain follow, max 6.7 m/s, irradiance over 600 W/m²">${esc(j.capture || '')}</textarea></label>
      <div class="full"><button class="btn" id="nSend">${j.networkJobId ? 'Send to more pilots / see replies' : 'Send to pilots'}</button></div>
      <div class="muted" style="grid-column:1/-1">The email includes the job name, type of work, site, location and map link, dates window and days needed, rate, requirements, site contact, safety requirements, SWMS and Dropbox links, capture settings and the airspace check. <b>Never included:</b> the client, reference/PO, SiteMark link, site owner/O&amp;M and your notes.<br>
        Operating basis: <b>Independent operator</b> - pilots fly under their own accreditation and their own checklists; the work isn't carried out under an Aspex ReOC. They must accept this, and the SWMS, before the job opens for them.</div>
      ${!j.networkJobId && netJobs.length ? `<details class="full"><summary class="muted" style="font-size:12px;cursor:pointer">Already sent this job the old way, from the Jobs page? Link it</summary>
        <label>Earlier call-out<select id="nJob">${sel(netJobs.map(n => [n.id, `${n.title}${n.startDate ? ' · ' + dateOnly(n.startDate) : ''}`]), '', '— choose —')}</select></label></details>` : ''}
    </div>
    ${j.networkJobId ? `<h4>Pilots sent this job (${(net.sent || []).length})</h4>
    <table class="sum"><tr><th>Pilot</th><th>Base</th><th>Day rate</th><th>Reply</th><th>Note / days that suit</th><th>Assign</th></tr>
      ${(net.sent || []).map(s => `<tr><td>${esc(s.name)}${s.agreement ? '' : ' <span class="pill bad">No agreement</span>'}</td><td>${esc(s.base)}</td>
        <td><input data-rate="${esc(s.pilotId)}" value="${esc(s.dayRate)}" placeholder="${net.jobRate ? 'job rate: ' + esc(net.jobRate) : 'not set'}" style="width:130px;font:inherit;font-size:13px;border:1px solid var(--line);border-radius:6px;padding:3px 5px"></td>
        <td><select data-reply="${esc(s.pilotId)}" style="font:inherit;padding:2px 4px;border:1px solid var(--line);border-radius:6px;background:${s.answer === 'interested' ? 'var(--accent-soft)' : s.answer === 'unavailable' ? '#f1f3f4' : 'var(--warn-soft)'}">
            ${[['invited', 'No reply yet'], ['interested', 'Accepted'], ['unavailable', 'Declined']].map(([v, l]) => `<option value="${v}"${s.answer === v ? ' selected' : ''}>${l}</option>`).join('')}</select>
          <div class="muted" style="font-size:12px">${(() => { const d = (iso) => new Date(iso).toLocaleDateString('en-AU', { day: 'numeric', month: 'short', year: 'numeric' });
            return (s.answeredAt ? (s.byAspex ? 'recorded by you ' : 'replied ') + d(s.answeredAt) : s.invitedAt ? 'sent ' + d(s.invitedAt) : '')
              + (s.termsAt ? `<br>✓ terms agreed ${d(s.termsAt)} (${s.termsBy === 'logbook' ? 'in logbook' : 'by email'})` : s.answer === 'interested' ? '<br><span style="color:#7a3e00">terms not yet agreed – they can accept from the email or their logbook</span>' : ''); })()}</div></td>
        <td><textarea data-rnote="${esc(s.pilotId)}" rows="1" style="width:100%;font:inherit;font-size:13px;border:1px solid var(--line);border-radius:6px;padding:3px 5px" placeholder="days that suit, from their reply">${esc(s.note)}</textarea></td>
        <td>${s.assigned || s.agreement ? `<button class="btn sm ${s.assigned ? '' : 'ghost'}" data-assign="${esc(s.pilotId)}">${s.assigned ? '✓ Assigned' : 'Assign'}</button>` : '<span class="muted" style="font-size:12px">Agreement needed</span>'}</td></tr>`).join('')
        || '<tr><td colspan="6" class="muted">Not sent to anyone yet.</td></tr>'}</table>
    <div class="muted" style="font-size:12px;margin:4px 0 12px"><b>Day rate</b> is the pilot's own agreed rate (kept on their pilot record, used in every job email); leave it blank to use the job's rate. If a pilot replied by email, set their reply and note here yourself. You can assign anyone with a signed agreement, whatever their reply. Assigning a pilot gives them this job in their logbook (site, map, safety, SWMS, capture settings, approvals), and they appear below. Click <b>✓ Assigned</b> again to unassign.</div>` : ''}
    ${j.networkJobId ? '<h4>Assigned pilots</h4>' : ''}
    ${j.networkJobId ? `<table class="sum"><tr><th>Pilot</th><th>Logbook</th><th>Accepted</th><th>Own checks done</th><th class="n">Flights</th><th class="n">Hours</th><th>Defects</th><th>Approval flags</th><th>Their approvals</th><th>Complete</th></tr>
      ${net.pilots.map(p => {
        const d = p.flights.filter(f => f.serviceable === 'no');
        return `<tr><td>${esc(p.name)}</td><td>${p.hasLogbook ? (p.active ? 'Yes' : 'Invited') : '<span class="muted">No account - give logbook access from their pilot page</span>'}</td>
          <td>${p.progress.ackAt ? dateOnly(p.progress.ackAt) : '<span class="pill warn">Not yet</span>'}</td>
          <td>${Object.keys(p.progress.days || {}).sort().map(dateOnly).join(', ') || '–'}</td>
          <td class="n">${p.flights.length}</td><td class="n">${hrs(p.flights.reduce((s, f) => s + (f.durationMin || 0), 0))}</td>
          <td>${d.map(f => esc(f.defect || 'defect')).join('; ') || '–'}</td>
          <td>${(() => { const fl = p.flights.filter(f => f.check?.status === 'flag'), ck = p.flights.filter(f => f.check?.status === 'check');
            return fl.length || ck.length ? fl.map(f => `<span class="pill bad" title="${esc(f.check.issues.filter(i => !i.ok).map(i => i.text).join('; '))}">⚠ ${dateOnly(f.startLocal)} ${timeOnly(f.startLocal)}</span>`).concat(ck.map(f => `<span class="pill warn" title="${esc(f.check.issues.map(i => i.text).join('; '))}">Check ${dateOnly(f.startLocal)}</span>`)).join(' ')
              : p.flights.length ? '<span class="pill ok">✓ none</span>' : '–'; })()}</td>
          <td>${(p.approvals || []).map(a => `${a.docName ? `<a href="api/jobs/${encodeURIComponent(key)}/network-approval/${p.uid}/${encodeURIComponent(a.key)}/doc" target="_blank" rel="noopener">📄 ${esc(a.title || a.type)}</a>` : esc(a.title || a.type)}${a.ref ? ' <span class="muted">' + esc(a.ref) + '</span>' : ''}${a.covers ? '' : ' <span class="pill bad">dates don’t cover the job</span>'}
            <label style="display:block;font-size:12px;cursor:pointer" title="Records that Aspex received and looked at a copy, and when. It isn't a check that the approval is adequate - the operation stays the pilot's."><input type="checkbox" data-sight="${p.uid}|${esc(a.key)}"${a.sightedAt ? ' checked' : ''}> ${a.sightedAt ? 'Sighted ' + dateOnly(a.sightedAt.slice(0, 10)) : 'Sighted'}</label>`).join('<br>') || '–'}</td>
          <td>${p.progress.completeAt ? dateOnly(p.progress.completeAt) : '–'}</td></tr>`;
      }).join('') || '<tr><td colspan="10" class="muted">No pilots assigned yet - use Assign in the list above.</td></tr>'}</table>
      ${net.pilots.some(p => p.flights.length) ? '<div id="netMap" style="height:340px;border-radius:8px;margin-top:8px"></div><div class="muted" style="font-size:12px;margin-top:4px">Pilot flight routes on this job. Click a route for details.</div>' : ''}` : ''}`;
  const saveReply = async (pilotId, body) => {
    const r = await fetch(`api/jobs/${encodeURIComponent(key)}/network/reply`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pilotId, ...body }) });
    toast(r.ok ? 'Saved' : await r.text());
  };
  $('#jobNet').querySelectorAll('[data-reply]').forEach(s => s.onchange = async () => { await saveReply(s.dataset.reply, { answer: s.value }); renderJobNetwork(key); });
  $('#jobNet').querySelectorAll('[data-rate]').forEach(t => t.onchange = async () => {
    const r = await fetch(`api/jobs/${encodeURIComponent(key)}/network/rate`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pilotId: t.dataset.rate, rate: t.value.trim() }) });
    toast(r.ok ? 'Day rate saved for this pilot' : await r.text());
  });
  $('#jobNet').querySelectorAll('[data-rnote]').forEach(t => t.onchange = () => saveReply(t.dataset.rnote, { note: t.value.trim() }));
  $('#jobNet').querySelectorAll('[data-assign]').forEach(b => b.onclick = async () => {
    b.disabled = true;
    const r = await fetch(`api/jobs/${encodeURIComponent(key)}/network/assign`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ pilotId: b.dataset.assign }) });
    if (!r.ok) { b.disabled = false; return toast(await r.text(), 3500); }
    toast((await r.json()).assigned ? 'Assigned - the job is now in their logbook' : 'Unassigned'); renderJobNetwork(key);
  });
  $('#jobNet').querySelectorAll('[data-sight]').forEach(c => c.onchange = async () => {
    const [uid, ak] = c.dataset.sight.split('|');
    const r = await fetch(`api/jobs/${encodeURIComponent(key)}/network-approval/${uid}/${encodeURIComponent(ak)}/sighted`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: c.checked }) });
    if (!r.ok) { c.checked = !c.checked; return toast('Couldn’t save that.'); }
    const { sightedAt } = await r.json(); c.nextSibling.textContent = sightedAt ? ' Sighted ' + dateOnly(sightedAt.slice(0, 10)) : ' Sighted';
    toast(sightedAt ? 'Recorded as sighted' : 'Sighted record removed');
  });
  updateApWarn(j, key, net.pilots.reduce((n, p) => n + (p.approvals || []).filter(a => a.covers).length, 0));
  $('#nSend').onclick = async () => {
    const w = window.open('', '_blank');   // open now so the browser doesn't block it
    const v = typeof airspaceVerdict === 'function' ? airspaceVerdict(ops.sites[j.siteId]) : null;
    const r = await fetch(`api/jobs/${encodeURIComponent(key)}/network-callout`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ airspace: v ? { level: v.level, lines: v.lines } : null }) });
    if (!r.ok) { w?.close(); return toast('Couldn’t open the pilot list.'); }
    const { id, url } = await r.json();
    if (w) w.location = url; else location.href = url;
    ops.jobs[key].networkJobId = id; netJobs = null; renderJobNetwork(key);
  };
  if ($('#nJob')) $('#nJob').onchange = async e => { await saveOps({ jobs: { [key]: { networkJobId: e.target.value } } }, e.target.value ? 'Shared with the pilot network job' : 'No longer shared'); renderJobNetwork(key); };
  el.querySelectorAll('[data-n]').forEach(x => x.onchange = () => saveOps({ jobs: { [key]: { [x.dataset.n]: x.value.trim() } } }));

  if ($('#netMap')) {
    if (netMap) { netMap.remove(); netMap = null; }
    netMap = L.map('netMap');
    L.tileLayer('https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}', { maxZoom: 20, maxNativeZoom: 18, attribution: 'Imagery © Esri' }).addTo(netMap);
    const group = L.featureGroup().addTo(netMap), site = ops.sites[j.siteId];
    if (site?.boundary) for (const poly of site.boundary) L.polygon(poly.map(r => r.map(p => [p[1], p[0]])), { color: '#fff', weight: 2, fillOpacity: 0.05 }).addTo(group);
    for (const b of site?.blocks || []) L.polygon(b.polys.map(poly => poly.map(r => r.map(p => [p[1], p[0]]))), { color: '#fff', weight: 1, fill: false, interactive: false })
      .bindTooltip(esc(b.name), { permanent: true, direction: 'center', className: 'blk-lbl' }).addTo(netMap);
    const colours = ['#ffb000', '#00c2ff', '#ff5d8f', '#7cff6b', '#c38bff'];
    net.pilots.forEach((p, i) => p.flights.filter(f => f.track === 'ok').forEach(async f => {
      const r = await fetch(`api/jobs/${encodeURIComponent(key)}/network-track/${p.uid}/${encodeURIComponent(f.file)}`);
      if (!r.ok) return;
      const c = (await r.json()).features[0].geometry.coordinates.map(q => [q[1], q[0]]);
      L.polyline(c, { color: colours[i % colours.length], weight: 2.5 }).bindPopup(`${esc(p.name)}<br>${dateOnly(f.startLocal)} ${timeOnly(f.startLocal)}–${timeOnly(f.endLocal)}<br>${num(f.durationMin, 1)} min · max ${num(f.maxHeightM, 0)} m${f.defect ? '<br>Defect: ' + esc(f.defect) : ''}`).addTo(group);
      netMap.fitBounds(group.getBounds(), { padding: [20, 20], maxZoom: 18 });
    }));
    setTimeout(() => { netMap.invalidateSize(); if (group.getLayers().length) netMap.fitBounds(group.getBounds(), { padding: [20, 20], maxZoom: 18 }); }, 100);
  }
}
