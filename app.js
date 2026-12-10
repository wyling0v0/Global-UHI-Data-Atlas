
import Globe from "globe.gl";
import * as THREE from "three";

const DS = window.UHI_DATASETS;
const CITIES = window.UHI_CITIES;
const YEAR_MIN = 1940, YEAR_MAX = 2025;

const COL = {LST:[255,122,58], AirT:[46,230,255]};

const DT_CATS = [
  {k:"hour",    label:"≤1 h",  test:h=>h<=1},
  {k:"subday",  label:"Several/day",  test:h=>h>1&&h<24},
  {k:"day",     label:"Daily",     test:h=>h===24},
  {k:"revisit", label:"Revisit (days)", test:h=>h>24&&h<=720},
  {k:"year",    label:"Annual/seasonal",    test:h=>h>720},
];
const DX_STOPS = [30,100,1000,3000,11000,31000];
const SOURCES = {satellite:"Satellite", reanalysis:"Reanalysis", station:"Station", model:"Model/fusion"};
const TIERS = {global:"Global", regional:"Regional", city:"City"};
const STATUS = {
  aligned: {label:"Both types, alignable",   color:[255,255,255]},
  overlap: {label:"Both overlap, resolution mismatch", color:[200,176,255]},
  disjoint:{label:"Both types, years do not overlap", color:[150,120,210]},
  lst:     {label:"LST-UHI only",  color:COL.LST},
  airt:    {label:"AirT-UHI only", color:COL.AirT},
  global:  {label:"Global products only",       color:[92,92,98]},
  none:    {label:"No data",            color:[40,40,44]},
};
const dtCat = h => DT_CATS.find(c => c.test(h)).k;
const fmtDx = m => m >= 1000 ? `${+(m/1000).toFixed(1)} km` : `${m} m`;
const fmtDt = h => h < 1 ? `${Math.round(h*60)} min` : h === 1 ? "hourly" : h < 24 ? `${h}-hourly` :
  h === 24 ? "daily" : h <= 720 ? `${Math.round(h/24)}-day` : "annual/seasonal";
const rgb = (c, a=1) => `rgba(${c[0]},${c[1]},${c[2]},${a})`;

function covers(ds, c) {
  const e = ds.extent;
  switch (e.kind) {
    case "global": return c.lat >= (e.latMin ?? -90) && c.lat <= (e.latMax ?? 90);
    case "bbox": return e.boxes.some(([w,s,E,n]) => c.lon>=w && c.lon<=E && c.lat>=s && c.lat<=n);
    case "countries": return e.list.includes(c.iso);
    case "cities": return e.list.includes(c.id);
  }
  return false;
}
const yearsOf = (ds, c) => ds.cityYears?.[c.id] ?? ds.years;
const dxOf = (ds, c) => ds.dxCityLevel && c.area ? Math.round(Math.sqrt(c.area) * 1000) : ds.cityDx?.[c.id] ?? ds.dx_m;
const isBench = d => d.family === "UHI-Bench";
const PRODUCTS = {uhi:"UHI product", temp:"Raw temperature"};
const prodOf = d => d.product ?? "temp";
const varLabel = d => prodOf(d) === "uhi" ? `${d.type}-UHI` : d.type === "LST" ? "Land surface temperature" : "2 m air temperature";
const prodTag = d => prodOf(d) === "uhi" ? '<span class="ptag uhi">UHI product</span>' : '<span class="ptag">Raw temperature · derive UHI yourself</span>';
const MAP_DS = DS.filter(d => prodOf(d) === "uhi");
const RAW_DS = DS.filter(d => prodOf(d) !== "uhi");
for (const c of CITIES) { c.ds = MAP_DS.filter(d => covers(d, c)); c.rawDs = RAW_DS.filter(d => covers(d, c)); }

const DEFAULTS = () => ({
  types: new Set(["LST","AirT"]), dt: new Set(DT_CATS.map(c=>c.k)), dxIdx: 5,
  y0: YEAR_MIN, y1: YEAR_MAX, src: new Set(Object.keys(SOURCES)), tier: new Set(Object.keys(TIERS)),
  globalInCore: false, pair: "all", off: new Set(),
});
const F = DEFAULTS();
const passes = d => F.types.has(d.type) && F.dt.has(dtCat(d.dt_h)) && d.dx_m <= DX_STOPS[F.dxIdx]
  && F.src.has(d.source) && F.tier.has(d.tier) && !F.off.has(d.id)
  && d.years[1] >= F.y0 && d.years[0] <= F.y1;
const isCore = d => F.globalInCore || d.tier !== "global";

function yearSet(list, c) {
  const s = new Set();
  for (const d of list) {
    const [a, b] = yearsOf(d, c);
    for (let y = Math.max(a, F.y0); y <= Math.min(b, F.y1); y++) s.add(y);
  }
  return s;
}
function pairInfo(l, a, c) {
  const [l0,l1] = yearsOf(l,c), [a0,a1] = yearsOf(a,c);
  const ov = Math.max(0, Math.min(l1,a1,F.y1) - Math.max(l0,a0,F.y0) + 1);
  const lx = dxOf(l, c), ax = dxOf(a, c);
  const rx = Math.max(lx, ax) / Math.min(lx, ax);
  const rt = Math.max(l.dt_h,a.dt_h) / Math.min(l.dt_h,a.dt_h);
  return {l, a, ov, rx, rt, aligned: ov > 0 && rx <= 4 && rt <= 24,
          dx: Math.max(lx, ax), dt: Math.max(l.dt_h,a.dt_h)};
}
function evaluate(c) {
  const act = c.ds.filter(passes), r = {act};
  for (const t of ["LST","AirT"]) {
    const all = act.filter(d => d.type === t), core = all.filter(isCore);
    r[t] = {all, core, shell: yearSet(all, c), coreY: yearSet(core, c)};
  }
  r.overlap = new Set([...r.LST.coreY].filter(y => r.AirT.coreY.has(y)));
  r.pairs = [];
  for (const l of r.LST.core) for (const a of r.AirT.core) r.pairs.push(pairInfo(l, a, c));
  r.pairs.sort((p,q) => (q.aligned-p.aligned) || (q.ov-p.ov) || (p.rx*p.rt - q.rx*q.rt));
  const hasL = r.LST.coreY.size > 0, hasA = r.AirT.coreY.size > 0;
  r.status = hasL && hasA ? (r.overlap.size === 0 ? "disjoint" : r.pairs.some(p=>p.aligned) ? "aligned" : "overlap")
           : hasL ? "lst" : hasA ? "airt"
           : (r.LST.shell.size || r.AirT.shell.size) ? "global" : "none";
  return r;
}
const PAIR = {
  all:    {label:"All",        test:()=>true},
  aligned:{label:"Both alignable", test:s=>s==="aligned"},
  single: {label:"One type only",   test:s=>s==="lst"||s==="airt"},
  global: {label:"Global only",   test:s=>s==="global"},
};

