"use strict";

const LAT0 = 38.5, LON0 = 32.0;
const KX = 111320 * Math.cos(LAT0 * Math.PI / 180), KY = 110574;
const P = (lon, lat) => [(lon - LON0) * KX, -(lat - LAT0) * KY];
const invP = (x, y) => [LON0 + x / KX, LAT0 - y / KY];
const HEX = 420;
const START = { lon: 32.50, lat: 37.875 };
const COLORS = ["#e8a33d", "#4fa3e0", "#c2593f", "#9b6bd6", "#5fbf6f", "#e0607e", "#3fb6a8", "#d6c84a"];

const cv = document.getElementById("c"), ctx = cv.getContext("2d");
const qs = new URLSearchParams(location.search);
const SIMQ = qs.has("sim");
const $ = (id) => document.getElementById(id);

let W = 0, H = 0, DPR = 1;
const view = { x: 0, y: 0, s: Number(qs.get("z")) || 0.038 };
let follow = true, me = null, heading = 0, headTarget = 0, gpsHead = null;
let speedKmh = null, lastFix = null, lastDiscover = null;
let regions = [], provinces = [], districts = [], mahalle = [];
let roads = null, edsPoints = [], corridors = [], customPoints = [];
let demoPath = [];
let hexes = new Set(), unlocked = new Set(), trail = [];
let discoveredM = 0, curRegion = null;
let showEds = true, showKp = true, showTrail = true;
let demoOn = false, demoTimer = 0, demoSeg = 0, demoU = 0;
let db = null, cur = null, persistT = 0, roadDirty = true;
let discoveredRoadPath = null, greyRoadPath = null, waterPath = null, riverPath = null, highwayPath = null;
const layers = { eds: true, kp: true, trail: true };

window.__ETS = { ready: false, errors: [], state: null };

function noteErr(e) {
  const msg = String(e && e.message ? e.message : e);
  window.__ETS.errors.push(msg);
}

function toast(t) {
  const el = $("toast");
  el.textContent = t;
  el.classList.add("on");
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove("on"), 2200);
}

function haversine(a, b) {
  const R = 6371000;
  const p1 = a.lat * Math.PI / 180, p2 = b.lat * Math.PI / 180;
  const dp = (b.lat - a.lat) * Math.PI / 180, dl = (b.lng - a.lng) * Math.PI / 180;
  const s = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}

function fmtDist(m) {
  if (m == null || !isFinite(m)) return "–";
  if (m < 1000) return Math.round(m) + " m";
  const km = m / 1000;
  return km.toLocaleString("tr-TR", { minimumFractionDigits: km < 10 ? 1 : 0, maximumFractionDigits: 1 }) + " km";
}

function fmtKm(m) {
  return (m / 1000).toLocaleString("tr-TR", { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + " km";
}

function pathOfLonLat(lines, close) {
  const p = new Path2D();
  for (const line of lines) {
    line.forEach((c, i) => {
      const q = P(c[0], c[1]);
      i ? p.lineTo(q[0], q[1]) : p.moveTo(q[0], q[1]);
    });
    if (close) p.closePath();
  }
  return p;
}

function geomRings(geom) {
  const polys = geom.type === "Polygon" ? [geom.coordinates] : geom.coordinates;
  return polys.map((poly) => poly.map((ring) => ring.map((c) => P(c[0], c[1]))));
}

function pathOfRings(rings) {
  const p = new Path2D();
  for (const poly of rings) for (const ring of poly) {
    ring.forEach((q, i) => (i ? p.lineTo(q[0], q[1]) : p.moveTo(q[0], q[1])));
    p.closePath();
  }
  return p;
}

function inRing(x, y, ring) {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i], b = ring[j];
    if ((a[1] > y) !== (b[1] > y) && x < (b[0] - a[0]) * (y - a[1]) / ((b[1] - a[1]) || 1e-12) + a[0]) c = !c;
  }
  return c;
}

function regionContains(R, x, y) {
  for (const poly of R.rings) {
    if (inRing(x, y, poly[0]) && !poly.slice(1).some((h) => inRing(x, y, h))) return true;
  }
  return false;
}

function findRegion(list, x, y) {
  for (const R of list) if (regionContains(R, x, y)) return R;
  return null;
}

function decodeCity(a) {
  const pts = [];
  let x = 0, y = 0;
  for (let i = 0; i < a.length; i += 2) {
    x += a[i]; y += a[i + 1];
    pts.push([x / 1e5, y / 1e5]);
  }
  return pts;
}

function cubeRound(q, r) {
  let x = q, z = r, y = -x - z;
  let rx = Math.round(x), ry = Math.round(y), rz = Math.round(z);
  const dx = Math.abs(rx - x), dy = Math.abs(ry - y), dz = Math.abs(rz - z);
  if (dx > dy && dx > dz) rx = -ry - rz;
  else if (dy > dz) ry = -rx - rz;
  else rz = -rx - ry;
  return [rx, rz];
}

function hexAtXY(x, y) {
  const q = (Math.sqrt(3) / 3 * x - 1 / 3 * y) / HEX;
  const r = (2 / 3 * y) / HEX;
  return cubeRound(q, r);
}

function hexId(q, r) { return q + "," + r; }

function hexCenter(q, r) {
  const x = HEX * Math.sqrt(3) * (q + r / 2);
  const y = HEX * 1.5 * r;
  return [x, y];
}

function hexCorners(q, r) {
  const [cx, cy] = hexCenter(q, r);
  const pts = [];
  for (let i = 0; i < 6; i++) {
    const a = Math.PI / 180 * (60 * i - 30);
    pts.push([cx + HEX * Math.cos(a), cy + HEX * Math.sin(a)]);
  }
  return pts;
}

function makeRegion(f, i) {
  const rings = geomRings(f.geometry);
  let area = 0;
  for (const poly of rings) {
    const o = poly[0];
    for (let k = 0; k < o.length - 1; k++) area += o[k][0] * o[k + 1][1] - o[k + 1][0] * o[k][1];
  }
  return {
    id: f.properties.id,
    name: f.properties.name,
    kind: f.properties.kind,
    il: f.properties.il || f.properties.city || "",
    rings,
    path: pathOfRings(rings),
    label: P(f.properties.lx, f.properties.ly),
    area: Math.abs(area / 2),
    color: COLORS[i % COLORS.length]
  };
}

