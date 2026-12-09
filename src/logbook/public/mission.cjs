// Mapping missions for DJI Pilot 2, shared by the logbook page and the server.
// Aspex sets a job's flight settings once (the same ones Pilot 2 asks for). For each block the logbook
// makes a DJI mission file (KMZ, DJI's WPML "mapping2d" template) that pilots import into Pilot 2,
// which then works out the flight lines itself, exactly as if the mission had been drawn on the controller.
// The flight lines worked out here are only for the preview and the estimates (lines, photos, time).
// Coordinates are [lon, lat] like GeoJSON.
const Mission = (() => {
  // Camera angles across (H) and along (V) the flight line, in degrees, worked out from DJI's specs.
  // Thermal angles come from the real focal length (M3T/M30T 9.1 mm, M4T 12 mm, 640x512 at 12 µm),
  // which matches the line spacing Pilot 2 actually flies.
  const DRONES = {
    m3t:  { label: 'Mavic 3T', drone: [77, 1], payload: [67, 0], lens: { wide: { h: 71.5, v: 56.7, px: 8000 }, ir: { h: 45.7, v: 37.3, px: 640 } }, terrain: true, maxSpeed: 15 },
    m4t:  { label: 'Matrice 4T', drone: [99, 1], payload: [89, 0], lens: { wide: { h: 69.6, v: 55.1, px: 8064 }, ir: { h: 35.5, v: 28.7, px: 640 } }, terrain: false, maxSpeed: 15, wpml: '1.0.6', lensName: { wide: 'visable' } },
    m30t: { label: 'Matrice 30T', drone: [67, 1], payload: [53, 0], lens: { wide: { h: 71.5, v: 56.7, px: 4000 }, ir: { h: 45.7, v: 37.3, px: 640 } }, terrain: false, maxSpeed: 15 },
    m3e:  { label: 'Mavic 3E', drone: [77, 0], payload: [66, 0], lens: { wide: { h: 71.5, v: 56.7, px: 5280 } }, terrain: true, maxSpeed: 15 },
    m4e:  { label: 'Matrice 4E', drone: [99, 0], payload: [88, 0], lens: { wide: { h: 71.5, v: 56.7, px: 5280 } }, terrain: false, maxSpeed: 15, wpml: '1.0.6', lensName: { wide: 'visable' } },
  };
  const DEFAULTS = {
    drones: ['m3t', 'm4t'],     // which drones pilots can download the missions for
    lens: 'ir',                 // the camera the overlaps and GSD are worked out for
    save: 'wide,ir',            // photos saved on each shot
    heightMode: 'relativeToStartPoint', height: 25, speed: 6.7,
    front: 70, side: 30, margin: 5, direction: 'auto', shootType: 'time',
    finishAction: 'goHome', rcLost: 'goBack', takeoffHeight: 20, transitSpeed: 12, elevationOptimize: 0,
  };
  const FINISH = { goHome: 'Return to home', noAction: 'Hover (exit the mission)', autoLand: 'Land', gotoFirstWaypoint: 'Fly back to the start' };
  const RCLOST = { goBack: 'Return to home', hover: 'Hover', landing: 'Land', continue: 'Carry on with the mission' };
  const HEIGHTMODE = { relativeToStartPoint: 'Height above the take-off point (ALT)', dsm: 'Terrain follow using the site DEM file', realTimeFollowSurface: 'Real-time terrain follow (Mavic 3E/3T only)' };

  const num = (v, lo, hi, d) => { const x = Number(v); return Number.isFinite(x) ? Math.min(hi, Math.max(lo, x)) : d; };
  // Settings as saved: anything missing or out of range falls back to the default.
  function clean(s) {
    s = s || {}; const D = DEFAULTS;
    const drones = (Array.isArray(s.drones) ? s.drones : D.drones).filter(d => DRONES[d]);
    return {
      drones: drones.length ? [...new Set(drones)] : D.drones.slice(),
      lens: s.lens === 'wide' ? 'wide' : 'ir',
      save: ['wide', 'ir', 'wide,ir'].includes(s.save) ? s.save : D.save,
      heightMode: HEIGHTMODE[s.heightMode] ? s.heightMode : D.heightMode,
      height: num(s.height, 5, 500, D.height), speed: num(s.speed, 1, 15, D.speed),
      front: Math.round(num(s.front, 10, 95, D.front)), side: Math.round(num(s.side, 10, 95, D.side)),
      margin: Math.round(num(s.margin, 0, 100, D.margin)),
      direction: s.direction === 'auto' || s.direction == null || s.direction === '' ? 'auto' : Math.round(num(s.direction, 0, 359, 0)),
      shootType: s.shootType === 'distance' ? 'distance' : 'time',
      finishAction: FINISH[s.finishAction] ? s.finishAction : D.finishAction,
      rcLost: RCLOST[s.rcLost] ? s.rcLost : D.rcLost,
      takeoffHeight: num(s.takeoffHeight, 2, 1500, D.takeoffHeight), transitSpeed: num(s.transitSpeed, 1, 15, D.transitSpeed),
      elevationOptimize: s.elevationOptimize ? 1 : 0,
    };
  }

  // Ground footprint of one photo (metres across and along the flight line) and the spacings that give the overlaps.
  function footprint(s, droneId) {
    const d = DRONES[droneId] || DRONES.m3t, L = d.lens[s.lens] || d.lens.wide;
    const t = (deg) => 2 * s.height * Math.tan(deg * Math.PI / 360);
    const across = t(L.h), along = t(L.v);
    const gsd = (lens) => d.lens[lens] ? t(d.lens[lens].h) / d.lens[lens].px * 100 : null;   // cm per pixel
    return { across, along, lineSpacing: across * (1 - s.side / 100), photoSpacing: along * (1 - s.front / 100),
      lensUsed: d.lens[s.lens] ? s.lens : 'wide', gsdIr: gsd('ir'), gsdWide: gsd('wide') };
  }

  // Local flat metres around a point.
  const projector = (lat0, lon0) => {
    const kx = Math.cos(lat0 * Math.PI / 180) * 111320, ky = 110574;
    return { to: ([lon, lat]) => [(lon - lon0) * kx, (lat - lat0) * ky], from: ([x, y]) => [lon0 + x / kx, lat0 + y / ky] };
  };
  const outerRings = (polys) => polys.map(p => p[0]).filter(r => r && r.length >= 3);

  // Course angle that gives the fewest turns: along the long side of the block's smallest enclosing rectangle.
  // Degrees clockwise from north, 0-179 (a line flown either way is the same line).
  function autoDirection(polys) {
    const rings = outerRings(polys); if (!rings.length) return 0;
    const all = rings.flat(), lat0 = all.reduce((a, p) => a + p[1], 0) / all.length, lon0 = all.reduce((a, p) => a + p[0], 0) / all.length;
    const P = projector(lat0, lon0), pts = all.map(P.to);
    const hull = convexHull(pts); if (hull.length < 3) return 0;
    let best = null;
    for (let i = 0; i < hull.length; i++) {
      const a = hull[i], b = hull[(i + 1) % hull.length], ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
      const c = Math.cos(ang), s = Math.sin(ang);
      let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
      for (const [x, y] of hull) { const u = x * c + y * s, v = -x * s + y * c; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
      const area = (u1 - u0) * (v1 - v0);
      if (!best || area < best.area) best = { area, ang: (u1 - u0) >= (v1 - v0) ? ang : ang + Math.PI / 2 };
    }
    // ang is measured from east, anticlockwise: turn it into a heading from north, clockwise.
    let h = 90 - best.ang * 180 / Math.PI; h = ((h % 180) + 180) % 180;
    return Math.round(h);
  }
  function convexHull(pts) {
    const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    const cross = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
    const lo = [], up = [];
    for (const q of p) { while (lo.length >= 2 && cross(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); }
    for (const q of p.slice().reverse()) { while (up.length >= 2 && cross(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); }
    return lo.slice(0, -1).concat(up.slice(0, -1));
  }

  // Flight lines over a block (for the preview and estimates; Pilot 2 works out its own when the mission is opened).
  function plan(polys, settings, droneId, dirOverride) {
    const s = clean(settings), fp = footprint(s, droneId);
    const dir = dirOverride != null && dirOverride !== '' ? Number(dirOverride) : s.direction === 'auto' ? autoDirection(polys) : s.direction;
    const rings = outerRings(polys);
    if (!rings.length) return null;
    const all = rings.flat(), lat0 = all.reduce((a, p) => a + p[1], 0) / all.length, lon0 = all.reduce((a, p) => a + p[0], 0) / all.length;
    const P = projector(lat0, lon0), r = dir * Math.PI / 180;
    const ux = Math.sin(r), uy = Math.cos(r), vx = Math.cos(r), vy = -Math.sin(r);         // along the line, and across it
    const toUV = ([x, y]) => [x * ux + y * uy, x * vx + y * vy], fromUV = ([u, v]) => [u * ux + v * vx, u * uy + v * vy];
    const R = rings.map(rg => rg.map(P.to).map(toUV));
    let v0 = Infinity, v1 = -Infinity;
    for (const rg of R) for (const [, v] of rg) { v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    const sp = Math.max(0.5, fp.lineSpacing), m = s.margin;
    const width = v1 - v0 + 2 * m, n = Math.max(1, Math.ceil(width / sp));
    const start = (v0 + v1) / 2 - (n - 1) * sp / 2;                                       // lines centred on the block
    const lines = [];
    for (let i = 0; i < n; i++) {
      const v = start + i * sp, vc = Math.min(v1 - 1e-6, Math.max(v0 + 1e-6, v));         // margin lines follow the nearest edge
      const xs = [];
      for (const rg of R) for (let k = 0; k < rg.length; k++) {
        const a = rg[k], b = rg[(k + 1) % rg.length];
        if ((a[1] <= vc && b[1] > vc) || (b[1] <= vc && a[1] > vc)) xs.push(a[0] + (vc - a[1]) / (b[1] - a[1]) * (b[0] - a[0]));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) lines.push([[xs[k] - m, v], [xs[k + 1] + m, v]]);
    }
    // Fly them as a lawnmower: alternate directions, in order across the block.
    lines.forEach((ln, i) => { if (i % 2) ln.reverse(); });
    let lineLen = 0, transit = 0, shots = 0;
    lines.forEach((ln, i) => {
      const L = Math.abs(ln[1][0] - ln[0][0]); lineLen += L; shots += Math.floor(L / Math.max(0.5, fp.photoSpacing)) + 1;
      if (i) { const p = lines[i - 1][1], q = ln[0]; transit += Math.hypot(q[0] - p[0], q[1] - p[1]); }
    });
    const lensCount = s.save.split(',').length;
    const secs = (lineLen + transit) / s.speed + lines.length * 4;                          // about 4 s per turn
    return {
      direction: dir, lineSpacing: fp.lineSpacing, photoSpacing: fp.photoSpacing, interval: fp.photoSpacing / s.speed,
      lines: lines.map(ln => ln.map(p => P.from(fromUV(p)))), lineCount: lines.length,
      km: (lineLen + transit) / 1000, minutes: secs / 60, shots, photos: shots * lensCount, footprint: fp,
    };
  }

  // ---------- the DJI mission file (WPML template.kml) ----------
  const x = (v) => String(v ?? '').replace(/[<&>"]/g, c => ({ '<': '&lt;', '&': '&amp;', '>': '&gt;', '"': '&quot;' }[c]));
  const f = (v, d = 1) => (Math.round(Number(v) * 10 ** d) / 10 ** d).toString();
  // One block, one drone. Holes in a block are left out: Pilot 2 maps the outer outline.
  function templateKml(polys, settings, droneId, opts = {}) {
    const s = clean(settings), d = DRONES[droneId];
    if (!d) throw new Error('unknown drone');
    const rings = outerRings(polys); if (!rings.length) throw new Error('block has no outline');
    const ring = rings.reduce((a, b) => (b.length > a.length ? b : a));                    // one area per mission
    const closed = ring[0][0] === ring[ring.length - 1][0] && ring[0][1] === ring[ring.length - 1][1] ? ring : ring.concat([ring[0]]);
    const dir = opts.direction != null && opts.direction !== '' ? Math.round(Number(opts.direction)) : s.direction === 'auto' ? autoDirection(polys) : s.direction;
    const terrain = s.heightMode === 'realTimeFollowSurface' && d.terrain;
    const dsm = s.heightMode === 'dsm' && opts.dsm ? opts.dsm : '';
    const save = s.save.split(',').filter(l => d.lens[l]).map(l => (d.lensName || {})[l] || l).join(',') || 'wide';
    const now = opts.now || Date.now();
    const rcLost = s.rcLost === 'continue'
      ? '<wpml:exitOnRCLost>goContinue</wpml:exitOnRCLost>'
      : `<wpml:exitOnRCLost>executeLostAction</wpml:exitOnRCLost>\n      <wpml:executeRCLostAction>${s.rcLost}</wpml:executeRCLostAction>`;
    return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2" xmlns:wpml="http://www.dji.com/wpmz/${d.wpml || (dsm ? '1.0.6' : '1.0.2')}">
  <Document>
    <wpml:author>Aspex</wpml:author>
    <wpml:createTime>${now}</wpml:createTime>
    <wpml:updateTime>${now}</wpml:updateTime>
    <wpml:missionConfig>
      <wpml:flyToWaylineMode>safely</wpml:flyToWaylineMode>
      <wpml:finishAction>${s.finishAction}</wpml:finishAction>
      ${rcLost}
      <wpml:takeOffSecurityHeight>${f(s.takeoffHeight)}</wpml:takeOffSecurityHeight>
      <wpml:globalTransitionalSpeed>${f(s.transitSpeed)}</wpml:globalTransitionalSpeed>
      <wpml:droneInfo>
        <wpml:droneEnumValue>${d.drone[0]}</wpml:droneEnumValue>
        <wpml:droneSubEnumValue>${d.drone[1]}</wpml:droneSubEnumValue>
      </wpml:droneInfo>
      <wpml:payloadInfo>
        <wpml:payloadEnumValue>${d.payload[0]}</wpml:payloadEnumValue>
        <wpml:payloadSubEnumValue>${d.payload[1]}</wpml:payloadSubEnumValue>
        <wpml:payloadPositionIndex>0</wpml:payloadPositionIndex>
      </wpml:payloadInfo>
    </wpml:missionConfig>
    <Folder>
      <wpml:templateType>mapping2d</wpml:templateType>
      <wpml:templateId>0</wpml:templateId>
      <wpml:waylineCoordinateSysParam>
        <wpml:coordinateMode>WGS84</wpml:coordinateMode>
        <wpml:heightMode>${terrain ? 'realTimeFollowSurface' : dsm ? 'EGM96' : 'relativeToStartPoint'}</wpml:heightMode>
        <wpml:globalShootHeight>${f(s.height)}</wpml:globalShootHeight>
        <wpml:surfaceFollowModeEnable>${terrain || dsm ? 1 : 0}</wpml:surfaceFollowModeEnable>${dsm ? `
        <wpml:isRealtimeSurfaceFollow>0</wpml:isRealtimeSurfaceFollow>
        <wpml:surfaceRelativeHeight>${f(s.height)}</wpml:surfaceRelativeHeight>
        <wpml:dsmFile>wpmz/res/dsm/${x(dsm)}</wpml:dsmFile>` : ''}${terrain ? `
        <wpml:isRealtimeSurfaceFollow>1</wpml:isRealtimeSurfaceFollow>
        <wpml:surfaceRelativeHeight>${f(s.height)}</wpml:surfaceRelativeHeight>` : ''}
      </wpml:waylineCoordinateSysParam>
      <wpml:autoFlightSpeed>${f(s.speed)}</wpml:autoFlightSpeed>
      <Placemark>
        <wpml:caliFlightEnable>0</wpml:caliFlightEnable>
        <wpml:elevationOptimizeEnable>${s.elevationOptimize}</wpml:elevationOptimizeEnable>
        <wpml:smartObliqueEnable>0</wpml:smartObliqueEnable>
        <wpml:shootType>${s.shootType}</wpml:shootType>
        <wpml:direction>${dir}</wpml:direction>
        <wpml:margin>${s.margin}</wpml:margin>
        <wpml:overlap>
          <wpml:orthoCameraOverlapH>${s.front}</wpml:orthoCameraOverlapH>
          <wpml:orthoCameraOverlapW>${s.side}</wpml:orthoCameraOverlapW>
        </wpml:overlap>
        <Polygon>
          <outerBoundaryIs>
            <LinearRing>
              <coordinates>
                ${closed.map(p => `${p[0].toFixed(8)},${p[1].toFixed(8)},0`).join('\n                ')}
              </coordinates>
            </LinearRing>
          </outerBoundaryIs>
        </Polygon>
        <wpml:ellipsoidHeight>${f(s.height)}</wpml:ellipsoidHeight>
        <wpml:height>${f(s.height)}</wpml:height>
        <wpml:mappingHeadingParam>
          <wpml:mappingHeadingMode>followWayline</wpml:mappingHeadingMode>
        </wpml:mappingHeadingParam>
        <wpml:gimbalPitchMode>fixed</wpml:gimbalPitchMode>
        <wpml:gimbalPitchAngle>-90</wpml:gimbalPitchAngle>
      </Placemark>
      <wpml:payloadParam>
        <wpml:payloadPositionIndex>0</wpml:payloadPositionIndex>
        <wpml:imageFormat>${save}</wpml:imageFormat>
      </wpml:payloadParam>
    </Folder>
  </Document>
</kml>
`;
  }

  return { DRONES, DEFAULTS, FINISH, RCLOST, HEIGHTMODE, clean, footprint, autoDirection, plan, templateKml };
})();
if (typeof module !== 'undefined') module.exports = Mission;