const KM_PER_UNIT = 6371 / 100;
const AREA_EXAG = 2.6;
const T0 = 1970, T1 = YEAR_MAX + 1;
const H_TOTAL = 8;
const tY = y => H_TOTAL * Math.min(1, Math.max(0, (y - T0) / (T1 - T0)));
const AREA = window.UHI_CITY_AREA || {};
const areaVals = Object.values(AREA).filter(v => v > 0).sort((a, b) => a - b);
const AREA_MED = areaVals[areaVals.length >> 1] || 500;
for (const c of CITIES) {
  c.area = AREA[c.id] > 0 ? AREA[c.id] : AREA_MED;
  c.areaMissing = !(AREA[c.id] > 0);
  c.rUnit = Math.max(0.28, Math.sqrt(c.area / Math.PI) / KM_PER_UNIT * AREA_EXAG);
}

const grain = (d, c) => Math.log10((1000 / (c ? dxOf(d, c) : d.dx_m)) ** 2) + Math.log10(8760 / d.dt_h);
const G_MAX = 6;
const RAMP = {
  LST:  [new THREE.Color("#fbdcc6"), new THREE.Color("#ffb07c"), new THREE.Color("#ff7a3a")],
  AirT: [new THREE.Color("#cfeef5"), new THREE.Color("#86e6f5"), new THREE.Color("#2ee6ff")],
};
const gT = g => Math.pow(Math.min(1, Math.max(0, g / G_MAX)), 0.55);
const rampColor = (t, g) => {
  const u = gT(g), [a, m, b] = RAMP[t];
  return u < 0.5 ? a.clone().lerp(m, u / 0.5) : m.clone().lerp(b, (u - 0.5) / 0.5);
};
const alphaOf = g => 0.45 + 0.55 * gT(g);
const rampCss = (t, g) => "#" + rampColor(t, g).getHexString();

let evals = new Map(), selected = null, hovered = null;

const spire = (() => {
  const pts = [new THREE.Vector2(0, 0)];
  for (let i = 0; i <= 24; i++) { const h = i / 24; pts.push(new THREE.Vector2(Math.pow(1 - h, 1.8), h)); }
  return new THREE.LatheGeometry(pts, 32).rotateX(Math.PI / 2);
})();
const disk = new THREE.CircleGeometry(1, 48);
const ring = new THREE.RingGeometry(0.9, 1, 48);
const benchRing = new THREE.RingGeometry(0.62, 1, 48);
const benchGlowRing = new THREE.RingGeometry(0.4, 1.45, 64);
const halo = new THREE.TorusGeometry(1, 0.045, 8, 72, Math.PI * 1.55);
const cyl = new THREE.CylinderGeometry(1, 1, 1, 8, 1).translate(0, 0.5, 0).rotateX(Math.PI / 2);
const INVISIBLE = new THREE.MeshBasicMaterial({transparent: true, opacity: 0, depthWrite: false, colorWrite: false});
const PICK = new THREE.MeshBasicMaterial({transparent: true, opacity: 0, depthWrite: false});
const basic = (color, opacity) => new THREE.MeshBasicMaterial({color, transparent: true, opacity, depthWrite: false});