async function load() {
  const [prov, dist, mah, rd, eds, demo] = await Promise.all([
    fetch("provinces.geojson").then((x) => x.json()),
    fetch("districts.geojson").then((x) => x.json()),
    fetch("mahalle.geojson").then((x) => x.json()),
    fetch("roads.json").then((x) => x.json()),
    fetch("eds.json").then((x) => x.json()),
    fetch("demo.json").then((x) => x.json())
  ]);
  provinces = prov.features.map(makeRegion);
  districts = dist.features.map(makeRegion);
  mahalle = mah.features.map(makeRegion);
  regions = [...mahalle, ...districts, ...provinces];
  const cityLines = [];
  const water = [];
  const rivers = [];
  for (const city of rd.cities) {
    for (const cls of city.r) for (const line of cls) cityLines.push(decodeCity(line));
    for (const line of city.w) water.push(decodeCity(line));
    for (const line of city.l) rivers.push(decodeCity(line));
  }
  roads = { cityLines, water, rivers, highways: rd.highways || [] };
  greyRoadPath = pathOfLonLat(cityLines, false);
  waterPath = pathOfLonLat(water, true);
  riverPath = pathOfLonLat(rivers, false);
  highwayPath = pathOfLonLat(roads.highways, false);
  edsPoints = (eds.points || []).map((p) => {
    const [x, y] = P(p.lng, p.lat);
    return { ...p, x, y, custom: false };
  });
  corridors = eds.corridors || [];
  demoPath = (demo.path || []).map(([lon, lat]) => ({ lon, lat, p: P(lon, lat) }));
  const [sx, sy] = P(START.lon, START.lat);
  view.x = sx; view.y = sy;
}

function resize() {
  DPR = Math.min(window.devicePixelRatio || 1, 3);
  W = innerWidth; H = innerHeight;
  cv.width = W * DPR; cv.height = H * DPR;
}
addEventListener("resize", resize);

function rebuildDiscoveredRoads() {
  const p = new Path2D();
  if (!roads) { discoveredRoadPath = p; return; }
  const addLine = (line) => {
    let drawing = false;
    for (let i = 0; i < line.length; i++) {
      const [x, y] = P(line[i][0], line[i][1]);
      const [q, r] = hexAtXY(x, y);
      const on = hexes.has(hexId(q, r));
      if (on) {
        if (!drawing) { p.moveTo(x, y); drawing = true; }
        else p.lineTo(x, y);
      } else drawing = false;
    }
  };
  for (const line of roads.cityLines) addLine(line);
  for (const line of roads.highways) addLine(line);
  discoveredRoadPath = p;
  roadDirty = false;
}

function drawHexes(c, v, w, h) {
  const s = v.s;
  if (HEX * s < 11) return;
  const pad = HEX * 2;
  const minX = v.x - w / 2 / s - pad, maxX = v.x + w / 2 / s + pad;
  const minY = v.y - h / 2 / s - pad, maxY = v.y + h / 2 / s + pad;
  const r0 = Math.floor(minY / (HEX * 1.5)) - 1;
  const r1 = Math.ceil(maxY / (HEX * 1.5)) + 1;
  c.lineWidth = 1.1 / s;
  for (let r = r0; r <= r1; r++) {
    const q0 = Math.floor(minX / (HEX * Math.sqrt(3)) - r / 2) - 1;
    const q1 = Math.ceil(maxX / (HEX * Math.sqrt(3)) - r / 2) + 1;
    for (let q = q0; q <= q1; q++) {
      const id = hexId(q, r);
      const corners = hexCorners(q, r);
      c.beginPath();
      corners.forEach((pt, i) => (i ? c.lineTo(pt[0], pt[1]) : c.moveTo(pt[0], pt[1])));
      c.closePath();
      if (hexes.has(id) && showTrail) {
        c.fillStyle = "rgba(232,163,61,.16)";
        c.fill();
        c.strokeStyle = "rgba(232,163,61,.28)";
      } else {
        c.fillStyle = "rgba(18,20,24,.18)";
        c.fill();
        c.strokeStyle = "rgba(120,124,130,.08)";
      }
      c.stroke();
    }
  }
}

