
// ==UserScript==
// @name         GeoFS Flight Tablet
// @version      1.7
// @description  Cockpit tablet with moving map, flight path, HDG/SPD/ALT, nearby players and airports. Shift+I shows/hides.
// @match        https://www.geo-fs.com/*
// @match        https://geo-fs.com/*
// @grant        none
// ==/UserScript==
(function () {
  'use strict';
  const W = 340, H = 340, trail = [], tiles = new Map();
  let zoom = 10, gearOffset = 0; // feet between the plane's reference point and the ground when parked

  const wait = setInterval(() => {
    if (!window.geofs?.aircraft?.instance?.llaLocation) return;
    clearInterval(wait);
    start();
  }, 1000);

  // Web-map projection: latitude/longitude to pixels at the current zoom
  function project(lat, lon) {
    const n = 256 * 2 ** zoom, r = lat * Math.PI / 180;
    return [(lon + 180) / 360 * n, (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n];
  }
  function nm(a, b, c, d) {
    const k = Math.PI / 180;
    const h = Math.sin((c - a) * k / 2) ** 2 + Math.cos(a * k) * Math.cos(c * k) * Math.sin((d - b) * k / 2) ** 2;
    return 6880 * Math.asin(Math.sqrt(h));
  }
  function tile(x, y) {
    const n = 2 ** zoom;
    if (y < 0 || y >= n) return null;
    const key = `${zoom}/${((x % n) + n) % n}/${y}`;
    if (!tiles.has(key)) {
      const img = new Image();
      img.src = `https://tile.openstreetmap.org/${key}.png`;
      tiles.set(key, img);
      if (tiles.size > 200) tiles.delete(tiles.keys().next().value);
    }
    return tiles.get(key);
  }

  // CSS transform that maps a w × h box onto four screen points (top-left, top-right, bottom-right, bottom-left)
  function matrix(w, h, [[x0, y0], [x1, y1], [x2, y2], [x3, y3]]) {
    const dx1 = x1 - x2, dx2 = x3 - x2, dx3 = x0 - x1 + x2 - x3;
    const dy1 = y1 - y2, dy2 = y3 - y2, dy3 = y0 - y1 + y2 - y3;
    const den = dx1 * dy2 - dx2 * dy1;
    const g = (dx3 * dy2 - dx2 * dy3) / den, i = (dx1 * dy3 - dx3 * dy1) / den;
    return `matrix3d(${[(x1 - x0 + g * x1) / w, (y1 - y0 + g * y1) / w, 0, g / w,
      (x3 - x0 + i * x3) / h, (y3 - y0 + i * y3) / h, 0, i / h, 0, 0, 1, 0, x0, y0, 0, 1].join(',')})`;
  }

  // Live weather from GeoFS's own METAR feed, re-checked every 5 minutes
  const reports = new Map();
  function report(code) {
    let r = reports.get(code);
    if (!r || Date.now() - r.time > 300000) {
      r = { time: Date.now(), raw: r?.raw };
      reports.set(code, r);
      fetch(`https://weather.geo-fs.com/metar.php?icao=${code}`)
        .then(res => res.json())
        .then(data => { r.raw = typeof data?.METAR === 'string' ? data.METAR : ''; })
        .catch(() => { r.failed = true; });
    }
    return r;
  }
  // Cloud groups such as SCT030 or BKN045CB (height is hundreds of feet above the airport)
  function clouds(raw) {
    return [...raw.split(' RMK')[0].matchAll(/\b(FEW|SCT|BKN|OVC|VV)(\d{3})(CB|TCU)?/g)]
      .map(m => ({ cover: m[1], feet: Number(m[2]) * 100, type: m[3] || '' }));
  }

  // Plain-English METAR, plus a severity level: 0 fine, 1 poor, 2 severe
  const WORDS = { MI: 'shallow', BC: 'patches of', PR: 'partial', DR: 'drifting', BL: 'blowing', SH: 'showers of', TS: 'thunderstorm', FZ: 'freezing',
    DZ: 'drizzle', RA: 'rain', SN: 'snow', SG: 'snow grains', PL: 'ice pellets', GR: 'hail', GS: 'small hail', BR: 'mist', FG: 'fog', FU: 'smoke', HZ: 'haze', SQ: 'squalls', FC: 'funnel cloud' };
  const COVER = { FEW: 'few clouds', SCT: 'scattered clouds', BKN: 'mostly cloudy', OVC: 'overcast', VV: 'sky hidden' };
  function decode(raw) {
    const text = raw.split(' RMK')[0].split(/ (TEMPO|BECMG|NOSIG)/)[0], lines = [], layers = clouds(text);
    const w = text.match(/\b(\d{3}|VRB)(\d{2,3})(?:G(\d{2,3}))?(KT|MPS)\b/);
    let speed = 0, vis = 99999;
    if (w) {
      const k = w[4] === 'MPS' ? 1.944 : 1;
      speed = Math.round(Number(w[3] || w[2]) * k);
      lines.push(Number(w[2]) === 0 ? 'Wind: calm' : `Wind: ${w[1] === 'VRB' ? 'variable' : 'from ' + w[1] + '°'} at ${Math.round(w[2] * k)} kt${w[3] ? ', gusting ' + speed : ''}`);
    }
    const km = text.match(/ (\d{4})(?= |$)/), sm = text.match(/ (?:(\d+) )?(\d+)(?:\/(\d+))?SM\b/);
    if (/\bCAVOK\b/.test(text)) lines.push('Visibility: 10 km or more, no significant cloud');
    else if (km) { vis = Number(km[1]); lines.push(`Visibility: ${vis === 9999 ? '10 km or more' : vis + ' m'}`); }
    else if (sm) { const miles = Number(sm[1] || 0) + (sm[3] ? sm[2] / sm[3] : Number(sm[2])); vis = miles * 1609; lines.push(`Visibility: ${miles} miles`); }
    const codes = text.split(' ').filter(t => /^(\+|-|VC)?(MI|BC|PR|DR|BL|SH|TS|FZ|DZ|RA|SN|SG|PL|GR|GS|BR|FG|FU|HZ|SQ|FC)+$/.test(t));
    if (codes.length) lines.push('Weather: ' + codes.map(c => (c[0] === '+' ? 'heavy ' : c[0] === '-' ? 'light ' : c.startsWith('VC') ? 'nearby ' : '') +
      c.replace(/^(\+|-|VC)/, '').match(/../g).map(x => WORDS[x]).join(' ')).join(', '));
    lines.push('Sky: ' + (layers.map(c => `${COVER[c.cover]} at ${c.feet} ft${c.type === 'CB' ? ' (storm clouds)' : ''}`).join(', ') || 'no cloud reported'));
    const t = text.match(/ (M?\d\d)\/(M?\d\d)?/), q = text.match(/\b([QA])(\d{4})\b/);
    if (t) lines.push(`Temperature: ${Number(t[1].replace('M', '-'))} °C`);
    if (q) lines.push(q[1] === 'Q' ? `Pressure: ${Number(q[2])} hPa` : `Altimeter: ${(q[2] / 100).toFixed(2)} inHg`);
    const severe = codes.some(c => /TS|FC|SQ|GR|FZ(RA|DZ)|^\+(SH)?(RA|SN)/.test(c)) || layers.some(c => c.type === 'CB') || speed >= 35 || vis < 800;
    const poor = codes.some(c => /DZ|RA|SN|SG|PL|FG/.test(c)) || vis < 5000 || speed >= 20 || layers.some(c => (c.cover === 'BKN' || c.cover === 'OVC') && c.feet < 1000);
    return { level: severe ? 2 : poor ? 1 : 0, lines };
  }

  // Top-down aircraft silhouettes (right half; mirrored when drawn)
  const SHAPES = {
    airliner: [[0,-13],[2,-9],[2,-3],[13,3],[13,6],[2,3],[2,8],[6,11],[6,13],[0,12]],
    fighter: [[0,-14],[2,-6],[3,0],[10,8],[10,10],[3,9],[3,12],[0,11]],
    light: [[0,-10],[2,-7],[2,-4],[13,-3],[13,1],[2,1],[1,7],[5,8],[5,10],[0,10]],
    heli: [[0,-7],[4,-4],[3,2],[1,4],[1,11],[4,11],[4,13],[0,13]]
  };
  const aircraftName = id => window.geofs.aircraftList?.[id]?.name || '';
  const kind = name => /heli|bell |\bec ?1|\br[24][24]\b/i.test(name) ? 'heli'
    : /\b(f|su|mig|a)-? ?\d{1,3}\b(?!\d)|s-?35|draken|gripen|rafale|typhoon|eurofighter|mirage|alpha ?jet|hornet|falcon|viper/i.test(name) && !/airbus|a3\d\d/i.test(name) ? 'fighter'
    : /cessna|piper|\bcub\b|dr ?\d{3}|robin|extra|pitts|spitfire|p-?38|tbm|glider|sv-?4|pa-?\d|phenom 0/i.test(name) ? 'light' : 'airliner';
  function icon(g, x, y, heading, shape, color) {
    g.save(); g.translate(x, y); g.rotate((Number(heading) || 0) * Math.PI / 180);
    g.beginPath();
    SHAPES[shape].forEach(([a, b]) => g.lineTo(a, b));
    [...SHAPES[shape]].reverse().forEach(([a, b]) => g.lineTo(-a, b));
    g.closePath();
    g.strokeStyle = '#fff'; g.lineWidth = 3; g.stroke(); g.fillStyle = color; g.fill();
    if (shape === 'heli') { g.strokeStyle = color; g.lineWidth = 2; g.beginPath(); g.moveTo(-11, -11); g.lineTo(11, 11); g.moveTo(11, -11); g.lineTo(-11, 11); g.stroke(); }
    g.restore();
  }

  // Real-world rain radar (RainViewer free feed: personal use, zoom 7 at most)
  const radar = { time: 0, path: '', host: '', stamp: 0, failed: false, tiles: new Map() };
  function updateRadar() {
    if (Date.now() - radar.time < 300000) return;
    radar.time = Date.now();
    fetch('https://api.rainviewer.com/public/weather-maps.json').then(r => r.json()).then(d => {
      const last = d.radar.past[d.radar.past.length - 1];
      Object.assign(radar, { host: d.host, path: last.path, stamp: last.time, failed: false });
    }).catch(() => { radar.failed = true; });
  }
  // Each tile is repainted once in cockpit radar colours: green, amber, red, magenta
  function radarTile(z, x, y) {
    const key = `${radar.path}/256/${z}/${x}/${y}/2/0_1.png`;
    let t = radar.tiles.get(key);
    if (t) return t;
    t = { canvas: null, rain: false };
    radar.tiles.set(key, t);
    if (radar.tiles.size > 120) radar.tiles.delete(radar.tiles.keys().next().value);
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = c.height = 256;
        const g = c.getContext('2d');
        g.drawImage(img, 0, 0);
        const data = g.getImageData(0, 0, 256, 256), d = data.data;
        for (let i = 0; i < d.length; i += 4) {
          const [r, gr, b, a] = [d[i], d[i + 1], d[i + 2], d[i + 3]];
          const colour = a < 90 ? null
            : r > 180 && b > 180 ? [214, 90, 230]
            : b > r + 30 ? [40, 200, 70]
            : r > 150 && gr > 90 && b < 130 ? [235, 180, 20]
            : r > 90 && gr < 90 && b < 110 ? [220, 30, 30] : null;
          if (colour) { t.rain = true; }
          if (colour) { [d[i], d[i + 1], d[i + 2]] = colour; d[i + 3] = 255; } else d[i + 3] = 0;
        }
        g.putImageData(data, 0, 0);
        t.canvas = c;
      } catch (e) { radar.failed = true; }
    };
    img.onerror = () => { radar.failed = true; };
    img.src = radar.host + key;
    return t;
  }

  // Cockpit-style arc display, heading up
  function radarPage(g, lat, lon, hdg, v, plan, range) {
    const cx = W / 2, cy = H - 40, R = 260, rad = Math.PI / 180;
    g.save();
    g.fillStyle = '#05070a'; g.fillRect(0, 0, W, H);
    updateRadar();
    let wanted = 0, loaded = 0, rain = false;
    if (radar.path) {
      const z = 7, n = 256 * 2 ** z, r = lat * rad;
      const px = (lon + 180) / 360 * n, py = (1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n;
      const scale = (156543 * Math.cos(r) / 2 ** z) / (range * 1852 / R); // screen pixels per radar pixel
      const reach = R / scale;
      g.save();
      g.beginPath(); g.arc(cx, cy, R, Math.PI, 2 * Math.PI); g.clip();
      g.translate(cx, cy); g.rotate(-hdg * rad); g.scale(scale, scale);
      g.imageSmoothingEnabled = false;
      for (let x = Math.floor((px - reach) / 256); x * 256 < px + reach; x++)
        for (let y = Math.floor((py - reach) / 256); y * 256 < py + reach; y++) {
          const t = radarTile(z, ((x % 128) + 128) % 128, y);
          wanted++;
          if (t.canvas) { loaded++; rain = rain || t.rain; }
          if (t.canvas) g.drawImage(t.canvas, x * 256 - px, y * 256 - py);
        }
      g.restore();
    }
    g.textAlign = 'left'; g.font = '12px monospace'; g.fillStyle = '#4fd8ff';
    g.fillText(!radar.path || loaded < wanted ? `TILES ${loaded}/${wanted}` : rain ? 'ECHOES NEARBY' : 'NO ECHO NEARBY', 8, 16);
    // range rings and compass
    g.strokeStyle = '#fff'; g.lineWidth = 1; g.font = '12px monospace'; g.textAlign = 'center';
    for (let i = 1; i <= 4; i++) {
      g.setLineDash(i < 4 ? [6, 6] : []); g.beginPath(); g.arc(cx, cy, R * i / 4, Math.PI, 2 * Math.PI); g.stroke();
      if (i < 4) { g.fillStyle = '#4fd8ff'; g.fillText(String(range * i / 4), cx - R * i / 4 + 12, cy - 6); }
    }
    g.setLineDash([]);
    for (let deg = 0; deg < 360; deg += 5) {
      const rel = ((deg - hdg + 540) % 360) - 180;
      if (Math.abs(rel) > 45) continue;
      const sin = Math.sin(rel * rad), cos = Math.cos(rel * rad), len = deg % 10 ? 4 : 8;
      g.beginPath(); g.moveTo(cx + sin * R, cy - cos * R); g.lineTo(cx + sin * (R + len), cy - cos * (R + len)); g.stroke();
      if (deg % 30 === 0 || deg % 10 === 0) { g.fillStyle = '#fff'; g.fillText(String(deg / 10), cx + sin * (R + 18), cy - cos * (R + 18) + 4); }
    }
    // flight plan
    const point = w => {
      const north = (w.lat - lat) * 60, east = (w.lon - lon) * 60 * Math.cos(lat * rad), k = R / range;
      return [cx + (east * Math.cos(hdg * rad) - north * Math.sin(hdg * rad)) * k,
        cy - (north * Math.cos(hdg * rad) + east * Math.sin(hdg * rad)) * k];
    };
    g.save(); g.beginPath(); g.arc(cx, cy, R, 0, 2 * Math.PI); g.clip();
    g.strokeStyle = '#3dff6e'; g.lineWidth = 2; g.beginPath(); plan.forEach(w => g.lineTo(...point(w))); g.stroke();
    g.fillStyle = '#3dff6e'; g.textAlign = 'left';
    plan.forEach(w => { const [x, y] = point(w); g.fillRect(x - 3, y - 3, 6, 6); g.fillText(w.name, x + 6, y - 2); });
    g.restore();
    // own aircraft and readouts
    g.strokeStyle = '#ffd400'; g.lineWidth = 3; g.beginPath();
    g.moveTo(cx, cy - 14); g.lineTo(cx, cy + 16); g.moveTo(cx - 18, cy); g.lineTo(cx + 18, cy); g.moveTo(cx - 7, cy + 14); g.lineTo(cx + 7, cy + 14); g.stroke();
    g.textAlign = 'left'; g.fillStyle = '#3dff6e';
    g.fillText(`GS ${Math.round(v.groundSpeedKnt || 0)}`, 8, H - 26);
    g.fillText(`HDG ${String(hdg).padStart(3, '0')}°`, 8, H - 10);
    g.textAlign = 'right'; g.fillStyle = '#4fd8ff';
    g.fillText(`RANGE ${range} NM`, W - 8, H - 26);
    g.fillStyle = radar.failed ? '#ffb000' : '#4fd8ff';
    g.fillText(radar.failed ? 'RADAR FAULT' : radar.stamp ? `WX ${new Date(radar.stamp * 1000).toISOString().slice(11, 16)} UTC` : 'WX LOADING', W - 8, H - 10);
    g.restore();
  }

  // Real-world airport data from OurAirports (public domain), downloaded once when APT is first opened
  const open = { freq: null, rwy: null, state: '' };
  function csv(text) {
    const rows = text.trim().split(/\r?\n/).map(line => [...line.matchAll(/("(?:[^"]|"")*"|[^,]*)(,|$)/g)]
      .map(m => m[1].replace(/^"|"$/g, '').replace(/""/g, '"')));
    const head = rows.shift(), byAirport = new Map();
    for (const row of rows) {
      const o = Object.fromEntries(head.map((h, i) => [h, row[i]]));
      if (!byAirport.has(o.airport_ident)) byAirport.set(o.airport_ident, []);
      byAirport.get(o.airport_ident).push(o);
    }
    return byAirport;
  }
  function loadAirportData() {
    if (open.state === 'loading' || open.state === 'ready') return;
    open.state = 'loading';
    const get = name => fetch(`https://davidmegginson.github.io/ourairports-data/${name}.csv`)
      .then(r => { if (!r.ok) throw new Error(r.status); return r.text(); }).then(csv);
    Promise.all([get('airport-frequencies'), get('runways')])
      .then(([freq, rwy]) => Object.assign(open, { freq, rwy, state: 'ready' }))
      .catch(() => { open.state = 'failed'; });
  }
  function airportText(title, code) {
    const freq = (open.freq.get(code) || []).map(f => `${f.type}  ${Number(f.frequency_mhz).toFixed(3)}`);
    const runways = (open.rwy.get(code) || []).filter(r => r.closed !== '1').map(r =>
      `${r.le_ident}/${r.he_ident}  ${r.length_ft || '?'} ft${r.le_heading_degT ? `  hdg ${Math.round(r.le_heading_degT)}°/${Math.round(r.he_heading_degT)}° true` : ''}`);
    return `${title}: ${code}\nFrequencies:\n${freq.join('\n') || 'none listed'}\nRunways:\n${runways.join('\n') || 'none listed'}`;
  }

  function start() {
    const box = document.createElement('div');
    const edge = [1, 2, 3, 4, 5, 6, 7].map(i => `${i}px ${i}px 0 ${i < 7 ? '#2a2d31' : '#15171a'}`).join(',');
    box.style.cssText = `position:fixed;left:${Math.max(0, innerWidth - W - 60)}px;top:40px;z-index:99999;width:${W}px;padding:12px;background:#08090a;border:2px solid #4b5057;border-radius:22px;box-shadow:${edge},16px 20px 30px #000a;color:#e8f1ff;font:14px system-ui,sans-serif;user-select:none;transform-origin:0 0`;
    box.innerHTML = `
      <div style="position:absolute;left:-22px;top:42%;width:20px;height:90px;background:linear-gradient(90deg,#0c0d0e,#33373c);border-radius:8px 0 0 8px;font:7px system-ui,sans-serif;color:#8fa3b8;writing-mode:vertical-rl;text-align:center">co-pilot: Claude</div>
      <div data-id="bar" style="cursor:move;display:flex;justify-content:space-between;padding:0 6px 6px;font-size:11px;opacity:.8">
        <span data-id="clock"></span><span style="width:8px;height:8px;border-radius:50%;background:#1d2a3a;border:1px solid #456"></span><b>Apexdragon_YT EFB</b></div>
      <div data-id="why" style="color:#ffcf5f;font-size:12px"></div>
      <div style="position:relative">
        <canvas width="${W}" height="${H}" style="display:block;border-radius:4px 4px 0 0"></canvas>
        <div data-id="badge" style="position:absolute;left:8px;top:8px;background:#1d73e8;color:#fff;padding:5px 10px;border-radius:4px;font:bold 12px system-ui,sans-serif"></div>
        <div style="position:absolute;right:8px;top:8px;display:flex;flex-direction:column;gap:4px"><button data-id="in">+</button><button data-id="out">−</button><button data-id="wx">WX</button><button data-id="rdr">RDR</button><button data-id="centre" style="display:none" title="Back to the aircraft">⌖</button></div>
        <div data-id="credit" style="position:absolute;right:4px;bottom:2px;font-size:9px;background:#fffc;color:#222;padding:0 3px">© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener" style="color:#135">OpenStreetMap contributors</a></div>
      </div>
      <div style="background:#141c2e;border-radius:0 0 4px 4px;padding:4px 8px 8px;height:170px;overflow:auto">
        <div data-id="metar" style="display:none;font-size:12px;line-height:1.45;white-space:pre-wrap"></div>
        <div data-id="ap" class="geofs-stopKeyboardPropagation" style="display:none"></div>
        <div data-id="data" style="display:grid;grid-template-columns:repeat(4,1fr);gap:6px;padding:6px 0;text-align:center"></div>
        <div data-id="near" style="border-top:1px solid #2c3b5c;padding-top:6px;min-height:36px;font-size:13px;line-height:1.35"></div>
      </div>
      <div style="display:flex;justify-content:center;flex-wrap:wrap;gap:5px;padding-top:8px">
        <button data-id="s1" title="Cockpit spot 1">1</button><button data-id="s2" title="Cockpit spot 2">2</button><button data-id="free">Free</button>
        <button data-id="size">Size</button><button data-id="adj">Adjust</button><button data-id="lock">Lock</button><button data-id="apt">APT</button><button data-id="apb">AP</button><button data-id="min" title="Collapse">✕</button></div>`;
    document.body.appendChild(box);
    box.querySelectorAll('button').forEach(b => { b.style.cssText = 'background:#1b2735;color:#9fe6ff;border:1px solid #3a6d85;border-radius:8px;padding:3px 9px;cursor:pointer'; });
    const el = id => box.querySelector(`[data-id="${id}"]`);
    const g = box.querySelector('canvas').getContext('2d');
    el('in').onclick = () => { if (rdr) stepRange(-1); else zoom = Math.min(18, zoom + 1); draw(); };
    let wx = false, locked = false, rdr = false, apt = false, radarRange = 40;
    const RANGES = [20, 40, 80, 160];
    const stepRange = d => { radarRange = RANGES[Math.max(0, Math.min(3, RANGES.indexOf(radarRange) + d))]; };
    // Autopilot page: borrows GeoFS's own autopilot bar, and gives it back when the page isn't visible
    let apPage = false, apBar = null;
    const apHome = document.createComment('autopilot bar goes back here');
    const apStyle = document.createElement('style');
    apStyle.textContent = `
      #apex-ap .geofs-autopilot-bar { position: static !important; transform: none !important; display: flex !important; flex-wrap: wrap; justify-content: center; gap: 8px; width: 100% !important; height: auto !important; margin: 0 !important; }
      #apex-ap .geofs-autopilot-controls { display: flex !important; flex-wrap: wrap; justify-content: center; gap: 10px 6px; width: 100%; }
      #apex-ap .geofs-autopilot-control { margin: 0 !important; text-align: center; }
      #apex-ap #pushbackButtonMain { display: none !important; }`;
    document.head.appendChild(apStyle);
    el('ap').id = 'apex-ap';
    function showAP() {
      const wanted = apPage && box.style.display !== 'none' && box.style.visibility !== 'hidden';
      if (wanted && !apBar) {
        apBar = document.querySelector('.geofs-autopilot-bar');
        if (!apBar) { el('ap').textContent = 'GeoFS autopilot bar not found'; return; }
        apBar.before(apHome);
        el('ap').replaceChildren(apBar);
      } else if (!wanted && apBar) {
        apHome.replaceWith(apBar);
        apBar = null;
      }
    }
    el('apb').onclick = () => {
      if (wx) el('wx').onclick();
      if (apt) el('apt').onclick();
      apPage = !apPage;
      el('ap').style.display = apPage ? 'block' : 'none';
      el('data').style.display = apPage ? 'none' : 'grid';
      el('near').style.display = apPage ? 'none' : 'block';
      showAP();
    };
    setInterval(showAP, 200);

    // Drag or swipe the map to look ahead
    let view = null, pan = null;
    const map = box.querySelector('canvas');
    map.style.touchAction = 'none';
    map.style.cursor = 'grab';
    map.onpointerdown = e => {
      if (rdr || wx) return;
      const lla = window.geofs.aircraft.instance.llaLocation;
      pan = { x: e.offsetX, y: e.offsetY, from: view ? project(...view) : project(lla[0], lla[1]) };
      map.setPointerCapture(e.pointerId);
    };
    map.onpointermove = e => {
      if (!pan || Math.hypot(e.offsetX - pan.x, e.offsetY - pan.y) < 4) return;
      const n = 256 * 2 ** zoom, x = pan.from[0] - (e.offsetX - pan.x), y = Math.max(0, Math.min(n, pan.from[1] - (e.offsetY - pan.y)));
      view = [Math.atan(Math.sinh(Math.PI * (1 - 2 * y / n))) * 180 / Math.PI, ((x / n * 360) % 360 + 360) % 360 - 180];
      draw();
    };
    map.onpointerup = map.onpointercancel = () => { pan = null; };
    el('centre').onclick = () => { view = null; draw(); };

    el('apt').onclick = () => {
      if (apPage) el('apb').onclick();
      if (wx) el('wx').onclick();
      apt = !apt;
      if (apt) loadAirportData();
      el('metar').style.display = apt ? 'block' : 'none';
      el('data').style.display = apt ? 'none' : 'grid';
      el('near').style.display = apt ? 'none' : 'block';
      draw();
    };
    el('rdr').onclick = () => {
      if (!rdr && wx) el('wx').onclick();
      rdr = !rdr;
      el('badge').style.display = rdr ? 'none' : 'block';
      el('credit').innerHTML = rdr ? 'Radar: <a href="https://www.rainviewer.com/" target="_blank" rel="noopener" style="color:#135">RainViewer</a>'
        : '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener" style="color:#135">OpenStreetMap contributors</a>';
      draw();
    };
    el('wx').onclick = () => {
      if (!wx && rdr) el('rdr').onclick();
      if (!wx && apt) el('apt').onclick();
      if (!wx && apPage) el('apb').onclick();
      wx = !wx;
      el('metar').style.display = wx ? 'block' : 'none';
      el('data').style.display = wx ? 'none' : 'grid';
      el('near').style.display = wx ? 'none' : 'block';
      draw();
    };
    el('lock').onclick = () => { locked = !locked; el('lock').textContent = locked ? 'Unlock' : 'Lock'; };
    el('out').onclick = () => { if (rdr) stepRange(1); else zoom = Math.max(5, zoom - 1); draw(); };

    let grab = null, mounted = null, scale = 1, home = null;
    const viewer = window.geofs.api.viewer, scene = viewer.scene, C = window.Cesium;
    const store = slot => `apex-efb4-${window.geofs.aircraft.instance.id}-${slot}`;

    // Aircraft attitude. The pitch and roll directions are checked against the camera while flying.
    const SIGNS = [[-1, 1], [1, 1], [-1, -1], [1, -1]].map(([pitch, roll]) => ({ pitch, roll, ref: null, error: 0 }));
    let sign = SIGNS[0];
    function frame(option = sign) {
      const lla = window.geofs.aircraft?.instance?.llaLocation, v = window.geofs.animation?.values;
      if (!lla || !v) return null;
      const rad = d => (Number(d) || 0) * Math.PI / 180;
      return C.Transforms.headingPitchRollToFixedFrame(
        C.Cartesian3.fromDegrees(lla[1], lla[0], lla[2]),
        new C.HeadingPitchRoll(rad(v.heading360 - 90), rad(option.pitch * v.atilt), rad(option.roll * v.aroll)));
    }
    // The pilot's eye stays at one place in the aircraft, so the correct directions keep it still
    function calibrate() {
      const v = window.geofs.animation.values, tilted = Math.abs(v.atilt) + Math.abs(v.aroll);
      for (const o of SIGNS) {
        const eye = C.Matrix4.multiplyByPoint(C.Matrix4.inverse(frame(o), new C.Matrix4()), scene.camera.positionWC, new C.Cartesian3());
        if (!o.ref) { if (tilted < 4) o.ref = eye; }
        else if (tilted > 8) o.error = o.error * 0.98 + Math.hypot(eye.y - o.ref.y, eye.z - o.ref.z) * 0.02;
      }
      const best = SIGNS.reduce((a, b) => (b.error < a.error ? b : a));
      if (best.error < sign.error * 0.6) sign = best;
    }

    function unmount() {
      mounted = null;
      locked = false;
      el('lock').textContent = 'Lock';
      el('why').textContent = '';
      if (home) { box.style.left = home[0]; box.style.top = home[1]; }
      box.style.transform = `scale(${scale})`;
    }

    // Turn the tablet's four screen corners into fixed points inside the cockpit
    function capture() {
      const m = frame();
      if (!m) return null;
      const inverse = C.Matrix4.inverse(m, new C.Matrix4()), canvas = scene.canvas.getBoundingClientRect();
      const r = box.getBoundingClientRect(), cam = scene.camera;
      return [[r.left, r.top], [r.right, r.top], [r.right, r.bottom], [r.left, r.bottom]].map(([x, y]) => {
        const ray = cam.getPickRay(new C.Cartesian2(x - canvas.left, y - canvas.top));
        const distance = 0.7 / C.Cartesian3.dot(ray.direction, cam.directionWC); // 70 cm ahead
        const point = C.Cartesian3.add(ray.origin, C.Cartesian3.multiplyByScalar(ray.direction, distance, new C.Cartesian3()), new C.Cartesian3());
        return C.Matrix4.multiplyByPointAsVector(inverse, C.Cartesian3.subtract(point, cam.positionWC, new C.Cartesian3()), new C.Cartesian3());
      });
    }

    function pin(slot, overwrite) {
      let saved = null;
      try { saved = JSON.parse(localStorage.getItem(store(slot))); } catch (e) {}
      if (!saved || overwrite) {
        if (mounted) return; // press Free first, then move the tablet
        const corners = capture();
        if (!corners) return alert('Could not read the aircraft position.');
        saved = { corners, view: window.geofs.camera?.currentModeName };
        try { localStorage.setItem(store(slot), JSON.stringify(saved)); } catch (e) {}
      }
      if (!mounted) home = [box.style.left, box.style.top];
      mounted = { view: saved.view, corners: saved.corners.map(p => new C.Cartesian3(p.x, p.y, p.z)), aircraft: window.geofs.aircraft.instance.id, slot };
    }

    // Shown while the pinned tablet is outside your view
    const chip = document.createElement('div');
    chip.style.cssText = 'position:fixed;top:50%;z-index:99999;display:none;padding:10px 14px;border-radius:12px;background:#0b0d11dd;border:1px solid #3a6d85;color:#9fe6ff;font:bold 14px system-ui,sans-serif;pointer-events:none';
    document.body.appendChild(chip);

    // Controls to move and turn the pinned tablet
    const pad = document.createElement('div');
    pad.style.cssText = 'position:fixed;right:16px;bottom:90px;z-index:99999;display:none;grid-template-columns:repeat(2,110px);gap:6px;padding:10px;border-radius:14px;background:#0b0d11ee;border:1px solid #3a6d85';
    document.body.appendChild(pad);

    const V = C.Cartesian3;
    function adjust(action) {
      const m = frame();
      if (!mounted || !m) return;
      const inv = C.Matrix4.inverse(m, new C.Matrix4()), cam = scene.camera;
      // Camera directions expressed in the aircraft's frame
      const local = d => V.normalize(C.Matrix4.multiplyByPointAsVector(inv, d, new V()), new V());
      const right = local(cam.rightWC), up = local(cam.upWC), ahead = local(cam.directionWC);
      const c = mounted.corners;
      const mid = V.multiplyByScalar(c.reduce((a, p) => V.add(a, p, a), new V()), 0.25, new V());
      const move = (axis, d) => c.map(p => V.add(p, V.multiplyByScalar(axis, d, new V()), new V()));
      const turn = (axis, deg) => {
        const rot = C.Matrix3.fromQuaternion(C.Quaternion.fromAxisAngle(axis, deg * Math.PI / 180));
        return c.map(p => V.add(mid, C.Matrix3.multiplyByVector(rot, V.subtract(p, mid, new V()), new V()), new V()));
      };
      const face = () => {
        const eye = new V(); // corners are measured from the eye
        const look = V.normalize(V.subtract(mid, eye, new V()), new V());
        const x = V.normalize(V.cross(look, up, new V()), new V()), y = V.cross(x, look, new V());
        const w = V.distance(c[0], c[1]) / 2, h = V.distance(c[0], c[3]) / 2;
        return [[-w, h], [w, h], [w, -h], [-w, -h]].map(([a, b]) =>
          V.add(V.add(mid, V.multiplyByScalar(x, a, new V()), new V()), V.multiplyByScalar(y, b, new V()), new V()));
      };
      mounted.corners = {
        'X left': () => move(right, -0.02), 'X right': () => move(right, 0.02),
        'Y up': () => move(up, 0.02), 'Y down': () => move(up, -0.02),
        'Z closer': () => move(ahead, -0.02), 'Z farther': () => move(ahead, 0.02),
        'Turn left': () => turn(up, -5), 'Turn right': () => turn(up, 5),
        'Tilt up': () => turn(right, 5), 'Tilt down': () => turn(right, -5),
        'Face me': face
      }[action]();
      try { localStorage.setItem(store(mounted.slot), JSON.stringify({ corners: mounted.corners, view: mounted.view })); } catch (e) {}
    }
    ['X left', 'X right', 'Y up', 'Y down', 'Z closer', 'Z farther', 'Turn left', 'Turn right', 'Tilt up', 'Tilt down', 'Face me', 'Done'].forEach(name => {
      const b = document.createElement('button');
      b.textContent = name;
      b.style.cssText = 'background:#1b2735;color:#9fe6ff;border:1px solid #3a6d85;border-radius:8px;padding:7px;cursor:pointer';
      b.onclick = () => { if (name === 'Done') pad.style.display = 'none'; else adjust(name); };
      pad.appendChild(b);
    });
    el('adj').onclick = () => { if (mounted) pad.style.display = 'grid'; };

    // Runs after every frame: stretch the tablet onto the projected corners
    scene.postRender.addEventListener(() => {
      chip.style.display = 'none';
      if (!mounted) pad.style.display = 'none';
      box.style.visibility = 'visible';
      if (!mounted) return;
      if (mounted.aircraft !== window.geofs.aircraft.instance.id) return unmount();
      if (window.geofs.camera?.currentModeName !== mounted.view) { box.style.visibility = 'hidden'; return; } // another view
      if (locked) return; // keep exactly the same place on screen
      if (!frame()) return;
      calibrate();
      const m = frame();
      const toScreen = C.SceneTransforms.worldToWindowCoordinates || C.SceneTransforms.wgs84ToWindowCoordinates;
      const canvas = scene.canvas.getBoundingClientRect(), cam = scene.camera;
      const offsets = mounted.corners.map(p => C.Matrix4.multiplyByPointAsVector(m, p, new C.Cartesian3()));
      const q = offsets.map(o => {
        const s = C.Cartesian3.dot(o, cam.directionWC) > 0.05 && toScreen(scene, C.Cartesian3.add(cam.positionWC, o, new C.Cartesian3()));
        return s ? [s.x + canvas.left, s.y + canvas.top] : null;
      });
      if (!q.every(Boolean) || q.every(([x, y]) => x < 0 || y < 0 || x > innerWidth || y > innerHeight)) {
        const right = C.Cartesian3.dot(offsets[0], cam.rightWC) > 0;
        chip.textContent = right ? 'EFB ▶' : '◀ EFB';
        chip.style.left = right ? 'auto' : '16px';
        chip.style.right = right ? '16px' : 'auto';
        chip.style.display = 'block';
        box.style.visibility = 'hidden';
        return;
      }
      box.style.left = box.style.top = '0px';
      box.style.transform = matrix(box.offsetWidth, box.offsetHeight, q);
    });

    el('s1').onclick = e => pin(1, e.shiftKey);
    el('s2').onclick = e => pin(2, e.shiftKey);
    el('free').onclick = unmount;

    // Small draggable button that the tablet collapses into
    const mini = document.createElement('div');
    mini.textContent = '◉ EFB';
    mini.style.cssText = 'position:fixed;left:16px;top:70px;z-index:99999;display:none;padding:8px 12px;border-radius:16px;background:#0b0d11dd;border:1px solid #3a6d85;color:#5fd8ff;font:bold 13px system-ui,sans-serif;cursor:pointer;user-select:none;touch-action:none';
    document.body.appendChild(mini);
    el('min').onclick = () => { unmount(); box.style.display = 'none'; mini.style.display = 'block'; };
    let press = null, moved = false;
    mini.onpointerdown = e => {
      press = [e.clientX, e.clientY, e.clientX - mini.offsetLeft, e.clientY - mini.offsetTop];
      moved = false;
      mini.setPointerCapture(e.pointerId);
    };
    mini.onpointermove = e => {
      if (!press) return;
      if (Math.hypot(e.clientX - press[0], e.clientY - press[1]) > 4) moved = true;
      if (moved) { mini.style.left = e.clientX - press[2] + 'px'; mini.style.top = e.clientY - press[3] + 'px'; }
    };
    mini.onpointerup = () => {
      press = null;
      if (!moved) { mini.style.display = 'none'; box.style.display = 'block'; }
    };
    addEventListener('keydown', e => {
      if (e.shiftKey && e.code === 'KeyF' && !/INPUT|TEXTAREA/.test(e.target.tagName)) unmount();
    });
    el('size').onclick = () => { if (mounted) return; scale = scale === 1 ? 0.7 : scale === 0.7 ? 0.5 : 1; box.style.transform = `scale(${scale})`; };
    el('bar').onpointerdown = e => {
      if (mounted || e.target.tagName === 'BUTTON') return;
      const r = box.getBoundingClientRect();
      grab = [e.clientX - r.left, e.clientY - r.top];
      el('bar').setPointerCapture(e.pointerId);
    };
    el('bar').onpointermove = e => {
      if (!grab) return;
      box.style.left = e.clientX - grab[0] + 'px';
      box.style.top = e.clientY - grab[1] + 'px';
    };
    el('bar').onpointerup = () => { grab = null; };
    addEventListener('keydown', e => {
      if (e.shiftKey && e.code === 'KeyI' && !/INPUT|TEXTAREA/.test(e.target.tagName))
        box.style.display = box.style.display === 'none' ? 'block' : 'none';
    });

    function label(text, x, y, color) {
      g.font = 'bold 11px sans-serif';
      g.lineWidth = 3; g.strokeStyle = '#fff'; g.strokeText(text, x + 6, y + 4);
      g.fillStyle = color; g.fillText(text, x + 6, y + 4);
      g.beginPath(); g.arc(x, y, 4, 0, 7); g.fill();
    }

    function draw() {
      const lla = window.geofs.aircraft?.instance?.llaLocation;
      if (!lla) return;
      const [lat, lon] = lla, v = window.geofs.animation.values;
      const last = trail[trail.length - 1];
      if (last && nm(lat, lon, last[0], last[1]) > 50) trail.length = 0; // teleported
      if (!last || nm(lat, lon, last[0], last[1]) > 0.25) trail.push([lat, lon]);
      if (trail.length > 40000) trail.shift();

      const mapZoom = zoom;
      if (wx) zoom = 6; // about 100 nm around the aircraft
      const [cx, cy] = view && !wx ? project(...view) : project(lat, lon), left = cx - W / 2, top = cy - H / 2;
      const world = 256 * 2 ** zoom; // wrap round the date line
      const at = (a, b) => { const [x, y] = project(a, b); return [x - Math.round((x - cx) / world) * world - left, y - top]; };
      g.fillStyle = '#cdd8df'; g.fillRect(0, 0, W, H);
      for (let x = Math.floor(left / 256); x * 256 < left + W; x++)
        for (let y = Math.floor(top / 256); y * 256 < top + H; y++) {
          const img = tile(x, y);
          if (img?.complete && img.naturalWidth) g.drawImage(img, x * 256 - left, y * 256 - top);
        }

      // Flight plan from the NAV panel (read only)
      const plan = Object.values(window.geofs.flightPlan?.waypointArray || {})
        .map(w => ({ name: w.ident || 'WPT', lat: Number(w.lat), lon: Number(w.lon) }))
        .filter(w => Number.isFinite(w.lat) && Number.isFinite(w.lon) && w.lat !== 0);
      g.strokeStyle = '#0a9d58'; g.lineWidth = 3; g.setLineDash([8, 5]); g.beginPath();
      plan.forEach(w => g.lineTo(...at(w.lat, w.lon)));
      g.stroke(); g.setLineDash([]);
      if (!wx) plan.forEach(w => label(w.name, ...at(w.lat, w.lon), '#0a7a44'));
      const total = plan.reduce((sum, w, i) => (i ? sum + nm(plan[i - 1].lat, plan[i - 1].lon, w.lat, w.lon) : 0), 0);

      g.strokeStyle = '#d0119b'; g.lineWidth = 3; g.beginPath();
      trail.forEach(p => g.lineTo(...at(...p)));
      g.stroke();

      const all = Object.entries(window.geofs.mainAirportList || {})
        .map(([code, p]) => ({ code, p, d: nm(lat, lon, p[0], p[1]) }))
        .sort((a, b) => a.d - b.d);
      const airports = (view && !wx ? [...all].sort((a, b) => nm(...view, ...a.p) - nm(...view, ...b.p)) : all).slice(0, 25);
      el('centre').style.display = view && !wx && !rdr ? 'block' : 'none';
      const players = Object.values(window.multiplayer?.visibleUsers || {})
        .map(u => ({ name: u.callsign || '?', p: u.lastUpdate?.co, model: aircraftName(u.aircraft ?? u.lastUpdate?.ac) }))
        .filter(u => u.p)
        .map(u => ({ ...u, d: nm(lat, lon, u.p[0], u.p[1]) }))
        .sort((a, b) => a.d - b.d);

      if (!wx) {
        airports.forEach(a => label(a.code, ...at(a.p[0], a.p[1]), '#1f4fb0'));
        players.forEach(u => {
          const [x, y] = at(u.p[0], u.p[1]);
          if (!u.model) return label(u.name, x, y, '#c0392b');
          icon(g, x, y, u.p[3], kind(u.model), '#c0392b');
          g.font = 'bold 11px sans-serif'; g.strokeStyle = '#fff'; g.lineWidth = 3;
          g.strokeText(u.name, x + 15, y + 4); g.fillStyle = '#c0392b'; g.fillText(u.name, x + 15, y + 4);
        });
      } else {
        const pixelsPerNm = 1852 / (156543 * Math.cos(lat * Math.PI / 180) / 2 ** zoom);
        g.strokeStyle = '#1d73e8'; g.lineWidth = 2; g.beginPath(); g.arc(W / 2, H / 2, 100 * pixelsPerNm, 0, 7); g.stroke();
        const stations = []; // spread out, so they cover the whole circle
        for (const a of all) {
          if (a.d > 100 || stations.length >= 20) break;
          if (/^[A-Z]{4}$/.test(a.code) && stations.every(b => nm(a.p[0], a.p[1], b.p[0], b.p[1]) > 25)) stations.push(a);
        }
        const found = stations.map(a => {
          const r = report(a.code), info = r.raw ? decode(r.raw) : null;
          return { ...a, info, failed: r.failed || r.raw === '' };
        });
        found.forEach(a => {
          const [x, y] = at(a.p[0], a.p[1]);
          if (a.info?.level === 2) {
            g.fillStyle = '#e8371d55'; g.strokeStyle = '#e8371d'; g.lineWidth = 3;
            g.beginPath(); g.arc(x, y, 15 * pixelsPerNm, 0, 7); g.fill(); g.stroke();
          }
          label((a.info?.level === 2 ? '⚠ ' : '') + a.code, x, y, a.info ? ['#1c8c3c', '#c98a00', '#c01f0e'][a.info.level] : '#777');
        });
        const severe = found.filter(a => a.info?.level === 2), near = found.find(a => a.info);
        const waiting = found.some(a => !a.info && !a.failed);
        el('metar').textContent = [
          severe.length ? `⚠ SEVERE WEATHER: ${severe.map(a => `${a.code} (${a.d.toFixed(0)} nm)`).join(', ')}` : '',
          near ? `${near.code}, ${near.d.toFixed(0)} nm away\n${near.info.lines.join('\n')}` : waiting ? 'Loading weather…' : 'No weather reports available',
          'Green = fine, yellow = poor, red = severe'
        ].filter(Boolean).join('\n\n');
        el('badge').style.background = severe.length ? '#c01f0e' : '#1d73e8';
        el('badge').textContent = severe.length ? `⚠ SEVERE WEATHER: ${severe.length}` : waiting ? 'CHECKING WEATHER…' : near ? 'NO SEVERE REPORTS' : 'NO WEATHER DATA';
      }

      const hdg = Math.round((v.heading360 + 360) % 360);
      icon(g, ...at(lat, lon), hdg, kind(aircraftName(window.geofs.aircraft.instance.id)), '#111');
      zoom = mapZoom;
      if (rdr) radarPage(g, lat, lon, hdg, v, plan, radarRange);

      if (apt) {
        const icao = all.filter(a => /^[A-Z]{4}$/.test(a.code)), end = plan[plan.length - 1];
        const here = icao[0]?.code;
        const dest = end && icao.find(a => nm(end.lat, end.lon, a.p[0], a.p[1]) < 3)?.code;
        el('metar').textContent = open.state === 'failed' ? 'Airport data could not be loaded. Close and reopen APT to retry.'
          : open.state !== 'ready' ? 'Loading airport data…'
          : [dest && dest !== here ? airportText('DESTINATION', dest) : '', here ? airportText('NEAREST', here) : 'No airport found',
            'Real-world data: may differ from GeoFS'].filter(Boolean).join('\n\n');
      }

      const height = v.altitude - v.groundElevationFeet;
      if (v.groundContact && Number.isFinite(height)) gearOffset = height;
      const agl = Number.isFinite(height) ? Math.max(0, Math.round(height - gearOffset)) + ' ft' : '---';

      el('data').innerHTML = [['HDG', String(hdg).padStart(3, '0') + '°'], ['IAS', Math.round(v.kias) + ' kt'],
        ['ALT (SEA)', Math.round(v.altitude) + ' ft'], ['ABOVE GND', agl], ['GS', Math.round(v.groundSpeedKnt || 0) + ' kt'],
        ['V/S', Math.round(v.verticalSpeed || 0) + ' fpm'], ['PLAYERS', players.length]]
        .map(([k, val]) => `<div><small style="opacity:.6">${k}</small><br><b>${val}</b></div>`).join('');
      const a = airports[0], p = players[0];
      if (!wx) el('badge').style.background = '#1d73e8';
      if (!wx) el('badge').textContent = a ? `NEAREST: ${a.code}  ${a.d.toFixed(1)} nm` : 'NO AIRPORT DATA';
      el('clock').textContent = new Date().toISOString().slice(11, 16) + ' UTC';
      el('near').textContent = (a ? `Nearest airport: ${a.code}, ${a.d.toFixed(1)} nm` : 'No airport data') +
        (p ? ` | Nearest player: ${p.name}, ${p.d.toFixed(1)} nm` : '') +
        (plan.length ? ` | Flight plan: ${plan.length} points, ${total.toFixed(0)} nm` : ' | No flight plan found');
    }
    draw();
    setInterval(draw, 500);
  }
})();