function part(g, geo, m, r, x = 0) {
  const o = new THREE.Mesh(geo, m); o.position.x = x;
  o.userData = {r, z0: 0, h: 0, tz0: 0, th: 0}; o.scale.set(r, r, 1e-4); g.add(o); return o;
}
function makeCity(c) {
  const g = new THREE.Group(), P = {}, r = c.rUnit;
  P.foot = new THREE.Mesh(disk, basic("#ffffff", 0.2)); P.foot.scale.setScalar(r); P.foot.position.z = 0.40;
  P.ring = new THREE.Mesh(ring, basic("#ffffff", 0.8)); P.ring.scale.setScalar(r); P.ring.position.z = 0.42;
  P.bench = new THREE.Mesh(benchRing, basic("#ffd86b", 0)); P.bench.scale.setScalar(Math.max(r * 1.5, 0.9)); P.bench.position.z = 0.44;
  P.benchGlow = new THREE.Mesh(benchGlowRing, new THREE.MeshBasicMaterial({color: "#ffcf4a", transparent: true, opacity: 0,
                  depthWrite: false, blending: THREE.AdditiveBlending}));
  P.benchGlow.scale.setScalar(Math.max(r * 1.5, 0.9)); P.benchGlow.position.z = 0.46; P.benchGlow.userData = {pulse: 0};
  g.add(P.foot, P.ring, P.bench, P.benchGlow);
  for (const [t, side] of [["LST", -1], ["AirT", 1]]) {
    const x = side * r / 2;
    P[`ghost-${t}`] = part(g, spire, basic(rampColor(t, 0), 0.16), r / 2, x);
    P[`stem-${t}`]  = part(g, cyl, basic(rampColor(t, 3), 0.5), 0.035, x);
    P[`glow-${t}`]  = part(g, spire, new THREE.MeshBasicMaterial({color: rampColor(t, 3), transparent: true, opacity: 0,
                        depthWrite: false, blending: THREE.AdditiveBlending}), r / 2 * 1.8, x);
    P[`solid-${t}`] = part(g, spire, new THREE.MeshLambertMaterial({color: rampColor(t, 3), emissive: rampColor(t, 3).multiplyScalar(0.3),
                        transparent: true}), r / 2, x);
  }
  for (const k of ["haloA", "haloB"]) {
    const o = new THREE.Mesh(halo, new THREE.MeshBasicMaterial({color: "#ffffff", transparent: true, opacity: 0.9}));
    o.scale.setScalar(r * 1.22); o.userData = {z: 0, tz: 0, on: false, spin: k === "haloA" ? 0.012 : -0.009};
    o.visible = false; g.add(o); P[k] = o;
  }
  P.pick = new THREE.Mesh(cyl, PICK); P.pick.scale.set(Math.max(r, 0.8), Math.max(r, 0.8), H_TOTAL); g.add(P.pick);
  g.userData = {parts: P, s: 1};
  return g;
}
const PAIR_RING = {aligned: "#ffffff", overlap: "#c8b0ff", disjoint: "#9670d2", lst: "#f08a55", airt: "#4fb3f0", global: "#6b6b70", none: "#333"};
const span = set => set.size ? [Math.min(...set), Math.max(...set) + 1] : null;
function placeCity(g, c) {
  const p = globe.getCoords(c.lat, c.lon, 0);
  g.position.set(p.x, p.y, p.z);
  g.lookAt(p.x * 2, p.y * 2, p.z * 2);
  const r = evals.get(c.id); if (!r) return;
  const P = g.userData.parts, vis = PAIR[F.pair].test(r.status), both = F.types.size === 2, R0 = c.rUnit;
  const setSpan = (o, sp) => { o.userData.tz0 = sp ? tY(sp[0]) : 0; o.userData.th = sp ? Math.max(0.05, tY(sp[1]) - tY(sp[0])) : 0; };
  for (const [t, side] of [["LST", -1], ["AirT", 1]]) {
    const on = F.types.has(t), v = r[t];
    const coreG = Math.max(0, ...v.core.map(d => grain(d, c))), allG = Math.max(0, ...v.all.map(d => grain(d, c)));
    const rr = both ? R0 / 2 : R0 * 0.62, x = both ? side * R0 / 2 : 0;
    const gh = P[`ghost-${t}`], so = P[`solid-${t}`], st = P[`stem-${t}`], gl = P[`glow-${t}`];
    const coreSpan = on && vis ? span(v.shell) : null;
    setSpan(gh, on && !vis ? span(v.shell) : null);
    setSpan(so, coreSpan); setSpan(gl, coreSpan);
    st.userData.tz0 = 0; st.userData.th = coreSpan && tY(coreSpan[0]) > 0.1 ? tY(coreSpan[0]) : 0;
    gh.userData.r = so.userData.r = rr; gl.userData.r = rr * 1.8;
    gh.position.x = so.position.x = st.position.x = gl.position.x = x;
    gh.material.color.copy(rampColor(t, allG)); gh.material.opacity = 0.07;
    const col = rampColor(t, allG);
    const u = gT(allG);
    so.material.color.copy(col); so.material.emissive.copy(col).multiplyScalar(0.4 + 0.6 * u);
    so.material.opacity = alphaOf(allG); so.material.depthWrite = so.material.opacity > 0.9;
    gl.material.color.copy(col); gl.material.opacity = 0.55 * u * u * u;
    st.material.color.copy(col); st.material.opacity = 0.25 + 0.4 * u;
  }
  const ov = vis && both && r.status === "aligned" ? span(r.overlap) : null;
  P.haloA.userData.on = P.haloB.userData.on = !!ov;
  if (ov) { P.haloA.userData.tz = tY(ov[0]); P.haloB.userData.tz = tY(ov[1]); }
  P.ring.material.color.set(PAIR_RING[r.status]);
  P.ring.material.opacity = vis ? (r.status === "global" || r.status === "none" ? 0.35 : 0.9) : 0.15;
  P.foot.material.opacity = vis ? 0.2 : 0.05;
  const bench = c.ds.some(d => isBench(d) && !F.off.has(d.id));
  P.bench.material.opacity = bench ? (vis ? 1 : 0.4) : 0;
  P.bench.visible = bench;
  P.benchGlow.userData.pulse = bench ? (vis ? 0.45 : 0.12) : 0; P.benchGlow.visible = bench;
}

const groups = new Set();
let viewScale = 1;
function frame() {
  const cam = globe.camera(), tgt = ctl.target;
  const dist = cam.position.distanceTo(tgt) - (tgt.lengthSq() < 1 ? 100 : 0);
  viewScale = Math.min(1, Math.max(0.45, 0.45 + 0.55 * (dist / 100) / 2.0));
  for (const g of groups) {
    g.scale.setScalar(viewScale);
    for (const o of g.children) {
      const u = o.userData;
      if (u.th !== undefined) {
        u.h += (u.th - u.h) * 0.1; u.z0 += (u.tz0 - u.z0) * 0.1;
        o.position.z = u.z0; o.scale.set(u.r, u.r, Math.max(u.h, 1e-4)); o.visible = u.h > 0.03;
      } else if (u.pulse !== undefined) {
        o.material.opacity = u.pulse * (0.7 + 0.3 * Math.sin(performance.now() / 650));
      } else if (u.spin !== undefined) {
        u.z += (u.tz - u.z) * 0.1; o.position.z = u.z; o.rotation.z += u.spin;
        o.material.opacity += ((u.on ? 0.9 : 0) - o.material.opacity) * 0.12; o.visible = o.material.opacity > 0.02;
      }
    }
  }
  camTween?.();
  requestAnimationFrame(frame);
}