function drawScene(c, w, h, dpr, v, opts = {}) {
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.fillStyle = "#14171b";
  c.fillRect(0, 0, w, h);
  if (!roads) return;
  if (roadDirty) rebuildDiscoveredRoads();
  const s = v.s;
  const T = () => c.setTransform(dpr * s, 0, 0, dpr * s, dpr * (w / 2 - v.x * s), dpr * (h / 2 - v.y * s));
  T();

  for (const R of provinces) {
    const on = unlocked.has(R.id);
    c.globalAlpha = on ? 0.22 : 0.08;
    c.fillStyle = on ? "#c9892e" : "#3a3e44";
    c.fill(R.path, "evenodd");
  }
  c.globalAlpha = 1;
  if (s > 0.004) {
    for (const R of districts) {
      const on = unlocked.has(R.id);
      c.globalAlpha = on ? 0.28 : 0.10;
      c.fillStyle = on ? R.color : "#4a4e54";
      c.fill(R.path, "evenodd");
    }
  }
  if (s > 0.012) {
    for (const R of mahalle) {
      const on = unlocked.has(R.id);
      c.globalAlpha = on ? 0.34 : 0.12;
      c.fillStyle = on ? R.color : "#555960";
      c.fill(R.path, "evenodd");
    }
  }
  c.globalAlpha = 1;

  drawHexes(c, v, w, h);

  if (waterPath) { c.fillStyle = "#1f3a52"; c.fill(waterPath); }
  if (riverPath) { c.strokeStyle = "#2a4f6e"; c.lineWidth = 2 / s; c.stroke(riverPath); }

  c.lineCap = "round"; c.lineJoin = "round";
  if (highwayPath) {
    c.strokeStyle = "#6a6e74";
    c.globalAlpha = 0.7;
    c.lineWidth = Math.max(2.4, 3.2 * Math.min(1.2, s / 0.08)) / s;
    c.stroke(highwayPath);
  }
  if (greyRoadPath && s > 0.008) {
    c.strokeStyle = "#8b8f94";
    c.globalAlpha = 0.55;
    c.lineWidth = Math.max(1.1, 2.2 * Math.min(1.2, s / 0.1)) / s;
    c.stroke(greyRoadPath);
  }
  c.globalAlpha = 1;

  if (showTrail && discoveredRoadPath) {
    c.strokeStyle = "#e8a33d";
    c.shadowColor = "rgba(232,163,61,.55)";
    c.shadowBlur = 8;
    c.lineWidth = Math.max(2.2, 3.6 * Math.min(1.25, s / 0.1)) / s;
    c.stroke(discoveredRoadPath);
    c.shadowBlur = 0;
  }
  if (showTrail && trail.length > 1) {
    c.beginPath();
    trail.forEach((pt, i) => (i ? c.lineTo(pt.x, pt.y) : c.moveTo(pt.x, pt.y)));
    c.strokeStyle = "#ffd27a";
    c.lineWidth = Math.max(3.4, 5.4) / s;
    c.stroke();
  }

  if (showEds) {
    c.lineWidth = 3.2 / s;
    for (const cor of corridors) {
      c.beginPath();
      cor.coords.forEach((ll, i) => {
        const q = P(ll[0], ll[1]);
        i ? c.lineTo(q[0], q[1]) : c.moveTo(q[0], q[1]);
      });
      c.strokeStyle = "rgba(224,80,94,.85)";
      c.stroke();
    }
  }

  c.globalAlpha = 0.9;
  const borderList = s > 0.012 ? mahalle : s > 0.004 ? districts : provinces;
  for (const R of borderList) {
    c.strokeStyle = unlocked.has(R.id) ? "#e8a33d" : "rgba(170,174,180,.35)";
    c.lineWidth = (unlocked.has(R.id) ? 2.2 : 1.2) / s;
    c.stroke(R.path);
  }
  c.globalAlpha = 1;

  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.textAlign = "center"; c.textBaseline = "middle"; c.lineJoin = "round";
  const placed = [];
  const labelSrc = s > 0.012 ? mahalle : s > 0.0035 ? districts : provinces;
  for (const R of [...labelSrc].sort((a, b) => b.area - a.area)) {
    const sx = (R.label[0] - v.x) * s + w / 2, sy = (R.label[1] - v.y) * s + h / 2;
    if (sx < -150 || sx > w + 150 || sy < -40 || sy > h + 40) continue;
    if (sx > w - 150 && sy < 120) continue;
    const span = Math.sqrt(R.area) * s;
    if (span < 34) continue;
    const fs = Math.max(11, Math.min(26, span / 5.5));
    c.font = `700 ${fs}px GTA,"Arial Narrow",sans-serif`;
    const name = R.name;
    const bw = c.measureText(name).width + 6, bh = fs * 1.05 + 2;
    const box = [sx - bw / 2, sy - bh / 2, sx + bw / 2, sy + bh / 2];
    if (placed.some((b) => !(box[2] < b[0] || box[0] > b[2] || box[3] < b[1] || box[1] > b[3]))) continue;
    placed.push(box);
    c.lineWidth = Math.max(3, fs / 4.5);
    c.strokeStyle = "rgba(0,0,0,.9)";
    c.strokeText(name, sx, sy);
    c.fillStyle = unlocked.has(R.id) ? "#ffe7b0" : "#d5d7da";
    c.fillText(name, sx, sy);
  }

  const markers = [];
  if (showEds) markers.push(...edsPoints.filter((p) => p.type === "eds"));
  if (showKp) markers.push(...edsPoints.filter((p) => p.type === "kontrol"));
  markers.push(...customPoints);
  for (const q of markers) {
    if (q.custom && q.type === "eds" && !showEds) continue;
    if (q.custom && q.type === "kontrol" && !showKp) continue;
    const sx = (q.x - v.x) * s + w / 2, sy = (q.y - v.y) * s + h / 2;
    if (sx < -40 || sx > w + 40 || sy < -60 || sy > h + 40) continue;
    if (q.type === "kontrol") drawShield(c, sx, sy, q.limit);
    else drawRadar(c, sx, sy, q.limit);
  }

  if (me) {
    const sx = (me.x - v.x) * s + w / 2, sy = (me.y - v.y) * s + h / 2;
    drawArrow(c, sx, sy, heading);
  }
  if (opts.stamp) {
    c.font = "700 14px GTA,sans-serif";
    c.textAlign = "left";
    c.textBaseline = "alphabetic";
    c.lineWidth = 4; c.strokeStyle = "#000"; c.strokeText(opts.stamp, 14, h - 16);
    c.fillStyle = "#fff"; c.fillText(opts.stamp, 14, h - 16);
  }
}

function drawRadar(c, x, y, limit) {
  c.save();
  c.shadowColor = "rgba(0,0,0,.6)"; c.shadowBlur = 6;
  c.beginPath(); c.arc(x, y - 16, 12, 0, 7);
  c.fillStyle = "#1a1206"; c.fill();
  c.lineWidth = 2.4; c.strokeStyle = "#e8a33d"; c.stroke();
  c.shadowBlur = 0;
  c.fillStyle = "#e8a33d";
  c.beginPath(); c.arc(x, y - 16, 4.2, 0, 7); c.fill();
  c.strokeStyle = "#e8a33d"; c.lineWidth = 1.6;
  c.beginPath(); c.moveTo(x, y - 4); c.lineTo(x, y); c.stroke();
  if (limit) drawLimit(c, x + 14, y - 26, limit);
  c.restore();
}

function drawShield(c, x, y, limit) {
  c.save();
  c.shadowColor = "rgba(0,0,0,.6)"; c.shadowBlur = 6;
  c.beginPath();
  c.moveTo(x, y);
  c.lineTo(x - 11, y - 10);
  c.lineTo(x - 11, y - 24);
  c.lineTo(x, y - 30);
  c.lineTo(x + 11, y - 24);
  c.lineTo(x + 11, y - 10);
  c.closePath();
  c.fillStyle = "#3a1848"; c.fill();
  c.lineWidth = 2.2; c.strokeStyle = "#d83fc8"; c.stroke();
  c.shadowBlur = 0;
  c.fillStyle = "#fff";
  c.font = "700 11px GTA,sans-serif";
  c.textAlign = "center"; c.textBaseline = "middle";
  c.fillText("K", x, y - 18);
  if (limit) drawLimit(c, x + 14, y - 30, limit);
  c.restore();
}

