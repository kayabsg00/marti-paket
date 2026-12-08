'use strict';

(function () {
  var $ = function (id) { return document.getElementById(id); };
  var params = new URLSearchParams(location.search);
  var SIM = params.get('sim') === '1';

  var muted = localStorage.getItem('eds-mute') === '1';
  var model = null;
  var session = null;
  var map = null;
  var userLayer = null;
  var accLayer = null;
  var follow = true;
  var haveView = false;
  var lastPan = 0;
  var lastFix = null;
  var lastResult = null;
  var actx = null;
  var flashTimer = 0;
  var wakeSentinel = null;
  var wantWake = false;
  var geoWatch = null;
  var smoothHeading = null;
  var prevFix = null;
  var gotFix = false;
  var lastFixAt = 0;
  var lastAcc = null;
  var coarseTried = false;
  var coarseInFlight = false;
  var geoTimer = 0;
  var pendingPos = null;
  var lastConsumed = 0;
  var lastGeoCode = null;
  var useHereNext = false;

  var fcData = null;
  var fullModel = null;
  var coverLines = [];
  var activeModel = null;
  var routeState = null;
  var places = { start: GPS_START, end: null };
  var routeLayer = null;
  var edsLayer = null;
  var simBooted = false;
  var searchTimer = 0;
  var searchSeq = 0;
  var ROUTE_KEY = 'eds-route-v2';
  var driving = false;
  var GPS_START = { label: 'Konumum', gps: true };
  var DEFAULT_START = { label: 'Antalya', lat: 36.896902, lng: 30.713283 };
  var DEFAULT_END = { label: 'Denizli', lat: 37.776538, lng: 29.086509 };

  var sim = {
    path: null,
    playing: false,
    along: 0,
    vtime: 0,
    rate: clampNum(params.get('rate'), 10, 1, 40),
    speed: clampNum(params.get('speed'), 120, 40, 150),
    bookmarks: { approach: 1200, inside: 9000 },
    lastFrame: 0,
    raf: 0
  };

  function clampNum(value, fallback, min, max) {
    var n = parseFloat(value);
    if (!isFinite(n)) n = fallback;
    return Math.max(min, Math.min(max, n));
  }

  function fmtDist(m) {
    if (m == null || !isFinite(m)) return '–';
    if (m < 1000) return Math.round(m) + ' m';
    var km = m / 1000;
    var digits = km < 10 ? 1 : 0;
    return km.toLocaleString('tr-TR', { minimumFractionDigits: digits, maximumFractionDigits: digits }) + ' km';
  }

  function fmtKm(km) {
    if (km == null || !isFinite(km)) return '–';
    return km.toLocaleString('tr-TR', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' km';
  }

  function fmtDur(sec) {
    if (sec == null || !isFinite(sec)) return '–';
    var s = Math.max(0, Math.round(sec));
    var m = Math.floor(s / 60);
    var r = s % 60;
    if (m >= 60) {
      var h = Math.floor(m / 60);
      return h + ':' + String(m % 60).padStart(2, '0') + ':' + String(r).padStart(2, '0');
    }
    return m + ':' + String(r).padStart(2, '0');
  }

  function fmtClock(ms) {
    try {
      return new Date(ms).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    } catch (e) {
      return '–';
    }
  }

  function kindLabel(kind) {
    if (kind === 'radar') return 'Sabit radar';
    if (kind === 'egm') return 'EGM koridoru';
    return 'Ortalama hız koridoru';
  }

  function limitLabel(limit) {
    return limit ? ('Limit ' + Math.round(limit) + ' km/h') : 'Limit bilinmiyor';
  }

  function precisionLabel(precision) {
    return precision === 'kesin' ? 'Kesin' : 'Yaklaşık';
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }

  function paintMute() {
    var btn = $('muteBtn');
    btn.textContent = muted ? 'Ses kapalı' : 'Ses açık';
    btn.setAttribute('aria-pressed', muted ? 'true' : 'false');
    btn.classList.toggle('is-muted', muted);
  }

  function paintWake() {
    $('wake').hidden = !wakeSentinel;
  }

  function acquireWake() {
    wantWake = true;
    if (!('wakeLock' in navigator) || wakeSentinel) return;
    navigator.wakeLock.request('screen').then(function (sentinel) {
      wakeSentinel = sentinel;
      sentinel.addEventListener('release', function () {
        wakeSentinel = null;
        paintWake();
      });
      paintWake();
    }).catch(function () { paintWake(); });
  }

  function unlockAudio() {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      if (!actx) actx = new AC();
      if (actx.state === 'suspended') {
        var resumed = actx.resume();
        if (resumed && resumed.catch) resumed.catch(function () {});
      }
    } catch (e) {}
  }

  function beep(count, freq) {
    try {
      unlockAudio();
      if (!actx) return;
      var t = actx.currentTime;
      for (var i = 0; i < count; i++) {
        var osc = actx.createOscillator();
        var gain = actx.createGain();
        osc.type = 'sine';
        osc.frequency.value = freq;
        var start = t + i * 0.2;
        gain.gain.setValueAtTime(0.0001, start);
        gain.gain.exponentialRampToValueAtTime(0.2, start + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.16);
        osc.connect(gain);
        gain.connect(actx.destination);
        osc.start(start);
        osc.stop(start + 0.18);
      }
    } catch (e) { /* autoplay or missing API */ }
  }

  function fireAlert(alert) {
    var near = alert.level === '300m';
    var flash = $('flash');
    flash.hidden = false;
    flash.className = 'flash ' + (near ? 'near' : 'far');
    flash.textContent = (near ? '300 m kaldı' : '1 km kaldı') + ' · ' + alert.name;
    $('live').textContent = flash.textContent;
    clearTimeout(flashTimer);
    flashTimer = setTimeout(function () { flash.hidden = true; }, 3200);
    if (muted) return;
    beep(near ? 3 : 2, near ? 1240 : 880);
    try {
      if (typeof navigator.vibrate === 'function') {
        navigator.vibrate(near ? [280, 70, 280, 70, 280] : [180, 90, 180]);
      }
    } catch (e) { /* iOS Safari has no vibration */ }
  }

  function renderNext(result) {
    $('corCard').hidden = true;
    $('also').hidden = true;
    $('also').replaceChildren();
    document.body.classList.remove('in-corridor');
    $('nextCard').hidden = false;
    if (!result.next) {
      $('nextKicker').textContent = 'EDS';
      $('nextName').textContent = result.nextMode === 'sonraki' ? 'İleride EDS yok' : 'Yakında EDS yok';
      $('nextDist').textContent = '–';
      $('nextMeta').textContent = '';
      $('nextExtra').textContent = '';
      return;
    }
    $('nextKicker').textContent = result.nextMode === 'sonraki' ? 'Sonraki EDS' : 'En yakın EDS';
    $('nextName').textContent = result.next.name;
    $('nextDist').textContent = fmtDist(result.next.dist);
    $('nextMeta').textContent = [
      kindLabel(result.next.kind),
      limitLabel(result.next.limit),
      precisionLabel(result.next.precision)
    ].join(' · ');
    $('nextExtra').textContent = (result.nextCorridors || []).map(function (c) {
      return 'Koridor: ' + c.name + ' · ' + fmtDist(c.dist) + ' · ' + limitLabel(c.limit);
    }).join('\n');
  }

  function routeItem(id) {
    var items = (routeState && routeState.items) || [];
    for (var i = 0; i < items.length; i++) if (items[i].id === id) return items[i];
    return null;
  }

  function spanText(info) {
    if (!info || info.exitAlongM == null) return '';
    return 'Giriş ' + fmtDist(info.alongM) + ' · çıkış ' + fmtDist(info.exitAlongM);
  }

  function renderInside(result) {
    var list = result.insides;
    var primary = list[0];
    var card = $('corCard');
    card.hidden = false;
    $('nextCard').hidden = true;
    document.body.classList.add('in-corridor');
    var ordered = list.slice().sort(function (a, b) {
      if (!!a.over !== !!b.over) return a.over ? -1 : 1;
      return a.remainingKm - b.remainingKm;
    });
    primary = ordered[0];
    list = ordered;
    var known = primary.avgKmh != null && primary.limit;
    card.classList.toggle('over', !!primary.over);
    card.classList.toggle('ok', !!(known && !primary.over));
    var onRoute = routeItem(primary.id);
    $('corName').textContent = (onRoute && onRoute.displayName) || primary.name;
    $('corLimit').textContent = primary.limit ? ('Limit ' + Math.round(primary.limit)) : 'Limit yok';
    $('corRoad').textContent = primary.yol || primary.aciklama || kindLabel(primary.kind);
    $('corSpan').textContent = spanText(onRoute);
    $('corAvg').textContent = primary.avgKmh == null
      ? '–'
      : Math.round(primary.avgKmh).toLocaleString('tr-TR');
    $('corVerdict').textContent = !primary.limit
      ? ''
      : (primary.over ? ('Limit üstü · limit ' + Math.round(primary.limit)) : ('Limit altında · limit ' + Math.round(primary.limit)));
    $('corDriven').textContent = fmtKm(primary.drivenKm);
    $('corRemain').textContent = fmtKm(primary.remainingKm);
    $('corElapsed').textContent = fmtDur(primary.elapsedSec);
    $('corBar').style.width = Math.round(primary.progress * 100) + '%';
    if (primary.remainingMinSec == null) {
      $('corMin').textContent = '–';
      $('corExit').textContent = '';
    } else if (primary.remainingMinSec <= 0) {
      $('corMin').textContent = 'Çıkış serbest';
      $('corExit').textContent = 'Asgari süre doldu';
    } else {
      $('corMin').textContent = fmtDur(primary.remainingMinSec);
      $('corExit').textContent = 'En erken yasal çıkış ' + fmtClock(primary.earliestExitMs);
    }
    var notes = [];
    if (primary.publishedKm && primary.minTimeLabel) {
      notes.push('Tabela ' + fmtKm(primary.publishedKm) + ' · asgari ' + primary.minTimeLabel + '.');
    } else if (primary.publishedKm) {
      notes.push('Tabela ' + fmtKm(primary.publishedKm) + '.');
    }
    notes.push(precisionLabel(primary.precision) + '.');
    notes.push('Ortalama, tabeladaki mesafeye göredir.');
    if (primary.mid) notes.push('Giriş kapısı görülmedi; süre kalan mesafeye göre.');
    $('corNote').textContent = notes.join(' ');
    var ahead = $('ahead');
    if (result.next && result.nextMode === 'sonraki') {
      ahead.hidden = false;
      ahead.textContent = 'Öndeki: ' + result.next.name + ' · ' + fmtDist(result.next.dist) +
        (result.next.limit ? ' · limit ' + Math.round(result.next.limit) : '');
    } else {
      ahead.hidden = true;
    }
    var also = $('also');
    also.replaceChildren();
    list.slice(1).forEach(function (item) {
      var p = document.createElement('p');
      var info = routeItem(item.id);
      p.className = 'also' + (item.over ? ' over' : '');
      var avg = item.avgKmh == null ? '–' : Math.round(item.avgKmh).toLocaleString('tr-TR');
      var bits = [(info && info.displayName) || item.name, 'ort. ' + avg + ' km/h'];
      if (item.limit) bits.push('limit ' + Math.round(item.limit));
      bits.push('kalan ' + fmtKm(item.remainingKm));
      if (item.remainingMinSec != null) bits.push('asgari ' + fmtDur(Math.max(0, item.remainingMinSec)));
      if (info) bits.push(spanText(info));
      p.textContent = bits.join(' · ');
      also.appendChild(p);
    });
    also.hidden = list.length < 2;
  }

  function apply(result, fix) {
    lastResult = result;
    lastFix = { lat: result.lat, lng: result.lng, accuracy: fix && fix.accuracy };
    $('speedVal').textContent = result.speedKmh == null ? '–' : String(Math.round(result.speedKmh));
    if (result.insides.length) renderInside(result);
    else renderNext(result);
    result.alerts.forEach(fireAlert);
    if (mapOpen()) showUser(result.lat, result.lng, fix && fix.accuracy);
  }

  function mapOpen() {
    return !$('mapWrap').hidden;
  }

  function ensureMapView(lat, lng) {
    if (!map || map._loaded) return;
    var ll = (isFinite(lat) && isFinite(lng)) ? [lat, lng] : null;
    if (!ll && lastFix) ll = [lastFix.lat, lastFix.lng];
    if (!ll && routeState && routeState.points && routeState.points.length) {
      ll = [routeState.points[0].lat, routeState.points[0].lng];
    }
    if (!ll) ll = [37.1, 30.2];
    map.setView(ll, lastFix ? 13 : 8);
    haveView = true;
  }

  function showUser(lat, lng, accuracy) {
    if (!map || !window.L || !isFinite(lat) || !isFinite(lng)) return;
    var ll = [lat, lng];
    var radius = Math.max(12, Math.min(accuracy || 20, 500));
    try {
      ensureMapView(lat, lng);
      if (!userLayer) {
        accLayer = L.circle(ll, { radius: radius, color: '#bbf7d0', weight: 1, fillColor: '#22c55e', fillOpacity: 0.18, pane: 'userPane' });
        userLayer = L.circleMarker(ll, { radius: 12, color: '#ffffff', weight: 4, fillColor: '#16a34a', fillOpacity: 1, pane: 'userPane' });
        accLayer.addTo(map);
        userLayer.addTo(map);
      } else {
        userLayer.setLatLng(ll);
        accLayer.setLatLng(ll);
        accLayer.setRadius(radius);
      }
    } catch (e) {
      lastGeoCode = 'harita';
      paintGpsBar();
      return;
    }
    try {
      if (follow) {
        var now = performance.now();
        if (!haveView) {
          map.setView(ll, 13);
          haveView = true;
        } else if (now - lastPan > 450) {
          map.panTo(ll);
          lastPan = now;
        }
      }
    } catch (e2) {
      mapFail('odak', e2);
    }
  }

  function popupHtml(lines) {
    return lines.filter(Boolean).map(esc).join('<br>');
  }

  function mapFail(step, err) {
    var msg = $('mapMsg');
    if (!msg) return;
    msg.hidden = false;
    msg.textContent = 'Harita hatası (' + step + '). Mesafe göstergesi çalışmaya devam eder.';
    if (window.console && console.error) console.error(step + ' ' + (err && (err.stack || err.message) || err));
  }

  function ensureMap() {
    if (map) {
      setTimeout(function () { try { map.invalidateSize(); } catch (e) {} }, 60);
      if (lastFix) showUser(lastFix.lat, lastFix.lng, lastFix.accuracy);
      return;
    }
    if (!window.L) {
      $('mapMsg').hidden = false;
      $('mapMsg').textContent = 'Harita yüklenemedi. Mesafe göstergesi çalışmaya devam eder.';
      return;
    }
    try { map = L.map('map', { zoomControl: true }); }
    catch (err) { mapFail('harita', err); return; }
    try {
      map.createPane('userPane');
      map.getPane('userPane').style.zIndex = 650;
    } catch (err) { mapFail('katman', err); return; }
    try {
      L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
        maxZoom: 19,
        attribution: '&copy; OpenStreetMap contributors'
      }).addTo(map);
      if (map.attributionControl) map.attributionControl.addAttribution('Kaynak: YolRadar');
    } catch (err) { mapFail('fayans', err); return; }
    try { drawMapLayers(true); }
    catch (err) { mapFail('çizim', err); return; }
    try {
      map.on('dragstart', function () {
        follow = false;
        $('followBtn').hidden = false;
      });
    } catch (err) { mapFail('sürükle', err); return; }
    setTimeout(function () {
      try {
        map.invalidateSize();
        if (lastFix) showUser(lastFix.lat, lastFix.lng, lastFix.accuracy);
      } catch (err) {
        mapFail('konum', err);
      }
    }, 80);
  }

  function setMapOpen(open) {
    $('mapWrap').hidden = !open;
    $('mapBtn').textContent = open ? 'Haritayı gizle' : 'Haritayı göster';
    $('mapBtn').setAttribute('aria-expanded', open ? 'true' : 'false');
    if (open) ensureMap();
  }

  function paintFix() {
    var el = $('fixMeta');
    if (!el) return;
    if (!lastFixAt) {
      el.hidden = true;
      paintGpsBar();
      return;
    }
    var age = Math.max(0, Math.round((Date.now() - lastFixAt) / 1000));
    var acc = (lastAcc != null && isFinite(lastAcc)) ? ('±' + Math.round(lastAcc) + ' m') : 'doğruluk yok';
    var when = age < 2 ? 'şimdi' : (age + ' sn önce');
    var text = 'GPS · ' + acc + ' · son konum ' + when;
    if (age >= 20) text += ' · güncellenmiyor';
    if (lastAcc != null && lastAcc > 1000) text += ' · Tam Konum kapalı olabilir';
    el.hidden = false;
    el.textContent = text;
    paintGpsBar();
  }

  function paintGpsBar() {
    var bar = $('gpsBar');
    if (!bar) return;
    if (SIM && sim.path) {
      bar.classList.remove('bad');
      bar.textContent = 'Sınama GPS · ±8 m · hata yok';
      return;
    }
    var parts = [];
    if (!lastFixAt) parts.push('Son GPS yok');
    else {
      var age = Math.max(0, Math.round((Date.now() - lastFixAt) / 1000));
      parts.push('Son GPS ' + (age < 2 ? 'şimdi' : age + ' sn'));
    }
    parts.push((lastAcc != null && isFinite(lastAcc)) ? ('±' + Math.round(lastAcc) + ' m') : 'doğruluk yok');
    parts.push(lastGeoCode == null ? 'hata yok' : ('hata ' + lastGeoCode));
    bar.textContent = parts.join(' · ');
    bar.classList.toggle('bad', lastGeoCode != null && !gotFix);
  }

  function geoCopy(err) {
    var code = err && err.code;
    if (err && err.insecure) {
      return {
        title: 'Konum alınamadı',
        hint: 'Konum yalnızca HTTPS sayfada çalışır. Adres https://kayabsg00.github.io/marti-paket/eds/ olmalı.'
      };
    }
    if (err && err.unsupported) {
      return {
        title: 'Konum alınamadı',
        hint: 'Bu tarayıcı konum vermiyor. iPhone’da Safari ile açın.'
      };
    }
    if (code === 1) {
      return {
        title: 'Konum izni reddedildi',
        hint: 'Ayarlar > Gizlilik > Konum Servisleri > Safari Web Siteleri bölümünü “Uygulamayı Kullanırken” yapın. Safari’de adres çubuğundaki aA menüsünden Web Sitesi Ayarları > Konum > İzin Ver. Sonra Tekrar dene.'
      };
    }
    if (code === 3) {
      return {
        title: 'Konum zaman aşımı',
        hint: 'GPS henüz kilitlenmedi. Açık alanda tekrar dokunun. Ayarlar > Gizlilik > Konum Servisleri > Safari Web Siteleri içinde Tam Konum açık olsun.'
      };
    }
    return {
      title: 'Konum alınamadı',
      hint: 'Ayarlar > Gizlilik > Konum Servisleri > Safari Web Siteleri izinli olsun. Açık alanda Tekrar dene’ye dokunun.'
    };
  }

  function showGeoError(err) {
    clearTimeout(geoTimer);
    var copy = geoCopy(err);
    var status = $('status');
    status.textContent = copy.title;
    status.classList.add('bad');
    var box = $('geoError');
    box.hidden = false;
    box.textContent = copy.title + '. ' + copy.hint;
    $('live').textContent = box.textContent;
    lastGeoCode = (err && err.code != null) ? err.code : (err && err.insecure ? 'https' : 'yok');
    paintGpsBar();
    var btn = $('retryBtn');
    btn.hidden = false;
    btn.disabled = false;
    btn.textContent = 'Tekrar dene';
  }

  function armWatchdog(ms) {
    clearTimeout(geoTimer);
    geoTimer = setTimeout(function () {
      if (!gotFix) showGeoError({ code: 3 });
    }, ms);
  }

  function onFix(pos) {
    if (!pos || !pos.coords) return;
    gotFix = true;
    coarseInFlight = false;
    clearTimeout(geoTimer);
    pendingPos = pos;
    lastFixAt = Date.now();
    lastAcc = typeof pos.coords.accuracy === 'number' ? pos.coords.accuracy : null;
    $('geoError').hidden = true;
    $('status').classList.remove('bad');
    $('status').textContent = 'Konum açık';
    lastGeoCode = null;
    $('retryBtn').hidden = true;
    paintFix();
    if (!session) return;
    var stamp = pos.timestamp;
    if (typeof stamp !== 'number' || !isFinite(stamp) || stamp <= 0) stamp = lastFixAt;
    else if (stamp < 1e12) stamp = stamp * 1000;
    if (stamp === lastConsumed) return;
    lastConsumed = stamp;
    var c = pos.coords;
    var t = stamp;
    var lat = c.latitude;
    var lng = c.longitude;
    var speed = (typeof c.speed === 'number' && c.speed >= 0 && c.speed < 70) ? c.speed : null;
    var heading = (typeof c.heading === 'number' && isFinite(c.heading)) ? c.heading : null;
    if (prevFix) {
      var dist = EDS.haversine(prevFix, { lat: lat, lng: lng });
      var dt = (t - prevFix.t) / 1000;
      if (speed == null && dt > 0.3 && dt < 30) speed = dist / dt;
      if (dist > 8) {
        var b = EDS.bearing(prevFix, { lat: lat, lng: lng });
        smoothHeading = smoothHeading == null ? b : EDS.lerpAngle(smoothHeading, b, 0.45);
      }
    }
    if (heading == null) heading = smoothHeading;
    else smoothHeading = heading;
    prevFix = { lat: lat, lng: lng, t: t };
    var result = session.push({
      lat: lat,
      lng: lng,
      speedMps: speed,
      heading: heading,
      timeMs: Date.now(),
      accuracy: c.accuracy
    });
    apply(result, { accuracy: c.accuracy });
    paintGpsBar();
    if (useHereNext) {
      useHereNext = false;
      places.start = { label: 'Konumum', gps: true, lat: lat, lng: lng };
      if (places.end) computeRoute();
    }
    acquireWake();
  }

  function geoOptions(high) {
    return { enableHighAccuracy: high !== false, maximumAge: 30000, timeout: 45000 };
  }

  function armWatch(high) {
    if (!navigator.geolocation) return;
    if (geoWatch != null) navigator.geolocation.clearWatch(geoWatch);
    geoWatch = navigator.geolocation.watchPosition(onFix, function (err) {
      onWatchError(err, high !== false);
    }, geoOptions(high));
  }

  function onWatchError(err, wasHigh) {
    var code = err && err.code;
    lastGeoCode = code == null ? '?' : code;
    paintGpsBar();
    if (gotFix && code !== 1) return;
    if (code === 1 || !wasHigh || coarseTried) {
      showGeoError(err || { code: 2 });
      return;
    }
    coarseTried = true;
    $('status').classList.remove('bad');
    $('status').textContent = 'Hassas GPS gecikti, yaklaşık konum deneniyor…';
    showGeoError(err);
    try { armWatch(false); } catch (e) { showGeoError({ code: 2 }); }
  }

  function startGps() {
    if (!window.isSecureContext) {
      showGeoError({ insecure: true });
      return;
    }
    if (!navigator.geolocation) {
      showGeoError({ unsupported: true });
      return;
    }
    coarseTried = false;
    lastGeoCode = null;
    $('status').classList.remove('bad');
    $('status').textContent = 'Konum alınıyor…';
    $('geoError').hidden = true;
    $('geoError').textContent = '';
    $('retryBtn').hidden = true;
    paintGpsBar();
    armWatchdog(50000);
    var opts = geoOptions(true);
    try {
      armWatch(true);
      navigator.geolocation.getCurrentPosition(onFix, function (err) {
        if (err && err.code === 1) showGeoError(err);
        else if (!gotFix) {
          lastGeoCode = err && err.code != null ? err.code : '?';
          paintGpsBar();
        }
      }, opts);
    } catch (e) {
      showGeoError({ code: 2 });
    }
  }

  function paintSim() {
    $('simToggle').textContent = sim.playing ? 'Duraklat' : 'Sürdür';
    $('simSpeedVal').textContent = String(Math.round(sim.speed));
    $('simSpeed').value = String(Math.round(sim.speed));
    var via = places.start && places.end ? (places.start.label + ' → ' + places.end.label) : 'seçilen rota';
    $('simBanner').textContent = 'Sınama modu — ' + via + ' · ' + sim.rate + '× · gerçek GPS değil';
    document.querySelectorAll('#simDock [data-rate]').forEach(function (btn) {
      btn.setAttribute('aria-pressed', String(Number(btn.getAttribute('data-rate')) === sim.rate));
    });
    var done = !sim.playing && sim.along >= sim.path.lengthM - 1;
    $('status').textContent = done ? 'Sınama bitti · Baştan ile tekrarla' : 'Sınama · ±8 m';
    paintGpsBar();
  }

  function pushSim(timeMs, alerts) {
    var p = EDS.pointAlong(sim.path.points, sim.along);
    var h = EDS.headingAlong(sim.path.points, sim.along);
    return session.push({
      lat: p.lat,
      lng: p.lng,
      heading: h,
      timeMs: timeMs,
      speedMps: sim.speed / 3.6,
      accuracy: 8
    }, { alerts: alerts !== false });
  }

  function seek(meters, paused) {
    session = EDS.createSession(activeModel || fullModel || model);
    sim.along = 0;
    var t0 = Date.now();
    var v = sim.speed / 3.6;
    var step = 30;
    var last = null;
    if (meters <= 0) {
      sim.vtime = t0;
      last = pushSim(t0, false);
    } else {
      var m = 0;
      while (m < meters - 0.1) {
        m = Math.min(meters, m + step);
        sim.along = m;
        sim.vtime = t0 + (m / v) * 1000;
        last = pushSim(sim.vtime, false);
      }
    }
    sim.playing = !paused;
    sim.lastFrame = performance.now();
    paintSim();
    if (last) apply(last, { accuracy: 8 });
    runSim();
  }

  function findBookmarks() {
    var items = (routeState && routeState.items) || [];
    var first = null;
    var i;
    for (i = 0; i < items.length; i++) {
      if (items[i].alongM > 400) { first = items[i]; break; }
    }
    sim.bookmarks.approach = first ? Math.max(0, first.alongM - 1500) : 0;
    var scan = EDS.createSession(activeModel || fullModel);
    var found = null;
    var t0 = Date.now();
    for (i = 0; i < items.length && found == null; i++) {
      if (items[i].kind === 'radar') continue;
      var start = Math.max(0, items[i].alongM + 250);
      var span = Math.min(6000, Math.max(800, (items[i].lengthM || 2000) * 0.45));
      var end = Math.min(sim.path.lengthM, items[i].alongM + span);
      for (var m = start; m <= end; m += 150) {
        var p = EDS.pointAlong(sim.path.points, m);
        var h = EDS.headingAlong(sim.path.points, m);
        var r = scan.push({
          lat: p.lat, lng: p.lng, heading: h, timeMs: t0 + m * 40, speedMps: 27
        }, { alerts: false });
        if (r.insides.length) { found = m; break; }
      }
    }
    sim.bookmarks.inside = found == null ? sim.bookmarks.approach : found;
  }

  function simFrame(now) {
    sim.raf = 0;
    if (!sim.playing) return;
    var dt = Math.min(0.25, (now - sim.lastFrame) / 1000);
    sim.lastFrame = now;
    var simDt = dt * sim.rate;
    sim.vtime += simDt * 1000;
    sim.along += (sim.speed / 3.6) * simDt;
    if (sim.along >= sim.path.lengthM) {
      sim.along = sim.path.lengthM;
      sim.playing = false;
      paintSim();
    }
    var result = pushSim(sim.vtime, true);
    apply(result, { accuracy: 8 });
    if (sim.playing) sim.raf = requestAnimationFrame(simFrame);
  }

  function runSim() {
    if (!sim.playing || sim.raf) return;
    sim.lastFrame = performance.now();
    sim.raf = requestAnimationFrame(simFrame);
  }

  function startSim() {
    if (!routeState || !routeState.points || routeState.points.length < 2) {
      $('status').textContent = 'Sınama güzergahı yok';
      return;
    }
    sim.path = { points: routeState.points, lengthM: routeState.lengthM };
    $('simBanner').hidden = false;
    $('simDock').hidden = false;
    findBookmarks();
    var at = params.get('at');
    var paused = params.get('pause') === '1';
    if (at === 'inside') seek(sim.bookmarks.inside, true);
    else if (at === 'approach') seek(sim.bookmarks.approach, paused);
    else if (at && isFinite(parseFloat(at))) seek(parseFloat(at), paused);
    else seek(0, paused);
    if (params.get('map') === '1') setMapOpen(true);
    runSim();
  }

  $('muteBtn').addEventListener('click', function () {
    muted = !muted;
    localStorage.setItem('eds-mute', muted ? '1' : '0');
    paintMute();
    unlockAudio();
    acquireWake();
  });
  $('retryBtn').addEventListener('click', function () {
    startGps();
    try { unlockAudio(); } catch (e) {}
    try { acquireWake(); } catch (e) {}
  });
  $('mapBtn').addEventListener('click', function () {
    unlockAudio();
    acquireWake();
    setMapOpen($('mapWrap').hidden);
  });
  $('followBtn').addEventListener('click', function () {
    follow = true;
    $('followBtn').hidden = true;
    if (lastFix && map) {
      map.panTo([lastFix.lat, lastFix.lng]);
      haveView = true;
    }
  });
  document.addEventListener('pointerdown', function () {
    unlockAudio();
    if (wantWake || SIM || geoWatch != null) acquireWake();
  });
  document.addEventListener('visibilitychange', function () {
    if (document.visibilityState === 'visible' && wantWake) acquireWake();
  });

  $('simToggle').addEventListener('click', function () {
    if (sim.along >= sim.path.lengthM - 1) {
      seek(0, false);
      return;
    }
    sim.playing = !sim.playing;
    sim.lastFrame = performance.now();
    paintSim();
    runSim();
  });
  $('simReset').addEventListener('click', function () { seek(0, false); });
  $('simApproach').addEventListener('click', function () { seek(sim.bookmarks.approach, false); });
  $('simInside').addEventListener('click', function () { seek(sim.bookmarks.inside, false); });
  $('simSpeed').addEventListener('input', function () {
    sim.speed = clampNum(this.value, sim.speed, 40, 150);
    $('simSpeedVal').textContent = String(Math.round(sim.speed));
  });
  document.querySelectorAll('#simDock [data-rate]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      sim.rate = Number(btn.getAttribute('data-rate'));
      paintSim();
    });
  });

  function onRouteIds() {
    var ids = {};
    ((routeState && routeState.items) || []).forEach(function (it) { ids[it.id] = true; });
    return ids;
  }

  function drawMapLayers(fit) {
    if (!map || !window.L || !fullModel) return;
    ensureMapView();
    try {
      if (edsLayer) map.removeLayer(edsLayer);
      if (routeLayer) map.removeLayer(routeLayer);
    } catch (err) { mapFail('temizle', err); }
    routeLayer = null;
    try { edsLayer = L.layerGroup().addTo(map); }
    catch (err) { mapFail('grup', err); return; }
    var on = onRouteIds();
    var hasRoute = !!(routeState && routeState.points && routeState.points.length > 1);
    if (hasRoute) {
      try {
        routeLayer = L.polyline(routeState.points.map(function (p) { return [p.lat, p.lng]; }), {
          color: '#38bdf8', weight: 6, opacity: 0.9
        }).addTo(map);
      } catch (err) { mapFail('rota', err); }
    }
    var bounds = [];
    fullModel.corridors.forEach(function (c) {
      try {
        var hot = !hasRoute || on[c.id];
        var latlngs = c.latlngs.map(function (p) { return [p.lat, p.lng]; });
        var style = { color: '#ff4d4d', weight: hot ? 5 : 3, opacity: hot ? 0.95 : 0.28 };
        if (c.kind === 'corridor_egm') style.dashArray = '7 8';
        L.polyline(latlngs, style).bindPopup(popupHtml([
          c.name,
          c.limit ? ('Limit ' + c.limit + ' km/h') : 'Limit bilinmiyor',
          c.publishedKm ? ('Tabela ' + c.publishedKm + ' km') : '',
          c.minTimeLabel ? ('Asgari ' + c.minTimeLabel) : '',
          c.yol || c.aciklama,
          precisionLabel(c.precision),
          c.precisionTr
        ])).addTo(edsLayer);
        if (hot) latlngs.forEach(function (ll) { bounds.push(ll); });
      } catch (err) { mapFail(c.id || 'koridor', err); }
    });
    fullModel.radars.forEach(function (r) {
      try {
        var hotR = !hasRoute || on[r.id];
        L.circleMarker([r.lat, r.lng], {
          radius: hotR ? 7 : 4,
          color: '#ffd089',
          weight: 2,
          fillColor: '#ff8a00',
          fillOpacity: hotR ? 0.95 : 0.35
        }).bindPopup(popupHtml([
          r.name, r.road, limitLabel(r.limit), 'Sabit radar', precisionLabel(r.precision)
        ])).addTo(edsLayer);
        if (hotR) bounds.push([r.lat, r.lng]);
      } catch (err) { mapFail(r.id || 'radar', err); }
    });
    if (lastFix) showUser(lastFix.lat, lastFix.lng, lastFix.accuracy);
    if (fit && !lastFix) {
      try {
        var frame = hasRoute ? routeState.points.map(function (p) { return [p.lat, p.lng]; }) : bounds;
        if (frame.length) map.fitBounds(frame, { padding: [18, 18] });
      } catch (err) { mapFail('çerçeve', err); }
    }
  }

  function renderRoute() {
    var start = places.start;
    var end = places.end;
    var summary = (start && end) ? (start.label + ' → ' + end.label) : 'Rota';
    if (routeState) summary += ' · ' + fmtDist(routeState.lengthM);
    $('routeSummary').textContent = summary;
    var cnt = routeState ? ((routeState.items || []).length) : 0;
    $('listSummary').textContent = 'Rotadaki EDS’ler (' + cnt + ')';
    $('routeWarn').hidden = !(routeState && routeState.limited);
    var list = $('routeList');
    list.replaceChildren();
    var items = (routeState && routeState.items) || [];
    if (!routeState) {
      var wait = document.createElement('li');
      wait.textContent = 'Rota bekleniyor.';
      list.appendChild(wait);
      return;
    }
    if (!items.length) {
      var empty = document.createElement('li');
      empty.textContent = 'Bu rotada kayıtlı EDS yok.';
      list.appendChild(empty);
      return;
    }
    items.forEach(function (it) {
      var li = document.createElement('li');
      var bits = (it.kind !== 'radar' && it.exitAlongM != null)
        ? ['Giriş ' + fmtDist(it.alongM), 'çıkış ' + fmtDist(it.exitAlongM), it.displayName || it.name]
        : [fmtDist(it.alongM), it.name];
      if (it.kind === 'radar') bits.push('Sabit radar');
      else if (it.kind === 'egm') bits.push('EGM koridoru');
      else bits.push('Hız koridoru');
      if (it.limit) bits.push('Limit ' + Math.round(it.limit) + ' km/h');
      if (it.kind !== 'radar') {
        if (it.publishedKm) bits.push(fmtKm(it.publishedKm));
        else if (it.lengthM) bits.push(fmtKm(it.lengthM / 1000));
        if (it.minTimeLabel) bits.push('asgari ' + it.minTimeLabel);
      }
      li.textContent = bits.join(' · ');
      list.appendChild(li);
    });
  }

  function savePlaces() {
    try {
      localStorage.setItem(ROUTE_KEY, JSON.stringify({
        start: (places.start && !places.start.gps) ? places.start : null,
        end: places.end
      }));
    } catch (e) {}
  }

  function validPlace(p) {
    return !!(p && isFinite(p.lat) && isFinite(p.lng));
  }

  function loadPlaces() {
    if (SIM) return { start: DEFAULT_START, end: DEFAULT_END };
    try {
      var raw = localStorage.getItem(ROUTE_KEY);
      if (raw) {
        var saved = JSON.parse(raw);
        return {
          start: validPlace(saved.start) ? saved.start : GPS_START,
          end: validPlace(saved.end) ? saved.end : null
        };
      }
    } catch (e) {}
    return { start: GPS_START, end: null };
  }

  function fillPlaceInputs() {
    $('startInput').value = (places.start && !places.start.gps) ? places.start.label : 'Konumum';
    $('endInput').value = places.end ? places.end.label : '';
    $('useHere').hidden = !(places.start && !places.start.gps);
  }

  function applyDrivingLine(latlngs, note) {
    var line = EDS.lineFromLatLngs(EDS.simplifyLine(latlngs, 700));
    var items = EDS.alongRoute(fullModel, line, 180);
    var limited = EDS.coverageLimited(line, coverLines, 8000) || (items.length === 0 && line.lengthM > 25000);
    activeModel = EDS.subsetModel(fullModel, items);
    if (SIM && simBooted) {
      sim.playing = false;
      if (sim.raf) cancelAnimationFrame(sim.raf);
      sim.raf = 0;
    }
    session = EDS.createSession(activeModel);
    routeState = { points: line.points, lengthM: line.lengthM, items: items, limited: limited };
    $('routeStatus').textContent = note || (items.length + ' EDS kaydı rotada.');
    renderRoute();
    drawMapLayers(false);
    savePlaces();
    if (!SIM && pendingPos) {
      lastConsumed = 0;
      onFix(pendingPos);
    }
    if (SIM && simBooted) startSim();
  }

  function computeRoute() {
    if (!places.start || !places.end) {
      $('routeStatus').textContent = 'Başlangıç ve varış gerekli.';
      return Promise.resolve();
    }
    if (EDS.haversine(places.start, places.end) < 300) {
      $('routeStatus').textContent = 'Başlangıç ve varış çok yakın.';
      return Promise.resolve();
    }
    $('routeStatus').textContent = 'Rota hesaplanıyor…';
    var url = 'https://router.project-osrm.org/route/v1/driving/' +
      places.start.lng + ',' + places.start.lat + ';' +
      places.end.lng + ',' + places.end.lat +
      '?overview=full&geometries=geojson&alternatives=false';
    return fetch(url).then(function (res) {
      if (!res.ok) throw new Error('osrm');
      return res.json();
    }).then(function (data) {
      if (!data.routes || !data.routes[0] || !data.routes[0].geometry) throw new Error('osrm');
      applyDrivingLine(data.routes[0].geometry.coordinates.map(function (c) {
        return { lat: c[1], lng: c[0] };
      }), '');
    }).catch(function () {
      var fb = EDS.fallbackDrivingLine(fcData, places.start, places.end);
      if (!fb) {
        $('routeStatus').textContent = 'Rota bulunamadı.';
        routeState = null;
        activeModel = fullModel;
        session = EDS.createSession(fullModel);
        renderRoute();
        return;
      }
      applyDrivingLine(fb.line, 'Rota servisi yanıt vermedi. Kayıtlı Antalya–Denizli hattı kullanılıyor.');
    });
  }

  function showSuggestions(which, rows) {
    var box = $(which === 'start' ? 'startResults' : 'endResults');
    box.replaceChildren();
    if (!rows || !rows.length) { box.hidden = true; return; }
    rows.forEach(function (row) {
      var li = document.createElement('li');
      var btn = document.createElement('button');
      btn.type = 'button';
      var parts = String(row.display_name || '').split(',');
      btn.textContent = row.display_name;
      btn.addEventListener('click', function () {
        places[which] = {
          label: parts.slice(0, 2).join(',').trim() || 'Yer',
          lat: parseFloat(row.lat),
          lng: parseFloat(row.lon)
        };
        $(which === 'start' ? 'startInput' : 'endInput').value = places[which].label;
        box.hidden = true;
        $('useHere').hidden = !(places.start && !places.start.gps);
        $('setupMsg').textContent = '';
        savePlaces();
      });
      li.appendChild(btn);
      box.appendChild(li);
    });
    box.hidden = false;
  }

  function searchPlaces(which) {
    var input = $(which === 'start' ? 'startInput' : 'endInput');
    var box = $(which === 'start' ? 'startResults' : 'endResults');
    var q = input.value.trim();
    if (q.length < 2) { box.hidden = true; return; }
    var seq = ++searchSeq;
    var url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&countrycodes=tr&accept-language=tr&q=' +
      encodeURIComponent(q);
    fetch(url, { headers: { 'Accept': 'application/json' } }).then(function (res) {
      if (!res.ok) throw new Error('geo');
      return res.json();
    }).then(function (rows) {
      if (seq !== searchSeq) return;
      showSuggestions(which, rows);
    }).catch(function () {
      if (seq !== searchSeq) return;
      box.hidden = true;
      $('setupMsg').textContent = 'Yer araması başarısız. Bağlantıyı kontrol edin.';
    });
  }

  function bindSearch(which) {
    var input = $(which === 'start' ? 'startInput' : 'endInput');
    input.addEventListener('focus', function () {
      try { input.select(); } catch (e) {}
    });
    input.addEventListener('input', function () {
      var q = input.value.trim();
      $('setupMsg').textContent = '';
      if (which === 'start') {
        if (!q || q.toLowerCase() === 'konumum') {
          places.start = GPS_START;
          $('startResults').hidden = true;
          $('useHere').hidden = true;
          clearTimeout(searchTimer);
          return;
        }
        places.start = null;
        $('useHere').hidden = false;
      } else {
        places.end = null;
      }
      clearTimeout(searchTimer);
      searchTimer = setTimeout(function () { searchPlaces(which); }, 400);
    });
  }

  function geocodeFirst(q) {
    var url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=tr&accept-language=tr&q=' +
      encodeURIComponent(q);
    return fetch(url, { headers: { 'Accept': 'application/json' } }).then(function (res) {
      if (!res.ok) throw new Error('geo');
      return res.json();
    }).then(function (rows) {
      if (!rows || !rows[0]) return null;
      var parts = String(rows[0].display_name || '').split(',');
      return {
        label: parts.slice(0, 2).join(',').trim() || q,
        lat: parseFloat(rows[0].lat),
        lng: parseFloat(rows[0].lon)
      };
    });
  }

  // Seçilmemiş (yalnızca yazılmış) yeri ilk arama sonucuyla çöz.
  function resolvePlace(which) {
    if (places[which]) return Promise.resolve(places[which]);
    var q = $(which === 'start' ? 'startInput' : 'endInput').value.trim();
    if (!q) return Promise.resolve(null);
    return geocodeFirst(q).then(function (p) {
      if (p) places[which] = p;
      return p;
    });
  }

  function showView(drive) {
    $('setupView').hidden = drive;
    $('driveView').hidden = !drive;
    if (!drive) window.scrollTo(0, 0);
    document.body.classList.toggle('driving', drive);
  }

  function resetDrive() {
    try {
      if (geoWatch != null && navigator.geolocation) navigator.geolocation.clearWatch(geoWatch);
    } catch (e) {}
    geoWatch = null;
    clearTimeout(geoTimer);
    wantWake = false;
    try { if (wakeSentinel) wakeSentinel.release(); } catch (e) {}
    wakeSentinel = null;
    paintWake();
    gotFix = false;
    pendingPos = null;
    lastFix = null;
    lastFixAt = 0;
    lastAcc = null;
    lastGeoCode = null;
    lastConsumed = 0;
    prevFix = null;
    smoothHeading = null;
    useHereNext = false;
    coarseTried = false;
    lastResult = null;
    $('speedVal').textContent = '–';
    $('geoError').hidden = true;
    $('retryBtn').hidden = true;
    $('flash').hidden = true;
    $('status').classList.remove('bad');
    $('status').textContent = 'Konum alınıyor…';
    $('fixMeta').hidden = true;
    $('corCard').hidden = true;
    $('also').hidden = true;
    $('nextCard').hidden = false;
    $('nextKicker').textContent = 'Sonraki EDS';
    $('nextName').textContent = 'Konum bekleniyor';
    $('nextDist').textContent = '–';
    $('nextMeta').textContent = '';
    $('nextExtra').textContent = '';
    document.body.classList.remove('in-corridor');
    routeState = null;
    $('routeWarn').hidden = true;
    $('routeStatus').textContent = '';
    $('routeList').replaceChildren();
    $('listBox').open = false;
    if (setMapOpenSafe) setMapOpenSafe(false);
    paintGpsBar();
  }

  function setMapOpenSafe(open) {
    try { if (mapOpen() !== open) setMapOpen(open); } catch (e) {}
  }

  function goMsg(text) {
    $('setupMsg').textContent = text || '';
    $('goBtn').disabled = false;
    $('goBtn').textContent = 'Başlat';
  }

  function go() {
    if (driving || !fullModel) return;
    var endText = $('endInput').value.trim();
    if (!endText) { goMsg('Nereye gideceğini seç.'); $('endInput').focus(); return; }
    $('startResults').hidden = true;
    $('endResults').hidden = true;
    $('goBtn').disabled = true;
    $('goBtn').textContent = 'Hazırlanıyor…';
    $('setupMsg').textContent = '';
    unlockAudio();
    acquireWake();
    resetDrive();
    // İzin penceresi dokunuştan açılabilsin diye GPS hemen başlar.
    var wantsGps = !(places.start && !places.start.gps) &&
      !($('startInput').value.trim() && $('startInput').value.trim().toLowerCase() !== 'konumum');
    startGps();
    resolvePlace('end').then(function (end) {
      if (!end) throw { msg: 'Varış bulunamadı. Başka yazımla dene.' };
      if (wantsGps) {
        places.start = GPS_START;
        return null;
      }
      return resolvePlace('start').then(function (st) {
        if (!st) throw { msg: 'Başlangıç bulunamadı. Boş bırakırsan Konumum kullanılır.' };
      });
    }).then(function () {
      driving = true;
      savePlaces();
      activeModel = EDS.subsetModel(fullModel, []);
      session = EDS.createSession(activeModel);
      showView(true);
      goMsg('');
      renderRoute();
      if (wantsGps) {
        $('routeSummary').textContent = 'Konumum → ' + places.end.label;
        $('routeStatus').textContent = 'Konum alınıyor, rota sonra hesaplanacak…';
        if (pendingPos && pendingPos.coords) {
          places.start = { label: 'Konumum', gps: true, lat: pendingPos.coords.latitude, lng: pendingPos.coords.longitude };
          computeRoute();
        } else {
          useHereNext = true;
        }
      } else {
        computeRoute();
      }
    }).catch(function (err) {
      resetDrive();
      goMsg((err && err.msg) || 'Yer araması başarısız. Bağlantıyı kontrol edin.');
    });
  }

  function stopDrive() {
    driving = false;
    resetDrive();
    activeModel = fullModel;
    session = EDS.createSession(fullModel);
    if (places.start && places.start.gps) places.start = GPS_START;
    fillPlaceInputs();
    showView(false);
  }

  bindSearch('start');
  bindSearch('end');
  $('useHere').addEventListener('click', function () {
    places.start = GPS_START;
    $('startInput').value = 'Konumum';
    $('startResults').hidden = true;
    $('useHere').hidden = true;
  });
  $('goBtn').addEventListener('click', go);
  $('stopBtn').addEventListener('click', stopDrive);
  $('endInput').addEventListener('keydown', function (e) {
    if (e.key === 'Enter') { e.preventDefault(); $('endInput').blur(); }
  });

  paintMute();

  if ('serviceWorker' in navigator) {
    var hadController = !!navigator.serviceWorker.controller;
    var reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', function () {
      if (!hadController || reloaded) return;
      reloaded = true;
      location.reload();
    });
    navigator.serviceWorker.register('./sw.js').catch(function () {});
  }

  setInterval(paintFix, 1000);


  fetch('eds.geojson').then(function (res) {
    if (!res.ok) throw new Error('veri');
    return res.json();
  }).then(function (fc) {
    fcData = fc;
    fullModel = EDS.buildModel(fc);
    model = fullModel;
    coverLines = EDS.networkLines(fc);
    activeModel = fullModel;
    session = EDS.createSession(fullModel);
    places = loadPlaces();
    fillPlaceInputs();
    $('goBtn').disabled = false;
    if (SIM) {
      driving = true;
      showView(true);
      return computeRoute().then(function () {
        simBooted = true;
        startSim();
      });
    }
  }).catch(function () {
    $('setupMsg').textContent = 'EDS verisi yüklenemedi. Bağlantıyı kontrol edip yenile.';
    $('setupMsg').classList.add('bad');
  });
})();