let viewMode = "globe", camTween = null;
const easeInOut = t => t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
function tweenCamera(toPos, toTarget, ms = 2200, done) {
  const cam = globe.camera(), fromPos = cam.position.clone(), fromTgt = ctl.target.clone(), t0 = performance.now();
  camTween = () => {
    const k = easeInOut(Math.min(1, (performance.now() - t0) / ms));
    cam.position.lerpVectors(fromPos, toPos, k);
    ctl.target.lerpVectors(fromTgt, toTarget, k);
    ctl.update();
    if (k >= 1) { camTween = null; done?.(); }
  };
}
const V = (o) => new THREE.Vector3(o.x, o.y, o.z);
const atOrigin = () => ctl.target.lengthSq() < 1;
function tiltPose(lat, lng, dist, tilt) {
  const p = V(globe.getCoords(lat, lng, 0)), n = p.clone().normalize();
  let north = new THREE.Vector3(0, 1, 0).sub(n.clone().multiplyScalar(n.y));
  if (north.lengthSq() < 1e-4) north.set(0, 0, 1);
  north.normalize();
  const th = tilt * Math.PI / 180;
  return {pos: p.clone().add(n.multiplyScalar(dist * Math.cos(th))).sub(north.multiplyScalar(dist * Math.sin(th))), target: p};
}
function tiltTo(lat, lng, dist = 34, tilt = 62) {
  stopSpin();
  const dive = () => {
    const {pos, target} = tiltPose(lat, lng, dist, tilt);
    ctl.minDistance = 4; ctl.maxDistance = 400;
    tweenCamera(pos, target, 1800);
  };
  const viaGlobe = () => { globe.pointOfView({lat, lng, altitude: 1.1}, 1500); setTimeout(dive, 1550); };
  if (atOrigin()) viaGlobe();
  else { const pov = globe.pointOfView(); globeTo(pov.lat, pov.lng, 1.1, viaGlobe, 900); }
}
function globeTo(lat, lng, altitude, done, ms = 2200) {
  stopSpin();
  if (atOrigin()) { globe.pointOfView({lat, lng, altitude}, ms); if (done) setTimeout(done, ms + 50); return; }
  const pos = V(globe.getCoords(lat, lng, altitude));
  tweenCamera(pos, new THREE.Vector3(0, 0, 0), ms, () => { ctl.target.set(0, 0, 0); ctl.minDistance = 101; done?.(); });
}
function setView(mode) {
  viewMode = mode;
  const pov = globe.pointOfView(), focus = selected ? {lat: selected.lat, lng: selected.lon} : {lat: pov.lat, lng: pov.lng};
  if (mode === "tilt") tiltTo(focus.lat, focus.lng, selected ? 34 : 70);
  else globeTo(focus.lat, focus.lng, selected ? 0.9 : 1.8);
  syncBar();
}

const COUNTRY_LABELS = [
  ["China",35,104],["India",22,79],["Russia",61,96],["United States",39,-99],["Canada",58,-102],["Brazil",-10,-52],["Australia",-25,134],
  ["Mexico",23,-102],["Argentina",-35,-65],["Colombia",4,-73],["Peru",-9,-75],["Chile",-30,-71],["Venezuela",7,-66],
  ["Germany",51,10],["France",46.5,2.5],["United Kingdom",54,-2.5],["Spain",40,-4],["Italy",42.8,12.5],["Poland",52,19.5],["Ukraine",49,32],
  ["Sweden",62,16],["Norway",64,12],["Finland",63.5,26],["Türkiye",39,35],["Iran",32.5,54],["Saudi Arabia",24,45],["Egypt",26.5,30],
  ["Algeria",28,2.5],["Libya",27,17],["Nigeria",9.5,8],["Ethiopia",8.5,39.5],["DR Congo",-3,23.5],["South Africa",-29.5,24.5],
  ["Kenya",0.5,38],["Tanzania",-6.5,35],["Angola",-12.5,17.5],["Sudan",15.5,30],["Mali",17.5,-3.5],["Niger",17,9.5],
  ["Kazakhstan",48,67],["Mongolia",46.5,103],["Pakistan",30,70],["Afghanistan",34,66],["Indonesia",-2.5,118],["Thailand",15.5,101],
  ["Vietnam",15.5,107],["Japan",36.5,138.5],["South Korea",36.3,127.8],["Philippines",12.5,122.5],["Myanmar",21,96],["Bangladesh",24,90],
  ["New Zealand",-41.5,172.5],["Iraq",33,43.5],["Romania",45.9,25],["Greece",39.3,22],["Portugal",39.6,-8.2],["Madagascar",-19.5,46.7],
].map(([name, lat, lon]) => ({kind: "country", name, lat, lon}));
const CITY_LABELS = CITIES.map(c => ({kind: "city", city: c, lat: c.lat, lon: c.lon}));
const cardCache = new Map();
const cardOf = c => { if (!cardCache.has(c)) cardCache.set(c, {kind: "card", city: c, lat: c.lat, lon: c.lon}); return cardCache.get(c); };
let altitude = 2.2;
function labelData() {
  const cities = altitude < 0.9 ? CITY_LABELS : altitude < 1.7 ? CITY_LABELS.filter(l => l.city.area > 1300) : [];
  const cards = [selected, hovered].filter((c, i, a) => c && a.indexOf(c) === i).map(cardOf);
  const hide = new Set(cards.map(k => k.city));
  return [...(altitude > 0.45 ? COUNTRY_LABELS : []), ...cities.filter(l => !hide.has(l.city)), ...cards];
}
function labelEl(d) {
  const el = document.createElement("div");
  if (d.kind === "country") { el.className = "lbl-country"; el.textContent = d.name; return el; }
  if (d.kind === "city") { d.el = el; el.className = "lbl-city"; el.textContent = d.city.name; dimLabel(d); return el; }
  const c = d.city, r = evals.get(c.id); el.className = "glabel";
  el.innerHTML = `<b>${c.name}</b><small>${STATUS[r.status].label}</small>
    <span class="yrs"><i style="color:var(--lst)">LST ${r.LST.shell.size} yr</i><i style="color:var(--airt)">AirT ${r.AirT.shell.size} yr</i>${r.overlap.size ? `<i>overlap ${r.overlap.size}</i>` : ""}</span>
    <span class="area">Built-up area ${c.areaMissing ? "n/a" : Math.round(c.area).toLocaleString() + " km²"}</span>`;
  return el;
}