function drawLimit(c, x, y, limit) {
  c.beginPath(); c.arc(x, y, 9, 0, 7);
  c.fillStyle = "#fff"; c.fill();
  c.lineWidth = 2; c.strokeStyle = "#c0392b"; c.stroke();
  c.fillStyle = "#111"; c.font = "700 9px GTA,sans-serif";
  c.textAlign = "center"; c.textBaseline = "middle";
  c.fillText(String(limit), x, y + 0.5);
}

function drawArrow(c, x, y, deg) {
  c.save(); c.translate(x, y); c.rotate(deg * Math.PI / 180);
  c.shadowColor = "rgba(0,0,0,.7)"; c.shadowBlur = 6;
  c.beginPath(); c.moveTo(0, -15); c.lineTo(10.5, 12); c.lineTo(0, 6.5); c.lineTo(-10.5, 12); c.closePath();
  c.fillStyle = "#fff"; c.fill(); c.shadowBlur = 0; c.lineWidth = 2; c.strokeStyle = "#111"; c.stroke();
  c.restore();
}

let last = 0;
function frame(t) {
  if (me && me.tx != null) {
    const k = Math.min(1, (t - last) / 600);
    me.x += (me.tx - me.x) * Math.max(0.08, k * 0.25);
    me.y += (me.ty - me.y) * Math.max(0.08, k * 0.25);
  }
  let d = ((headTarget - heading + 540) % 360) - 180;
  heading = (heading + d * 0.18 + 360) % 360;
  if (follow && me) { view.x += (me.x - view.x) * 0.15; view.y += (me.y - view.y) * 0.15; }
  last = t;
  if (roads) drawScene(ctx, W, H, DPR, view);
  requestAnimationFrame(frame);
}

function popArea(n) {
  const el = $("area");
  el.classList.remove("on"); void el.offsetWidth;
  el.textContent = n; el.classList.add("on");
  clearTimeout(areaT); areaT = setTimeout(() => el.classList.remove("on"), 4000);
}
let areaT, discT;
function popDiscover(n) {
  $("discoverName").textContent = n;
  const el = $("discover");
  el.classList.remove("on"); void el.offsetWidth;
  el.classList.add("on");
  clearTimeout(discT); discT = setTimeout(() => el.classList.remove("on"), 3200);
}

function currentRegion(x, y) {
  return findRegion(mahalle, x, y) || findRegion(districts, x, y) || findRegion(provinces, x, y);
}

function unlockAt(lon, lat, x, y) {
  const [q, r] = hexAtXY(x, y);
  const neigh = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, -1], [-1, 1]];
  let grew = false;
  for (const [dq, dr] of neigh) {
    const hid = hexId(q + dq, r + dr);
    if (!hexes.has(hid)) { hexes.add(hid); grew = true; }
  }
  if (grew) roadDirty = true;
  const R = currentRegion(x, y);
  if (R && R !== curRegion) {
    curRegion = R;
    popArea(R.name);
  } else if (!R) curRegion = null;
  const chain = [];
  const m = findRegion(mahalle, x, y); if (m) chain.push(m);
  const d = findRegion(districts, x, y); if (d) chain.push(d);
  const p = findRegion(provinces, x, y); if (p) chain.push(p);
  for (const item of chain) {
    if (!unlocked.has(item.id)) {
      unlocked.add(item.id);
      popDiscover(item.name);
      toast("Bölge Keşfedildi");
      break;
    }
  }
  if (lastDiscover) {
    const dist = Math.hypot(x - lastDiscover.x, y - lastDiscover.y);
    if (dist > 4 && dist < 2500) discoveredM += dist;
  }
  lastDiscover = { x, y, lon, lat };
  if (!trail.length || Math.hypot(x - trail[trail.length - 1].x, y - trail[trail.length - 1].y) > 18) {
    trail.push({ lon, lat, x, y });
    if (trail.length > 8000) trail = trail.slice(-6000);
  }
  updateHud();
  scheduleSave();
}

function updateHud() {
  $("spd").innerHTML = (speedKmh == null ? "–" : String(Math.round(speedKmh))) + "<small>KM/S</small>";
  $("statsHud").textContent = fmtKm(discoveredM) + " · " + unlocked.size + " bölge";
}

function nearestAlert(lon, lat) {
  const pos = { lat, lng: lon };
  let best = null;
  const pool = [];
  if (showEds) pool.push(...edsPoints.filter((p) => p.type === "eds"), ...customPoints.filter((p) => p.type === "eds"));
  if (showKp) pool.push(...edsPoints.filter((p) => p.type === "kontrol"), ...customPoints.filter((p) => p.type === "kontrol"));
  for (const p of pool) {
    const dist = haversine(pos, { lat: p.lat, lng: p.lng });
    if (dist <= 1600 && (!best || dist < best.dist)) best = { ...p, dist };
  }
  if (showEds) {
    for (const c of corridors) {
      for (const ll of [c.coords[0], c.coords[c.coords.length - 1]]) {
        const dist = haversine(pos, { lat: ll[1], lng: ll[0] });
        if (dist <= 1600 && (!best || dist < best.dist)) {
          best = { type: "eds", name: c.name, limit: c.limit, dist, lat: ll[1], lng: ll[0] };
        }
      }
    }
  }
  return best;
}

function renderAlert(lon, lat) {
  const a = nearestAlert(lon, lat);
  const el = $("alert");
  if (!a) { el.classList.remove("on", "hot"); el.textContent = ""; return; }
  const kind = a.type === "kontrol" ? "Kontrol noktası" : "EDS";
  const lim = a.limit ? " · " + a.limit + " km/s" : "";
  el.innerHTML = "<b>" + kind + "</b> · " + a.name + "<br>" + fmtDist(a.dist) + lim;
  el.classList.add("on");
  el.classList.toggle("hot", a.dist < 400);
}

function setPos(lon, lat, hd, spd) {
  const [x, y] = P(lon, lat);
  if (!me) {
    me = { x, y, tx: x, ty: y, lon, lat };
    view.x = x; view.y = y;
  } else { me.tx = x; me.ty = y; me.lon = lon; me.lat = lat; }
  if (hd != null && !isNaN(hd) && (spd == null || spd > 1)) { gpsHead = Date.now(); headTarget = hd; }
  if (spd != null && isFinite(spd) && spd >= 0) speedKmh = spd * 3.6;
  else if (lastFix) {
    const dt = (Date.now() - lastFix.t) / 1000;
    if (dt > 0.4) speedKmh = haversine(lastFix, { lat, lng: lon }) / dt * 3.6;
  }
  lastFix = { lat, lng: lon, t: Date.now() };
  unlockAt(lon, lat, x, y);
  renderAlert(lon, lat);
}

function startGeo() {
  if (!("geolocation" in navigator)) { toast("Konum desteklenmiyor"); return; }
  navigator.geolocation.watchPosition(
    (p) => { if (!demoOn) setPos(p.coords.longitude, p.coords.latitude, p.coords.heading, p.coords.speed); },
    (e) => toast(e.code === 1 ? "Konum izni gerekli" : "Konum alınamadı"),
    { enableHighAccuracy: true, maximumAge: 1000, timeout: 20000 }
  );
}

function onOrient(e) {
  if (gpsHead && Date.now() - gpsHead < 4000) return;
  let h = null;
  if (e.webkitCompassHeading != null) h = e.webkitCompassHeading;
  else if (e.absolute && e.alpha != null) h = 360 - e.alpha;
  if (h != null) {
    const so = (screen.orientation && screen.orientation.angle) || window.orientation || 0;
    headTarget = (h + so + 360) % 360;
  }
}
let armed = false;
async function arm() {
  if (armed) return; armed = true;
  try {
    if (typeof DeviceOrientationEvent !== "undefined" && DeviceOrientationEvent.requestPermission) {
      const r = await DeviceOrientationEvent.requestPermission();
      if (r === "granted") addEventListener("deviceorientation", onOrient);
    } else {
      addEventListener("deviceorientationabsolute", onOrient);
      addEventListener("deviceorientation", onOrient);
    }
  } catch (e) {}
  wake();
}
let lock = null;
async function wake() { try { if ("wakeLock" in navigator) lock = await navigator.wakeLock.request("screen"); } catch (e) {} }
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible" && armed) wake(); });

function stopDemo() {
  demoOn = false;
  clearInterval(demoTimer); demoTimer = 0;
  $("demoBadge").classList.remove("on");
  $("demoBtn").classList.remove("on");
  $("demoBtn").textContent = "Demo Sürüş";
}

function startDemo() {
  if (!demoPath.length) return toast("Demo rota yok");
  demoOn = true;
  demoSeg = 0; demoU = 0;
  // EDS uyarısı hızlı görünsün diye Döşemealtı radarına yaklaşarak başla
  let best = 0, bestD = Infinity;
  for (let i = 0; i < demoPath.length; i++) {
    const d = haversine({ lat: demoPath[i].lat, lng: demoPath[i].lon }, { lat: 37.0214, lng: 30.5111 });
    if (d < bestD) { bestD = d; best = i; }
  }
  demoSeg = Math.max(0, best - 28);
  $("demoBadge").classList.add("on");
  $("demoBtn").classList.add("on");
  $("demoBtn").textContent = "Demo Sürüşü Durdur";
  $("msheet").classList.remove("open");
  setFollow(true);
  if (demoPath[demoSeg]) { view.x = demoPath[demoSeg].p[0]; view.y = demoPath[demoSeg].p[1]; }
  const speed = Number(qs.get("speed")) || 90;
  const stepM = 95;
  function step() {
    if (!demoOn || demoPath.length < 2) return;
    let left = stepM;
    while (left > 0 && demoSeg < demoPath.length - 1) {
      const a = demoPath[demoSeg], b = demoPath[demoSeg + 1];
      const L = Math.hypot(b.p[0] - a.p[0], b.p[1] - a.p[1]) || 1;
      const remain = (1 - demoU) * L;
      if (left < remain) { demoU += left / L; left = 0; }
      else { left -= remain; demoSeg++; demoU = 0; }
    }
    if (demoSeg >= demoPath.length - 1) { demoSeg = Math.max(0, best - 28); demoU = 0; }
    const a2 = demoPath[demoSeg], b2 = demoPath[Math.min(demoSeg + 1, demoPath.length - 1)];
    const x = a2.p[0] + (b2.p[0] - a2.p[0]) * demoU;
    const y = a2.p[1] + (b2.p[1] - a2.p[1]) * demoU;
    const hd = (Math.atan2(b2.p[0] - a2.p[0], -(b2.p[1] - a2.p[1])) * 180 / Math.PI + 360) % 360;
    const [lon, lat] = invP(x, y);
    setPos(lon, lat, hd, speed / 3.6);
  }
  step();
  clearInterval(demoTimer);
  demoTimer = setInterval(step, 280);
}

const pts = new Map();
let pinch = null, tapT = 0, press = null;
cv.addEventListener("contextmenu", (e) => e.preventDefault());
cv.addEventListener("gesturestart", (e) => e.preventDefault());
function cancelPress() { if (press) { clearTimeout(press.t); press = null; } }
cv.addEventListener("pointerdown", (e) => {
  arm(); cv.setPointerCapture(e.pointerId); pts.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (pts.size === 2) { cancelPress(); const [a, b] = [...pts.values()]; pinch = { d: Math.hypot(a.x - b.x, a.y - b.y), s: view.s }; }
  if (pts.size === 1) {
    const x = e.clientX, y = e.clientY;
    press = { x, y, t: setTimeout(() => { if (!press) return; press = null; pts.clear(); pinch = null; if (navigator.vibrate) navigator.vibrate(40); longPressAt(x, y); }, 500), at: Date.now(), moved: false };
  }
  const now = Date.now();
  if (pts.size === 1 && now - tapT < 300 && !markerAt(e.clientX, e.clientY)) zoomAt(e.clientX, e.clientY, 1.8);
  tapT = now;
});
cv.addEventListener("pointermove", (e) => {
  const p = pts.get(e.pointerId); if (!p) return;
  const dx = e.clientX - p.x, dy = e.clientY - p.y; p.x = e.clientX; p.y = e.clientY;
  if (press && Math.hypot(e.clientX - press.x, e.clientY - press.y) > 10) { press.moved = true; clearTimeout(press.t); }
  if (pts.size === 2 && pinch) { const [a, b] = [...pts.values()]; const d = Math.hypot(a.x - b.x, a.y - b.y); setScale(pinch.s * d / pinch.d); }
  else if (pts.size === 1 && (Math.abs(dx) + Math.abs(dy) > 0)) { view.x -= dx / view.s; view.y -= dy / view.s; if (Math.abs(dx) + Math.abs(dy) > 2) setFollow(false); }
});
const up = (e) => {
  if (press && e.type === "pointerup" && !press.moved && Date.now() - press.at < 450) {
    const q = markerAt(e.clientX, e.clientY); if (q) openPoint(q);
  }
  cancelPress(); pts.delete(e.pointerId); if (pts.size < 2) pinch = null;
};
cv.addEventListener("pointerup", up); cv.addEventListener("pointercancel", up);
cv.addEventListener("wheel", (e) => { e.preventDefault(); zoomAt(e.clientX, e.clientY, Math.exp(-e.deltaY * 0.002)); }, { passive: false });
function setScale(s) { view.s = Math.max(0.0007, Math.min(1.2, s)); }
function zoomAt(cx, cy, f) {
  const wx = view.x + (cx - W / 2) / view.s, wy = view.y + (cy - H / 2) / view.s;
  setScale(view.s * f);
  if (!follow) { view.x = wx - (cx - W / 2) / view.s; view.y = wy - (cy - H / 2) / view.s; }
}
function setFollow(f) { follow = f; $("me").classList.toggle("show", !f && !!me); }
$("me").onclick = () => { arm(); setFollow(true); };