const globe = new Globe(document.getElementById("map"), {animateIn: true})
  .backgroundColor("#000000")
  .globeImageUrl("https://unpkg.com/three-globe/example/img/earth-dark.jpg")
  .bumpImageUrl("https://unpkg.com/three-globe/example/img/earth-topology.png")
  .showAtmosphere(true).atmosphereColor("#4a6fb5").atmosphereAltitude(0.14)
  .showGraticules(false)
  .polygonCapMaterial(() => INVISIBLE).polygonSideMaterial(() => INVISIBLE)
  .polygonStrokeColor(() => "rgba(220,225,235,0.22)").polygonAltitude(0.0015)
  .customLayerData(CITIES)
  .customThreeObject(c => { const g = makeCity(c); groups.add(g); return g; })
  .customThreeObjectUpdate((g, c) => placeCity(g, c))
  .onCustomLayerHover(c => { hovered = c ?? null; decorate(); document.body.style.cursor = hovered ? "pointer" : ""; })
  .onCustomLayerClick(c => { stopSpin(); select(c); if (viewMode === "tilt") focusCity(c); })
  .onGlobeClick(() => closeDetail())
  .htmlElementsData([]).htmlLat("lat").htmlLng("lon").htmlAltitude(0.004)
  .htmlElement(labelEl)
  .htmlElementVisibilityModifier((el, isVisible) => { el.style.opacity = isVisible ? 1 : 0; })
  .onZoom(({altitude: a}) => { if ((a < 0.9) !== (altitude < 0.9) || (a < 1.7) !== (altitude < 1.7) || (a > 0.45) !== (altitude > 0.45)) { altitude = a; decorate(); } else altitude = a; })
  .ringsData([]).ringLat(c => c.lat).ringLng(c => c.lon).ringAltitude(0.003)
  .ringColor(() => t => `rgba(255,255,255,${(1 - t) * 0.8})`).ringMaxRadius(2.4).ringPropagationSpeed(1.5).ringRepeatPeriod(1300);

globe.width(innerWidth).height(innerHeight);
addEventListener("resize", () => globe.width(innerWidth).height(innerHeight));
globe.pointOfView({lat:30, lng:14, altitude:2.2});
const ctl = globe.controls();
ctl.autoRotate = true; ctl.autoRotateSpeed = 0.3;
ctl.addEventListener("start", stopSpin);
function stopSpin() { ctl.autoRotate = false; }
requestAnimationFrame(frame);
{
  const guard = v => {
    if (v.__guarded) return v;
    const orig = v.setScalar.bind(v);
    v.setScalar = s => (viewMode === "tilt" || camTween) ? v : orig(s);
    v.__guarded = true; return v;
  };
  let tgt = guard(ctl.target);
  Object.defineProperty(ctl, "target", {get: () => tgt, set: v => { tgt = guard(v); }, configurable: true});
}

fetch("https://unpkg.com/world-atlas@2/countries-110m.json").then(r => r.json()).then(t => {
  globe.polygonsData(topojson.feature(t, t.objects.countries).features.filter(f => f.properties.name !== "Antarctica"));
});

const dimLabel = l => l.el?.classList.toggle("dim", ["global", "none"].includes(evals.get(l.city.id)?.status));
function recompute() {
  evals = new Map(CITIES.map(c => [c.id, evaluate(c)]));
  CITY_LABELS.forEach(dimLabel);
  render(); renderCount(); syncBar();
  if (selected) showDetail(selected);
}
function render() { globe.customLayerData([...CITIES]); }
function decorate() {
  cardCache.forEach((v, k) => { if (k !== selected && k !== hovered) cardCache.delete(k); });
  globe.htmlElementsData(labelData());
  globe.ringsData(selected ? [selected] : []);
}

function renderCount() {
  const n = {}; for (const k of Object.keys(STATUS)) n[k] = 0;
  for (const r of evals.values()) n[r.status]++;
  const order = ["aligned","overlap","disjoint","lst","airt","global","none"];
  const total = CITIES.length;
  document.getElementById("count").innerHTML = `
    <div class="n">${n.aligned}<span class="of"> / ${total}</span></div>
    <div class="cap">cities have alignable regional or city-level LST-UHI and AirT-UHI data</div>
    <div class="bars">${order.filter(k=>n[k]).map(k =>
      `<i style="flex:${n[k]};background:${rgb(STATUS[k].color, k==="global"||k==="none"?.5:.9)}"></i>`).join("")}</div>
    <div class="lg">${order.filter(k=>n[k]).map(k =>
      `<div>${STATUS[k].label}<span class="dot" style="background:${rgb(STATUS[k].color)}"></span><b>${n[k]}</b></div>`).join("")}</div>`;
}

{
  const rgbaOf = (c, a) => `rgba(${Math.round(c.r * 255)},${Math.round(c.g * 255)},${Math.round(c.b * 255)},${a.toFixed(2)})`;
  const grad = t => `linear-gradient(90deg, ${RAMP[t].map((c, i) => rgbaOf(c, 0.45 + 0.55 * i / 2) + " " + i * 50 + "%").join(", ")})`;
  const Y = y => 70 - (y - 1970) / 56 * 62;
  const sp = (cx, y0, y1, w, fill, op = 1) => {
    const b = Y(y0), t = Y(y1 + 1), h = b - t;
    return `<path d="M${cx - w},${b} C${cx - w * 0.45},${b - h * 0.35} ${cx - w * 0.08},${t + h * 0.35} ${cx},${t} C${cx + w * 0.08},${t + h * 0.35} ${cx + w * 0.45},${b - h * 0.35} ${cx + w},${b} Z" fill="${fill}" opacity="${op}"/>`;
  };
  document.getElementById("key").innerHTML = `
  <svg width="104" height="84" viewBox="0 0 104 84">
    <g font-size="8" fill="#6f6c66" text-anchor="end">
      <text x="14" y="${Y(1970) + 3}">1970</text><text x="14" y="${Y(2000) + 3}">2000</text><text x="14" y="${Y(2025) + 3}">2025</text>
    </g>
    <line x1="18" y1="${Y(1970)}" x2="18" y2="${Y(2025)}" stroke="#4a4944"/>
    <ellipse cx="60" cy="72" rx="30" ry="6" fill="rgba(255,255,255,.12)" stroke="#fff" stroke-width="1"/>
    ${sp(46, 1970, 2025, 13, rampCss("AirT", 0), 0.22)}
    ${sp(46, 2000, 2025, 12, rampCss("LST", 5.5))}
    <line x1="46" y1="${Y(1970)}" x2="46" y2="${Y(2000)}" stroke="${rampCss("LST", 5.5)}" stroke-width="1"/>
    ${sp(74, 1970, 2025, 13, rampCss("AirT", 1.5))}
    <ellipse cx="60" cy="${Y(2015)}" rx="32" ry="4.5" fill="none" stroke="#fff" stroke-width="1.4" stroke-dasharray="44 10"/>
    <ellipse cx="60" cy="${Y(2025)}" rx="24" ry="3.5" fill="none" stroke="#fff" stroke-width="1.4" stroke-dasharray="34 8"/>
  </svg>
  <div class="keytxt">
    <div><b>Disc</b>built-up area of the city</div>
    <div><b>Spires</b><span style="color:var(--lst)">left LST-UHI</span> · <span style="color:var(--airt)">right AirT-UHI</span></div>
    <div><b>Counts</b>ready-made UHI products only</div>
    <div><b>Height</b>past → present (years with data)</div>
    <div><b>White halos</b>first / last year both types align</div>
    <div><b style="color:#ffd86b">Gold ring</b>city covered by UHI-Bench</div>
  </div>`;
  const pct = g => gT(g) * 100;
  const gMaxData = Math.max(...CITIES.flatMap(c => c.ds.map(d => grain(d, c))));
  const TICKS = [[0, "city · monthly"], [Math.log10(0.01) + Math.log10(8760), "10 km · hourly"],
                 [Math.log10(8760), "1 km · hourly"], [G_MAX, "100 m"]];
  document.getElementById("key2").innerHTML = `
    <div class="ramp-row"><b>Colour = spatio-temporal granularity</b><span class="hint">faint = coarser · glowing = finer</span></div>
    <div class="ramp">
      ${["LST", "AirT"].map(t => `<i style="background:${grad(t)};box-shadow:10px 0 14px -6px ${rgbaOf(RAMP[t][2], 0.9)}"></i>`).join("")}
      <div class="ticks">${TICKS.map(([g, t]) => `<span style="left:${pct(g)}%"><em></em>${t}</span>`).join("")}</div>
      <div class="span" style="width:${pct(gMaxData)}%"><span>range of current UHI data</span></div>
    </div>`;
}

{
  const KEY = "uhiAtlas.sideCollapsed", tab = document.getElementById("sideTab");
  const set = v => { document.body.classList.toggle("side-collapsed", v); try { localStorage.setItem(KEY, v ? "1" : "0"); } catch {} };
  try { if (localStorage.getItem(KEY) === "1") set(true); } catch {}
  tab.onclick = () => set(!document.body.classList.contains("side-collapsed"));
}

const GRAIN = {
  all:   {label:"All",           set:()=>{ F.dxIdx=5; F.dt=new Set(DT_CATS.map(c=>c.k)); }},
  km:    {label:"≤ 1 km",        set:()=>{ F.dxIdx=2; F.dt=new Set(DT_CATS.map(c=>c.k)); }},
  hourly:{label:"≤ 1 km · hourly", set:()=>{ F.dxIdx=2; F.dt=new Set(["hour"]); }},
};
const TYPES = {both:{label:"Both", v:["LST","AirT"]}, LST:{label:"LST", v:["LST"]}, AirT:{label:"AirT", v:["AirT"]}};
function seg(id, entries, onPick) {
  const el = document.getElementById(id);
  el.innerHTML = Object.entries(entries).map(([k,e]) => `<button data-k="${k}">${e.label}</button>`).join("");
  el.querySelectorAll("button").forEach(b => b.onclick = () => { onPick(b.dataset.k); buildDrawer(); recompute(); });
}
seg("seg-type", TYPES, k => { F.types = new Set(TYPES[k].v); });
seg("seg-grain", GRAIN, k => GRAIN[k].set());
seg("seg-pair", PAIR, k => { F.pair = k; });
{
  const el = document.getElementById("seg-view");
  el.innerHTML = `<button data-k="globe">Globe</button><button data-k="tilt">Tilted</button>`;
  el.querySelectorAll("button").forEach(b => b.onclick = () => setView(b.dataset.k));
}
function syncBar() {
  const allDt = F.dt.size === DT_CATS.length, onlyHour = F.dt.size === 1 && F.dt.has("hour");
  const g = F.dxIdx===5 && allDt ? "all" : F.dxIdx===2 && allDt ? "km" : F.dxIdx===2 && onlyHour ? "hourly" : null;
  const t = F.types.size === 2 ? "both" : [...F.types][0];
  const mark = (id, k) => document.querySelectorAll(`#${id} button`).forEach(b => b.classList.toggle("on", b.dataset.k === k));
  mark("seg-type", t); mark("seg-grain", g); mark("seg-pair", F.pair); mark("seg-view", viewMode);
}
const more = document.getElementById("more"), drawer = document.getElementById("drawer");
more.onclick = () => { drawer.classList.toggle("open"); more.classList.toggle("on"); };