function allMarkers() {
  const list = [];
  if (showEds) list.push(...edsPoints.filter((p) => p.type === "eds"));
  if (showKp) list.push(...edsPoints.filter((p) => p.type === "kontrol"));
  for (const p of customPoints) {
    if (p.type === "eds" && !showEds) continue;
    if (p.type === "kontrol" && !showKp) continue;
    list.push(p);
  }
  return list;
}
function markerAt(cx, cy) {
  let best = null, bd = 28;
  for (const q of allMarkers()) {
    const sx = (q.x - view.x) * view.s + W / 2, sy = (q.y - view.y) * view.s + H / 2 - 16;
    const d = Math.hypot(cx - sx, cy - sy);
    if (d < bd) { bd = d; best = q; }
  }
  return best;
}
function screenToLonLat(cx, cy) {
  const x = view.x + (cx - W / 2) / view.s, y = view.y + (cy - H / 2) / view.s;
  return invP(x, y);
}
function longPressAt(cx, cy) {
  const ex = markerAt(cx, cy);
  if (ex) return openPoint(ex);
  const [lon, lat] = screenToLonLat(cx, cy);
  chooseType(lon, lat);
}

function chooseType(lon, lat) {
  $("msheet").classList.remove("open");
  const sh = $("sheet");
  sh.innerHTML = `<div class="hd"><span>Nokta ekle</span><button class="sbtn x" id="sc">✕</button></div>
    <p class="stat">Bu konuma ne işaretlensin?</p>
    <div class="srow"><button class="sbtn pri" id="addEds">EDS Noktası</button><button class="sbtn" id="addKp">Kontrol Noktası</button></div>`;
  sh.classList.add("open");
  $("sc").onclick = closeSheet;
  $("addEds").onclick = () => addCustom("eds", lon, lat);
  $("addKp").onclick = () => addCustom("kontrol", lon, lat);
}

const dbOpen = () => new Promise((res, rej) => {
  const q = indexedDB.open("ets-kesif-db", 1);
  q.onupgradeneeded = () => {
    const d = q.result;
    d.createObjectStore("meta", { keyPath: "k" });
    d.createObjectStore("hexes", { keyPath: "id" });
    d.createObjectStore("regions", { keyPath: "id" });
    d.createObjectStore("trail", { keyPath: "id" });
    d.createObjectStore("points", { keyPath: "id" });
    d.createObjectStore("photos", { keyPath: "id" }).createIndex("pin", "pin");
  };
  q.onsuccess = () => res(db = q.result);
  q.onerror = () => rej(q.error);
});
const tx = (st, m = "readonly") => db.transaction(st, m).objectStore(st);
const RQ = (q) => new Promise((r, j) => { q.onsuccess = () => r(q.result); q.onerror = () => j(q.error); });
const all = (st) => RQ(tx(st).getAll());
const put = (st, v) => RQ(tx(st, "readwrite").put(v));
const del = (st, k) => RQ(tx(st, "readwrite").delete(k));
const clearStore = (st) => RQ(tx(st, "readwrite").clear());
const photosOf = (id) => RQ(tx("photos").index("pin").getAll(id));
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

function mkCustom(r, n) {
  const [x, y] = P(r.lng, r.lat);
  return { id: r.id, type: r.type, name: r.name || (r.type === "kontrol" ? "Kontrol noktası" : "EDS noktası"), lat: r.lat, lng: r.lng, limit: r.limit || null, note: r.note || "", created: r.created, x, y, n: n || 0, custom: true, src: "local" };
}

async function loadState() {
  try {
    await dbOpen();
    const meta = await all("meta");
    const m = Object.fromEntries(meta.map((x) => [x.k, x.v]));
    discoveredM = Number(m.discoveredM) || 0;
    hexes = new Set((await all("hexes")).map((x) => x.id));
    unlocked = new Set((await all("regions")).map((x) => x.id));
    const tr = (await all("trail")).sort((a, b) => a.id - b.id);
    trail = tr.map((t) => { const [x, y] = P(t.lon, t.lat); return { lon: t.lon, lat: t.lat, x, y }; });
    const ph = await all("photos"), cnt = {};
    ph.forEach((x) => cnt[x.pin] = (cnt[x.pin] || 0) + 1);
    customPoints = (await all("points")).map((r) => mkCustom(r, cnt[r.id]));
    roadDirty = true;
    updateHud();
  } catch (e) { noteErr(e); toast("Kayıtlar açılamadı"); }
}

function scheduleSave() {
  clearTimeout(persistT);
  persistT = setTimeout(saveState, 1200);
}

async function saveState() {
  if (!db) return;
  try {
    await put("meta", { k: "discoveredM", v: discoveredM });
    const hx = tx("hexes", "readwrite");
    // rewrite hexes/regions/trail compactly
    await clearStore("hexes");
    await clearStore("regions");
    await clearStore("trail");
    for (const id of hexes) await put("hexes", { id });
    for (const id of unlocked) await put("regions", { id });
    let i = 0;
    for (const t of trail) await put("trail", { id: ++i, lon: t.lon, lat: t.lat });
  } catch (e) { noteErr(e); }
}

async function addCustom(type, lon, lat) {
  if (!db) return toast("Kayıt açılamadı");
  const q = mkCustom({ id: uid(), type, lat, lng: lon, note: "", created: Date.now(), limit: null, name: type === "kontrol" ? "Kontrol noktası" : "EDS noktası" }, 0);
  customPoints.push(q);
  try { await put("points", recPoint(q)); } catch (e) { toast("Kaydedilemedi"); }
  openPoint(q);
  toast(type === "kontrol" ? "Kontrol noktası eklendi" : "EDS noktası eklendi");
}
const recPoint = (q) => ({ id: q.id, type: q.type, name: q.name, lat: q.lat, lng: q.lng, limit: q.limit, note: q.note, created: q.created });

let noteT = null;
async function flushNote() {
  if (noteT) { clearTimeout(noteT); noteT = null; }
  const q = customPoints.find((x) => x.id === cur), t = $("note"), lim = $("limit"), nm = $("pname");
  if (!q) return;
  let dirty = false;
  if (t && t.value !== q.note) { q.note = t.value; dirty = true; }
  if (nm && nm.value !== q.name) { q.name = nm.value || q.name; dirty = true; }
  if (lim) {
    const v = lim.value === "" ? null : Number(lim.value);
    if (v !== q.limit) { q.limit = isFinite(v) ? v : null; dirty = true; }
  }
  if (dirty) { try { await put("points", recPoint(q)); toast("Kaydedildi"); } catch (e) {} }
}

const urls = [];
async function openPoint(q) {
  if (!q.custom) {
    const sh = $("sheet");
    sh.innerHTML = `<div class="hd"><span>${q.type === "kontrol" ? "Kontrol noktası" : "EDS noktası"}</span><button class="sbtn x" id="sc">✕</button></div>
      <p class="stat">${q.name}${q.limit ? " · " + q.limit + " km/s" : ""}${q.road ? " · " + q.road : ""}</p>
      <div class="srow"><button class="sbtn" id="go">Haritada göster</button></div>`;
    sh.classList.add("open");
    $("sc").onclick = closeSheet;
    $("go").onclick = () => { closeSheet(); setFollow(false); view.x = q.x; view.y = q.y; setScale(0.35); };
    return;
  }
  if (cur && cur !== q.id) await flushNote();
  cur = q.id;
  const ph = db ? await photosOf(q.id) : [];
  q.n = ph.length;
  urls.splice(0).forEach(URL.revokeObjectURL);
  const sh = $("sheet");
  sh.innerHTML = `<div class="hd"><span>${q.type === "kontrol" ? "Kontrol noktası" : "EDS noktası"}</span><button class="sbtn x" id="sc">✕</button></div>
    <input id="pname" type="text" maxlength="80">
    <input id="limit" type="number" inputmode="numeric" placeholder="Hız limiti (isteğe bağlı)">
    <div class="grid">${ph.map((x) => { const u = URL.createObjectURL(x.blob); urls.push(u); return `<div><img src="${u}" data-u="${u}"><button data-d="${x.id}">✕</button></div>`; }).join("") || '<p class="empty">Henüz fotoğraf yok</p>'}</div>
    <div class="srow"><button class="sbtn pri" id="bc">Kamera</button><button class="sbtn" id="bg">Galeri</button></div>
    <textarea id="note" rows="2" placeholder="Not ekle (isteğe bağlı)"></textarea>
    <div class="srow"><button class="sbtn" id="go">Haritada göster</button><button class="sbtn dang" id="dp">Sil</button></div>`;
  $("pname").value = q.name;
  $("limit").value = q.limit || "";
  $("note").value = q.note;
  sh.classList.add("open");
  setFollow(false); view.x = q.x; view.y = q.y + H * 0.22 / view.s;
  $("sc").onclick = closeSheet;
  $("bc").onclick = () => $("cam").click();
  $("bg").onclick = () => $("gal").click();
  $("note").oninput = $("limit").oninput = $("pname").oninput = () => { clearTimeout(noteT); noteT = setTimeout(flushNote, 500); };
  $("note").onblur = $("limit").onblur = $("pname").onblur = flushNote;
  $("go").onclick = async () => { await flushNote(); closeSheet(); setFollow(false); view.x = q.x; view.y = q.y; setScale(0.5); };
  $("dp").onclick = async () => {
    if (!confirm("Bu nokta silinsin mi?")) return;
    clearTimeout(noteT); noteT = null;
    for (const x of await photosOf(q.id)) await del("photos", x.id);
    await del("points", q.id);
    customPoints = customPoints.filter((x) => x.id !== q.id);
    cur = null; sh.classList.remove("open"); toast("Nokta silindi");
  };
  sh.querySelectorAll("img").forEach((i) => i.onclick = () => { $("lbi").src = i.dataset.u; $("lb").style.display = "flex"; });
  sh.querySelectorAll("[data-d]").forEach((b) => b.onclick = async () => { if (confirm("Fotoğraf silinsin mi?")) { await flushNote(); await del("photos", b.dataset.d); openPoint(q); } });
}
async function closeSheet() { await flushNote(); $("sheet").classList.remove("open"); cur = null; }
$("lb").onclick = () => $("lb").style.display = "none";

function compress(f) {
  return new Promise((r, j) => {
    const img = new Image(), u = URL.createObjectURL(f);
    img.onload = () => {
      const M = 1600, k = Math.min(1, M / Math.max(img.width, img.height)), c = document.createElement("canvas");
      c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
      c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(u); c.toBlob((b) => b ? r(b) : j(), "image/jpeg", 0.8);
    };
    img.onerror = j; img.src = u;
  });
}
async function addFiles(e) {
  const fs = [...e.target.files]; e.target.value = "";
  if (!cur || !fs.length) return;
  const id = cur; await flushNote(); toast("Kaydediliyor…");
  let ok = 0;
  for (const f of fs) {
    try { await put("photos", { id: uid(), pin: id, blob: await compress(f), t: Date.now() }); ok++; }
    catch (x) { toast("Fotoğraf okunamadı"); }
  }
  const q = customPoints.find((x) => x.id === id);
  if (q) await openPoint(q);
  if (ok) toast(ok + " fotoğraf eklendi");
}
$("cam").onchange = addFiles; $("gal").onchange = addFiles;