function buildDrawer() {
  const chips = (key, entries) => `<div class="chips" data-set="${key}">${entries.map(([k,l]) =>
    `<span class="chip ${F[key].has(k)?"on":""}" data-k="${k}">${l}</span>`).join("")}</div>`;
  drawer.innerHTML = `
    <h3>Temporal resolution</h3>${chips("dt", DT_CATS.map(c=>[c.k,c.label]))}
    <h3>Spatial resolution <span class="rv" id="dxv"></span></h3><input type="range" id="dx" min="0" max="5" value="${F.dxIdx}">
    <h3>Years <span class="rv" id="yrv"></span></h3>
    <input type="range" id="y0" min="${YEAR_MIN}" max="${YEAR_MAX}" value="${F.y0}">
    <input type="range" id="y1" min="${YEAR_MIN}" max="${YEAR_MAX}" value="${F.y1}">
    <h3>Source</h3>${chips("src", Object.entries(SOURCES))}
    <h3>Coverage level</h3>${chips("tier", Object.entries(TIERS))}
    <h3>UHI datasets</h3>
    ${[...MAP_DS.filter(isBench), ...MAP_DS.filter(d => !isBench(d))].map(d => `<div class="ds ${F.off.has(d.id)?"off":""} ${isBench(d)?"bench":""}" data-ds="${d.id}">
        <i style="background:${F.off.has(d.id)?"#333":rgb(COL[d.type])}"></i>
        <span>${d.name}${d.verified?"":'<span class="unv">unverified</span>'}</span>
        <span class="m">${d.dxCityLevel ? "city-level" : fmtDx(d.dx_m)} · ${fmtDt(d.dt_h)}</span></div>`).join("")}
    <h3>Additional links · raw temperature data</h3>
    <p class="note" style="margin:0 0 6px">These are temperatures, not UHI, and are not mapped. Derive UHI yourself against an urban–rural reference.</p>
    ${RAW_DS.map(d => `<div class="ds raw"><i style="background:${rgb(COL[d.type], .5)}"></i>
        <span>${d.url ? `<a href="${d.url}" target="_blank" rel="noopener">${d.name} ↗</a>` : d.name}</span>
        <span class="m">${varLabel(d)} · ${fmtDx(d.dx_m)} · ${fmtDt(d.dt_h)}</span></div>`).join("")}
    <p class="note" style="margin-top:14px">Prototype seed catalogue: entries marked “unverified” still need checking against official documentation.</p>`;
  const lbl = () => {
    drawer.querySelector("#dxv").textContent = F.dxIdx === 5 ? "All" : "≤ " + fmtDx(DX_STOPS[F.dxIdx]);
    drawer.querySelector("#yrv").textContent = `${F.y0} – ${F.y1}`;
  }; lbl();
  drawer.querySelectorAll(".chips").forEach(g => g.querySelectorAll(".chip").forEach(ch => ch.onclick = () => {
    const s = F[g.dataset.set], k = ch.dataset.k;
    s.has(k) ? s.delete(k) : s.add(k); ch.classList.toggle("on"); recompute();
  }));
  const dx = drawer.querySelector("#dx"), y0 = drawer.querySelector("#y0"), y1 = drawer.querySelector("#y1");
  dx.oninput = () => { F.dxIdx = +dx.value; lbl(); recompute(); };
  y0.oninput = () => { F.y0 = Math.min(+y0.value, F.y1); y0.value = F.y0; lbl(); recompute(); };
  y1.oninput = () => { F.y1 = Math.max(+y1.value, F.y0); y1.value = F.y1; lbl(); recompute(); };
  drawer.querySelectorAll("[data-ds]").forEach(el => el.onclick = () => {
    const id = el.dataset.ds; F.off.has(id) ? F.off.delete(id) : F.off.add(id); buildDrawer(); recompute(); });
}

const TOUR = {
  "Globe": {lat:28, lng:12, altitude:2.25},
  "Europe": {lat:38, lng:16, altitude:1.25},
  "Africa": {lat:2, lng:18, altitude:1.35},
  "East Asia": {lat:26, lng:116, altitude:1.35},
  "Americas": {lat:8, lng:-76, altitude:1.7},
};
const CITY_TOUR = ["munich","lagos","sao_paulo"];
const tourEl = document.getElementById("tour");
const placeTour = () => { tourEl.style.top = Math.round(document.getElementById("hero").getBoundingClientRect().bottom + 18) + "px"; };
addEventListener("resize", placeTour); document.fonts?.ready.then(placeTour); setTimeout(placeTour, 0);
tourEl.innerHTML = Object.keys(TOUR).map(k => `<a data-r="${k}">${k}</a>`).join("") + `<span class="sep">|</span>` +
  CITY_TOUR.map(id => `<a data-c="${id}">${CITIES.find(c=>c.id===id).name}</a>`).join("") +
  `<span class="sep">|</span><a data-bench="1" class="bench">★ UHI-Bench</a>`;
const BENCH_OFF = MAP_DS.filter(d => !isBench(d)).map(d => d.id);
const benchOnly = () => BENCH_OFF.every(id => F.off.has(id));
function toggleBench() {
  if (benchOnly()) BENCH_OFF.forEach(id => F.off.delete(id)); else BENCH_OFF.forEach(id => F.off.add(id));
  tourEl.querySelector("[data-bench]").classList.toggle("on", benchOnly());
  buildDrawer(); recompute();
}
tourEl.querySelectorAll("a").forEach(a => a.onclick = () => {
  if (a.dataset.bench) return toggleBench();
  tourEl.querySelectorAll("a:not([data-bench])").forEach(x => x.classList.remove("on")); a.classList.add("on");
  if (a.dataset.c) { const c = CITIES.find(x=>x.id===a.dataset.c); select(c); focusCity(c); }
  else { closeDetail(); flyTo(TOUR[a.dataset.r]); }
});
function flyTo(v) { stopSpin(); if (viewMode === "tilt") tiltTo(v.lat, v.lng, 40 + v.altitude * 45); else globeTo(v.lat, v.lng, v.altitude); }
function focusCity(c) { stopSpin(); if (viewMode === "tilt") tiltTo(c.lat, c.lon, 34); else globeTo(c.lat - 10, c.lon + 6, 0.9); }

const detail = document.getElementById("detail");
function select(c) { selected = c; decorate(); showDetail(c); document.body.classList.add("detail-open"); }
function closeDetail() { selected = null; decorate(); document.body.classList.remove("detail-open"); }