function syncToggles() {
  $("togEds").classList.toggle("on", showEds);
  $("togKp").classList.toggle("on", showKp);
  $("togTrail").classList.toggle("on", showTrail);
}
$("menu").onclick = async () => {
  await closeSheet();
  $("stats").textContent = fmtKm(discoveredM) + " keşfedildi · " + unlocked.size + " bölge · " + hexes.size + " hücre · " + customPoints.length + " özel nokta";
  syncToggles();
  $("msheet").classList.add("open");
};
$("mclose").onclick = () => $("msheet").classList.remove("open");
$("here").onclick = () => {
  if (!me) return toast("Konum bekleniyor…");
  $("msheet").classList.remove("open");
  chooseType(me.lon, me.lat);
};
$("demoBtn").onclick = () => { if (demoOn) stopDemo(); else startDemo(); };
$("togEds").onclick = () => { showEds = !showEds; syncToggles(); };
$("togKp").onclick = () => { showKp = !showKp; syncToggles(); };
$("togTrail").onclick = () => { showTrail = !showTrail; syncToggles(); };
$("pngBtn").onclick = () => { $("msheet").classList.remove("open"); $("save").click(); };

const b64 = (b) => new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); });
$("exp").onclick = async () => {
  toast("Hazırlanıyor…");
  await saveState();
  const ph = db ? await all("photos") : [];
  const out = {
    app: "ets-kesif", v: 1,
    discoveredM, hexes: [...hexes], regions: [...unlocked],
    trail: trail.map((t) => [t.lon, t.lat]),
    points: customPoints.map(recPoint),
    photos: await Promise.all(ph.map(async (x) => ({ id: x.id, pin: x.pin, t: x.t, data: await b64(x.blob) })))
  };
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(out)], { type: "application/json" }));
  a.download = "ets-kesif-yedek-" + new Date().toISOString().slice(0, 10) + ".json";
  document.body.appendChild(a); a.click(); a.remove();
  toast("Yedek hazır");
};
$("impB").onclick = () => $("imp").click();
$("imp").onchange = async (e) => {
  const f = e.target.files[0]; e.target.value = ""; if (!f) return;
  try {
    const d = JSON.parse(await f.text());
    if (d.app !== "ets-kesif") throw 0;
    discoveredM = Number(d.discoveredM) || 0;
    hexes = new Set(d.hexes || []);
    unlocked = new Set(d.regions || []);
    trail = (d.trail || []).map(([lon, lat]) => { const [x, y] = P(lon, lat); return { lon, lat, x, y }; });
    await saveState();
    for (const r of d.points || []) await put("points", r);
    for (const x of d.photos || []) await put("photos", { id: x.id, pin: x.pin, t: x.t, blob: await (await fetch(x.data)).blob() });
    await loadState();
    roadDirty = true;
    toast("Yedek yüklendi");
    $("msheet").classList.remove("open");
  } catch (x) { toast("Geçersiz yedek dosyası"); }
};
$("resetBtn").onclick = async () => {
  if (!confirm("Keşif kaydı silinsin mi?")) return;
  discoveredM = 0; hexes = new Set(); unlocked = new Set(); trail = []; lastDiscover = null;
  if (db) { await clearStore("hexes"); await clearStore("regions"); await clearStore("trail"); await put("meta", { k: "discoveredM", v: 0 }); }
  roadDirty = true; updateHud(); toast("Keşif sıfırlandı");
};

function makeImage() {
  const dpr = Math.max(2, DPR), oc = document.createElement("canvas");
  oc.width = W * dpr; oc.height = H * dpr;
  const d = new Date(), pad = (n) => String(n).padStart(2, "0");
  const stamp = `KEŞİF${curRegion ? "  •  " + curRegion.name : ""}  •  ${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  drawScene(oc.getContext("2d"), W, H, dpr, view, { stamp });
  const url = oc.toDataURL("image/png");
  const bin = atob(url.split(",")[1]); const arr = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
  const name = `ets-kesif-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.png`;
  return { blob: new Blob([arr], { type: "image/png" }), name, url };
}
$("save").onclick = async () => {
  arm();
  const { blob, name, url } = makeImage();
  window.__lastImage = { size: blob.size, name, url };
  const file = new File([blob], name, { type: "image/png" });
  if (navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: "Keşif haritam" }); toast("Kaydedildi"); return; }
    catch (e) { if (e.name === "AbortError") return; }
  }
  const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 4000); toast("Görsel indirildi");
};

function publishState() {
  window.__ETS.ready = !!roads;
  window.__ETS.state = () => ({
    ready: !!roads,
    hexes: hexes.size,
    regions: unlocked.size,
    km: discoveredM / 1000,
    custom: customPoints.length,
    eds: edsPoints.filter((p) => p.type === "eds").length,
    kp: edsPoints.filter((p) => p.type === "kontrol").length,
    demo: demoOn,
    alert: $("alert").classList.contains("on"),
    alertText: $("alert").textContent,
    speed: speedKmh,
    image: window.__lastImage ? window.__lastImage.size : 0,
    errors: window.__ETS.errors.slice()
  });
  window.__ETS.startDemo = startDemo;
  window.__ETS.stopDemo = stopDemo;
  window.__ETS.longPressCenter = () => longPressAt(W / 2, H / 2);
  window.__ETS.addEdsHere = () => { if (me) addCustom("eds", me.lon, me.lat); };
  window.__ETS.exportPng = () => makeImage();
  window.__ETS.view = view;
}

resize();
(async () => {
  try {
    await document.fonts.load('700 20px GTA');
    await document.fonts.load('700 20px GTA', "ğşİı");
  } catch (e) {}
  try {
    await load();
    await loadState();
    requestAnimationFrame(frame);
    publishState();
    if (SIMQ) startDemo();
    else startGeo();
    setInterval(publishState, 500);
  } catch (e) {
    noteErr(e);
    toast("Harita yüklenemedi");
    publishState();
  }
})();
if ("serviceWorker" in navigator) addEventListener("load", () => navigator.serviceWorker.register("sw.js").catch(() => {}));