function runs(set) {
  const ys = [...set].sort((a,b)=>a-b), out = [];
  for (const y of ys) { const l = out[out.length-1]; if (l && l[1] === y-1) l[1] = y; else out.push([y,y]); }
  return out;
}
function verdict(r) {
  const p = r.pairs[0], L = `<em class="k-lst">LST</em>`, A = `<em class="k-airt">AirT</em>`;
  switch (r.status) {
    case "aligned": return `Both types overlap for <b>${p.ov}</b> years and align at <b>${fmtDx(p.dx)} · ${fmtDt(p.dt)}</b>.`;
    case "overlap": return `Both types overlap for ${r.overlap.size} years, but their resolutions differ too much to pair directly.`;
    case "disjoint": return `${L} and ${A} data both exist, but their years do not overlap.`;
    case "lst": return `Only ${L} has regional or city-level data (${r.LST.coreY.size} years); air temperature relies on global products.`;
    case "airt": return `Only ${A} has regional or city-level data (${r.AirT.coreY.size} years); surface temperature relies on global products.`;
    case "global": return `Covered only by global products; no regional or city-level data.`;
    default: return `No data under the current filters.`;
  }
}
function showDetail(c) {
  const r = evals.get(c.id);
  const tierRank = {city:0, regional:1, global:2};
  const rows = [...c.ds].sort((a,b) => (a.type === b.type ? 0 : a.type === "LST" ? -1 : 1) || tierRank[a.tier]-tierRank[b.tier]);
  const y0 = 1940, y1 = YEAR_MAX + 1;
  const W = 398, L = 150, RH = 24, top = 4, H = top + rows.length*RH + 22;
  const X = y => L + (y - y0) / (y1 - y0) * (W - L - 30);
  let svg = `<svg width="${W}" height="${H}" style="font:11px var(--sans);display:block">`;
  for (const [a,b] of runs(r.overlap))
    svg += `<rect x="${X(a)}" y="0" width="${X(b+1)-X(a)}" height="${H-20}" fill="rgba(255,255,255,.06)"/>`;
  for (let y = 1940; y <= 2020; y += 20)
    svg += `<line x1="${X(y)}" x2="${X(y)}" y1="0" y2="${H-20}" stroke="rgba(255,255,255,.05)"/>
            <text x="${X(y)}" y="${H-6}" fill="#4a4944" text-anchor="middle" font-size="10">${y}</text>`;
  rows.forEach((d, i) => {
    const [a, b] = yearsOf(d, c), y = top + i*RH, on = passes(d), core = on && isCore(d);
    const col = on ? rgb(COL[d.type]) : "rgba(255,255,255,.07)";
    svg += `<text x="0" y="${y+11}" fill="${on ? "#e9e6df" : "#3a3936"}">${d.name.length > 22 ? d.name.slice(0,21)+"…" : d.name}</text>
      <text x="0" y="${y+21}" fill="${isBench(d) ? "#c9a54a" : "#4a4944"}" font-size="9.5">${isBench(d) ? "★ " : ""}${fmtDx(dxOf(d, c))} · ${fmtDt(d.dt_h)}</text>
      <rect x="${X(a)}" y="${y+8}" width="${Math.max(2, X(b+1)-X(a))}" height="5" rx="2.5" fill="${col}"><title>${d.name} ${a}–${b}</title></rect>`;
    const comp = d.cityCompleteness?.[c.id];
    if (comp != null) svg += `<text x="${X(b+1)+5}" y="${y+14}" fill="#8a8780" font-size="9.5">${comp}%</text>`;
  });
  svg += `</svg>`;

  const pairs = r.pairs.slice(0, 3).map(p => {
    const cls = p.aligned ? "ok" : p.ov ? "warn" : "bad";
    const v = !p.ov ? "no overlapping years" : p.aligned ? `pairable at ${fmtDx(p.dx)} · ${fmtDt(p.dt)}` : `resolution gap ×${p.rx.toFixed(0)} / ×${p.rt.toFixed(0)}`;
    return `<div class="pair"><div class="t"><span class="k-lst">${p.l.name}</span> × <span class="k-airt">${p.a.name}</span></div>
      overlap ${p.ov} yr · ${fmtDx(dxOf(p.l, c))} ↔ ${fmtDx(dxOf(p.a, c))} · ${fmtDt(p.l.dt_h)} ↔ ${fmtDt(p.a.dt_h)} · <span class="${cls}">${v}</span>
      <div class="note">Observation time: ${p.l.obs_time} ↔ ${p.a.obs_time}</div></div>`;
  }).join("") || `<p class="note">No LST × AirT dataset pair is available.</p>`;

  const cards = rows.filter(passes).map(d => `<div class="card${isBench(d) ? " bench" : ""}">
      <div class="t"><span style="color:${rgb(COL[d.type])}">●</span> ${d.name}${isBench(d) ? '<span class="btag">★ UHI-Bench</span>' : ""}${d.verified?"":'<span class="unv">unverified</span>'}</div>
      ${varLabel(d)} · ${fmtDx(dxOf(d, c))}${d.dxCityLevel ? " (city-level)" : ""} · ${fmtDt(d.dt_h)} · ${yearsOf(d,c).join("–")} · ${SOURCES[d.source]} · ${TIERS[d.tier]}
      ${d.cityCompleteness?.[c.id] != null ? ` · completeness ${d.cityCompleteness[c.id]}%` : ""}
      ${d.size ? `<br>Size ${d.size}` : ""}${d.note ? `<div class="note">${d.note}</div>` : ""}
      ${d.url ? `<div style="margin-top:3px"><a href="${d.url}" target="_blank" rel="noopener">${isBench(d) ? "Open in UHI-Bench Explorer" : "Data access"} ↗</a></div>` : ""}</div>`).join("");

  detail.innerHTML = `<button class="x" aria-label="Close">×</button>
    <div class="iso">${c.iso} · ${c.lat.toFixed(2)}°, ${c.lon.toFixed(2)}°</div>
    <h2>${c.name}</h2>
    <p class="verdict">${verdict(r)}</p>
    <h4>Coverage timeline</h4>${svg}
    <div class="note" style="margin-top:6px">Coloured = UHI data · grey = filtered out · shaded band = years where regional / city-level data of both types overlap</div>
    <h4>LST × AirT pairing</h4>${pairs}
    <h4>UHI datasets · ${rows.filter(passes).length}</h4>${cards || '<p class="note">No UHI data covers this city under the current filters.</p>'}
    <h4>Additional links · raw temperature data · ${c.rawDs.length}</h4>
    <p class="note" style="margin:-4px 0 6px">Temperatures only, not UHI, and not shown on the map; they can be used to derive UHI.</p>
    ${c.rawDs.map(d => `<div class="rawlink"><span style="color:${rgb(COL[d.type])}">●</span>
      ${d.url ? `<a href="${d.url}" target="_blank" rel="noopener">${d.name} ↗</a>` : d.name}
      <span class="m">${varLabel(d)} · ${fmtDx(d.dx_m)} · ${fmtDt(d.dt_h)} · ${yearsOf(d, c).join("–")}</span></div>`).join("")}`;
  detail.querySelector(".x").onclick = closeDetail;
}
document.addEventListener("keydown", e => { if (e.key === "Escape") closeDetail(); });

buildDrawer(); recompute();

