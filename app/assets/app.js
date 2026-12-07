/* 山脊 · 主逻辑 */
(function () {
  'use strict';
  var NATIVE = (typeof N !== 'undefined' && N && typeof N.startTrack === 'function');
  var $ = function (id) { return document.getElementById(id); };
  var S_PHOTO_MAP_MODE = (function(){ try { return localStorage.getItem('photo_map_mode') || 'thumb'; } catch(e){ return 'thumb'; } })();
  var _photoBlobCache = Object.create(null);
  var _photoBlobKeys = [];
  function photoSrc(s) {
    if (!s) return '';
    var str = String(s).trim();
    if (/^(https?:|blob:|file:)/i.test(str)) return str;
    while (/^data:image\/[^;]+;base64,/i.test(str)) {
      str = str.replace(/^data:image\/[^;]+;base64,/i, '');
    }
    if (!str) return '';
    var key = str.length + ':' + str.slice(0, 32) + ':' + str.slice(-16);
    if (_photoBlobCache[key]) return _photoBlobCache[key];
    try {
      if (typeof Blob !== 'undefined' && typeof URL !== 'undefined' && URL.createObjectURL) {
        var bin = atob(str);
        var len = bin.length;
        var bytes = new Uint8Array(len);
        for (var i = 0; i < len; i++) bytes[i] = bin.charCodeAt(i);
        var url = URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }));
        _photoBlobCache[key] = url;
        _photoBlobKeys.push(key);
        if (_photoBlobKeys.length > 500) {
          var oldK = _photoBlobKeys.shift();
          try { URL.revokeObjectURL(_photoBlobCache[oldK]); } catch (e2) {}
          delete _photoBlobCache[oldK];
        }
        return url;
      }
    } catch (e) {}
    return 'data:image/jpeg;base64,' + str;
  }

  var BASE = {
    sat:  { name: '高德卫星', gcj: true,  max: 18, sub: '1234', attr: 'AMap',
            url: 'https://webst0{s}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}' },
    road: { name: '高德地图', gcj: true,  max: 18, sub: '1234', attr: 'AMap',
            url: 'https://webrd0{s}.is.autonavi.com/appmaptile?lang=zh_cn&size=1&scale=1&style=8&x={x}&y={y}&z={z}' },
    topo: { name: '等高线地形', gcj: false, max: 17, sub: 'abc', attr: 'OpenTopoMap',
            url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png' },
    osm:  { name: 'OpenStreetMap', gcj: false, max: 19, attr: 'OSM',
            url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png' },
    esri: { name: 'Esri 卫星', gcj: false, max: 19, attr: 'Esri',
            url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}' },
    esri_topo: { name: 'Esri 地形图', gcj: false, max: 19, attr: 'Esri World Topo',
            url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/{z}/{y}/{x}' },
    tdt_sat: { name: '天地图卫星', gcj: false, max: 18, sub: '01234567', attr: '天地图', tdt: true,
            url: 'https://t{s}.tianditu.gov.cn/img_w/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=img&STYLE=default&TILEMATRIXSET=w&FORMAT=tiles&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&tk={tk}' },
    tdt_ter: { name: '天地图地形', gcj: false, max: 14, sub: '01234567', attr: '天地图', tdt: true,
            url: 'https://t{s}.tianditu.gov.cn/ter_w/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=ter&STYLE=default&TILEMATRIXSET=w&FORMAT=tiles&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&tk={tk}' },
    g_sat: { name: '谷歌卫星', gcj: false, max: 20, sub: '0123', attr: 'Google',
            url: 'https://mt{s}.google.com/vt/lyrs=s&x={x}&y={y}&z={z}' },
    g_ter: { name: '谷歌地形', gcj: true, max: 16, sub: '0123', attr: 'Google',
            url: 'https://mt{s}.google.com/vt/lyrs=p&hl=zh-CN&x={x}&y={y}&z={z}' },
    cyclosm: { name: 'CyclOSM 地形', gcj: false, max: 19, sub: 'abc', attr: 'CyclOSM',
            url: 'https://{s}.tile-cyclosm.openstreetmap.fr/cyclosm/{z}/{x}/{y}.png' }
  };

  var S = {
    src: 'sat', gcj: true, map: null, layer: null,
    tracks: [], shown: {}, rec: null, follow: true, lastFix: null,
    pos: null, accCircle: null, lastT: 0, syncTimer: null, watchId: null, trackLayers: {},
    photos: [], photoLayer: null, sessionId: null, mbtiles: [], wpts: [], wptLayer: null,
    hr: { on: false, bpm: null, name: '', devs: [], scanning: false },
    hrAlert: { on: true, low: 50, high: 165, lastHigh: 0, lastLow: 0 },
    hrOnly: true,
    voice: true, lastSpokenKm: 0, navTurnIdx: 0, lang: 'zh'
  };

  /* ---------- 坐标系转换 ---------- */
  function disp(la, lo) { if (!S.gcj) return [la, lo]; var g = Geo.wgs2gcj(la, lo); return [g[0], g[1]]; }
  function undisp(la, lo) { if (!S.gcj) return [la, lo]; var g = Geo.gcj2wgs(la, lo); return [g[0], g[1]]; }

  /* ---------- 提示 ---------- */
  var toastT = null;
  function hideToast() {
    clearTimeout(toastT); toastT = null;
    var el = $('toast'); if (el) el.classList.remove('on');
  }
  function toast(msg) {
    var el = $('toast'); if (!el) return;
    clearTimeout(toastT);
    el.textContent = msg;
    el.classList.add('on');
    el.onclick = hideToast;
    toastT = setTimeout(function () { el.classList.remove('on'); toastT = null; }, 2200);
  }
  if (NATIVE) window.toast = toast;

  /* ---------- 地图 ---------- */
  function initMap() {
    S.map = L.map('map', {
      zoomControl: false, attributionControl: false, preferCanvas: true,
      maxZoom: 19, minZoom: 3, zoomSnap: 0.5, inertia: true
    }).setView([35.0, 105.0], 4);
    var _scCtrl = L.control.scale({ position: 'bottomleft', imperial: false, maxWidth: 96 }).addTo(S.map);
    try {
      var _sh = $('scaleHost');
      if (_sh && _scCtrl && _scCtrl._container) _sh.appendChild(_scCtrl._container);
    } catch (e) {}
    var savedBase = 'sat';
    try {
      var sb = localStorage.getItem('last_base_src');
      if (sb && BASE[sb]) savedBase = sb;
    } catch (e) {}
    setBase(savedBase, true);
    try {
      var sov = localStorage.getItem('last_overlay_key');
      var sop = parseFloat(localStorage.getItem('last_overlay_op') || '0.6');
      if (sov && sov !== 'none' && OVERLAYS[sov]) {
        S.overlayKey = sov;
        S.overlayOpacity = isFinite(sop) ? sop : 0.6;
        applyOverlay(S.overlayKey, S.overlayOpacity);
      }
    } catch (e) {}
  }

  function setBase(id, keepView) {
    var c = S.map.getCenter();
    var w = undisp(c.lat, c.lng), z = S.map.getZoom();
    var b = BASE[id] || BASE.sat;
    S.src = id; S.gcj = !!b.gcj;
    try { if (BASE[id]) localStorage.setItem('last_base_src', id); } catch (e) {}
    if (S.layer) S.map.removeLayer(S.layer);
    var tileUrl = b.url;
    if (b.tdt) {
      var tk = (localStorage.getItem('tdt_tk') || '').trim();
      if (!tk) { toast('请先在设置中填写免费的天地图 Token'); }
      tileUrl = tileUrl.replace('{tk}', encodeURIComponent(tk));
    }
    S.layer = L.tileLayer(tileUrl, {
      subdomains: b.sub || 'abc', maxZoom: b.max, minZoom: 3,
      attribution: b.attr, detectRetina: false, crossOrigin: false, keepBuffer: 3
    }).addTo(S.map);
    if (S.tdtLabelLayer) { S.map.removeLayer(S.tdtLabelLayer); S.tdtLabelLayer = null; }
    if (b.tdt) {
      var tk2 = (localStorage.getItem('tdt_tk') || '').trim();
      if (tk2) {
        var lblLayer = (id === 'tdt_ter') ? 'cta' : 'cia';
        var lblUrl = 'https://t{s}.tianditu.gov.cn/' + lblLayer + '_w/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=' +
          lblLayer + '&STYLE=default&TILEMATRIXSET=w&FORMAT=tiles&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&tk=' + encodeURIComponent(tk2);
        S.tdtLabelLayer = L.tileLayer(lblUrl, {
          subdomains: '01234567', maxZoom: b.max, minZoom: 3, zIndex: 5, crossOrigin: false
        }).addTo(S.map);
      }
    }
    $('tSub').textContent = b.name;
    S.map.setMaxZoom(b.max);
    DB.setMeta('src', id);
    if (keepView !== false) {
      var d = disp(w[0], w[1]);
      S.map.setView(d, z, { animate: false });
    }
    renderAll();
  }

  var OVERLAYS = {
    none: null,
    trails: { name: '徒步步道', desc: 'Waymarked Trails（OSM 开源徒步步道）· WGS-84，配 Esri / 天地图最准', url: 'https://tile.waymarkedtrails.org/hiking/{z}/{x}/{y}.png', sub: 'abc', max: 18, gcj: false },
    topo: { name: '等高线', desc: 'OpenTopoMap 地形等高线 · WGS-84，配 Esri / 天地图精准对齐', url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png', sub: 'abc', max: 17, gcj: false },
    road: { name: '路网', desc: '高德纯透明路网与地名标注 · GCJ-02，配高德卫星精准对齐', url: 'https://webst0{s}.is.autonavi.com/appmaptile?style=8&x={x}&y={y}&z={z}',
            sub: '1234', max: 18, gcj: true },
    sat:  { name: '卫星', desc: '高德卫星影像 · GCJ-02，配高德地图精准对齐', url: 'https://webst0{s}.is.autonavi.com/appmaptile?style=6&x={x}&y={y}&z={z}',
            sub: '1234', max: 18, gcj: true }
  };

  function applyOverlay(key, opacity) {
    var o = OVERLAYS[key];
    if (S.overlay) { S.map.removeLayer(S.overlay); S.overlay = null; }
    if (!o) {
      DB.setMeta('overlay', { key: 'none', opacity: 0.6 });
      try { localStorage.setItem('last_overlay_key', 'none'); } catch (e) {}
      return;
    }
    if (o.gcj !== S.gcj) { toast('该图层坐标系与底图不同，可能错位'); }
    S.overlay = L.tileLayer(o.url, {
      subdomains: o.sub || 'abc', maxZoom: o.max, minZoom: 2, opacity: opacity || 0.6,
      attribution: o.name
    }).addTo(S.map);
    DB.setMeta('overlay', { key: key, opacity: opacity || 0.6 });
    try {
      localStorage.setItem('last_overlay_key', key || 'none');
      localStorage.setItem('last_overlay_op', String(opacity || 0.6));
    } catch (e) {}
  }

  function expandUrl(tpl, x, y, z, subs) {
    var urlish = tpl.replace('{s}', subs.charAt(Math.abs(x + y) % subs.length))
                    .replace('{z}', z).replace('{x}', x).replace('{y}', y);
    return urlish;
  }

  function tileRange(bounds, z) {
    var n = Math.pow(2, z);
    function tx(lng) { return Math.floor((lng + 180) / 360 * n); }
    function ty(lat) {
      var r = lat * Math.PI / 180;
      return Math.floor((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2 * n);
    }
    return { x0: tx(bounds.getWest()), x1: tx(bounds.getEast()),
             y0: ty(bounds.getNorth()), y1: ty(bounds.getSouth()) };
  }

  function startTileRectSelect() {
    closeSheet();
    RECT.on = true;
    RECT.mode = 'tiles';
    RECT.start = null;
    if (S.map && S.map.dragging) S.map.dragging.disable();
    $('navBanner').classList.add('on');
    $('navBanner').classList.remove('has-prog');
    document.body.classList.add('nav-banner-on');
    $('navRemain').textContent = '拖框选择离线区域';
    $('navOff').textContent = '单指拖出矩形，松手后选底图与层级';
    $('navStop').textContent = '取消';

  }

  function downloadArea(customBounds) {
    var selSrc = BASE[S.src] ? S.src : 'sat';
    var baseBounds = customBounds || S.map.getBounds();
    var minZ = 12, maxZ = 16;
    if (S.dlPreviewRect && S.map) { try { S.map.removeLayer(S.dlPreviewRect); } catch (e) {} S.dlPreviewRect = null; if (S.map.dragging && !RECT.on) S.map.dragging.enable(); }
    var customName = '';

    var Z_HINT = {
      10: '市级概览', 11: '区县概览', 12: '乡镇概览', 13: '山脉轮廓',
      14: '道路清晰', 15: '常规徒步', 16: '徒步步道推荐', 17: '高清细节', 18: '超清细节'
    };

    function clearPreview() {
      if (S.dlPreviewRect && S.map) { try { S.map.removeLayer(S.dlPreviewRect); } catch (e) {} S.dlPreviewRect = null; }
      if (RECT.rect && S.map) { try { S.map.removeLayer(RECT.rect); } catch (e) {} RECT.rect = null; }
      if (S.dlPreviewRect && S.map) { try { S.map.removeLayer(S.dlPreviewRect); } catch (e) {} S.dlPreviewRect = null; }
      if (S.map && S.map.dragging) S.map.dragging.enable();
    }

    function buildPlan() {
      var b = BASE[selSrc];
      if (!b) return { urls: [], z0: minZ, z2: maxZ, bounds: baseBounds, mb: 0, err: '无效底图' };
      var tk = b.tdt ? (localStorage.getItem('tdt_tk') || '').trim() : '';
      if (b.tdt && !tk) return { urls: [], z0: minZ, z2: maxZ, bounds: baseBounds, mb: 0, err: '需先在设置中填写天地图 Token' };
      var z0 = Math.max(10, Math.min(minZ, b.max || 18));
      var z2 = Math.max(z0, Math.min(maxZ, b.max || 18));
      var urls = [];
      for (var z = z0; z <= z2; z++) {
        var r = tileRange(baseBounds, z);
        for (var x = r.x0; x <= r.x1; x++) {
          for (var y = r.y0; y <= r.y1; y++) {
            var sub = b.sub ? b.sub[(x + y) % b.sub.length] : '';
            var u = b.url.replace('{s}', sub).replace('{x}', x).replace('{y}', y).replace('{z}', z);
            if (b.tdt) u = u.replace('{tk}', encodeURIComponent(tk));
            urls.push(u);
            if (urls.length >= 3500) break;
          }
          if (urls.length >= 3500) break;
        }
        if (urls.length >= 3500) break;
      }
      var mb = (urls.length * 22 / 1024);
      return { urls: urls, z0: z0, z2: z2, bounds: baseBounds, mb: mb, err: null };
    }

    var srcKeys = Object.keys(BASE).filter(function (k) {
      if (BASE[k].tdt && !(localStorage.getItem('tdt_tk') || '').trim()) return false;
      return true;
    });

    function renderDlSheet() {
      var b = BASE[selSrc] || BASE.sat;
      if (maxZ > (b.max || 18)) maxZ = b.max || 18;
      if (minZ > maxZ) minZ = maxZ;
      var plan = buildPlan();
      clearPreview();
      if (S.map && L.rectangle) {
        S.dlPreviewRect = L.rectangle(plan.bounds, { color: '#30d158', weight: 2, dashArray: '6 4', fillOpacity: 0.12 }).addTo(S.map);
      }
      var mbTxt = plan.mb < 1 ? plan.mb.toFixed(2) : plan.mb.toFixed(1);
      var h = '<h3>离线地图下载</h3>' +
        '<div class="section">1. 选择离线底图</div>' +
        '<div class="chips" style="margin-bottom:10px">' +
        srcKeys.map(function (k) {
          return '<button class="chip ' + (selSrc === k ? 'on' : '') + '" data-dlsrc="' + k + '">' + Geo.esc(BASE[k].name) + '</button>';
        }).join('') + '</div>' +
        '<div class="section">2. 手动选择清晰度层级（几级到几级）</div>' +
        '<div class="dl-zoom-grid">' +
          '<div class="dl-zbox"><label>起始层级（概览）</label><div class="dl-zrow">' +
            '<button class="dl-zbtn" id="dlMinDec">−</button><span class="dl-zval">' + minZ + ' 级</span><button class="dl-zbtn" id="dlMinInc">+</button>' +
          '</div><span class="dl-zhint">' + (Z_HINT[minZ] || '区域概览') + '</span></div>' +
          '<div class="dl-zbox"><label>最高层级（最清）</label><div class="dl-zrow">' +
            '<button class="dl-zbtn" id="dlMaxDec">−</button><span class="dl-zval">' + maxZ + ' 级</span><button class="dl-zbtn" id="dlMaxInc">+</button>' +
          '</div><span class="dl-zhint">' + (Z_HINT[maxZ] || '清晰细节') + '</span></div>' +
        '</div>' +
        '<div class="chips" style="margin-bottom:10px">' +
        [[12, 15, '12–15 轻量'], [12, 16, '12–16 徒步推荐'], [13, 17, '13–17 高清']].map(function (it) {
          var on = (minZ === it[0] && maxZ === it[1]);
          return '<button class="chip ' + (on ? 'on' : '') + '" data-dlz="' + it[0] + '-' + it[1] + '">' + it[2] + '</button>';
        }).join('') + '</div>' +
        '<input class="dlg-input" id="dlNameInp" type="text" style="display:block;width:100%;margin-bottom:10px;box-sizing:border-box" placeholder="区域名称（可选，如：四明山北麓）" value="' + Geo.esc(customName) + '">' +
        '<div class="row"><div class="grow"><b>预计占用约 ' + mbTxt + ' MB（' + plan.urls.length + ' 块）</b><small>' +
        Geo.esc(b.name) + ' · ' + plan.z0 + '–' + plan.z2 + ' 级' +
        (plan.urls.length >= 3500 ? ' · 已达单次上限，建议缩小范围或降低最高级数' : '') + '</small></div></div>' +
        '<label class="row" style="margin:8px 0;cursor:pointer"><div class="grow"><b>同时下载 30m 离线高程（.hgt）</b><small>断网可查任意点海拔、坡度与手绘爬升（已下载自动跳过）</small></div><input type="checkbox" id="dlWithDem" checked style="width:18px;height:18px;accent-color:var(--accent,#70A77B)"></label>' +
        '<button class="btn-wide" id="dlAreaGo">开始离线下载</button>' +
        '<button class="btn-ghost" id="dlRebox">重新在地图框选</button>';
      openSheet(h);
      var ni = $('dlNameInp');
      if (ni) ni.oninput = function () { customName = ni.value; };
      $('sheetBody').querySelectorAll('[data-dlsrc]').forEach(function (btn) {
        btn.onclick = function () { selSrc = btn.dataset.dlsrc; renderDlSheet(); };
      });
      $('sheetBody').querySelectorAll('[data-dlz]').forEach(function (btn) {
        btn.onclick = function () {
          var p = btn.dataset.dlz.split('-');
          minZ = parseInt(p[0], 10); maxZ = parseInt(p[1], 10);
          renderDlSheet();
        };
      });
      if ($('dlMinDec')) $('dlMinDec').onclick = function () { if (minZ > 10) { minZ--; renderDlSheet(); } };
      if ($('dlMinInc')) $('dlMinInc').onclick = function () { if (minZ < maxZ) { minZ++; renderDlSheet(); } };
      if ($('dlMaxDec')) $('dlMaxDec').onclick = function () { if (maxZ > minZ) { maxZ--; renderDlSheet(); } };
      if ($('dlMaxInc')) $('dlMaxInc').onclick = function () { if (maxZ < (b.max || 18)) { maxZ++; renderDlSheet(); } };
      if ($('dlRebox')) $('dlRebox').onclick = function () { clearPreview(); startTileRectSelect(); };
      if ($('dlAreaGo')) $('dlAreaGo').onclick = function () {
        if (!NATIVE) { toast('仅 App 内可用'); return; }
        if (plan.err) { toast(plan.err); return; }
        if (!plan.urls.length) { toast('框选区域过小，请重新框选'); return; }
        var label = (customName || '').trim() || (b.name + ' · ' + new Date().toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' }));
        var bd = plan.bounds;
        var boundsArr = [[bd.getSouth(), bd.getWest()], [bd.getNorth(), bd.getEast()]];
        var withDem = !$('dlWithDem') || $('dlWithDem').checked;
        var demTiles = withDem ? computeDemTilesForBounds(bd.getSouth(), bd.getWest(), bd.getNorth(), bd.getEast()) : [];
        clearPreview();
        closeSheet();
        toast('开始后台下载约 ' + mbTxt + ' MB' + (demTiles.length ? (' + ' + demTiles.length + ' 块 30m 高程') : '') + '，可自由浏览地图');
        S.pendingArea = {
          label: label, src: selSrc, srcName: b.name,
          urls: plan.urls, z0: plan.z0, z2: plan.z2,
          mb: plan.mb, bounds: boundsArr
        };
        N.downloadTiles(JSON.stringify(plan.urls));
        if (demTiles.length && NATIVE && typeof N.downloadDemTiles === 'function') {
          N.downloadDemTiles(JSON.stringify(demTiles));
        }
      };
    }
    renderDlSheet();
  }

  /* ---------- 沿轨迹缓冲带离线地图下载（省 70%-85% 瓦片） ---------- */
  function lon2tileX(lon, z) { return Math.floor((lon + 180) / 360 * Math.pow(2, z)); }
  function lat2tileY(lat, z) {
    var rad = lat * Math.PI / 180;
    return Math.floor((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2 * Math.pow(2, z));
  }

  function calcTrackCorridorTiles(t, bufM, maxZ) {
    var b = BASE[S.src];
    if (!b) return { error: '当前为本地离线包，无需再次下载', urls: [], z0: 12, z2: 16 };
    var tk = b.tdt ? (localStorage.getItem('tdt_tk') || '').trim() : '';
    if (b.tdt && !tk) return { error: '请先在设置中配置天地图 Token', urls: [], z0: 12, z2: 16 };

    var baseTpl = b.tdt ? b.url.replace('{tk}', encodeURIComponent(tk)) : b.url;
    var lblTpl = null;
    if (b.tdt) {
      var lblLayer = (S.src === 'tdt_ter') ? 'cta' : 'cia';
      lblTpl = 'https://t{s}.tianditu.gov.cn/' + lblLayer + '_w/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=' +
        lblLayer + '&STYLE=default&TILEMATRIXSET=w&FORMAT=tiles&TILEMATRIX={z}&TILEROW={y}&TILECOL={x}&tk=' + encodeURIComponent(tk);
    }

    var pts = (t && t.points) ? t.points : [];
    var samples = [];
    var stepM = Math.max(180, bufM * 0.55);
    var prev = null;
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i];
      if (!p || p.gap || p.la == null) { prev = null; continue; }
      var cur = disp(p.la, p.lo);
      if (!prev) {
        samples.push(cur);
        prev = cur;
      } else {
        var dm = Geo.dist([prev[0], prev[1]], [cur[0], cur[1]]);
        if (dm > stepM) {
          var steps = Math.min(80, Math.ceil(dm / stepM));
          for (var s = 1; s <= steps; s++) {
            var f = s / steps;
            samples.push([prev[0] + (cur[0] - prev[0]) * f, prev[1] + (cur[1] - prev[1]) * f]);
          }
          prev = cur;
        } else if (dm >= stepM * 0.45) {
          samples.push(cur);
          prev = cur;
        }
      }
    }
    if (!samples.length) return { error: '轨迹没有有效坐标点', urls: [], z0: 12, z2: 16 };

    var z0 = 12, z2 = Math.min(maxZ || 16, b.max || 18);
    if (z0 > z2) z0 = z2;
    var urls = [], seen = {};
    var MAX_TILES = 4500;
    var capped = false;

    for (var z = z0; z <= z2; z++) {
      var maxIdx = Math.pow(2, z) - 1;
      for (var k = 0; k < samples.length; k++) {
        var la = samples[k][0], lo = samples[k][1];
        var dLat = bufM / 111320;
        var dLon = bufM / (111320 * Math.max(0.2, Math.cos(la * Math.PI / 180)));
        var x0 = Math.max(0, lon2tileX(lo - dLon, z));
        var x1 = Math.min(maxIdx, lon2tileX(lo + dLon, z));
        var y0 = Math.max(0, lat2tileY(la + dLat, z));
        var y1 = Math.min(maxIdx, lat2tileY(la - dLat, z));
        for (var x = x0; x <= x1; x++) {
          for (var y = y0; y <= y1; y++) {
            var key = z + '/' + x + '/' + y;
            if (seen[key]) continue;
            seen[key] = 1;
            urls.push(expandUrl(baseTpl, x, y, z, b.sub || 'abc'));
            if (lblTpl) urls.push(expandUrl(lblTpl, x, y, z, '01234567'));
            if (urls.length >= MAX_TILES) { capped = true; break; }
          }
          if (capped) break;
        }
        if (capped) break;
      }
      if (capped) break;
    }
    return { urls: urls, z0: z0, z2: z2, capped: capped, baseName: b.name, isStrictSrc: (S.src === 'osm' || S.src === 'topo') };
  }

  function openTrackOfflineSheet(t) {
    var bufM = 500, maxZ = 16, _corrPushed = false;
    function renderBody() {
      var res = calcTrackCorridorTiles(t, bufM, maxZ);
      var mb = Math.max(1, Math.round(res.urls.length * 22 / 1024));
      var h = '<h3>下载沿线离线图</h3>' +
        '<div class="corr-sub">' + Geo.esc(t.name) + ' · 当前底图：<b>' + Geo.esc(res.baseName || '本地包') + '</b></div>';
      if (res.isStrictSrc) {
        h += '<div class="corr-warn">提示：OpenStreetMap / OpenTopoMap 官方源对批量下载限流较严，建议优先切至高德、Esri 或天地图缓存。</div>';
      }
      h += '<div class="section">沿线缓冲宽度</div><div class="corr-seg">' +
        '<button class="segBtn ' + (bufM === 500 ? 'on' : '') + '" id="cb500">左右 500m（推荐）</button>' +
        '<button class="segBtn ' + (bufM === 1000 ? 'on' : '') + '" id="cb1000">左右 1km</button></div>';
      h += '<div class="section">缩放清晰度</div><div class="corr-seg">' +
        '<button class="segBtn ' + (maxZ === 16 ? 'on' : '') + '" id="cz16">12–16 级（清晰省空间）</button>' +
        '<button class="segBtn ' + (maxZ === 17 ? 'on' : '') + '" id="cz17">12–17 级（超清）</button></div>';

      if (res.error) {
        h += '<div class="empty">' + Geo.esc(res.error) + '</div>';
      } else {
        h += '<div class="corr-stat">' +
          '<div><b>' + res.urls.length + '</b><small>去重瓦片数' + (res.capped ? '（已限上限）' : '') + '</small></div>' +
          '<div><b>约 ' + mb + ' MB</b><small>预计占用空间</small></div>' +
          '<div><b>' + res.z0 + '–' + res.z2 + ' 级</b><small>缩放范围</small></div>' +
          '</div>' +
          '<div id="corrProg" class="corr-prog hidden"><div class="corr-pbar"><i id="corrFill"></i></div><small id="corrTxt">准备下载…</small></div>' +
          '<button class="btn-wide" id="corrStart">开始下载沿线离线图</button>';
      }
      if (!_corrPushed) { _corrPushed = true; openSub(h, function () { renderTrackDetail(t); }); } else { openSheet(h, $('sheet').classList.contains('page')); }

      if ($('cb500')) $('cb500').onclick = function () { bufM = 500; renderBody(); };
      if ($('cb1000')) $('cb1000').onclick = function () { bufM = 1000; renderBody(); };
      if ($('cz16')) $('cz16').onclick = function () { maxZ = 16; renderBody(); };
      if ($('cz17')) $('cz17').onclick = function () { maxZ = 17; renderBody(); };
      if ($('corrStart')) $('corrStart').onclick = function () {
        if (!NATIVE) { toast('仅 App 内可用'); return; }
        if (!res.urls.length) return;
        var prog = $('corrProg');
        if (prog) prog.classList.remove('hidden');
        $('corrStart').disabled = true;
        $('corrStart').textContent = '后台下载中…';
        S.pendingArea = {
          label: t.name + ' (' + (bufM >= 1000 ? '1km' : '500m') + ' · ' + res.z0 + '-' + res.z2 + '级)',
          urls: res.urls, z0: res.z0, z2: res.z2
        };
        N.downloadTiles(JSON.stringify(res.urls));
        toast('开始缓存 ' + res.urls.length + ' 块沿线瓦片，可继续使用地图');
      };
    }
    renderBody();
  }

  window.onTileProgress = function (done, total) {
    var cf = $('corrFill'), ct = $('corrTxt');
    if (cf && total > 0) cf.style.width = Math.min(100, Math.round(done / total * 100)) + '%';
    if (ct) ct.textContent = '已下载 ' + done + ' / ' + total + ' 块';
    if (done % 40 === 0) {
      toast('已下载 ' + done + ' / ' + total);
      if (NATIVE && N.tileCacheInfo) {
        try {
          var ti = JSON.parse(N.tileCacheInfo());
          S.tileCount = ti.count; S.tileBytes = ti.bytes;
          var ci = $('cacheInfo');
          if (ci) ci.textContent = '正在下载… ' + done + ' / ' + total + '，已存 ' + ti.count + ' 块';
        } catch (e) {}
      }
    }
  };
  window.onTileDone = function (ok, total) {
    toast('离线下载完成：' + ok + ' 块新增（共 ' + total + '）');
    if ($('corrFill')) $('corrFill').style.width = '100%';
    if ($('corrTxt')) $('corrTxt').textContent = '下载完成（新增 ' + ok + ' 块）';
    if ($('corrStart')) { $('corrStart').disabled = false; $('corrStart').textContent = '下载完成'; }
    if (S.pendingArea) {
      S.areas = S.areas || [];
      var nowTs = Date.now();
      try { localStorage.setItem('offline_last_dl_ts', String(nowTs)); } catch (e) {}
      S.areas.push({
        id: 'a' + nowTs, ts: nowTs, label: S.pendingArea.label,
        src: S.pendingArea.src || S.src,
        srcName: S.pendingArea.srcName || (BASE[S.src] ? BASE[S.src].name : '地图'),
        urls: S.pendingArea.urls, count: S.pendingArea.urls.length,
        z0: S.pendingArea.z0, z2: S.pendingArea.z2,
        mb: S.pendingArea.mb || (S.pendingArea.urls.length * 22 / 1024),
        bounds: S.pendingArea.bounds || null,
        ts: Date.now()
      });
      DB.setMeta('areas', S.areas);
      S.pendingArea = null;
    }
    renderLayers();
  };

  window.onTilesDeleted = function () {
    toast('区域已删除');
    if (NATIVE && N.tileCacheInfo) {
      try {
        var ti = JSON.parse(N.tileCacheInfo());
        S.tileCount = ti.count; S.tileBytes = ti.bytes;
      } catch (e) {}
    }
    renderLayers();
  };
  window.onTileCacheCleared = function () { toast('离线缓存已清空'); renderLayers(); };

  function setBasePack(pack) {
    var c = S.map.getCenter();
    var w = undisp(c.lat, c.lng), z = S.map.getZoom();
    S.src = 'pack:' + pack.id;
    S.gcj = !!pack.gcj;
    if (S.layer) S.map.removeLayer(S.layer);
    var maxZ = pack.maxzoom && pack.maxzoom > 2 ? pack.maxzoom : 18;
    S.layer = L.tileLayer('https://offline.fieldmap/' + pack.id + '/{z}/{x}/{y}.png', {
      maxZoom: maxZ, minZoom: 2, attribution: (pack.name || '离线包'), keepBuffer: 3, tileSize: 256
    }).addTo(S.map);
    S.map.setMaxZoom(maxZ);
    $('tSub').textContent = (pack.name || pack.id) + ' · 离线';
    DB.setMeta('src', S.src);
    var d = disp(w[0], w[1]);
    S.map.setView(d, Math.min(z, maxZ), { animate: false });
    renderAll();
  }

  /* ---------- 轨迹绘制 ---------- */
  function polyOf(pts, color, weight) {
    var segs = [], cur = [];
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i];
      if (p.gap) { if (cur.length > 1) segs.push(cur); cur = []; continue; }
      cur.push(disp(p.la, p.lo));
    }
    if (cur.length > 1) segs.push(cur);
    var group = L.layerGroup();
    segs.forEach(function (s) {
      var w0 = weight || 4;
      L.polyline(s, { color: '#141916', weight: w0 + 2.8, opacity: .72, lineJoin: 'round', lineCap: 'round', interactive: false }).addTo(group);
      L.polyline(s, { color: color, weight: w0, opacity: .96, lineJoin: 'round', lineCap: 'round' }).addTo(group);
    });
    return group;
  }

  // 按数值分档着色（海拔 / 速度）
  var GRAD = ['#2f6df6', '#38b6ff', '#FF6B2B', '#ffd12e', '#ff8a3d', '#ff4d4f'];

  function polyGrad(pts, vals) {
    var group = L.layerGroup();
    if (!pts.length) return group;
    var vmin = Infinity, vmax = -Infinity;
    vals.forEach(function (v) { if (v != null && isFinite(v)) { if (v < vmin) vmin = v; if (v > vmax) vmax = v; } });
    if (!isFinite(vmin) || vmax - vmin < 0.0001) return polyOf(pts, GRAD[2], 4.5);
    function bucket(v) {
      if (v == null || !isFinite(v)) return 2;
      var k = Math.floor((v - vmin) / (vmax - vmin) * GRAD.length);
      return Math.max(0, Math.min(GRAD.length - 1, k));
    }
    var step = pts.length > 1000 ? Math.ceil(pts.length / 1000) : 1;
    var runPts = [], runB = null;
    var last = null;
    for (var i = 0; i < pts.length; i += step) {
      var p = pts[i];
      if (p.gap) { if (runPts.length > 1) L.polyline(runPts, { color: GRAD[runB || 2], weight: 4.5, opacity: .95, lineJoin: 'round' }).addTo(group); runPts = []; runB = null; last = null; continue; }
      if (!last) { runPts = [disp(p.la, p.lo)]; runB = bucket(vals[i]); last = p; continue; }
      var b = bucket(vals[i]);
      if (b !== runB && runPts.length >= 4) {
        runPts.push(disp(p.la, p.lo));
        L.polyline(runPts, { color: GRAD[runB || 2], weight: 4.5, opacity: .95, lineJoin: 'round' }).addTo(group);
        runPts = [disp(p.la, p.lo)]; runB = b;
      } else {
        runPts.push(disp(p.la, p.lo));
      }
      last = p;
    }
    if (runPts.length > 1) L.polyline(runPts, { color: GRAD[runB || 2], weight: 4.5, opacity: .95, lineJoin: 'round' }).addTo(group);
    return group;
  }

  function renderAll() {
    // 已有轨迹重画（切换底图后坐标系变了）
    Object.keys(S.trackLayers).forEach(function (id) {
      var lyr = S.trackLayers[id], t = byId(id);
      if (t) { lyr.clearLayers(); polyOf(t.points, '#4ea1ff', 4).eachLayer(function (l) { lyr.addLayer(l); }); }
    });
    drawPos();
    if (S.rec && S.rec.layer) { S.rec.layer.clearLayers(); polyOf(S.rec.points, '#FF6B2B', 5).eachLayer(function (l) { S.rec.layer.addLayer(l); }); }
  }

  function on(id, fn) { var el = document.getElementById(id); if (el) el.onclick = fn; return el; }

  function byId(id) { for (var i = 0; i < S.tracks.length; i++) if (S.tracks[i].id === id) return S.tracks[i]; return null; }

  /* ---------- 位置 ---------- */
  function drawPos() {
    if (!S.lastFix) return;
    var la = S.lastFix.la, lo = S.lastFix.lo, d = disp(la, lo);
    if (!S.pos) {
      var icon = L.divIcon({
        className: '', iconSize: [64, 64], iconAnchor: [32, 32],
        html: '<div class="me">' +
                '<div class="me-rot"><div class="me-beam"></div></div>' +
                '<div class="me-dot"></div>' +
              '</div>'
      });
      S.pos = L.marker(d, { icon: icon, interactive: false, zIndexOffset: 1000 }).addTo(S.map);
      S.accCircle = L.circle(d, { radius: S.lastFix.ac || 10, color: '#2e8bff', weight: 1,
        opacity: .45, fillColor: '#2e8bff', fillOpacity: .10 }).addTo(S.map);
      applyHeading();
    if (S.nav) updateNav({ la: p.la, lo: p.lo });
    } else {
      S.pos.setLatLng(d);
      S.accCircle.setLatLng(d);
      S.accCircle.setRadius(Math.max(5, S.lastFix.ac || 10));
    }
  }

  // 朝向：优先绝对真北罗盘（圆周平滑滤波 + 1.5° 死区 + 连续最短路径防跨北甩圈），移动中优先 GPS 航向
  var COMPASS_UNWRAPPED = null;
  var COMPASS_LAST_TS = 0;
  var COMPASS_HAS_ABS = false;

  function drawCompass() {
    var el = document.querySelector('.rose');
    if (!el) return;
    var deg = COMPASS_UNWRAPPED == null ? (S.heading == null ? 0 : S.heading) : COMPASS_UNWRAPPED;
    el.style.transform = 'rotate(' + (-deg).toFixed(1) + 'deg)';
    var box = $('compassBox');
    if (box) box.style.opacity = S.heading == null ? '.45' : '1';
  }

  function applyHeading() {
    drawCompass();
    if (!S.pos || !S.pos._icon) return;
    var rot = S.pos._icon.querySelector('.me-rot');
    if (!rot) return;
    if (S.heading == null) { rot.style.opacity = '0'; return; }
    rot.style.opacity = '1';
    var deg = COMPASS_UNWRAPPED == null ? S.heading : COMPASS_UNWRAPPED;
    rot.style.transform = 'rotate(' + deg.toFixed(1) + 'deg)';
  }

  function setHeading(deg, src) {
    if (deg == null || isNaN(deg)) return;
    var target = ((deg % 360) + 360) % 360;
    if (S.heading == null || COMPASS_UNWRAPPED == null) {
      S.heading = target;
      COMPASS_UNWRAPPED = target;
    } else {
      // Shortest signed angular delta in [-180, +180]
      var diff = ((target - S.heading + 540) % 360) - 180;
      if (src === 'compass') {
        if (Math.abs(diff) < 1.5) return; // deadzone filters micro magnetic jitter
        var alpha = Math.abs(diff) > 35 ? 0.35 : 0.18; // responsive on real turns, smooth on noise
        diff *= alpha;
      }
      S.heading = ((S.heading + diff) % 360 + 360) % 360;
      COMPASS_UNWRAPPED += diff;
    }
    S.headingSrc = src;
    applyHeading();
    if (S.nav && S.lastFix) updateNav(S.lastFix);
  }

  function startCompass() {
    function onOrient(e, isAbsEv) {
      var now = Date.now();
      if (now - COMPASS_LAST_TS < 45) return; // cap at ~22Hz to keep GPU silky & calm
      var abs = null;
      if (typeof e.webkitCompassHeading === 'number' && !isNaN(e.webkitCompassHeading)) {
        abs = e.webkitCompassHeading;
      } else if ((isAbsEv || e.absolute) && typeof e.alpha === 'number' && !isNaN(e.alpha)) {
        abs = (360 - e.alpha) % 360;
        if (isAbsEv) COMPASS_HAS_ABS = true;
      }
      if (abs == null) return;
      if (!isAbsEv && COMPASS_HAS_ABS) return; // never fight deviceorientationabsolute
      if (S.moving && S.headingSrc === 'gps') return;
      COMPASS_LAST_TS = now;
      setHeading(abs, 'compass');
    }
    if ('ondeviceorientationabsolute' in window) {
      window.addEventListener('deviceorientationabsolute', function (e) { onOrient(e, true); });
    }
    window.addEventListener('deviceorientation', function (e) { onOrient(e, false); });
  }

  function onFix(p) {
    S.lastFix = { la: p.la, lo: p.lo, ac: p.ac, al: p.al, t: p.t };
    if (p.bp) S.lastBp = p.bp;
    var spd = p.sp != null ? p.sp : 0;
    S.moving = spd > 1.0 || (!!S.rec && S.rec.anchor && Geo.dist(
      [S.rec.anchor.la, S.rec.anchor.lo], [p.la, p.lo]) > 6 && Date.now() - S.rec.anchor.t < 8000);
    if (p.br != null && spd > 0.8) setHeading(p.br, 'gps');
    drawPos();
    if (!S.didZoom && !Object.keys(S.trackLayers).length) {
      S.map.setView(disp(p.la, p.lo), 15, { animate: false }); S.didZoom = true;
    }
    if (S.follow) S.map.panTo(disp(p.la, p.lo), { animate: true, duration: .3 });
    if (S.rec) {
      var ba = (p.bp && S.rec.p0) ? baroAlt(p.bp, S.rec.p0) : null;
      var show = ba != null ? ba : p.al;
      $('hudAlt').textContent = show != null ? Math.round(show) : '—';
    }
  }
  window.onFix = onFix;
  window.onGpsState = function (d) {
    if (!d) return;
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { return; } }
    if (d.stopped) { finishFromNotification(d); return; }
    if (!S.rec) return;
    if (d.paused && !S.rec.paused) pauseRec();
    else if (!d.paused && S.rec.paused) resumeRec();
  };

  // 从通知栏「结束保存」结束
  function finishFromNotification(d) {
    if (!S.rec) { toast('已结束记录'); return; }
    stopSync();
    if (tickT) { clearInterval(tickT); tickT = null; }
    var pts = filterPoints(d.points || []).points;
    var startedAt = d.startedAt || S.rec.startedAt;
    if (S.rec.layer) S.map.removeLayer(S.rec.layer);
    S.rec = null;
    S.hrLast = null;
    if ($('btnPhoto')) $('btnPhoto').classList.add('hidden');
    if ($('btnPause')) $('btnPause').classList.add('hidden');
    $('btnRecord').classList.remove('recording', 'paused');
    $('btnRecord').querySelector('b').textContent = '开始记录';
    $('hud').classList.add('hidden');
    showRecPanel(false);
    if (!pts.length) { toast('这段记录几乎没有移动，未保存'); return; }
    var t = {
      id: 't' + Date.now(), kind: 'track', rawPoints: (rawPts || []).slice(0, 6000), name: (customName && customName.trim()) ? customName.trim() : ('徒步 ' + fmtNow()), created: startedAt,
      ended: d.endedAt || Date.now(), points: pts, dist: Geo.trackDist(pts),
      dur: (d.endedAt || Date.now()) - startedAt
    };
    S.tracks.unshift(t);
    DB.putTrack(t);
    S.photos.forEach(function (ph) {
      if (ph.sessionId && ph.sessionId === S.sessionId && !ph.trackId) { ph.trackId = t.id; DB.putPhoto(ph); }
    });
    showTrackOnMap(t);
    toast('已保存：' + Geo.fmtKm(t.dist) + ' 公里');
  }

  function startWatch() {
    if (!navigator.geolocation) return;
    if (S.watchId != null) return;
    S.watchId = navigator.geolocation.watchPosition(function (pos) {
      onFix({ la: pos.coords.latitude, lo: pos.coords.longitude, ac: pos.coords.accuracy,
              al: pos.coords.altitude, t: pos.timestamp });
    }, function (err) {
      if (err.code === 1) toast('没有定位权限，请在系统设置里允许');
    }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
  }

  function locate(fly) {
    if (NATIVE) { if (!N.hasPermission()) { N.askPermission(); return; } }
    startWatch();
    if (S.lastFix && fly !== false) {
      S.follow = true; $('btnLocate').classList.add('on');
      S.map.setView(disp(S.lastFix.la, S.lastFix.lo), Math.max(S.map.getZoom(), 15), { animate: true });
    } else {
      if (NATIVE && N.locateOnce) N.locateOnce();   // 只探一次位置，不启动记录
      toast('正在定位…');
    }
  }

  /* ---------- 记录 ---------- */
  function fmtNow() {
    var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return p(d.getMonth() + 1) + '/' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
  }

  function startRec() {
    if (NATIVE && !N.hasPermission()) { N.askPermission(); toast('需要定位权限'); return; }
    try {
      if (NATIVE && typeof N.isBatteryOptIgnored === 'function' && !N.isBatteryOptIgnored() && localStorage.getItem('bat_opt_hinted') !== '1') {
        localStorage.setItem('bat_opt_hinted', '1');
        dialog({
          title: '开启后台防杀保护',
          msg: '为防止息屏爬山时被系统清理后台导致断轨，建议将「山脊」设为无限制后台运行。',
          ok: '一键去设置',
          cancel: '先直接记录'
        }).then(function (ok) {
          if (ok && typeof N.requestIgnoreBatteryOpt === 'function') N.requestIgnoreBatteryOpt();
        });
      }
    } catch (eBat) {}
    closeSheet();
    S.rec = { raw: [], points: [], startedAt: Date.now(), paused: false, ended: false,
              drop: 0, pausedTotal: 0, pausedAt: 0, p0: 0, layer: L.layerGroup().addTo(S.map) };
    S.lastT = 0;
    S.lastSpokenKm = 0;
    S.sessionId = 's' + Date.now();
    if ($('btnPhoto')) $('btnPhoto').classList.add('hidden');
    if ($('btnPause')) $('btnPause').classList.add('hidden');
    $('btnRecord').classList.add('recording');
    $('btnRecord').querySelector('b').textContent = '记录中';
    $('hud').classList.add('hidden');
    showRecPanel(true);
    S.follow = true; $('btnLocate').classList.add('on');
    if (NATIVE) { N.startTrack(); } else { startWatch(); }
    if (S.hr.addr && !S.hr.on && NATIVE) N.hrConnect(S.hr.addr);
    startSync();
    tick();
    toast('开始记录');
  }

  function startSync() {
    stopSync();
    S.syncTimer = setInterval(function () {
      if (!S.rec) return;
      var data = NATIVE ? JSON.parse(N.sync(S.lastT)) : null;
      if (data && data.points) appendPoints(data.points);
      updateHud();
    }, 1500);
  }
  function stopSync() { if (S.syncTimer) { clearInterval(S.syncTimer); S.syncTimer = null; } }

  // 距离过滤：锚点 + 隐含速度，挡住 GPS 原地漂移造成的假里程
  var ANCHOR_MIN = 6;      // 离锚点至少这么远才接受（米）
  var ANCHOR_MAX = 18;     // 精度差时放宽上限
  var MIN_SPEED = 0.55;    // 隐含速度下限 m/s（约 2 km/h）
  var MAX_SPEED = 45;      // 隐含速度上限 m/s（约 160 km/h，防瞬移）
  var MAX_ACC = 25;        // 精度差于这个直接丢
  var MAX_JUMP = 60;       // 单段位移超过这个且速度过快，判定跳变

  // 气压换算海拔：44330*(1-(p/p0)^0.1903)，p0 由首个 GPS 海拔校准
  var BARO_EXP = 0.1903;
  function baroAlt(bp, p0) {
    if (!bp || !p0) return null;
    return 44330 * (1 - Math.pow(bp / p0, BARO_EXP));
  }

  function calibrateBaro(p) {
    if (!S.rec || S.rec.p0) return;
    if (p.bp && p.al != null && p.al > -100 && p.al < 9000) {
      S.rec.p0 = p.bp / Math.pow(1 - p.al / 44330, 1 / BARO_EXP);
      S.baroCal = true;
    }
  }

  function attachBaro(list) {
    if (!S.rec || !S.rec.p0) return list;
    list.forEach(function (p) {
      if (p.bp && p.bal == null) {
        var a = baroAlt(p.bp, S.rec.p0);
        if (a != null) p.bal = a;
      }
    });
    return list;
  }

  // 纯函数：原始点列 -> 干净点列（实时显示与保存共用同一套规则）
  function filterPoints(raw) {
    var out = [], anchor = null, dropped = 0, gotGps = false;
    for (var i = 0; i < raw.length; i++) {
      var p = raw[i];
      if (p == null || p.la == null) continue;
      if (p.ac != null && p.ac > MAX_ACC) { dropped++; continue; }
      if (p.src === 'n' && gotGps) { dropped++; continue; }
      if (!anchor) {
        out.push({ la: p.la, lo: p.lo, al: p.al, ac: p.ac, t: p.t, bp: p.bp, bal: p.bal, hr: p.hr, sig: p.sig });
        anchor = out[0];
        if (p.src === 'g') gotGps = true;
        continue;
      }
      if (p.t <= anchor.t) continue;
      var d = Geo.dist([anchor.la, anchor.lo], [p.la, p.lo]);
      var dt = (p.t - anchor.t) / 1000;
      var v = d / dt;
      var thr = Math.max(ANCHOR_MIN, Math.min(ANCHOR_MAX, (p.ac || 8) * 0.9));
      if (d < thr) continue;
      if (v < MIN_SPEED) { dropped++; continue; }
      if (v > MAX_SPEED) { dropped++; continue; }
      if (d > MAX_JUMP && v > 6) { dropped++; continue; }
      out.push({ la: p.la, lo: p.lo, al: p.al, ac: p.ac, t: p.t, bp: p.bp, bal: p.bal, hr: p.hr, sig: p.sig });
      anchor = out[out.length - 1];
      if (p.src === 'g') gotGps = true;
    }
    return { points: out, dropped: dropped };
  }

  function appendPoints(pts) {
    var changed = false;
    for (var i = 0; i < pts.length; i++) {
      var q = pts[i];
      if (q == null || q.la == null) continue;
      if (q.t <= S.lastT) continue;
      S.lastT = q.t;
      calibrateBaro(q);
      if (q.hr == null && S.hrLast) q.hr = S.hrLast;
      S.rec.raw.push(q);
      changed = true;
    }
    if (!changed) return;
    var f = filterPoints(S.rec.raw);
    attachBaro(f.points);
    S.rec.points = f.points;
    S.rec.drop = f.dropped;
    S.rec.layer.clearLayers();
    polyOf(S.rec.points, '#FF6B2B', 5).eachLayer(function (l) { S.rec.layer.addLayer(l); });
    updateHud();
    var kmNow = Math.floor(Geo.trackDist(S.rec.points) / 1000);
    if (kmNow > (S.lastSpokenKm || 0)) {
      S.lastSpokenKm = kmNow;
      speak('已走 ' + kmNow + ' 公里，用时 ' + Geo.fmtDur(activeMs()));
    }
  }

  var tickT = null;
  function tick() {
    if (tickT) clearInterval(tickT);
    tickT = setInterval(function () {
      if (!S.rec) return;
      if (!S.rec.paused) $('hudTime').textContent = Geo.fmtDur(activeMs());
    }, 1000);
  }

  function fmtHms(ms) {
    var s = Math.max(0, Math.floor((ms || 0) / 1000));
    var h = Math.floor(s / 3600);
    var m = Math.floor((s % 3600) / 60);
    var sec = s % 60;
    var pad = function (n) { return n < 10 ? '0' + n : '' + n; };
    return pad(h) + ':' + pad(m) + ':' + pad(sec);
  }
  function fmtPace(distM, ms) {
    if (!distM || distM < 50 || !ms || ms < 5000) return "--'--''";
    var secPerKm = (ms / 1000) / (distM / 1000);
    if (secPerKm > 5999 || !isFinite(secPerKm)) return "--'--''";
    var m = Math.floor(secPerKm / 60);
    var s = Math.round(secPerKm % 60);
    if (s === 60) { m++; s = 0; }
    return m + "'" + (s < 10 ? '0' + s : s) + "''";
  }
  function syncRecPanelHeight() {
    var rp = $('recPanel');
    if (!rp || rp.classList.contains('hidden')) {
      document.body.style.removeProperty('--rp-h');
      return;
    }
    requestAnimationFrame(function () {
      var h = rp.offsetHeight || 0;
      if (h > 0) document.body.style.setProperty('--rp-h', h + 'px');
    });
  }
  function calcLiveStats(pts) {
    var gain = 0, loss = 0, maxAl = null, minAl = null, lastRef = null;
    var alts = [];
    var TH = 3.5; // 3.5m hysteresis filter to eliminate GPS elevation jitter
    for (var i = 0; i < (pts || []).length; i++) {
      var p = pts[i];
      if (!p || p.gap) { lastRef = null; continue; }
      var a = (p.bal != null && isFinite(p.bal)) ? p.bal : ((p.al != null && isFinite(p.al)) ? p.al : null);
      if (a == null) continue;
      alts.push(a);
      if (maxAl == null || a > maxAl) maxAl = a;
      if (minAl == null || a < minAl) minAl = a;
      if (lastRef == null) { lastRef = a; continue; }
      var diff = a - lastRef;
      if (diff >= TH) { gain += diff; lastRef = a; }
      else if (diff <= -TH) { loss += -diff; lastRef = a; }
    }
    // Instant speed from last valid segment (within 20s)
    var curSpd = 0;
    if (pts && pts.length >= 2) {
      var p2 = pts[pts.length - 1], p1 = pts[pts.length - 2];
      if (p1 && p2 && !p1.gap && !p2.gap && p2.t > p1.t && (Date.now() - p2.t) < 25000) {
        var dt = (p2.t - p1.t) / 1000;
        if (dt >= 0.8) {
          var dm = Geo.dist([p1.la, p1.lo], [p2.la, p2.lo]);
          var kmh = (dm / dt) * 3.6;
          if (kmh < 45) curSpd = kmh;
        }
      }
    }
    return { gain: Math.round(gain), loss: Math.round(loss), maxAl: maxAl, minAl: minAl, alts: alts, curSpd: curSpd };
  }

  var S_ELE_CHART_MODE = 'rec'; // 'rec' | 'nav'
  (function bindEleModeBtn() {
    var b = $('rpEleModeBtn');
    if (!b || b._bound) return;
    b._bound = true;
    b.onclick = function (e) {
      e.stopPropagation();
      S_ELE_CHART_MODE = (S_ELE_CHART_MODE === 'nav') ? 'rec' : 'nav';
      updateHud();
    };
  })();

  function drawNavFullEleChart(cv, ctx, w, h, meta) {
    var navTrk = S.nav && (S.nav.t || S.nav.track);
    if (!navTrk || !navTrk.points || navTrk.points.length < 2) return false;
    var pts = navTrk.points;
    var alts = [], idxs = [], minA = 1e9, maxA = -1e9;
    var step = pts.length > 260 ? Math.ceil(pts.length / 260) : 1;
    var bestOrig = 0, bestD = 1e18;
    if (S.lastFix) {
      for (var bi = 0; bi < pts.length; bi++) {
        var bp = pts[bi];
        if (!bp || bp.gap || bp.la == null) continue;
        var dd = Geo.dist([S.lastFix.la, S.lastFix.lo], [bp.la, bp.lo]);
        if (dd < bestD) { bestD = dd; bestOrig = bi; }
      }
    }
    var curSample = 0, bestSampleDiff = 1e9;
    for (var i = 0; i < pts.length; i += step) {
      var p = pts[i];
      if (!p || p.gap) continue;
      var a = (p.bal != null ? p.bal : p.al);
      if (a == null || !isFinite(a)) continue;
      if (Math.abs(i - bestOrig) < bestSampleDiff) { bestSampleDiff = Math.abs(i - bestOrig); curSample = alts.length; }
      alts.push(a); idxs.push(i);
      if (a < minA) minA = a;
      if (a > maxA) maxA = a;
    }
    if (alts.length < 2) return false;
    var span = Math.max(20, maxA - minA);
    var padX = 8, padY = 10, gw = w - padX * 2, gh = h - padY * 2;
    function px(idx) { return padX + (idx / (alts.length - 1)) * gw; }
    function py(a) { return padY + gh - ((a - minA) / span) * gh; }

    // Full route remaining background curve
    ctx.beginPath();
    for (var k = 0; k < alts.length; k++) {
      var x = px(k), y = py(alts[k]);
      if (k === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    ctx.strokeStyle = 'rgba(130, 145, 138, 0.55)';
    ctx.lineWidth = 1.8;
    ctx.stroke();

    // Completed portion filled in mountain green
    if (curSample > 0) {
      ctx.beginPath();
      ctx.moveTo(px(0), padY + gh);
      for (var c = 0; c <= curSample; c++) ctx.lineTo(px(c), py(alts[c]));
      ctx.lineTo(px(curSample), padY + gh);
      ctx.closePath();
      ctx.fillStyle = 'rgba(112, 167, 123, 0.28)';
      ctx.fill();

      ctx.beginPath();
      for (var c2 = 0; c2 <= curSample; c2++) {
        if (c2 === 0) ctx.moveTo(px(c2), py(alts[c2])); else ctx.lineTo(px(c2), py(alts[c2]));
      }
      ctx.strokeStyle = '#70A77B';
      ctx.lineWidth = 2.4;
      ctx.stroke();
    }

    // Current position glowing marker
    var cx = px(curSample), cy = py(alts[curSample]);
    ctx.beginPath();
    ctx.setLineDash([3, 3]);
    ctx.moveTo(cx, cy); ctx.lineTo(cx, padY + gh);
    ctx.strokeStyle = 'rgba(255, 107, 43, 0.65)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.beginPath(); ctx.arc(cx, cy, 5.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255, 107, 43, 0.28)'; ctx.fill();
    ctx.beginPath(); ctx.arc(cx, cy, 3.2, 0, Math.PI * 2);
    ctx.fillStyle = '#FF6B2B'; ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.2; ctx.stroke();

    var nm = getNavMetrics();
    var curAl = Math.round(alts[curSample]);
    if (meta) meta.textContent = '当前 ' + curAl + 'm · 剩 ' + nm.remDistTxt + ' ' + nm.remGainTxt;
    return true;
  }

  function drawLiveEleChart(alts, minAl, maxAl) {
    var cv = $('rpEleCanvas');
    if (!cv) return;
    var hasNav = !!(S.nav && (S.nav.t || S.nav.track));
    var modeBtn = $('rpEleModeBtn');
    var titleEl = $('rpEleTitle');
    if (modeBtn) {
      modeBtn.classList.toggle('hidden', !hasNav);
      modeBtn.textContent = (hasNav && S_ELE_CHART_MODE === 'nav') ? '切回已走' : '全程导航';
    }
    if (!hasNav) S_ELE_CHART_MODE = 'rec';
    if (titleEl) titleEl.textContent = (hasNav && S_ELE_CHART_MODE === 'nav') ? '导航全程剖面' : '实时海拔剖面';
    var dpr = window.devicePixelRatio || 1;
    var w = cv.clientWidth || 300, h = cv.clientHeight || 62;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr);
      cv.height = Math.round(h * dpr);
    }
    var ctx = cv.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    var meta = $('rpEleMeta');
    if (hasNav && S_ELE_CHART_MODE === 'nav') {
      if (drawNavFullEleChart(cv, ctx, w, h, meta)) return;
    }
    if (!alts || alts.length < 2) {
      if (meta) meta.textContent = '等待移动采集高程…';
      ctx.strokeStyle = 'rgba(128,128,128,0.28)';
      ctx.setLineDash([4, 4]);
      ctx.beginPath(); ctx.moveTo(6, h * 0.55); ctx.lineTo(w - 6, h * 0.55); ctx.stroke();
      ctx.setLineDash([]);
      return;
    }
    var lo = minAl, hi = maxAl;
    if (hi - lo < 10) { lo -= 5; hi += 5; }
    if (meta) meta.textContent = '当前 ' + Math.round(alts[alts.length - 1]) + 'm · 最高 ' + Math.round(maxAl) + 'm';
    var padX = 6, padY = 8, uw = w - padX * 2, uh = h - padY * 2;
    ctx.beginPath();
    for (var i = 0; i < alts.length; i++) {
      var x = padX + (i / (alts.length - 1)) * uw;
      var y = padY + (1 - (alts[i] - lo) / (hi - lo)) * uh;
      if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
    }
    var isLight = document.body.classList.contains('light');
    var chartLine = getComputedStyle(document.body).getPropertyValue('--chart-line').trim() || (isLight ? '#59654a' : '#c3cbc8');
    ctx.strokeStyle = chartLine;
    ctx.lineWidth = 2.2;
    ctx.lineJoin = 'round';
    ctx.stroke();

    ctx.lineTo(padX + uw, h - 2);
    ctx.lineTo(padX, h - 2);
    ctx.closePath();
    var grad = ctx.createLinearGradient(0, padY, 0, h);
    grad.addColorStop(0, isLight ? 'rgba(89,101,74,0.24)' : 'rgba(195,203,200,0.24)');
    grad.addColorStop(1, 'rgba(195,203,200,0.0)');
    ctx.fillStyle = grad;
    ctx.fill();
  }

  function showRecPanel(show) {
    var rp = $('recPanel'), bb = $('bottomBar');
    if (rp) {
      rp.classList.toggle('hidden', !show);
      if (!show) rp.classList.remove('collapsed', 'is-paused');
    }
    if (bb) bb.classList.toggle('hidden', !!show);
    document.body.classList.toggle('rec-active', !!show);
    if (!show) document.body.classList.remove('rec-paused');
    if (show) {
      syncRecPanelState();
      syncRecPanelHeight();
      requestAnimationFrame(function () {
        var pg = $('rpPager');
        if (pg && pg.clientWidth > 0) pg.scrollLeft = pg.clientWidth;
        var dots = document.querySelectorAll('#rpDots i');
        dots.forEach(function (d, i) { d.classList.toggle('on', i === 1); });
        if (typeof syncRecPagerHeight === 'function') syncRecPagerHeight(1);
      });
    } else {
      document.body.style.removeProperty('--rp-h');
    }
  }
  function syncRecPanelState() {
    if (!S.rec) return;
    var paused = !!S.rec.paused;
    var rp = $('recPanel');
    if (rp) rp.classList.toggle('is-paused', paused);
    document.body.classList.toggle('rec-paused', paused);
    if ($('rpStateTxt')) $('rpStateTxt').textContent = paused ? '徒步暂停中' : '徒步记录中';
    if ($('rpMiniPauseTxt')) $('rpMiniPauseTxt').textContent = paused ? '继续记录' : '长按暂停';
    if ($('rpMiniPauseIco')) $('rpMiniPauseIco').innerHTML = paused ? '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><polygon points="7 5 19 12 7 19"/></svg>' : '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><rect x="7" y="5.5" width="3.6" height="13" rx="1.4"/><rect x="13.4" y="5.5" width="3.6" height="13" rx="1.4"/></svg>';
    if ($('rpActsRec')) $('rpActsRec').classList.toggle('hidden', paused);
    if ($('rpActsPaused')) $('rpActsPaused').classList.toggle('hidden', !paused);
    updateHud();
    syncRecPanelHeight();
  }
  function updateHud() {
    if (!S.rec) return;
    var distM = Geo.trackDist(S.rec.points);
    if (NATIVE && typeof N.setSyncedDist === 'function') { try { N.setSyncedDist(distM); } catch (e) {} }
    var ms = activeMs();
    var kmTxt = Geo.fmtKm(distM);
    var st = calcLiveStats(S.rec.points);
    if ($('hudDist')) $('hudDist').textContent = kmTxt;
    if (!S.rec.paused && $('hudTime')) $('hudTime').textContent = Geo.fmtDur(ms);
    var slotVals = {
      gain: { val: '+' + st.gain, lbl: '累计爬升(m)' },
      time: { val: fmtHms(ms), lbl: '运动耗时' },
      pace: { val: fmtPace(distM, ms), lbl: '平均配速' },
      loss: { val: '-' + st.loss, lbl: '累计下降(m)' },
      spd:  { val: st.curSpd.toFixed(1), lbl: '实时速度 km/h' },
      maxAlt: { val: st.maxAl != null ? (Math.round(st.maxAl) + 'm') : '—', lbl: '最高海拔' },
      vam:  { val: ((ms / 3600000) >= 0.02 && st.gain >= 5) ? (Math.round(st.gain / (ms / 3600000)) + '') : '—', lbl: '爬升率 VAM' },
      hr:   { val: isHrFresh() ? String(S.hr.bpm) : '—', lbl: '实时心率 bpm' },
      acc:  { val: (S.lastFix && S.lastFix.ac != null) ? ('±' + Math.round(S.lastFix.ac) + 'm') : '—', lbl: 'GPS 精度' },
      movTime:  { val: fmtHms(calcMovingMs()), lbl: '移动时间' },
      remDist:  { val: getNavMetrics().remDistTxt, lbl: '剩余距离 km' },
      remGain:  { val: getNavMetrics().remGainTxt, lbl: '剩余爬升 m' },
      eta:      { val: getNavMetrics().etaTxt, lbl: '预计抵达' },
      offTrack: { val: getNavMetrics().offTxt, lbl: '偏离路线 m' },
      sunsetCd: { val: getLiveSunsetShort(), lbl: '日落倒计时' },
      baroTrend:{ val: getBaroTrend().shortTxt, lbl: '气压趋势' },
      windNow:  { val: getLiveWindShort(), lbl: '风速风向' },
      tempNow:  { val: getLiveTempShort(), lbl: '实时气温' },
      slopeNow: { val: getLiveSlopeTxt(), lbl: '当前坡度' },
      eleDiff:  { val: getEleDiffTxt(), lbl: '海拔落差' }
    };
    var slL = slotVals[S_RP_SLOT_L] || slotVals.pace;
    var slL2 = slotVals[S_RP_SLOT_L2] || slotVals.gain;
    var slR = slotVals[S_RP_SLOT_R] || slotVals.time;
    var slR2 = slotVals[S_RP_SLOT_R2] || slotVals.spd;
    if ($('rpDist')) $('rpDist').textContent = kmTxt;
    if ($('rpMiniDist')) $('rpMiniDist').textContent = kmTxt;
    if ($('rpMiniTime')) $('rpMiniTime').textContent = slotVals.time ? slotVals.time.val : '00:00:00';
    if ($('rpMiniPace')) $('rpMiniPace').textContent = slL ? slL.val : "--'--''";
    if ($('rpMiniPaceLbl')) $('rpMiniPaceLbl').textContent = slL ? slL.lbl.replace(/\(.*?\)/g, '') : '平均配速';
    if ($('rpGain')) $('rpGain').textContent = slL.val;
    if ($('rpSlotLLbl')) $('rpSlotLLbl').textContent = slL.lbl.replace(/\(.*?\)/g, '') + ' ▾';
    if ($('rpSlotL2Val')) $('rpSlotL2Val').textContent = slL2.val;
    if ($('rpSlotL2Lbl')) $('rpSlotL2Lbl').textContent = slL2.lbl.replace(/\(.*?\)/g, '') + ' ▾';
    if ($('rpTime')) $('rpTime').textContent = slR.val;
    if ($('rpSlotRLbl')) $('rpSlotRLbl').textContent = slR.lbl.replace(/\(.*?\)/g, '') + ' ▾';
    if ($('rpSlotR2Val')) $('rpSlotR2Val').textContent = slR2.val;
    if ($('rpSlotR2Lbl')) $('rpSlotR2Lbl').textContent = slR2.lbl.replace(/\(.*?\)/g, '') + ' ▾';
    if (typeof S_RP_P2_SLOTS !== 'undefined') {
      for (var pi = 0; pi < 9; pi++) {
        var pk = S_RP_P2_SLOTS[pi] || 'acc';
        var item = slotVals[pk] || slotVals.acc;
        var ve = $('rpP2V' + pi), le = $('rpP2L' + pi);
        if (ve && item) ve.textContent = item.val;
        if (le && item) le.textContent = item.lbl.replace(/\(.*?\)/g, '').trim();
      }
    }
    if ($('rpLoss')) $('rpLoss').textContent = '-' + st.loss + 'm';
    if ($('rpMaxAlt')) $('rpMaxAlt').textContent = st.maxAl != null ? (Math.round(st.maxAl) + 'm') : '—';
    if ($('rpPace')) $('rpPace').textContent = fmtPace(distM, ms);
    if ($('rpSpd')) $('rpSpd').textContent = st.curSpd.toFixed(1);
    var vamEl = $('rpVam');
    if (vamEl) {
      var hrs = ms / 3600000;
      vamEl.textContent = (hrs >= 0.02 && st.gain >= 5) ? (Math.round(st.gain / hrs) + 'm/h') : '—';
    }
    var accEl = $('rpAcc');
    if (accEl) {
      accEl.textContent = (S.lastFix && S.lastFix.ac != null) ? ('±' + Math.round(S.lastFix.ac) + 'm') : '—';
    }
    var rawAlt = ($('hudAlt') && $('hudAlt').textContent) ? $('hudAlt').textContent.trim() : '—';
    if (S.lastFix && (S.lastFix.bal != null || S.lastFix.al != null)) {
      var baseAl = S.lastFix.bal != null ? S.lastFix.bal : S.lastFix.al;
      var resolvedAl = Math.round(baseAl + S_BARO_OFFSET);
      S.lastValidAlt = resolvedAl;
      rawAlt = resolvedAl + 'm';
    } else if (S.lastFix && NATIVE && typeof N.demAt === 'function') {
      try {
        var demAl = N.demAt(S.lastFix.la, S.lastFix.lo);
        if (typeof demAl === 'number' && !isNaN(demAl) && demAl > -500 && demAl < 9000) {
          S.lastValidAlt = Math.round(demAl);
          rawAlt = S.lastValidAlt + 'm';
        }
      } catch (e) {}
    }
    if ((!rawAlt || rawAlt === '—') && S.lastValidAlt != null) {
      rawAlt = S.lastValidAlt + 'm';
    }
    var altTxt = (!rawAlt || rawAlt === '—') ? '待定位' : rawAlt;
    if ($('rpAltChip')) $('rpAltChip').textContent = '海拔 ' + altTxt;
    var hrChip = $('rpHrChip');
    if (hrChip) {
      if (isHrFresh()) {
        hrChip.textContent = S.hr.bpm + ' bpm';
        hrChip.classList.remove('hidden');
      } else {
        hrChip.classList.add('hidden');
      }
    }
    drawLiveEleChart(st.alts, st.minAl, st.maxAl);
  }

  function setPauseIcon(paused) {
    var b = $('btnPause');
    if (!b) return;
    b.classList.toggle('play', !!paused);
    b.innerHTML = paused
      ? '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><path d="M8 5.5l11 6.5-11 6.5z"/></svg>'
      : '<svg viewBox="0 0 24 24" width="22" height="22" fill="currentColor"><rect x="7" y="5.5" width="3.6" height="13" rx="1.6"/><rect x="13.4" y="5.5" width="3.6" height="13" rx="1.6"/></svg>';
  }

  function activeMs() {
    if (!S.rec) return 0;
    var t = Date.now() - S.rec.startedAt - (S.rec.pausedTotal || 0);
    if (S.rec.paused && S.rec.pausedAt) t -= (Date.now() - S.rec.pausedAt);
    return Math.max(0, t);
  }

  function pauseRec(showPanel) {
    if (!S.rec) return;
    setPauseIcon(true);
    S.rec.paused = true;
    S.rec.pausedAt = Date.now();
    $('btnRecord').classList.remove('recording'); $('btnRecord').classList.add('paused');
    $('btnRecord').querySelector('b').textContent = '已暂停';
    if (NATIVE) N.pauseTrack(); else { if (S.watchId != null) { navigator.geolocation.clearWatch(S.watchId); S.watchId = null; } }
    syncRecPanelState();
    if (showPanel === true) renderRecSheet();
  }
  function resumeRec(showPanel) {
    if (!S.rec) return;
    setPauseIcon(false);
    S.rec.paused = false;
    if (S.rec.pausedAt) { S.rec.pausedTotal += Date.now() - S.rec.pausedAt; S.rec.pausedAt = 0; }
    $('btnRecord').classList.remove('paused'); $('btnRecord').classList.add('recording');
    $('btnRecord').querySelector('b').textContent = '记录中';
    if (NATIVE) N.resumeTrack(); else startWatch();
    syncRecPanelState();
    if (showPanel === true) renderRecSheet();
  }

  function stopRec(save, customName) {
    stopSync();
    var final = null;
    if (NATIVE) {
      try {
        var r = N.stopTrack();
        final = r && r !== 'null' ? JSON.parse(r) : null;
      } catch (e) { final = null; }
    }
    var rawPts = (final && final.points && final.points.length) ? final.points : (S.rec ? S.rec.raw : []);
    var pts = filterPoints(rawPts || []).points;
    var startedAt = (final && final.startedAt) || (S.rec && S.rec.startedAt) || Date.now();
    var pausedTotal = (S.rec && S.rec.pausedTotal) || 0;
    var clean = pts.filter(function (p) { return p && p.la != null; })
                   .map(function (p) { return { la: p.la, lo: p.lo, al: p.al, ac: p.ac, t: p.t,
                                                 bp: p.bp, bal: p.bal, hr: p.hr, sig: (p.sig != null && p.sig >= 0) ? p.sig : undefined }; });
    if (S.rec && S.rec.layer) S.map.removeLayer(S.rec.layer);
    S.rec = null;
    S.hrLast = null;
    if ($('btnPhoto')) $('btnPhoto').classList.add('hidden');
    if ($('btnPause')) $('btnPause').classList.add('hidden');
    if ($('btnRecord')) {
      $('btnRecord').classList.remove('recording', 'paused');
      var rb = $('btnRecord').querySelector('b');
      if (rb) rb.textContent = '开始记录';
    }
    if ($('hud')) $('hud').classList.add('hidden');
    showRecPanel(false);
    closeSheet();
    if (clean.length < 2) {
      toast('这段记录几乎没有移动（只有 ' + clean.length + ' 个点），未保存');
      return;
    }
    if (save === false) { toast('已丢弃'); return; }
    var t = {
      id: 't' + Date.now(), name: '轨迹 ' + fmtNow(), created: startedAt,
      ended: Date.now(), points: clean, dist: Geo.trackDist(clean),
      dur: ((final && final.endedAt ? final.endedAt : Date.now()) - startedAt) - pausedTotal
    };
    S.tracks.unshift(t);
    DB.putTrack(t);
    S.photos.forEach(function (ph) {
      if (ph.sessionId && ph.sessionId === S.sessionId && !ph.trackId) { ph.trackId = t.id; DB.putPhoto(ph); }
    });
    showTrackOnMap(t);
    toast('已保存：' + Geo.fmtKm(t.dist) + ' 公里');
    showCelebrateModal(t);
  }

  /* ---------- 轨迹图层 ---------- */
  var PALETTE = ['#D4B66C', '#75A9C9', '#70A77B', '#D66B58', '#FC4C02', '#38bdf8', '#a855f7', '#ffffff'];

  function cumDist(t) {
    if (t._cum) return t._cum;
    var cum = [0], total = 0;
    for (var i = 1; i < t.points.length; i++) {
      var a = t.points[i - 1], b = t.points[i];
      if (b.gap) { cum.push(total); continue; }
      total += Geo.dist([a.la, a.lo], [b.la, b.lo]);
      cum.push(total);
    }
    t._cum = cum;
    return cum;
  }

  var S_CLICK_DOT = null;
  var S_CLICK_TRACK = null;

  function fmtDurCN(ms) {
    if (!ms || ms <= 0) return '—';
    var sec = Math.floor(ms / 1000);
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
    return (h > 0 ? h + '小时' : '') + m + '分' + s + '秒';
  }

  function fmtDateTime(ts) {
    if (!ts) return '—';
    var d = new Date(ts);
    var pad = function (n) { return n < 10 ? '0' + n : '' + n; };
    return d.getFullYear() + '/' + pad(d.getMonth() + 1) + '/' + pad(d.getDate()) + ' ' +
      pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }

  function stripHtmlTags(str) {
    return String(str || '').replace(/<[^>]*>/g, '').trim();
  }

  function hideTrackInfoCard() {
    var card = $('trkInfoCard');
    if (card) card.classList.add('hidden');
    if (S_CLICK_DOT) { S.map.removeLayer(S_CLICK_DOT); S_CLICK_DOT = null; }
    S_CLICK_TRACK = null;
  }

  function onTrackClick(t, latlng) {
    var w = undisp(latlng.lat, latlng.lng);
    var best = 0, bestD = 1e18;
    for (var i = 0; i < t.points.length; i++) {
      var p = t.points[i];
      if (p.gap) continue;
      var d = Geo.dist([w[0], w[1]], [p.la, p.lo]);
      if (d < bestD) { bestD = d; best = i; }
    }
    if (bestD > 260) return;

    var pts = t.points;
    var p = pts[best];
    var cum = cumDist(t);
    var totalKm = (cum[cum.length - 1] / 1000).toFixed(3);
    var clickKm = (cum[best] / 1000).toFixed(3);

    var minAlt = 1e9, maxAlt = -1e9, maxSpd = 0, curSpd = 0;
    for (var j = 0; j < pts.length; j++) {
      var pj = pts[j];
      var el = pj.bal != null ? pj.bal : pj.al;
      if (el != null) { if (el < minAlt) minAlt = el; if (el > maxAlt) maxAlt = el; }
      if (j > 0 && !pj.gap && pj.t && pts[j - 1].t && pj.t > pts[j - 1].t) {
        var spdKmh = ((cum[j] - cum[j - 1]) / ((pj.t - pts[j - 1].t) / 1000)) * 3.6;
        if (spdKmh < 120) {
          if (spdKmh > maxSpd) maxSpd = spdKmh;
          if (j === best) curSpd = spdKmh;
        }
      }
    }
    var curAlt = p.bal != null ? p.bal : p.al;
    var tStart = pts[0] && pts[0].t ? pts[0].t : 0;
    var tEnd = pts[pts.length - 1] && pts[pts.length - 1].t ? pts[pts.length - 1].t : 0;
    var noteClean = stripHtmlTags(t.desc || t.note || '');

    if (S_CLICK_DOT) S.map.removeLayer(S_CLICK_DOT);
    S_CLICK_DOT = L.circleMarker(disp(p.la, p.lo), {
      radius: 7, color: '#ffffff', weight: 2.5, fillColor: '#FC4C02', fillOpacity: 1
    }).addTo(S.map);
    S_CLICK_TRACK = t;

    $('ticTitle').textContent = t.name || '未命名轨迹';
    var lines = [
      '<span>轨迹点：</span>' + pts.length + '（第 ' + (best + 1) + ' 点）',
      '<span>总里程：</span>' + totalKm + ' km（点击处 ' + clickKm + ' km）',
      '<span>当前时间：</span>' + fmtDateTime(p.t),
      '<span>起止时间：</span>' + (tStart ? fmtDateTime(tStart).slice(5) + ' → ' + fmtDateTime(tEnd).slice(11) : '—') +
        (tStart && tEnd > tStart ? ' · 共 ' + fmtDurCN(tEnd - tStart) : ''),
      '<span>海拔范围：</span>' + (minAlt < 1e8 ? Math.round(minAlt) + 'm - ' + Math.round(maxAlt) + 'm' : '—') +
        (curAlt != null ? '（当前 ' + Math.round(curAlt) + 'm）' : ''),
      '<span>速度：</span>最高 ' + maxSpd.toFixed(1) + ' km/h（当前 ' + curSpd.toFixed(1) + ' km/h）'
    ];
    if (noteClean) lines.push('<span>备注：</span>' + Geo.esc(noteClean.slice(0, 80)));

    $('ticBody').innerHTML = lines.join('<br>');
    $('trkInfoCard').classList.remove('hidden');
    showColorBar(t);
  }

  function sigLabel(v) {
    if (v === 3) return '信号良好';
    if (v === 2) return '信号一般';
    if (v === 1) return '弱信号';
    if (v === 0) return '无信号盲区';
    return '未记录';
  }
  function sigColor(v) {
    if (v === 3) return '#30d158';
    if (v === 2) return '#2997ff';
    if (v === 1) return '#ff9f0a';
    if (v === 0) return '#ff453a';
    return '#8e8e93';
  }
  function polySignal(pts) {
    var g = L.layerGroup();
    var seg = [], curCol = null;
    function flush() {
      if (seg.length >= 2) L.polyline(seg, { color: curCol || '#8e8e93', weight: 5, opacity: 0.94, lineCap: 'round' }).addTo(g);
    }
    for (var i = 0; i < (pts || []).length; i++) {
      var p = pts[i];
      if (!p || p.gap || p.la == null) { flush(); seg = []; curCol = null; continue; }
      var col = sigColor(p.sig);
      var pt = disp(p.la, p.lo);
      if (curCol !== null && col !== curCol) {
        seg.push(pt);
        flush();
        seg = [pt];
      } else {
        seg.push(pt);
      }
      curCol = col;
    }
    flush();
    return g;
  }

  function showTrackOnMap(t, noFit) {
    if (S.trackLayers[t.id]) S.map.removeLayer(S.trackLayers[t.id]);
    var mode = t.colorMode || 'single';
    var g;
    if (mode === 'ele') {
      g = polyGrad(t.points, t.points.map(function (p) { return p.al; })).addTo(S.map);
    } else if (mode === 'slope') {
      var cum2 = cumDist(t), grade = t.points.map(function (p, i) {
        if (i === 0 || p.gap) return null;
        var d = cum2[i] - cum2[i - 1];
        var e1 = p.bal != null ? p.bal : p.al;
        var q = t.points[i - 1];
        var e0 = q.bal != null ? q.bal : q.al;
        if (e1 == null || e0 == null || d < 3) return null;
        return (e1 - e0) / d * 100;      // 百分比坡度
      });
      g = polyGrad(t.points, grade).addTo(S.map);
    } else if (mode === 'speed') {
      var cum = cumDist(t), sp = t.points.map(function (p, i) {
        if (i === 0) return null;
        var dt = (p.t - t.points[i - 1].t) / 1000;
        if (!dt || dt <= 0) return null;
        var d = cum[i] - cum[i - 1];
        return d / dt;                             // m/s
      });
      g = polyGrad(t.points, sp).addTo(S.map);
    } else if (mode === 'sig') {
      g = polySignal(t.points).addTo(S.map);
    } else {
      var dispPts = (t.points.length > 600 && typeof simplifyPointsDP === 'function') ? simplifyPointsDP(t.points, 6) : t.points;
      var isNavTrk = !!(S.nav && S.nav.t && S.nav.t.id === t.id);
      g = polyOf(dispPts, isNavTrk ? '#2E90FA' : (t.color || (t.kind === 'plan' ? '#75A9C9' : PALETTE[0])), isNavTrk ? 5 : 4.5).addTo(S.map);
    }
    // 隐形 28px 加宽点击热区（长轨迹先按 12m 抽稀，原始 t.points 保持不变）
    var hitSrc = (t.points.length > 400 && typeof simplifyPointsDP === 'function') ? simplifyPointsDP(t.points, 12) : t.points;
    var hitSeg = [];
    for (var hi = 0; hi < hitSrc.length; hi++) {
      var hp = hitSrc[hi];
      if (!hp || hp.gap || hp.la == null) {
        if (hitSeg.length >= 2) L.polyline(hitSeg, { color: '#000', weight: 28, opacity: 0.001, interactive: true }).addTo(g);
        hitSeg = [];
      } else {
        hitSeg.push(disp(hp.la, hp.lo));
      }
    }
    if (hitSeg.length >= 2) L.polyline(hitSeg, { color: '#000', weight: 28, opacity: 0.001, interactive: true }).addTo(g);
    g.eachLayer(function (l) { l.on('click', function (e) { onTrackClick(t, e.latlng); }); });
    // v9.9.9: Track Start / End / Loop Badges (tap to navigate via AMap/Baidu/Tencent)
    var validPts = (t.points || []).filter(function (p) { return p && !p.gap && isValidLatLon(p.la, p.lo); });
    if (validPts.length >= 2) {
      var pA = validPts[0], pB = validPts[validPts.length - 1];
      var isLoop = Geo.dist([pA.la, pA.lo], [pB.la, pB.lo]) < 80;
      if (isLoop) {
        var epLoop = L.divIcon({ className: '', iconSize: [38, 22], iconAnchor: [19, 11], html: '<div class="trk-ep-badge loop">起/终</div>' });
        L.marker(disp(pA.la, pA.lo), { icon: epLoop, zIndexOffset: 160 }).addTo(g).on('click', function (ev) {
          if (ev && ev.originalEvent) ev.originalEvent.stopPropagation();
          openExternalNavDialog({ la: pA.la, lo: pA.lo, name: (t.name || '轨迹') + ' · 起终点' });
        });
      } else {
        var epS = L.divIcon({ className: '', iconSize: [22, 22], iconAnchor: [11, 11], html: '<div class="trk-ep-badge start">起</div>' });
        var epE = L.divIcon({ className: '', iconSize: [22, 22], iconAnchor: [11, 11], html: '<div class="trk-ep-badge end">终</div>' });
        L.marker(disp(pA.la, pA.lo), { icon: epS, zIndexOffset: 160 }).addTo(g).on('click', function (ev) {
          if (ev && ev.originalEvent) ev.originalEvent.stopPropagation();
          openExternalNavDialog({ la: pA.la, lo: pA.lo, name: (t.name || '轨迹') + ' · 起点' });
        });
        L.marker(disp(pB.la, pB.lo), { icon: epE, zIndexOffset: 160 }).addTo(g).on('click', function (ev) {
          if (ev && ev.originalEvent) ev.originalEvent.stopPropagation();
          openExternalNavDialog({ la: pB.la, lo: pB.lo, name: (t.name || '轨迹') + ' · 终点' });
        });
      }
    }
    S.trackLayers[t.id] = g;
    var b = L.latLngBounds([]);
    t.points.forEach(function (p) { if (!p.gap && p.la != null) b.extend(disp(p.la, p.lo)); });
    if (b.isValid()) {
      if (!noFit) {
        S.follow = false; $('btnLocate').classList.remove('on');
        S.map.fitBounds(b, { padding: [50, 60], maxZoom: 16 });
        S.didZoom = true;
      }
    } else toast('这条轨迹没有有效坐标点');
  }

  function applyAppleTheme() {
    document.body.classList.remove('style-dji', 'style-apple', 'style-forest', 'style-tactical');
    document.body.classList.add('style-ridge');
    var savedStyle = localStorage.getItem('ui_style');
    if (savedStyle === 'light' || savedStyle === 'tactical' || savedStyle === 'forest' || savedStyle === 'ridge') {
      toggleUiStyle(savedStyle, true);
    } else if (localStorage.getItem('theme_light') === '1') {
      toggleUiStyle('light', true);
    } else {
      toggleUiStyle('tactical', true);
    }
  }

  function getUiStyle() {
    if (document.body.classList.contains('style-light')) return 'light';
    if (document.body.classList.contains('style-tactical')) return 'tactical';
    if (document.body.classList.contains('style-forest')) return 'forest';
    return 'ridge';
  }
  function toggleUiStyle(mode, silent) {
    var m = (mode === 'forest' || mode === 'tactical' || mode === 'light') ? mode : 'ridge';
    var isLightMode = (m === 'light');
    document.body.classList.toggle('style-apple', false);
    document.body.classList.toggle('style-ridge', m === 'ridge');
    document.body.classList.toggle('style-forest', m === 'forest');
    document.body.classList.toggle('style-tactical', m === 'tactical' || isLightMode);
    document.body.classList.toggle('style-light', isLightMode);
    document.body.classList.toggle('light', isLightMode);
    localStorage.setItem('ui_style', m);
    localStorage.setItem('theme_light', isLightMode ? '1' : '0');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', isLightMode ? '#E9E8DF' : (m === 'forest' ? '#1F352C' : '#242A27'));
    if (NATIVE && typeof N.setStatusBarLight === 'function') {
      try { N.setStatusBarLight(isLightMode); } catch (e) {}
    }
    if (!silent) {
      var names = { tactical: '荒原棕', ridge: '深岩灰', forest: '森林绿', light: '浅岩灰' };
      toast('已切换至' + names[m]);
    }
  }

  function toggleTheme(light, skipDb) {
    var isLight = !!light;
    document.body.classList.toggle('light', isLight);
    localStorage.setItem('theme_light', isLight ? '1' : '0');
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', isLight ? '#f5f5f7' : '#0b0f0d');
    if (!skipDb && typeof DB !== 'undefined' && DB.setMeta) {
      DB.setMeta('theme', isLight ? 'light' : 'dark');
    }
    var b = document.getElementById('btnTheme');
    if (b) b.textContent = isLight ? '☀' : '☾';
    if (NATIVE && typeof N.setStatusBarLight === 'function') {
      try { N.setStatusBarLight(isLight); } catch (e) {}
    }
  }
  if (NATIVE && typeof N.getStatusBarHeightDp === 'function') {
    try {
      var sbDp = N.getStatusBarHeightDp();
      if (sbDp > 0) document.documentElement.style.setProperty('--safeT', sbDp + 'px');
    } catch (e) {}
  }
  applyAppleTheme();

  /* ---------- 确认框 ---------- */
  function dialog(opts) {
    return new Promise(function (resolve) {
      var w = $('dialog');
      w.querySelector('.dlg-title').textContent = opts.title || '';
      var msg = w.querySelector('.dlg-msg');
      msg.textContent = opts.msg || '';
      msg.style.display = opts.msg ? 'block' : 'none';
      var yes = w.querySelector('.dlg-yes'), no = w.querySelector('.dlg-no');
      yes.textContent = opts.ok || '确定';
      no.textContent = opts.cancel || '取消';
      yes.classList.toggle('danger', !!opts.danger);
      w.classList.add('on');
      function done(v) {
        w.classList.remove('on');
        yes.onclick = no.onclick = null;
        resolve(v);
      }
      yes.onclick = function () { done(true); };
      no.onclick = function () { done(false); };
    });
  }

  function promptDialog(opts) {
    return new Promise(function (resolve) {
      var w = $('dialog');
      w.querySelector('.dlg-title').textContent = opts.title || '';
      var msg = w.querySelector('.dlg-msg');
      msg.textContent = opts.msg || '';
      msg.style.display = opts.msg ? 'block' : 'none';
      var inp = w.querySelector('.dlg-input');
      inp.classList.add('on');
      inp.value = opts.value || '';
      inp.placeholder = opts.placeholder || '';
      var yes = w.querySelector('.dlg-yes'), no = w.querySelector('.dlg-no');
      yes.textContent = opts.ok || '确定';
      no.textContent = '取消';
      yes.classList.remove('danger');
      w.classList.add('on');
      setTimeout(function () { inp.focus(); }, 60);
      function done(v) {
        w.classList.remove('on');
        inp.classList.remove('on');
        yes.onclick = no.onclick = null;
        resolve(v);
      }
      yes.onclick = function () { done(inp.value.trim()); };
      no.onclick = function () { done(null); };
    });
  }

  function trackVisible(t) { return !!S.trackLayers[t.id]; }

  function setTrackVisible(t, on, noFit) {
    t.hidden = !on;
    DB.putTrack(t);
    if (on) {
      showTrackOnMap(t, noFit);
    } else if (S.trackLayers[t.id]) {
      S.map.removeLayer(S.trackLayers[t.id]);
      delete S.trackLayers[t.id];
    }
    drawWpts();
    drawPhotos();
    refreshSheet();
  }

  function eyeIcon(on) {
    return '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" ' +
      'stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">' +
      (on
        ? '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'
        : '<path d="M3 3l18 18"/><path d="M10.6 6.2A9.9 9.9 0 0 1 12 6c6.4 0 10 6 10 6a17 17 0 0 1-3.2 3.9"/>' +
          '<path d="M6.3 8.1A16.6 16.6 0 0 0 2 12s3.6 6 10 6c1.2 0 2.3-.2 3.3-.6"/>') +
      '</svg>';
  }

  /* ---------- 面板 ---------- */
  var SHEET_STACK = [];
  var SHEET_RENDER = null;      // 当前面板的重绘入口
  function refreshSheet() {
    if (SHEET_RENDER && typeof SHEET_RENDER === 'function' &&
        $('sheet').classList.contains('open')) {
      try { SHEET_RENDER(true); } catch (e) {}
    }
  }

  function openSub(html, parentRender) {
    if (typeof parentRender === 'function') {
      var topFn = SHEET_STACK.length ? SHEET_STACK[SHEET_STACK.length - 1] : null;
      if (!topFn || (topFn !== parentRender && String(topFn) !== String(parentRender))) {
        SHEET_STACK.push(parentRender);
      }
    }
    openSheet(html, $('sheet').classList.contains('page'));
  }

  var sheetClearT = null;
  function openSheet(html, pageMode, keepNav) {
    if (sheetClearT) { clearTimeout(sheetClearT); sheetClearT = null; }
    $('sheetBody').innerHTML = html;
    translateNode($('sheetBody'));
    $('sheet').classList.toggle('page', !!pageMode);
    $('sheet').classList.toggle('with-nav', !!keepNav);
    document.body.classList.toggle('keep-bottom-nav', !!keepNav);
    setTimeout(syncSheetCloseIcon, 0);
    $('sheet').classList.add('open');
    $('mask').classList.add('on');
    document.body.classList.add('sheet-open');
  }
  function syncNavToMap() {
    ['navMap', 'btnTools', 'btnData'].forEach(function (id) {
      var el = $(id);
      if (el) el.classList.toggle('active', id === 'navMap');
    });
  }
  function closeSheet() {
    MERGE.on = false; MERGE.sel = {};
    S_WPT_BATCH = false; S_WPT_SEL = {}; S.inDetail = null;
    SHEET_STACK = [];
    SHEET_RENDER = null;
    if (S.dlPreviewRect && S.map) { try { S.map.removeLayer(S.dlPreviewRect); } catch (e) {} S.dlPreviewRect = null; }
    if (RECT && RECT.rect && !RECT.on && S.map) { try { S.map.removeLayer(RECT.rect); } catch (e) {} RECT.rect = null; }
    $('sheet').classList.remove('open');
    $('mask').classList.remove('on');
    document.body.classList.remove('sheet-open');
    syncNavToMap();
    if (sheetClearT) clearTimeout(sheetClearT);
    sheetClearT = setTimeout(function () {
      var sh = $('sheet');
      sh.classList.add('no-anim');
      sh.classList.remove('page');
      sh.classList.remove('with-nav');
      document.body.classList.remove('keep-bottom-nav');
      $('sheetBody').innerHTML = '';
      void sh.offsetWidth;
      sh.classList.remove('no-anim');
      sheetClearT = null;
    }, 280);
  }
  var S_LAST_BACK_TS = 0;

  function syncSheetCloseIcon() {
    var btn = $('sheetClose');
    if (!btn) return;
    var hasBack = (SHEET_STACK.length > 0) || !!S.inDetail || !!S_WPT_BATCH || !!MERGE.on;
    btn.setAttribute('aria-label', hasBack ? '返回上一级' : '关闭');
    btn.innerHTML = hasBack
      ? '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg>'
      : '<svg viewBox="0 0 24 24" width="17" height="17" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>';
  }

  window.goBack = function () {
    var dlgMask = $('dlgMask') || document.querySelector('.dlg-mask.on');
    if (dlgMask && (dlgMask.classList.contains('on') || dlgMask.style.display === 'flex')) {
      var cancelBtn = dlgMask.querySelector('#dlgCancel, .dlg-cancel, button');
      if (cancelBtn) { cancelBtn.click(); return; }
    }
    if ($('cockpit') && $('cockpit').classList.contains('on')) {
      closeCockpit();
      return;
    }
    if ($('viewer') && $('viewer').classList.contains('on')) {
      if (typeof V !== 'undefined' && V.crop) {
        V.crop = false; V.rect = null; clearCropMask();
        if ($('vwCropBar')) $('vwCropBar').classList.remove('on');
        document.body.classList.remove('crop-mode');
        return;
      }
      closeViewer();
      return;
    }
    var finModal = $('finishModal');
    if (finModal && finModal.classList.contains('on')) {
      finModal.classList.remove('on');
      return;
    }
    var shareOv = $('shareOverlay') || document.querySelector('.share-modal.on, .lightbox.on, .photo-viewer.on');
    if (shareOv) {
      var closeOv = shareOv.querySelector('.share-close, .close, button');
      if (closeOv) { closeOv.click(); return; }
    }
    if (S_WPT_BATCH) {
      S_WPT_BATCH = false; S_WPT_SEL = {};
      renderWptFolders(true);
      return;
    }
    if (MERGE.on) {
      MERGE.on = false; MERGE.sel = {};
      renderTracks(true);
      return;
    }
    if (SHEET_STACK.length) {
      var parent = SHEET_STACK.pop();
      if (typeof parent === 'function') { parent(); syncSheetCloseIcon(); return; }
    }
    if (S.inDetail) {
      S.inDetail = null;
      renderTracks(true);
      return;
    }
    if ($('sheet') && $('sheet').classList.contains('open')) {
      closeSheet();
      return;
    }
    if (typeof RECT !== 'undefined' && RECT && RECT.on && typeof endRectSelect === 'function') {
      endRectSelect(); toast('已取消框选'); return;
    }
    if (typeof MEAS !== 'undefined' && MEAS && MEAS.on && typeof stopMeasure === 'function') {
      stopMeasure(); toast('已退出测距'); return;
    }
    if (typeof DRAW_ROUTE !== 'undefined' && DRAW_ROUTE && DRAW_ROUTE.on && typeof stopDrawRoute === 'function') {
      stopDrawRoute(); toast('已退出手绘路线'); return;
    }
    if (typeof ROUTE !== 'undefined' && ROUTE && ROUTE.on && typeof stopRoute === 'function') {
      stopRoute(); toast('已退出路线规划'); return;
    }
    if (document.body.classList.contains('full')) {
      document.body.classList.remove('full');
      if (S.map) setTimeout(function () { S.map.invalidateSize(); }, 180);
      return;
    }
    var now = Date.now();
    if (now - S_LAST_BACK_TS < 2000) {
      S_LAST_BACK_TS = 0;
      if (NATIVE && typeof N.moveToBackground === 'function') N.moveToBackground();
    } else {
      S_LAST_BACK_TS = now;
      toast('再滑一次退到后台');
    }
  };
  window.onAndroidBack = window.goBack;

  function isWxConfigured(p) {
    if (p === 'qweather') return !!(localStorage.getItem('qweather_key') || '').trim();
    if (p === 'caiyun') return !!(localStorage.getItem('caiyun_token') || '').trim();
    return true;
  }
  function getWxProvider() {
    var p = localStorage.getItem('wx_provider') || 'openmeteo';
    if (p !== 'qweather' && p !== 'caiyun') p = 'openmeteo';
    if (!isWxConfigured(p)) return 'openmeteo';
    return p;
  }
  function wxProviderLabel(p) {
    if (p === 'qweather') return '和风天气（国内源）';
    if (p === 'caiyun') return '彩云天气（国内源）';
    return 'Open-Meteo（默认免Key）';
  }


  /* ---------- 首页地点搜索（四层智能：高德联想与POI + 天地图 + OSM + 本地离线与坐标直达） ---------- */
  function renderPlaceSearch() {
    SHEET_RENDER = renderPlaceSearch;
    var amapKey = (localStorage.getItem('amap_key') || '').trim();
    var tdtTk = (localStorage.getItem('tdt_tk') || '').trim();
    var engineHint = amapKey
      ? '已启用高德同款实时联想与国内全量 POI（自动纠偏对齐所有底图）'
      : (tdtTk ? '已启用天地图国内地名库 + 离线本地搜索' : '免 Key 开源检索 + 离线本地搜索（设置填高德 Key 可享输入联想）');

    var h = '<h3>搜索地点</h3>' +
      '<div style="display:flex;gap:8px;margin-bottom:10px">' +
      '<input class="searchInput" id="psInput" placeholder="输入地名、山峰、村镇或经纬度…" style="flex:1;margin:0">' +
      '<button class="btn-wide" id="psGo" style="flex:0 0 auto;width:auto;padding:0 16px;margin:0">搜索</button>' +
      '</div>' +
      '<div class="section" style="margin-top:4px" id="psHint">' + engineHint + '</div><div id="psResults"></div>';
    openSheet(h);
    var inp = $('psInput'), resEl = $('psResults'), acTimer = null;
    if (inp) setTimeout(function () { inp.focus(); }, 180);

    function showRows(items) {
      if (!items.length) {
        resEl.innerHTML = '<div class="empty" style="padding:24px 0">未找到匹配地点，可尝试更简洁地名或直接输入经纬度</div>';
        return;
      }
      resEl.innerHTML = items.map(function (it, idx) {
        return '<div class="row" data-ps="' + idx + '">' +
          '<div class="grow"><b>' + Geo.esc(it.name) + '</b><small>' + Geo.esc(it.sub) + '</small></div>' +
          '<button class="segBtn" data-psave="' + idx + '" style="flex:0 0 auto;padding:0 10px">+ 路点</button>' +
          '</div>';
      }).join('');
      resEl.querySelectorAll('[data-ps]').forEach(function (el) {
        el.onclick = function () {
          var it = items[+el.dataset.ps];
          if (!it) return;
          closeSheet();
          S.map.setView(disp(it.la, it.lo), Math.max(S.map.getZoom(), 15), { animate: true });
          toast('已定位：' + it.name);
        };
      });
      resEl.querySelectorAll('[data-psave]').forEach(function (btn) {
        btn.onclick = function (e) {
          e.stopPropagation();
          var it = items[+btn.dataset.psave];
          if (!it) return;
          openWptEditor({ id: 'w' + Date.now(), la: it.la, lo: it.lo, name: it.name, icon: 'peak', color: '#FC4C02', folder: '默认文件夹' }, true);
        };
      });
    }

    function localMatches(q) {
      var items = [];
      var cm = /^\s*(-?\d{1,2}(?:\.\d+)?)\s*[,，\s]+\s*(-?\d{1,3}(?:\.\d+)?)\s*$/.exec(q);
      if (cm) {
        var la = parseFloat(cm[1]), lo = parseFloat(cm[2]);
        if (Math.abs(la) <= 90 && Math.abs(lo) <= 180) {
          items.push({ name: '坐标定位 ' + la.toFixed(5) + ', ' + lo.toFixed(5), sub: 'WGS-84 坐标直达（离线可用）', la: la, lo: lo, isCoord: true });
        }
      }
      var ql = q.toLowerCase();
      S.wpts.forEach(function (w) {
        if ((w.name || '').toLowerCase().indexOf(ql) >= 0 || (w.folder || '').toLowerCase().indexOf(ql) >= 0) {
          items.push({ name: w.name, sub: '本地路点 · ' + (w.folder || '默认文件夹'), la: w.la, lo: w.lo });
        }
      });
      S.tracks.forEach(function (t) {
        if ((t.name || '').toLowerCase().indexOf(ql) >= 0 && t.points && t.points.length) {
          var p0 = t.points[0];
          items.push({ name: t.name, sub: '本地轨迹起点 · ' + Geo.fmtKm(t.dist || 0) + ' km', la: p0.la, lo: p0.lo });
        }
      });
      return items;
    }

    function parseAmapList(arr, tag) {
      return (arr || []).map(function (p) {
        var ll = (p.location || '').split(',');
        var gLo = parseFloat(ll[0]), gLa = parseFloat(ll[1]);
        if (isNaN(gLa) || isNaN(gLo)) return null;
        var wgs = Geo.gcj2wgs(gLa, gLo);
        var addr = [p.district || '', (typeof p.address === 'string' ? p.address : '')].filter(Boolean).join(' · ');
        return { name: p.name || '', sub: (addr || tag), la: wgs[0], lo: wgs[1] };
      }).filter(Boolean);
    }

    function runSearch(isAutocomplete) {
      var q = (inp.value || '').trim();
      if (!q) { resEl.innerHTML = ''; return; }
      var items = localMatches(q);
      showRows(items);

      var isOnline = !(document.body.classList.contains('is-offline'));
      if (!isOnline || (items.length && items[0].isCoord)) return;

      if (!isAutocomplete) {
        resEl.insertAdjacentHTML('beforeend', '<div class="empty" id="psLoading" style="padding:14px 0">正在检索在线地名…</div>');
      }
      var doneOnline = function (onlineList) {
        var ld = $('psLoading'); if (ld) ld.remove();
        if (onlineList && onlineList.length) showRows(items.concat(onlineList));
      };

      if (amapKey) {
        var c = S.map ? S.map.getCenter() : { lat: 30.0, lng: 121.1 };
        var gC = Geo.wgs2gcj(c.lat, c.lng);
        var url = isAutocomplete
          ? ('https://restapi.amap.com/v3/assistant/inputtips?key=' + encodeURIComponent(amapKey) + '&keywords=' + encodeURIComponent(q) + '&location=' + gC[1].toFixed(5) + ',' + gC[0].toFixed(5))
          : ('https://restapi.amap.com/v3/place/text?key=' + encodeURIComponent(amapKey) + '&keywords=' + encodeURIComponent(q) + '&offset=15&page=1');
        fetch(url).then(function (r) { return r.json(); }).then(function (d) {
          doneOnline(parseAmapList(isAutocomplete ? d.tips : d.pois, '高德 POI'));
        }).catch(function () { doneOnline([]); });
        return;
      }
      if (isAutocomplete) return;

      if (tdtTk) {
        var postStr = JSON.stringify({ keyWord: q, level: 12, mapBound: '73,3,136,54', queryType: 1, count: 12, start: 0 });
        fetch('https://api.tianditu.gov.cn/v2/search?postStr=' + encodeURIComponent(postStr) + '&type=query&tk=' + encodeURIComponent(tdtTk))
          .then(function (r) { return r.json(); })
          .then(function (d) {
            var pois = (d && d.pois) || [];
            doneOnline(pois.map(function (p) {
              var ll = (p.lonlat || '').split(',');
              return { name: p.name || q, sub: p.address || '天地图 POI', la: parseFloat(ll[1]), lo: parseFloat(ll[0]) };
            }).filter(function (x) { return !isNaN(x.la) && !isNaN(x.lo); }));
          }).catch(function () { doneOnline([]); });
      } else {
        fetch('https://nominatim.openstreetmap.org/search?format=json&limit=10&accept-language=zh-CN&q=' + encodeURIComponent(q))
          .then(function (r) { return r.json(); })
          .then(function (arr) {
            doneOnline((arr || []).map(function (p) {
              return { name: (p.display_name || '').split(',')[0] || q, sub: p.display_name || 'OSM 地名', la: parseFloat(p.lat), lo: parseFloat(p.lon) };
            }).filter(function (x) { return !isNaN(x.la) && !isNaN(x.lo); }));
          }).catch(function () { doneOnline([]); });
      }
    }

    if ($('psGo')) $('psGo').onclick = function () { runSearch(false); };
    if (inp) {
      inp.onkeydown = function (e) { if (e.key === 'Enter') runSearch(false); };
      inp.oninput = function () {
        clearTimeout(acTimer);
        acTimer = setTimeout(function () { runSearch(true); }, 280);
      };
    }
  }

  function renderSettings() {
    SHEET_STACK = [];
    SHEET_RENDER = renderSettings;
    var isLight = document.body.classList.contains('light');
    var demCnt = (NATIVE && typeof N.demCount === 'function') ? N.demCount() : 0;
    var tdtTk = (localStorage.getItem('tdt_tk') || '').trim();
    var amapKey = (localStorage.getItem('amap_key') || '').trim();
    var wxProv = getWxProvider();
    var qwKey = (localStorage.getItem('qweather_key') || '').trim();
    var qwHost = (localStorage.getItem('qweather_host') || '').trim();
    var cyTok = (localStorage.getItem('caiyun_token') || '').trim();

    var h = '<h3>设置</h3>';
    h += '<div class="section">外观与显示</div>';
    var curSt = getUiStyle();
    var stDescMap = {
      tactical: '枪械黑 · 深狼灰 · 鳄鱼色 · 野战卡其 · 沙尘色',
      ridge:    '深岩灰 · 石墨黑 · 橄榄绿 · 银雾灰 · 暖陶橙',
      forest:   '深林绿 · 岩石黑 · 松针绿 · 苔藓绿 · 灰鼠尾草',
      light:    '粉岩灰 · 骨白 · 浅狼灰 · 鳄鱼绿 · 石墨黑'
    };
    var stDesc = stDescMap[curSt] || stDescMap.tactical;
    h += '<div class="row stylePickerRow"><div class="grow"><b>界面风格</b><small id="stStyleDesc">' + stDesc + '</small>' +
      '<div class="styleSeg styleSeg4">' +
      '<button class="segBtn ' + (curSt === 'light' ? 'on' : '') + '" data-uistyle="light">浅岩灰</button>' +
      '<button class="segBtn ' + (curSt === 'forest' ? 'on' : '') + '" data-uistyle="forest">森林绿</button>' +
      '<button class="segBtn ' + (curSt === 'ridge' ? 'on' : '') + '" data-uistyle="ridge">深岩灰</button>' +
      '<button class="segBtn ' + (curSt === 'tactical' ? 'on' : '') + '" data-uistyle="tactical">荒原棕</button>' +
      '</div></div></div>';
    h += '<div class="row" id="stCoord"><div class="grow"><b>' +
      (COORD_FMT === 0 ? '十进制度 (DD)' : '度分秒 (DMS)') + '</b><small>坐标显示格式</small></div>' +
      '<span class="chev">切换</span></div>';
    h += '<div class="row" id="stLang"><div class="grow"><b>' +
      (S.lang === 'en' ? 'English' : '中文') + '</b><small>界面语言 / Language</small></div>' +
      '<span class="chev">切换</span></div>';

    h += '<div class="section">气象数据源</div>';
    h += '<div class="row" id="stWxProv"><div class="grow"><b>天气源：' + (wxProv==='qweather'?'和风天气':wxProv==='caiyun'?'彩云天气':'Open-Meteo') + '</b><small>点击在 Open-Meteo / 和风天气 / 彩云天气 间切换</small></div><span class="chev">切换</span></div>';
    h += '<div class="row" id="stQWeather"><div class="grow"><b>和风天气 Key 与域名</b><small>' +
      (qwKey ? ('已配置 Key · ' + qwKey.slice(0, 6) + '***' + (qwHost ? (' · ' + qwHost) : '')) : '未配置（每月 5 万次免费 · 支持灾害预警与分钟降水）') +
      '</small></div><span class="chev">›</span></div>';
    h += '<div class="row" id="stCaiyun"><div class="grow"><b>彩云天气 Token</b><small>' +
      (cyTok ? ('已配置 · ' + cyTok.slice(0, 6) + '***') : '未配置（支持国内 2 小时分钟级降雨与灾害预警）') +
      '</small></div><span class="chev">›</span></div>';

    h += '<div class="section">离线与图源</div>';
    h += '<div class="row" id="stTiles"><div class="grow"><b>离线地图</b><small id="stTileInfo">' +
      (S.tileCount ? '已缓存 ' + (S.tileBytes / 1048576).toFixed(1) + ' MB（' + S.tileCount + ' 块）'
                   : '框选区域将地图缓存至手机，无网可用') +
      '</small></div><span class="chev">›</span></div>';
    h += '<div class="row" id="stSeg"><div class="grow"><b>BRouter 路由数据</b><small>离线路径规划所需区块</small></div><span class="chev">›</span></div>';
    h += '<div class="row" id="stDem"><div class="grow"><b>本地 DEM 高程 (.hgt)</b><small>' +
      (demCnt > 0 ? ('已加载 ' + demCnt + ' 个 SRTM 高程文件（点击管理）') : '导入 .hgt 后离线显示中心海拔与坡度') +
      '</small></div><span class="chev">›</span></div>';
    h += '<div class="row" id="stTdtToken"><div class="grow"><b>天地图 Token</b><small>' +
      (tdtTk ? ('已配置 · ' + tdtTk.slice(0, 6) + '***') : '未配置（免费申请于 tianditu.gov.cn）') +
      '</small></div><span class="chev">›</span></div>';
    h += '<div class="row" id="stAmapKey"><div class="grow"><b>高德搜索 Key</b><small>' +
      (amapKey ? ('已配置 · ' + amapKey.slice(0, 6) + '***（支持高德联想与全量 POI）') : '未配置（个人免费 5000 次/月 · lbs.amap.com）') +
      '</small></div><span class="chev">›</span></div>';

    var wSun = localStorage.getItem('warn_sunset') !== '0';
    var wStorm = localStorage.getItem('warn_storm') !== '0';
    var wHr = localStorage.getItem('warn_hr') !== '0';
    var wHrMax = parseInt(localStorage.getItem('warn_hr_max') || '175', 10) || 175;
    h += '<div class="section">户外安全预警</div>';
    h += '<div class="row" id="stWarnSunset"><div class="grow"><b>即将日落提醒（纯离线）</b><small>距日落 60 分钟与 30 分钟各提醒一次备好头灯</small></div><span class="chev">' + (wSun ? '已开启' : '已关闭') + '</span></div>';
    h += '<div class="row" id="stWarnStorm"><div class="grow"><b>气压骤降变天警示</b><small>海拔补偿海平面气压骤降 ≥ 3.5 hPa 时提示防雨防风</small></div><span class="chev">' + (wStorm ? '已开启' : '已关闭') + '</span></div>';
    h += '<div class="row" id="stWarnHr"><div class="grow"><b>心率过高提醒</b><small>持续超限 15 秒触发（当前上限 ' + wHrMax + ' bpm）</small></div><span class="chev">' + (wHr ? '已开启' : '已关闭') + '</span></div>';
    h += '<div class="row" id="stWarnHrMax"><div class="grow"><b>设置心率提醒上限</b><small>建议按个人最大心率的 85%–90% 设定</small></div><span class="chev">' + wHrMax + ' bpm ›</span></div>';
    var lockCardOn = (NATIVE && typeof N.isLockCardEnabled === 'function') ? !!N.isLockCardEnabled() : (localStorage.getItem('lock_card_on') !== '0');
    h += '<div class="section">记录与播报</div>';
    h += '<div class="row" id="stLockCard"><div class="grow"><b>锁屏户外大卡片</b><small>基于常驻前台通知，仅需通知权限即可在锁屏看数据与快捷操作</small></div><span class="chev">' + (lockCardOn ? '已开启' : '已关闭') + '</span></div>';
    h += '<div class="st-lock-acts"><button type="button" class="st-lock-btn accent" id="stLockPermBtn">去开系统权限</button><button type="button" class="st-lock-btn" id="stLockPrevBtn">立即预览卡片</button></div>';
    var batOk = (NATIVE && typeof N.isBatteryOptIgnored === 'function') ? !!N.isBatteryOptIgnored() : true;
    h += '<div class="row" id="stBatOpt"><div class="grow"><b>后台防杀与保活</b><small>防止息屏爬山断轨，建议设为无限制后台运行</small></div><span class="chev">' + (batOk ? '已放行' : '去设置') + '</span></div>';
    h += '<div class="row" id="stVoice"><div class="grow"><b>' +
      (S.voice ? '语音播报已开启' : '语音播报已关闭') + '</b><small>转弯提示、每公里里程与心率预警</small></div>' +
      '<span class="chev">' + (S.voice ? '开' : '关') + '</span></div>';

    h += '<div class="section">安全与备份</div>';
    h += '<div class="row" id="stSos"><div class="grow"><b>紧急联系人</b><small id="stSosPhone">未设置</small></div><span class="chev">›</span></div>';
    h += '<div class="row" id="stBackup"><div class="grow"><b>备份数据</b><small>轨迹、路点、照片及地图/天气 Key 与设置打包成 JSON</small></div><span class="chev">↓</span></div>';
    h += '<div class="row" id="stRestore"><div class="grow"><b>恢复备份</b><small>从 JSON 备份文件导入</small></div><span class="chev">↑</span></div>';
    h += '<div class="aboutLine">山脊 · 版本 9.9.10</div>';

    openSheet(h, true);
    S.inDetail = null;

    var on = function (id, fn) { var el = $(id); if (el) el.onclick = fn; };
    on('stTheme', function () {
      var nextLight = !document.body.classList.contains('light');
      toggleTheme(nextLight);
      toast(nextLight ? '已切换至日间浅色模式' : '已切换至夜间深色模式');
      renderSettings();
    });
    $('sheetBody').querySelectorAll('[data-uistyle]').forEach(function (btn) {
      btn.onclick = function (e) {
        e.stopPropagation();
        toggleUiStyle(btn.dataset.uistyle, false);
        renderSettings();
      };
    });
    on('stCoord', function () { COORD_FMT = COORD_FMT === 0 ? 1 : 0; updateCoord(); renderSettings(); });
    on('stLang', function () { setLang(S.lang === 'en' ? 'zh' : 'en'); });
    on('stWxProv', function () {
      var avail = ['openmeteo'];
      if (isWxConfigured('qweather')) avail.push('qweather');
      if (isWxConfigured('caiyun')) avail.push('caiyun');
      if (avail.length === 1) {
        toast('请先在下方填写和风 Key 或彩云 Token 后再切换国内源');
        return;
      }
      var next = avail[(avail.indexOf(getWxProvider()) + 1) % avail.length];
      localStorage.setItem('wx_provider', next);
      S_WX_CACHE = null;
      toast('天气源已切换：' + wxProviderLabel(next));
      refreshWeatherPill(true);
      renderSettings();
    });
    on('stQWeather', function () {
      var curK = (localStorage.getItem('qweather_key') || '').trim();
      var curH = (localStorage.getItem('qweather_host') || 'devapi.qweather.com').trim();
      promptDialog({ title: '和风天气 API Key', msg: '在 dev.qweather.com 控制台创建项目获取 API Key', value: curK, placeholder: '粘贴和风 API Key', ok: '下一步' })
        .then(function (k) {
          if (k == null) return;
          localStorage.setItem('qweather_key', k.trim());
          return promptDialog({ title: '和风专属 API 域名（可选）', msg: '和风新控制台提供专属域名（如 xxx.qweatherapi.com），留空则使用 devapi.qweather.com', value: curH, placeholder: 'devapi.qweather.com', ok: '保存' })
            .then(function (host) {
              if (host != null) {
                var cleanH = host.trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
                localStorage.setItem('qweather_host', cleanH || 'devapi.qweather.com');
              }
              if (k.trim()) localStorage.setItem('wx_provider', 'qweather');
              S_WX_CACHE = null;
              toast(k.trim() ? '和风天气已配置并启用' : '已清除和风 Key');
              refreshWeatherPill(true);
              renderSettings();
            });
        });
    });
    on('stCaiyun', function () {
      var cur = (localStorage.getItem('caiyun_token') || '').trim();
      promptDialog({ title: '彩云天气 API Token', msg: '在 caiyunapp.com 开放平台申请个人 Token', value: cur, placeholder: '粘贴彩云 Token', ok: '保存' })
        .then(function (val) {
          if (val == null) return;
          localStorage.setItem('caiyun_token', val.trim());
          if (val.trim()) localStorage.setItem('wx_provider', 'caiyun');
          S_WX_CACHE = null;
          toast(val.trim() ? '彩云天气已配置并启用' : '已清除彩云 Token');
          refreshWeatherPill(true);
          renderSettings();
        });
    });
    on('stTiles', function () { renderTiles(); });
    on('stSeg', function () { manageSegments(); });
    on('stDem', function () {
      if (!NATIVE) { toast('仅在安卓端支持导入本地 .hgt'); return; }
      var cnt = (typeof N.demCount === 'function') ? N.demCount() : 0;
      if (cnt > 0) {
        dialog({ title: '本地 DEM 管理', msg: '当前已加载 ' + cnt + ' 个 .hgt 文件。点「清空」将移除全部 DEM；如需继续导入请点「取消」后使用右侧「+」按钮。', ok: '清空', danger: true })
          .then(function (yes) {
            if (!yes) return;
            if (typeof N.demClear === 'function') N.demClear();
            toast('已清空本地 DEM 文件');
            renderSettings();
            updateCoord();
          });
      } else {
        closeSheet();
        N.pickFile();
      }
    });
    on('stTdtToken', function () {
      var cur = (localStorage.getItem('tdt_tk') || '').trim();
      promptDialog({ title: '设置天地图 Token', msg: '在 tianditu.gov.cn 免费申请个人 tk 即可使用天地图卫星与地形', value: cur, placeholder: '粘贴天地图 tk', ok: '保存' })
        .then(function (val) {
          if (val == null) return;
          localStorage.setItem('tdt_tk', val.trim());
          toast(val.trim() ? '天地图 Token 已保存' : '已清除天地图 Token');
          renderSettings();
        });
    });
    on('stAmapKey', function () {
      var cur = (localStorage.getItem('amap_key') || '').trim();
      promptDialog({ title: '设置高德搜索 Key', msg: '在 lbs.amap.com 免费申请个人 Web服务 Key，即可开启高德级输入联想与国内村镇 POI 搜索', value: cur, placeholder: '粘贴高德 Web服务 Key', ok: '保存' })
        .then(function (val) {
          if (val == null) return;
          localStorage.setItem('amap_key', val.trim());
          toast(val.trim() ? '高德搜索 Key 已保存' : '已清除高德搜索 Key');
          renderSettings();
        });
    });
    on('stWarnSunset', function () {
      var cur = localStorage.getItem('warn_sunset') !== '0';
      localStorage.setItem('warn_sunset', cur ? '0' : '1');
      renderSettings();
    });
    on('stWarnStorm', function () {
      var cur = localStorage.getItem('warn_storm') !== '0';
      localStorage.setItem('warn_storm', cur ? '0' : '1');
      renderSettings();
    });
    on('stWarnHr', function () {
      var cur = localStorage.getItem('warn_hr') !== '0';
      localStorage.setItem('warn_hr', cur ? '0' : '1');
      renderSettings();
    });
    on('stWarnHrMax', function () {
      var cur = localStorage.getItem('warn_hr_max') || '175';
      promptDialog({ title: '心率过高提醒上限 (bpm)', value: cur, placeholder: '140 - 210', ok: '保存' }).then(function (v) {
        if (!v) return;
        var n = parseInt(v, 10);
        if (isFinite(n) && n >= 110 && n <= 220) {
          localStorage.setItem('warn_hr_max', String(n));
          toast('心率提醒上限已设为 ' + n + ' bpm');
          renderSettings();
        } else {
          toast('请输入 110 到 220 之间的数字');
        }
      });
    });
    on('stLockCard', function () {
      var cur = (NATIVE && typeof N.isLockCardEnabled === 'function') ? !!N.isLockCardEnabled() : (localStorage.getItem('lock_card_on') !== '0');
      var nxt = !cur;
      localStorage.setItem('lock_card_on', nxt ? '1' : '0');
      if (NATIVE && typeof N.setLockCardEnabled === 'function') N.setLockCardEnabled(nxt);
      toast(nxt ? '已开启锁屏户外大卡片' : '已关闭锁屏户外大卡片');
      renderSettings();
    });
    on('stLockPermBtn', function () {
      if (NATIVE && typeof N.openAppPermissions === 'function') N.openAppPermissions();
      else toast('请在手机系统设置 → 应用管理 → 山脊 → 权限管理中开启');
    });
    on('stLockPrevBtn', function () {
      if (NATIVE && typeof N.previewLockCard === 'function') N.previewLockCard();
      else toast('请在安卓 App 内预览锁屏运动卡片');
    });
    on('stBatOpt', function () {
      if (NATIVE && typeof N.requestIgnoreBatteryOpt === 'function') {
        N.requestIgnoreBatteryOpt();
        setTimeout(renderSettings, 1200);
      } else {
        toast('请在手机系统设置 → 电池管理中将山脊设为无限制');
      }
    });
    on('stVoice', function () {
      S.voice = !S.voice;
      DB.setMeta('voice', S.voice);
      renderSettings();
      if (S.voice) speak('语音已开启');
    });
    on('stSos', function () { setSos(); });
    on('stBackup', function () { backupAll(); });
    on('stRestore', function () { if (NATIVE) { pendingAction = 'restore'; N.pickFile(); } });
    DB.getMeta('sosPhone').then(function (v) {
      var el = $('stSosPhone');
      if (el) el.textContent = v ? ('已设置 ' + v) : '未设置，点这里填手机号';
    });
  }

  /* ---------- 气压海拔手动校准 & 无网离线撤退规划 ---------- */
  var S_BARO_OFFSET = parseFloat(localStorage.getItem('baro_offset') || '0') || 0;
  var S_RETREAT_PICK = false;

  function openBaroCalib() {
    var curRaw = (S.lastFix && (S.lastFix.bal != null ? S.lastFix.bal : S.lastFix.al));
    var curDisp = (curRaw != null) ? Math.round(curRaw + S_BARO_OFFSET) : '';
    var msg = (curRaw != null)
      ? ('当前原始高程约 ' + Math.round(curRaw) + 'm（校准偏移 ' + (S_BARO_OFFSET >= 0 ? '+' : '') + Math.round(S_BARO_OFFSET) + 'm）。输入已知实际海拔即可校准；留空并确定可重置。')
      : '尚未获取到当前高程，请先到空旷处定位后再输入已知实际海拔校准；留空可重置偏移。';
    promptDialog({ title: '气压 / 海拔校准', msg: msg, value: curDisp !== '' ? String(curDisp) : '', placeholder: '例如：420（单位：米）', ok: '应用校准' })
      .then(function (val) {
        if (val == null) return;
        var trimmed = val.trim();
        if (!trimmed) {
          S_BARO_OFFSET = 0;
          localStorage.setItem('baro_offset', '0');
          toast('已重置海拔校准偏移');
          if (S.rec) updateHud();
          return;
        }
        var target = parseFloat(trimmed);
        if (isNaN(target) || target < -500 || target > 9000) { toast('请输入有效海拔（-500 ~ 9000m）'); return; }
        if (curRaw == null) { toast('当前暂无 GPS/气压高程读数，请定位后再校准'); return; }
        S_BARO_OFFSET = target - curRaw;
        localStorage.setItem('baro_offset', String(S_BARO_OFFSET.toFixed(1)));
        if ($('hudAlt')) $('hudAlt').textContent = Math.round(target) + 'm';
        if (S.rec) updateHud();
        toast('海拔已校准至 ' + Math.round(target) + 'm');
      });
  }

  function startRetreatPlan() {
    closeSheet();
    if (ROUTE && ROUTE.on) cancelRoute(true);
    S_RETREAT_PICK = true;
    $('navBanner').classList.add('on');
    $('navRemain').textContent = '离线撤退规划';
    $('navOff').textContent = '点地图选择目标撤退点（村口/公路/停车场）';
    $('navStop').textContent = '取消';
    toast('请点击地图上的目标撤退点');
  }

  function cancelRetreatPick() {
    S_RETREAT_PICK = false;
    $('navBanner').classList.remove('on', 'warn');
    $('navStop').textContent = '结束';
  }

  function retreatToPoint(destLat, destLon, destName) {
    S_RETREAT_PICK = false;
    var startLat, startLon;
    if (S.lastFix && S.lastFix.la != null) {
      startLat = S.lastFix.la; startLon = S.lastFix.lo;
    } else {
      var c = S.map.getCenter(), w = undisp(c.lat, c.lng);
      startLat = w[0]; startLon = w[1];
    }
    var distM = Geo.dist([startLat, startLon], [destLat, destLon]);
    if (!NATIVE || typeof N.route !== 'function') {
      toast('离线算路仅在安卓端可用，已切换直线方位指引');
      startWptNav({ name: destName || '撤退目标', la: destLat, lo: destLon });
      return;
    }
    ROUTE.on = true;
    ROUTE.a = [startLat, startLon];
    ROUTE.b = [destLat, destLon];
    if (ROUTE.layer) S.map.removeLayer(ROUTE.layer);
    ROUTE.layer = L.layerGroup().addTo(S.map);
    L.circleMarker(disp(startLat, startLon), { radius: 7, color: '#fff', weight: 2, fillColor: '#30d158', fillOpacity: 1 }).addTo(ROUTE.layer);
    L.circleMarker(disp(destLat, destLon), { radius: 7, color: '#fff', weight: 2, fillColor: '#ff9f0a', fillOpacity: 1 }).addTo(ROUTE.layer);
    $('navBanner').classList.add('on');
    $('navRemain').textContent = '正在离线算路…';
    $('navOff').textContent = '目标「' + (destName || '撤退点') + '」直线 ' + (distM >= 1000 ? (distM / 1000).toFixed(2) + 'km' : Math.round(distM) + 'm');
    $('navStop').textContent = '取消';
    requestRoute();
  }

  /* ---------- Gaia风格：记录主屏自定义指标槽位 + 一键全屏 + 离线户外绳结手册 ---------- */
  var S_RP_SLOT_L = localStorage.getItem('rp_slot_l') || 'pace';
  var S_RP_SLOT_L2 = localStorage.getItem('rp_slot_l2') || 'gain';
  var S_RP_SLOT_R = localStorage.getItem('rp_slot_r') || 'time';
  var S_RP_SLOT_R2 = localStorage.getItem('rp_slot_r2') || 'spd';
  var RP_METRIC_OPTS = [
    ['gain', '累计爬升(m)'], ['time', '运动耗时'], ['movTime', '移动时间'], ['pace', '平均配速'],
    ['loss', '累计下降(m)'], ['spd', '实时速度 km/h'], ['maxAlt', '最高海拔'], ['eleDiff', '海拔落差(m)'],
    ['slopeNow', '当前坡度(%)'], ['vam', '爬升率 VAM'],
    ['remDist', '剩余距离(km)'], ['remGain', '剩余爬升(m)'], ['eta', '预计抵达 ETA'], ['offTrack', '偏离路线(m)'],
    ['sunsetCd', '日落倒计时'], ['baroTrend', '气压趋势(hPa)'], ['windNow', '风速风向'], ['tempNow', '实时气温'],
    ['hr', '实时心率 bpm'], ['acc', 'GPS 精度']
  ];
  function openSlotPicker(side) {
    var cur = side === 'L' ? S_RP_SLOT_L : (side === 'L2' ? S_RP_SLOT_L2 : (side === 'R2' ? S_RP_SLOT_R2 : S_RP_SLOT_R));
    var names = { L: '左上', L2: '左下', R: '右上', R2: '右下' };
    var h = '<h3>选择' + (names[side] || '槽位') + '显示指标</h3><div class="slot-grid">';
    RP_METRIC_OPTS.forEach(function (pair) {
      h += '<button class="segBtn ' + (cur === pair[0] ? 'on' : '') + '" data-slot="' + pair[0] + '">' + pair[1] + '</button>';
    });
    h += '</div>';
    openSheet(h);
    $('sheetBody').querySelectorAll('[data-slot]').forEach(function (btn) {
      btn.onclick = function () {
        var v = btn.dataset.slot;
        if (side === 'L') { S_RP_SLOT_L = v; localStorage.setItem('rp_slot_l', v); }
        else if (side === 'L2') { S_RP_SLOT_L2 = v; localStorage.setItem('rp_slot_l2', v); }
        else if (side === 'R2') { S_RP_SLOT_R2 = v; localStorage.setItem('rp_slot_r2', v); }
        else { S_RP_SLOT_R = v; localStorage.setItem('rp_slot_r', v); }
        closeSheet();
        if (S.rec) updateHud();
        toast('已切换指标');
      };
    });
  }

  function setFullscreenMap(on) {
    document.body.classList.toggle('full-map', !!on);
    var btn = $('btnExitFull');
    if (btn) btn.classList.toggle('hidden', !on);
    if (on) closeSheet();
  }

  /* ---------- 离线户外绳结图解手册（12种经典户外绳结，零网络依赖） ---------- */
  var KNOTS_DATA = [
    {
      id: 'bowline', cat: 'loop', catName: '固定环结', name: '布林结（称人结）', en: 'Bowline',
      tag: '绳结之王 · 受力不卡死',
      use: '系树干固定、救援套环、连接主绳与装备，承重再大也能轻松解开。',
      warn: '单布林结在剧烈反复松紧下可能松动，承重时务必在绳尾加打一个防脱单结。',
      steps: [
        '在主绳（长端）上顺手拧出一个小圆圈（“树洞”），注意主绳在下方、圈口在上方。',
        '将绳头（“兔子”）从下往上穿过小圆圈钻出来。',
        '绳头绕过主绳（“大树”）背面一圈。',
        '绳头再次从上往下钻回小圆圈内，拉紧主绳与绳头定型。'
      ],
      svg: '<svg viewBox="0 0 220 110" width="100%" height="110"><path d="M22 86 C60 86 72 34 108 34 C142 34 148 76 112 76 C84 76 80 54 96 42" fill="none" stroke="#2997ff" stroke-width="5" stroke-linecap="round"/><path d="M96 42 C112 24 162 24 190 55 C202 68 188 92 152 88 C126 85 110 64 114 48" fill="none" stroke="#30d158" stroke-width="5" stroke-linecap="round"/><circle cx="108" cy="54" r="14" fill="none" stroke="rgba(255,255,255,0.28)" stroke-width="1.5" stroke-dasharray="3 3"/><text x="16" y="103" fill="currentColor" font-size="10" opacity="0.7">主绳(蓝)</text><text x="152" y="103" fill="#30d158" font-size="10">工作端(绿)</text></svg>'
    },
    {
      id: 'fig8loop', cat: 'loop', catName: '固定环结', name: '双八字环结', en: 'Figure-8 on a Bight',
      tag: '攀登主保护 · 极高强度',
      use: '登山结组、安全带主保护点、陡坡固定主绳，强力承重最可靠。',
      warn: '拉紧后需理顺双绳平行无交叉，绳尾保留至少 10 倍绳径长度。',
      steps: [
        '将绳端对折形成双股绳环（长度视所需套环大小而定）。',
        '把双股绳环向上绕过主绳，先绕满一圈再反折形成数字“8”字交叉。',
        '将对折的环头从正面穿入上方8字孔洞。',
        '双手分别拉紧主绳与环头，理顺并列双绳即可。'
      ],
      svg: '<svg viewBox="0 0 220 110" width="100%" height="110"><path d="M20 55 C55 55 68 24 98 24 C128 24 128 86 98 86 C68 86 68 38 118 38" fill="none" stroke="#2997ff" stroke-width="5" stroke-linecap="round"/><path d="M118 38 C168 38 198 22 198 55 C198 88 168 72 118 72 C100 72 90 62 84 55" fill="none" stroke="#30d158" stroke-width="5" stroke-linecap="round"/></svg>'
    },
    {
      id: 'butterfly', cat: 'loop', catName: '固定环结', name: '阿尔卑斯蝴蝶结', en: 'Alpine Butterfly',
      tag: '中段造环 · 三向受力',
      use: '在绳索中间制造不滑移的挂环，用于多人结组、隔离受损绳段或中间挂水壶。',
      warn: '确认两根主绳方向受力时中间环完全不走位再投入使用。',
      steps: [
        '将绳索在左手掌心顺向绕 2 圈，使手心出现 3 根并排绳段。',
        '捏起最右侧的绳段向左跨过中间两根，放到最左侧。',
        '再把此刻位于最右侧的绳段捏起，拉向左侧并从下面兜过其余两根绳。',
        '向上翻出形成独立挂环，拉紧左右两端主绳定型。'
      ],
      svg: '<svg viewBox="0 0 220 110" width="100%" height="110"><path d="M16 74 L74 74 C92 74 96 48 110 48 C124 48 128 74 146 74 L204 74" fill="none" stroke="#2997ff" stroke-width="5" stroke-linecap="round"/><path d="M90 66 C86 24 134 24 130 66 C126 84 94 84 90 66 Z" fill="none" stroke="#30d158" stroke-width="5" stroke-linecap="round"/></svg>'
    },
    {
      id: 'clove', cat: 'hitch', catName: '营地捆绑', name: '双套结（丁香结）', en: 'Clove Hitch',
      tag: '快速系柱 · 随时调松紧',
      use: '天幕主杆固定、木桩系绳、营地挂灯或晾衣绳起点，绑解极快。',
      warn: '光滑圆杆或单向剧烈抖动时易松，长期受力请在绳尾加打两个半结锁死。',
      steps: [
        '绳头绕过树干或天幕杆一圈，从主绳上方交叉压过。',
        '继续沿同一方向再绕杆子第二圈。',
        '将绳头从第二圈交叉点下方塞过去穿出。',
        '拉紧两端，双绳互相压紧即锁定。'
      ],
      svg: '<svg viewBox="0 0 220 110" width="100%" height="110"><rect x="92" y="12" width="36" height="86" rx="10" fill="rgba(128,128,128,0.28)" stroke="rgba(255,255,255,0.22)"/><path d="M26 38 L132 38 C142 38 142 54 128 56 L88 62" fill="none" stroke="#2997ff" stroke-width="5" stroke-linecap="round"/><path d="M88 62 L134 62 C144 62 144 78 128 78 L194 78" fill="none" stroke="#30d158" stroke-width="5" stroke-linecap="round"/></svg>'
    },
    {
      id: 'tautline', cat: 'hitch', catName: '营地捆绑', name: '防滑营绳结', en: 'Taut-Line Hitch',
      tag: '可调松紧 · 帐篷天幕必备',
      use: '地钉与天幕/帐篷风绳连接，没带风绳调节片时可沿主绳自由滑动拉紧。',
      warn: '拉紧后向前滑动可收紧，向后滑动可放松；湿滑细绳可多绕一圈防滑。',
      steps: [
        '绳头先绕过地钉回到主绳旁。',
        '绳头在主绳内侧连续向地钉方向缠绕 2 圈。',
        '绳头再跨到前两圈外侧，沿同方向再打 1 个半结。',
        '收紧结体后，捏住结身沿主绳上下推拉即可调节风绳张力。'
      ],
      svg: '<svg viewBox="0 0 220 110" width="100%" height="110"><path d="M22 55 L176 55 C196 55 196 86 172 86 L132 86" fill="none" stroke="#2997ff" stroke-width="5" stroke-linecap="round"/><path d="M132 86 C118 86 118 36 106 36 C96 36 96 74 86 74 C76 74 76 36 66 36 C56 36 56 76 46 76" fill="none" stroke="#30d158" stroke-width="4.5" stroke-linecap="round"/></svg>'
    },
    {
      id: 'trucker', cat: 'hitch', catName: '营地捆绑', name: '卡车司机结', en: "Trucker's Hitch",
      tag: '3:1 省力倍增 · 拉紧神器',
      use: '重装行李捆绑、强风天幕主脊绳极限拉紧，自带简易滑轮省力效果。',
      warn: '拉紧后务必用活扣半结锁死，解开时一抽绳头即可秒解。',
      steps: [
        '在主绳中段拧一个活套圈作为“滑轮孔”。',
        '绳头绕过远端锚点（树干或地钉）后，穿回这个活套圈。',
        '用力向锚点方向下拉绳头，利用 3:1 省力比将主绳绷紧如琴弦。',
        '捏紧交叉处，用绳头在下方打两个活半结锁死。'
      ],
      svg: '<svg viewBox="0 0 220 110" width="100%" height="110"><path d="M18 50 L84 50 C100 50 100 28 84 28 C68 28 68 50 84 50 L184 50" fill="none" stroke="#2997ff" stroke-width="4.8" stroke-linecap="round"/><path d="M184 50 C200 50 200 74 182 74 L84 54 L148 88" fill="none" stroke="#30d158" stroke-width="4.8" stroke-linecap="round"/></svg>'
    },
    {
      id: 'square', cat: 'bend', catName: '接绳结', name: '平结（方结）', en: 'Square / Reef Knot',
      tag: '急救包扎 · 轻量捆扎',
      use: '三角巾急救包扎、捆绑睡袋/防潮垫，扁平不硌肉。',
      warn: '绝对不可用于登山承重或连接两根粗细不同的绳索，受力拉扯易翻结滑脱！',
      steps: [
        '左绳压右绳，绕一圈打第一个半结（口诀：左压右）。',
        '再将此时在右侧的同一根绳压到左绳上方，打第二个半结（口诀：右压左）。',
        '拉紧四端，检查两侧绳环是否对称互扣、同侧进出。'
      ],
      svg: '<svg viewBox="0 0 220 110" width="100%" height="110"><path d="M22 40 L92 40 C116 40 116 70 92 70 L22 70" fill="none" stroke="#2997ff" stroke-width="5" stroke-linecap="round"/><path d="M198 40 L128 40 C104 40 104 70 128 70 L198 70" fill="none" stroke="#30d158" stroke-width="5" stroke-linecap="round"/></svg>'
    },
    {
      id: 'fisherman', cat: 'bend', catName: '接绳结', name: '双渔人结', en: "Double Fisherman's",
      tag: '登山接绳标准 · 极强防滑',
      use: '连接两根同径登山绳、制作普鲁士抓结辅绳环，越拉越紧。',
      warn: '重度承重后极难解开，适合固定接绳或制作永久绳环。',
      steps: [
        '将两根绳端反向并排重叠约 30 厘米。',
        '用绿绳头在蓝主绳上向前缠绕 2 圈，再从两圈内侧穿回拉紧（形成双单结）。',
        '同样用蓝绳头在绿主绳上打一个对称的双单结。',
        '用力向两边拉主绳，两个双单结紧紧顶撞咬合即完成。'
      ],
      svg: '<svg viewBox="0 0 220 110" width="100%" height="110"><path d="M18 55 L118 55" fill="none" stroke="#2997ff" stroke-width="5" stroke-linecap="round"/><path d="M102 55 L202 55" fill="none" stroke="#30d158" stroke-width="5" stroke-linecap="round"/><rect x="74" y="42" width="26" height="26" rx="8" fill="none" stroke="#30d158" stroke-width="4.5"/><rect x="120" y="42" width="26" height="26" rx="8" fill="none" stroke="#2997ff" stroke-width="4.5"/></svg>'
    },
    {
      id: 'sheetbend', cat: 'bend', catName: '接绳结', name: '接绳结（单织布结）', en: 'Sheet Bend',
      tag: '粗细绳对接专用',
      use: '当手头只有一粗一细两根不同直径的绳子需要接长时，首选此结。',
      warn: '如果粗细差异悬殊或绳身湿滑，请将细绳多绕一圈做成“双接绳结”。',
      steps: [
        '将较粗的蓝绳端对折弯成一个 U 形绳耳。',
        '较细的绿绳头从下方穿过蓝绳耳。',
        '绿绳绕过蓝绳耳的两根绳臂背面一圈。',
        '将绿绳头塞回绿绳自身与蓝绳耳之间压紧，拉紧两端。'
      ],
      svg: '<svg viewBox="0 0 220 110" width="100%" height="110"><path d="M22 36 L98 36 C122 36 122 74 98 74 L22 74" fill="none" stroke="#2997ff" stroke-width="6.5" stroke-linecap="round"/><path d="M198 55 L112 55 C94 55 94 26 118 26 C138 26 138 82 114 82 L88 64" fill="none" stroke="#30d158" stroke-width="4" stroke-linecap="round"/></svg>'
    },
    {
      id: 'prusik', cat: 'friction', catName: '抓结制动', name: '普鲁士抓结', en: 'Prusik Knot',
      tag: '双向摩擦抓结 · 自救核心',
      use: '套在主绳上徒手攀升、速降备份制动、过溪牵引保护，松手即刹停。',
      warn: '辅绳直径应为主绳的 60%～70%（如 6mm 辅绳抓 9–10mm 主绳），湿冰绳需绕满 3 圈。',
      steps: [
        '准备一根用双渔人结接好的细辅绳圈。',
        '将辅绳圈搭在主绳上，把另一端穿入环中绕主绳一圈（形成云雀结）。',
        '重复向内穿过主绳共 3 圈，使绳圈整齐并列排在主绳上。',
        '理顺绳股避免重叠，推松可沿主绳滑动，拉紧下端即瞬间咬死主绳。'
      ],
      svg: '<svg viewBox="0 0 220 110" width="100%" height="110"><line x1="18" y1="36" x2="202" y2="36" stroke="#2997ff" stroke-width="6.5" stroke-linecap="round"/><path d="M84 24 C84 52 94 52 94 24 M100 24 C100 52 110 52 110 24 M116 24 C116 52 126 52 126 24 M132 24 C132 52 142 52 142 24" fill="none" stroke="#30d158" stroke-width="4" stroke-linecap="round"/><path d="M108 50 L108 92 C108 100 118 100 118 92 L118 50" fill="none" stroke="#30d158" stroke-width="4"/></svg>'
    },
    {
      id: 'munter', cat: 'friction', catName: '抓结制动', name: '意大利半扣', en: 'Munter Hitch',
      tag: '应急保护与缓降 · 救命结',
      use: '没带 ATC/八字环下降器时，只需一把梨形 HMS 主锁就能实现安全保护与可控缓降。',
      warn: '必须使用大开口梨形主锁并拧紧锁门，制动端始终不能松手。',
      steps: [
        '在绳子上同向拧出两个相邻的圆环（方向相反的“耳朵”）。',
        '像合书一样把两个圆环叠在一起。',
        '将梨形主锁同时扣入这两个叠加的绳环并锁紧锁门。',
        '测试正反方向抽动，确认绳结能在主锁内顺畅翻转制动。'
      ],
      svg: '<svg viewBox="0 0 220 110" width="100%" height="110"><rect x="78" y="16" width="64" height="78" rx="28" fill="none" stroke="rgba(255,255,255,0.4)" stroke-width="5"/><path d="M40 94 C72 94 84 42 110 42 C136 42 136 74 110 74 C90 74 96 28 134 28" fill="none" stroke="#2997ff" stroke-width="4.5" stroke-linecap="round"/><path d="M134 28 C156 28 164 62 184 94" fill="none" stroke="#30d158" stroke-width="4.5" stroke-linecap="round"/></svg>'
    },
    {
      id: 'stopper8', cat: 'stopper', catName: '防脱收绳', name: '单八字防脱结', en: 'Figure-8 Stopper',
      tag: '绳尾防脱 · 保护底线',
      use: '打在下降绳或保护绳末端，防止绳头意外滑脱保护器或滑轮。',
      warn: '比普通单结体积更大、更牢靠，且受力后依然容易解开。',
      steps: [
        '离绳尾约 20 厘米处先弯出一个绳圈。',
        '将绳头从主绳背后绕过一整圈回到正面。',
        '把绳头塞进第一步的绳圈内穿出，呈现清晰“8”字。',
        '拉紧两端，确认绳尾至少留出 10 厘米余量。'
      ],
      svg: '<svg viewBox="0 0 220 110" width="100%" height="110"><path d="M22 55 C58 55 68 24 98 24 C126 24 128 84 156 84 C180 84 186 55 162 42 C138 28 122 86 94 86 C68 86 70 55 104 55" fill="none" stroke="#30d158" stroke-width="5" stroke-linecap="round"/></svg>'
    }
  ];

  function renderKnots(activeCat) {
    var cat = activeCat || 'all';
    var cats = [['all', '全部'], ['loop', '环结'], ['hitch', '营地捆绑'], ['bend', '接绳'], ['friction', '抓结制动'], ['stopper', '防脱']];
    var list = cat === 'all' ? KNOTS_DATA : KNOTS_DATA.filter(function (k) { return k.cat === cat; });
    var h = '<h3>户外绳结手册</h3><div class="osm-tip">内置 <b>' + KNOTS_DATA.length + '</b> 种经典户外绳结 · 完全离线可用</div>';
    h += '<div class="chips" style="margin-bottom:10px">' +
      cats.map(function (c) {
        return '<button class="chip ' + (cat === c[0] ? 'on' : '') + '" data-kcat="' + c[0] + '">' + c[1] + '</button>';
      }).join('') + '</div>';
    list.forEach(function (k) {
      h += '<div class="row" data-kid="' + k.id + '"><div class="grow"><b>' + Geo.esc(k.name) + '</b><small>' +
        Geo.esc(k.catName) + ' · ' + Geo.esc(k.tag) + '</small></div><span class="chev">›</span></div>';
    });
    openSub(h, renderToolbox);
    $('sheetBody').querySelectorAll('[data-kcat]').forEach(function (b) {
      b.onclick = function () { renderKnots(b.dataset.kcat); };
    });
    $('sheetBody').querySelectorAll('[data-kid]').forEach(function (el) {
      el.onclick = function () {
        var k = KNOTS_DATA.filter(function (x) { return x.id === el.dataset.kid; })[0];
        if (k) renderKnotDetail(k, cat);
      };
    });
  }

  function renderKnotDetail(k, backCat) {
    var h = '<h3>' + Geo.esc(k.name) + '</h3>' +
      '<div class="corr-sub">' + Geo.esc(k.en) + ' · <b>' + Geo.esc(k.tag) + '</b></div>' +
      '<div class="knot-svg-box">' + k.svg + '</div>' +
      '<div class="knot-card"><b>适用场景</b><p>' + Geo.esc(k.use) + '</p></div>' +
      '<div class="section">分步系法</div><ol class="knot-steps">' +
      k.steps.map(function (s) { return '<li>' + Geo.esc(s) + '</li>'; }).join('') +
      '</ol>' +
      '<div class="corr-warn">安全提醒：' + Geo.esc(k.warn) + '</div>';
    openSub(h, function () { renderKnots(backCat); });
  }

  function renderToolbox() {
    SHEET_RENDER = renderToolbox;
    S.inDetail = null;
    var h = '<h3>户外工具箱</h3><div class="toolGrid">';
    h += '<button class="toolCard" id="tlCockpit"><span class="tlIco"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 14l4-4"/><path d="M3.34 19a10 10 0 1 1 17.32 0"/><line x1="6" y1="19" x2="18" y2="19"/></svg></span><b>户外仪表盘</b><small>全屏实时数据大屏</small></button>';
    h += '<button class="toolCard" id="tlWeather"><span class="tlIco"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg></span><b>气象</b><small id="tlWxSub">风速 · 气压 · 24h预报</small></button>';
    h += '<button class="toolCard" id="tlMeasure"><span class="tlIco"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 17L17 3l4 4L7 21H3v-4z"/><path d="M14 6l4 4"/><path d="M10 10l2 2"/><path d="M7 13l2 2"/></svg></span><b>地图测距</b><small>多点量算距离</small></button>';
    h += '<button class="toolCard" id="tlDrawRoute"><span class="tlIco"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg></span><b>手绘路线</b><small>点图画攻略 · 估里程与用时</small></button>';
    h += '<button class="toolCard" id="tlRoute"><span class="tlIco"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="6" cy="19" r="2.5"/><circle cx="18" cy="5" r="2.5"/><path d="M8.5 19h5a4 4 0 0 0 0-8h-3a4 4 0 0 1 0-8h5"/></svg></span><b>离线规划</b><small>BRouter 步道算路</small></button>';
    h += '<button class="toolCard" id="tlBtRecv"><span class="tlIco"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="6.5 6.5 17.5 17.5 12 23 12 1 17.5 6.5 6.5 17.5"/></svg></span><b>蓝牙近传</b><small>无网接收队友轨迹与路点</small></button>';
    h += '<button class="toolCard ' + (S_CROSSHAIR_ON ? 'on' : '') + '" id="tlCrosshair"><span class="tlIco"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="7"/><path d="M12 2v4M12 18v4M2 12h4M18 12h4"/></svg></span><b>准星标定</b><small>' + (S_CROSSHAIR_ON ? '已开启 · 距离与方位' : '已关闭 · 点击开启') + '</small></button>';
    h += '<button class="toolCard ' + (S.hr.on ? 'on' : '') + '" id="tlHR"><span class="tlIco"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21.2l7.8-7.7 1-1.1a5.5 5.5 0 0 0 0-7.8z"/></svg></span><b>蓝牙心率带</b><small>' + (S.hr.on ? ('已连接 · ' + (S.hr.bpm || '—') + ' bpm') : '点击搜索连接') + '</small></button>';
    h += '<button class="toolCard toolCard-retreat" id="tlRetreat"><span class="tlIco"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M9 14L4 9l5-5"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg></span><b>离线撤退规划</b><small>无网规划下撤路线</small></button>';
    h += '<button class="toolCard" id="tlBaro"><span class="tlIco"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg></span><b>气压海拔校准</b><small id="tlBaroSub">' + (S_BARO_OFFSET ? ('已校准 ' + (S_BARO_OFFSET > 0 ? '+' : '') + Math.round(S_BARO_OFFSET) + 'm') : '用已知海拔标定') + '</small></button>';
    h += '<button class="toolCard" id="tlKnots"><span class="tlIco"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M7 17a4 4 0 0 1 0-8h3a4 4 0 0 1 0 8H7z"/><path d="M14 7h3a4 4 0 0 1 0 8h-3a4 4 0 0 1 0-8z"/></svg></span><b>户外绳结手册</b><small>12 种离线图解教程</small></button>';
    h += '<button class="toolCard toolCard-sos" id="tlSos"><span class="tlIco"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg></span><b>一键 SOS 求助</b><small id="tlSosSub">发送当前坐标短信</small></button>';
    h += '</div>';
    h += '<div class="toolSectionLabel">开源地图检索（国内数据较稀疏）</div><div class="toolGrid">';
    h += '<button class="toolCard" id="tlOsmPois"><span class="tlIco"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-6.5-5.8-6.5-11a6.5 6.5 0 1 1 13 0c0 5.2-6.5 11-6.5 11z"/><circle cx="12" cy="10" r="2.2"/></svg></span><b>周边户外 POI</b><small>山峰/水源/营地离线保存</small></button>';
    h += '<button class="toolCard" id="tlOsmTrails"><span class="tlIco"><svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 18l5-10 4 6 3-4 6 8H3z"/><circle cx="17.5" cy="6.5" r="2"/></svg></span><b>周边开源步道</b><small>检索视野内 OSM 徒步路线</small></button>';
    h += '</div>';
    openSheet(h, true, true);

    var on = function (id, fn) { var el = $(id); if (el) el.onclick = fn; };
    on('tlCockpit', function () { closeSheet(); openCockpit(); });
    on('tlWeather', function () { renderWeather(renderToolbox); });
    on('tlMeasure', function () { closeSheet(); startMeasure(); });
    on('tlDrawRoute', function () { closeSheet(); startDrawRoute(); });
    on('tlRoute', function () { closeSheet(); startRoute(); });
    on('tlBtRecv', function () { openBtReceiveSheet(); });
    on('tlCrosshair', function () {
      S_CROSSHAIR_ON = !S_CROSSHAIR_ON;
      localStorage.setItem('crosshair_on', S_CROSSHAIR_ON ? '1' : '0');
      $('crosshair').classList.toggle('hidden', !S_CROSSHAIR_ON && !S_MOVING_WPT);
      updateCoord();
      renderToolbox();
    });
    on('tlHR', function () { renderHR(); });
    on('tlRetreat', function () { startRetreatPlan(); });
    on('tlBaro', function () { openBaroCalib(); });
        on('tlOsmPois', function () { renderOsmPois(); });
        on('tlOsmTrails', function () { renderOsmTrails(); });
        on('tlKnots', function () { renderKnots('all'); });
    on('tlFullscreen', function () { setFullscreenMap(true); });
        on('tlSos', function () { sendSOS(); });
    if (S_WX_CACHE && S_WX_CACHE.data) {
      var ws = $('tlWxSub');
      if (ws) ws.textContent = S_WX_CACHE.data.temp + '°C · ' + S_WX_CACHE.data.desc;
    }
    DB.getMeta('sosPhone').then(function (v) {
      var el = $('tlSosSub');
      if (el) el.textContent = v ? ('发至 ' + v) : '点击设置紧急联系人';
    });
  }

  /* ---------- OpenStreetMap / Overpass 视野内开源步道检索 ---------- */
  var S_OSM_PREVIEW = null;
  function clearOsmPreview() {
    if (S_OSM_PREVIEW && S.map) {
      S.map.removeLayer(S_OSM_PREVIEW);
      S_OSM_PREVIEW = null;
    }
  }
  function parseOverpassRoutes(json) {
    var els = (json && json.elements) || [];
    var routes = [];
    var netNames = { iwn: '国际步道', nwn: '国家步道', rwn: '区域步道', lwn: '本地步道' };
    els.forEach(function (el) {
      if (el.type !== 'relation' || !el.members) return;
      var tags = el.tags || {};
      var name = tags['name:zh'] || tags['name:zh-Hans'] || tags.name || tags.ref || ('OSM 步道 #' + el.id);
      var pts = [];
      var segCount = 0;
      el.members.forEach(function (m) {
        if (m.type !== 'way' || !m.geometry || m.geometry.length < 2) return;
        var g = m.geometry;
        if (pts.length > 0) {
          var prev = pts[pts.length - 1];
          var dStart = Geo.dist([prev.la, prev.lo], [g[0].lat, g[0].lon]);
          var dEnd = Geo.dist([prev.la, prev.lo], [g[g.length - 1].lat, g[g.length - 1].lon]);
          if (dEnd < dStart && dEnd < 80) {
            g = g.slice().reverse();
            dStart = dEnd;
          }
          if (dStart > 80) pts.push({ gap: true });
        }
        g.forEach(function (pt) {
          pts.push({ la: pt.lat, lo: pt.lon, al: null, t: Date.now() });
        });
        segCount++;
      });
      var validPts = pts.filter(function (p) { return !p.gap; });
      if (validPts.length < 2) return;
      var dist = 0, prevPt = null;
      pts.forEach(function (p) {
        if (p.gap) { prevPt = null; return; }
        if (prevPt) dist += Geo.dist([prevPt.la, prevPt.lo], [p.la, p.lo]);
        prevPt = p;
      });
      routes.push({
        id: 'osm_' + el.id,
        name: name,
        ref: tags.ref || '',
        network: netNames[tags.network] || '开源步道',
        dist: dist,
        segCount: segCount,
        points: pts
      });
    });
    routes.sort(function (a, b) { return b.dist - a.dist; });
    return routes;
  }

  function queryOverpassViewport(s, w, n, e) {
    var q = '[out:json][timeout:18];relation["type"="route"]["route"~"^(hiking|foot|walking)$"](' +
      s.toFixed(4) + ',' + w.toFixed(4) + ',' + n.toFixed(4) + ',' + e.toFixed(4) + ');out body geom;';
    var endpoints = [
      'https://overpass-api.de/api/interpreter',
      'https://overpass.kumi.systems/api/interpreter'
    ];
    function tryIdx(idx) {
      if (idx >= endpoints.length) return Promise.reject(new Error('OVERPASS_FAIL'));
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var tOut = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 12000) : null;
      return fetch(endpoints[idx], {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: 'data=' + encodeURIComponent(q),
        signal: ctrl ? ctrl.signal : undefined
      }).then(function (r) {
        if (tOut) clearTimeout(tOut);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }).catch(function () {
        return tryIdx(idx + 1);
      });
    }
    return tryIdx(0);
  }

  /* ---------- 周边户外 POI 检索与一键离线存入路点（山峰/水源/营地/停车场） ---------- */
  function queryOverpassPois(s, w, n, e) {
    var bb = '(' + s.toFixed(4) + ',' + w.toFixed(4) + ',' + n.toFixed(4) + ',' + e.toFixed(4) + ')';
    var q = '[out:json][timeout:18];(' +
      'node["natural"~"^(peak|saddle|spring)$"]' + bb + ';' +
      'node["amenity"~"^(drinking_water|shelter|parking|toilets)$"]' + bb + ';' +
      'node["tourism"~"^(camp_site|alpine_hut|wilderness_hut|viewpoint)$"]' + bb + ';' +
      ');out body 160;';
    var endpoints = [
      'https://overpass-api.de/api/interpreter',
      'https://overpass.kumi.systems/api/interpreter'
    ];
    function tryIdx(idx) {
      if (idx >= endpoints.length) return Promise.reject(new Error('OVERPASS_FAIL'));
      var ctrl = (typeof AbortController !== 'undefined') ? new AbortController() : null;
      var tOut = ctrl ? setTimeout(function () { try { ctrl.abort(); } catch (e) {} }, 12000) : null;
      return fetch(endpoints[idx], {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8' },
        body: 'data=' + encodeURIComponent(q),
        signal: ctrl ? ctrl.signal : undefined
      }).then(function (r) {
        if (tOut) clearTimeout(tOut);
        if (!r.ok) throw new Error('HTTP ' + r.status);
        return r.json();
      }).catch(function () { return tryIdx(idx + 1); });
    }
    return tryIdx(0);
  }

  function classifyOsmPoi(el, centerLat, centerLon) {
    var tags = el.tags || {};
    var cat = 'other', catLabel = '户外点', icon = 'pin', color = '#2997ff';
    if (tags.natural === 'peak' || tags.natural === 'saddle') {
      cat = 'peak'; catLabel = tags.natural === 'peak' ? '山峰' : '垭口'; icon = 'peak'; color = '#ff9f0a';
    } else if (tags.amenity === 'drinking_water' || tags.natural === 'spring') {
      cat = 'water'; catLabel = tags.natural === 'spring' ? '山泉水源' : '饮水点'; icon = 'water'; color = '#2997ff';
    } else if (tags.amenity === 'shelter' || tags.tourism === 'camp_site' || tags.tourism === 'alpine_hut' || tags.tourism === 'wilderness_hut' || tags.tourism === 'viewpoint') {
      cat = 'camp';
      catLabel = tags.tourism === 'viewpoint' ? '观景台' : (tags.tourism === 'camp_site' ? '营地' : '避难亭/木屋');
      icon = tags.tourism === 'viewpoint' ? 'view' : 'camp';
      color = '#30d158';
    } else if (tags.amenity === 'parking' || tags.amenity === 'toilets') {
      cat = 'util'; catLabel = tags.amenity === 'parking' ? '停车场' : '公厕'; icon = 'park'; color = '#8e8e93';
    }
    var name = tags['name:zh'] || tags['name:zh-Hans'] || tags.name || catLabel;
    var ele = tags.ele ? parseFloat(tags.ele) : null;
    if (ele != null && isNaN(ele)) ele = null;
    var dist = Geo.dist([centerLat, centerLon], [el.lat, el.lon]);
    return {
      osmId: el.id, name: name, cat: cat, catLabel: catLabel, icon: icon, color: color,
      la: el.lat, lo: el.lon, al: ele, dist: dist,
      note: catLabel + (ele != null ? (' · 海拔 ' + Math.round(ele) + 'm') : '')
    };
  }

  function renderOsmPois() {
    var b = S.map.getBounds();
    var sw = undisp(b.getSouthWest().lat, b.getSouthWest().lng);
    var ne = undisp(b.getNorthEast().lat, b.getNorthEast().lng);
    var c = S.map.getCenter(), cw = undisp(c.lat, c.lng);
    var s = Math.min(sw[0], ne[0]), n = Math.max(sw[0], ne[0]);
    var w = Math.min(sw[1], ne[1]), e = Math.max(sw[1], ne[1]);

    var h = '<div class="wx-head"><h3>周边户外 POI</h3><button class="segBtn" id="poiRef" style="flex:0 0 auto;padding:0 12px;height:30px">重新检索</button></div>';
    if ((n - s) > 0.65 || (e - w) > 0.65) {
      h += '<div class="empty">当前地图视野过大（超过约 60 公里）<br>请先放大地图到目标山区，再点「重新检索」拉取山峰、水源、营地与停车场。</div>';
      openSub(h, renderToolbox);
      if ($('poiRef')) $('poiRef').onclick = renderOsmPois;
      return;
    }

    h += '<div class="empty" id="poiBody">正在检索当前视野内的山峰、水源、营地与停车场…</div>';
    openSub(h, renderToolbox);
    if ($('poiRef')) $('poiRef').onclick = renderOsmPois;

    queryOverpassPois(s, w, n, e).then(function (json) {
      var body = $('poiBody');
      if (!body) return;
      var all = ((json && json.elements) || [])
        .filter(function (el) { return el.type === 'node' && el.lat != null && el.lon != null; })
        .map(function (el) { return classifyOsmPoi(el, cw[0], cw[1]); })
        .sort(function (a, b) { return a.dist - b.dist; });

      if (!all.length) {
        body.className = 'empty';
        body.innerHTML = '当前视野内暂未找到已标注的 OSM 户外 POI<br>提示：偏远野山可结合奥维/两步路 KML 路点导入，或在现场长按地图打点。';
        return;
      }

      var activeCat = 'all';
      function savePoiWpt(p, silent) {
        var dup = S.wpts.some(function (x) {
          return x.name === p.name && Geo.dist([x.la, x.lo], [p.la, p.lo]) < 35;
        });
        if (dup) { if (!silent) toast('路点库已有：' + p.name); return false; }
        var wObj = {
          id: 'w_poi_' + p.osmId + '_' + Math.floor(Math.random() * 1000),
          name: p.name, note: p.note, folder: 'OSM周边POI',
          icon: p.icon, color: p.color, la: p.la, lo: p.lo, al: p.al,
          t: Date.now(), showName: true
        };
        S.wpts.push(wObj);
        DB.putWpt(wObj);
        return true;
      }

      function drawList() {
        var filtered = activeCat === 'all' ? all : all.filter(function (x) { return x.cat === activeCat; });
        var cats = [['all', '全部'], ['peak', '山峰'], ['water', '水源'], ['camp', '营地/亭'], ['util', '停车/厕']];
        var out = '<div class="chips" style="margin-bottom:10px">' +
          cats.map(function (pair) {
            var cnt = pair[0] === 'all' ? all.length : all.filter(function (x) { return x.cat === pair[0]; }).length;
            return '<button class="chip ' + (activeCat === pair[0] ? 'on' : '') + '" data-pcat="' + pair[0] + '">' + pair[1] + ' (' + cnt + ')</button>';
          }).join('') + '</div>';
        out += '<button class="btn-wide" id="poiSaveAll" style="margin-bottom:10px">一键全部离线存入路点（' + filtered.length + ' 个）</button>';
        filtered.slice(0, 60).forEach(function (p, idx) {
          var dStr = p.dist >= 1000 ? (p.dist / 1000).toFixed(2) + ' km' : Math.round(p.dist) + ' m';
          out += '<div class="row osm-row">' +
            '<div class="grow"><b>' + Geo.esc(p.name) + '</b><small>' +
            Geo.esc(p.catLabel) + (p.al != null ? (' · ' + Math.round(p.al) + 'm') : '') + ' · 距中心 ' + dStr + '</small></div>' +
            '<button class="segBtn" data-poi-go="' + idx + '" style="flex:0 0 auto;padding:0 10px;height:30px">定位</button>' +
            '<button class="segBtn on" data-poi-sv="' + idx + '" style="flex:0 0 auto;padding:0 10px;height:30px">存路点</button>' +
          '</div>';
        });
        body.className = '';
        body.innerHTML = out;

        body.querySelectorAll('[data-pcat]').forEach(function (b) {
          b.onclick = function () { activeCat = b.dataset.pcat; drawList(); };
        });
        if ($('poiSaveAll')) $('poiSaveAll').onclick = function () {
          var added = 0;
          filtered.forEach(function (p) { if (savePoiWpt(p, true)) added++; });
          drawWpts();
          toast(added ? ('已离线保存 ' + added + ' 个户外 POI 到「OSM周边POI」') : '这些 POI 都已在路点库中');
        };
        body.querySelectorAll('[data-poi-go]').forEach(function (b) {
          b.onclick = function (ev) {
            ev.stopPropagation();
            var p = filtered[Number(b.dataset.poiGo)];
            if (!p) return;
            S.follow = false;
            if ($('btnLocate')) $('btnLocate').classList.remove('on');
            S.map.setView(disp(p.la, p.lo), Math.max(S.map.getZoom(), 15));
            closeSheet();
            toast('已定位：' + p.name);
          };
        });
        body.querySelectorAll('[data-poi-sv]').forEach(function (b) {
          b.onclick = function (ev) {
            ev.stopPropagation();
            var p = filtered[Number(b.dataset.poiSv)];
            if (!p) return;
            if (savePoiWpt(p, false)) {
              drawWpts();
              toast('已存为离线路点：' + p.name);
            }
          };
        });
      }
      drawList();
    }).catch(function () {
      var body = $('poiBody');
      if (body) {
        body.className = 'empty';
        body.textContent = 'OpenStreetMap POI 接口连接超时，请稍后重试或放大视野再试';
      }
    });
  }

  function renderOsmTrails() {
    var b = S.map.getBounds();
    var sw = undisp(b.getSouthWest().lat, b.getSouthWest().lng);
    var ne = undisp(b.getNorthEast().lat, b.getNorthEast().lng);
    var s = Math.min(sw[0], ne[0]), n = Math.max(sw[0], ne[0]);
    var w = Math.min(sw[1], ne[1]), e = Math.max(sw[1], ne[1]);

    var h = '<div class="wx-head"><h3>周边开源步道 (OSM)</h3><button class="segBtn" id="osmRef" style="flex:0 0 auto;padding:0 12px;height:30px">重新检索</button></div>';
    if ((n - s) > 0.65 || (e - w) > 0.65) {
      h += '<div class="empty">当前地图视野过大（超过约 60 公里）<br>请先放大地图到目标山区，再点「重新检索」获取周边 OpenStreetMap 徒步路线。</div>';
      openSub(h, renderToolbox);
      if ($('osmRef')) $('osmRef').onclick = renderOsmTrails;
      return;
    }

    h += '<div class="empty" id="osmBody">正在从 OpenStreetMap 检索当前视野内的徒步路线…</div>';
    openSub(h, renderToolbox);
    if ($('osmRef')) $('osmRef').onclick = renderOsmTrails;

    queryOverpassViewport(s, w, n, e).then(function (json) {
      var body = $('osmBody');
      if (!body) return;
      var routes = parseOverpassRoutes(json);
      if (!routes.length) {
        body.className = 'empty';
        body.innerHTML = '当前视野内暂未找到已标注的 OSM 徒步路线<br>提示：可尝试缩小一点范围，或直接通过微信/两步路/六只脚「用其他应用打开 → 山脊」一键导入 GPX/KML。';
        return;
      }
      var out = '<div class="osm-tip">找到 <b>' + routes.length + '</b> 条开源步道 · 数据来自 OpenStreetMap</div>';
      routes.forEach(function (rt, idx) {
        out += '<div class="row osm-row">' +
          '<div class="grow"><b>' + Geo.esc(rt.name) + '</b><small>' +
          Geo.esc(rt.network) + (rt.ref ? (' · ' + Geo.esc(rt.ref)) : '') + ' · ' +
          Geo.fmtKm(rt.dist) + ' 公里</small></div>' +
          '<button class="segBtn" data-osm-pre="' + idx + '" style="flex:0 0 auto;padding:0 10px;height:30px">预览</button>' +
          '<button class="segBtn on" data-osm-save="' + idx + '" style="flex:0 0 auto;padding:0 10px;height:30px">存轨迹</button>' +
        '</div>';
      });
      body.className = '';
      body.innerHTML = out;

      body.querySelectorAll('[data-osm-pre]').forEach(function (btn) {
        btn.onclick = function (ev) {
          ev.stopPropagation();
          var rt = routes[Number(btn.dataset.osmPre)];
          if (!rt) return;
          clearOsmPreview();
          S_OSM_PREVIEW = polyOf(rt.points, '#2997ff', 5).addTo(S.map);
          var bb = L.latLngBounds([]);
          rt.points.forEach(function (p) { if (!p.gap && p.la != null) bb.extend(disp(p.la, p.lo)); });
          if (bb.isValid()) {
            S.follow = false;
            if ($('btnLocate')) $('btnLocate').classList.remove('on');
            S.map.fitBounds(bb, { padding: [50, 70], maxZoom: 15 });
          }
          closeSheet();
          toast('正在预览：' + rt.name);
        };
      });
      body.querySelectorAll('[data-osm-save]').forEach(function (btn) {
        btn.onclick = function (ev) {
          ev.stopPropagation();
          var rt = routes[Number(btn.dataset.osmSave)];
          if (!rt) return;
          clearOsmPreview();
          var t = {
            id: 't' + Date.now(),
            name: rt.name,
            group: 'OSM开源步道',
            created: Date.now(),
            ended: Date.now(),
            points: rt.points,
            dist: rt.dist,
            dur: 0,
            color: PALETTE[S.tracks.length % PALETTE.length]
          };
          S.tracks.unshift(t);
          DB.putTrack(t);
          showTrackOnMap(t);
          closeSheet();
          toast('已存为本地轨迹：' + rt.name);
        };
      });
    }).catch(function () {
      var body = $('osmBody');
      if (body) {
        body.className = 'empty';
        body.textContent = 'OpenStreetMap 步道接口连接超时，请稍后重试或放大视野再试';
      }
    });
  }

  /* ---------- 我的数据统一入口（轨迹 | 路点 | 照片） ---------- */
  function dataTabBarHtml(active) {
    return '<div class="dataTabs dataTabs-2">' +
      '<button class="dataTab ' + (active === 'tracks' ? 'on' : '') + '" data-dtab="tracks">轨迹 (' + S.tracks.length + ')</button>' +
      '<button class="dataTab ' + (active === 'wpts' ? 'on' : '') + '" data-dtab="wpts">路点 (' + S.wpts.length + ')</button>' +
      '</div>';
  }
  function bindDataTabs() {
    $('sheetBody').querySelectorAll('[data-dtab]').forEach(function (btn) {
      btn.onclick = function () { renderDataHub(btn.dataset.dtab); };
    });
  }
  function renderDataHub(tab) {
    S.dataTab = tab || S.dataTab || 'tracks';
    if (S.dataTab === 'wpts') renderWptFolders(true);
    else if (S.dataTab === 'photos') renderPhotos(null, true);
    else renderTracks(true);
  }

  function setSos() {
    DB.getMeta('sosPhone').then(function (v) {
      promptDialog({ title: '紧急联系人', msg: '求助短信会发到这个号码', value: v || '', placeholder: '手机号', ok: '保存' })
        .then(function (phone) {
          if (phone == null) return;
          DB.setMeta('sosPhone', phone);
          toast(phone ? '已保存' : '已清除');
          renderSettings();
        });
    });
  }

  /* ---------- 专业户外天气（三源：Open-Meteo / 和风天气 / 彩云天气） ---------- */
  var S_WX_CACHE = null;
  function wxName(code) {
    if (typeof code === 'string') return code;
    var names = {
      0: '晴', 1: '晴间多云', 2: '多云', 3: '阴', 45: '雾', 48: '冻雾',
      51: '毛毛雨', 53: '小雨', 55: '中雨', 56: '冻毛毛雨', 57: '冻雨',
      61: '小雨', 63: '中雨', 65: '大雨', 66: '冻小雨', 67: '冻大雨',
      71: '小雪', 73: '中雪', 75: '大雪', 77: '雪粒',
      80: '阵雨', 81: '强阵雨', 82: '暴雨', 85: '阵雪', 86: '强阵雪',
      95: '雷暴', 96: '雷暴冰雹', 99: '强雷暴冰雹'
    };
    return names[code] || ('天气 ' + code);
  }
  function wxKindFromText(text) {
    var t = String(text || '');
    if (/雷|雹/.test(t)) return 'storm';
    if (/雪|冰/.test(t)) return 'snow';
    if (/雨/.test(t)) return 'rain';
    if (/雾|霾|沙|尘/.test(t)) return 'fog';
    if (/晴/.test(t) && !/阴/.test(t)) return 'sun';
    return 'cloud';
  }
  function wxSvgByKind(kind, sz) {
    var s = sz || 18;
    if (kind === 'sun') {
      return '<svg viewBox="0 0 24 24" width="' + s + '" height="' + s + '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M4.93 19.07l1.41-1.41M17.66 6.34l1.41-1.41"/></svg>';
    }
    if (kind === 'storm') {
      return '<svg viewBox="0 0 24 24" width="' + s + '" height="' + s + '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M19 15.5A4.5 4.5 0 0 0 18 7h-1.2A7 7 0 1 0 4 14.3"/><polyline points="13 11 9 17 15 17 11 23"/></svg>';
    }
    if (kind === 'rain') {
      return '<svg viewBox="0 0 24 24" width="' + s + '" height="' + s + '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 16.2A4.5 4.5 0 0 0 17.5 8h-1.8A7 7 0 1 0 4 14.9"/><line x1="8" y1="19" x2="8" y2="22"/><line x1="12" y1="17" x2="12" y2="21"/><line x1="16" y1="19" x2="16" y2="22"/></svg>';
    }
    if (kind === 'snow') {
      return '<svg viewBox="0 0 24 24" width="' + s + '" height="' + s + '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M20 16.2A4.5 4.5 0 0 0 17.5 8h-1.8A7 7 0 1 0 4 14.9"/><circle cx="8" cy="19" r="1"/><circle cx="12" cy="21" r="1"/><circle cx="16" cy="19" r="1"/></svg>';
    }
    if (kind === 'fog') {
      return '<svg viewBox="0 0 24 24" width="' + s + '" height="' + s + '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 10h16M3 14h18M6 18h12"/></svg>';
    }
    return '<svg viewBox="0 0 24 24" width="' + s + '" height="' + s + '" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z"/></svg>';
  }
  function wxSvg(codeOrText, sz) {
    if (typeof codeOrText === 'string') return wxSvgByKind(wxKindFromText(codeOrText), sz);
    var c = Number(codeOrText);
    if (c === 0 || c === 1) return wxSvgByKind('sun', sz);
    if (c >= 95) return wxSvgByKind('storm', sz);
    if ((c >= 51 && c <= 67) || (c >= 80 && c <= 82)) return wxSvgByKind('rain', sz);
    if ((c >= 71 && c <= 77) || c === 85 || c === 86) return wxSvgByKind('snow', sz);
    if (c === 45 || c === 48) return wxSvgByKind('fog', sz);
    return wxSvgByKind('cloud', sz);
  }
  function windDirLabel(deg) {
    if (typeof deg === 'string' && deg) return deg;
    if (deg == null || isNaN(deg)) return '—';
    var dirs = ['北风', '东北风', '东风', '东南风', '南风', '西南风', '西风', '西北风'];
    return dirs[Math.round(((deg % 360) + 360) % 360 / 45) % 8];
  }
  function caiyunSkyconName(sc) {
    var m = {
      CLEAR_DAY: '晴', CLEAR_NIGHT: '晴', PARTLY_CLOUDY_DAY: '多云', PARTLY_CLOUDY_NIGHT: '多云',
      CLOUDY: '阴', LIGHT_HAZE: '轻度雾霾', MODERATE_HAZE: '中度雾霾', HEAVY_HAZE: '重度雾霾',
      LIGHT_RAIN: '小雨', MODERATE_RAIN: '中雨', HEAVY_RAIN: '大雨', STORM_RAIN: '暴雨',
      FOG: '雾', LIGHT_SNOW: '小雪', MODERATE_SNOW: '中雪', HEAVY_SNOW: '大雪', STORM_SNOW: '暴雪',
      DUST: '浮尘', SAND: '沙尘', WIND: '大风'
    };
    return m[sc] || sc || '多云';
  }

  function fetchOpenMeteoNorm(lat, lon) {
    var url = 'https://api.open-meteo.com/v1/forecast?latitude=' + lat.toFixed(4) +
      '&longitude=' + lon.toFixed(4) +
      '&current=temperature_2m,apparent_temperature,relative_humidity_2m,precipitation,weather_code,cloud_cover,surface_pressure,wind_speed_10m,wind_direction_10m,wind_gusts_10m,uv_index' +
      '&hourly=temperature_2m,precipitation_probability,precipitation,wind_speed_10m,weather_code' +
      '&daily=sunrise,sunset,uv_index_max,precipitation_probability_max,temperature_2m_max,temperature_2m_min' +
      '&forecast_days=2&timezone=auto';
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (j) {
      var cur = j.current || {}, daily = j.daily || {}, hourly = j.hourly || {};
      var times = hourly.time || [], curIso = (cur.time || '').slice(0, 13), startIdx = 0;
      for (var k = 0; k < times.length; k++) { if (times[k].slice(0, 13) >= curIso) { startIdx = k; break; } }
      var hrs = [];
      for (var i = startIdx; i < Math.min(times.length, startIdx + 24); i++) {
        hrs.push({
          label: i === startIdx ? '现在' : times[i].slice(11, 16),
          icon: wxName(hourly.weather_code ? hourly.weather_code[i] : 0),
          temp: hourly.temperature_2m ? Math.round(hourly.temperature_2m[i]) : '—',
          pop: hourly.precipitation_probability ? Math.round(hourly.precipitation_probability[i] || 0) : 0,
          wind: hourly.wind_speed_10m ? Math.round(hourly.wind_speed_10m[i] || 0) : 0
        });
      }
      return {
        provider: 'Open-Meteo',
        temp: cur.temperature_2m != null ? Math.round(cur.temperature_2m) : '—',
        feelsLike: cur.apparent_temperature != null ? Math.round(cur.apparent_temperature) : '—',
        desc: wxName(cur.weather_code),
        tempMax: (daily.temperature_2m_max && daily.temperature_2m_max[0] != null) ? Math.round(daily.temperature_2m_max[0]) : '—',
        tempMin: (daily.temperature_2m_min && daily.temperature_2m_min[0] != null) ? Math.round(daily.temperature_2m_min[0]) : '—',
        sunrise: (daily.sunrise && daily.sunrise[0]) ? daily.sunrise[0].slice(11, 16) : '—',
        sunset: (daily.sunset && daily.sunset[0]) ? daily.sunset[0].slice(11, 16) : '—',
        windSpeed: cur.wind_speed_10m != null ? Math.round(cur.wind_speed_10m) : '—',
        windGust: cur.wind_gusts_10m != null ? Math.round(cur.wind_gusts_10m) : '—',
        windDir: windDirLabel(cur.wind_direction_10m),
        precip: cur.precipitation != null ? Number(cur.precipitation).toFixed(1) : '0.0',
        popMax: (daily.precipitation_probability_max && daily.precipitation_probability_max[0] != null) ? Math.round(daily.precipitation_probability_max[0]) : '—',
        pressure: cur.surface_pressure != null ? Math.round(cur.surface_pressure) : '—',
        humidity: cur.relative_humidity_2m != null ? Math.round(cur.relative_humidity_2m) : '—',
        uvNow: cur.uv_index != null ? Number(cur.uv_index).toFixed(1) : '—',
        uvMax: (daily.uv_index_max && daily.uv_index_max[0] != null) ? Number(daily.uv_index_max[0]).toFixed(1) : '—',
        cloud: cur.cloud_cover != null ? Math.round(cur.cloud_cover) : '—',
        minutely: '',
        alerts: [],
        hourly: hrs
      };
    });
  }

  function fetchQWeatherNorm(lat, lon) {
    var key = (localStorage.getItem('qweather_key') || '').trim();
    if (!key) { toast('未配置和风 Key，已自动回退 Open-Meteo'); return fetchOpenMeteoNorm(lat, lon); }
    var host = (localStorage.getItem('qweather_host') || 'devapi.qweather.com').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
    var loc = lon.toFixed(2) + ',' + lat.toFixed(2);
    var q = '?location=' + encodeURIComponent(loc) + '&key=' + encodeURIComponent(key) + '&lang=zh';
    var getJson = function (path) {
      return fetch('https://' + host + path + q).then(function (r) { return r.json(); }).catch(function () { return null; });
    };
    return Promise.all([
      getJson('/v7/weather/now'),
      getJson('/v7/weather/24h'),
      getJson('/v7/weather/3d'),
      getJson('/v7/warning/now'),
      getJson('/v7/minutely/5m')
    ]).then(function (res) {
      var nowJ = res[0], h24J = res[1], d3J = res[2], warnJ = res[3], minJ = res[4];
      if (!nowJ || nowJ.code !== '200' || !nowJ.now) throw new Error('QWeather ' + (nowJ ? nowJ.code : 'err'));
      var n = nowJ.now;
      var d0 = (d3J && d3J.daily && d3J.daily[0]) ? d3J.daily[0] : {};
      var hrs = ((h24J && h24J.hourly) || []).slice(0, 24).map(function (it, idx) {
        return {
          label: idx === 0 ? '现在' : (it.fxTime || '').slice(11, 16),
          icon: it.text || '多云',
          temp: it.temp != null ? Math.round(Number(it.temp)) : '—',
          pop: it.pop != null ? Math.round(Number(it.pop)) : 0,
          wind: it.windSpeed != null ? Math.round(Number(it.windSpeed)) : 0
        };
      });
      var alerts = ((warnJ && warnJ.warning) || []).map(function (w) {
        return { title: w.title || (w.typeName + w.level + '预警'), text: w.text || '', level: w.severityColor || w.level || '' };
      });
      return {
        provider: '和风天气',
        temp: n.temp != null ? Math.round(Number(n.temp)) : '—',
        feelsLike: n.feelsLike != null ? Math.round(Number(n.feelsLike)) : '—',
        desc: n.text || '多云',
        tempMax: d0.tempMax != null ? Math.round(Number(d0.tempMax)) : '—',
        tempMin: d0.tempMin != null ? Math.round(Number(d0.tempMin)) : '—',
        sunrise: d0.sunrise || '—',
        sunset: d0.sunset || '—',
        windSpeed: n.windSpeed != null ? Math.round(Number(n.windSpeed)) : '—',
        windGust: n.windScale ? (n.windScale + '级') : '—',
        windDir: n.windDir || '—',
        precip: n.precip != null ? Number(n.precip).toFixed(1) : '0.0',
        popMax: (hrs[0] && hrs[0].pop != null) ? Math.max.apply(null, hrs.map(function (x) { return x.pop || 0; })) : '—',
        pressure: n.pressure != null ? Math.round(Number(n.pressure)) : '—',
        humidity: n.humidity != null ? Math.round(Number(n.humidity)) : '—',
        uvNow: d0.uvIndex != null ? String(d0.uvIndex) : '—',
        uvMax: d0.uvIndex != null ? String(d0.uvIndex) : '—',
        cloud: n.cloud != null ? Math.round(Number(n.cloud)) : '—',
        minutely: (minJ && minJ.summary) ? minJ.summary : '',
        alerts: alerts,
        hourly: hrs
      };
    });
  }

  function fetchCaiyunNorm(lat, lon) {
    var tok = (localStorage.getItem('caiyun_token') || '').trim();
    if (!tok) { toast('未配置彩云 Token，已自动回退 Open-Meteo'); return fetchOpenMeteoNorm(lat, lon); }
    var url = 'https://api.caiyunapp.com/v2.6/' + encodeURIComponent(tok) + '/' +
      lon.toFixed(4) + ',' + lat.toFixed(4) + '/weather?alert=true&dailysteps=2&hourlysteps=24';
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.json();
    }).then(function (j) {
      if (!j || j.status !== 'ok' || !j.result) throw new Error('Caiyun err');
      var res = j.result, rt = res.realtime || {}, hr = res.hourly || {}, dy = res.daily || {};
      var tArr = (hr.temperature || []), sArr = (hr.skycon || []), pArr = (hr.precipitation || []), wArr = (hr.wind || []);
      var hrs = [];
      for (var i = 0; i < Math.min(24, tArr.length); i++) {
        var dt = tArr[i].datetime || '';
        hrs.push({
          label: i === 0 ? '现在' : dt.slice(11, 16),
          icon: caiyunSkyconName(sArr[i] ? sArr[i].value : ''),
          temp: tArr[i].value != null ? Math.round(tArr[i].value) : '—',
          pop: (pArr[i] && pArr[i].probability != null) ? Math.round(pArr[i].probability) : 0,
          wind: (wArr[i] && wArr[i].speed != null) ? Math.round(wArr[i].speed) : 0
        });
      }
      var alerts = ((res.alert && res.alert.content) || []).map(function (a) {
        return { title: a.title || '气象预警', text: a.description || '', level: a.code || '' };
      });
      var dTemp0 = (dy.temperature && dy.temperature[0]) ? dy.temperature[0] : {};
      var dAstro0 = (dy.astro && dy.astro[0]) ? dy.astro[0] : {};
      var dPop0 = (dy.precipitation && dy.precipitation[0]) ? dy.precipitation[0] : {};
      var dUv0 = (dy.life_index && dy.life_index.ultraviolet && dy.life_index.ultraviolet[0]) ? dy.life_index.ultraviolet[0] : {};
      var rtPrecip = (rt.precipitation && rt.precipitation.local && rt.precipitation.local.intensity != null)
        ? Number(rt.precipitation.local.intensity).toFixed(1) : '0.0';
      return {
        provider: '彩云天气',
        temp: rt.temperature != null ? Math.round(rt.temperature) : '—',
        feelsLike: rt.apparent_temperature != null ? Math.round(rt.apparent_temperature) : '—',
        desc: caiyunSkyconName(rt.skycon),
        tempMax: dTemp0.max != null ? Math.round(dTemp0.max) : '—',
        tempMin: dTemp0.min != null ? Math.round(dTemp0.min) : '—',
        sunrise: (dAstro0.sunrise && dAstro0.sunrise.time) ? dAstro0.sunrise.time : '—',
        sunset: (dAstro0.sunset && dAstro0.sunset.time) ? dAstro0.sunset.time : '—',
        windSpeed: (rt.wind && rt.wind.speed != null) ? Math.round(rt.wind.speed) : '—',
        windGust: '—',
        windDir: windDirLabel(rt.wind ? rt.wind.direction : null),
        precip: rtPrecip,
        popMax: dPop0.probability != null ? Math.round(dPop0.probability) : '—',
        pressure: rt.pressure != null ? Math.round(rt.pressure / 100) : '—',
        humidity: rt.humidity != null ? Math.round(rt.humidity * 100) : '—',
        uvNow: (rt.life_index && rt.life_index.ultraviolet) ? String(rt.life_index.ultraviolet.index) : '—',
        uvMax: dUv0.desc || '—',
        cloud: rt.cloudrate != null ? Math.round(rt.cloudrate * 100) : '—',
        minutely: (res.minutely && res.minutely.description) ? res.minutely.description : '',
        alerts: alerts,
        hourly: hrs
      };
    });
  }

  function fetchWeatherAuto(lat, lon) {
    var prov = getWxProvider();
    var p = (prov === 'qweather') ? fetchQWeatherNorm(lat, lon)
          : (prov === 'caiyun') ? fetchCaiyunNorm(lat, lon)
          : fetchOpenMeteoNorm(lat, lon);
    return p.then(function (norm) {
      S_WX_CACHE = { lat: lat, lon: lon, ts: Date.now(), data: norm };
      updateWeatherPill(norm);
      return norm;
    });
  }

  function updateWeatherPill(norm) {
    if (!norm || norm.temp == null || norm.temp === '—') return;
    var ico = $('wxPillIco'), txt = $('wxPillTxt');
    if (ico) ico.innerHTML = wxSvg(norm.desc, 16);
    if (txt) txt.textContent = norm.temp + '°';
  }
  function refreshWeatherPill(force) {
    if (!S.map) return;
    var c = S.map.getCenter(), w = undisp(c.lat, c.lng);
    if (!force && S_WX_CACHE) {
      var age = Date.now() - S_WX_CACHE.ts;
      var moved = Geo.dist([S_WX_CACHE.lat, S_WX_CACHE.lon], [w[0], w[1]]);
      if (age < 600000 && moved < 5000) return;
    }
    fetchWeatherAuto(w[0], w[1]).catch(function () {});
  }

  function renderWeather(parent) {
    var c = S.map.getCenter(), w = undisp(c.lat, c.lng);
    var h = '<div class="wx-head"><h3>气象</h3><div class="wx-head-btns">' +
      '<button class="segBtn" id="wxSwitch" style="flex:0 0 auto;padding:0 10px;height:30px">' + wxProviderLabel(getWxProvider()).split('（')[0] + ' ⇄</button>' +
      '<button class="segBtn" id="wxRef" style="flex:0 0 auto;padding:0 10px;height:30px">刷新</button></div></div>' +
      '<div class="empty" id="wxBody">正在获取气象数据…</div>';
    if (parent) openSub(h, parent); else openSheet(h);

    function drawWx(d) {
      var body = $('wxBody');
      if (!body) return;
      var out = '';
      // Official Disaster Warning Banner (QWeather / Caiyun)
      if (d.alerts && d.alerts.length) {
        d.alerts.slice(0, 2).forEach(function (al) {
          out += '<div class="wx-alert"><b>' + Geo.esc(al.title) + '</b>' +
            (al.text ? '<small>' + Geo.esc(al.text.slice(0, 90)) + (al.text.length > 90 ? '…' : '') + '</small>' : '') + '</div>';
        });
      }
      // Minutely Precipitation Summary (QWeather / Caiyun)
      if (d.minutely) {
        out += '<div class="wx-minutely"><b>短临降水</b><span>' + Geo.esc(d.minutely) + '</span></div>';
      }

      out += '<div class="wx-hero">' +
        '<div class="wx-hero-left">' +
          '<div class="wx-hero-ico">' + wxSvg(d.desc, 38) + '</div>' +
          '<div><div class="wx-hero-temp">' + d.temp + '°</div><div class="wx-hero-desc">' + Geo.esc(d.desc) + ' · 体感 ' + d.feelsLike + '°</div></div>' +
        '</div>' +
        '<div class="wx-hero-right">' +
          '<div>最高 ' + d.tempMax + '° / 最低 ' + d.tempMin + '°</div>' +
          '<small>' + w[0].toFixed(3) + '°N, ' + w[1].toFixed(3) + '°E</small>' +
        '</div>' +
      '</div>';

      var sun = calcSunTimes(w[0], w[1], new Date());
      var sunUrgent = !sun.afterSunset && sun.remainingMin <= 60;
      out += '<div class="wx-sun-card">' +
        '<div class="wx-sun-top">' +
          '<b class="' + (sunUrgent ? 'urgent' : '') + '">' + Geo.esc(sun.headline) + '</b>' +
          '<small>' + (sunUrgent ? '建议提前准备头灯' : ('彻底天黑 ' + sun.duskStr)) + '</small>' +
        '</div>' +
        '<div class="wx-sun-bar"><i class="' + (sunUrgent ? 'urgent' : '') + '" style="width:' + Math.round(sun.progress * 100) + '%"></i></div>' +
        '<div class="wx-sun-foot">' +
          '<span>日出 ' + (d.sunrise || sun.sunriseStr) + '</span>' +
          '<span>日落 ' + (d.sunset || sun.sunsetStr) + '</span>' +
          '<span>降水概率 ' + d.popMax + '%</span>' +
        '</div>' +
      '</div>';

      var bf = beaufortInfo(Number(d.windSpeed) || 0);
      var wArrow = windDirArrow(d.windDir);
      out += '<div class="wx-grid">' +
        '<div class="wx-cell"><small><span class="wx-wind-row"><span class="wx-wind-arrow" style="transform:rotate(' + wArrow + 'deg)">↑</span>风速 · ' + Geo.esc(d.windDir) + '</span></small><b>' + d.windSpeed + '<i>km/h</i></b><em>' + bf.level + ' 级' + bf.name + ' · 阵风 ' + d.windGust + '</em></div>' +
        '<div class="wx-cell"><small>当前降水</small><b>' + d.precip + '<i>mm</i></b><em>今日概率 ' + d.popMax + '%</em></div>' +
        '<div class="wx-cell"><small>地表气压</small><b>' + d.pressure + '<i>hPa</i></b><em>山地趋势参考</em></div>' +
        '<div class="wx-cell"><small>相对湿度</small><b>' + d.humidity + '<i>%</i></b><em>云量 ' + d.cloud + '%</em></div>' +
        '<div class="wx-cell"><small>紫外线 UV</small><b>' + d.uvNow + '</b><em>峰值/等级 ' + d.uvMax + '</em></div>' +
        '<div class="wx-cell"><small>数据源</small><b style="font-size:15px">' + Geo.esc(d.provider) + '</b><em>实况与24h预报</em></div>' +
      '</div>';

      if (d.hourly && d.hourly.length) {
        out += '<div class="section" style="margin-top:14px">未来 24 小时逐时预报</div><div class="wx-hourly">';
        d.hourly.forEach(function (it) {
          out += '<div class="wx-hr-item">' +
            '<span class="wh-t">' + it.label + '</span>' +
            '<span class="wh-i">' + wxSvg(it.icon, 18) + '</span>' +
            '<b class="wh-v">' + it.temp + '°</b>' +
            '<span class="wh-p ' + (it.pop >= 20 ? 'wet' : '') + '">' + it.pop + '%</span>' +
            '<span class="wh-w">' + it.wind + 'k</span>' +
          '</div>';
        });
        out += '</div>';
      }

      body.className = '';
      body.innerHTML = out;
    }

    var refBtn = $('wxRef');
    function loadWx(isManual) {
      var body = $('wxBody');
      var hasContent = body && !body.classList.contains('empty') && body.children.length > 0;
      if (!hasContent && S_WX_CACHE && S_WX_CACHE.data) {
        drawWx(S_WX_CACHE.data);
        hasContent = true;
      }
      if (refBtn) {
        refBtn.textContent = '刷新中…';
        refBtn.disabled = true;
        refBtn.classList.add('loading');
      }
      if (!hasContent && body) {
        body.className = 'empty';
        body.textContent = '正在获取气象数据…';
      } else if (body) {
        body.classList.add('wx-updating');
      }
      fetchWeatherAuto(w[0], w[1]).then(function (data) {
        drawWx(data);
        if (body) body.classList.remove('wx-updating');
        if (refBtn) { refBtn.textContent = '刷新'; refBtn.disabled = false; refBtn.classList.remove('loading'); }
        if (isManual) toast('气象已更新');
      }).catch(function () {
        if (body) body.classList.remove('wx-updating');
        if (refBtn) { refBtn.textContent = '刷新'; refBtn.disabled = false; refBtn.classList.remove('loading'); }
        if (!hasContent && body) {
          body.className = 'empty';
          body.textContent = '气象获取失败，请检查网络或 API Key 配置';
        } else {
          toast('刷新失败，已保留上次数据');
        }
      });
    }
    if (refBtn) refBtn.onclick = function () { loadWx(true); };
    var swBtn = $('wxSwitch');
    if (swBtn) swBtn.onclick = function () {
      var avail = ['openmeteo'];
      if (isWxConfigured('qweather')) avail.push('qweather');
      if (isWxConfigured('caiyun')) avail.push('caiyun');
      if (avail.length === 1) {
        toast('仅 Open-Meteo 可用；请先在设置中填写和风 Key 或彩云 Token');
        return;
      }
      var next = avail[(avail.indexOf(getWxProvider()) + 1) % avail.length];
      localStorage.setItem('wx_provider', next);
      swBtn.textContent = wxProviderLabel(next).split('（')[0] + ' ⇄';
      loadWx(true);
    };
    loadWx(false);
  }

  var S_TILE_FILTER = 'all';
  function renderTiles() {
    SHEET_RENDER = renderTiles;
    var areas = S.areas || [];
    var totalMB = S.tileBytes ? (S.tileBytes / 1048576).toFixed(1) : '0.0';
    var curBaseName = BASE[S.src] ? BASE[S.src].name : '当前底图';
    var lastDlStr = '';
    try {
      var lts = parseInt(localStorage.getItem('offline_last_dl_ts') || '0', 10);
      if (lts > 0) {
        var ld = new Date(lts);
        lastDlStr = ' · 最近下载 ' + ld.getFullYear() + '-' + String(ld.getMonth() + 1).padStart(2, '0') + '-' + String(ld.getDate()).padStart(2, '0') + ' ' +
          String(ld.getHours()).padStart(2, '0') + ':' + String(ld.getMinutes()).padStart(2, '0');
      }
    } catch (e) {}
    var h = '<h3>离线地图</h3>';
    h += '<div class="om-summary"><div><b>已缓存 ' + totalMB + ' MB</b><small>' +
      (areas.length ? ('共 ' + areas.length + ' 个离线区域' + (S.tileCount ? (' · ' + S.tileCount + ' 块') : '')) : (S.tileCount ? ('已缓存 ' + S.tileCount + ' 块') : '浏览在线地图会自动缓存（上限 500 MB）')) +
      lastDlStr + '</small></div>' +
      (S.tileCount || areas.length ? '<button class="om-clear-btn" id="tClear">清空全部</button>' : '') +
      '</div>';

    h += '<button class="btn-wide" id="tBoxDl" style="margin-bottom:8px">在地图上框选下载</button>';
    h += '<div class="row" id="tDl"><div class="grow"><b>直接下载当前视野</b><small>默认底图：' + Geo.esc(curBaseName) + ' · 可在下一步切换底图与层级</small></div><span class="chev">↓</span></div>';

    if (areas.length) {
      var srcSet = [];
      areas.forEach(function (a) {
        var sn = a.srcName || (a.src && BASE[a.src] ? BASE[a.src].name : '地图');
        if (srcSet.indexOf(sn) < 0) srcSet.push(sn);
      });
      h += '<div class="grpHead"><em>已下载的离线地图（' + areas.length + '）</em></div>';
      if (srcSet.length >= 2) {
        h += '<div class="chips" style="margin-bottom:8px">' +
          ['all'].concat(srcSet).map(function (k) {
            return '<button class="chip ' + (S_TILE_FILTER === k ? 'on' : '') + '" data-tf="' + Geo.esc(k) + '">' + (k === 'all' ? '全部' : Geo.esc(k)) + '</button>';
          }).join('') + '</div>';
      } else {
        S_TILE_FILTER = 'all';
      }
      areas.slice().reverse().forEach(function (a) {
        var sn = a.srcName || (a.src && BASE[a.src] ? BASE[a.src].name : '离线底图');
        if (S_TILE_FILTER !== 'all' && sn !== S_TILE_FILTER) return;
        var mb = a.mb != null ? a.mb : (a.count * 22 / 1024);
        var mbStr = mb < 1 ? mb.toFixed(2) : mb.toFixed(1);
        var zStr = (a.z0 != null && a.z2 != null) ? (a.z0 + '–' + a.z2 + ' 级 · ') : '';
        h += '<div class="row" data-aloc="' + a.id + '"><div class="grow"><b><span class="om-badge">' + Geo.esc(sn) + '</span>' + Geo.esc(a.label || '离线区域') + '</b>' +
          '<small>' + zStr + '约 ' + mbStr + ' MB · ' + new Date(a.ts).toLocaleDateString('zh-CN') + '</small></div>' +
          '<button class="act" data-adel="' + a.id + '" aria-label="删除">✕</button></div>';
      });
    }
    openSub(h, renderSettings);

    if ($('tBoxDl')) $('tBoxDl').onclick = startTileRectSelect;
    if ($('tDl')) $('tDl').onclick = function () { downloadArea(); };
    if ($('tClear')) $('tClear').onclick = function () {
      dialog({ title: '清空全部离线地图', msg: '已下载的所有离线地图将被删除并释放空间', ok: '清空', danger: true })
        .then(function (ok) {
          if (ok) {
            if (NATIVE && N.clearTileCache) N.clearTileCache();
            S.tileCount = 0; S.tileBytes = 0; S.areas = [];
            DB.setMeta('areas', []);
            toast('已清空全部离线地图');
            renderTiles();
          }
        });
    };
    $('sheetBody').querySelectorAll('[data-tf]').forEach(function (btn) {
      btn.onclick = function () { S_TILE_FILTER = btn.dataset.tf; renderTiles(); };
    });
    $('sheetBody').querySelectorAll('[data-aloc]').forEach(function (row) {
      row.onclick = function (e) {
        if (e.target.closest('[data-adel]')) return;
        var a = (S.areas || []).find(function (x) { return x.id === row.dataset.aloc; });
        if (!a) return;
        closeSheet();
        if (a.src && BASE[a.src] && S.src !== a.src) setBase(a.src);
        if (a.bounds && S.map) {
          var lb = L.latLngBounds(a.bounds[0], a.bounds[1]);
          S.map.fitBounds(lb, { padding: [36, 36] });
          var flash = L.rectangle(lb, { color: '#30d158', weight: 2.5, dashArray: '6 4', fillOpacity: 0.14 }).addTo(S.map);
          setTimeout(function () { try { S.map.removeLayer(flash); } catch (er) {} }, 3200);
          toast('已定位到「' + (a.label || '离线区域') + '」');
        } else {
          toast('已切换至 ' + (a.srcName || '对应底图'));
        }
      };
    });
    $('sheetBody').querySelectorAll('[data-adel]').forEach(function (btn) {
      btn.onclick = function (e) {
        e.stopPropagation();
        var id = btn.dataset.adel;
        S.areas = (S.areas || []).filter(function (x) { return x.id !== id; });
        DB.setMeta('areas', S.areas);
        renderTiles();
      };
    });
  }

  function renderLayers() {
    SHEET_RENDER = renderLayers;
    var PROVIDERS = [
      { name: '高德', datum: 'GCJ-02 · 纠偏', items: [{ k: 'sat', lbl: '卫星' }, { k: 'road', lbl: '地图' }] },
      { name: '天地图', datum: 'CGCS2000 · 高清', items: [{ k: 'tdt_sat', lbl: '卫星' }, { k: 'tdt_ter', lbl: '地形' }] },
      { name: 'Esri', datum: 'WGS-84 · 原始', items: [{ k: 'esri', lbl: '卫星' }, { k: 'esri_topo', lbl: '地形' }] },
      { name: '谷歌', datum: 'WGS-84 / GCJ-02', items: [{ k: 'g_sat', lbl: '卫星' }, { k: 'g_ter', lbl: '地形' }] },
      { name: '开源 OSM', datum: 'WGS-84 · 原始', items: [{ k: 'topo', lbl: '等高线' }, { k: 'osm', lbl: '标准' }, { k: 'cyclosm', lbl: 'CyclOSM' }] }
    ];
    var h = '<h3>底图与叠加层</h3><div class="provList">';
    PROVIDERS.forEach(function (p) {
      var activeRow = p.items.some(function (it) { return S.src === it.k; });
      h += '<div class="provRow ' + (activeRow ? 'has-active' : '') + '">' +
        '<div class="provMeta"><b>' + p.name + '</b><span class="provDatum">' + p.datum + '</span></div>' +
        '<div class="provBtns">' +
        p.items.map(function (it) {
          var on = S.src === it.k;
          return '<button class="provBtn ' + (on ? 'on' : '') + '" data-src="' + it.k + '">' + it.lbl + '</button>';
        }).join('') +
        '</div></div>';
    });
    h += '</div>';
    h += '<div class="esri-meta-card">' +
      '<div class="esri-meta-row"><b>Esri 卫星影像拍摄日期</b>' +
      '<button type="button" class="segBtn" id="btnEsriDate" style="flex:0 0 auto;height:28px;padding:0 10px;font-size:11.5px">查询当前视野</button></div>' +
      '<div class="esri-meta-res" id="esriDateRes">免费查询当前地图中心点 Esri 卫星图的实际拍摄日期与分辨率</div>' +
      '</div>';
    h += '<h3 style="margin-top:14px">透明叠加层</h3>' +
      '<div class="ovWrap">' +
      Object.keys(OVERLAYS).map(function (k) {
        var on = (S.overlayKey || 'none') === k;
        var nm = k === 'none' ? '无' : OVERLAYS[k].name;
        return '<button class="segBtn ' + (on ? 'on' : '') + '" data-ov="' + k + '">' + nm + '</button>';
      }).join('') + '</div>' +
      ((S.overlayKey && OVERLAYS[S.overlayKey] && OVERLAYS[S.overlayKey].desc)
        ? ('<div class="ov-desc">' + Geo.esc(OVERLAYS[S.overlayKey].desc) + '</div>')
        : '<div class="ov-desc">未开启叠加层 · 选中上方图层可查看数据来源与坐标系对齐建议</div>') +
      '<div class="opRow"><span>透明度</span><input id="ovOp" type="range" min="10" max="100" value="' +
      Math.round((S.overlayOpacity || 0.6) * 100) + '"></div>';

    h += '<h3 style="margin-top:18px">离线地图包</h3>';
    if (!S.mbtiles.length) {
      h += '<div class="empty" style="padding:18px 0">还没有导入离线包<br>支持 .mbtiles 格式</div>';
    } else {
      S.mbtiles.forEach(function (pk) {
        var on = S.src === 'pack:' + pk.id;
        var mb = pk.size ? (pk.size / 1048576).toFixed(0) + ' MB' : '';
        h += '<div class="row ' + (on ? 'sel' : '') + '" data-pack="' + pk.id + '">' +
          '<div class="grow"><b>' + Geo.esc(pk.name || pk.id) + '</b><small>' +
          (pk.minzoom != null ? pk.minzoom + '–' + pk.maxzoom + ' 级' : '') +
          (mb ? ' · ' + mb : '') + (pk.tiles ? ' · ' + pk.tiles + ' 瓦片' : '') + '</small></div>' +
          '<button class="act" data-gcj="' + pk.id + '" style="color:' + (pk.gcj ? '#FF6B2B' : 'var(--dim)') + '">火</button>' +
          '<button class="act" data-rm="' + pk.id + '">✕</button></div>';
      });
    }
    h += '<button class="btn-ghost" id="btnImportPack">导入 MBTiles 离线包</button>';

    openSheet(h, true);
    function setPhotoMapMode(m) {
      S_PHOTO_MAP_MODE = m;
      try { localStorage.setItem('photo_map_mode', m); } catch (e) {}
      drawWpts(); drawPhotos();
      renderLayers();
    }
    on('pmThumb', function () { setPhotoMapMode('thumb'); });
    on('pmDot', function () { setPhotoMapMode('dot'); });
    on('pmOff', function () { setPhotoMapMode('off'); });

    var body = $('sheetBody');
    body.querySelectorAll('[data-src]').forEach(function (el) {
      el.onclick = function () { setBase(el.dataset.src); renderLayers(); };
    });
    body.querySelectorAll('[data-pack]').forEach(function (el) {
      el.onclick = function (e) {
        if (e.target.dataset.gcj || e.target.dataset.rm) return;
        var pk = S.mbtiles.filter(function (x) { return x.id === el.dataset.pack; })[0];
        if (pk) { setBasePack(pk); renderLayers(); }
      };
    });
    body.querySelectorAll('[data-gcj]').forEach(function (el) {
      el.onclick = function (e) {
        e.stopPropagation();
        var pk = S.mbtiles.filter(function (x) { return x.id === el.dataset.gcj; })[0];
        if (!pk) return;
        pk.gcj = !pk.gcj;
        DB.setMeta('packGcj:' + pk.id, pk.gcj);
        if (S.src === 'pack:' + pk.id) setBasePack(pk);
        renderLayers();
      };
    });
    body.querySelectorAll('[data-rm]').forEach(function (el) {
      el.onclick = function (e) {
        e.stopPropagation();
        var id = el.dataset.rm;
        dialog({ title: '删除离线包', msg: '占用的空间会被释放', ok: '删除', danger: true }).then(function (ok) {
          if (!ok) return;
          if (NATIVE) N.removeMbtiles(id);
          S.mbtiles = S.mbtiles.filter(function (x) { return x.id !== id; });
          renderLayers();
        });
      };
    });
    body.querySelectorAll('[data-adel]').forEach(function (el) {
      el.onclick = function (e) {
        e.stopPropagation();
        var a = (S.areas || []).filter(function (x) { return x.id === el.dataset.adel; })[0];
        if (!a) return;
        dialog({ title: '删除离线区域', msg: a.label + ' · ' + a.count + ' 块', ok: '删除', danger: true })
          .then(function (ok) {
            if (!ok) return;
            if (NATIVE && N.deleteTiles) N.deleteTiles(JSON.stringify(a.urls || []));
            S.areas = S.areas.filter(function (x) { return x.id !== a.id; });
            DB.setMeta('areas', S.areas);
            renderLayers();
          });
      };
    });
    var rr = $('routeRow');
    if (rr) rr.onclick = startRoute;
    if (NATIVE && N.tileCacheInfo) {
      try {
        var ti = JSON.parse(N.tileCacheInfo());
        S.tileCount = ti.count; S.tileBytes = ti.bytes;
        var ci = $('cacheInfo');
        if (ci) ci.textContent = '已缓存 ' + ti.count + ' 块 · ' + (ti.bytes / 1048576).toFixed(1) + ' MB';
      } catch (e) {}
    }
    body.querySelectorAll('[data-ov]').forEach(function (el) {
      el.onclick = function () {
        S.overlayKey = el.dataset.ov;
        applyOverlay(S.overlayKey, S.overlayOpacity || 0.6);
        renderLayers();
      };
    });
    var ov = $('ovOp');
    if (ov) ov.oninput = function () {
      S.overlayOpacity = parseInt(ov.value, 10) / 100;
      if (S.overlay) S.overlay.setOpacity(S.overlayOpacity);
      DB.setMeta('overlay', { key: S.overlayKey || 'none', opacity: S.overlayOpacity });
    };
    var ipb = $('btnImportPack');
    if (ipb) ipb.onclick = function () { if (NATIVE) N.pickFile(); else toast('仅 App 内可用'); };
    var esriBtn = $('btnEsriDate');
    if (esriBtn) esriBtn.onclick = function () { queryEsriImageryDate(); };
  }

  function queryEsriImageryDate() {
    var resEl = $('esriDateRes');
    if (!S.map) return;
    var c = S.map.getCenter();
    var w = undisp(c.lat, c.lng);
    if (resEl) resEl.textContent = '正在查询当前视野（' + w[0].toFixed(4) + ', ' + w[1].toFixed(4) + '）影像元数据…';
    function fmtEsriDate(v) {
      if (!v) return '';
      if (typeof v === 'number' && v > 100000000000) {
        var d = new Date(v);
        return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
      }
      var s = String(v);
      if (/^\d{8}$/.test(s)) return s.slice(0, 4) + '-' + s.slice(4, 6) + '-' + s.slice(6, 8);
      return s;
    }
    function fetchLayer(layerIdx) {
      var u = 'https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/' + layerIdx +
        '/query?f=json&geometry=' + encodeURIComponent(w[1].toFixed(6) + ',' + w[0].toFixed(6)) +
        '&geometryType=esriGeometryPoint&inSR=4326&spatialRel=esriSpatialRelIntersects&outFields=SRC_DATE2,SRC_RES,SRC_DESC,NICE_NAME&returnGeometry=false';
      return fetch(u).then(function (r) { return r.json(); });
    }
    fetchLayer(4).then(function (j) {
      var feat = j && j.features && j.features.length ? j.features[0].attributes : null;
      if (!feat) return fetchLayer(0).then(function (j0) {
        return j0 && j0.features && j0.features.length ? j0.features[0].attributes : null;
      });
      return feat;
    }).then(function (attr) {
      var el = $('esriDateRes');
      if (!el) return;
      if (!attr) { el.textContent = '当前位置暂无 Esri 影像拍摄日期记录，可缩放或移动地图后再查'; return; }
      var dt = fmtEsriDate(attr.SRC_DATE2);
      var res = attr.SRC_RES ? (Number(attr.SRC_RES).toFixed(2).replace(/\.00$/, '') + ' m') : '';
      var src = attr.NICE_NAME || attr.SRC_DESC || '';
      var parts = [];
      if (dt) parts.push('拍摄日期：' + dt);
      if (res) parts.push('分辨率：' + res);
      if (src) parts.push('来源：' + src);
      el.textContent = parts.length ? parts.join(' · ') : '已查到影像记录，但未标注具体日期';
    }).catch(function () {
      var el = $('esriDateRes');
      if (el) el.textContent = '查询失败（需要网络连接，离线状态下无法查询 Esri 元数据）';
    });
  }

  function groupsOf(src) {
    var map = {}, order = [];
    (src || S.tracks).forEach(function (t) {
      var g = t.group || '未分组';
      if (!map[g]) { map[g] = []; order.push(g); }
      map[g].push(t);
    });
    return { map: map, order: order };
  }

  var FILTER = { q: '', range: 'all', kind: 'all' };

  function inRange(t) {
    if (FILTER.range === 'all') return true;
    var now = Date.now(), d = new Date(), start = 0;
    var m = d.getMonth();
    if (FILTER.range === 'week') start = now - 7 * 864e5;
    else if (FILTER.range === 'month') start = new Date(d.getFullYear(), m, 1).getTime();
    else if (FILTER.range === 'year') start = new Date(d.getFullYear(), 0, 1).getTime();
    return (t.created || 0) >= start;
  }

  function matchQ(t) {
    if (!FILTER.q) return true;
    var q = FILTER.q.toLowerCase();
    return (t.name || '').toLowerCase().indexOf(q) >= 0 ||
           (t.group || '').toLowerCase().indexOf(q) >= 0;
  }

  var S_TRK_COLLAPSED = {};
  var S_TRK_FOLDERS = [];
  try { S_TRK_COLLAPSED = JSON.parse(localStorage.getItem('trk_collapsed') || '{}') || {}; } catch (e) {}
  try { S_TRK_FOLDERS = JSON.parse(localStorage.getItem('trk_folders') || '[]') || []; } catch (e) {}
  function saveTrkFolderState() {
    try { localStorage.setItem('trk_collapsed', JSON.stringify(S_TRK_COLLAPSED)); } catch (e) {}
    try { localStorage.setItem('trk_folders', JSON.stringify(S_TRK_FOLDERS)); } catch (e) {}
  }

  function renderTracks(fromHub) {
    S.dataTab = 'tracks';
    SHEET_RENDER = function () { renderTracks(true); };
    S.inDetail = null;
    var all = S.tracks;
    var list = all.filter(function (t) {
      var tk = t.kind || 'track';
      var kindMatch = FILTER.kind === 'all' || (FILTER.kind === 'track' ? tk === 'track' : (tk === 'route' || tk === 'plan'));
      return inRange(t) && matchQ(t) && kindMatch;
    });
    var stat = { n: list.length, dist: 0, dur: 0 };
    list.forEach(function (t) { stat.dist += (t.dist || 0); stat.dur += (t.dur || 0); });
    var gs = groupsOf(list);
    var multi = gs.order.length > 1 || (gs.order.length === 1 && gs.order[0] !== '未分组');
    var h = '<h3>我的数据</h3>' + dataTabBarHtml('tracks');
    h += '<div class="searchRow" style="display:flex;gap:8px;align-items:center">' +
      '<input id="qInput" class="searchInput" style="flex:1" placeholder="搜索名字或文件夹" value="' + Geo.esc(FILTER.q) + '">' +
      '<button type="button" class="segBtn" id="btnNewTrkFolder" style="flex:0 0 auto;height:38px;padding:0 12px">+ 文件夹</button>' +
      '</div>';
    h += '<div class="chips">' +
      [['all', '全部'], ['week', '近 7 天'], ['month', '本月'], ['year', '今年']].map(function (r) {
        return '<button class="chip ' + (FILTER.range === r[0] ? 'on' : '') + '" data-range="' + r[0] + '">' + r[1] + '</button>';
      }).join('') + '</div>' +
      '<div class="chips" style="margin-top:6px">' +
      [['all', '全部类型'], ['track', '实走记录'], ['route', '计划路线']].map(function (k) {
        return '<button class="chip ' + (FILTER.kind === k[0] ? 'on' : '') + '" data-tkind="' + k[0] + '">' + k[1] + '</button>';
      }).join('') + '</div>';
    h += '<div class="overview">' +
      '<div><b>' + stat.n + '</b><small>条轨迹</small></div>' +
      '<div><b>' + Geo.fmtKm(stat.dist) + '</b><small>总里程 km</small></div>' +
      '<div><b>' + Geo.fmtDur(stat.dur) + '</b><small>总用时</small></div>' +
      '</div>';
    if (!list.length) h += '<div class="empty">' +
      (all.length ? '没有符合条件的轨迹' : '还没有轨迹<br>点下面的按钮开始记录或导入') + '</div>';

    S_TRK_FOLDERS.forEach(function (fn) {
      if (!gs.map[fn] && !FILTER.q) { gs.map[fn] = []; gs.order.push(fn); }
    });
    gs.order.sort(function (a, b) {
      if (a === '未分组') return 1;
      if (b === '未分组') return -1;
      return a.localeCompare(b, 'zh');
    }).forEach(function (g) {
      var items = (gs.map[g] || []).slice().sort(function (a, b) { return (b.created || b.createdAt || 0) - (a.created || a.createdAt || 0); });
      var total = items.reduce(function (s, t) { return s + (t.dist || 0); }, 0);
      var collapsed = !!S_TRK_COLLAPSED[g];
      var anyVis = items.some(function (t) { return trackVisible(t); });
      h += '<div class="trk-folder-hdr" data-tf-toggle="' + Geo.esc(g) + '">' +
        '<span class="tf-arrow">' + (collapsed ? '▸' : '▾') + '</span>' +
        '<div class="tf-info"><b>' + Geo.esc(g) + '</b><small>' + items.length + ' 条轨迹 · ' + Geo.fmtKm(total) + ' 公里</small></div>' +
        '<div class="trk-folder-acts">' +
          (g !== '未分组' ? '<button type="button" data-tf-ren="' + Geo.esc(g) + '">改名</button>' : '') +
          (items.length ? '<button type="button" class="' + (anyVis ? 'on' : '') + '" data-tf-vis="' + Geo.esc(g) + '">' + (anyVis ? '隐藏' : '显示') + '</button>' : '') +
        '</div></div>';
      if (!collapsed) {
        items.forEach(function (t) {
          var checked = MERGE.on && MERGE.sel[t.id];
          var vis = trackVisible(t);
          var badge = (t.kind === 'plan' || t.est) ? '<span class="kind-tag">手绘</span>' : ((t.kind === 'route') ? '<span class="kind-tag">导入</span>' : '');
          h += '<div class="row trk-card ' + (checked ? 'sel' : '') + '" data-t="' + t.id + '">' +
            '<span class="trk-color-bar" style="background:' + (t.color || PALETTE[0]) + '"></span>' +
            '<span class="trk-color-hit" data-color="' + t.id + '" title="点击换色"></span>' +
            (MERGE.on ? '<span class="chk">' + (checked ? '✓' : '') + '</span>' : '') +
            '<div class="grow"><b>' + badge + Geo.esc(t.name) + '</b><small>' +
            Geo.fmtKm(t.dist) + ' 公里 · ' + Geo.fmtDur(t.dur) + ' · ' + t.points.length + ' 点</small></div>' +
            '<button class="act" data-vis="' + t.id + '" style="' + (vis ? 'color:#30d158' : 'color:#6f7b75') + '">' +
            icon(vis ? 'eye' : 'eyeOff', 17) + '</button>' +
            '<button class="act" data-exp="' + t.id + '">' + icon('download', 17) + '</button>' +
            '<button class="act" data-del="' + t.id + '">' + icon('close', 16) + '</button></div>';
        });
      }
    });

    // Waypoints are now in the dedicated '路点' tab of Data Hub
    h += '<div style="display:flex;gap:8px;margin-top:8px">' +
      '<button class="btn-ghost" id="btnImportFile" style="flex:1;margin:0">导入 GPX / KML / KMZ</button>' +
      '<button class="btn-ghost" id="btnBtRecv" style="flex:1;margin:0">接收队友蓝牙传输</button>' +
      '</div>';
    h += '<div class="grpHead" style="margin-top:12px"><em>长按地图任意位置可添加路点</em></div>';
    h += '<div style="display:flex;gap:8px;margin-top:10px">' +
      (MERGE.on
        ? '<button class="btn-ghost" id="btnMergeCancel" style="flex:1;margin:0">取消合并</button>'
        : '<button class="btn-ghost" id="btnStats" style="flex:1;margin:0">统计</button>') +
      '<button class="btn-ghost" id="btnMerge" style="flex:1;margin:0">' +
      (MERGE.on ? '合并所选（' + Object.keys(MERGE.sel).filter(function (k) { return MERGE.sel[k]; }).length + '）' : '合并轨迹') +
      '</button></div>';
    openSheet(h, true, true);
    bindDataTabs();
    var body = $('sheetBody');
    body.querySelectorAll('[data-t]').forEach(function (el) {
      el.onclick = function (e) {
        var t = byId(el.dataset.t);
        if (!t) return;
        if (MERGE.on) { MERGE.sel[t.id] = !MERGE.sel[t.id]; renderTracks(); return; }
        renderTrackDetail(t);
      };
    });
    body.querySelectorAll('[data-color]').forEach(function (el) {
      el.onclick = function (e) {
        e.stopPropagation();
        var t = byId(el.dataset.color);
        if (t) pickColor(t);
      };
    });
    body.querySelectorAll('[data-vis]').forEach(function (el) {
      el.onclick = function (e) {
        e.stopPropagation();
        var t2 = byId(el.dataset.vis);
        if (!t2) return;
        setTrackVisible(t2, !trackVisible(t2), true);
      };
    });
    body.querySelectorAll('[data-exp]').forEach(function (el) {
      el.onclick = function (e) { e.stopPropagation(); exportTrack(byId(el.dataset.exp)); };
    });
    body.querySelectorAll('[data-del]').forEach(function (el) {
      el.onclick = function (e) {
        e.stopPropagation();
        var t = byId(el.dataset.del);
        if (!t) return;
        dialog({ title: '删除轨迹', msg: t.name, ok: '删除', danger: true }).then(function (ok) {
          if (!ok) return;
          DB.delTrack(t.id);
          S.tracks = S.tracks.filter(function (x) { return x.id !== t.id; });
          if (S.trackLayers[t.id]) { S.map.removeLayer(S.trackLayers[t.id]); delete S.trackLayers[t.id]; }
          S.wpts.filter(function (w) { return w.trackId === t.id; }).forEach(function (w) { DB.delWpt(w.id); });
          S.wpts = S.wpts.filter(function (w) { return w.trackId !== t.id; });
          (S.photos || []).filter(function (ph) { return ph.trackId === t.id; }).forEach(function (ph) { DB.delPhoto(ph.id); });
          S.photos = (S.photos || []).filter(function (ph) { return ph.trackId !== t.id; });
          drawWpts(); drawPhotos();
          renderTracks();
          toast('已删除轨迹及附带路点');
        });
      };
    });
    body.querySelectorAll('[data-wpt]').forEach(function (el) {
      el.onclick = function () {
        var w = S.wpts.filter(function (x) { return x.id === el.dataset.wpt; })[0];
        if (w) showWptSheet(w);
      };
    });
    body.querySelectorAll('[data-wdel]').forEach(function (el) {
      el.onclick = function (e) {
        e.stopPropagation();
        var id = el.dataset.wdel;
        DB.delWpt(id);
        S.wpts = S.wpts.filter(function (x) { return x.id !== id; });
        drawWpts(); renderTracks(); toast('已删除路点');
      };
    });
    var q = $('qInput');
    if (q) {
      q.oninput = function () {
        FILTER.q = q.value;
        var pos = q.selectionStart;
        renderTracks();
        var q2 = $('qInput');
        if (q2) { q2.focus(); try { q2.setSelectionRange(pos, pos); } catch (e) {} }
      };
    }
    body.querySelectorAll('[data-tkind]').forEach(function (el) {
      el.onclick = function () { FILTER.kind = el.dataset.tkind; renderTracks(true); };
    });
    body.querySelectorAll('[data-range]').forEach(function (el) {
      el.onclick = function (e) {
        e.stopPropagation();
        FILTER.range = el.dataset.range;
        renderTracks();
      };
    });
    var sb = $('btnStats');
    if (sb) sb.onclick = renderStats;
    var mc = $('btnMergeCancel');
    if (mc) mc.onclick = function () { MERGE.on = false; MERGE.sel = {}; renderTracks(); };
    var mb = $('btnMerge');
    if (mb) mb.onclick = function () { if (MERGE.on) doMerge(); else toggleMerge(); };
    var imp = $('btnImportFile');
    if (imp) imp.onclick = function () { if (NATIVE) { pendingAction = 'import'; N.pickFile(); } };
    var btr = $('btnBtRecv');
    if (btr) btr.onclick = function () { openBtReceiveSheet(); };
    var newTf = $('btnNewTrkFolder');
    if (newTf) newTf.onclick = function () {
      promptDialog({ title: '新建轨迹文件夹', value: '', placeholder: '例如：四明山 / 2026 计划', ok: '创建' }).then(function (nm) {
        if (!nm || !nm.trim()) return;
        var fn = nm.trim();
        if (S_TRK_FOLDERS.indexOf(fn) < 0) S_TRK_FOLDERS.push(fn);
        S_TRK_COLLAPSED[fn] = false;
        saveTrkFolderState();
        renderTracks(true);
      });
    };
    $('sheetBody').querySelectorAll('[data-tf-toggle]').forEach(function (el) {
      el.onclick = function (e) {
        if (e.target.closest('button')) return;
        var g = el.dataset.tfToggle;
        S_TRK_COLLAPSED[g] = !S_TRK_COLLAPSED[g];
        saveTrkFolderState();
        renderTracks(true);
      };
    });
    $('sheetBody').querySelectorAll('[data-tf-ren]').forEach(function (el) {
      el.onclick = function (e) {
        e.stopPropagation();
        var oldG = el.dataset.tfRen;
        promptDialog({ title: '重命名文件夹', value: oldG, placeholder: '新文件夹名称', ok: '确定' }).then(function (nm) {
          if (!nm || !nm.trim() || nm.trim() === oldG) return;
          var newG = nm.trim();
          S.tracks.forEach(function (t) {
            if ((t.group || '未分组') === oldG) { t.group = newG; DB.putTrack(t); }
          });
          S_TRK_FOLDERS = S_TRK_FOLDERS.map(function (x) { return x === oldG ? newG : x; });
          if (S_TRK_COLLAPSED[oldG]) { S_TRK_COLLAPSED[newG] = true; delete S_TRK_COLLAPSED[oldG]; }
          saveTrkFolderState();
          renderTracks(true);
        });
      };
    });
    $('sheetBody').querySelectorAll('[data-tf-vis]').forEach(function (el) {
      el.onclick = function (e) {
        e.stopPropagation();
        var g = el.dataset.tfVis;
        var items = S.tracks.filter(function (t) { return (t.group || '未分组') === g; });
        var anyVis = items.some(function (t) { return trackVisible(t); });
        items.forEach(function (t) {
          if (anyVis) {
            if (S.trackLayers[t.id]) { S.map.removeLayer(S.trackLayers[t.id]); delete S.trackLayers[t.id]; }
          } else {
            showTrackOnMap(t, true);
          }
        });
        drawWpts();
        renderTracks(true);
      };
    });
  }

  /* ---------- 备份 / 恢复 ---------- */
  var pendingAction = 'import';

  function collectBackupSettings() {
    return {
      tdt_tk: (localStorage.getItem('tdt_tk') || '').trim(),
      amap_key: (localStorage.getItem('amap_key') || '').trim(),
      wx_provider: localStorage.getItem('wx_provider') || 'openmeteo',
      qweather_key: (localStorage.getItem('qweather_key') || '').trim(),
      qweather_host: (localStorage.getItem('qweather_host') || '').trim(),
      caiyun_token: (localStorage.getItem('caiyun_token') || '').trim(),
      theme_light: localStorage.getItem('theme_light') || '0',
      crosshair_on: localStorage.getItem('crosshair_on') || '0',
      voice: !!S.voice,
      coordFmt: COORD_FMT,
      lang: S.lang || 'zh',
      src: S.src || 'sat',
      overlayKey: S.overlayKey || 'none',
      overlayOpacity: S.overlayOpacity || 0.6
    };
  }

  function backupAll() {
    DB.getMeta('sosPhone').then(function (sosPhone) {
      var st = collectBackupSettings();
      st.sosPhone = sosPhone || '';
      var data = {
        app: 'fieldmap', version: 2, exported: Date.now(),
        tracks: S.tracks.slice(), waypoints: S.wpts.slice(), photos: S.photos.slice(),
        settings: st
      };
      var json = JSON.stringify(data);
      var name = '山脊备份-' + stamp() + '.json';
      if (NATIVE && N.saveAs) N.saveAs(name, 'application/json', b64(json));
      else if (NATIVE) N.saveFile(name, 'application/json', b64(json));
      else { window.__lastBackupJson = json; toast('仅 App 内可用'); }
    });
  }

  function restoreBackup(text) {
    var data;
    try { data = JSON.parse(text); } catch (e) { toast('备份文件格式不对'); return; }
    if (!data || (!data.tracks && !data.waypoints)) { toast('这不是本 App 的备份'); return; }
    dialog({ title: '恢复备份', msg: '会新增 ' + ((data.tracks || []).length) + ' 条轨迹、' +
      ((data.waypoints || []).length) + ' 个路点（同 ID 的会自动跳过）', ok: '恢复', danger: false })
      .then(function (ok) {
        if (!ok) return;
        var haveT = {}, haveW = {};
        S.tracks.forEach(function (t) { haveT[t.id] = 1; });
        S.wpts.forEach(function (w) { haveW[w.id] = 1; });
        var n = 0;
        (data.tracks || []).forEach(function (t) {
          if (!t.id || haveT[t.id]) return;
          delete t._cum; S.tracks.push(t); DB.putTrack(t); n++;
        });
        (data.waypoints || []).forEach(function (w) {
          if (!w.id || haveW[w.id]) return;
          S.wpts.push(w); batchWpts.push(w);
        });
        (data.photos || []).forEach(function (ph) {
          if (!ph.id) return;
          if (S.photos.some(function (x) { return x.id === ph.id; })) return;
          S.photos.push(ph); DB.putPhoto(ph);
        });
        var st = data.settings;
        var keyRestored = false;
        if (st && typeof st === 'object') {
          ['tdt_tk', 'wx_provider', 'qweather_key', 'qweather_host', 'caiyun_token', 'theme_light', 'crosshair_on'].forEach(function (k) {
            if (st[k] != null && st[k] !== '') {
              localStorage.setItem(k, String(st[k]));
              if (k === 'tdt_tk' || k === 'qweather_key' || k === 'caiyun_token') keyRestored = true;
            }
          });
          if (st.sosPhone) DB.setMeta('sosPhone', st.sosPhone);
          if (typeof st.voice === 'boolean') { S.voice = st.voice; DB.setMeta('voice', S.voice); }
          if (st.coordFmt === 0 || st.coordFmt === 1) COORD_FMT = st.coordFmt;
          if (st.theme_light != null) toggleTheme(st.theme_light === '1');
          if (st.src && BASE[st.src]) setBase(st.src, true);
          if (st.overlayKey && OVERLAYS[st.overlayKey]) applyOverlay(st.overlayKey, st.overlayOpacity || 0.6);
          S_WX_CACHE = null;
          refreshWeatherPill(true);
        }
        renderTracks(); drawWpts();
        toast('恢复了 ' + n + ' 条轨迹' + (keyRestored ? ' 及地图/天气 Key 配置' : ''));
      });
  }

  var MERGE = { on: false, sel: {} };

  function toggleMerge() {
    MERGE.on = !MERGE.on; MERGE.sel = {};
    renderTracks();
  }

  function doMerge() {
    var ids = Object.keys(MERGE.sel);
    if (ids.length < 2) { toast('至少选两条轨迹'); return; }
    var picked = ids.map(byId).filter(Boolean);
    picked.sort(function (a, b) { return (a.created || 0) - (b.created || 0); });
    var pts = [];
    picked.forEach(function (t, idx) {
      t.points.forEach(function (p, i) {
        var q = { la: p.la, lo: p.lo, al: p.al, t: p.t };
        if (i === 0 && idx > 0) q.gap = true;
        pts.push(q);
      });
    });
    var ts = pts.filter(function (p) { return p.t; }).map(function (p) { return p.t; });
    var nt = {
      id: 't' + Date.now(), name: '合并 · ' + picked.length + ' 条',
      created: Date.now(), points: pts, dist: Geo.trackDist(pts),
      dur: ts.length > 1 ? (Math.max.apply(null, ts) - Math.min.apply(null, ts)) : 0,
      color: PALETTE[1]
    };
    S.tracks.unshift(nt); DB.putTrack(nt);
    MERGE.on = false; MERGE.sel = {};
    closeSheet(); showTrackOnMap(nt);
    toast('已合并 ' + picked.length + ' 条，共 ' + Geo.fmtKm(nt.dist) + ' 公里');
  }

  function sendSOS() {
    DB.getMeta('sosPhone').then(function (phone) {
      if (phone) doSOS(phone);
      else promptDialog({ title: '紧急联系人', msg: '填一个手机号，求助时会带着位置发短信',
        placeholder: '手机号', ok: '保存' }).then(function (v) {
        if (!v) return;
        DB.setMeta('sosPhone', v);
        doSOS(v);
      });
    });
  }

  function doSOS(phone) {
    var fix = S.lastFix;
    var txt = '紧急求助：我在' + (fix ? (fix.la.toFixed(5) + ',' + fix.lo.toFixed(5)) : '（位置未获取到）') +
      '，请尽快联系我。';
    dialog({ title: '发送求助短信', msg: '发给 ' + phone + '，内容含当前位置', ok: '发送', danger: true })
      .then(function (ok) {
        if (!ok) return;
        if (NATIVE && N.sos) N.sos(phone, txt);
        else toast('仅 App 内可用');
      });
  }

  function renderStats() {
    SHEET_RENDER = renderStats;
    var now = new Date(), months = [];
    for (var i = 11; i >= 0; i--) {
      var d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      months.push({ key: d.getFullYear() + '-' + (d.getMonth() + 1), label: (d.getMonth() + 1) + '月', dist: 0, n: 0 });
    }
    S.tracks.forEach(function (t) {
      if (!t.created || t.kind === 'route') return;
      var d = new Date(t.created);
      var key = d.getFullYear() + '-' + (d.getMonth() + 1);
      for (var i = 0; i < months.length; i++) {
        if (months[i].key === key) { months[i].dist += (t.dist || 0); months[i].n++; break; }
      }
    });
    var maxD = 1;
    months.forEach(function (m) { if (m.dist > maxD) maxD = m.dist; });
    var total = months.reduce(function (s, m) { return s + m.dist; }, 0);
    var totalN = months.reduce(function (s, m) { return s + m.n; }, 0);
    var h = '<h3>近 12 个月</h3>' +
      '<div class="stats"><div class="st big"><b>' + Geo.fmtKm(total) + '<i>公里</i></b><small>' +
      totalN + ' 条轨迹</small></div></div>' +
      '<div class="chartBox"><div class="chartHead"><span>每月里程</span><em>公里</em></div>' +
      '<canvas id="monthChart" class="chart" style="height:120px"></canvas></div>' +
      '<div class="splits">' + months.map(function (m) {
        return '<div class="sp"><b>' + m.label + '</b><div class="bar"><i style="width:' +
          Math.round(m.dist / maxD * 100) + '%"></i></div><em>' + (m.dist / 1000).toFixed(1) + '</em></div>';
      }).join('') + '</div>';
    openSub(h, renderTracks);
    var cv = $('monthChart');
    if (cv) {
      drawBars(cv, months.map(function (m) { return m.dist / 1000; }),
               months.map(function (m) { return m.label; }), '#4ea1ff');
    }
  }

  function renderPhotos(parent, fromHub) {
    if (fromHub) S.dataTab = 'photos';
    SHEET_RENDER = function () { renderPhotos(parent, fromHub); };
    var h = fromHub ? ('<h3>我的数据</h3>' + dataTabBarHtml('photos')) : '<h3>照片</h3>';
    if (!S.photos.length) {
      h += '<div class="empty">还没有照片<br>记录时点相机按钮拍摄</div>';
    } else {
      h += '<div class="photoGrid">' + S.photos.slice().sort(function (a, b) { return b.t - a.t; })
        .map(function (ph) {
          return '<div class="pgItem" data-pid="' + ph.id + '">' +
            '<img loading="lazy" decoding="async" src="' + photoSrc(ph.thumb) + '">' +
            (ph.note ? '<span>' + Geo.esc(ph.note.slice(0, 10)) + '</span>' : '') + '</div>';
        }).join('') + '</div>';
    }
    if (fromHub) { openSheet(h, true, true); bindDataTabs(); } else { openSub(h, parent || renderSettings); }
    $('sheetBody').querySelectorAll('[data-pid]').forEach(function (el) {
      el.onclick = function () {
        var ph = S.photos.filter(function (x) { return x.id === el.dataset.pid; })[0];
        if (!ph) return;
        var src = photoSrc(ph.thumb);
        if (NATIVE && ph.file) { var big = N.getPhoto(ph.file); if (big) src = 'data:image/jpeg;base64,' + big; }
        openViewer(ph, src);
      };
    });
  }

  function pickColor(t) {
    var h = '<h3>轨迹颜色</h3><div class="palette">' +
      PALETTE.map(function (c) {
        return '<i data-p="' + c + '" class="' + ((t.color || PALETTE[0]) === c ? 'on' : '') +
          '" style="background:' + c + '"></i>';
      }).join('') + '</div>';
    openSheet(h);
    $('sheetBody').querySelectorAll('[data-p]').forEach(function (i) {
      i.onclick = function () {
        t.color = i.dataset.p;
        DB.putTrack(t);
        if (S.trackLayers[t.id]) S.map.removeLayer(S.trackLayers[t.id]);
        showTrackOnMap(t);
        renderTracks();
      };
    });
  }

  function renameTrack(t) {
    promptDialog({ title: '重命名', msg: '给这条轨迹起个名字', value: t.name, ok: '保存' })
      .then(function (v) {
        if (!v) return;
        t.name = v;
        DB.putTrack(t);
        toast('已重命名');
        renderTrackDetail(t);
      });
  }

  function moveTrack(t) {
    var gs = groupsOf();
    var names = gs.order.filter(function (g) { return g !== '未分组'; });
    var h = '<h3>移动到分组</h3><div class="optList">';
    h += '<div class="row ' + (!t.group ? 'sel' : '') + '" data-g=""><div class="grow"><b>未分组</b></div></div>';
    names.forEach(function (g) {
      h += '<div class="row ' + (t.group === g ? 'sel' : '') + '" data-g="' + Geo.esc(g) + '">' +
        '<div class="grow"><b>' + Geo.esc(g) + '</b></div></div>';
    });
    h += '</div><button class="btn-wide" id="newGroup">新建分组…</button>';
    openSheet(h);
    $('sheetBody').querySelectorAll('[data-g]').forEach(function (el) {
      el.onclick = function () {
        t.group = el.dataset.g || null;
        DB.putTrack(t);
        toast(t.group ? '已移到「' + t.group + '」' : '已移到未分组');
        renderTrackDetail(t);
      };
    });
    $('newGroup').onclick = function () {
      promptDialog({ title: '新建分组', placeholder: '比如：徒步、骑行、2026 春季', ok: '创建' })
        .then(function (v) {
          if (!v) return;
          t.group = v;
          DB.putTrack(t);
          toast('已移到「' + v + '」');
          renderTrackDetail(t);
        });
    };
  }


  /* ---------- 统计与图表 ---------- */
  function trackStats(t) {
    var cum = cumDist(t), n = t.points.length;
    var gain = 0, loss = 0, hi = -1e9, lo = 1e9, hasEle = false;
    var ref = null;                       // 参考海拔：累计变化超过阈值才计入
    var TH = 3;                           // 噪声阈值（米）
    for (var i = 0; i < n; i++) {
      var p = t.points[i];
      var e = p.bal != null ? p.bal : p.al;
      if (e == null || !isFinite(e)) { ref = null; continue; }
      hasEle = true;
      if (e > hi) hi = e;
      if (e < lo) lo = e;
      if (ref == null) { ref = e; continue; }
      var de = e - ref;
      if (de >= TH) { gain += de; ref = e; }
      else if (de <= -TH) { loss += -de; ref = e; }
    }
    var t0 = t.points[0] && t.points[0].t, t1 = t.points[n - 1] && t.points[n - 1].t;
    var spanDur = (t0 && t1 && t1 > t0) ? (t1 - t0) : 0;
    var dur = t.dur && t.dur > 0 ? t.dur : spanDur;   // 与列表保持一致
    var dist = cum[n - 1] || 0;
    return { dist: dist, dur: dur, gain: gain, loss: loss,
             hi: hasEle ? hi : null, lo: hasEle ? lo : null, cum: cum };
  }

  function fmtPace(secPerKm) {
    if (!isFinite(secPerKm) || secPerKm <= 0 || secPerKm > 36000) return '—';
    var m = Math.floor(secPerKm / 60), ss = Math.round(secPerKm % 60);
    if (ss === 60) { m++; ss = 0; }
    return m + "'" + (ss < 10 ? '0' : '') + ss + '"';
  }

  function drawChart(canvas, xs, ys, opt) {
    var dpr = window.devicePixelRatio || 1;
    var w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    canvas._lastDraw = { xs: xs, ys: ys, opt: opt || {} };
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    if (!xs.length) return;

    var x0 = xs[0], x1 = xs[xs.length - 1];
    if (x1 <= x0) x1 = x0 + 1;
    var yMin = Math.min.apply(null, ys), yMax = Math.max.apply(null, ys);
    if (yMax - yMin < 1) { yMax += 1; yMin -= 1; }

    var isLight = document.body.classList.contains('light');
    var axisCol = isLight ? 'rgba(20,28,32,0.55)' : 'rgba(230,236,238,0.52)';
    var gridCol = isLight ? 'rgba(20,28,32,0.08)' : 'rgba(255,255,255,0.08)';

    var padT = 10, padB = 20, padL = 38, padR = 8;
    var H = h - padT - padB, W = w - padL - padR;
    function X(x) { return padL + (x - x0) / (x1 - x0) * W; }
    function Y(y) { return padT + (1 - (y - yMin) / (yMax - yMin)) * H; }

    ctx.strokeStyle = gridCol; ctx.lineWidth = 1;
    ctx.fillStyle = axisCol; ctx.font = '500 9.5px system-ui, sans-serif';
    ctx.textAlign = 'right'; ctx.textBaseline = 'middle';
    var kind = canvas._kind || (opt && opt.kind) || 'ele';
    for (var g = 0; g <= 2; g++) {
      var gy = padT + H * g / 2;
      var val = yMax - (yMax - yMin) * g / 2;
      ctx.beginPath(); ctx.moveTo(padL, gy); ctx.lineTo(w - padR, gy); ctx.stroke();
      var lbl = kind === 'pace' ? fmtPace(val) : (kind === 'hr' ? Math.round(val) + '' : Math.round(val) + 'm');
      ctx.fillText(lbl, padL - 5, gy);
    }

    ctx.textBaseline = 'top';
    var xSteps = 4;
    for (var xg = 0; xg <= xSteps; xg++) {
      var xx = padL + W * xg / xSteps;
      var xv = (x0 + (x1 - x0) * xg / xSteps) / 1000;
      ctx.textAlign = xg === 0 ? 'left' : (xg === xSteps ? 'right' : 'center');
      ctx.fillText(xg === xSteps ? (xv.toFixed(1) + 'km') : xv.toFixed(1), xx, padT + H + 5);
    }

    var grad = ctx.createLinearGradient(0, padT, 0, padT + H);
    grad.addColorStop(0, (opt && opt.fill1) || 'rgba(46,224,106,.42)');
    grad.addColorStop(1, (opt && opt.fill2) || 'rgba(46,224,106,0)');
    ctx.beginPath();
    ctx.moveTo(X(xs[0]), Y(ys[0]));
    for (var i = 1; i < xs.length; i++) ctx.lineTo(X(xs[i]), Y(ys[i]));
    ctx.lineTo(X(xs[xs.length - 1]), padT + H);
    ctx.lineTo(X(xs[0]), padT + H);
    ctx.closePath();
    ctx.fillStyle = grad; ctx.fill();

    ctx.beginPath();
    ctx.moveTo(X(xs[0]), Y(ys[0]));
    for (var j = 1; j < xs.length; j++) ctx.lineTo(X(xs[j]), Y(ys[j]));
    ctx.strokeStyle = (opt && opt.color) || '#4ea1ff';
    ctx.lineWidth = 2; ctx.stroke();

    var hi = canvas._hoverIdx;
    if (hi != null && hi >= 0 && hi < xs.length) {
      var cx = X(xs[hi]), cy = Y(ys[hi]);
      ctx.save();
      ctx.strokeStyle = isLight ? 'rgba(20,28,32,0.45)' : 'rgba(255,255,255,0.48)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3, 3]);
      ctx.beginPath(); ctx.moveTo(cx, padT); ctx.lineTo(cx, padT + H); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(padL, cy); ctx.lineTo(w - padR, cy); ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = (opt && opt.color) || '#30d158';
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(cx, cy, 4.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      ctx.restore();
    }

    canvas._map = function (clientX) {
      var rect = canvas.getBoundingClientRect();
      var frac = Math.max(0, Math.min(1, (clientX - rect.left - padL) / Math.max(1, W)));
      var target = x0 + frac * (x1 - x0);
      var best = 0, bestD = 1e18;
      for (var k = 0; k < xs.length; k++) {
        var d = Math.abs(xs[k] - target);
        if (d < bestD) { bestD = d; best = k; }
      }
      return best;
    };
  }

  function drawBars(canvas, values, labels, color) {
    var dpr = window.devicePixelRatio || 1;
    var w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
    var ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    var max = Math.max.apply(null, values.concat([1e-6]));
    var n = values.length;
    var padB = 16, padT = 8;
    var H = h - padT - padB;
    var gap = 4;
    var bw = (w - gap * (n - 1)) / n;
    for (var i = 0; i < n; i++) {
      var v = values[i];
      var bh = Math.max(v > 0 ? 3 : 1, v / max * H);
      var x = i * (bw + gap);
      var y = padT + H - bh;
      ctx.fillStyle = v > 0 ? (color || '#4ea1ff') : 'rgba(255,255,255,.10)';
      var r = Math.min(4, bw / 2);
      ctx.beginPath();
      ctx.moveTo(x, y + bh);
      ctx.lineTo(x, y + r);
      ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.lineTo(x + bw - r, y);
      ctx.quadraticCurveTo(x + bw, y, x + bw, y + r);
      ctx.lineTo(x + bw, y + bh);
      ctx.closePath();
      ctx.fill();
    }
    ctx.fillStyle = 'rgba(255,255,255,.35)';
    ctx.font = '9px system-ui, sans-serif';
    ctx.textAlign = 'center';
    for (var j = 0; j < n; j += 2) {
      ctx.fillText(labels[j], j * (bw + gap) + bw / 2, h - 4);
    }
  }

  function bindChart(canvas) {
    if (!canvas || !canvas._map) return;
    var tip = $('chartVal');
    function onMove(clientX) {
      var idx = canvas._map(clientX);
      var p = canvas._pts[idx];
      if (!p) return;
      var km = (canvas._xs[idx] / 1000).toFixed(2);
      if (tip) tip.textContent = '第 ' + km + ' km · ' +
        (canvas._kind === 'pace' ? '配速 ' + fmtPace(canvas._ys[idx])
          : canvas._kind === 'hr' ? '心率 ' + Math.round(canvas._ys[idx])
          : '海拔 ' + Math.round(canvas._ys[idx]) + ' 米');
      canvas._hoverIdx = idx;
      if (canvas._lastDraw) drawChart(canvas, canvas._lastDraw.xs, canvas._lastDraw.ys, canvas._lastDraw.opt);
      if (!S.hov) {
        S.hov = L.circleMarker([0, 0], { radius: 6, color: '#fff', weight: 2,
          fillColor: '#FF6B2B', fillOpacity: 1 }).addTo(S.map);
      }
      S.hov.setLatLng(disp(p.la, p.lo));
    }
    if (!canvas._boundChart) {
      canvas._boundChart = true;
      canvas.addEventListener('touchstart', function (e) { onMove(e.touches[0].clientX); });
      canvas.addEventListener('touchmove', function (e) { e.preventDefault(); onMove(e.touches[0].clientX); }, { passive: false });
      canvas.addEventListener('mousemove', function (e) { onMove(e.clientX); });
    }
  }


  var S_COLOR_TRACK = null;
  function hideColorBar() {
    S_COLOR_TRACK = null;
    document.body.classList.remove('color-bar-on');
    if ($('colorBar')) $('colorBar').classList.add('hidden');
  }

  function showColorBar(t) {
    if (!t) return;
    S_COLOR_TRACK = t;
    var mode = t.colorMode || 'single';
    var bar = $('colorBar'), leg = $('cbLegend'), pills = $('cbPills');
    if (!bar) return;
    document.body.classList.add('color-bar-on');
    bar.classList.remove('hidden');
    if (pills) {
      pills.querySelectorAll('button').forEach(function (btn) {
        btn.classList.toggle('on', btn.dataset.cb === mode);
        btn.onclick = function () {
          t.colorMode = btn.dataset.cb;
          DB.putTrack(t);
          if (S.trackLayers[t.id]) S.map.removeLayer(S.trackLayers[t.id]);
          showTrackOnMap(t, true);
          showColorBar(t);
        };
      });
    }
    if (leg) {
      var st = trackStats(t);
      if (mode === 'single') {
        leg.classList.add('hidden');
      } else if (mode === 'ele') {
        leg.classList.remove('hidden');
        var lo = st.lo != null ? Math.round(st.lo) + 'm' : '低';
        var hi = st.hi != null ? Math.round(st.hi) + 'm' : '高';
        leg.innerHTML = '<span>' + lo + '</span><span class="cb-grad" style="background:linear-gradient(90deg,#2997ff,#30d158,#ff9f0a,#ff453a)"></span><span>' + hi + '</span>';
      } else if (mode === 'speed') {
        leg.classList.remove('hidden');
        leg.innerHTML = '<span>慢</span><span class="cb-grad" style="background:linear-gradient(90deg,#2997ff,#30d158,#ff9f0a,#ff453a)"></span><span>快</span>';
      } else if (mode === 'slope') {
        leg.classList.remove('hidden');
        leg.innerHTML = '<span>下坡</span><span class="cb-grad" style="background:linear-gradient(90deg,#2997ff,#30d158,#ff9f0a,#ff453a)"></span><span>陡爬坡</span>';
      } else if (mode === 'sig') {
        leg.classList.remove('hidden');
        var hasSig = (t.points || []).some(function (p) { return p && p.sig != null && p.sig >= 0; });
        leg.innerHTML = '<div class="cb-dots">' +
          '<span><i style="background:#30d158"></i>强</span>' +
          '<span><i style="background:#2997ff"></i>中</span>' +
          '<span><i style="background:#ff9f0a"></i>弱</span>' +
          '<span><i style="background:#ff453a"></i>盲区</span>' +
          '<span><i style="background:#8e8e93"></i>' + (hasSig ? '无记录' : '无信号数据') + '</span>' +
          '</div>';
      }
    }
    if ($('cbDetail')) $('cbDetail').onclick = function () {
      var trk = S_COLOR_TRACK;
      hideColorBar();
      hideTrackInfoCard();
      if (trk) renderTrackDetail(trk);
    };
    if ($('cbClose')) $('cbClose').onclick = hideColorBar;
  }

  function showCelebrateModal(t) {
    if (!t || !$('celebrateModal')) return;
    var st = trackStats(t);
    var distKm = st.dist / 1000;
    var gain = Math.round(st.gain || 0);
    var others = (S.tracks || []).filter(function (x) { return x.id !== t.id && x.kind !== 'route'; });
    var prevMaxDist = others.reduce(function (m, x) { return Math.max(m, x.dist || 0); }, 0);
    var prevMaxHi = others.reduce(function (m, x) {
      var s = trackStats(x); return Math.max(m, s.hi != null ? s.hi : -9999);
    }, -9999);
    var isRecord = others.length > 0 && (st.dist > prevMaxDist || (st.hi != null && st.hi > prevMaxHi));
    if ($('celBadge')) $('celBadge').classList.toggle('hidden', !isRecord);

    function pickFinishSlogan(distKmVal, gainVal, nowDate) {
      var d = nowDate || new Date();
      var gm = d.getMonth() + 1, gd = d.getDate(), gy = d.getFullYear(), gh = d.getHours();
      // Tier 1: Traditional Lunar & Public Festivals (pure offline via Intl Chinese calendar)
      if (gm === 1 && gd === 1) return '「元旦」爆竹声中一岁除，春风送暖入屠苏。';
      if (gm === 10 && gd === 1) return '「国庆」江山如此多娇，引无数英雄竞折腰。';
      try {
        var fmt = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', { month: 'numeric', day: 'numeric' });
        var parts = fmt.formatToParts(d);
        var lm = 0, ld = 0;
        parts.forEach(function (pt) {
          if (pt.type === 'month') lm = parseInt(String(pt.value).replace(/[^0-9]/g, ''), 10) || (pt.value === '正月' ? 1 : (pt.value === '腊月' ? 12 : 0));
          if (pt.type === 'day') ld = parseInt(String(pt.value).replace(/[^0-9]/g, ''), 10) || 0;
        });
        // Check New Year's Eve (tomorrow is 1/1)
        var tmr = new Date(d.getTime() + 86400000);
        var tp = fmt.formatToParts(tmr), tlm = 0, tld = 0;
        tp.forEach(function (pt) {
          if (pt.type === 'month') tlm = parseInt(String(pt.value).replace(/[^0-9]/g, ''), 10) || (pt.value === '正月' ? 1 : 0);
          if (pt.type === 'day') tld = parseInt(String(pt.value).replace(/[^0-9]/g, ''), 10) || 0;
        });
        if (tlm === 1 && tld === 1) return '「除夕」一夜连双岁，五更分二年。';
        if (lm === 1 && ld === 1) return '「春节」爆竹声中一岁除，春风送暖入屠苏。';
        if (lm === 1 && ld === 15) return '「元宵」东风夜放花千树，更吹落、星如雨。';
        if (lm === 5 && ld === 5) return '「端午」粽包分两髻，艾束著危冠。';
        if (lm === 7 && ld === 7) return '「七夕」天阶夜色凉如水，卧看牵牛织女星。';
        if (lm === 8 && ld === 15) return '「中秋」明月松间照，清泉石上流。';
        if (lm === 9 && ld === 9) return '「重阳」待到重阳日，还来就菊花。';
        if (lm === 12 && ld === 8) return '「腊八」小孩小孩你别馋，过了腊八就是年。';
      } catch (eCal) {}

      // Tier 2: All 24 Solar Terms (exact 21st-century astronomical C-constants)
      var ST_C = [5.4055,20.12,3.87,18.73,5.63,20.646,4.81,20.1,5.52,21.04,5.678,21.37,7.108,22.83,7.5,23.13,7.646,23.042,8.318,23.438,7.438,22.36,7.18,21.94];
      var ST_POEMS = [
        '「小寒」墙角数枝梅，凌寒独自开。',
        '「大寒」旧雪未及消，新雪又拥户。',
        '「立春」竹外桃花三两枝，春江水暖鸭先知。',
        '「雨水」好雨知时节，当春乃发生。',
        '「惊蛰」微雨众卉新，一雷惊蛰始。',
        '「春分」雨霁风光，春分天气。',
        '「清明」况是清明好天气，不妨游衍莫忘归。',
        '「谷雨」清明断雪，谷雨断霜。',
        '「立夏」绿树阴浓夏日长，楼台倒影入池塘。',
        '「小满」夜莺啼绿柳，皓月醒长空。',
        '「芒种」时雨及芒种，四野皆插秧。',
        '「夏至」昼晷已云极，宵漏自此长。',
        '「小暑」倏忽温风至，因循小暑来。',
        '「大暑」桂轮开子夜，萤火照空时。',
        '「立秋」一叶梧桐一报秋，稻花田里话丰收。',
        '「处暑」离离暑云散，袅袅凉风起。',
        '「白露」露从今夜白，月是故乡明。',
        '「秋分」空山新雨后，天气晚来秋。',
        '「寒露」袅袅凉风动，凄凄寒露零。',
        '「霜降」停车坐爱枫林晚，霜叶红于二月花。',
        '「立冬」北风潜入悄无声，未品浓秋已立冬。',
        '「小雪」晚来天欲雪，能饮一杯无。',
        '「大雪」柴门闻犬吠，风雪夜归人。',
        '「冬至」天时人事日相催，冬至阳生春又来。'
      ];
      var y2 = gy % 100;
      var idx0 = (gm - 1) * 2;
      for (var sOff = 0; sOff < 2; sOff++) {
        var si = idx0 + sOff;
        var sDay = Math.floor(y2 * 0.2422 + ST_C[si]) - Math.floor((y2 - 1) / 4);
        if (gd === sDay) return ST_POEMS[si];
      }

      // Tier 3: 16 Curated Mountain Slogans (matched to climb / distance / evening / general)
      var poolClimb = [
        '每一米爬升，都是山脊给你的回响。',
        '把坡度踩在脚下，把视野留给山顶。',
        '越过这一道山脊，风就有了新的方向。',
        '所有的气喘吁吁，都在山顶化作了风。'
      ];
      var poolLong = [
        '脚步丈量过的山路，都会变成底气。',
        '走过漫长的林线，才算真正抵达山野。',
        '慢一点也没关系，山一直在这里等你。',
        '这一程很长，但每一步都作数。'
      ];
      var poolEve = [
        '赶在天黑前下山，把晚风和星光装进口袋。',
        '穿过暮色与树影，平安归途就是最好的终点。',
        '日落收起山影，你收起今天的里程。',
        '伴着余晖收队，今天也走得很稳。'
      ];
      var poolGen = [
        '又完成了一次出发，山风记得你的脚步。',
        '离开喧嚣几小时，把节奏还给山林。',
        '不必追赶海拔，走进山里本身就是答案。',
        '记录下这一程山野，下次继续向高处走。'
      ];
      var pool = gainVal >= 500 ? poolClimb : (distKmVal >= 10 ? poolLong : (gh >= 17 ? poolEve : poolGen));
      return pool[Math.floor(Math.random() * pool.length)];
    }
    var quote = pickFinishSlogan(distKm, gain, new Date());
    if ($('celQuote')) $('celQuote').textContent = quote;

    if ($('celDist')) $('celDist').textContent = Geo.fmtKm(st.dist);
    if ($('celTime')) $('celTime').textContent = Geo.fmtDur(st.dur);
    if ($('celGain')) $('celGain').textContent = '+' + gain + 'm';
    var avgP = st.dist > 10 && st.dur > 0 ? fmtPace((st.dur / 1000) / (st.dist / 1000)) : '—';
    if ($('celPace')) $('celPace').textContent = avgP;

    var cv = $('celCanvas');
    if (cv) {
      var ctx = cv.getContext('2d'), W = cv.width, H = cv.height;
      ctx.clearRect(0, 0, W, H);
      var pts = (t.points || []).filter(function (p) { return !p.gap && p.la != null; });
      if (pts.length >= 2) {
        var minLa = 1e9, maxLa = -1e9, minLo = 1e9, maxLo = -1e9;
        pts.forEach(function (p) {
          if (p.la < minLa) minLa = p.la; if (p.la > maxLa) maxLa = p.la;
          if (p.lo < minLo) minLo = p.lo; if (p.lo > maxLo) maxLo = p.lo;
        });
        var cosL = Math.cos((minLa + maxLa) / 2 * Math.PI / 180);
        var sw = Math.max((maxLo - minLo) * cosL, 1e-5), sh = Math.max(maxLa - minLa, 1e-5);
        var sc = Math.min((W - 64) / sw, (H - 44) / sh);
        var ox = (W - sw * sc) / 2, oy = (H - sh * sc) / 2;
        function px(p) { return [ox + (p.lo - minLo) * cosL * sc, oy + (maxLa - p.la) * sc]; }
        ctx.lineCap = 'round'; ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(48,209,88,0.28)'; ctx.lineWidth = 10;
        ctx.beginPath(); pts.forEach(function (p, i) { var xy = px(p); if (i === 0) ctx.moveTo(xy[0], xy[1]); else ctx.lineTo(xy[0], xy[1]); }); ctx.stroke();
        ctx.strokeStyle = '#30d158'; ctx.lineWidth = 4;
        ctx.beginPath(); pts.forEach(function (p, i) { var xy = px(p); if (i === 0) ctx.moveTo(xy[0], xy[1]); else ctx.lineTo(xy[0], xy[1]); }); ctx.stroke();
        var s0 = px(pts[0]), e0 = px(pts[pts.length - 1]);
        ctx.fillStyle = '#30d158'; ctx.beginPath(); ctx.arc(s0[0], s0[1], 6, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = '#ff594d'; ctx.beginPath(); ctx.arc(e0[0], e0[1], 6, 0, Math.PI * 2); ctx.fill();
      }
    }

    $('celebrateModal').classList.add('on');
    if ($('celShare')) $('celShare').onclick = function () { $('celebrateModal').classList.remove('on'); shareCard(t); };
    if ($('celDetail')) $('celDetail').onclick = function () { $('celebrateModal').classList.remove('on'); renderTrackDetail(t); };
    if ($('celClose')) $('celClose').onclick = function () { $('celebrateModal').classList.remove('on'); };
  }

  // 异步瓦片缓存池（避免分享图工坊卡顿与重复下载）
  var SHARE_TILE_CACHE = {};
  var SHARE_TILE_PENDING = {};
  window.__onTileUri = function (reqId, uri) {
    var cbs = SHARE_TILE_PENDING[reqId];
    delete SHARE_TILE_PENDING[reqId];
    if (cbs) cbs.forEach(function (fn) { fn(uri || ''); });
  };
  function fetchTileImageAsync(url) {
    if (SHARE_TILE_CACHE[url] !== undefined) return Promise.resolve(SHARE_TILE_CACHE[url]);
    return new Promise(function (resolve) {
      function decode(uri) {
        if (!uri) { SHARE_TILE_CACHE[url] = null; resolve(null); return; }
        var im = new Image();
        im.onload = function () { SHARE_TILE_CACHE[url] = im; resolve(im); };
        im.onerror = function () { SHARE_TILE_CACHE[url] = null; resolve(null); };
        im.src = uri;
      }
      if (NATIVE && typeof N.fetchTileAsync === 'function') {
        var id = 'tl_' + Math.random().toString(36).slice(2, 10);
        SHARE_TILE_PENDING[id] = [decode];
        N.fetchTileAsync(id, url);
        setTimeout(function () {
          if (SHARE_TILE_PENDING[id]) { delete SHARE_TILE_PENDING[id]; resolve(null); }
        }, 6500);
      } else if (NATIVE && typeof N.fetchTileDataUri === 'function') {
        setTimeout(function () { decode(N.fetchTileDataUri(url)); }, 0);
      } else {
        resolve(null);
      }
    });
  }

  function shareCard(t) {
    var st = trackStats(t);
    var pts = t.points.filter(function (p) { return !p.gap && p.la != null; });
    if (pts.length < 2) { toast('轨迹太短，做不了分享图'); return; }

    var hrs = pts.filter(function (p) { return p.hr != null && p.hr > 0; }).map(function (p) { return p.hr; });
    var avgHr = hrs.length ? Math.round(hrs.reduce(function (a, b) { return a + b; }, 0) / hrs.length) : null;
    var avgPace = st.dist > 10 && st.dur > 0 ? fmtPace((st.dur / 1000) / (st.dist / 1000)) : '—';
    var avgSpd = st.dur > 0 ? ((st.dist / 1000) / (st.dur / 3600000)).toFixed(1) + ' km/h' : '—';
    var hikePhotos = (typeof photosOfTrack === 'function') ? photosOfTrack(t) : [];
    var savedWm = '';
    try { savedWm = localStorage.getItem('share_custom_wm') || ''; } catch (e) {}

    var ALL_METRICS = [
      { id: 'dist', label: '里程', val: Geo.fmtKm(st.dist) + ' km', hero: true },
      { id: 'dur', label: '用时', val: Geo.fmtDur(st.dur) },
      { id: 'pace', label: '平均配速', val: avgPace },
      { id: 'spd', label: '平均速度', val: avgSpd },
      { id: 'gain', label: '累计爬升', val: st.gain > 0 ? ('+' + Math.round(st.gain) + 'm') : '—' },
      { id: 'loss', label: '累计下降', val: st.loss > 0 ? ('-' + Math.round(st.loss) + 'm') : '—' },
      { id: 'hi', label: '最高海拔', val: st.hi != null ? (Math.round(st.hi) + 'm') : '—' },
      { id: 'lo', label: '最低海拔', val: st.lo != null ? (Math.round(st.lo) + 'm') : '—' }
    ];
    if (avgHr != null) ALL_METRICS.push({ id: 'hr', label: '平均心率', val: avgHr + ' bpm' });

    var photoPool = hikePhotos.map(function (ph) {
      return { id: String(ph.id), src: ph.thumb || ph.data };
    });
    var galSeq = 0;

    var opt = {
      tab: 'bg',           // bg (1.底图) | layout (2.版式) | content (3.内容)
      tpl: 'classic',      // classic | magazine | frame | card | receipt | pills | stack | sidebar | ticket
      bg: 'map',           // map | contour | photo | dark | light | transparent
      contourTheme: 'cDark', // cDark | cPaper | cForest
      mapSrc: BASE[S.src] ? S.src : 'sat',
      ratio: '3:4',        // 3:4 | 1:1 | 9:16
      showTrack: true,
      showTitle: true,
      showDate: true,
      showEle: true,
      showBrand: true,
      showCustomWm: !!savedWm,
      customWm: savedWm,
      metrics: { dist: true, dur: true, pace: true, gain: true, hi: true, spd: false, loss: false, lo: false, hr: false },
      lineStyle: 'green',  // green | orange | blue | white | ele | custom
      customLineColor: '#ff6b2b',
      ink: 'auto',         // auto | white | black | orange
      editLayer: 'track',  // track | sticker | photo
      zoom: 1.0,           // track/map layer zoom 0.5 .. 2.0
      panX: 0,
      panY: 0,
      stZoom: 1.0,         // sticker/text overlay zoom 0.55 .. 1.8
      stPanX: 0,
      stPanY: 0,
      phZoom: 1.0,         // photo background zoom 0.8 .. 2.5
      phPanX: 0,
      phPanY: 0,
      phRot: 0,
      photoImg: null,
      photoSrcId: null
    };
    var renderSeq = 0;
    function escAttr(s) { return String(s || "").replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;"); }

    function getDims(scale) {
      var s = scale || 1;
      if (opt.ratio === '1:1') return [Math.round(1080 * s), Math.round(1080 * s)];
      if (opt.ratio === '9:16') return [Math.round(1080 * s), Math.round(1920 * s)];
      return [Math.round(1080 * s), Math.round(1440 * s)];
    }

    function drawLogo(ctx, x, y, fg, dim, sc, centered) {
      ctx.save();
      var iconW = 32 * sc, iconH = 31 * sc;
      var totalW = 166 * sc;
      var ox = centered ? (x - totalW / 2) : x;
      ctx.translate(ox, y);
      // Offscreen emblem compositing so trail cutout transparently reveals map/photo behind it
      var oc = document.createElement('canvas');
      var oSize = Math.max(48, Math.ceil(64 * sc));
      oc.width = oSize; oc.height = oSize;
      var octx = oc.getContext('2d');
      var s0 = oSize / 312;
      octx.save();
      octx.translate(-104 * s0, -90 * s0);
      octx.scale(s0, s0);
      octx.fillStyle = fg;
      octx.beginPath();
      octx.moveTo(232, 96); octx.lineTo(286, 204); octx.lineTo(304, 200);
      octx.lineTo(374, 316); octx.lineTo(408, 396); octx.lineTo(106, 396); octx.closePath();
      octx.fill();
      octx.globalCompositeOperation = 'destination-out';
      octx.strokeStyle = '#000'; octx.lineWidth = 24; octx.lineCap = 'round'; octx.lineJoin = 'miter';
      octx.beginPath();
      octx.moveTo(178, 402); octx.lineTo(362, 318); octx.lineTo(164, 258); octx.lineTo(312, 186);
      octx.stroke();
      octx.restore();
      // Exact flush left-edge (0) and flush baseline (31*sc) alignment with 山脊 RIDGE
      ctx.drawImage(oc, 0, 31 * sc - iconH, iconW, iconH);
      ctx.fillStyle = fg; ctx.font = '700 ' + Math.round(31 * sc) + 'px system-ui, sans-serif';
      ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
      ctx.fillText('山脊', 42 * sc, 30 * sc);
      ctx.fillStyle = dim; ctx.font = '600 ' + Math.round(14.5 * sc) + 'px system-ui, sans-serif';
      ctx.fillText('RIDGE', 112 * sc, 29 * sc);
      ctx.restore();
    }

    function drawCustomWm(ctx, x, y, fg, dim, u, align) {
      var txt = (opt.customWm || '').trim();
      if (!opt.showCustomWm || !txt) return;
      ctx.save();
      ctx.textAlign = align || 'right';
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = fg;
      ctx.globalAlpha = 0.88;
      ctx.font = '600 ' + Math.round(24 * u) + 'px system-ui, sans-serif';
      ctx.fillText(txt.slice(0, 24), x, y);
      ctx.restore();
    }

    function roundRectPath(ctx, x, y, w, h, r) {
      ctx.beginPath();
      ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
      ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
      ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
      ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y);
      ctx.closePath();
    }

    function elevCol(t) {
      var x = Math.max(0, Math.min(1, t || 0));
      var r, g, b;
      if (x < 0.5) {
        var k = x * 2;
        r = Math.round(34 + (250 - 34) * k);
        g = Math.round(197 + (204 - 197) * k);
        b = Math.round(94 + (21 - 94) * k);
      } else {
        var k2 = (x - 0.5) * 2;
        r = Math.round(250 + (239 - 250) * k2);
        g = Math.round(204 + (68 - 204) * k2);
        b = Math.round(21 + (68 - 21) * k2);
      }
      return 'rgb(' + r + ',' + g + ',' + b + ')';
    }

    function renderToCanvas(targetCv, scale, cacheOnly) {
      var seq = ++renderSeq;
      var dims = getDims(scale);
      var W = dims[0], H = dims[1], u = W / 1080;
      targetCv.width = W; targetCv.height = H;
      var ctx = targetCv.getContext('2d');
      ctx.clearRect(0, 0, W, H);

      var tpl = opt.tpl;
      var isFrame = (tpl === 'frame');
      var isMag = (tpl === 'magazine');
      var isCard = (tpl === 'card');
      var isLightBg = (opt.bg === 'light') || (opt.bg === 'contour' && opt.contourTheme === 'cPaper') || (opt.bg === 'transparent' && opt.ink === 'black');
      var fg = opt.ink === 'white' ? '#ffffff' : opt.ink === 'black' ? '#181d1f' : opt.ink === 'orange' ? '#ff6b2b' : (isLightBg ? '#181d1f' : '#ffffff');
      var dim = opt.ink === 'black' || (opt.ink === 'auto' && isLightBg) ? 'rgba(24,29,31,0.58)' : 'rgba(255,255,255,0.72)';
      var lineCol = opt.lineStyle === 'custom' ? (opt.customLineColor || '#ff6b2b') : opt.lineStyle === 'orange' ? '#f97316' : opt.lineStyle === 'blue' ? '#38bdf8' : opt.lineStyle === 'white' ? '#ffffff' : '#4ade80';
      if (opt.lineStyle === 'white' && isLightBg) lineCol = '#181d1f';

      var selMetrics = ALL_METRICS.filter(function (m) { return !!opt.metrics[m.id]; });
      var showHeroDist = !!opt.metrics.dist;
      var subMetrics = selMetrics.filter(function (m) { return m.id !== 'dist'; });

      var minLa = 90, maxLa = -90, minLo = 180, maxLo = -180;
      pts.forEach(function (p) {
        if (p.la < minLa) minLa = p.la; if (p.la > maxLa) maxLa = p.la;
        if (p.lo < minLo) minLo = p.lo; if (p.lo > maxLo) maxLo = p.lo;
      });
      var cLa = (minLa + maxLa) / 2, cLo = (minLo + maxLo) / 2;
      var bObj = BASE[opt.mapSrc] || BASE.sat;
      var useGcj = opt.bg === 'map' && !!bObj.gcj;

      function toMerc(la, lo) {
        var ll = useGcj ? Geo.wgs2gcj(la, lo) : [la, lo];
        var s = Math.sin(ll[0] * Math.PI / 180);
        return [(ll[1] + 180) / 360, 0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)];
      }
      var mc0 = toMerc(cLa, cLo), mMin = toMerc(maxLa, minLo), mMax = toMerc(minLa, maxLo);
      var spanX = Math.max(1e-7, Math.abs(mMax[0] - mMin[0]));
      var spanY = Math.max(1e-7, Math.abs(mMax[1] - mMin[1]));

      var padF = isFrame ? 44 * u : 0;
      var vpX = padF, vpY = padF, vpW = W - padF * 2, vpH = isFrame ? (H - padF * 2 - 210 * u) : H;
      var safeTop = isFrame ? vpY + 34 * u : (tpl === 'receipt' || tpl === 'pills' || tpl === 'stack' || tpl === 'ticket' ? H * 0.08 : H * 0.14);
      var safeBot = isFrame ? vpY + vpH - 34 * u : (
        tpl === 'stack' || tpl === 'ticket' ? H * 0.90 :
        tpl === 'pills' ? H * 0.56 :
        tpl === 'receipt' ? H * 0.58 :
        tpl === 'sidebar' ? H * 0.88 :
        H * 0.67 - (opt.showEle && (tpl === 'classic' || tpl === 'magazine' || tpl === 'card') ? H * 0.10 : 0)
      );
      var availW = (isFrame ? vpW : W) * (tpl === 'sidebar' ? 0.66 : 0.72);
      var availH = Math.max(120 * u, (safeBot - safeTop) * 0.82);

      var exactScale = Math.min(availW / spanX, availH / spanY) * opt.zoom;
      var worldPx = Math.max(256, exactScale);
      var tileZ = Math.max(5, Math.min(bObj.max || 18, Math.round(Math.log2(worldPx / (256 * u)))));
      var nTiles = Math.pow(2, tileZ);
      var tileDrawPx = worldPx / nTiles;
      var mCx = mc0[0] * worldPx, mCy = mc0[1] * worldPx;
      var trkCx = (isFrame ? (vpX + vpW / 2) : (tpl === 'sidebar' ? W * 0.43 : W / 2)) + opt.panX * u;
      var trkCy = ((safeTop + safeBot) / 2) + opt.panY * u;

      function projPt(la, lo) {
        var m = toMerc(la, lo);
        return [trkCx + (m[0] * worldPx - mCx), trkCy + (m[1] * worldPx - mCy)];
      }

      function drawForeground() {
        var hasTopBlock = opt.showBrand || opt.showTitle || opt.showDate || (opt.showCustomWm && !!(opt.customWm || '').trim());
        var hasBotStats = showHeroDist || subMetrics.length > 0;
        // Smooth atmospheric scrim for classic/magazine/receipt/sidebar on map/photo
        if (!isFrame && !isCard && (opt.bg === 'map' || opt.bg === 'photo')) {
          if (hasTopBlock && tpl !== 'pills' && tpl !== 'ticket') {
            var gt = ctx.createLinearGradient(0, 0, 0, H * 0.24);
            gt.addColorStop(0, 'rgba(0,0,0,0.44)'); gt.addColorStop(1, 'rgba(0,0,0,0)');
            ctx.fillStyle = gt; ctx.fillRect(0, 0, W, H * 0.24);
          }
          if ((hasBotStats || opt.showEle) && (tpl === 'classic' || tpl === 'magazine' || tpl === 'receipt')) {
            var gb = ctx.createLinearGradient(0, H * 0.44, 0, H);
            gb.addColorStop(0, 'rgba(0,0,0,0)');
            gb.addColorStop(0.50, 'rgba(0,0,0,0.34)');
            gb.addColorStop(1, 'rgba(0,0,0,0.72)');
            ctx.fillStyle = gb; ctx.fillRect(0, H * 0.44, W, H * 0.56);
          }
          if (tpl === 'sidebar' && selMetrics.length) {
            var gr = ctx.createLinearGradient(W - 230 * u, 0, W, 0);
            gr.addColorStop(0, 'rgba(0,0,0,0)');
            gr.addColorStop(0.55, 'rgba(0,0,0,0.28)');
            gr.addColorStop(1, 'rgba(0,0,0,0.58)');
            ctx.fillStyle = gr; ctx.fillRect(W - 230 * u, 0, 230 * u, H);
          }
        }

        // Date formatting
        var dtObj = t.t0 ? new Date(t.t0) : null;
        var dtStr = dtObj ? (dtObj.getFullYear() + '.' + String(dtObj.getMonth() + 1).padStart(2, '0') + '.' + String(dtObj.getDate()).padStart(2, '0') + '  ' + String(dtObj.getHours()).padStart(2, '0') + ':' + String(dtObj.getMinutes()).padStart(2, '0')) : '';
        var weekCN = dtObj ? ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'][dtObj.getDay()] : '户外徒步';
        var dateCN = dtObj ? ((dtObj.getMonth() + 1) + '月' + dtObj.getDate() + '日') : '';

        // Draw track line if opt.showTrack is ON (and not pure ticket)
        if (opt.showTrack && tpl !== 'ticket') {
          ctx.save();
          if (isFrame) { roundRectPath(ctx, vpX, vpY, vpW, vpH, 16 * u); ctx.clip(); }
          ctx.lineCap = 'round'; ctx.lineJoin = 'round';
          if (opt.bg !== 'light' && opt.bg !== 'transparent') {
            ctx.beginPath();
            pts.forEach(function (p, i) { var xy = projPt(p.la, p.lo); if (i === 0) ctx.moveTo(xy[0], xy[1]); else ctx.lineTo(xy[0], xy[1]); });
            ctx.strokeStyle = 'rgba(0,0,0,0.42)'; ctx.lineWidth = 15 * u; ctx.stroke();
          }
          if (opt.lineStyle === 'ele' && st.hi != null && st.lo != null && st.hi > st.lo) {
            for (var i = 1; i < pts.length; i++) {
              var a = projPt(pts[i - 1].la, pts[i - 1].lo), b = projPt(pts[i].la, pts[i].lo);
              var al = pts[i].al != null ? pts[i].al : st.lo;
              ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]);
              ctx.strokeStyle = elevCol((al - st.lo) / (st.hi - st.lo)); ctx.lineWidth = 9.5 * u; ctx.stroke();
            }
          } else {
            ctx.beginPath();
            pts.forEach(function (p, i) { var xy = projPt(p.la, p.lo); if (i === 0) ctx.moveTo(xy[0], xy[1]); else ctx.lineTo(xy[0], xy[1]); });
            ctx.strokeStyle = lineCol; ctx.lineWidth = 9.5 * u; ctx.stroke();
          }
          var p0 = projPt(pts[0].la, pts[0].lo), p1 = projPt(pts[pts.length - 1].la, pts[pts.length - 1].lo);
          ctx.fillStyle = '#22c55e'; ctx.beginPath(); ctx.arc(p0[0], p0[1], 11 * u, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3 * u; ctx.stroke();
          ctx.fillStyle = '#ef4444'; ctx.beginPath(); ctx.arc(p1[0], p1[1], 11 * u, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3 * u; ctx.stroke();
          ctx.restore();
        }

        function drawEleCurve(x, y, w, h) {
          var als = pts.filter(function (p) { return p.al != null; }).map(function (p) { return p.al; });
          if (als.length < 2) return;
          var mn = Math.min.apply(null, als), mx = Math.max.apply(null, als), sp = Math.max(1, mx - mn);
          ctx.save();
          ctx.beginPath();
          als.forEach(function (a, i) {
            var px = x + (i / (als.length - 1)) * w;
            var py = y + h - ((a - mn) / sp) * (h - 10 * u) - 4 * u;
            if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
          });
          ctx.strokeStyle = lineCol; ctx.lineWidth = 4 * u; ctx.stroke();
          ctx.lineTo(x + w, y + h); ctx.lineTo(x, y + h); ctx.closePath();
          var ge = ctx.createLinearGradient(0, y, 0, y + h);
          ge.addColorStop(0, opt.lineStyle === 'orange' ? 'rgba(249,115,22,0.34)' : opt.lineStyle === 'blue' ? 'rgba(56,189,248,0.34)' : 'rgba(74,222,128,0.34)');
          ge.addColorStop(1, 'rgba(74,222,128,0.0)');
          ctx.fillStyle = ge; ctx.fill();
          ctx.restore();
        }

        function drawMetricGrid(list, x, y, w, centered, colFg, colDim) {
          if (!list.length) return;
          var cols = Math.min(4, list.length);
          var cellW = w / cols;
          var rowH = 86 * u;
          list.forEach(function (it, idx) {
            var r = Math.floor(idx / cols), c = idx % cols;
            var cx = x + c * cellW + (centered ? cellW / 2 : 0);
            var cy = y + r * rowH;
            ctx.textAlign = centered ? 'center' : 'left';
            ctx.fillStyle = colDim; ctx.font = '500 ' + Math.round(21 * u) + 'px system-ui, sans-serif';
            ctx.fillText(it.label, cx, cy);
            ctx.fillStyle = colFg; ctx.font = '700 ' + Math.round(35 * u) + 'px system-ui, sans-serif';
            ctx.fillText(it.val, cx, cy + 44 * u);
          });
          ctx.textAlign = 'left';
        }

        // ---- STICKER / OVERLAY LAYER (independent pan & zoom) ----
        ctx.save();
        if (opt.stPanX || opt.stPanY || opt.stZoom !== 1.0) {
          ctx.translate(W / 2 + opt.stPanX * u, H / 2 + opt.stPanY * u);
          ctx.scale(opt.stZoom, opt.stZoom);
          ctx.translate(-W / 2, -H / 2);
        }

        // ---- STRAVA TEMPLATE A: 徒步小票 (Dotted Leader Receipt) ----
        if (tpl === 'receipt') {
          var rx = 74 * u, rw = W - 148 * u;
          var rowsL = selMetrics.length ? selMetrics : ALL_METRICS.slice(0, 5);
          var lineH = 48 * u;
          var hasTopWm = opt.showBrand || (opt.showCustomWm && !!(opt.customWm || '').trim());
          var blockH = rowsL.length * lineH + (hasTopWm ? 76 * u : 0) + (opt.showTitle ? 48 * u : 0);
          var ry = H - 72 * u - blockH;
          if (hasTopWm) {
            if (opt.showBrand) drawLogo(ctx, rx, ry, fg, dim, 1.05 * u, false);
            drawCustomWm(ctx, rx + rw, ry + 30 * u, fg, dim, u, 'right');
            ry += 68 * u;
          }
          if (opt.showTitle) {
            ctx.fillStyle = fg; ctx.font = '700 ' + Math.round(32 * u) + 'px system-ui, sans-serif';
            ctx.fillText((t.name || '山脊轨迹').slice(0, 18), rx, ry + 18 * u);
            ry += 44 * u;
          }
          ctx.font = '500 ' + Math.round(24 * u) + 'px system-ui, sans-serif';
          rowsL.forEach(function (m, idx) {
            var y = ry + idx * lineH + 20 * u;
            ctx.fillStyle = dim; ctx.textAlign = 'left'; ctx.fillText(m.label, rx, y);
            ctx.fillStyle = fg; ctx.textAlign = 'right'; ctx.fillText(m.val, rx + rw, y);
            var lw = ctx.measureText(m.label).width, vw = ctx.measureText(m.val).width;
            ctx.save();
            ctx.strokeStyle = dim; ctx.lineWidth = 2 * u; ctx.setLineDash([2 * u, 9 * u]);
            ctx.beginPath(); ctx.moveTo(rx + lw + 16 * u, y - 5 * u); ctx.lineTo(rx + rw - vw - 16 * u, y - 5 * u); ctx.stroke();
            ctx.restore();
          });
          ctx.textAlign = 'left';
          ctx.restore();
          return;
        }

        // ---- STRAVA TEMPLATE B: 胶囊标签堆叠 (Stacked Outline Pill Badges) ----
        if (tpl === 'pills') {
          var badges = [];
          if (opt.showBrand) badges.push({ txt: '山脊 RIDGE', bold: true });
          if (opt.showCustomWm && (opt.customWm || '').trim()) badges.push({ txt: opt.customWm.trim().slice(0, 18) });
          if (opt.showDate) badges.push({ txt: dateCN });
          if (opt.showTitle) badges.push({ txt: (t.name || '山脊').slice(0, 12) });
          selMetrics.forEach(function (m) { badges.push({ txt: m.label + ' ' + m.val }); });
          var pillH = 60 * u, gapX = 12 * u, gapY = 12 * u, maxW = W - 140 * u;
          var linesP = [[]], curW = 0;
          badges.forEach(function (b) {
            ctx.font = (b.bold ? '800 ' : '600 ') + Math.round(27 * u) + 'px system-ui, sans-serif';
            var bw = ctx.measureText(b.txt).width + 48 * u;
            if (curW + bw > maxW && linesP[linesP.length - 1].length) { linesP.push([]); curW = 0; }
            linesP[linesP.length - 1].push({ txt: b.txt, bold: b.bold, w: bw });
            curW += bw + gapX;
          });
          var totalPH = linesP.length * (pillH + gapY);
          var startY = (opt.showTrack ? H * 0.54 : (H - totalPH) / 2);
          linesP.forEach(function (ln, li) {
            var lw = ln.reduce(function (s, x) { return s + x.w; }, 0) + (ln.length - 1) * gapX;
            var px = (W - lw) / 2, py = startY + li * (pillH + gapY);
            ln.forEach(function (b) {
              ctx.save();
              roundRectPath(ctx, px, py, b.w, pillH, pillH / 2);
              ctx.fillStyle = isLightBg ? 'rgba(255,255,255,0.22)' : 'rgba(0,0,0,0.26)';
              ctx.fill();
              ctx.strokeStyle = fg; ctx.lineWidth = 2.6 * u; ctx.stroke();
              ctx.fillStyle = fg;
              ctx.font = (b.bold ? '800 ' : '600 ') + Math.round(27 * u) + 'px system-ui, sans-serif';
              ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
              ctx.fillText(b.txt, px + b.w / 2, py + pillH / 2 + 1 * u);
              ctx.restore();
              px += b.w + gapX;
            });
          });
          ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
          ctx.restore();
          return;
        }

        // ---- STRAVA TEMPLATE C: 极简竖排 (Centered Vertical Big Stack) ----
        if (tpl === 'stack') {
          var itemsS = selMetrics.slice(0, 6);
          var stepY = Math.min(132 * u, (H * 0.62) / Math.max(1, itemsS.length));
          var totalSH = itemsS.length * stepY + (opt.showBrand ? 86 * u : 0) + (opt.showCustomWm && (opt.customWm || '').trim() ? 42 * u : 0);
          var sy = Math.max(90 * u, (H - totalSH) / 2);
          if (opt.showBrand) { drawLogo(ctx, W / 2, sy, fg, dim, 1.05 * u, true); sy += 92 * u; }
          ctx.textAlign = 'center';
          itemsS.forEach(function (m, idx) {
            var y = sy + idx * stepY;
            ctx.fillStyle = dim; ctx.font = '500 ' + Math.round(26 * u) + 'px system-ui, sans-serif';
            ctx.fillText(m.label, W / 2, y);
            ctx.fillStyle = fg; ctx.font = '800 ' + Math.round(62 * u) + 'px system-ui, sans-serif';
            ctx.fillText(m.val, W / 2, y + 58 * u);
          });
          drawCustomWm(ctx, W / 2, sy + itemsS.length * stepY + 28 * u, fg, dim, u, 'center');
          ctx.textAlign = 'left';
          ctx.restore();
          return;
        }

        // ---- STRAVA TEMPLATE D: 杂志侧边栏 (90° Rotated Right Edge Ticker, bold + scrim) ----
        if (tpl === 'sidebar') {
          var sTopY = 92 * u;
          if (opt.showBrand) { drawLogo(ctx, 72 * u, sTopY, fg, dim, 1.05 * u, false); sTopY += 82 * u; }
          if (opt.showTitle) {
            ctx.fillStyle = fg; ctx.font = '800 ' + Math.round(36 * u) + 'px system-ui, sans-serif';
            ctx.fillText((t.name || '山脊轨迹').slice(0, 14), 72 * u, sTopY);
            sTopY += 40 * u;
          }
          drawCustomWm(ctx, 72 * u, sTopY, fg, dim, u, 'left');
          var sideList = selMetrics.slice(0, 6);
          ctx.save();
          ctx.translate(W - 84 * u, H / 2);
          ctx.rotate(-Math.PI / 2);
          if (opt.bg === 'map' || opt.bg === 'photo') {
            ctx.shadowColor = 'rgba(0,0,0,0.45)'; ctx.shadowBlur = 8 * u;
          }
          var totalLen = H * 0.72;
          var cols = Math.ceil(sideList.length / 2);
          var segW = totalLen / Math.max(1, cols);
          sideList.forEach(function (m, idx) {
            var col = Math.floor(idx / 2), row = idx % 2;
            var xx = -totalLen / 2 + col * segW + segW * 0.14;
            var yy = row === 0 ? -26 * u : 26 * u;
            ctx.fillStyle = dim; ctx.font = '600 ' + Math.round(23 * u) + 'px system-ui, sans-serif';
            ctx.fillText(m.label, xx, yy);
            ctx.fillStyle = fg; ctx.font = '800 ' + Math.round(29 * u) + 'px system-ui, sans-serif';
            ctx.fillText(m.val, xx + 112 * u, yy);
          });
          ctx.restore();
          ctx.restore();
          return;
        }

        // ---- STRAVA TEMPLATE E: 锯齿票根 (Serrated Receipt Stamp) ----
        if (tpl === 'ticket') {
          var tw = 460 * u, th = 560 * u, tx = (W - tw) / 2, ty = (H - th) / 2;
          ctx.save();
          ctx.beginPath();
          ctx.moveTo(tx, ty); ctx.lineTo(tx + tw, ty); ctx.lineTo(tx + tw, ty + th - 18 * u);
          var teeth = 14, twStep = tw / teeth;
          for (var ti = teeth; ti >= 0; ti--) {
            var px = tx + ti * twStep;
            var py = (ti % 2 === 0) ? (ty + th - 18 * u) : (ty + th);
            ctx.lineTo(px, py);
          }
          ctx.closePath();
          ctx.fillStyle = isLightBg ? 'rgba(255,255,255,0.22)' : 'rgba(14,18,20,0.42)';
          ctx.fill();
          ctx.strokeStyle = fg; ctx.lineWidth = 3 * u; ctx.stroke();

          if (opt.showBrand) drawLogo(ctx, W / 2, ty + 52 * u, fg, dim, 1.0 * u, true);
          ctx.save();
          ctx.translate(W / 2 - 58 * u, ty + 148 * u);
          ctx.scale(2.7 * u, 2.7 * u);
          ctx.strokeStyle = lineCol; ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
          ctx.beginPath();
          ctx.moveTo(0, 32); ctx.lineTo(14, 10); ctx.lineTo(21, 20); ctx.lineTo(27, 13); ctx.lineTo(42, 32); ctx.closePath();
          ctx.stroke();
          ctx.restore();

          ctx.textAlign = 'center';
          ctx.fillStyle = fg; ctx.font = '800 ' + Math.round(52 * u) + 'px system-ui, sans-serif';
          ctx.fillText(showHeroDist ? (Geo.fmtKm(st.dist) + ' km') : weekCN, W / 2, ty + 340 * u);
          ctx.fillStyle = fg; ctx.font = '700 ' + Math.round(34 * u) + 'px system-ui, sans-serif';
          ctx.fillText(showHeroDist ? weekCN : (t.name || '').slice(0, 10), W / 2, ty + 402 * u);
          ctx.fillStyle = dim; ctx.font = '500 ' + Math.round(24 * u) + 'px system-ui, sans-serif';
          ctx.fillText(dateCN + (st.gain > 0 ? (' · +' + Math.round(st.gain) + 'm') : ''), W / 2, ty + 448 * u);
          drawCustomWm(ctx, W / 2, ty + 498 * u, fg, dim, u, 'center');
          ctx.restore();
          ctx.textAlign = 'left';
          ctx.restore();
          return;
        }

        // ---- EXISTING TEMPLATE: LEICA GALLERY FRAME ----
        if (isFrame) {
          var fFg = opt.bg === 'dark' ? '#f4f6f5' : '#181d1f';
          var fDim = opt.bg === 'dark' ? 'rgba(244,246,245,0.58)' : 'rgba(24,29,31,0.54)';
          var fy = vpY + vpH + 44 * u;
          if (opt.showBrand) drawLogo(ctx, padF, fy - 24 * u, fFg, fDim, 0.85 * u, false);
          if (opt.showTitle) {
            ctx.fillStyle = fFg; ctx.font = '700 ' + Math.round(34 * u) + 'px system-ui, sans-serif';
            ctx.fillText((t.name || '山脊轨迹').slice(0, 14), padF, fy + (opt.showBrand ? 44 * u : 14 * u));
          }
          if (opt.showDate && dtStr) {
            ctx.fillStyle = fDim; ctx.font = '500 ' + Math.round(20 * u) + 'px system-ui, sans-serif';
            ctx.fillText(dtStr, padF, fy + (opt.showBrand ? 76 * u : 46 * u));
          }
          ctx.textAlign = 'right';
          if (showHeroDist) {
            ctx.fillStyle = fFg; ctx.font = '800 ' + Math.round(62 * u) + 'px system-ui, sans-serif';
            ctx.fillText(Geo.fmtKm(st.dist) + ' km', W - padF, fy + 26 * u);
          }
          var rightSub = subMetrics.slice(0, 3).map(function (m) { return m.label + ' ' + m.val; }).join('  ·  ');
          if (rightSub) {
            ctx.fillStyle = fDim; ctx.font = '500 ' + Math.round(21 * u) + 'px system-ui, sans-serif';
            ctx.fillText(rightSub, W - padF, fy + 66 * u);
          }
          drawCustomWm(ctx, W - padF, fy + 98 * u, fFg, fDim, u * 0.9, 'right');
          ctx.textAlign = 'left';
          if (opt.showEle) drawEleCurve(padF, H - 72 * u, vpW, 44 * u);
          ctx.restore();
          return;
        }

        // ---- EXISTING TEMPLATES: CLASSIC / MAGAZINE / FLOATING CARD ----
        var curY = 56 * u;
        if (opt.showBrand) { drawLogo(ctx, isMag ? W / 2 : 64 * u, curY, fg, dim, u, isMag); curY += 66 * u; }
        if (!isMag) drawCustomWm(ctx, W - 64 * u, 86 * u, fg, dim, u, 'right');
        ctx.textAlign = isMag ? 'center' : 'left';
        if (opt.showTitle) {
          ctx.fillStyle = fg; ctx.font = '700 ' + Math.round(44 * u) + 'px system-ui, sans-serif';
          ctx.fillText((t.name || '山脊轨迹').slice(0, 18), isMag ? W / 2 : 64 * u, curY + 26 * u);
          curY += 44 * u;
        }
        if (opt.showDate && dtStr) {
          ctx.fillStyle = dim; ctx.font = '500 ' + Math.round(23 * u) + 'px system-ui, sans-serif';
          ctx.fillText(dtStr, isMag ? W / 2 : 64 * u, curY + 18 * u);
          curY += 34 * u;
        }
        if (isMag) drawCustomWm(ctx, W / 2, curY + 14 * u, fg, dim, u, 'center');
        ctx.textAlign = 'left';

        var subRows = Math.ceil(subMetrics.length / Math.min(4, Math.max(1, subMetrics.length)));
        var statsH = (showHeroDist ? 102 * u : 0) + (subMetrics.length ? subRows * 86 * u : 0);
        var eleH = opt.showEle ? 84 * u : 0;
        var gapEle = (opt.showEle && hasBotStats) ? 36 * u : 0;
        var totalBotH = statsH + eleH + gapEle;

        if (isCard && (hasBotStats || opt.showEle)) {
          var cPad = 42 * u, cX = 48 * u, cW = W - 96 * u;
          var cH = totalBotH + cPad * 1.55;
          var cY = H - cH - 48 * u;
          ctx.save();
          roundRectPath(ctx, cX, cY, cW, cH, 28 * u);
          ctx.fillStyle = isLightBg ? 'rgba(255,255,255,0.90)' : 'rgba(20,25,28,0.84)';
          ctx.fill();
          ctx.strokeStyle = isLightBg ? 'rgba(20,28,32,0.10)' : 'rgba(255,255,255,0.14)';
          ctx.lineWidth = 2 * u; ctx.stroke();
          ctx.restore();

          var iy = cY + cPad * 0.75;
          if (opt.showEle) { drawEleCurve(cX + 36 * u, iy, cW - 72 * u, eleH); iy += eleH + gapEle; }
          if (showHeroDist) {
            ctx.fillStyle = fg; ctx.font = '800 ' + Math.round(78 * u) + 'px system-ui, sans-serif';
            ctx.fillText(Geo.fmtKm(st.dist), cX + 36 * u, iy + 64 * u);
            var kw = ctx.measureText(Geo.fmtKm(st.dist)).width;
            ctx.fillStyle = dim; ctx.font = '500 ' + Math.round(28 * u) + 'px system-ui, sans-serif';
            ctx.fillText('km', cX + 36 * u + kw + 12 * u, iy + 58 * u);
            iy += 108 * u;
          }
          drawMetricGrid(subMetrics, cX + 36 * u, iy + 22 * u, cW - 72 * u, false, fg, dim);
          ctx.restore();
          return;
        }

        var botMargin = 54 * u;
        var by = H - botMargin - totalBotH;
        if (opt.showEle) { drawEleCurve(64 * u, by, W - 128 * u, eleH); by += eleH + gapEle; }
        if (showHeroDist) {
          ctx.textAlign = isMag ? 'center' : 'left';
          ctx.fillStyle = fg; ctx.font = '800 ' + Math.round(86 * u) + 'px system-ui, sans-serif';
          if (isMag) {
            ctx.fillText(Geo.fmtKm(st.dist) + ' km', W / 2, by + 68 * u);
          } else {
            ctx.fillText(Geo.fmtKm(st.dist), 64 * u, by + 68 * u);
            var kw2 = ctx.measureText(Geo.fmtKm(st.dist)).width;
            ctx.fillStyle = dim; ctx.font = '500 ' + Math.round(30 * u) + 'px system-ui, sans-serif';
            ctx.fillText('km', 64 * u + kw2 + 12 * u, by + 62 * u);
          }
          ctx.textAlign = 'left';
          by += 110 * u;
        }
        drawMetricGrid(subMetrics, 64 * u, by + 22 * u, W - 128 * u, isMag, fg, dim);
        ctx.restore();
      }

      // ---- DRAW BACKGROUND ----
      if (isFrame) { ctx.fillStyle = opt.bg === 'dark' ? '#14181a' : '#f8f8f5'; ctx.fillRect(0, 0, W, H); }
      function fillArea(fn) {
        ctx.save();
        if (isFrame) { roundRectPath(ctx, vpX, vpY, vpW, vpH, 16 * u); ctx.clip(); }
        fn();
        ctx.restore();
      }
      if (opt.bg === 'transparent') {
        if (!isFrame) ctx.clearRect(0, 0, W, H);
        drawForeground(); return Promise.resolve();
      }
      if (opt.bg === 'light') {
        fillArea(function () { ctx.fillStyle = '#f2f4f1'; ctx.fillRect(0, 0, W, H); });
        drawForeground(); return Promise.resolve();
      }
      if (opt.bg === 'contour') {
        var cPal = opt.contourTheme === 'cPaper'
          ? { bg: '#f3efe6', minor: 'rgba(116,96,72,0.22)', major: 'rgba(92,72,48,0.46)', lbl: 'rgba(92,72,48,0.68)' }
          : opt.contourTheme === 'cForest'
          ? { bg: '#15251e', minor: 'rgba(164,218,184,0.16)', major: 'rgba(186,236,204,0.36)', lbl: 'rgba(186,236,204,0.58)' }
          : { bg: '#13181a', minor: 'rgba(210,224,220,0.14)', major: 'rgba(226,240,234,0.34)', lbl: 'rgba(226,240,234,0.54)' };
        fillArea(function () {
          ctx.fillStyle = cPal.bg; ctx.fillRect(0, 0, W, H);
          function invMerc(px, py) {
            var mx = (px - trkCx + mCx) / worldPx;
            var my = (py - trkCy + mCy) / worldPx;
            var lo = mx * 360 - 180;
            var la = Math.atan(Math.sinh(Math.PI * (1 - 2 * my))) * 180 / Math.PI;
            return [la, lo];
          }
          var tl = invMerc(0, 0), br = invMerc(W, H);
          var gMaxLa = Math.max(tl[0], br[0]), gMinLa = Math.min(tl[0], br[0]);
          var gMinLo = Math.min(tl[1], br[1]), gMaxLo = Math.max(tl[1], br[1]);
          var rows = 44, cols = 54, grid = null, usedRealDem = false;
          if (NATIVE && typeof N.demGrid === 'function') {
            try {
              var raw = N.demGrid(gMinLa, gMinLo, gMaxLa, gMaxLo, rows, cols);
              if (raw && raw.length > 20) {
                var arr = raw.split(',').map(function (s) { return s === '' ? NaN : parseFloat(s); });
                if (arr.length === rows * cols) { grid = arr; usedRealDem = true; }
              }
            } catch (e) {}
          }
          if (!grid) {
            var samp = [];
            var stepS = Math.max(1, Math.floor(pts.length / 45));
            for (var si = 0; si < pts.length; si += stepS) { if (pts[si].al != null) samp.push(pts[si]); }
            var baseAl = st.lo != null ? st.lo : 200, spanAl = Math.max(80, (st.hi != null ? st.hi : 500) - baseAl);
            grid = new Array(rows * cols);
            var dLa = Math.max(1e-5, gMaxLa - gMinLa), dLo = Math.max(1e-5, gMaxLo - gMinLo);
            for (var r = 0; r < rows; r++) {
              var la = gMaxLa - dLa * (r / (rows - 1));
              for (var c = 0; c < cols; c++) {
                var lo = gMinLo + dLo * (c / (cols - 1));
                var num = 0, den = 0;
                for (var k = 0; k < samp.length; k++) {
                  var d2 = Math.pow((la - samp[k].la) / dLa, 2) + Math.pow((lo - samp[k].lo) / dLo, 2) + 0.008;
                  var w0 = 1 / (d2 * d2);
                  num += samp[k].al * w0; den += w0;
                }
                var v = den > 0 ? (num / den) : (baseAl + spanAl * 0.5);
                v += Math.sin((la - gMinLa) / dLa * 5.2 + (lo - gMinLo) / dLo * 3.1) * (spanAl * 0.09);
                grid[r * cols + c] = v;
              }
            }
          }
          opt._usedRealDem = usedRealDem;
          var mn = Infinity, mx = -Infinity;
          for (var gi = 0; gi < grid.length; gi++) {
            if (!isNaN(grid[gi])) { if (grid[gi] < mn) mn = grid[gi]; if (grid[gi] > mx) mx = grid[gi]; }
          }
          if (!isFinite(mn) || mx <= mn) return;
          var range = mx - mn;
          var minorStep = range > 900 ? 50 : (range > 350 ? 25 : (range > 120 ? 15 : 10));
          var majorStep = minorStep * 4;
          var cw = W / (cols - 1), ch = H / (rows - 1);
          function interpEdge(v1, v2, lv) { return (lv - v1) / ((v2 - v1) || 1e-6); }
          var firstLv = Math.ceil(mn / minorStep) * minorStep;
          ctx.lineCap = 'round';
          for (var lv = firstLv; lv < mx; lv += minorStep) {
            var isMaj = (Math.round(lv) % majorStep === 0);
            ctx.beginPath();
            var lblPt = null;
            for (var r = 0; r < rows - 1; r++) {
              for (var c = 0; c < cols - 1; c++) {
                var v0 = grid[r * cols + c], v1 = grid[r * cols + c + 1], v2 = grid[(r + 1) * cols + c + 1], v3 = grid[(r + 1) * cols + c];
                if (isNaN(v0) || isNaN(v1) || isNaN(v2) || isNaN(v3)) continue;
                var segs = [];
                var x0 = c * cw, y0 = r * ch;
                if ((v0 < lv) !== (v1 < lv)) segs.push([x0 + interpEdge(v0, v1, lv) * cw, y0]);
                if ((v1 < lv) !== (v2 < lv)) segs.push([x0 + cw, y0 + interpEdge(v1, v2, lv) * ch]);
                if ((v3 < lv) !== (v2 < lv)) segs.push([x0 + interpEdge(v3, v2, lv) * cw, y0 + ch]);
                if ((v0 < lv) !== (v3 < lv)) segs.push([x0, y0 + interpEdge(v0, v3, lv) * ch]);
                if (segs.length >= 2) {
                  ctx.moveTo(segs[0][0], segs[0][1]); ctx.lineTo(segs[1][0], segs[1][1]);
                  if (isMaj && !lblPt && c > 6 && c < cols - 10 && r > 6 && r < rows - 10) lblPt = segs[0];
                  if (segs.length === 4) { ctx.moveTo(segs[2][0], segs[2][1]); ctx.lineTo(segs[3][0], segs[3][1]); }
                }
              }
            }
            ctx.strokeStyle = isMaj ? cPal.major : cPal.minor;
            ctx.lineWidth = (isMaj ? 2.6 : 1.35) * u;
            ctx.stroke();
            if (isMaj && lblPt) {
              ctx.save();
              ctx.fillStyle = cPal.lbl;
              ctx.font = '600 ' + Math.round(17 * u) + 'px ui-monospace, monospace';
              ctx.fillText(Math.round(lv) + 'm', lblPt[0] + 4 * u, lblPt[1] - 4 * u);
              ctx.restore();
            }
          }
        });
        drawForeground(); return Promise.resolve();
      }
      if (opt.bg === 'dark') {
        fillArea(function () {
          var g = ctx.createLinearGradient(0, 0, W, H);
          g.addColorStop(0, '#14191b'); g.addColorStop(0.6, '#1a2224'); g.addColorStop(1, '#101517');
          ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
          ctx.strokeStyle = 'rgba(255,255,255,0.04)'; ctx.lineWidth = 2 * u;
          for (var r = 180 * u; r < W * 1.4; r += 110 * u) {
            ctx.beginPath(); ctx.ellipse(W * 0.65, H * 0.42, r, r * 0.65, -0.35, 0, Math.PI * 2); ctx.stroke();
          }
        });
        drawForeground(); return Promise.resolve();
      }
      if (opt.bg === 'photo' && opt.photoImg) {
        fillArea(function () {
          var im = opt.photoImg, iw = im.width, ih = im.height;
          var boxX = isFrame ? vpX : 0, boxY = isFrame ? vpY : 0;
          var boxW = isFrame ? vpW : W, boxH = isFrame ? vpH : H;
          var rot = ((opt.phRot || 0) % 360 + 360) % 360;
          var swap = (rot === 90 || rot === 270);
          var effW = swap ? ih : iw, effH = swap ? iw : ih;
          var sc = Math.max(boxW / effW, boxH / effH) * opt.phZoom;
          var dw = iw * sc, dh = ih * sc;
          var cx = boxX + boxW / 2 + opt.phPanX * u;
          var cy = boxY + boxH / 2 + opt.phPanY * u;
          ctx.save();
          ctx.translate(cx, cy);
          if (rot) ctx.rotate(rot * Math.PI / 180);
          ctx.drawImage(im, -dw / 2, -dh / 2, dw, dh);
          ctx.restore();
        });
        drawForeground(); return Promise.resolve();
      }
      // Real Map background (fractional smooth zoom + pan sync + async cache!)
      fillArea(function () { ctx.fillStyle = '#151a1c'; ctx.fillRect(0, 0, W, H); });
      var xMin = Math.floor((mCx - trkCx) / tileDrawPx);
      var xMax = Math.floor((mCx + (W - trkCx)) / tileDrawPx);
      var yMin = Math.floor((mCy - trkCy) / tileDrawPx);
      var yMax = Math.floor((mCy + (H - trkCy)) / tileDrawPx);
      var tasks = [];
      for (var tx = xMin; tx <= xMax; tx++) {
        for (var ty = yMin; ty <= yMax; ty++) {
          if (ty < 0 || ty >= nTiles) continue;
          var wx = ((tx % nTiles) + nTiles) % nTiles;
          var uStr = (bObj.url || '').replace('{z}', tileZ).replace('{x}', wx).replace('{y}', ty).replace('{s}', bObj.sub ? bObj.sub[0] : '1');
          (function (gx, gy, uStr) {
            var cached = SHARE_TILE_CACHE[uStr];
            if (cached) {
              fillArea(function () {
                ctx.drawImage(cached, trkCx + gx * tileDrawPx - mCx, trkCy + gy * tileDrawPx - mCy, tileDrawPx + 0.8, tileDrawPx + 0.8);
              });
              return;
            }
            if (cacheOnly) return;
            tasks.push(Promise.race([fetchTileImageAsync(uStr), new Promise(function (res) { setTimeout(function () { res(null); }, 2500); })]).then(function (im) {
              if (im && seq === renderSeq) {
                fillArea(function () {
                  ctx.drawImage(im, trkCx + gx * tileDrawPx - mCx, trkCy + gy * tileDrawPx - mCy, tileDrawPx + 0.8, tileDrawPx + 0.8);
                });
              }
            }));
          })(tx, ty, uStr);
        }
      }
      drawForeground();
      return Promise.all(tasks).then(function () { if (seq === renderSeq) drawForeground(); });
    }

    function getActiveZoom() {
      return opt.editLayer === 'photo' ? opt.phZoom : (opt.editLayer === 'sticker' ? opt.stZoom : opt.zoom);
    }

    function updateLayerBar() {
      var bar = $('shareLayerBar');
      if (!bar) return;
      if (opt.editLayer === 'photo' && opt.bg !== 'photo') opt.editLayer = 'track';
      var tBtn = bar.querySelector('[data-slayer="track"]');
      var sBtn = bar.querySelector('[data-slayer="sticker"]');
      var pBtn = bar.querySelector('[data-slayer="photo"]');
      if (tBtn) {
        tBtn.textContent = (opt.bg === 'map') ? '调地图' : '调轨迹';
        tBtn.classList.toggle('on', opt.editLayer === 'track');
      }
      if (sBtn) sBtn.classList.toggle('on', opt.editLayer === 'sticker');
      if (pBtn) {
        pBtn.style.display = (opt.bg === 'photo') ? '' : 'none';
        pBtn.classList.toggle('on', opt.editLayer === 'photo');
      }
      if ($('szVal')) $('szVal').textContent = Math.round(getActiveZoom() * 100) + '%';
      if ($('szRot')) $('szRot').classList.toggle('hidden', !(opt.editLayer === 'photo' && opt.bg === 'photo'));
    }

    function refreshPreview() {
      var cv = $('shareLiveCv');
      if (!cv) return;
      renderToCanvas(cv, 0.5);
      updateLayerBar();
    }

    function exportHD(mode) {
      toast('正在生成高清图…');
      var isAlpha = (opt.bg === 'transparent');
      var hd = document.createElement('canvas');
      renderToCanvas(hd, 1.0, true).then(function () {
        var dataUri = isAlpha ? hd.toDataURL('image/png') : hd.toDataURL('image/jpeg', 0.92);
        var suf = isAlpha ? '-贴纸-' : '-海报-';
        var ext = isAlpha ? '.png' : '.jpg';
        var fn = (t.name || '山脊').replace(/[^\w\u4e00-\u9fa5]/g, '_') + suf + stamp() + ext;
        var b64 = (dataUri || '').split(',')[1] || '';
        if (mode === 'share' && NATIVE && typeof N.shareImage === 'function') N.shareImage(fn, b64);
        else if (mode === 'save' && NATIVE && typeof N.saveImage === 'function') N.saveImage(fn, b64);
        else toast('仅 App 内可用');
      });
    }

    function selectPoolPhoto(item) {
      var im = new Image();
      im.onload = function () {
        opt.photoImg = im;
        opt.photoSrcId = item.id;
        opt.bg = 'photo';
        opt.phZoom = 1.0; opt.phPanX = 0; opt.phPanY = 0; opt.phRot = 0;
        opt.editLayer = 'photo';
        bindPanel();
        refreshPreview();
      };
      im.src = item.src;
    }

    window.__onSharePhoto = function (dataUri) {
      if (!dataUri) return;
      var item = { id: 'gal_' + (++galSeq), src: dataUri };
      photoPool.unshift(item);
      if (photoPool.length > 16) photoPool.length = 16;
      selectPoolPhoto(item);
    };

    function renderPanelHtml() {
      if (opt.tab === 'bg') {
        var html = '<div class="share-sec">画幅比例</div><div class="chips">' +
          [['3:4', '3:4 海报'], ['1:1', '1:1 方图'], ['9:16', '9:16 竖屏']].map(function (it) {
            return '<button class="chip ' + (opt.ratio === it[0] ? 'on' : '') + '" data-srat="' + it[0] + '">' + it[1] + '</button>';
          }).join('') + '</div>';
        html += '<div class="share-sec">底图类型</div><div class="chips">' +
          [['map', '真实地图'], ['contour', '等高线'], ['photo', '相册照片'], ['dark', '战术暗黑'], ['light', '极简浅色'], ['transparent', '透明底']].map(function (it) {
            return '<button class="chip ' + (opt.bg === it[0] ? 'on' : '') + '" data-sbg="' + it[0] + '">' + it[1] + '</button>';
          }).join('') + '</div>';
        if (opt.bg === 'map') {
          html += '<div class="share-sec">地图图源</div><div class="chips">' +
            ['sat', 'road', 'esri_topo', 'esri'].filter(function (k) { return BASE[k]; }).map(function (k) {
              return '<button class="chip ' + (opt.mapSrc === k ? 'on' : '') + '" data-sms="' + k + '">' + BASE[k].name + '</button>';
            }).join('') + '</div>';
        } else if (opt.bg === 'contour') {
          html += '<div class="share-sec">等高线配色</div><div class="chips">' +
            [['cDark', '暗夜黑底'], ['cPaper', '米白纸感'], ['cForest', '深森林绿']].map(function (it) {
              return '<button class="chip ' + (opt.contourTheme === it[0] ? 'on' : '') + '" data-sct="' + it[0] + '">' + it[1] + '</button>';
            }).join('') + '</div>';
        } else if (opt.bg === 'photo') {
          html += '<div class="share-sec">我的照片（点缩略图快速对比）</div><div class="share-photo-strip">' +
            '<button class="share-add-photo" id="sharePickPhoto" aria-label="从图库选图">＋</button>' +
            photoPool.map(function (ph) {
              return '<img class="share-pthumb ' + (opt.photoSrcId === ph.id ? 'on' : '') + '" data-hpid="' + escAttr(ph.id) + '" src="' + ph.src + '"/>';
            }).join('') + '</div>';
        } else if (opt.bg === 'transparent') {
          html += '<div class="share-sec" style="margin-top:6px;opacity:.78">导出带透明通道 PNG，可直接叠在照片或视频上</div>';
        }
        return html;
      }
      if (opt.tab === 'layout') {
        var dots = [
          ['green', '#4ade80'], ['orange', '#f97316'], ['blue', '#38bdf8'], ['white', '#ffffff']
        ];
        return '<div class="share-sec">海报版式</div><div class="chips">' +
          [['classic', '经典海报'], ['magazine', '杂志居中'], ['frame', '徕卡画框'], ['card', '悬浮卡片']].map(function (it) {
            return '<button class="chip ' + (opt.tpl === it[0] ? 'on' : '') + '" data-stpl="' + it[0] + '">' + it[1] + '</button>';
          }).join('') + '</div>' +
          '<div class="share-sec">贴纸版式</div><div class="chips">' +
          [['receipt', '徒步小票'], ['pills', '胶囊标签'], ['stack', '极简竖排'], ['sidebar', '杂志侧边栏'], ['ticket', '锯齿票根']].map(function (it) {
            return '<button class="chip ' + (opt.tpl === it[0] ? 'on' : '') + '" data-stpl="' + it[0] + '">' + it[1] + '</button>';
          }).join('') + '</div>' +
          '<div class="share-color-row"><div class="share-dots">' +
          dots.map(function (d) {
            return '<button class="share-dot ' + (opt.lineStyle === d[0] ? 'on' : '') + '" data-sln="' + d[0] + '" style="background:' + d[1] + '" aria-label="' + d[0] + '"></button>';
          }).join('') +
          '<button class="share-dot wpt-color-wheel ' + (opt.lineStyle === 'custom' ? 'on' : '') + '" id="shareWheelBtn" title="自定义轨迹色" style="--wheel-cur:' + escAttr(opt.customLineColor) + '"></button>' +
          '<button class="share-ele-pill ' + (opt.lineStyle === 'ele' ? 'on' : '') + '" data-sln="ele">海拔渐变</button>' +
          '</div><div class="share-ink-pills">' +
          [['auto', '自动字'], ['white', '白'], ['black', '黑'], ['orange', '橙']].map(function (it) {
            return '<button class="' + (opt.ink === it[0] ? 'on' : '') + '" data-sink="' + it[0] + '">' + it[1] + '</button>';
          }).join('') + '</div></div>' +
          '<div class="wpt-cp-panel ' + (opt._showCp ? '' : 'hidden') + '" id="shareCpPanel">' +
            '<div class="wpt-cp-head"><span>自定义轨迹色</span><span class="wpt-cp-preview"><i class="wpt-cp-swatch" id="shareCpSwatch" style="background:' + escAttr(opt.customLineColor) + '"></i><em id="shareCpHex" style="font-style:normal">' + escAttr((opt.customLineColor || '#ff6b2b').toUpperCase()) + '</em></span></div>' +
            '<input type="range" class="wpt-cp-slider hue" id="shareCpHue" min="0" max="360" value="18"/>' +
            '<input type="range" class="wpt-cp-slider lit" id="shareCpLit" min="25" max="80" value="55"/>' +
            '<div class="wpt-cp-presets">' +
              ['#4ade80','#f97316','#38bdf8','#facc15','#ef4444','#ec4899','#a855f7','#14b8a6','#ffffff'].map(function (c) {
                return '<button type="button" data-scp="' + c + '" style="background:' + c + '"></button>';
              }).join('') +
            '</div>' +
          '</div>';
      }
      // tab === 'content'
      var wmHtml = opt.showCustomWm
        ? '<input id="shareWmInp" class="share-wm-inp" maxlength="24" placeholder="输入你的昵称或签名，如 @山野行者" value="' + escAttr(opt.customWm) + '"/>'
        : '';
      return '<div class="share-sec">显示元素</div><div class="chips">' +
        [['showTrack', '轨迹线'], ['showTitle', '标题'], ['showDate', '日期'], ['showEle', '海拔曲线'], ['showBrand', '山脊水印'], ['showCustomWm', '个人水印']].map(function (it) {
          return '<button class="chip ' + (opt[it[0]] ? 'on' : '') + '" data-stog="' + it[0] + '">' + it[1] + '</button>';
        }).join('') + '</div>' + wmHtml +
        '<div class="share-sec">展示数据（自由开关）</div><div class="chips">' +
        ALL_METRICS.map(function (m) {
          return '<button class="chip ' + (opt.metrics[m.id] ? 'on' : '') + '" data-smet="' + m.id + '">' + m.label + '</button>';
        }).join('') + '</div>';
    }

    function openPhotoPicker() {
      if (NATIVE && typeof N.pickSharePhoto === 'function') N.pickSharePhoto();
      else if ($('sharePhotoFile')) $('sharePhotoFile').click();
    }

    function bindPanel() {
      var panel = $('sharePanel');
      if (!panel) return;
      panel.innerHTML = renderPanelHtml();
      panel.querySelectorAll('[data-stpl]').forEach(function (b) { b.onclick = function () { opt.tpl = b.dataset.stpl; bindPanel(); refreshPreview(); }; });
      panel.querySelectorAll('[data-srat]').forEach(function (b) { b.onclick = function () { opt.ratio = b.dataset.srat; bindPanel(); refreshPreview(); }; });
      panel.querySelectorAll('[data-sbg]').forEach(function (b) {
        b.onclick = function () {
          opt.bg = b.dataset.sbg;
          if (opt.bg === 'photo') {
            if (!opt.photoImg && photoPool.length) {
              selectPoolPhoto(photoPool[0]);
              return;
            }
            if (!opt.photoImg) openPhotoPicker();
          }
          bindPanel();
          refreshPreview();
        };
      });
      panel.querySelectorAll('[data-sms]').forEach(function (b) { b.onclick = function () { opt.mapSrc = b.dataset.sms; bindPanel(); refreshPreview(); }; });
      panel.querySelectorAll('[data-sct]').forEach(function (b) { b.onclick = function () { opt.contourTheme = b.dataset.sct; bindPanel(); refreshPreview(); }; });
      panel.querySelectorAll('[data-stog]').forEach(function (b) {
        b.onclick = function () {
          var k = b.dataset.stog;
          opt[k] = !opt[k];
          bindPanel();
          refreshPreview();
          if (k === 'showCustomWm' && opt.showCustomWm && $('shareWmInp')) {
            setTimeout(function () { if ($('shareWmInp')) $('shareWmInp').focus(); }, 40);
          }
        };
      });
      panel.querySelectorAll('[data-smet]').forEach(function (b) { b.onclick = function () { opt.metrics[b.dataset.smet] = !opt.metrics[b.dataset.smet]; bindPanel(); refreshPreview(); }; });
      panel.querySelectorAll('[data-sln]').forEach(function (b) { b.onclick = function () { opt.lineStyle = b.dataset.sln; opt._showCp = false; bindPanel(); refreshPreview(); }; });
      if ($('shareWheelBtn')) {
        $('shareWheelBtn').onclick = function () {
          opt._showCp = !opt._showCp;
          opt.lineStyle = 'custom';
          bindPanel();
          refreshPreview();
        };
      }
      if ($('shareCpPanel')) {
        function sHsl(h, s, l) {
          s /= 100; l /= 100;
          var k = function (n) { return (n + h / 30) % 12; };
          var a = s * Math.min(l, 1 - l);
          var f = function (n) { return Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))))); };
          return '#' + [f(0), f(8), f(4)].map(function (v) { return ('0' + v.toString(16)).slice(-2); }).join('');
        }
        function applyShareCol(hex) {
          opt.customLineColor = hex; opt.lineStyle = 'custom';
          if ($('shareWheelBtn')) $('shareWheelBtn').style.setProperty('--wheel-cur', hex);
          if ($('shareCpSwatch')) $('shareCpSwatch').style.background = hex;
          if ($('shareCpHex')) $('shareCpHex').textContent = hex.toUpperCase();
          refreshPreview();
        }
        var sh = $('shareCpHue'), sl = $('shareCpLit');
        function updSHsl() {
          var h = Number(sh.value), l = Number(sl.value);
          if (sl) sl.style.setProperty('--cp-mid', sHsl(h, 90, 55));
          applyShareCol(sHsl(h, 90, l));
        }
        if (sh) sh.oninput = updSHsl;
        if (sl) sl.oninput = updSHsl;
        $('shareCpPanel').querySelectorAll('[data-scp]').forEach(function (b) {
          b.onclick = function () { applyShareCol(b.dataset.scp); };
        });
      }
      panel.querySelectorAll('[data-sink]').forEach(function (b) { b.onclick = function () { opt.ink = b.dataset.sink; bindPanel(); refreshPreview(); }; });
      if ($('sharePickPhoto')) $('sharePickPhoto').onclick = openPhotoPicker;
      if ($('shareWmInp')) {
        $('shareWmInp').oninput = function (e) {
          opt.customWm = e.target.value;
          try { localStorage.setItem('share_custom_wm', opt.customWm); } catch (err) {}
          refreshPreview();
        };
      }
      panel.querySelectorAll('[data-hpid]').forEach(function (img) {
        img.onclick = function () {
          var hit = photoPool.find(function (x) { return x.id === img.dataset.hpid; });
          if (hit) selectPoolPhoto(hit);
        };
      });
    }

    openSheet(
      '<h3>分享图工坊</h3>' +
      '<div class="share-preview-box"><canvas id="shareLiveCv"></canvas></div>' +
      '<div class="share-layer-bar" id="shareLayerBar">' +
        '<div class="slb-modes">' +
          '<button class="on" data-slayer="track">调地图</button>' +
          '<button data-slayer="sticker">调贴纸</button>' +
          '<button data-slayer="photo" style="display:none">调照片</button>' +
        '</div>' +
        '<div class="slb-zoom">' +
          '<button class="sz-btn" id="szOut">−</button>' +
          '<span class="sz-val" id="szVal">100%</span>' +
          '<button class="sz-btn" id="szIn">+</button>' +
          '<button class="sz-btn hidden" id="szRot">旋转</button>' +
          '<button class="sz-btn" id="szReset">复位</button>' +
        '</div>' +
      '</div>' +
      '<div class="share-tabs three" id="shareTabs">' +
        [['bg', '1. 底图'], ['layout', '2. 版式'], ['content', '3. 内容']].map(function (it) {
          return '<button class="' + (opt.tab === it[0] ? 'on' : '') + '" data-stab="' + it[0] + '">' + it[1] + '</button>';
        }).join('') +
      '</div>' +
      '<div class="share-panel" id="sharePanel"></div>' +
      '<input id="sharePhotoFile" type="file" accept="image/*" multiple style="display:none"/>' +
      '<div class="share-actions two">' +
        '<button class="btn-wide" id="shareSend">分享…</button>' +
        '<button class="btn-ghost" id="shareSave">保存相册</button>' +
      '</div>'
    );

    // Layer switcher
    if ($('shareLayerBar')) {
      $('shareLayerBar').querySelectorAll('[data-slayer]').forEach(function (b) {
        b.onclick = function () {
          opt.editLayer = b.dataset.slayer;
          updateLayerBar();
        };
      });
    }

    // 3-layer independent single-finger drag pan
    var cvEl = $('shareLiveCv');
    if (cvEl) {
      var drag = null;
      function getPan() {
        if (opt.editLayer === 'photo') return [opt.phPanX, opt.phPanY];
        if (opt.editLayer === 'sticker') return [opt.stPanX, opt.stPanY];
        return [opt.panX, opt.panY];
      }
      function startDrag(x, y) { var p = getPan(); drag = { x: x, y: y, px: p[0], py: p[1] }; }
      function moveDrag(x, y) {
        if (!drag) return;
        var rect = cvEl.getBoundingClientRect();
        var k = 1080 / Math.max(120, rect.width);
        var nx = Math.max(-540, Math.min(540, drag.px + (x - drag.x) * k));
        var ny = Math.max(-720, Math.min(720, drag.py + (y - drag.y) * k));
        if (opt.editLayer === 'photo') { opt.phPanX = nx; opt.phPanY = ny; }
        else if (opt.editLayer === 'sticker') { opt.stPanX = nx; opt.stPanY = ny; }
        else { opt.panX = nx; opt.panY = ny; }
        refreshPreview();
      }
      function endDrag() { drag = null; }
      cvEl.addEventListener('touchstart', function (e) { if (e.touches.length === 1) { e.stopPropagation(); startDrag(e.touches[0].clientX, e.touches[0].clientY); } }, { passive: true });
      cvEl.addEventListener('touchmove', function (e) { if (drag && e.touches.length === 1) { e.preventDefault(); e.stopPropagation(); moveDrag(e.touches[0].clientX, e.touches[0].clientY); } }, { passive: false });
      cvEl.addEventListener('touchend', endDrag);
      cvEl.addEventListener('mousedown', function (e) { startDrag(e.clientX, e.clientY); });
      window.addEventListener('mousemove', function (e) { if (drag) moveDrag(e.clientX, e.clientY); });
      window.addEventListener('mouseup', endDrag);
    }

    if ($('szOut')) $('szOut').onclick = function () {
      if (opt.editLayer === 'photo') opt.phZoom = Math.max(0.8, +(opt.phZoom - 0.15).toFixed(2));
      else if (opt.editLayer === 'sticker') opt.stZoom = Math.max(0.55, +(opt.stZoom - 0.1).toFixed(2));
      else opt.zoom = Math.max(0.5, +(opt.zoom - 0.15).toFixed(2));
      refreshPreview();
    };
    if ($('szIn')) $('szIn').onclick = function () {
      if (opt.editLayer === 'photo') opt.phZoom = Math.min(2.5, +(opt.phZoom + 0.15).toFixed(2));
      else if (opt.editLayer === 'sticker') opt.stZoom = Math.min(1.8, +(opt.stZoom + 0.1).toFixed(2));
      else opt.zoom = Math.min(2.0, +(opt.zoom + 0.15).toFixed(2));
      refreshPreview();
    };
    if ($('szRot')) $('szRot').onclick = function () { opt.phRot = ((opt.phRot || 0) + 90) % 360; refreshPreview(); };
    if ($('szReset')) $('szReset').onclick = function () {
      if (opt.editLayer === 'photo') { opt.phZoom = 1.0; opt.phPanX = 0; opt.phPanY = 0; opt.phRot = 0; }
      else if (opt.editLayer === 'sticker') { opt.stZoom = 1.0; opt.stPanX = 0; opt.stPanY = 0; }
      else { opt.zoom = 1.0; opt.panX = 0; opt.panY = 0; }
      refreshPreview();
    };

    if ($('sharePhotoFile')) {
      $('sharePhotoFile').onchange = function (e) {
        var files = e.target.files;
        if (!files || !files.length) return;
        for (var fi = 0; fi < Math.min(files.length, 9); fi++) {
          (function (f) {
            var fr = new FileReader();
            fr.onload = function () { window.__onSharePhoto(fr.result); };
            fr.readAsDataURL(f);
          })(files[fi]);
        }
      };
    }
    $('shareTabs').querySelectorAll('[data-stab]').forEach(function (b) {
      b.onclick = function () {
        opt.tab = b.dataset.stab;
        $('shareTabs').querySelectorAll('[data-stab]').forEach(function (x) { x.classList.toggle('on', x.dataset.stab === opt.tab); });
        bindPanel();
      };
    });
    $('shareSend').onclick = function () { exportHD('share'); };
    $('shareSave').onclick = function () { exportHD('save'); };
    bindPanel();
    refreshPreview();
  }

  function stamp() {
    var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
  }

  function safeName(t) {
    return (t.name || 'track').replace(/[\\/:*?"<>|]/g, '_');
  }

  function rankTrack(t) {
    var s0 = t.points.find(function (p) { return !p.gap; });
    if (!s0) { toast('轨迹没有点'); return; }
    var mine = [];
    S.tracks.forEach(function (o) {
      if (o.id === t.id || !o.points.length) return;
      var o0 = o.points.find(function (p) { return !p.gap; });
      if (!o0) return;
      var dStart = Geo.dist([s0.la, s0.lo], [o0.la, o0.lo]);
      var ratio = (o.dist || 1) / (t.dist || 1);
      if (dStart < 400 && ratio > 0.75 && ratio < 1.25) mine.push(o);
    });
    if (!mine.length) {
      dialog({ title: '没有可比的轨迹', msg: '条件：起点相距 400 米内、总长度相差不超过 25%。' +
        '多走几趟同一条路线，就能在这里比配速了', ok: '知道了', cancel: '关闭' });
      return;
    }
    mine.push(t);
    var rows = mine.map(function (o) {
      var st = trackStats(o);
      var pace = st.dist > 10 ? (st.dur / 1000) / (st.dist / 1000) : 0;
      return { t: o, dist: st.dist, dur: st.dur, pace: pace, gain: st.gain };
    }).sort(function (a, b) { return a.pace - b.pace; });
    var h = '<h3>同路线排行</h3>' +
      '<div class="aboutLine" style="margin:0 0 8px">起点 400 米内、长度相差 25% 以内的轨迹</div>' +
      '<table class="cmpTable"><tr><th>#</th><th>轨迹</th><th>距离</th><th>用时</th><th>配速</th></tr>';
    rows.forEach(function (r, i) {
      h += '<tr' + (r.t.id === t.id ? ' style="color:#2ee06a"' : '') + '>' +
        '<td>' + (i + 1) + '</td>' +
        '<td>' + Geo.esc(r.t.name.slice(0, 10)) + '</td>' +
        '<td>' + Geo.fmtKm(r.dist) + ' km</td>' +
        '<td>' + Geo.fmtDur(r.dur) + '</td>' +
        '<td>' + fmtPace(r.pace) + '</td></tr>';
    });
    h += '</table>';
    openSub(h, function () { renderTrackDetail(t); });
  }

  function compareTrack(t) {
    var others = S.tracks.filter(function (x) { return x.id !== t.id; });
    if (!others.length) { toast('只有一条轨迹，没得比'); return; }
    var h = '<h3>和哪条对比</h3>';
    others.forEach(function (o) {
      h += '<div class="row" data-cmp="' + o.id + '"><div class="grow"><b>' + Geo.esc(o.name) +
        '</b><small>' + Geo.fmtKm(o.dist) + ' 公里</small></div><span class="chev">›</span></div>';
    });
    openSheet(h);
    $('sheetBody').querySelectorAll('[data-cmp]').forEach(function (el) {
      el.onclick = function () { showCompare(t, byId(el.dataset.cmp)); };
    });
  }

  function showCompare(a, b) {
    if (!a || !b) return;
    if (S.trackLayers[a.id]) S.map.removeLayer(S.trackLayers[a.id]);
    if (S.trackLayers[b.id]) S.map.removeLayer(S.trackLayers[b.id]);
    var la = polyOf(a.points, '#4ea1ff', 4.5).addTo(S.map);
    var lb = polyOf(b.points, '#ff9f2e', 4.5).addTo(S.map);
    var bounds = L.latLngBounds([]);
    [a, b].forEach(function (t) {
      t.points.forEach(function (p) { if (!p.gap && p.la != null) bounds.extend(disp(p.la, p.lo)); });
    });
    if (bounds.isValid()) S.map.fitBounds(bounds, { padding: [50, 60], maxZoom: 16 });
    var sa = trackStats(a), sb = trackStats(b);
    function pace(d, dur) { return d > 10 ? fmtPace((dur / 1000) / (d / 1000)) : '—'; }
    function row(k, x, y) {
      return '<tr><td>' + k + '</td><td>' + x + '</td><td>' + y + '</td></tr>';
    }
    var h = '<h3>对比</h3><table class="cmpTable"><tr><th></th><th>' +
      Geo.esc(a.name.slice(0, 8)) + '</th><th>' + Geo.esc(b.name.slice(0, 8)) + '</th></tr>' +
      row('距离', Geo.fmtKm(sa.dist) + ' km', Geo.fmtKm(sb.dist) + ' km') +
      row('用时', Geo.fmtDur(sa.dur), Geo.fmtDur(sb.dur)) +
      row('平均配速', pace(sa.dist, sa.dur), pace(sb.dist, sb.dur)) +
      row('累计爬升', Math.round(sa.gain) + ' m', Math.round(sb.gain) + ' m') +
      row('最高海拔', sa.hi != null ? Math.round(sa.hi) + ' m' : '—', sb.hi != null ? Math.round(sb.hi) + ' m' : '—') +
      '</table>' +
      '<button class="btn-ghost" id="cmpClose">只看这一条</button>';
    openSheet(h);
    S.inDetail = null;
    $('cmpClose').onclick = function () {
      if (S.trackLayers[a.id]) S.map.removeLayer(S.trackLayers[a.id]);
      if (S.trackLayers[b.id]) S.map.removeLayer(S.trackLayers[b.id]);
      S.trackLayers[a.id] = la; S.trackLayers[b.id] = lb;
      closeSheet();
    };
  }

  function trimTrack(t, st) {
    var totalKm = st.cum[st.cum.length - 1] / 1000;
    promptDialog({ title: '裁剪轨迹', msg: '总长 ' + totalKm.toFixed(2) + ' 公里，输入保留范围，如 0-3.5', value: '0-' + totalKm.toFixed(1), ok: '裁剪' })
      .then(function (v) {
        if (!v) return;
        var m = v.split(/[-到~]/);
        var a = parseFloat(m[0]), b = parseFloat(m[1]);
        if (isNaN(a) || isNaN(b) || b <= a) { toast('范围不对'); return; }
        var s0 = a * 1000, s1 = b * 1000;
        var pts = [];
        for (var i = 0; i < t.points.length; i++) {
          if (st.cum[i] >= s0 && st.cum[i] <= s1) pts.push(t.points[i]);
        }
        if (pts.length < 2) { toast('这一段没有点'); return; }
        var nt = {
          id: 't' + Date.now(), name: t.name + '（裁剪）', created: t.created,
          ended: t.ended, points: pts, dist: Geo.trackDist(pts), color: t.color || PALETTE[0]
        };
        nt.dur = (pts[pts.length - 1].t && pts[0].t) ? pts[pts.length - 1].t - pts[0].t : 0;
        S.tracks.unshift(nt); DB.putTrack(nt);
        closeSheet(); showTrackOnMap(nt);
        toast('已裁剪：' + Geo.fmtKm(nt.dist) + ' 公里');
      });
  }

  function cutTrack(t, st) {
    var totalKm = st.cum[st.cum.length - 1] / 1000;
    promptDialog({ title: '删除中间一段', msg: '总长 ' + totalKm.toFixed(2) +
      ' 公里，填要删掉的范围，如 1.2-2.0', value: '', ok: '删除' })
      .then(function (v) {
        if (!v) return;
        var m = v.split(/[-到~]/);
        var a = parseFloat(m[0]), b = parseFloat(m[1]);
        if (isNaN(a) || isNaN(b) || b <= a) { toast('范围不对'); return; }
        var s0 = a * 1000, s1 = b * 1000, pts = [], gapDone = false;
        for (var i = 0; i < t.points.length; i++) {
          var c = st.cum[i];
          if (c >= s0 && c <= s1) { gapDone = false; continue; }
          var p = t.points[i];
          if (!gapDone && c > s1) { pts.push({ la: p.la, lo: p.lo, al: p.al, gap: true }); gapDone = true; }
          pts.push(p);
        }
        if (pts.length < 2) { toast('删完没剩点'); return; }
        var nt = {
          id: 't' + Date.now(), name: t.name + '（剪）', created: t.created,
          points: pts, dist: Geo.trackDist(pts), color: t.color || PALETTE[0]
        };
        var tp = pts.filter(function (p) { return p.t; });
        nt.dur = tp.length > 1 ? tp[tp.length - 1].t - tp[0].t : 0;
        S.tracks.unshift(nt); DB.putTrack(nt);
        closeSheet(); showTrackOnMap(nt);
        toast('已删除 ' + (b - a).toFixed(2) + ' 公里中间段');
      });
  }

  function renderSplits(box, t, st) {
    var cum = st.cum, rows = [], km = 1, segT = t.points[0].t;
    for (var i = 1; i < t.points.length; i++) {
      if (cum[i] >= km * 1000) {
        var dt = (t.points[i].t && segT) ? (t.points[i].t - segT) / 1000 : 0;
        rows.push({ km: km, sec: dt });
        km++; segT = t.points[i].t;
        if (rows.length >= 50) break;
      }
    }
    if (!rows.length) { box.innerHTML = ''; return; }
    var h = '<div class="chartHead" style="margin-top:14px"><span>每公里</span><em>配速</em></div><div class="splits">';
    var validSecs = rows.map(function (r) { return r.sec; }).filter(function (s) { return s > 0; });
    var minS = validSecs.length ? Math.min.apply(null, validSecs) : 300;
    var maxS = validSecs.length ? Math.max.apply(null, validSecs) : 600;
    var spanS = Math.max(maxS - minS, 1);
    rows.forEach(function (r) {
      var norm = r.sec > 0 ? (1 - (r.sec - minS) / spanS) : 0.5;
      var w = Math.round(24 + norm * 76);
      var bg = norm >= 0.65 ? 'linear-gradient(90deg,#2ee06a,#7ee8a2)'
             : (norm >= 0.3 ? 'linear-gradient(90deg,#52b788,#95d5b2)'
             : 'linear-gradient(90deg,#e09f3e,#f4a261)');
      h += '<div class="sp" data-km="' + r.km + '"><b>' + r.km + '</b>' +
        '<div class="bar"><i style="width:' + w + '%;background:' + bg + '"></i></div>' +
        '<em>' + fmtPace(r.sec) + '</em></div>';
    });
    box.innerHTML = h + '</div>';
    box.querySelectorAll('[data-km]').forEach(function (el) {
      el.onclick = function () { jumpToKm(t, st, parseInt(el.dataset.km, 10)); };
    });
  }

  function renderTrackDetail(t) {
    SHEET_RENDER = function () { renderTrackDetail(t); };
    var st = trackStats(t);
    var pts = t.points;
    var dist = st.dist, dur = st.dur;
    var avgPace = dist > 10 ? (dur / 1000) / (dist / 1000) : 0;   // 秒/公里
    var avgSpeed = dur > 0 ? (dist / 1000) / (dur / 3600000) : 0;
    var start = pts[0] && pts[0].t ? new Date(pts[0].t) : null;
    var color = t.color || PALETTE[0];

    function cell(label, value, unit) {
      return '<div class="st"><b>' + value + '</b><small>' + label + (unit ? ' ' + unit : '') + '</small></div>';
    }

    var h = '<h3 style="display:flex;align-items:center;gap:8px">' +
      '<span class="colorDot" style="margin:0;background:' + color + '"></span>' +
      '<span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">' +
      Geo.esc(t.name) + '</span></h3>';

    var isPlan = (t.kind === 'plan' || !!t.est);
    var estDurMs = isPlan ? (dur > 0 ? dur : Math.round(((dist / 1000) / 3.8 + (st.gain || 0) / 600) * 3600000)) : dur;
    if (t.kind === 'plan' || !!t.est) {
      h += '<div class="plan-est-note"><b>攻略估算说明</b>：预计爬升来自离线地形高程，预计用时按徒步通用经验规则（3.8 km/h + 每爬升 600 m 加 1 小时）估算，仅供参考。</div>';
    }
    h += '<div class="stats stats-3x2">' +
      '<div class="st big"><b>' + Geo.fmtKm(dist) + '<i>公里</i></b><small>' +
      (isPlan ? '手绘 / 规划路线' : (start ? start.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '导入的轨迹')) +
      ' · ' + pts.length + ' 点</small></div>' +
      cell(isPlan ? '预计用时' : '用时', Geo.fmtDur(estDurMs), '') +
      cell(isPlan ? '参考配速' : '平均配速', isPlan ? '—' : fmtPace(avgPace), isPlan ? '' : '/km') +
      cell(isPlan ? '参考均速' : '平均速度', isPlan ? '3.8' : (avgSpeed > 0 ? avgSpeed.toFixed(1) : '—'), 'km/h') +
      cell(isPlan ? '预计爬升' : '累计爬升', st.hi != null ? Math.round(st.gain) : '—', 'm') +
      cell('累计下降', st.hi != null ? Math.round(st.loss) : '—', 'm') +
      cell('最高海拔', st.hi != null ? Math.round(st.hi) : '—', 'm') +
      '</div>';

    var sigPts = pts.filter(function (p) { return p && !p.gap && p.sig != null && p.sig >= 0; });
    if (sigPts.length) {
      var deadCnt = sigPts.filter(function (p) { return p.sig === 0; }).length;
      var deadPct = Math.round((deadCnt / sigPts.length) * 100);
      var goodPct = 100 - deadPct;
      var lastOk = null;
      for (var si = pts.length - 1; si >= 0; si--) {
        if (pts[si] && !pts[si].gap && pts[si].sig > 0) { lastOk = pts[si]; break; }
      }
      var lastAlt = lastOk && (lastOk.bal != null ? lastOk.bal : lastOk.al);
      h += '<div class="sig-summary">' +
        '<div class="sig-sum-top"><b>信号覆盖记录</b><span>有网 ' + goodPct + '% · 盲区 ' + deadPct + '%</span></div>' +
        '<div class="sig-bar"><i style="width:' + goodPct + '%"></i></div>' +
        '<div class="sig-legend"><span><em style="background:#30d158"></em>强</span><span><em style="background:#2997ff"></em>中</span><span><em style="background:#ff9f0a"></em>弱</span><span><em style="background:#ff453a"></em>盲区</span>' +
        (lastAlt != null ? ('<b class="sig-last">末次有网海拔 ' + Math.round(lastAlt) + 'm</b>') : '') +
        '</div></div>';
    }
    h += '<div class="seg" id="colorSeg">' +
      [['single', '单色'], ['ele', '海拔'], ['speed', '速度'], ['slope', '坡度'], ['sig', '信号']].map(function (m) {
        return '<button class="' + ((t.colorMode || 'single') === m[0] ? 'on' : '') +
          '" data-cm="' + m[0] + '">' + m[1] + '</button>';
      }).join('') + '</div>';
    var hasHR = pts.some(function (p) { return p.hr != null; });
    h += '<div class="seg" id="chartSeg">' +
      '<button class="on" data-c="ele">海拔</button><button data-c="pace">配速</button>' +
      (hasHR ? '<button data-c="hr">心率</button>' : '') + '</div>' +
      '<div class="chartBox"><div class="chartHead"><span id="chartTitle">海拔剖面</span>' +
      '<em id="chartVal"></em></div><canvas id="eleChart" class="chart"></canvas></div>';
    h += '<div id="splitBox"></div>';

    var phs = S.photos.filter(function (x) { return x.trackId === t.id; });
    if (phs.length) {
      h += '<div class="chartHead" style="margin-top:14px"><span>照片 ' + phs.length + ' 张</span></div>' +
        '<div class="photoRow">' + phs.map(function (ph) {
          return '<img loading="lazy" decoding="async" data-ph="' + ph.id + '" src="' + photoSrc(ph.thumb) + '">';
        }).join('') + '</div>';
    }

    h += '<div class="chartHead" style="margin-top:14px"><span>管理</span><em>' +
      (t.group ? Geo.esc(t.group) : '未分组') + '</em></div>' +
      '';

    var visNow = trackVisible(t);
    var boundWpts = S.wpts.filter(function (w) { return w.trackId === t.id; });
    var boundPhs = (S.photos || []).filter(function (ph) { return ph.trackId === t.id; });
    if (boundWpts.length || boundPhs.length) {
      h += '<div class="row" id="tdBoundWpts"><div class="grow"><b>沿途路点与照片</b><small>' +
        boundWpts.length + ' 个附属路点 · ' + boundPhs.length + ' 张现场照片（随本轨迹联动显隐）</small></div><span class="chev">管理 ›</span></div>';
    }
    h += '<div class="td-hero-row">' +
        '<button class="btn-wide" id="tdNav" style="margin:0">沿这条轨迹导航</button>' +
        '<button class="btn-ghost" id="tdTrackback" style="margin:0;white-space:nowrap;padding:0 14px">原路返航</button>' +
      '</div>' +
      '<div class="td-quick-3">' +
        '<button class="td-qbtn" id="tdShare"><svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="3"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg><span>分享图工坊</span></button>' +
        '<button class="td-qbtn" id="tdView"><svg viewBox="0 0 24 24"><path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z"/><circle cx="12" cy="12" r="3"/></svg><span>地图查看</span></button>' +
        '<button class="td-qbtn" id="tdExport"><svg viewBox="0 0 24 24"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg><span>导出文件</span></button>' +
      '</div>' +
      '<div class="td-grid-2">' +
        '<button class="btn-ghost" id="tdRename" style="margin:0">重命名</button>' +
        '<button class="btn-ghost" id="tdGroup" style="margin:0">分组</button>' +
        '<button class="btn-ghost" id="tdOffline" style="margin:0">沿线离线图</button>' +
        '<button class="btn-ghost" id="tdVis" style="margin:0">' + (visNow ? '在地图隐藏' : '在地图显示') + '</button>' +
        '<button class="btn-ghost" id="tdNavStart" style="margin:0">导航去起点</button>' +
        '<button class="btn-ghost" id="tdNavEnd" style="margin:0">导航去终点</button>' +
      '</div>' +
      '<details class="td-adv">' +
        '<summary><span>编辑与分析</span><span class="td-adv-sub">' + (visNow ? '地图显示中' : '地图已隐藏') + ' · ▾</span></summary>' +
        '<div class="td-adv-body">' +
          '<div class="td-grid-2">' +
            '<button class="btn-ghost" id="tdPlay" style="margin:0">轨迹回放</button>' +
            '<button class="btn-ghost" id="tdReverse" style="margin:0">反转方向</button>' +
            '<button class="btn-ghost" id="tdTrim" style="margin:0">裁剪轨迹</button>' +
            '<button class="btn-ghost" id="tdCut" style="margin:0">删中间段</button>' +
            '<button class="btn-ghost" id="tdRank" style="margin:0">同路线排行</button>' +
            '<button class="btn-ghost" id="tdCompare" style="margin:0">轨迹对比</button>' +
          '</div>' +
          '<div class="toggle-row toggle-center" id="tdSimplify" style="margin-top:8px"><b>轨迹平滑</b><span class="toggle-pill ' + (t.simplified ? 'on' : '') + '"></span></div>' +
        '</div>' +
      '</details>' +
      '<button class="btn-ghost danger" id="tdDelete" style="margin-top:14px">删除这条轨迹</button>';

    openSheet(h, true);
    S.inDetail = t.id;
    syncSheetCloseIcon();
    if ($('tdBoundWpts')) $('tdBoundWpts').onclick = function () { SHEET_STACK.push(function () { renderTrackDetail(t); }); S_WPT_SCOPE = 'bound'; S_WPT_Q = t.name || ''; renderWptFolders(true); };
    var body = $('sheetBody');

    function drawEle() {
      var xs = [], ys = [], epts = [];
      for (var i = 0; i < pts.length; i++) {
        var el = pts[i].bal != null ? pts[i].bal : pts[i].al;
        if (pts[i].gap || el == null) continue;
        xs.push(st.cum[i]); ys.push(el); epts.push(pts[i]);
      }
      if (xs.length < 2) return;
      var cv = $('eleChart');
      cv._xs = xs; cv._ys = ys; cv._pts = epts; cv._kind = 'ele'; cv._hoverIdx = null;
      drawChart(cv, xs, ys, { kind: 'ele', color: color, fill1: 'rgba(78,161,255,.35)', fill2: 'rgba(78,161,255,0)' });
      bindChart(cv);
      $('chartTitle').textContent = '海拔剖面';
      $('chartVal').textContent = st.hi != null ? Math.round(st.lo) + '–' + Math.round(st.hi) + ' 米' : '';
    }

    function drawPace() {
      // 平滑配速：5 点滑动平均，静止段剔除
      var series = [];
      for (var i = 1; i < pts.length; i++) {
        if (pts[i].gap || !pts[i].t || !pts[i - 1].t) continue;
        var d = st.cum[i] - st.cum[i - 1];
        var dt = (pts[i].t - pts[i - 1].t) / 1000;
        if (dt <= 0) continue;
        var v = d / dt;
        if (v < 0.4) continue;
        series.push({ x: st.cum[i], v: v, p: pts[i] });
      }
      if (series.length < 2) { toast('这条轨迹没有足够的速度数据'); return; }
      var xs = [], ys = [], epts = [];
      for (var k = 0; k < series.length; k++) {
        if (k < 5) continue;                       // 起步瞬移忽略
        var sum = 0, cnt = 0;
        for (var m = Math.max(0, k - 4); m <= Math.min(series.length - 1, k + 4); m++) { sum += series[m].v; cnt++; }
        var vAvg = sum / cnt;
        var pace = 1000 / vAvg;               // 秒/公里
        if (!isFinite(pace) || pace > 1800 || pace < 120) continue;   // 剔掉 30'00" 与 2'00" 之外
        xs.push(series[k].x); ys.push(pace); epts.push(series[k].p);
      }
      if (xs.length < 2) { toast('配速数据不足'); return; }
      var cv = $('eleChart');
      cv._kind = 'pace'; cv._hoverIdx = null;
      drawChart(cv, xs, ys, { color: '#ff9f2e', fill1: 'rgba(255,159,46,.30)', fill2: 'rgba(255,159,46,0)' });
      cv._xs = xs; cv._ys = ys; cv._pts = epts; cv._kind = 'pace';
      bindChart(cv);
      $('chartTitle').textContent = '配速曲线（秒/公里，越低越快）';
      var best = Math.min.apply(null, ys), worst = Math.max.apply(null, ys);
      $('chartVal').textContent = '最好 ' + fmtPace(best) + ' · 最差 ' + fmtPace(worst);
    }

    $('colorSeg').querySelectorAll('button').forEach(function (b) {
      b.onclick = function () {
        t.colorMode = b.dataset.cm;
        DB.putTrack(t);
        if (S.trackLayers[t.id]) S.map.removeLayer(S.trackLayers[t.id]);
        showTrackOnMap(t);
        closeSheet();
        showColorBar(t);
      };
    });
    function drawHR() {
      var xs = [], ys = [], epts = [];
      for (var i = 0; i < pts.length; i++) {
        if (pts[i].gap || pts[i].hr == null) continue;
        xs.push(st.cum[i]); ys.push(pts[i].hr); epts.push(pts[i]);
      }
      if (xs.length < 2) { toast('没有心率数据'); return; }
      var cv = $('eleChart');
      cv._kind = 'hr'; cv._hoverIdx = null;
      drawChart(cv, xs, ys, { color: '#ff4d4f', fill1: 'rgba(255,77,79,.30)', fill2: 'rgba(255,77,79,0)' });
      cv._xs = xs; cv._ys = ys; cv._pts = epts; cv._kind = 'hr';
      bindChart(cv);
      $('chartTitle').textContent = '心率曲线';
      var sum = 0, mx = 0;
      ys.forEach(function (v) { sum += v; if (v > mx) mx = v; });
      $('chartVal').textContent = '平均 ' + Math.round(sum / ys.length) + ' · 最高 ' + mx;
    }

    drawEle();
    $('chartSeg').querySelectorAll('button').forEach(function (b) {
      b.onclick = function () {
        $('chartSeg').querySelectorAll('button').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on');
        if (b.dataset.c === 'ele') drawEle();
        else if (b.dataset.c === 'hr') drawHR();
        else drawPace();
      };
    });

    renderSplits($('splitBox'), t, st);

    on('tdBack', function () { renderTracks(); });
    on('tdView', function () { closeSheet(); showTrackOnMap(t); });
    on('tdRename', function () { renameTrack(t); });
    on('tdGroup', function () { moveTrack(t); });
    on('tdTrim', function () { trimTrack(t, st); });
    on('tdCut', function () { cutTrack(t, st); });
    on('tdPlay', function () { startPlayback(t); });
    on('tdRank', function () { rankTrack(t); });
    on('tdCompare', function () { compareTrack(t); });
    on('tdExport', function () { exportTrack(t); });
    $('tdTrackback').onclick = function () {
      var revPts = t.points.slice().reverse();
      var revTrack = Object.assign({}, t, { name: t.name + '（返航）', points: revPts });
      startNav(revTrack);
      toast('已开启原路返航（偏离 60m 震动提醒）');
    };
    $('tdReverse').onclick = function () {
      t.points = t.points.slice().reverse();
      DB.putTrack(t);
      if (S.trackLayers[t.id]) { S.map.removeLayer(S.trackLayers[t.id]); showTrackOnMap(t); }
      renderTrackDetail(t);
      toast('轨迹方向已反转');
    };
    $('tdSimplify').onclick = function () {
      if (t.simplified) {
        if (t.origPoints && t.origPoints.length) {
          t.points = t.origPoints.slice();
        }
        t.simplified = false;
        var stR = trackStats(t); t.dist = stR.dist; t.gain = stR.gain; t.loss = stR.loss;
        DB.putTrack(t);
        if (S.trackLayers[t.id]) { S.map.removeLayer(S.trackLayers[t.id]); showTrackOnMap(t); }
        renderTrackDetail(t);
        toast('已无损还原原始轨迹（' + t.points.length + ' 点）');
        return;
      }
      var before = t.points.length;
      if (before < 10) { toast('点数较少，无需抽稀'); return; }
      if (!t.origPoints || !t.origPoints.length) t.origPoints = t.points.slice();
      t.points = simplifyPointsDP(t.origPoints, 6.0);
      t.simplified = true;
      var stS = trackStats(t); t.dist = stS.dist; t.gain = stS.gain; t.loss = stS.loss;
      DB.putTrack(t);
      if (S.trackLayers[t.id]) { S.map.removeLayer(S.trackLayers[t.id]); showTrackOnMap(t); }
      renderTrackDetail(t);
      toast('已开启抽稀平滑：' + before + ' 点 → ' + t.points.length + ' 点');
    };
    on('tdShare', function () { shareCard(t); });
    on('tdVis', function () {
      var on = !trackVisible(t);
      setTrackVisible(t, on, !on);
      if (on) { S.follow = false; $('btnLocate').classList.remove('on'); }
      toast(on ? '已显示在地图上' : '已从地图上隐藏');
    });
    on('tdNav', function () { startNav(t); });
    on('tdOffline', function () { openTrackOfflineSheet(t); });
    on('tdNavStart', function () {
      var vp = (t.points || []).filter(function (p) { return p && !p.gap && isValidLatLon(p.la, p.lo); });
      if (!vp.length) { toast('轨迹暂无有效坐标'); return; }
      openExternalNavDialog({ la: vp[0].la, lo: vp[0].lo, name: (t.name || '轨迹') + ' · 起点' });
    });
    on('tdNavEnd', function () {
      var vp = (t.points || []).filter(function (p) { return p && !p.gap && isValidLatLon(p.la, p.lo); });
      if (!vp.length) { toast('轨迹暂无有效坐标'); return; }
      var lastP = vp[vp.length - 1];
      openExternalNavDialog({ la: lastP.la, lo: lastP.lo, name: (t.name || '轨迹') + ' · 终点' });
    });
    on('tdDelete', function () {
      dialog({ title: '删除轨迹', msg: t.name, ok: '删除', danger: true }).then(function (ok) {
        if (!ok) return;
        DB.delTrack(t.id);
        S.tracks = S.tracks.filter(function (x) { return x.id !== t.id; });
        if (S.trackLayers[t.id]) { S.map.removeLayer(S.trackLayers[t.id]); delete S.trackLayers[t.id]; }
        renderTracks();
      });
    });
    body.querySelectorAll('[data-ph]').forEach(function (img) {
      img.onclick = function () {
        var ph = S.photos.filter(function (x) { return x.id === img.dataset.ph; })[0];
        if (!ph) return;
        var src = photoSrc(ph.thumb);
        if (NATIVE && ph.file) { var big = N.getPhoto(ph.file); if (big) src = 'data:image/jpeg;base64,' + big; }
        openViewer(ph, src);
      };
    });
  }

  function renderRecSheet() {
    if (!S.rec) return;
    var d = Geo.trackDist(S.rec.points);
    var h = '<h3>正在记录</h3>' +
      '<div class="row"><div class="grow"><b>' + Geo.fmtKm(d) + ' 公里</b><small>已用时 ' +
      Geo.fmtDur(activeMs()) + ' · ' + S.rec.points.length + ' 个点' +
      (S.rec.drop ? ' · 丢弃 ' + S.rec.drop : '') + '</small></div></div>' +
      (S.rec.paused
        ? '<button class="btn-wide" id="btnResume">继续记录</button>'
        : '<button class="btn-wide" id="btnPause">暂停</button>') +
      '<button class="btn-ghost danger" id="btnStop">结束并保存</button>' +
      '<button class="btn-ghost" id="btnGallery">从相册加一张照片</button>' +
      '<button class="btn-ghost" id="btnDiscard">丢弃本次记录</button>';
    openSheet(h);
    var g = $('btnGallery');
    if (g) g.onclick = function () { if (NATIVE) N.pickPhoto(); else toast('仅 App 内可用'); };
    var p = $('btnPause'); if (p) p.onclick = pauseRec;
    var r = $('btnResume'); if (r) r.onclick = resumeRec;
    $('btnStop').onclick = function () { stopRec(true); };
    $('btnDiscard').onclick = function () {
      dialog({ title: '丢弃这次记录', msg: '这段轨迹不会保存', ok: '丢弃', danger: true })
        .then(function (ok) { if (ok) stopRec(false); });
    };
  }

  /* ---------- 路点（16 专业户外图标 · 8 色 · 文件夹 · 准星精调移动 · 直线导航） ---------- */
  var WPT_ICONS = [
    { id: 'camp',    name: '营地',   svg: '<path d="M3 19L12 4l9 15H3z"/><path d="M9.5 19L12 13l2.5 6"/>' },
    { id: 'water',   name: '水源',   svg: '<path d="M12 3s6 6.8 6 11a6 6 0 1 1-12 0c0-4.2 6-11 6-11z"/>' },
    { id: 'peak',    name: '山顶',   svg: '<path d="M3 18l6-10 4 6 3-4 5 8H3z"/>' },
    { id: 'fork',    name: '岔路口', svg: '<path d="M12 20v-7"/><path d="M12 13L6 7"/><path d="M12 13l6-6"/><polyline points="6 11 6 7 10 7"/><polyline points="14 7 18 7 18 11"/>' },
    { id: 'supply',  name: '补给',   svg: '<path d="M6 7h12l-1 12H7L6 7z"/><path d="M9 7V5a3 3 0 0 1 6 0v2"/>' },
    { id: 'danger',  name: '危险',   svg: '<path d="M12 3L2 20h20L12 3z"/><line x1="12" y1="10" x2="12" y2="14"/><circle cx="12" cy="17" r="0.8"/>' },
    { id: 'view',    name: '观景点', svg: '<path d="M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12z"/><circle cx="12" cy="12" r="2.8"/>' },
    { id: 'parking', name: '停车',   svg: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="M10 16V8h3a2.5 2.5 0 0 1 0 5h-3"/>' },
    { id: 'shelter', name: '避难所', svg: '<path d="M3 11l9-7 9 7"/><path d="M5 10v9h14v-9"/>' },
    { id: 'signal',  name: '信号点', svg: '<path d="M5 12.5a9.5 9.5 0 0 1 14 0"/><path d="M8.5 16a5 5 0 0 1 7 0"/><circle cx="12" cy="19" r="1"/>' },
    { id: 'stream',  name: '溪流',   svg: '<path d="M3 9c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/><path d="M3 15c2-2 4-2 6 0s4 2 6 0 4-2 6 0"/>' },
    { id: 'bridge',  name: '桥梁',   svg: '<path d="M3 14h18"/><path d="M5 14c1.5-4 12.5-4 14 0"/><line x1="6" y1="14" x2="6" y2="19"/><line x1="18" y1="14" x2="18" y2="19"/>' },
    { id: 'medical', name: '救援',   svg: '<rect x="4" y="4" width="16" height="16" rx="3"/><line x1="12" y1="8" x2="12" y2="16"/><line x1="8" y1="12" x2="16" y2="12"/>' },
    { id: 'toilet',  name: '卫生间', svg: '<circle cx="9" cy="6" r="1.8"/><path d="M7 10h4v5H9.5v4h-1v-4H7v-5z"/><circle cx="16" cy="6" r="1.8"/><path d="M14 10h4l1 5h-2v4h-2v-4h-2l1-5z"/>' },
    { id: 'start',   name: '起点',   svg: '<circle cx="12" cy="12" r="7"/><polygon points="10 9 16 12 10 15 10 9" fill="#ffffff"/>' },
    { id: 'flag',    name: '终点',   svg: '<line x1="6" y1="4" x2="6" y2="20"/><path d="M6 5h11l-2.5 4L17 13H6"/>' }
  ];

  var WPT_COLORS = ['#0071e3', '#06B6D4', '#FC4C02', '#30D158', '#FF453A', '#AF52DE', '#FF9F0A', '#2C2C2E'];

  var S_HIDDEN_WPT_FOLDERS = {};
  try { S_HIDDEN_WPT_FOLDERS = JSON.parse(localStorage.getItem('wpt_hidden_folders') || '{}'); } catch (e) {}
  var S_MOVING_WPT = null;
  var S_WPT_NAV = null;
  var S_WPT_NAV_LINE = null;
  var S_CROSSHAIR_ON = localStorage.getItem('crosshair_on') === '1';

  function getWptIconMeta(id) {
    for (var i = 0; i < WPT_ICONS.length; i++) if (WPT_ICONS[i].id === id) return WPT_ICONS[i];
    return WPT_ICONS[2]; // default peak
  }

  function wptIcon(w) {
    var meta = getWptIconMeta(w && w.icon);
    var col = (w && w.color) || '#FC4C02';
    var z = (S && S.map) ? S.map.getZoom() : 15;
    var scaleCls = z <= 12.5 ? 'pin-xs' : (z < 15 ? 'pin-sm' : '');
    var showName = (!w || w.showName !== false) && z > 12.5;
    var lbl = (showName && w && w.name) ? '<div class="wpt-label">' + Geo.esc(w.name) + '</div>' : '';
    return L.divIcon({
      className: '',
      iconSize: [34, 42],
      iconAnchor: [17, 38],
      html: '<div class="wpt-pin ' + scaleCls + '"><div class="wpt-pin-head" style="background:' + col + '">' +
            '<svg viewBox="0 0 24 24">' + meta.svg + '</svg></div>' + lbl + '</div>'
    });
  }

  function addWpt(latlng) {
    var w = undisp(latlng.lat, latlng.lng);
    openWptEditor({
      id: 'w' + Date.now(),
      name: '',
      folder: (S.rec && S.rec.name) ? S.rec.name : '默认文件夹',
      trackId: (S.rec && S.rec.id) ? S.rec.id : '',
      icon: 'peak',
      color: '#FC4C02',
      note: '',
      la: w[0],
      lo: w[1],
      t: Date.now()
    }, true);
  }

  var S_WPT_CUSTOM_FOLDERS = [];
  try { S_WPT_CUSTOM_FOLDERS = JSON.parse(localStorage.getItem('wpt_custom_folders') || '[]'); } catch (e) {}
  function allWptFolderNames() {
    var list = ['默认文件夹', '水源补给', '露营营地', '山顶垭口', '危险路段'];
    S_WPT_CUSTOM_FOLDERS.forEach(function (f) { if (f && list.indexOf(f) < 0) list.push(f); });
    S.wpts.forEach(function (x) { if (x.folder && list.indexOf(x.folder) < 0) list.push(x.folder); });
    return list;
  }

  function openWptEditor(wpt, isNew) {
    var selIcon = wpt.icon || 'peak';
    var selColor = wpt.color || '#FC4C02';
    var folders = allWptFolderNames();
    var isCustomCol = WPT_COLORS.indexOf(selColor) < 0;

    var h = '<h3>' + (isNew ? '新建户外路点' : '编辑路点') + '</h3>' +
      '<input class="searchInput" id="weName" placeholder="路点名称（如：小溪取水点）" value="' + Geo.esc(wpt.name || '') + '" style="margin-bottom:8px">' +
      '<input class="searchInput" id="weFolder" placeholder="所属文件夹（点下方快捷选择或输入新名）" value="' + Geo.esc(wpt.folder || '默认文件夹') + '" style="margin-bottom:6px">' +
      '<div class="chips" style="margin-bottom:8px">' +
      folders.map(function (fn) {
        return '<button type="button" class="chip we-fchip ' + ((wpt.folder || '默认文件夹') === fn ? 'on' : '') + '" data-wfchip="' + Geo.esc(fn) + '">' + Geo.esc(fn) + '</button>';
      }).join('') + '</div>' +
      '<input class="searchInput" id="weNote" placeholder="备注说明（可选）" value="' + Geo.esc(wpt.note || '') + '" style="margin-bottom:10px">' +
      '<div class="section">选择颜色</div><div class="wpt-color-row">' +
      WPT_COLORS.map(function (c) {
        return '<button class="wpt-color-dot ' + (c === selColor ? 'sel' : '') + '" data-wc="' + c + '" style="background:' + c + '"></button>';
      }).join('') +
      '<button type="button" class="wpt-color-dot wpt-color-wheel ' + (isCustomCol ? 'sel' : '') + '" id="weWheelLbl" title="自定义调色盘" style="--wheel-cur:' + selColor + '"></button></div>' +
      '<div class="wpt-cp-panel hidden" id="weCpPanel">' +
        '<div class="wpt-cp-head"><span>自定义颜色</span><span class="wpt-cp-preview"><i class="wpt-cp-swatch" id="weCpSwatch" style="background:' + selColor + '"></i><em id="weCpHex" style="font-style:normal">' + selColor.toUpperCase() + '</em></span></div>' +
        '<input type="range" class="wpt-cp-slider hue" id="weCpHue" min="0" max="360" value="18"/>' +
        '<input type="range" class="wpt-cp-slider lit" id="weCpLit" min="22" max="78" value="52"/>' +
        '<div class="wpt-cp-presets" id="weCpPresets">' +
          ['#ef4444','#f97316','#f59e0b','#84cc16','#22c55e','#14b8a6','#06b6d4','#3b82f6','#6366f1','#a855f7','#ec4899','#ffffff'].map(function (c) {
            return '<button type="button" data-cp="' + c + '" style="background:' + c + '"></button>';
          }).join('') +
        '</div>' +
      '</div>' +
      '<div class="section">选择图标（16 种户外矢量）</div><div class="wpt-icon-grid">' +
      WPT_ICONS.map(function (ic) {
        return '<button class="wpt-icon-opt ' + (ic.id === selIcon ? 'sel' : '') + '" data-wi="' + ic.id + '">' +
          '<svg viewBox="0 0 24 24">' + ic.svg + '</svg><span>' + ic.name + '</span></button>';
      }).join('') + '</div>' +
      '<button class="btn-wide" id="weSave">' + (isNew ? '保存路点' : '保存修改') + '</button>';

    openSheet(h);

    document.querySelectorAll('.we-fchip').forEach(function (fc) {
      fc.onclick = function () {
        $('weFolder').value = fc.dataset.wfchip;
        document.querySelectorAll('.we-fchip').forEach(function (x) { x.classList.toggle('on', x === fc); });
      };
    });
    var wheelLbl = $('weWheelLbl'), cpPanel = $('weCpPanel');
    function hslToHex(h, s, l) {
      s /= 100; l /= 100;
      var k = function (n) { return (n + h / 30) % 12; };
      var a = s * Math.min(l, 1 - l);
      var f = function (n) { return Math.round(255 * (l - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))))); };
      return '#' + [f(0), f(8), f(4)].map(function (v) { return ('0' + v.toString(16)).slice(-2); }).join('');
    }
    function applyCustomColor(hex) {
      selColor = hex;
      document.querySelectorAll('.wpt-color-dot').forEach(function (x) { x.classList.remove('sel'); });
      if (wheelLbl) { wheelLbl.classList.add('sel'); wheelLbl.style.setProperty('--wheel-cur', hex); }
      if ($('weCpSwatch')) $('weCpSwatch').style.background = hex;
      if ($('weCpHex')) $('weCpHex').textContent = hex.toUpperCase();
    }
    if (wheelLbl && cpPanel) {
      wheelLbl.onclick = function () { cpPanel.classList.toggle('hidden'); };
      var hueInp = $('weCpHue'), litInp = $('weCpLit');
      function updateHsl() {
        var h = Number(hueInp.value), l = Number(litInp.value);
        if (litInp) litInp.style.setProperty('--cp-mid', hslToHex(h, 88, 52));
        applyCustomColor(hslToHex(h, 88, l));
      }
      if (hueInp) hueInp.oninput = updateHsl;
      if (litInp) litInp.oninput = updateHsl;
      cpPanel.querySelectorAll('[data-cp]').forEach(function (b) {
        b.onclick = function () { applyCustomColor(b.dataset.cp); };
      });
    }
    document.querySelectorAll('.wpt-color-dot[data-wc]').forEach(function (b) {
      b.onclick = function () {
        document.querySelectorAll('.wpt-color-dot').forEach(function (x) { x.classList.remove('sel'); });
        b.classList.add('sel'); selColor = b.dataset.wc;
      };
    });
    document.querySelectorAll('.wpt-icon-opt').forEach(function (b) {
      b.onclick = function () {
        document.querySelectorAll('.wpt-icon-opt').forEach(function (x) { x.classList.remove('sel'); });
        b.classList.add('sel'); selIcon = b.dataset.wi;
      };
    });
    $('weSave').onclick = function () {
      var nm = ($('weName').value || '').trim() || getWptIconMeta(selIcon).name;
      wpt.name = nm;
      wpt.folder = ($('weFolder').value || '').trim() || '默认文件夹';
      wpt.note = ($('weNote').value || '').trim();
      wpt.icon = selIcon;
      wpt.color = selColor;
      if (isNew) S.wpts.push(wpt);
      DB.putWpt(wpt);
      drawWpts();
      closeSheet();
      toast(isNew ? '已添加路点：' + nm : '路点已更新');
    };
  }

  function startMoveWaypoint(w) {
    S_MOVING_WPT = w;
    closeSheet();
    S.follow = false;
    $('btnLocate').classList.remove('on');
    S.map.setView(disp(w.la, w.lo), Math.max(S.map.getZoom(), 16));
    $('crosshair').classList.remove('hidden');
    $('moveWptBar').classList.remove('hidden');
    $('moveWptHint').textContent = '拖动地图将准星对准「' + w.name + '」的新位置';
  }

  function calcBearingDeg(la1, lo1, la2, lo2) {
    var r = Math.PI / 180;
    var y = Math.sin((lo2 - lo1) * r) * Math.cos(la2 * r);
    var x = Math.cos(la1 * r) * Math.sin(la2 * r) - Math.sin(la1 * r) * Math.cos(la2 * r) * Math.cos((lo2 - lo1) * r);
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }

  function bearingLabel(deg) {
    var dirs = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];
    return dirs[Math.round(deg / 45) % 8] + ' ' + Math.round(deg) + '°';
  }

  function startWptNav(w) {
    S_WPT_NAV = w;
    closeSheet();
    updateWptNavLine();
    toast('已开启直线引导至「' + w.name + '」');
  }

  function updateWptNavLine() {
    if (S_WPT_NAV_LINE) { S.map.removeLayer(S_WPT_NAV_LINE); S_WPT_NAV_LINE = null; }
    if (!S_WPT_NAV || !S.lastFix) return;
    var a = [S.lastFix.la, S.lastFix.lo], b = [S_WPT_NAV.la, S_WPT_NAV.lo];
    S_WPT_NAV_LINE = L.polyline([disp(a[0], a[1]), disp(b[0], b[1])], {
      color: '#0071e3', weight: 3, dashArray: '6, 8', opacity: 0.9
    }).addTo(S.map);
    var d = Geo.dist([a[0], a[1]], [b[0], b[1]]);
    var brg = calcBearingDeg(a[0], a[1], b[0], b[1]);
    $('navBanner').classList.add('on');
    $('navRemain').textContent = (d >= 1000 ? (d / 1000).toFixed(2) + ' km' : Math.round(d) + ' m');
    $('navOff').textContent = '直线前往「' + S_WPT_NAV.name + '」· ' + bearingLabel(brg);
  }

  var S_WPT_ONLY_PHOTO = false;
  function wptPhotoThumb(w) {
    if (w && w.thumb) return w.thumb;
    var found = (S.photos || []).filter(function (ph) { return ph.wptId === w.id; })[0];
    return found ? found.thumb : null;
  }
  var S_WPT_Q = '';
  var S_WPT_SCOPE = 'all';
  var S_WPT_BATCH = false;
  var S_WPT_SEL = {};

  function getSelectedWpts() {
    return S.wpts.filter(function (w) { return !!S_WPT_SEL[w.id]; });
  }

  function exportBatchWptsGPX(list) {
    if (!list || !list.length) return;
    var out = '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="山脊" xmlns="http://www.topografix.com/GPX/1/1">\n';
    list.forEach(function (w) {
      out += '<wpt lat="' + w.la.toFixed(7) + '" lon="' + w.lo.toFixed(7) + '"><name>' +
        Geo.esc(w.name || '路点') + '</name>' +
        (w.note ? '<desc>' + Geo.esc(w.note) + '</desc>' : '') +
        (w.icon ? '<sym>' + Geo.esc(w.icon) + '</sym>' : '') +
        (w.t ? '<time>' + Geo.iso(w.t) + '</time>' : '') + '</wpt>\n';
    });
    out += '</gpx>\n';
    var d = new Date();
    var ds = d.getFullYear() + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0');
    var fn = '山脊路点-' + list.length + '个-' + ds + '.gpx';
    var mime = 'application/gpx+xml';
    if (NATIVE && typeof N.shareTextFile === 'function') {
      N.shareTextFile(fn, mime, out);
    } else if (NATIVE && typeof N.exportFile === 'function') {
      N.exportFile(fn, mime, out);
    } else {
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([out], { type: mime }));
      a.download = fn;
      a.click();
    }
    toast('已导出 ' + list.length + ' 个路点 GPX');
  }

  function openBatchStyleSheet(selList) {
    if (!selList || !selList.length) return;
    var pickIcon = '';
    var pickColor = '';
    var pickShowName = 'keep'; // 'keep' | 'show' | 'hide'
    var customHex = '#FC4C02';

    var h = '<h3>批量改样式（已选 ' + selList.length + ' 个）</h3>' +
      '<div class="section" style="margin-top:4px">地图名称标签</div>' +
      '<div class="seg" style="margin-bottom:12px">' +
        '<button type="button" class="segBtn on" data-bsn="keep">保持原样</button>' +
        '<button type="button" class="segBtn" data-bsn="show">全部显示</button>' +
        '<button type="button" class="segBtn" data-bsn="hide">全部隐藏</button>' +
      '</div>' +
      '<div class="section">路点颜色</div>' +
      '<div class="wpt-color-row" style="margin-bottom:8px">' +
        '<button type="button" class="chip on" id="bsColKeep" style="height:30px;padding:0 10px;margin:0">保持原样</button>' +
        WPT_COLORS.map(function (c) {
          return '<button type="button" class="wpt-color-dot" data-bsc="' + c + '" style="background:' + c + '"></button>';
        }).join('') +
        '<button type="button" class="wpt-color-dot wpt-color-wheel" id="bsWheelLbl" title="自定义颜色" style="--wheel-cur:' + customHex + '"></button>' +
      '</div>' +
      '<div class="wpt-cp-panel hidden" id="bsCpPanel">' +
        '<div class="wpt-cp-head"><span>自定义颜色</span><span class="wpt-cp-preview"><i class="wpt-cp-swatch" id="bsCpSwatch" style="background:' + customHex + '"></i><em id="bsCpHex" style="font-style:normal">' + customHex + '</em></span></div>' +
        '<input type="range" class="wpt-cp-slider hue" id="bsCpHue" min="0" max="360" value="18"/>' +
        '<input type="range" class="wpt-cp-slider lit" id="bsCpLit" min="22" max="78" value="52"/>' +
        '<div class="wpt-cp-presets" id="bsCpPresets">' +
          ['#ef4444','#f97316','#f59e0b','#84cc16','#22c55e','#14b8a6','#06b6d4','#3b82f6','#6366f1','#a855f7','#ec4899','#ffffff'].map(function (c) {
            return '<button type="button" data-bscp="' + c + '" style="background:' + c + '"></button>';
          }).join('') +
        '</div>' +
      '</div>' +
      '<div class="section">路点图标（16 种户外矢量）</div>' +
      '<div class="chips" style="margin-bottom:8px"><button type="button" class="chip on" id="bsIconKeep">保持原样</button></div>' +
      '<div class="wpt-icon-grid" style="margin-bottom:14px">' +
        WPT_ICONS.map(function (ic) {
          return '<button type="button" class="wpt-icon-opt" data-bsi="' + ic.id + '">' +
            '<svg viewBox="0 0 24 24">' + ic.svg + '</svg><span>' + ic.name + '</span></button>';
        }).join('') +
      '</div>' +
      '<div style="display:grid;grid-template-columns:1fr 2fr;gap:8px">' +
        '<button type="button" class="btn-ghost" id="bsCancel" style="margin:0">返回</button>' +
        '<button type="button" class="btn-wide" id="bsApply" style="margin:0">应用到 ' + selList.length + ' 个路点</button>' +
      '</div>';

    openSheet(h, true, true);

    function hsl2hex(hv, sv, lv) {
      sv /= 100; lv /= 100;
      var k = function (n) { return (n + hv / 30) % 12; };
      var a = sv * Math.min(lv, 1 - lv);
      var f = function (n) { return Math.round(255 * (lv - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1))))).toString(16).padStart(2, '0'); };
      return '#' + f(0) + f(8) + f(4);
    }

    document.querySelectorAll('[data-bsn]').forEach(function (b) {
      b.onclick = function () {
        pickShowName = b.dataset.bsn;
        document.querySelectorAll('[data-bsn]').forEach(function (x) { x.classList.toggle('on', x === b); });
      };
    });

    function setPickColor(hex, fromWheel) {
      pickColor = hex;
      if ($('bsColKeep')) $('bsColKeep').classList.toggle('on', !hex);
      document.querySelectorAll('[data-bsc]').forEach(function (d) { d.classList.toggle('sel', !fromWheel && d.dataset.bsc === hex); });
      if ($('bsWheelLbl')) {
        $('bsWheelLbl').classList.toggle('sel', !!fromWheel && !!hex);
        if (hex) $('bsWheelLbl').style.setProperty('--wheel-cur', hex);
      }
      if (hex && $('bsCpSwatch')) $('bsCpSwatch').style.background = hex;
      if (hex && $('bsCpHex')) $('bsCpHex').textContent = hex.toUpperCase();
    }

    if ($('bsColKeep')) $('bsColKeep').onclick = function () {
      setPickColor('', false);
      if ($('bsCpPanel')) $('bsCpPanel').classList.add('hidden');
    };
    document.querySelectorAll('[data-bsc]').forEach(function (d) {
      d.onclick = function () {
        setPickColor(d.dataset.bsc, false);
        if ($('bsCpPanel')) $('bsCpPanel').classList.add('hidden');
      };
    });
    if ($('bsWheelLbl')) $('bsWheelLbl').onclick = function () {
      var p = $('bsCpPanel');
      if (p) p.classList.toggle('hidden');
      if (!pickColor) setPickColor(customHex, true);
    };
    function syncBsSlider() {
      var hv = +($('bsCpHue') ? $('bsCpHue').value : 18);
      var lv = +($('bsCpLit') ? $('bsCpLit').value : 52);
      customHex = hsl2hex(hv, 88, lv);
      setPickColor(customHex, true);
    }
    if ($('bsCpHue')) $('bsCpHue').oninput = syncBsSlider;
    if ($('bsCpLit')) $('bsCpLit').oninput = syncBsSlider;
    document.querySelectorAll('[data-bscp]').forEach(function (b) {
      b.onclick = function () { customHex = b.dataset.bscp; setPickColor(customHex, true); };
    });

    if ($('bsIconKeep')) $('bsIconKeep').onclick = function () {
      pickIcon = '';
      $('bsIconKeep').classList.add('on');
      document.querySelectorAll('[data-bsi]').forEach(function (x) { x.classList.remove('sel'); });
    };
    document.querySelectorAll('[data-bsi]').forEach(function (b) {
      b.onclick = function () {
        pickIcon = b.dataset.bsi;
        if ($('bsIconKeep')) $('bsIconKeep').classList.remove('on');
        document.querySelectorAll('[data-bsi]').forEach(function (x) { x.classList.toggle('sel', x === b); });
      };
    });

    if ($('bsCancel')) $('bsCancel').onclick = function () { renderWptFolders(true); };
    if ($('bsApply')) $('bsApply').onclick = function () {
      if (!pickIcon && !pickColor && pickShowName === 'keep') {
        toast('未选择要修改的样式项');
        return;
      }
      selList.forEach(function (w) {
        if (pickIcon) w.icon = pickIcon;
        if (pickColor) w.color = pickColor;
        if (pickShowName === 'show') w.showName = true;
        else if (pickShowName === 'hide') w.showName = false;
        if (typeof DB !== 'undefined' && DB.putWpt) DB.putWpt(w);
      });
      drawWpts();
      toast('已更新 ' + selList.length + ' 个路点样式');
      renderWptFolders(true);
    };
  }

  function openBatchRenameSheet(selList) {
    if (!selList || !selList.length) return;
    var mode = 'seq'; // 'seq' | 'same'
    var pad2 = true;
    var h = '<h3>批量重命名（已选 ' + selList.length + ' 个）</h3>' +
      '<div class="seg" style="margin-bottom:10px">' +
        '<button type="button" class="segBtn on" data-brm="seq">前缀 + 序号</button>' +
        '<button type="button" class="segBtn" data-brm="same">统一名称</button>' +
      '</div>' +
      '<input class="searchInput" id="brPrefix" placeholder="输入名称前缀（如：上虞线）" value="" style="margin-bottom:8px">' +
      '<div id="brSeqOpts" style="display:grid;grid-template-columns:1fr auto;gap:8px;align-items:center;margin-bottom:10px">' +
        '<input class="searchInput" id="brStart" type="number" min="0" max="9999" value="1" placeholder="起始序号" style="margin:0">' +
        '<button type="button" class="chip on" id="brPad" style="height:38px;padding:0 12px;margin:0">补零 (01, 02)</button>' +
      '</div>' +
      '<div class="wpt-batch-preview" id="brPreview">请输入名称查看预览</div>' +
      '<div style="display:grid;grid-template-columns:1fr 2fr;gap:8px;margin-top:12px">' +
        '<button type="button" class="btn-ghost" id="brCancel" style="margin:0">返回</button>' +
        '<button type="button" class="btn-wide" id="brApply" style="margin:0">应用重命名</button>' +
      '</div>';

    openSheet(h, true, true);

    function makeName(prefix, idx, startNum) {
      if (mode === 'same') return prefix;
      var num = startNum + idx;
      var numStr = pad2 ? String(num).padStart(2, '0') : String(num);
      return prefix ? (prefix + ' ' + numStr) : numStr;
    }

    function updatePreview() {
      var prefix = ($('brPrefix') ? $('brPrefix').value : '').trim();
      var startNum = parseInt($('brStart') ? $('brStart').value : '1', 10);
      if (isNaN(startNum)) startNum = 1;
      var pv = $('brPreview');
      if (!pv) return;
      if (!prefix && mode === 'same') {
        pv.textContent = '请输入统一名称';
        return;
      }
      var samples = [];
      var n = Math.min(3, selList.length);
      for (var i = 0; i < n; i++) samples.push(makeName(prefix, i, startNum));
      pv.textContent = '预览：' + samples.join('、') + (selList.length > 3 ? ' …（共 ' + selList.length + ' 个）' : '');
    }

    document.querySelectorAll('[data-brm]').forEach(function (b) {
      b.onclick = function () {
        mode = b.dataset.brm;
        document.querySelectorAll('[data-brm]').forEach(function (x) { x.classList.toggle('on', x === b); });
        if ($('brSeqOpts')) $('brSeqOpts').style.display = (mode === 'seq') ? 'grid' : 'none';
        if ($('brPrefix')) $('brPrefix').placeholder = (mode === 'seq') ? '输入名称前缀（如：上虞线）' : '输入统一名称（如：打卡点）';
        updatePreview();
      };
    });
    if ($('brPrefix')) $('brPrefix').oninput = updatePreview;
    if ($('brStart')) $('brStart').oninput = updatePreview;
    if ($('brPad')) $('brPad').onclick = function () {
      pad2 = !pad2;
      $('brPad').classList.toggle('on', pad2);
      $('brPad').textContent = pad2 ? '补零 (01, 02)' : '不补零 (1, 2)';
      updatePreview();
    };
    updatePreview();

    if ($('brCancel')) $('brCancel').onclick = function () { renderWptFolders(true); };
    if ($('brApply')) $('brApply').onclick = function () {
      var prefix = ($('brPrefix') ? $('brPrefix').value : '').trim();
      var startNum = parseInt($('brStart') ? $('brStart').value : '1', 10);
      if (isNaN(startNum)) startNum = 1;
      if (!prefix && mode === 'same') { toast('请输入新名称'); return; }
      selList.forEach(function (w, i) {
        w.name = makeName(prefix, i, startNum);
        if (typeof DB !== 'undefined' && DB.putWpt) DB.putWpt(w);
      });
      drawWpts();
      toast('已重命名 ' + selList.length + ' 个路点');
      renderWptFolders(true);
    };
  }

  function openBatchFolderSheet(selList) {
    if (!selList || !selList.length) return;
    var folders = allWptFolderNames();
    var cur = (selList[0] && selList[0].folder) || '默认文件夹';
    var h = '<h3>批量移动文件夹（已选 ' + selList.length + ' 个）</h3>' +
      '<input class="searchInput" id="bfTarget" placeholder="选择下方文件夹或输入新文件夹名" value="' + Geo.esc(cur) + '" style="margin-bottom:8px">' +
      '<div class="chips" style="margin-bottom:14px">' +
        folders.map(function (fn) {
          return '<button type="button" class="chip bf-fchip ' + (cur === fn ? 'on' : '') + '" data-bfchip="' + Geo.esc(fn) + '">' + Geo.esc(fn) + '</button>';
        }).join('') +
      '</div>' +
      '<div style="display:grid;grid-template-columns:1fr 2fr;gap:8px">' +
        '<button type="button" class="btn-ghost" id="bfCancel" style="margin:0">返回</button>' +
        '<button type="button" class="btn-wide" id="bfApply" style="margin:0">移动到此文件夹</button>' +
      '</div>';

    openSheet(h, true, true);

    document.querySelectorAll('.bf-fchip').forEach(function (fc) {
      fc.onclick = function () {
        if ($('bfTarget')) $('bfTarget').value = fc.dataset.bfchip;
        document.querySelectorAll('.bf-fchip').forEach(function (x) { x.classList.toggle('on', x === fc); });
      };
    });
    if ($('bfCancel')) $('bfCancel').onclick = function () { renderWptFolders(true); };
    if ($('bfApply')) $('bfApply').onclick = function () {
      var target = ($('bfTarget') ? $('bfTarget').value : '').trim();
      if (!target) { toast('请输入或选择目标文件夹'); return; }
      if (S_WPT_CUSTOM_FOLDERS.indexOf(target) < 0 && ['默认文件夹', '水源补给', '露营营地', '山顶垭口', '危险提醒'].indexOf(target) < 0) {
        S_WPT_CUSTOM_FOLDERS.push(target);
        try { localStorage.setItem('wpt_custom_folders', JSON.stringify(S_WPT_CUSTOM_FOLDERS)); } catch (e) {}
      }
      selList.forEach(function (w) {
        w.folder = target;
        if (typeof DB !== 'undefined' && DB.putWpt) DB.putWpt(w);
      });
      drawWpts();
      toast('已移动 ' + selList.length + ' 个路点到「' + target + '」');
      renderWptFolders(true);
    };
  }

  function renderWptFolders(fromHub) {
    S.dataTab = 'wpts';
    SHEET_RENDER = function () { renderWptFolders(true); };
    var indepCnt = S.wpts.filter(function (w) { return !w.trackId; }).length;
    var boundCnt = S.wpts.length - indepCnt;
    var photoWptCnt = S.wpts.filter(function (w) { return !!wptPhotoThumb(w); }).length;
    var list = S.wpts;
    if (S_WPT_SCOPE === 'indep') list = list.filter(function (w) { return !w.trackId; });
    else if (S_WPT_SCOPE === 'bound') list = list.filter(function (w) { return !!w.trackId; });
    if (S_WPT_ONLY_PHOTO) list = list.filter(function (w) { return !!wptPhotoThumb(w); });
    var q = (S_WPT_Q || '').trim().toLowerCase();
    if (q) {
      list = list.filter(function (w) {
        return (w.name || '').toLowerCase().indexOf(q) >= 0 ||
               (w.folder || '').toLowerCase().indexOf(q) >= 0 ||
               (w.note || '').toLowerCase().indexOf(q) >= 0;
      });
    }
    var groups = {};
    if (!q && !S_WPT_ONLY_PHOTO) {
      S_WPT_CUSTOM_FOLDERS.forEach(function (cf) { if (cf && !groups[cf]) groups[cf] = []; });
    }
    list.forEach(function (w) {
      var f = w.folder || '默认文件夹';
      (groups[f] = groups[f] || []).push(w);
    });
    var keys = Object.keys(groups);
    var selCount = getSelectedWpts().length;
    var visAllSel = list.length > 0 && list.every(function (w) { return !!S_WPT_SEL[w.id]; });

    var h = '<h3>我的数据</h3>' + dataTabBarHtml('wpts') +
      '<input class="searchInput" id="wptSearch" placeholder="搜索路点名、文件夹或备注…" value="' + Geo.esc(S_WPT_Q) + '" style="margin-bottom:8px">' +
      '<div class="chips" style="margin-bottom:10px">' +
      '<button class="chip ' + (S_WPT_SCOPE === 'all' && !S_WPT_ONLY_PHOTO ? 'on' : '') + '" id="wfAll">全部 (' + S.wpts.length + ')</button>' +
      '<button class="chip ' + (S_WPT_SCOPE === 'indep' ? 'on' : '') + '" id="wfIndep">独立路点 (' + indepCnt + ')</button>' +
      '<button class="chip ' + (S_WPT_SCOPE === 'bound' ? 'on' : '') + '" id="wfBound">轨迹附带 (' + boundCnt + ')</button>' +
      '<button class="chip ' + (S_WPT_ONLY_PHOTO ? 'on' : '') + '" id="wfPhoto">含照片 (' + photoWptCnt + ')</button>' +
      '</div>';

    if (S_WPT_BATCH) {
      h += '<div class="wpt-batch-head">' +
        '<span class="wpt-batch-cnt">已选 <b>' + selCount + '</b> / ' + list.length + '</span>' +
        '<div class="wf-acts">' +
          '<button type="button" class="wf-mini-btn" id="wbSelAll">' + (visAllSel ? '取消全选' : '全选') + '</button>' +
          '<button type="button" class="wf-mini-btn" id="wbInvert">反选</button>' +
          '<button type="button" class="segBtn on" id="wbDone" style="flex:0 0 auto;padding:0 11px;height:28px;font-size:11.5px">完成</button>' +
        '</div>' +
      '</div>';
    } else {
      h += '<div class="wpt-toolbar-grid">' +
        '<button class="btn-ghost" id="btnAddCenterWpt" style="width:100%;margin:0;white-space:nowrap">+ 地图中心加路点</button>' +
        '<button class="btn-ghost" id="btnNewWptFolder" style="width:auto;margin:0;padding:0 12px;white-space:nowrap">+ 文件夹</button>' +
        '<button class="btn-ghost" id="btnBatchWpt" style="width:auto;margin:0;padding:0 12px;white-space:nowrap">批量管理</button>' +
      '</div>';
    }

    if (!keys.length) {
      h += '<div class="empty">还没有路点，长按地图任意位置即可添加</div>';
    } else {
      var collapsedMap = {};
      try { collapsedMap = JSON.parse(localStorage.getItem('wpt_collapsed_folders') || '{}') || {}; } catch (e) {}
      keys.forEach(function (f) {
        var hidden = !!S_HIDDEN_WPT_FOLDERS[f];
        var collapsed = !!collapsedMap[f];
        var canDelEmpty = (groups[f].length === 0 && f !== '默认文件夹');
        var grpAllSel = groups[f].length > 0 && groups[f].every(function (w) { return !!S_WPT_SEL[w.id]; });
        h += '<div class="row wf-head" data-wf="' + Geo.esc(f) + '"><div class="grow"><b><span class="wf-caret">' + (collapsed ? '▸' : '▾') + '</span>' + Geo.esc(f) + '</b><small>' +
          groups[f].length + ' 个路点 · ' + (hidden ? '已隐藏' : '地图显示中') + '</small></div>' +
          '<div class="wf-acts">';
        if (S_WPT_BATCH) {
          if (groups[f].length > 0) {
            h += '<button type="button" class="segBtn ' + (grpAllSel ? 'on' : '') + '" data-wfsel="' + Geo.esc(f) + '" style="flex:0 0 auto;padding:0 10px;height:28px;font-size:11.5px">' +
              (grpAllSel ? '取消本组' : '全选本组') + '</button>';
          }
        } else {
          h += '<button class="wf-mini-btn" data-wfren="' + Geo.esc(f) + '">改名</button>' +
            (canDelEmpty ? '<button class="wf-mini-btn" data-wfdel="' + Geo.esc(f) + '">删</button>' : '') +
            '<button class="segBtn ' + (hidden ? '' : 'on') + '" data-wftog="' + Geo.esc(f) + '" style="flex:0 0 auto;padding:0 11px;height:28px;font-size:11.5px">' +
            (hidden ? '显示' : '隐藏') + '</button>';
        }
        h += '</div></div>';
        if (!collapsed) {
          groups[f].forEach(function (w) {
            var th = wptPhotoThumb(w);
            var isSel = !!S_WPT_SEL[w.id];
            var meta = getWptIconMeta(w.icon);
            var col = w.color || '#FC4C02';
            h += '<div class="row' + (S_WPT_BATCH && isSel ? ' wpt-row-sel' : '') + '" data-wid="' + w.id + '" style="margin-left:14px">' +
              (S_WPT_BATCH ? '<span class="wpt-chk ' + (isSel ? 'on' : '') + '"><svg viewBox="0 0 24 24"><polyline points="20 6 9 17 4 12"/></svg></span>' : '') +
              '<span class="wpt-row-dot" style="background:' + col + '"><svg viewBox="0 0 24 24">' + meta.svg + '</svg></span>' +
              (th ? '<img class="wpt-row-thumb" loading="lazy" decoding="async" src="' + photoSrc(th) + '">' : '') +
              '<div class="grow"><b>' + Geo.esc(w.name) + (w.showName === false ? '<span class="wpt-row-tag">隐名</span>' : '') + '</b><small>' + w.la.toFixed(5) + ', ' + w.lo.toFixed(5) +
              (w.note ? ' · ' + Geo.esc(w.note) : '') + '</small></div>' +
              (S_WPT_BATCH ? '' : '<span class="chev">›</span>') + '</div>';
          });
        }
      });
    }

    if (S_WPT_BATCH) {
      var dis = selCount === 0 ? ' disabled' : '';
      h += '<div class="wpt-batch-spacer"></div><div class="wpt-batch-bar">' +
        '<button type="button" class="wpt-batch-btn" id="wbStyle"' + dis + '>改样式</button>' +
        '<button type="button" class="wpt-batch-btn" id="wbRename"' + dis + '>改名</button>' +
        '<button type="button" class="wpt-batch-btn" id="wbFolder"' + dis + '>移目录</button>' +
        '<button type="button" class="wpt-batch-btn" id="wbExport"' + dis + '>导出</button>' +
        '<button type="button" class="wpt-batch-btn danger" id="wbDelete"' + dis + '>删除</button>' +
      '</div>';
    }

    openSheet(h, !!fromHub, !!fromHub);
    bindDataTabs();
    if ($('wfAll')) $('wfAll').onclick = function () { S_WPT_SCOPE = 'all'; S_WPT_ONLY_PHOTO = false; renderWptFolders(true); };
    if ($('wfIndep')) $('wfIndep').onclick = function () { S_WPT_SCOPE = 'indep'; S_WPT_ONLY_PHOTO = false; renderWptFolders(true); };
    if ($('wfBound')) $('wfBound').onclick = function () { S_WPT_SCOPE = 'bound'; S_WPT_ONLY_PHOTO = false; renderWptFolders(true); };
    if ($('wfPhoto')) $('wfPhoto').onclick = function () { S_WPT_ONLY_PHOTO = !S_WPT_ONLY_PHOTO; renderWptFolders(true); };
    if ($('wptSearch')) {
      $('wptSearch').oninput = function () {
        S_WPT_Q = $('wptSearch').value;
        var pos = $('wptSearch').selectionStart || S_WPT_Q.length;
        renderWptFolders(true);
        var inp = $('wptSearch');
        if (inp) { inp.focus(); try { inp.setSelectionRange(pos, pos); } catch (e) {} }
      };
    }
    if ($('btnBatchWpt')) $('btnBatchWpt').onclick = function () {
      if (!S.wpts.length) { toast('还没有可管理的路点'); return; }
      S_WPT_BATCH = true;
      S_WPT_SEL = {};
      renderWptFolders(true);
    };
    if ($('wbDone')) $('wbDone').onclick = function () {
      S_WPT_BATCH = false;
      S_WPT_SEL = {};
      renderWptFolders(true);
    };
    if ($('wbSelAll')) $('wbSelAll').onclick = function () {
      if (visAllSel) {
        list.forEach(function (w) { delete S_WPT_SEL[w.id]; });
      } else {
        list.forEach(function (w) { S_WPT_SEL[w.id] = true; });
      }
      renderWptFolders(true);
    };
    if ($('wbInvert')) $('wbInvert').onclick = function () {
      list.forEach(function (w) {
        if (S_WPT_SEL[w.id]) delete S_WPT_SEL[w.id];
        else S_WPT_SEL[w.id] = true;
      });
      renderWptFolders(true);
    };
    document.querySelectorAll('[data-wfsel]').forEach(function (btn) {
      btn.onclick = function (e) {
        e.stopPropagation();
        var f = btn.dataset.wfsel;
        var arr = groups[f] || [];
        var allOn = arr.length > 0 && arr.every(function (w) { return !!S_WPT_SEL[w.id]; });
        arr.forEach(function (w) {
          if (allOn) delete S_WPT_SEL[w.id];
          else S_WPT_SEL[w.id] = true;
        });
        renderWptFolders(true);
      };
    });
    if ($('wbStyle')) $('wbStyle').onclick = function () { SHEET_STACK.push(function () { renderWptFolders(true); }); openBatchStyleSheet(getSelectedWpts()); };
    if ($('wbRename')) $('wbRename').onclick = function () { SHEET_STACK.push(function () { renderWptFolders(true); }); openBatchRenameSheet(getSelectedWpts()); };
    if ($('wbFolder')) $('wbFolder').onclick = function () { SHEET_STACK.push(function () { renderWptFolders(true); }); openBatchFolderSheet(getSelectedWpts()); };
    if ($('wbExport')) $('wbExport').onclick = function () {
      var sel = getSelectedWpts();
      if (!sel.length) return;
      var sh = '<h3>导出 ' + sel.length + ' 个路点</h3>' +
        '<div class="row" id="wbExpGpx"><div class="grow"><b>导出为 GPX 文件</b><small>分享到微信 / QQ 或保存到本地</small></div><span class="chev">›</span></div>' +
        '<div class="row" id="wbExpBt"><div class="grow"><b>蓝牙近传给附近队友（无网可用）</b><small>无网直传这 ' + sel.length + ' 个路点</small></div><span class="chev">›</span></div>';
      openSheet(sh, function () { renderWptFolders(true); });
      if ($('wbExpGpx')) $('wbExpGpx').onclick = function () { exportBatchWptsGPX(sel); };
      if ($('wbExpBt')) $('wbExpBt').onclick = function () {
        openBtSendSheet({ v: 1, app: 'ridge', kind: 'wpts', wpts: sel }, sel.length + ' 个路点');
      };
    };
    if ($('wbDelete')) $('wbDelete').onclick = function () {
      var sel = getSelectedWpts();
      if (!sel.length) return;
      dialog({ title: '批量删除路点', msg: '确定删除选中的 ' + sel.length + ' 个路点？此操作不可撤销。', ok: '删除', danger: true })
        .then(function (ok) {
          if (!ok) return;
          var rm = {};
          sel.forEach(function (w) {
            rm[w.id] = true;
            if (typeof DB !== 'undefined' && DB.delWpt) DB.delWpt(w.id);
          });
          S.wpts = S.wpts.filter(function (w) { return !rm[w.id]; });
          S_WPT_SEL = {};
          if (!S.wpts.length) S_WPT_BATCH = false;
          drawWpts();
          toast('已删除 ' + sel.length + ' 个路点');
          renderWptFolders(true);
        });
    };

    if ($('btnNewWptFolder')) $('btnNewWptFolder').onclick = function () {
      promptDialog({ title: '新建路点文件夹', msg: '输入文件夹名称（如：四明山北线）', value: '', placeholder: '文件夹名称', ok: '创建' })
        .then(function (nm) {
          if (!nm || !nm.trim()) return;
          var clean = nm.trim();
          if (S_WPT_CUSTOM_FOLDERS.indexOf(clean) < 0) {
            S_WPT_CUSTOM_FOLDERS.push(clean);
            localStorage.setItem('wpt_custom_folders', JSON.stringify(S_WPT_CUSTOM_FOLDERS));
          }
          toast('已创建文件夹：' + clean);
          renderWptFolders(true);
        });
    };
    var addBtn = $('btnAddCenterWpt');
    if (addBtn) addBtn.onclick = function () { closeSheet(); addWpt(S.map.getCenter()); };
    document.querySelectorAll('[data-wftog]').forEach(function (btn) {
      btn.onclick = function (e) {
        e.stopPropagation();
        var f = btn.dataset.wftog;
        S_HIDDEN_WPT_FOLDERS[f] = !S_HIDDEN_WPT_FOLDERS[f];
        try { localStorage.setItem('wpt_hidden_folders', JSON.stringify(S_HIDDEN_WPT_FOLDERS)); } catch (er) {}
        drawWpts();
        renderWptFolders(fromHub);
      };
    });
    document.querySelectorAll('.wf-head[data-wf]').forEach(function (row) {
      row.onclick = function () {
        var f = row.dataset.wf, cm = {};
        try { cm = JSON.parse(localStorage.getItem('wpt_collapsed_folders') || '{}') || {}; } catch (e) {}
        cm[f] = !cm[f];
        try { localStorage.setItem('wpt_collapsed_folders', JSON.stringify(cm)); } catch (e) {}
        renderWptFolders(fromHub);
      };
    });
    document.querySelectorAll('[data-wfren]').forEach(function (btn) {
      btn.onclick = function (e) {
        e.stopPropagation();
        var oldName = btn.dataset.wfren;
        dialog({ title: '重命名文件夹', msg: '修改「' + oldName + '」的名称', input: oldName, ok: '保存', cancel: '取消' }).then(function (nv) {
          if (!nv || typeof nv !== 'string') return;
          nv = nv.trim();
          if (!nv || nv === oldName) return;
          S.wpts.forEach(function (w) {
            if ((w.folder || '默认文件夹') === oldName) {
              w.folder = nv;
              if (typeof DB !== 'undefined' && DB.putWpt) DB.putWpt(w);
            }
          });
          var idx = S_WPT_CUSTOM_FOLDERS.indexOf(oldName);
          if (idx >= 0) S_WPT_CUSTOM_FOLDERS[idx] = nv;
          else if (S_WPT_CUSTOM_FOLDERS.indexOf(nv) < 0) S_WPT_CUSTOM_FOLDERS.push(nv);
          try { localStorage.setItem('wpt_custom_folders', JSON.stringify(S_WPT_CUSTOM_FOLDERS)); } catch (err) {}
          if (S_HIDDEN_WPT_FOLDERS[oldName]) {
            S_HIDDEN_WPT_FOLDERS[nv] = true; delete S_HIDDEN_WPT_FOLDERS[oldName];
            try { localStorage.setItem('wpt_hidden_folders', JSON.stringify(S_HIDDEN_WPT_FOLDERS)); } catch (er) {}
          }
          drawWpts(); toast('已改名为 ' + nv); renderWptFolders(fromHub);
        });
      };
    });
    document.querySelectorAll('[data-wfdel]').forEach(function (btn) {
      btn.onclick = function (e) {
        e.stopPropagation();
        var f = btn.dataset.wfdel;
        S_WPT_CUSTOM_FOLDERS = S_WPT_CUSTOM_FOLDERS.filter(function (x) { return x !== f; });
        try { localStorage.setItem('wpt_custom_folders', JSON.stringify(S_WPT_CUSTOM_FOLDERS)); } catch (err) {}
        toast('已删除空文件夹'); renderWptFolders(fromHub);
      };
    });
    document.querySelectorAll('[data-wid]').forEach(function (el) {
      el.onclick = function () {
        var id = el.dataset.wid;
        if (S_WPT_BATCH) {
          if (S_WPT_SEL[id]) delete S_WPT_SEL[id];
          else S_WPT_SEL[id] = true;
          renderWptFolders(true);
          return;
        }
        var found = S.wpts.filter(function (x) { return x.id === id; })[0];
        if (found) { SHEET_STACK.push(function () { renderWptFolders(true); }); showWptSheet(found); }
      };
    });
  }

  function buildPhotoStackHtml(thumbs, count, hasNote) {
    if (!thumbs || !thumbs.length) return '';
    var src0 = photoSrc(thumbs[0]);
    if (count <= 1) {
      return '<div class="ph"><img decoding="async" src="' + src0 + '">' +
        (hasNote ? '<div class="ph-foot">·</div>' : '') + '</div>';
    }
    return '<div class="ph-stack">' +
      (count >= 3 ? '<div class="ph-card b2"></div>' : '') +
      '<div class="ph-card b1"></div>' +
      '<div class="ph-card top"><img decoding="async" src="' + src0 + '"></div>' +
      '<span class="ph-cnt">' + count + '</span>' +
      '</div>';
  }

  function showPhotoClusterSheet(items) {
    if (!items || !items.length) return;
    var h = '<h3>此处共有 ' + items.length + ' 张照片</h3><div class="ph-cluster-grid">';
    items.forEach(function (ph, idx) {
      var lbl = esc(ph.note || ('照片 ' + (idx + 1)));
      h += '<div class="ph-cluster-item" data-cidx="' + idx + '">' +
           '<img loading="lazy" decoding="async" src="' + photoSrc(ph.thumb || ph.data) + '">' +
           '<span>' + lbl + '</span></div>';
    });
    h += '</div>';
    openSheet(h);
    document.querySelectorAll('.ph-cluster-item').forEach(function (el) {
      el.onclick = function () {
        var idx = parseInt(el.getAttribute('data-cidx'), 10);
        if (items[idx]) showPhotoSheet(items[idx]);
      };
    });
  }

  function isValidLatLon(la, lo) {
    return typeof la === 'number' && typeof lo === 'number' &&
           isFinite(la) && isFinite(lo) &&
           la >= -90 && la <= 90 && lo >= -180 && lo <= 180;
  }

  function drawPhotos() {
    if (!S.map) return;
    if (!S.photoLayer) S.photoLayer = L.layerGroup().addTo(S.map);
    S.photoLayer.clearLayers();
    var photos = S.photos || [];
    if (!photos.length || S_PHOTO_MAP_MODE === 'off') return;
    var z = S.map.getZoom();
    var bounds = S.map.getBounds ? S.map.getBounds().pad(0.28) : null;
    var trackMap = {};
    (S.tracks || []).forEach(function (tk) { trackMap[tk.id] = true; });
    var wptIdMap = {};
    (S.wpts || []).forEach(function (w) { if (w && w.id) wptIdMap[w.id] = true; });
    var step = z >= 16 ? 0.00022 : (z >= 15 ? 0.00065 : (z >= 13 ? 0.004 : 0.018));
    var visPhotos = [];
    for (var i = 0; i < photos.length; i++) {
      var ph = photos[i];
      if (!ph || !isValidLatLon(ph.la, ph.lo)) continue;
      if (ph.wptId && wptIdMap[ph.wptId]) continue;
      if (ph.trackId && trackMap[ph.trackId] && !S.trackLayers[ph.trackId]) continue;
      var pt = disp(ph.la, ph.lo);
      if (bounds && !bounds.contains(pt)) continue;
      visPhotos.push(ph);
    }
    if (!visPhotos.length) return;
    function buildCells(st) {
      var map = {};
      for (var vi = 0; vi < visPhotos.length; vi++) {
        var vp = visPhotos[vi];
        var ck = Math.round(vp.la / st) + ',' + Math.round(vp.lo / st);
        var cc = map[ck] || (map[ck] = { lat: 0, lng: 0, items: [] });
        cc.lat += vp.la; cc.lng += vp.lo; cc.items.push(vp);
      }
      return map;
    }
    var cells = buildCells(step);
    var keys = Object.keys(cells);
    if (keys.length > 60) {
      cells = buildCells(step * 2.2);
      keys = Object.keys(cells);
    }
    var lowZoom = (S_PHOTO_MAP_MODE === 'dot') || (z < 15);
    for (var j = 0; j < keys.length; j++) {
      (function (c) {
        var n = c.items.length;
        var la = c.lat / n, lo = c.lng / n;
        var icon;
        if (lowZoom) {
          icon = L.divIcon({
            className: '', iconSize: [28, 28], iconAnchor: [14, 14],
            html: '<div class="ph-cluster-dot">' + (n > 99 ? '99+' : n) + '</div>'
          });
        } else {
          var thumbs = c.items.slice(0, 3).map(function (p) { return p.thumb; }).filter(Boolean);
          var html = buildPhotoStackHtml(thumbs, n, n === 1 && !!c.items[0].note);
          icon = L.divIcon({
            className: '', iconSize: n > 1 ? [40, 40] : [34, 34], iconAnchor: n > 1 ? [20, 44] : [17, 40],
            html: html
          });
        }
        L.marker(disp(la, lo), { icon: icon, zIndexOffset: -180 }).addTo(S.photoLayer)
          .on('click', function () {
            if (n === 1) showPhotoSheet(c.items[0]);
            else if (z < 17) S.map.setView(disp(la, lo), Math.min(18, z + (lowZoom ? 3 : 2)));
            else showPhotoClusterSheet(c.items);
          });
      })(cells[keys[j]]);
    }
  }

  var S_QUICK_WPT = null;

  function hideWptQuickPill() {
    S_QUICK_WPT = null;
    var p = $('wptQuickPill');
    if (p) p.classList.add('hidden');
  }

  function showWptQuickPill(w) {
    S_QUICK_WPT = w;
    $('wqpEdit').textContent = w.name || '未命名路点';
    $('wptQuickPill').classList.remove('hidden');
  }

  function openExternalNavDialog(w) {
    var g = Geo.wgs2gcj(w.la, w.lo);
    var nm = encodeURIComponent(w.name || '户外路点');
    var h = '<h3>选择外部导航软件</h3>' +
      '<div class="row" id="extAmap"><div class="grow"><b>高德地图</b><small>已自动转 GCJ-02 零偏移 · 推荐国内自驾前往登山口</small></div><span class="chev">↗</span></div>' +
      '<div class="row" id="extBaidu"><div class="grow"><b>百度地图</b><small>唤起百度地图规划驾车路线</small></div><span class="chev">↗</span></div>' +
      '<div class="row" id="extTencent"><div class="grow"><b>腾讯地图</b><small>唤起腾讯地图导航</small></div><span class="chev">↗</span></div>' +
      '<div class="row" id="extGeo"><div class="grow"><b>系统默认地图 (geo:)</b><small>调用手机已安装的任意地图应用</small></div><span class="chev">↗</span></div>';
    openSheet(h);
    var go = function (u, fb) {
      closeSheet();
      if (NATIVE && typeof N.openExternalNav === 'function') N.openExternalNav(u, fb || '');
      else toast('请在安卓 App 内唤起外部地图');
    };
    $('extAmap').onclick = function () {
      go('amapuri://route/plan/?dlat=' + g[0].toFixed(6) + '&dlon=' + g[1].toFixed(6) + '&dname=' + nm + '&dev=0&t=0',
         'geo:' + g[0].toFixed(6) + ',' + g[1].toFixed(6) + '?q=' + g[0].toFixed(6) + ',' + g[1].toFixed(6) + '(' + nm + ')');
    };
    $('extBaidu').onclick = function () {
      go('baidumap://map/direction?destination=latlng:' + g[0].toFixed(6) + ',' + g[1].toFixed(6) + '|name:' + nm + '&coord_type=gcj02&mode=driving',
         'geo:' + g[0].toFixed(6) + ',' + g[1].toFixed(6));
    };
    $('extTencent').onclick = function () {
      go('qqmap://map/routeplan?type=drive&to=' + nm + '&tocoord=' + g[0].toFixed(6) + ',' + g[1].toFixed(6),
         'geo:' + g[0].toFixed(6) + ',' + g[1].toFixed(6));
    };
    $('extGeo').onclick = function () {
      go('geo:' + w.la.toFixed(6) + ',' + w.lo.toFixed(6) + '?q=' + w.la.toFixed(6) + ',' + w.lo.toFixed(6) + '(' + nm + ')', '');
    };
  }

  function setWaypointAsRoutePoint(w, isStart) {
    closeSheet();
    hideWptQuickPill();
    if (!ROUTE.line) ROUTE.line = L.layerGroup().addTo(S.map);
    ROUTE.on = true;
    var ll = L.latLng(disp(w.la, w.lo)[0], disp(w.la, w.lo)[1]);
    if (isStart) {
      ROUTE.a = { la: w.la, lo: w.lo, ll: ll };
      ROUTE.stage = 1;
      L.circleMarker(ll, { radius: 7, color: '#fff', weight: 2, fillColor: '#30D158', fillOpacity: 1 }).addTo(ROUTE.line);
      $('navBanner').classList.add('on');
      $('navRemain').textContent = '已设起点：' + w.name;
      $('navOff').textContent = ROUTE.b ? '正在调用 BRouter 算路…' : '请再点选终点（或选另一路点设为终点）';
    } else {
      ROUTE.b = { la: w.la, lo: w.lo, ll: ll };
      L.circleMarker(ll, { radius: 7, color: '#fff', weight: 2, fillColor: '#FF453A', fillOpacity: 1 }).addTo(ROUTE.line);
      $('navBanner').classList.add('on');
      $('navRemain').textContent = '已设终点：' + w.name;
      $('navOff').textContent = ROUTE.a ? '正在调用 BRouter 算路…' : '请再选一个路点设为起点';
    }
    if (ROUTE.a && ROUTE.b) requestRoute();
  }

  function editWaypointCoords(w) {
    var initVal = w.la.toFixed(6) + ', ' + w.lo.toFixed(6) + (w.al != null ? ', ' + Math.round(w.al) : '');
    promptDialog({
      title: '精确编辑经纬度与高度 (WGS-84)',
      msg: '格式：纬度, 经度, 海拔(米，可选)',
      value: initVal,
      placeholder: '30.152000, 118.166500, 1864',
      ok: '保存坐标'
    }).then(function (val) {
      if (!val) return;
      var parts = val.split(/[,\s，]+/).filter(Boolean);
      var la = parseFloat(parts[0]), lo = parseFloat(parts[1]);
      if (isNaN(la) || isNaN(lo) || Math.abs(la) > 90 || Math.abs(lo) > 180) {
        toast('经纬度格式有误'); return;
      }
      w.la = la; w.lo = lo;
      if (parts[2] != null && !isNaN(parseFloat(parts[2]))) w.al = parseFloat(parts[2]);
      DB.putWpt(w);
      drawWpts();
      showWptSheet(w);
      toast('经纬度与高度已更新');
    });
  }

  var _wptDrawTimer = null;
  function scheduleDrawWpts() {
    if (_wptDrawTimer) clearTimeout(_wptDrawTimer);
    _wptDrawTimer = setTimeout(function () { _wptDrawTimer = null; drawWpts(); }, 90);
  }

  function drawWpts() {
    if (!S.map) return;
    if (!S.wptLayer) S.wptLayer = L.layerGroup().addTo(S.map);
    S.wptLayer.clearLayers();
    var z = S.map.getZoom();
    var bounds = S.map.getBounds ? S.map.getBounds().pad(0.28) : null;
    var trackMap = {};
    (S.tracks || []).forEach(function (tk) { trackMap[tk.id] = true; });
    var photoMap = {};
    (S.photos || []).forEach(function (ph) {
      if (ph && ph.wptId && ph.thumb) {
        if (!photoMap[ph.wptId]) photoMap[ph.wptId] = [];
        photoMap[ph.wptId].push(ph.thumb);
      }
    });
    var drawn = 0;
    var showPhotoImg = (S_PHOTO_MAP_MODE === 'thumb') && (z >= 15);
    var photoOff = (S_PHOTO_MAP_MODE === 'off');
    var maxVisible = showPhotoImg ? 80 : 60;
    var wptStep = z >= 15 ? 0 : (z >= 13 ? 0.0035 : 0.015);
    var wptCells = {};
    S.wpts.forEach(function (w) {
      if (!w || !isValidLatLon(w.la, w.lo)) return;
      if (w.trackId && trackMap[w.trackId] && !S.trackLayers[w.trackId]) return;
      var folder = w.folder || '默认文件夹';
      if (S_HIDDEN_WPT_FOLDERS[folder]) return;
      if (w.minZoom && z < w.minZoom) return;
      var pt = disp(w.la, w.lo);
      if (bounds && !bounds.contains(pt)) return;
      var wPhs = photoMap[w.id] ? photoMap[w.id].slice() : [];
      if (w.thumb && wPhs.indexOf(w.thumb) < 0) wPhs.unshift(w.thumb);
      if (photoOff) { wPhs = []; }
      if (!showPhotoImg && wPhs.length && (wptStep > 0 || S_PHOTO_MAP_MODE === 'dot')) {
        var effStep = wptStep > 0 ? wptStep : 0.0005;
        var wk = Math.round(w.la / effStep) + ',' + Math.round(w.lo / effStep);
        var wc = wptCells[wk] || (wptCells[wk] = { lat: 0, lng: 0, cnt: 0, wpts: [] });
        wc.lat += w.la; wc.lng += w.lo; wc.cnt += wPhs.length; wc.wpts.push(w);
        return;
      }
      if (drawn >= maxVisible) return;
      var ic = (wPhs.length && showPhotoImg) ? L.divIcon({
        className: '', iconSize: wPhs.length > 1 ? [40, 40] : [38, 38], iconAnchor: wPhs.length > 1 ? [20, 44] : [19, 42],
        html: buildPhotoStackHtml(wPhs, wPhs.length, wPhs.length === 1 && !!w.note)
      }) : wptIcon(w);
      var m = L.marker(pt, { icon: ic, draggable: false }).addTo(S.wptLayer);
      m.on('click', function () { showWptQuickPill(w); });
      drawn++;
    });
    if (!showPhotoImg) {
      var wKeys = Object.keys(wptCells);
      for (var wi = 0; wi < wKeys.length && drawn < maxVisible; wi++) {
        (function (wc) {
          var la = wc.lat / wc.wpts.length, lo = wc.lng / wc.wpts.length;
          var ic = L.divIcon({
            className: '', iconSize: [28, 28], iconAnchor: [14, 14],
            html: '<div class="ph-cluster-dot">' + (wc.cnt > 99 ? '99+' : wc.cnt) + '</div>'
          });
          L.marker(disp(la, lo), { icon: ic, draggable: false }).addTo(S.wptLayer)
            .on('click', function () {
              if (wc.wpts.length === 1) showWptQuickPill(wc.wpts[0]);
              else S.map.setView(disp(la, lo), Math.max(15, z + 2));
            });
          drawn++;
        })(wptCells[wKeys[wi]]);
      }
    }
  }

  function showWptSheet(w) {
    hideWptQuickPill();
    var distStr = '';
    if (S.lastFix) {
      var dm = Geo.dist([S.lastFix.la, S.lastFix.lo], [w.la, w.lo]);
      var brg = calcBearingDeg(S.lastFix.la, S.lastFix.lo, w.la, w.lo);
      distStr = ' · 距当前 ' + (dm >= 1000 ? (dm / 1000).toFixed(2) + 'km' : Math.round(dm) + 'm') + ' ' + bearingLabel(brg);
    }
    var showName = w.showName !== false;
    var minZ = w.minZoom || 0;
    var minZTxt = minZ === 0 ? '所有级别都显示' : ('≥ Z' + minZ + ' 才显示');
    var attPhotos = S.photos.filter(function (ph) { return ph.wptId === w.id; });

    var h = '<h3>' + Geo.esc(w.name || '路点设置') + '</h3>' +
      '<div class="row" id="wptEditRow"><div class="grow"><b>文件夹：' + Geo.esc(w.folder || '默认文件夹') + '</b><small>' +
      w.la.toFixed(5) + ', ' + w.lo.toFixed(5) + (w.al != null ? ' · 海拔 ' + Math.round(w.al) + 'm' : '') + distStr +
      (w.note ? '<br>' + Geo.esc(w.note) : '') + '</small></div><span class="chev">编辑 ›</span></div>' +
      (w.trackId ? '<div class="row" id="wptDetachRow"><div class="grow"><b>归属轨迹附带路点</b><small>点击转为独立路点，删轨迹时永久保留</small></div><span class="chev">转独立 ›</span></div>' : '') +
      '<div class="row" id="wptShowNameRow"><div class="grow"><b>名称显示风格</b><small>' + (showName ? '地图上显示路点名称' : '不显示名称（仅显示图标）') + '</small></div><span class="chev">' + (showName ? '显示' : '隐藏') + '</span></div>' +
      '<div class="row" id="wptMinZoomRow"><div class="grow"><b>显示缩放级别</b><small>' + minZTxt + '</small></div><span class="chev">切换 ›</span></div>' +
      '<div class="row" id="wptAttPhotoRow"><div class="grow"><b>照片附件（' + attPhotos.length + ' 张）</b><small>点击为此路点从相册挂接现场照片</small></div><span class="chev">+ 添加</span></div>';

    if (attPhotos.length) {
      h += '<div class="wpt-photos">' + attPhotos.map(function (ph) {
        return '<img class="wpt-photo-thumb" loading="lazy" decoding="async" data-phid="' + ph.id + '" src="' + photoSrc(ph.thumb) + '">';
      }).join('') + '</div>';
    }

    h += '<div class="wpt-act-grid">' +
      '<button class="wpt-act-item" id="waStart"><div class="wpt-act-ico"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M9 15l3-7 3 7M10 13h4"/></svg></div><span>设为起点</span></button>' +
      '<button class="wpt-act-item" id="waEnd"><div class="wpt-act-ico"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M9 8h6M9 12h5M9 16h6M9 8v8"/></svg></div><span>设为终点</span></button>' +
      '<button class="wpt-act-item" id="waExtNav"><div class="wpt-act-ico"><svg viewBox="0 0 24 24"><path d="M9 18l6-6-6-6"/><path d="M15 12H3"/></svg></div><span>外部导航</span></button>' +
      '<button class="wpt-act-item" id="waDirect"><div class="wpt-act-ico"><svg viewBox="0 0 24 24"><polygon points="3 11 22 2 13 21 11 13 3 11"/></svg></div><span>直线引导</span></button>' +
      '<button class="wpt-act-item" id="waMove"><div class="wpt-act-ico"><svg viewBox="0 0 24 24"><path d="M12 2v20M2 12h20M12 2l-3 3M12 2l3 3M12 22l-3-3M12 22l3-3"/></svg></div><span>移动位置</span></button>' +
      '<button class="wpt-act-item" id="waCoord"><div class="wpt-act-ico"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M2 12h20M12 2a15 15 0 0 1 0 20M12 2a15 15 0 0 0 0 20"/></svg></div><span>经纬高度</span></button>' +
      '<button class="wpt-act-item" id="waShare"><div class="wpt-act-ico"><svg viewBox="0 0 24 24"><path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg></div><span>复制分享</span></button>' +
      '<button class="wpt-act-item danger" id="waDel"><div class="wpt-act-ico"><svg viewBox="0 0 24 24"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6M14 11v6"/></svg></div><span>删除</span></button>' +
      '</div>';

    openSheet(h);

    $('wptEditRow').onclick = function () { openWptEditor(w, false); };
    if ($('wptDetachRow')) $('wptDetachRow').onclick = function () {
      delete w.trackId;
      if (!w.folder || w.folder === '标注点') w.folder = '默认文件夹';
      DB.putWpt(w);
      drawWpts();
      toast('已转为独立路点');
      showWptSheet(w);
    };
    $('wptShowNameRow').onclick = function () {
      w.showName = !(w.showName !== false);
      DB.putWpt(w); drawWpts(); showWptSheet(w);
    };
    $('wptMinZoomRow').onclick = function () {
      var opts = [0, 12, 14, 16];
      var next = opts[(opts.indexOf(w.minZoom || 0) + 1) % opts.length];
      w.minZoom = next;
      DB.putWpt(w); drawWpts(); showWptSheet(w);
      toast(next === 0 ? '已设为：所有级别都显示' : '已设为：≥ Z' + next + ' 显示');
    };
    $('wptAttPhotoRow').onclick = function () {
      window._pendingWptPhotoId = w.id;
      if (NATIVE && typeof N.pickPhoto === 'function') { closeSheet(); N.pickPhoto(); }
      else toast('请在安卓 App 内选择照片附件');
    };
    document.querySelectorAll('.wpt-photo-thumb').forEach(function (img) {
      img.onclick = function () {
        var ph = S.photos.filter(function (x) { return x.id === img.dataset.phid; })[0];
        if (ph) showPhotoSheet(ph);
      };
    });

    $('waStart').onclick = function () { setWaypointAsRoutePoint(w, true); };
    $('waEnd').onclick = function () { setWaypointAsRoutePoint(w, false); };
    $('waExtNav').onclick = function () { openExternalNavDialog(w); };
    $('waDirect').onclick = function () { startWptNav(w); };
    $('waMove').onclick = function () { startMoveWaypoint(w); };
    $('waCoord').onclick = function () { editWaypointCoords(w); };
    $('waShare').onclick = function () {
      var sh = '<h3>分享路点 · ' + Geo.esc(w.name) + '</h3>' +
        '<div class="row" id="wShareCopy"><div class="grow"><b>复制坐标文本</b><small>发给微信 / QQ 好友或短信</small></div><span class="chev">›</span></div>' +
        '<div class="row" id="wShareBt"><div class="grow"><b>蓝牙近传给附近队友（无网可用）</b><small>无需网络，直传完整路点信息</small></div><span class="chev">›</span></div>';
      openSheet(sh, function () { showWptSheet(w); });
      if ($('wShareCopy')) $('wShareCopy').onclick = function () {
        var txt = '【路点分享】' + w.name + ' (' + (w.folder || '默认') + ')\nWGS-84: ' + w.la.toFixed(6) + ', ' + w.lo.toFixed(6) +
          (w.al != null ? '\n海拔: ' + Math.round(w.al) + 'm' : '') + (w.note ? '\n备注: ' + w.note : '');
        if (NATIVE && typeof N.copy === 'function') { N.copy(txt); toast('路点坐标已复制，可直接发给队友'); }
        else toast(txt);
      };
      if ($('wShareBt')) $('wShareBt').onclick = function () {
        openBtSendSheet({ v: 1, app: 'ridge', kind: 'wpts', wpts: [w] }, '路点「' + w.name + '」');
      };
    };
    $('waDel').onclick = function () {
      DB.delWpt(w.id);
      S.wpts = S.wpts.filter(function (x) { return x.id !== w.id; });
      if (S_WPT_NAV && S_WPT_NAV.id === w.id) { S_WPT_NAV = null; updateWptNavLine(); }
      drawWpts(); closeSheet(); toast('已删除路点');
    };
  }

  /* ---------- 轨迹回放 ---------- */
  var PLAY = null;

  var PLAY_SPEEDS = [1, 2, 4, 8];
  function syncPlayBarUI() {
    if (!PLAY) return;
    var pct = PLAY.total > 0 ? Math.min(100, Math.round(PLAY.pos / PLAY.total * 100)) : 0;
    if ($('pbMeta')) $('pbMeta').textContent = Geo.fmtKm(PLAY.pos) + ' / ' + Geo.fmtKm(PLAY.total) + ' km';
    if ($('pbFill')) $('pbFill').style.width = pct + '%';
    if ($('pbPct')) $('pbPct').textContent = pct + '%';
    if ($('pbSpeed')) $('pbSpeed').textContent = PLAY.speed + '×';
    if ($('pbToggleTxt')) $('pbToggleTxt').textContent = PLAY.playing ? '暂停' : '继续';
  }

  function startPlayback(t) {
    stopPlayback();
    var cum = cumDist(t);
    var pts = t.points;
    if (!pts.length) return;
    var mk = L.circleMarker(disp(pts[0].la, pts[0].lo), {
      radius: 8, color: '#fff', weight: 3, fillColor: '#ff9f2e', fillOpacity: 1
    }).addTo(S.map);
    PLAY = { t: t, cum: cum, pos: 0, total: cum[cum.length - 1], mk: mk,
             playing: true, speed: 1, last: Date.now(), timer: null };
    var b = L.latLngBounds(pts.filter(function (p) { return !p.gap; })
      .map(function (p) { return disp(p.la, p.lo); }));
    if (b.isValid && b.isValid()) S.map.fitBounds(b, { padding: [50, 80], maxZoom: 16 });
    closeSheet();
    document.body.classList.add('play-active');
    if ($('playBar')) $('playBar').classList.remove('hidden');
    syncPlayBarUI();
    if ($('pbToggle')) $('pbToggle').onclick = function () {
      if (!PLAY) return;
      PLAY.playing = !PLAY.playing;
      PLAY.last = Date.now();
      syncPlayBarUI();
    };
    if ($('pbSpeed')) $('pbSpeed').onclick = function () {
      if (!PLAY) return;
      var i = PLAY_SPEEDS.indexOf(PLAY.speed);
      PLAY.speed = PLAY_SPEEDS[(i + 1) % PLAY_SPEEDS.length];
      syncPlayBarUI();
    };
    if ($('pbStop')) $('pbStop').onclick = function () { stopPlayback(); };
    PLAY.timer = setInterval(tickPlay, 50);
  }

  function tickPlay() {
    if (!PLAY) return;
    var now = Date.now(), dt = (now - PLAY.last) / 1000;
    PLAY.last = now;
    if (!PLAY.playing) return;
    var baseRate = Math.max(12, PLAY.total / 45);
    PLAY.pos += dt * baseRate * (PLAY.speed || 1);
    if (PLAY.pos >= PLAY.total) {
      PLAY.pos = PLAY.total;
      PLAY.playing = false;
      syncPlayBarUI();
      return;
    }
    var idx = 0;
    for (var i = 0; i < PLAY.cum.length; i++) { if (PLAY.cum[i] >= PLAY.pos) { idx = i; break; } }
    var p = PLAY.t.points[idx];
    var prev = PLAY.t.points[idx - 1];
    if (!p) return;
    var lat = p.la, lon = p.lo;
    if (prev && !p.gap && PLAY.cum[idx] > PLAY.cum[idx - 1]) {
      var f = (PLAY.pos - PLAY.cum[idx - 1]) / (PLAY.cum[idx] - PLAY.cum[idx - 1]);
      lat = prev.la + (p.la - prev.la) * f;
      lon = prev.lo + (p.lo - prev.lo) * f;
    }
    PLAY.mk.setLatLng(disp(lat, lon));
    syncPlayBarUI();
  }

  function stopPlayback() {
    if (PLAY) {
      clearInterval(PLAY.timer);
      if (PLAY.mk && S.map) { try { S.map.removeLayer(PLAY.mk); } catch (e) {} }
      PLAY = null;
    }
    document.body.classList.remove('play-active');
    if ($('playBar')) $('playBar').classList.add('hidden');
  }

  /* ---------- 沿轨迹导航 ---------- */
  function startNav(t) {
    var cum = cumDist(t);
    S.nav = { t: t, cum: cum, total: cum[cum.length - 1], turns: buildTurns(t.points), spoken: {}, origColor: t.color };
    if (typeof showTrackOnMap === 'function') showTrackOnMap(t, true);
    S.nav.turns.forEach(function (x, i) { x.i = i; });
    S.follow = false;
    $('btnLocate').classList.remove('on');
    $('navBanner').classList.add('on');
    $('navBanner').classList.remove('warn');
    closeSheet();
    if (S.lastFix) updateNav({ la: S.lastFix.la, lo: S.lastFix.lo });
    else { $('navRemain').textContent = '等待定位…'; $('navOff').textContent = '拿到定位后开始提示'; }
    toast('已开始导航，偏离超过 60 米会提醒');
  }

  function updateNav(fix) {
    if (!S.nav || !fix) return;
    var t = S.nav.t, cum = S.nav.cum;
    var best = 0, bestD = 1e18;
    for (var i = 0; i < t.points.length; i++) {
      var p = t.points[i];
      if (p.gap) continue;
      var d = Geo.dist([fix.la, fix.lo], [p.la, p.lo]);
      if (d < bestD) { bestD = d; best = i; }
    }
    var remain = Math.max(0, S.nav.total - cum[best]);
    if (S.nav.turns && S.nav.turns.length) {
      for (var ti = 0; ti < S.nav.turns.length; ti++) {
        var turn = S.nav.turns[ti];
        var toTurn = turn.km - cum[best];
        if (toTurn > -10 && toTurn < 70 && !S.nav.spoken[ti]) {
          S.nav.spoken[ti] = 1;
          var txt = Math.abs(turn.angle) < 60 ? (turn.angle > 0 ? '前方稍向右转' : '前方稍向左转')
                  : Math.abs(turn.angle) < 120 ? (turn.angle > 0 ? '前方右转' : '前方左转')
                  : (turn.angle > 0 ? '前方急转右' : '前方急转左');
          speak(txt);
          if (navigator.vibrate) navigator.vibrate(80);
          break;
        }
      }
    }
    $('navRemain').textContent = '剩余 ' + (remain / 1000).toFixed(2) + ' 公里';
    var banner = $('navBanner');
    if (bestD > 60) {
      banner.classList.add('warn');
      $('navOff').textContent = '偏离轨迹 ' + Math.round(bestD) + ' 米';
      if (!S.navWarnAt || Date.now() - S.navWarnAt > 20000) {
        S.navWarnAt = Date.now();
        toast('已偏离轨迹 ' + Math.round(bestD) + ' 米');
        hapticAlert('offtrack');
        speak('已偏离轨迹 ' + Math.round(bestD) + ' 米');
      }
    } else {
      banner.classList.remove('warn');
      $('navOff').textContent = '离轨迹 ' + Math.round(bestD) + ' 米';
    }
  }

  function stopNav() {
    var prevT = S.nav && S.nav.t;
    S.nav = null;
    $('navBanner').classList.remove('on', 'warn');
    if (prevT && S.trackLayers[prevT.id] && typeof showTrackOnMap === 'function') showTrackOnMap(prevT, true);
    toast('已结束导航');
  }

  /* ---------- 图标 ---------- */
  var ICONS = {
    menu: '<path d="M4 7h16"/><path d="M4 12h16"/><path d="M4 17h10"/>',
    layers: '<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 13l9 5 9-5"/>',
    locate: '<circle cx="12" cy="12" r="3.2"/><path d="M12 3v3M12 18v3M3 12h3M18 12h3"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    camera: '<path d="M4 8.5h2.6l1.4-2h8l1.4 2H20a1 1 0 0 1 1 1v8a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1z"/><circle cx="12" cy="13.2" r="3.4"/>',
    download: '<path d="M12 4v11"/><path d="M8 11.5l4 4 4-4"/><path d="M5 19h14"/>',
    close: '<path d="M6 6l12 12M18 6L6 18"/>',
    chevron: '<path d="M9 6l6 6-6 6"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7"/>',
    pause: '<rect x="8" y="5.5" width="3.2" height="13" rx="1.5"/><rect x="12.8" y="5.5" width="3.2" height="13" rx="1.5"/>',
    play: '<path d="M8 5.5l11 6.5-11 6.5z"/>',
    trash: '<path d="M4 7h16"/><path d="M9 7V5h6v2"/><path d="M6 7l1 13h10l1-13"/>',
    pen: '<path d="M4 20l4-1 10-10-3-3L5 16l-1 4z"/>',
    folder: '<path d="M3 7.5A1.5 1.5 0 0 1 4.5 6h4l2 2h9a1.5 1.5 0 0 1 1.5 1.5v8A1.5 1.5 0 0 1 19.5 19h-15A1.5 1.5 0 0 1 3 17.5v-10z"/>',
    nav: '<path d="M12 3l7 17-7-4-7 4 7-17z"/>',
    share: '<path d="M12 15V4"/><path d="M8.5 7.5L12 4l3.5 3.5"/><path d="M6 12v7h12v-7"/>',
    eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
    eyeOff: '<path d="M3 3l18 18"/><path d="M10.6 6.2A9.9 9.9 0 0 1 12 6c6.4 0 10 6 10 6a17 17 0 0 1-3.2 3.9"/><path d="M6.3 8.1A16.6 16.6 0 0 0 2 12s3.6 6 10 6c1.2 0 2.3-.2 3.3-.6"/>',
    trim: '<path d="M7 3l10 18"/><path d="M17 3L7 21"/>',
    cut: '<path d="M5 8h14"/><path d="M5 16h14"/><path d="M12 8v8"/>',
    replay: '<path d="M4 12a8 8 0 1 0 2.6-5.9"/><path d="M4 4v4h4"/>',
    compare: '<path d="M12 4v16"/><path d="M6 8h3M15 8h3"/><path d="M4 12h6M14 12h6"/>',
    rank: '<path d="M5 20V10"/><path d="M12 20V4"/><path d="M19 20v-7"/>',
    gear: '<circle cx="12" cy="12" r="3.2"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.6V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.6 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.6-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.6-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.6V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.6 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.6 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'
  };
  function icon(name, size) {
    var d = ICONS[name] || '';
    return '<svg viewBox="0 0 24 24" width="' + (size || 18) + '" height="' + (size || 18) +
      '" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" ' +
      'stroke-linejoin="round" aria-hidden="true">' + d + '</svg>';
  }

  /* ---------- 坐标显示 ---------- */
  var COORD_FMT = 0;   // 0=十进制度 1=度分秒

  function toDMS(v, isLat) {
    var dir = v >= 0 ? (isLat ? 'N' : 'E') : (isLat ? 'S' : 'W');
    v = Math.abs(v);
    var d = Math.floor(v), m = Math.floor((v - d) * 60), s = ((v - d) * 60 - m) * 60;
    return d + '°' + m + "'" + s.toFixed(1) + '"' + dir;
  }

  function updateCoord() {
    var el = $('coordChip');
    if (!el || !S.map) return;
    var c = S.map.getCenter();
    var w = undisp(c.lat, c.lng);
    var txt = COORD_FMT === 0
      ? w[0].toFixed(5) + ', ' + w[1].toFixed(5)
      : toDMS(w[0], true) + ' ' + toDMS(w[1], false);
    if (NATIVE && typeof N.demQuery === 'function') {
      try {
        var rawDem = N.demQuery(w[0], w[1]);
        if (rawDem) {
          var d = JSON.parse(rawDem);
          if (typeof d.alt === 'number') txt += ' · ' + Math.round(d.alt) + 'm';
          if (typeof d.slope === 'number') txt += ' · ' + Math.round(d.slope) + '°';
        }
      } catch (e) {}
    }
    if (S_CROSSHAIR_ON && S.lastFix) {
      var dCenter = Geo.dist([S.lastFix.la, S.lastFix.lo], [w[0], w[1]]);
      var bCenter = calcBearingDeg(S.lastFix.la, S.lastFix.lo, w[0], w[1]);
      txt += ' · 距 ' + (dCenter >= 1000 ? (dCenter / 1000).toFixed(2) + 'km' : Math.round(dCenter) + 'm') + ' ' + bearingLabel(bCenter);
    }
    el.textContent = txt;
    try {
      var cw = el.offsetWidth || 0;
      if (cw > 40) {
        var leftPx = Math.min(Math.max(el.offsetLeft + cw + 8, 168), Math.max(180, window.innerWidth - 165));
        document.documentElement.style.setProperty('--scale-left', leftPx + 'px');
      }
    } catch (e) {}
  }

  /* ---------- 路线规划 ---------- */
  var PROFILES = [
    { id: 'trekking', name: '徒步' },
    { id: 'hiking-mountain', name: '爬山' },
    { id: 'mtb', name: '山地车' },
    { id: 'fastbike', name: '骑行' }
  ];
  var ROUTE = { on: false, stage: 0, a: null, b: null, line: null, data: null, profile: 'trekking' };

  function segmentName(lat, lon) {
    var ilon = Math.floor(lon + 180), ilat = Math.floor(lat + 90);
    var lonB = ilon - (ilon % 5) - 180, latB = ilat - (ilat % 5) - 90;
    return (lonB < 0 ? 'W' + (-lonB) : 'E' + lonB) + '_' + (latB < 0 ? 'S' + (-latB) : 'N' + latB);
  }

  function startRoute() {
    cancelRoute(true);
    ROUTE.on = true; ROUTE.stage = 0; ROUTE.a = null; ROUTE.b = null;
    closeSheet();
    $('navBanner').classList.add('on');
    $('navRemain').textContent = '点地图选起点';
    $('navOff').textContent = '再点一下选终点';
    $('navStop').textContent = '取消';
    toast('在地图上点起点');
  }

  function cancelRoute(silent) {
    if (ROUTE.line) { S.map.removeLayer(ROUTE.line); ROUTE.line = null; }
    ROUTE.on = false; ROUTE.stage = 0; ROUTE.a = null; ROUTE.b = null; ROUTE.data = null;
    if (!S.measure) $('navBanner').classList.remove('on', 'warn');
    $('navStop').textContent = '结束';
    if (!silent) toast('已取消规划');
  }

  function routeTap(latlng) {
    var w = undisp(latlng.lat, latlng.lng);
    if (ROUTE.stage === 0) {
      ROUTE.a = { la: w[0], lo: w[1], ll: latlng };
      ROUTE.stage = 1;
      $('navRemain').textContent = '再点选终点';
      if (ROUTE.line) { S.map.removeLayer(ROUTE.line); ROUTE.line = null; }
      ROUTE.line = L.layerGroup().addTo(S.map);
      L.circleMarker(latlng, { radius: 7, color: '#fff', weight: 2, fillColor: '#FF6B2B', fillOpacity: 1 }).addTo(ROUTE.line);
      return;
    }
    ROUTE.b = { la: w[0], lo: w[1], ll: latlng };
    L.circleMarker(latlng, { radius: 7, color: '#fff', weight: 2, fillColor: '#ff4d4f', fillOpacity: 1 }).addTo(ROUTE.line);
    requestRoute();
  }

  function requestRoute() {
    var amapKey = (localStorage.getItem('amap_key') || '').trim();
    var isOnline = !(document.body.classList.contains('is-offline'));
    if (amapKey && isOnline) {
      $('navRemain').textContent = '正在算路线…';
      $('navOff').textContent = '高德步行规划 · 断网自动切回离线引擎';
      var gA = Geo.wgs2gcj(ROUTE.a.la, ROUTE.a.lo);
      var gB = Geo.wgs2gcj(ROUTE.b.la, ROUTE.b.lo);
      var url = 'https://restapi.amap.com/v3/direction/walking?origin=' +
        gA[1].toFixed(6) + ',' + gA[0].toFixed(6) + '&destination=' +
        gB[1].toFixed(6) + ',' + gB[0].toFixed(6) + '&key=' + encodeURIComponent(amapKey);
      fetch(url).then(function (r) { return r.json(); }).then(function (d) {
        var path = d && d.route && d.route.paths && d.route.paths[0];
        if (!path || !path.steps || !path.steps.length) throw new Error('NO_AMAP_PATH');
        var pts = [];
        path.steps.forEach(function (st) {
          (st.polyline || '').split(';').forEach(function (pair) {
            var p = pair.split(',');
            var lo = parseFloat(p[0]), la = parseFloat(p[1]);
            if (!isNaN(la) && !isNaN(lo)) {
              var w = Geo.gcj2wgs(la, lo);
              pts.push({ la: w[0], lo: w[1] });
            }
          });
        });
        if (pts.length < 2) throw new Error('EMPTY_PTS');
        window.onRoute({ ok: true, points: pts, dist: parseFloat(path.distance) || Geo.trackDist(pts), source: '高德步行' });
      }).catch(function () {
        if (NATIVE && N.calcRoute) {
          $('navOff').textContent = '已切回 BRouter 离线引擎…';
          N.calcRoute(ROUTE.a.la, ROUTE.a.lo, ROUTE.b.la, ROUTE.b.lo, ROUTE.profile);
        } else {
          toast('高德算路失败，离线引擎仅 App 内可用');
        }
      });
      return;
    }
    if (!NATIVE || !N.calcRoute) { toast('仅 App 内可用'); return; }
    $('navRemain').textContent = '正在算路线…';
    $('navOff').textContent = 'BRouter 离线引擎，通常 1 秒内';
    N.calcRoute(ROUTE.a.la, ROUTE.a.lo, ROUTE.b.la, ROUTE.b.lo, ROUTE.profile);
  }

  window.onRoute = function (d) {
    if (typeof d === 'string') { try { d = JSON.parse(d); } catch (e) { d = null; } }
    if (!d) { toast('路线计算失败'); return; }
    if (!d.ok) {
      var msg = String(d.error || '计算失败');
      var m = msg.match(/([EW]\d+_[NS]\d+)\.rd5/);
      $('navRemain').textContent = '算不了';
      $('navOff').textContent = msg;
      if (m) { N.delSegment(m[1]); offerSegment(m[1]); return; }
      // 数据损坏（尺寸不符）：删掉重下
      if (/too short|should be/i.test(msg) && ROUTE.a && ROUTE.b) {
        var mid = { la: (ROUTE.a.la + ROUTE.b.la) / 2, lo: (ROUTE.a.lo + ROUTE.b.lo) / 2 };
        var need = segmentName(mid.la, mid.lo);
        N.delSegment(need);
        dialog({ title: '路由数据损坏', msg: need + ' 之前没下完整，需要重新下载', ok: '重新下载' })
          .then(function (ok) { if (ok) N.downloadSegment(need, 'http://brouter.de/brouter/segments4/' + need + '.rd5'); });
        return;
      }
      toast('路线计算失败');
      return;
    }
    ROUTE.data = d;
    var pts = d.points.map(function (p) { return disp(p[0], p[1]); });
    if (ROUTE.line) S.map.removeLayer(ROUTE.line);
    ROUTE.line = L.layerGroup().addTo(S.map);
    L.polyline(pts, { color: '#4ea1ff', weight: 5, opacity: .95, lineJoin: 'round' }).addTo(ROUTE.line);
    L.circleMarker(pts[0], { radius: 7, color: '#fff', weight: 2, fillColor: '#FF6B2B', fillOpacity: 1 }).addTo(ROUTE.line);
    L.circleMarker(pts[pts.length - 1], { radius: 7, color: '#fff', weight: 2, fillColor: '#ff4d4f', fillOpacity: 1 }).addTo(ROUTE.line);
    S.map.fitBounds(L.latLngBounds(pts), { padding: [60, 70] });
    $('navRemain').textContent = (d.distance / 1000).toFixed(2) + ' 公里';
    $('navOff').textContent = '爬升 ' + d.ascend + ' 米 · ' + d.ms + ' 毫秒';
    ROUTE.on = false;
    showRouteSheet();
  };

  function showRouteSheet() {
    var d = ROUTE.data;
    if (!d) return;
    var h = '<h3>路线</h3>' +
      '<div class="stats"><div class="st big"><b>' + (d.distance / 1000).toFixed(2) + '<i>公里</i></b>' +
      '<small>爬升 ' + d.ascend + ' 米 · ' + d.points.length + ' 个点</small></div></div>' +
      '<div class="seg" id="pfSeg">' + PROFILES.map(function (p) {
        return '<button class="' + (ROUTE.profile === p.id ? 'on' : '') + '" data-pf="' + p.id + '">' + p.name + '</button>';
      }).join('') + '</div>' +
      '<button class="btn-wide" id="rtNav">开始导航</button>' +
      '<button class="btn-ghost" id="rtSave">保存为路线</button>' +
      '<button class="btn-ghost" id="rtRedo">重新选点</button>' +
      '<button class="btn-ghost danger" id="rtCancel">取消</button>';
    openSheet(h);
    S.inDetail = null;
    $('pfSeg').querySelectorAll('[data-pf]').forEach(function (b) {
      b.onclick = function () {
        ROUTE.profile = b.dataset.pf;
        requestRoute();
        closeSheet();
      };
    });
    $('rtNav').onclick = function () {
      var pts = d.points.map(function (p) { return { la: p[0], lo: p[1], al: p[2] }; });
      var t = {
        id: 't' + Date.now(), name: '路线 ' + fmtNow(), created: Date.now(),
        points: pts, dist: d.distance, dur: 0, color: '#4ea1ff', isRoute: true
      };
      S.tracks.unshift(t); DB.putTrack(t);
      closeSheet();
      startNav(t);
    };
    $('rtSave').onclick = function () {
      var pts = d.points.map(function (p) { return { la: p[0], lo: p[1], al: p[2] }; });
      var t = {
        id: 't' + Date.now(), name: '路线 ' + fmtNow(), created: Date.now(),
        points: pts, dist: d.distance, dur: 0, color: '#4ea1ff', isRoute: true
      };
      S.tracks.unshift(t); DB.putTrack(t);
      cancelRoute(true); closeSheet();
      toast('已保存为路线');
    };
    $('rtRedo').onclick = function () { startRoute(); };
    $('rtCancel').onclick = function () { cancelRoute(); };
  }

  var SEG_SIZES = {};

  function segGrid(lat, lon) {
    var ilon = Math.floor(lon + 180), ilat = Math.floor(lat + 90);
    var lonB = ilon - (ilon % 5), latB = ilat - (ilat % 5);
    var out = [];
    for (var dy = -1; dy <= 1; dy++) {
      for (var dx = -1; dx <= 1; dx++) {
        var lb = lonB + dx * 5, ab = latB + dy * 5;
        var lonD = lb - 180, latD = ab - 90;
        out.push({
          name: (lonD < 0 ? 'W' + (-lonD) : 'E' + lonD) + '_' + (latD < 0 ? 'S' + (-latD) : 'N' + latD),
          here: dx === 0 && dy === 0
        });
      }
    }
    return out;
  }

  function fmtMB(n) {
    if (n < 0) return '—';
    if (n < 1048576) return (n / 1024).toFixed(0) + ' KB';
    return (n / 1048576).toFixed(1) + ' MB';
  }

  function fetchSegSizes(names) {
    if (!NATIVE || !N.headSize) return;
    names.forEach(function (n) {
      if (SEG_SIZES[n] != null) return;
      SEG_SIZES[n] = 0;
      (function (nm) {
        setTimeout(function () {
          var sz = parseInt(N.headSize('http://brouter.de/brouter/segments4/' + nm + '.rd5'), 10);
          SEG_SIZES[nm] = sz;
          var el = document.querySelector('[data-sgsize="' + nm + '"]');
          if (el) el.textContent = fmtMB(sz);
        }, 80);
      })(n);
    });
  }

  var RECT = { on: false, start: null, rect: null };

  function startRectSelect() {
    closeSheet();
    RECT.on = true; RECT.mode = 'seg'; RECT.start = null;
    if (S.map && S.map.dragging) S.map.dragging.disable();
    $('navBanner').classList.add('on');
    $('navBanner').classList.remove('has-prog');
    document.body.classList.add('nav-banner-on');
    $('navRemain').textContent = '在地图上拖出矩形';
    $('navOff').textContent = '松手后列出覆盖的区块';
    $('navStop').textContent = '取消';
    toast('单指拖出一个矩形，圈住要下载的区域');
  }

  function endRectSelect(keepRect) {
    RECT.on = false;
    RECT.start = null;
    if (S.map && S.map.dragging) S.map.dragging.enable();
    if (!keepRect) {
      if (RECT.rect && S.map) { try { S.map.removeLayer(RECT.rect); } catch (e) {} RECT.rect = null; }
      if (!S.measure && !SEG_ACTIVE) {
        $('navBanner').classList.remove('on', 'has-prog');
        document.body.classList.remove('nav-banner-on');
      }
      $('navStop').textContent = '结束';
    }
  }

  function rectSegments(bounds) {
    var w = bounds.getWest(), e = bounds.getEast(), s = bounds.getSouth(), n = bounds.getNorth();
    var names = [];
    var lon0 = Math.floor(w + 180), lon1 = Math.floor(e + 180);
    var lat0 = Math.floor(s + 90), lat1 = Math.floor(n + 90);
    for (var lo = lon0 - (lon0 % 5); lo <= lon1; lo += 5) {
      for (var la = lat0 - (lat0 % 5); la <= lat1; la += 5) {
        var lonD = lo - 180, latD = la - 90;
        names.push((lonD < 0 ? 'W' + (-lonD) : 'E' + lonD) + '_' + (latD < 0 ? 'S' + (-latD) : 'N' + latD));
      }
    }
    return names;
  }

  function manageSegments() {
    SHEET_RENDER = manageSegments;
    if (!NATIVE || !N.listSegments) { toast('仅 App 内可用'); return; }
    var list = [];
    try { list = JSON.parse(N.listSegments() || '[]'); } catch (e) {}
    var inst = {}, part = {};
    list.forEach(function (sg) {
      if (sg.part > 0) part[sg.name] = sg.part;
      else if (sg.size > 0) inst[sg.name] = sg.size;
    });

    var c = S.map.getCenter(), w = undisp(c.lat, c.lng);
    var grid = segGrid(w[0], w[1]);
    var h = '<h3>路由数据</h3><div class="section">每块 5°×5°，点一下下载或续传</div>';
    h += '<div class="segGrid">' + grid.map(function (g) {
      var state, cls = '', sub = '';
      if (inst[g.name]) {
        cls = 'has'; state = '✓ 已下载'; sub = fmtMB(inst[g.name]);
      } else if (part[g.name]) {
        cls = 'part'; state = '未完成'; sub = fmtMB(part[g.name]);
      } else {
        state = '未下载'; sub = SEG_SIZES[g.name] ? fmtMB(SEG_SIZES[g.name]) : '…';
      }
      return '<div class="sgCell ' + cls + (g.here ? ' here' : '') + '" data-sg="' + g.name + '">' +
        '<b>' + g.name + '</b>' +
        '<small class="st">' + state + '</small>' +
        '<small class="sz" data-sgsize="' + g.name + '">' + sub + '</small>' +
        '<div class="segBar"><i data-sgbar="' + g.name + '"></i></div></div>';
    }).join('') + '</div>';
    h += '<div class="segActions">' +
      '<button class="btn-ghost" id="segDl3">下载九宫格</button>' +
      '<button class="btn-ghost" id="segDl1">只下中心</button></div>' +
      '<button class="btn-ghost" id="segRect">在地图上框选区域</button>';
    h += '<div class="aboutLine">绿色 = 已可用，橙色 = 有半截进度，点一下续传</div>';

    openSub(h, renderSettings);
    fetchSegSizes(grid.map(function (g) { return g.name; }));

    $('sheetBody').querySelectorAll('[data-sg]').forEach(function (cell) {
      var name = cell.dataset.sg;
      cell.onclick = function () {
        if (inst[name]) {
          dialog({ title: name, msg: '这块已经下载好了（' + fmtMB(inst[name]) + '）',
            ok: '删除', cancel: '关闭', danger: true }).then(function (ok) {
            if (!ok) return;
            N.delSegment(name);
            SEG_SIZES[name] = null;
            setTimeout(manageSegments, 200);
          });
          return;
        }
        queueSegments([name]);
        setTimeout(manageSegments, 400);
      };
    });
    $('segDl1').onclick = function () { queueSegments([grid[4].name]); };
    $('segRect').onclick = startRectSelect;
    $('segDl3').onclick = function () {
      var names = grid.map(function (g) { return g.name; });
      var total = names.reduce(function (sum, n) { return sum + Math.max(0, SEG_SIZES[n] || 0); }, 0);
      dialog({ title: '下载九宫格', msg: '共 9 块，约 ' + fmtMB(total) + '。数据量较大，建议按需下载',
        ok: '开始下载', danger: false }).then(function (ok) { if (ok) queueSegments(names); });
    };
  }

  var DL_QUEUE = [];

  var SEG_ACTIVE = null;

  function queueSegments(names) {
    var todo = names.filter(function (n) { return !DL_QUEUE.some(function (q) { return q.name === n; }); });
    if (!todo.length) { toast('这些区块已在队列里'); return; }
    DL_QUEUE = DL_QUEUE.concat(todo.map(function (n) { return { name: n }; }));
    toast('加入下载队列：' + todo.length + ' 块');
    if (!DL_QUEUE.busy) nextInQueue();
  }

  function nextInQueue() {
    if (!DL_QUEUE.length) { DL_QUEUE.busy = false; if (document.querySelector('[data-segrow]')) manageSegments(); return; }
    DL_QUEUE.busy = true;
    var job = DL_QUEUE.shift();
    SEG_ACTIVE = job.name;
    toast('开始下载 ' + job.name);
    N.downloadSegment(job.name, 'http://brouter.de/brouter/segments4/' + job.name + '.rd5');
  }

  function offerSegment(name) {
    dialog({ title: '缺少路由数据', msg: '需要下载 ' + name + '.rd5（约 10-30MB）才能在这一片算路线',
      ok: '下载', cancel: '以后再说' }).then(function (ok) {
      if (!ok) return;
      toast('开始下载 ' + name + '…');
      N.downloadSegment(name, 'http://brouter.de/brouter/segments4/' + name + '.rd5');
    });
  }

  var lastSegProgress = null;

  window.onSegProgress = function (got, total, pct) {
    lastSegProgress = { got: got, total: total, pct: pct };
    if (S.map && S.map.dragging && !RECT.on) S.map.dragging.enable();
    $('navBanner').classList.add('on', 'has-prog');
    document.body.classList.add('nav-banner-on');
    if ($('navProgFill')) $('navProgFill').style.width = (total > 0 ? Math.min(100, pct) : 15) + '%';
    var txt = total > 0 ? (pct + '%') : Math.round(got / 1048576) + 'MB';
    $('navRemain').textContent = '下载中 ' + txt;
    $('navOff').textContent = (got / 1048576).toFixed(1) + ' / ' +
      (total > 0 ? (total / 1048576).toFixed(1) : '?') + ' MB';
    var cell = SEG_ACTIVE ? document.querySelector('[data-sg="' + SEG_ACTIVE + '"]') : null;
    if (cell) {
      var stEl = cell.querySelector('small.st');
      var szEl = cell.querySelector('small.sz');
      var bar = cell.querySelector('.segBar i');
      if (stEl) { stEl.textContent = total > 0 ? pct + '%' : '下载中'; stEl.style.color = '#FF6B2B'; }
      if (szEl) szEl.textContent = (got / 1048576).toFixed(1) + ' / ' +
        (total > 0 ? (total / 1048576).toFixed(1) : '?') + ' MB';
      if (bar && total > 0) bar.style.width = Math.min(100, pct) + '%';
      return;
    }
    var rows = document.querySelectorAll('[data-segrow]');
    if (!rows.length) return;
    for (var i = 0; i < rows.length; i++) {
      var name = rows[i].getAttribute('data-segrow');
      var small = rows[i].querySelector('small');
      var bar = rows[i].querySelector('.segBar i');
      if (!small) continue;
      small.textContent = '下载中 ' + (total > 0 ? pct + '%' : '') +
        ' · ' + (got / 1048576).toFixed(1) + ' / ' + (total > 0 ? (total / 1048576).toFixed(1) : '?') + ' MB';
      small.style.color = '#FF6B2B';
      if (bar && total > 0) bar.style.width = Math.min(100, pct) + '%';
    }
  };

  window.onSegDone = function (file, err) {
    if (err) { toast('下载失败：' + err); }
    else { toast('路由数据已就绪：' + file); }
    SEG_ACTIVE = null;
    if (DL_QUEUE.length) { setTimeout(nextInQueue, 400); return; }
    DL_QUEUE.busy = false;
    refreshSheet();
    if (!err && ROUTE.a && ROUTE.b) requestRoute();
  };

  /* ---------- 测距 ---------- */
  function startMeasure() {
    stopMeasure();
    S.measure = { pts: [], layer: L.layerGroup().addTo(S.map) };
    $('navBanner').classList.add('on');
    $('navRemain').textContent = '点地图开始测距';
    $('navOff').textContent = '连点两处以上算距离';
    $('navStop').textContent = '清除';
    closeSheet();
    toast('测距：在地图上点两个点');
  }

  function measureTap(latlng) {
    var w = undisp(latlng.lat, latlng.lng);
    S.measure.pts.push(L.latLng(latlng.lat, latlng.lng));
    S.measure.layer.clearLayers();
    S.measure.pts.forEach(function (p, i) {
      L.circleMarker(p, { radius: 5, color: '#fff', weight: 2, fillColor: '#ffd12e', fillOpacity: 1 })
        .addTo(S.measure.layer);
    });
    if (S.measure.pts.length > 1) {
      L.polyline(S.measure.pts, { color: '#ffd12e', weight: 3, dashArray: '6,6' }).addTo(S.measure.layer);
    }
    var total = 0;
    for (var i = 1; i < S.measure.pts.length; i++) {
      var a = S.measure.pts[i - 1], b = S.measure.pts[i];
      total += Geo.dist([undisp(a.lat, a.lng)[0], undisp(a.lat, a.lng)[1]],
                        [undisp(b.lat, b.lng)[0], undisp(b.lat, b.lng)[1]]);
    }
    $('navRemain').textContent = total >= 1000 ? (total / 1000).toFixed(2) + ' 公里' : Math.round(total) + ' 米';
    if (S.measure.pts.length > 1) {
      var p1 = S.measure.pts[S.measure.pts.length - 2], p2 = S.measure.pts[S.measure.pts.length - 1];
      var w1 = undisp(p1.lat, p1.lng), w2 = undisp(p2.lat, p2.lng);
      var brg = Math.atan2((w2[1] - w1[1]) * Math.cos((w1[0] + w2[0]) / 2 * Math.PI / 180),
                           (w2[0] - w1[0])) * 180 / Math.PI;
      brg = (brg + 360) % 360;
      var dirs = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];
      $('navOff').textContent = S.measure.pts.length + ' 个点 · 上一段 ' + dirs[Math.round(brg / 45) % 8] + ' 方向';
    }
  }

  function stopMeasure() {
    if (S.measure) {
      S.map.removeLayer(S.measure.layer);
      S.measure = null;
    }
    $('navBanner').classList.remove('on', 'warn');
    $('navStop').textContent = '结束';
    clearTimeout(toastT);
    var tEl = $('toast');
    if (tEl) tEl.classList.remove('on');
  }

  /* ---------- 多语言 ---------- */
  var EN = {
    '轨迹': 'Tracks', '底图': 'Layers', '设置': 'Settings', '山脊': 'Ridge',
    '十进制度 (DD)': 'Decimal (DD)', '度分秒 (DMS)': 'DMS',
    '将当前视野地图缓存至本地': 'Cache current map view offline',
    '打点': 'Waypoint', '拍摄': 'Photo', '长按暂停': 'Hold to Pause',
    '请长按暂停，防止误触': 'Hold to pause', '徒步记录中': 'Recording',
    '已暂停记录': 'Paused', '取消合并': 'Cancel merge',
    '户外绳结手册': 'Knot Guide', '全屏看图': 'Fullscreen', '还原界面': 'Exit Fullscreen',
    '周边户外 POI': 'Nearby POIs', '周边开源步道': 'OSM Trails',
    '撤退规划': 'Retreat Plan', '气压校准': 'Barometer Calib',
    '气象': 'Weather', '离线地图': 'Offline Maps', '沿线离线地图': 'Corridor Offline Map',
    '信号': 'Signal', '按信号': 'By signal', '里程(公里)': 'Distance (km)',
    '累计爬升(m) ▾': 'Ascent (m) ▾', '运动耗时 ▾': 'Duration ▾',
    '实时海拔剖面': 'Live Elevation', '继续': 'Resume', '结束': 'Finish',
    '界面风格：战术硬核': 'Style: Tactical', '界面风格：极简': 'Style: Minimal', '切战术': 'Tactical', '切极简': 'Minimal', '开源地图检索（OSM · 国内数据较稀疏）': 'OSM Discovery (Sparse in CN)',
    '开始记录': 'Record', '记录中': 'Recording', '已暂停': 'Paused', '继续记录': 'Resume',
    '暂停': 'Pause', '结束并保存': 'Save', '丢弃本次记录': 'Discard',
    '我的轨迹': 'My Tracks', '路点': 'Waypoints', '统计': 'Stats', '合并轨迹': 'Merge',
    '导入 GPX / KML / KMZ 轨迹': 'Import GPX / KML / KMZ', '全部': 'All',
    '近 7 天': '7 days', '本月': 'This month', '今年': 'This year',
    '条轨迹': 'tracks', '总里程 km': 'Total km', '总用时': 'Total time',
    '地图': 'Map', '工具': 'Tools', '数据': 'Data', '天气': 'Weather',
    '深色': 'Dark', '浅色': 'Light', '界面主题': 'Theme',
    '十进制度': 'Decimal', '度分秒': 'DMS', '坐标显示格式': 'Coordinate format',
    '离线瓦片': 'Offline tiles', '路由数据': 'Routing data', '测距': 'Measure',
    '照片': 'Photos', '备份数据': 'Backup', '恢复备份': 'Restore',
    '紧急联系人': 'Emergency contact', '发送求助': 'Send SOS',
    '心率带': 'Heart rate', '语音播报已开': 'Voice on', '语音播报已关': 'Voice off',
    '叠加图层': 'Overlays', '无': 'None', '等高线': 'Contours', '路网': 'Roads', '卫星': 'Satellite',
    '透明度': 'Opacity', '离线地图包': 'Offline packs', '路线规划': 'Route',
    '取消': 'Cancel', '确定': 'OK', '删除': 'Delete', '保存': 'Save', '关闭': 'Close',
    '重命名': 'Rename', '分组': 'Group', '生成分享图': 'Share image', '在地图上查看': 'Show on map',
    '裁剪轨迹（截取某段里程）': 'Trim track', '删除中间一段': 'Cut middle',
    '导出 / 分享文件': 'Export', '删除这条轨迹': 'Delete track', '回放': 'Replay',
    '同路线排行': 'Ranking', '和另一条对比': 'Compare', '沿这条轨迹导航': 'Navigate',
    '海拔': 'Elevation', '配速': 'Pace', '心率': 'Heart rate', '单色': 'Solid',
    '按海拔': 'By elev', '按速度': 'By speed', '按坡度': 'By slope',
    '用时': 'Time', '平均配速': 'Avg pace', '平均速度': 'Avg speed',
    '累计爬升': 'Ascent', '累计下降': 'Descent', '最高海拔': 'Max elev', '点数': 'Points',
    '正在记录': 'Recording', '公里': 'km', '米': 'm', '终点': 'End',
    '把当前视野存到手机上': 'Save this view offline',
    '离线路径规划需要的区块': 'Blocks for offline routing',
    '转弯、每公里、心率提醒': 'Turns, km splits, HR alerts',
    '地图上点几个点算距离': 'Tap points to measure distance',
    '轨迹、路点、照片缩略图打包成 JSON': 'Tracks, waypoints and photos as JSON',
    '从 JSON 导入': 'Import from JSON',
    '未设置，点这里填手机号': 'Not set, tap to add a phone number',
    '把当前位置发给紧急联系人': 'Send your location to the contact',
    '当前中心位置的实时天气': 'Live weather at map center',
    '已下载区域': 'Downloaded areas', '清空离线瓦片': 'Clear tile cache',
    '释放占用空间': 'Free up space', '下载当前视野': 'Download this view',
    '叠加图层': 'Overlays', '透明度': 'Opacity', '路线规划': 'Route planning',
    '点起点终点，用离线路网算路线': 'Tap start and end, offline routing',
    '支持标准 BLE 心率广播（佳明、高驰、Polar 等）': 'Standard BLE heart rate (Garmin, Coros, Polar)',
    '搜索设备': 'Search devices', '重新搜索': 'Search again', '断开连接': 'Disconnect',
    '心率提醒': 'HR alerts', '已开启': 'On', '已关闭': 'Off',
    '高于这个值提醒（上限）': 'Alert above this (max)',
    '低于这个值提醒（下限）': 'Alert below this (min)',
    '超出范围时震动并提示，每分钟最多一次': 'Vibrate + alert, at most once per minute',
    '只看心率设备': 'HR devices only', '显示全部蓝牙设备': 'Show all BLE devices',
    '照片 1 张': '1 photo', '还没有照片': 'No photos yet',
    '导入 GPX / KML / KMZ 轨迹': 'Import GPX / KML / KMZ',
    '保存时会弹出系统文件选择器，可以自选文件夹': 'The system file picker lets you choose a folder',
    '同路线排行': 'Same-route ranking', '和另一条对比': 'Compare with another',
    '裁剪轨迹（截取某段里程）': 'Trim track', '删除中间一段': 'Cut a middle section',
    '回放': 'Replay', '生成分享图': 'Share image', '在地图上查看': 'Show on map',
    '山脊': 'Ridge'
  };

  var ZH = {};
  Object.keys(EN).forEach(function (k) { ZH[EN[k]] = k; });

  function translateNode(root) {
    if (!root) return;
    var dict = S.lang === 'en' ? EN : ZH;
    var walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, null, false);
    var n;
    while ((n = walker.nextNode())) {
      var raw = n.nodeValue;
      var key = raw.trim();
      if (!key) continue;
      var hit = dict[key];
      if (hit) { n.nodeValue = raw.replace(key, hit); continue; }
      var m = key.match(/^(\d+)\s*(条轨迹|tracks)$/);
      if (m) { n.nodeValue = raw.replace(key, S.lang === 'en' ? m[1] + ' tracks' : m[1] + ' 条轨迹'); continue; }
      m = key.match(/^(.+?)\s*(公里|km)$/);
      if (m) { n.nodeValue = raw.replace(key, m[1] + (S.lang === 'en' ? ' km' : ' 公里')); continue; }
      m = key.match(/^山脊\s*·\s*版本\s*([\d.]+)$/);
      if (m) { n.nodeValue = raw.replace(key, S.lang === 'en' ? 'Field Map · v' + m[1] : '山脊 · 版本 ' + m[1]); continue; }
      m = key.match(/^已连接\s*·\s*(.+)$/);
      if (m) { n.nodeValue = raw.replace(key, S.lang === 'en' ? 'Connected · ' + m[1] : '已连接 · ' + m[1]); continue; }
      m = key.match(/^(\d+)\s*(张|photos?)$/);
      if (m) { n.nodeValue = raw.replace(key, m[1] + (S.lang === 'en' ? ' photos' : ' 张')); continue; }
      m = key.match(/^发现\s*(\d+)\s*(个设备|devices).*$/);
      if (m) { n.nodeValue = m[1] + (S.lang === 'en' ? ' devices found' : ' 个设备'); continue; }
    }
  }

  function setLang(lang) {
    S.lang = lang;
    DB.setMeta('lang', lang);
    document.documentElement.lang = lang === 'en' ? 'en' : 'zh-CN';
    translateNode(document.body);
    refreshSheet();
    toast(lang === 'en' ? 'English' : '中文');
  }

  /* ---------- 语音播报 ---------- */
  function hapticAlert(kind) {
    var pat = kind === 'offtrack' ? '0,180,90,180,90,260'
            : kind === 'hr'       ? '0,150,80,150'
            : kind === 'safety'   ? '0,200,100,200'
            : '0,110';
    try {
      if (NATIVE && typeof N.vibratePattern === 'function') { N.vibratePattern(pat); return; }
      if (NATIVE && typeof N.vibrate === 'function') { N.vibrate(kind === 'offtrack' ? 280 : 140); return; }
    } catch (e) {}
    try {
      if (navigator.vibrate) navigator.vibrate(pat.split(',').slice(1).map(Number));
    } catch (e2) {}
  }

  function speak(text) {
    if (!S.voice || !text) return;
    if (NATIVE && N.speak) { try { N.speak(text); } catch (e) {} }
  }

  function bearing(a, b) {
    var dLon = (b.lo - a.lo) * Math.PI / 180;
    var la1 = a.la * Math.PI / 180, la2 = b.la * Math.PI / 180;
    var y = Math.sin(dLon) * Math.cos(la2);
    var x = Math.cos(la1) * Math.sin(la2) - Math.sin(la1) * Math.cos(la2) * Math.cos(dLon);
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }

  // 从几何走向推转弯点：|转向角| ≥ 35° 认为是一次转弯
  function buildTurns(pts) {
    var out = [], cum = [], total = 0;
    for (var i = 0; i < pts.length; i++) {
      if (i > 0) total += Geo.dist([pts[i - 1].la, pts[i - 1].lo], [pts[i].la, pts[i].lo]);
      cum.push(total);
    }
    for (var k = 2; k < pts.length - 2; k++) {
      var b1 = bearing(pts[k - 4 < 0 ? 0 : k - 4], pts[k]);
      var b2 = bearing(pts[k], pts[k + 4 >= pts.length ? pts.length - 1 : k + 4]);
      var d = b2 - b1;
      while (d > 180) d -= 360;
      while (d < -180) d += 360;
      if (Math.abs(d) >= 35) {
        var last = out[out.length - 1];
        if (last && cum[k] - last.km < 40) { last.angle = d; continue; }   // 合并密集转弯
        out.push({ km: cum[k], angle: d, idx: k });
      }
    }
    return out;
  }

  /* ---------- 蓝牙心率 ---------- */
  window.onHRDevices = function (list) {
    S.hr.devs = list || [];
    refreshSheet();
  };

  window.onHRState = function (d) {
    if (!d) return;
    S.hr.state = d.state;
    if (d.bpm > 0) { S.hr.bpm = d.bpm; S.hr.lastTs = Date.now(); } else if (d.bpm === 0) { S.hr.bpm = null; }
    if (d.state === 'connecting') S.hr.scanning = false;
    if (d.state === 'scanning') { S.hr.scanning = true; S.hr.devs = []; }
    if (d.state === 'scan-stop') {
      S.hr.scanning = false;
      if (!S.hr.devs.length) toast('没找到心率设备，确认手表已开启心率广播');
    }
    if (d.state === 'subscribed' || d.state === 'connected') {
      S.hr.on = true; S.hr.scanning = false;
      $('hudHrRow').classList.remove('hidden');
      if (S.hr.addr) DB.setMeta('hrDev', { addr: S.hr.addr, name: S.hr.name || '' });
    }
    if (d.state === 'disconnected') {
      S.hr.on = false; S.hr.bpm = null;
      $('hudHrRow').classList.add('hidden');
      if (S.hr.auto && !S.hr.manualOff) retryHRConnect();
    }
    if (d.state === 'error') { toast('心率：' + (d.info || '出错')); S.hr.scanning = false; }
    refreshSheet();
  };

  function hrAlert(msg, kind) {
    var a = S.hrAlert, now = Date.now();
    if (!a.on || !msg) return;
    if (kind === 'high') {
      if (now - a.lastHigh < 60000) return;
      a.lastHigh = now;
    } else {
      if (now - a.lastLow < 60000) return;
      a.lastLow = now;
    }
    toast(msg);
    hapticAlert('hr');
    speak(msg.replace('：', ' '));
    var el = $('hudHr');
    if (el) {
      el.style.color = kind === 'high' ? '#ff4d4f' : '#4ea1ff';
      setTimeout(function () { el.style.color = ''; }, 8000);
    }
  }

  function isHrFresh() {
    return !!(S.hr && S.hr.on && S.hr.bpm > 0 && S.hr.lastTs && (Date.now() - S.hr.lastTs) < 12000);
  }
  function clearStaleHrUI() {
    S.hr.bpm = null;
    S.hr.lastTs = 0;
    if ($('hudHrRow')) $('hudHrRow').classList.add('hidden');
    if ($('rpHrChip')) $('rpHrChip').classList.add('hidden');
  }

  window.onHR = function (d) {
    if (!d) return;
    if (d.contact === false || !d.bpm || d.bpm <= 0) {
      clearStaleHrUI();
      return;
    }
    S.hr.bpm = d.bpm;
    S.hr.lastTs = Date.now();
    S.hr.on = true;
    if ($('hudHrRow')) $('hudHrRow').classList.remove('hidden');
    if ($('hudHr')) $('hudHr').textContent = d.bpm;
    if (S.rec) S.hrLast = d.bpm;
    if (d.bpm >= S.hrAlert.high) hrAlert('心率偏高：' + d.bpm + ' bpm', 'high');
    else if (d.bpm <= S.hrAlert.low) hrAlert('心率偏低：' + d.bpm + ' bpm', 'low');
  };

  setInterval(function () {
    if (S.hr && S.hr.bpm && (!S.hr.lastTs || (Date.now() - S.hr.lastTs) >= 12000)) {
      clearStaleHrUI();
    }
  }, 3000);

  var hrRetry = 0;
  function retryHRConnect() {
    if (!S.hr.addr || hrRetry >= 2) return;
    hrRetry++;
    setTimeout(function () {
      if (S.hr.on || !NATIVE) return;
      N.hrConnect(S.hr.addr);
    }, 2500 * hrRetry);
  }

  function autoConnectHR() {
    if (!NATIVE || !N.hrConnect) return;
    DB.getMeta('hrDev').then(function (v) {
      if (!v || !v.addr) return;
      S.hr.addr = v.addr; S.hr.name = v.name || '';
      S.hr.auto = true;
      N.hrConnect(v.addr);
      setTimeout(function () {
        if (!S.hr.on && !S.hr.manualOff) retryHRConnect();
      }, 3000);
    });
  }

  function saveHRAlert() {
    DB.setMeta('hrAlert', { on: S.hrAlert.on, low: S.hrAlert.low, high: S.hrAlert.high });
  }

  function startHRScan() {
    if (!NATIVE || !N.hrScan) { toast('仅 App 内可用'); return; }
    S.hr.scanning = true; S.hr.devs = [];
    N.hrScan();
    renderHR();
  }

  function renderHR() {
    SHEET_RENDER = renderHR;
    var h = '<h3>心率带</h3>';
    var st = S.hr.on ? ('已连接 · ' + (S.hr.bpm ? S.hr.bpm + ' bpm' : '等待数据'))
                     : (S.hr.state === 'connecting' ? '正在连接…'
                       : S.hr.state === 'connected' ? '已连接，正在找心率服务…'
                       : S.hr.scanning ? '正在搜索…' : '未连接');
    h += '<div class="row"><div class="grow"><b class="hrRow"><span class="hrDot ' +
      (S.hr.on ? 'on' : '') + '"></span>' + st + '</b><small>支持标准 BLE 心率广播（佳明、高驰、Polar 等）</small></div></div>';
    h += '<div class="row" id="hrOnly"><div class="grow"><b>' +
      (S.hrOnly ? '只看心率设备' : '显示全部蓝牙设备') + '</b>' +
      '<small>关掉后会列出周围所有蓝牙设备</small></div><span class="chev">切换</span></div>';

    var shown = S.hr.devs.filter(function (d) {
      if (!S.hrOnly) return true;
      if ((d.name || '').indexOf('*') === 0) return true;
      return S.hr.on && S.hr.addr === d.addr;
    });
    if (shown.length) {
      var hrFirst = shown.slice().sort(function (a, b) {
        var ah = (a.name || '').indexOf('*') === 0, bh = (b.name || '').indexOf('*') === 0;
        return (bh ? 1 : 0) - (ah ? 1 : 0);
      });
      h += '<div class="section">发现 ' + shown.length + ' 个设备' +
        (S.hrOnly ? '（只看心率设备）' : '（❤ 为心率设备）') + '</div>';
      h += hrFirst.map(function (d) {
        var nm = d.name || d.addr;
        var isHR = nm.indexOf('*') === 0;
        if (isHR) nm = nm.substring(1);
        var isConn = S.hr.on && S.hr.addr === d.addr;
        return '<div class="row ' + (isConn ? 'sel' : '') + '" data-hrd="' + d.addr + '">' +
          '<div class="grow"><b>' + (isHR ? '❤ ' : '') + Geo.esc(nm) + '</b>' +
          '<small>' + d.addr + (isConn ? ' · ' + (S.hr.bpm || '—') + ' bpm' : '') + '</small></div>' +
          '<span class="chev" style="' + (isConn ? 'color:#2ee06a;font-weight:600' : '') + '">' +
          (isConn ? '已连接' : '连接') + '</span></div>';
      }).join('');
    }
    h += '<div class="section">心率提醒</div>';
    h += '<div class="row" id="hrToggle"><div class="grow"><b>' +
      (S.hrAlert.on ? '已开启' : '已关闭') + '</b><small>超出范围时震动并提示，每分钟最多一次</small></div>' +
      '<span class="chev">切换</span></div>';
    h += '<div class="row" id="hrHigh"><div class="grow"><b>' + S.hrAlert.high + ' bpm</b>' +
      '<small>高于这个值提醒（上限）</small></div><span class="chev">修改</span></div>';
    h += '<div class="row" id="hrLow"><div class="grow"><b>' + S.hrAlert.low + ' bpm</b>' +
      '<small>低于这个值提醒（下限）</small></div><span class="chev">修改</span></div>';
    h += '<button class="btn-wide" id="hrScanBtn">' + (S.hr.scanning ? '重新搜索' : '搜索设备') + '</button>';
    if (S.hr.on) h += '<button class="btn-ghost danger" id="hrDis">断开连接</button>';
    openSub(h, renderSettings);
    $('hrScanBtn').onclick = startHRScan;
    var ho = $('hrOnly');
    if (ho) ho.onclick = function () {
      S.hrOnly = !S.hrOnly;
      DB.setMeta('hrOnly', S.hrOnly);
      renderHR();
    };
    var tg = $('hrToggle');
    if (tg) tg.onclick = function () {
      S.hrAlert.on = !S.hrAlert.on;
      saveHRAlert();
      renderHR();
    };
    var hi = $('hrHigh');
    if (hi) hi.onclick = function () {
      promptDialog({ title: '心率上限', msg: '比如 165', value: String(S.hrAlert.high), ok: '保存' })
        .then(function (v) {
          var n = parseInt(v, 10);
          if (!n || n < 100 || n > 220) { if (v != null) toast('范围 100–220'); return; }
          S.hrAlert.high = n; saveHRAlert(); renderHR();
        });
    };
    var lo = $('hrLow');
    if (lo) lo.onclick = function () {
      promptDialog({ title: '心率下限', msg: '比如 50', value: String(S.hrAlert.low), ok: '保存' })
        .then(function (v) {
          var n = parseInt(v, 10);
          if (!n || n < 30 || n > 120) { if (v != null) toast('范围 30–120'); return; }
          S.hrAlert.low = n; saveHRAlert(); renderHR();
        });
    };
    if ($('hrDis')) $('hrDis').onclick = function () {
      S.hr.manualOff = true;
      DB.setMeta('hrDev', null);
      N.hrDisconnect();
    };
    $('sheetBody').querySelectorAll('[data-hrd]').forEach(function (el) {
      el.onclick = function () {
        if (S.hr.on && S.hr.addr === el.dataset.hrd) { toast('已经连上了'); return; }
        S.hr.addr = el.dataset.hrd;
        var d = S.hr.devs.filter(function (x) { return x.addr === S.hr.addr; })[0];
        S.hr.name = d ? (d.name || '').replace(/^\*/, '') : '';
        S.hr.manualOff = false;
        S.hr.scanning = false;
        if (N.hrStopScan) N.hrStopScan();
        toast('正在连接 ' + (S.hr.name || '设备') + '…');
        setTimeout(function () { N.hrConnect(el.dataset.hrd); }, 500);
      };
    });
  }

  /* ---------- 照片 ---------- */
  var pendingPhoto = null;

  window.onPhoto = function (o) {
    if (!o || !o.thumb) { window._pendingWptPhotoId = null; toast('没拿到照片'); return; }
    if (window._pendingWptPhotoId) {
      var targetWptId = window._pendingWptPhotoId;
      window._pendingWptPhotoId = null;
      var tw = S.wpts.find(function (x) { return x.id === targetWptId; });
      var ph = {
        id: 'p' + Date.now(),
        t: o.t || Date.now(),
        la: tw ? tw.la : (S.lastFix ? S.lastFix.la : S.map.getCenter().lat),
        lo: tw ? tw.lo : (S.lastFix ? S.lastFix.lo : S.map.getCenter().lng),
        thumb: o.thumb,
        note: tw ? (tw.name || '') : '',
        wptId: targetWptId
      };
      S.photos.push(ph);
      DB.putPhoto(ph);
      drawPhotos(); drawWpts();
      toast('已拍摄并关联到路点');
      return;
    }
    pendingPhoto = o;
    var nowD = new Date(o.t || Date.now());
    var defName = '随手拍 ' + String(nowD.getHours()).padStart(2, '0') + ':' + String(nowD.getMinutes()).padStart(2, '0');
    var h = '<h3>保存为带图路点</h3>' +
      '<img class="ph-preview" src="' + photoSrc(o.thumb) + '">' +
      '<input id="photoWptName" class="searchInput" style="margin-bottom:8px" value="' + defName + '" placeholder="路点名称">' +
      '<textarea id="photoNote" placeholder="写点备注，比如「山顶、有水、岔路口」"></textarea>' +
      '<button class="btn-wide" id="photoSave">保存为路点</button>' +
      '<button class="btn-ghost" id="photoDrop">不要这张</button>';
    openSheet(h);
    $('photoSave').onclick = function () {
      var note = (($('photoNote') && $('photoNote').value) || '').trim();
      var wName = (($('photoWptName') && $('photoWptName').value) || '').trim() || defName;
      var c = S.map ? undisp(S.map.getCenter().lat, S.map.getCenter().lng) : [35, 105];
      var la = o.la != null ? o.la : (S.lastFix ? S.lastFix.la : c[0]);
      var lo = o.lo != null ? o.lo : (S.lastFix ? S.lastFix.lo : c[1]);
      var al = (S.lastFix && S.lastFix.al != null) ? S.lastFix.al : null;
      var wId = 'w' + Date.now();
      var w = {
        id: wId, name: wName, note: note, folder: '随手拍', icon: 'camera', color: '#30d158',
        la: la, lo: lo, al: al, t: o.t || Date.now(), thumb: o.thumb, showName: false
      };
      S.wpts.push(w); DB.putWpt(w);
      var ph = {
        id: 'ph' + Date.now(), thumb: o.thumb, file: o.file || null,
        t: o.t || Date.now(), note: note, la: la, lo: lo,
        sessionId: S.sessionId, trackId: null, wptId: wId
      };
      S.photos.push(ph); DB.putPhoto(ph);
      drawWpts();
      closeSheet();
      toast('已保存为带图路点：' + wName);
    };
    $('photoDrop').onclick = function () { closeSheet(); };
  };

  function addPhotoMarker(ph) {
    if (ph.la == null || ph.lo == null) return;
    if (!S.photoLayer) S.photoLayer = L.layerGroup().addTo(S.map);
    var d = disp(ph.la, ph.lo);
    var icon = L.divIcon({
      className: '', iconSize: [34, 34], iconAnchor: [17, 40],
      html: '<div class="ph"><img src="' + photoSrc(ph.thumb) + '">' +
            (ph.note ? '<div class="ph-foot">·</div>' : '') + '</div>'
    });
    var m = L.marker(d, { icon: icon, zIndexOffset: -200 }).addTo(S.photoLayer);
    m.on('click', function () { showPhotoSheet(ph); });
  }

  function showPhotoSheet(ph) {
    var h = '<h3>照片</h3>' +
      '<img class="ph-preview" id="phImg" src="' + photoSrc(ph.thumb) + '">' +
      '<div class="row"><div class="grow"><b id="phNote">' + (ph.note ? Geo.esc(ph.note) : '无备注') + '</b>' +
      '<small>' + new Date(ph.t).toLocaleString('zh-CN') +
      (ph.la != null ? ' · ' + ph.la.toFixed(5) + ', ' + ph.lo.toFixed(5) : '') + '</small></div></div>' +
      '<button class="btn-ghost" id="phNoteEdit">改备注</button>' +
      '<button class="btn-ghost" id="phFull">查看原图</button>' +
      '<button class="btn-ghost danger" id="phDel">删除这张照片</button>';
    openSheet(h);
    $('phNoteEdit').onclick = function () {
      promptDialog({ title: '备注', value: ph.note || '', placeholder: '比如：山顶、有水、路封了', ok: '保存' })
        .then(function (v) {
          if (v == null) return;
          ph.note = v; DB.putPhoto(ph);
          drawPhotos();
          showPhotoSheet(ph);
          toast('已保存备注');
        });
    };
    $('phFull').onclick = function () {
      var src = photoSrc(ph.thumb);
      if (NATIVE && ph.file) {
        var big = N.getPhoto(ph.file);
        if (big) src = 'data:image/jpeg;base64,' + big;
      }
      openViewer(ph, src);
    };
    $('phDel').onclick = function () {
      DB.delPhoto(ph.id);
      S.photos = S.photos.filter(function (x) { return x.id !== ph.id; });
      drawPhotos();
      closeSheet();
      toast('已删除');
    };
  }

  window.onMbtiles = function (list) {
    if (!list) return;
    S.mbtiles = Array.isArray(list) ? list : JSON.parse(list || '[]');
    S.mbtiles.forEach(function (pk) { if (pk.gcj == null) pk.gcj = false; });
    if ($('sheet').classList.contains('open')) renderLayers();
  };

  /* ---------- 图片查看器 ---------- */
  var V = { scale: 1, tx: 0, ty: 0, ph: null, src: '', crop: false, rect: null, pinch: null, pan: null };

  function syncVwSaveBtn() {
    var b = $('vwSave');
    if (!b) return;
    if (V.dirty) {
      b.textContent = '保存修改';
      b.classList.add('dirty');
    } else {
      b.textContent = '存到相册';
      b.classList.remove('dirty');
    }
  }

  function openViewer(ph, src) {
    closeSheet();
    document.body.classList.add('vw-open');
    document.body.classList.remove('crop-mode');
    V.ph = ph; V.src = src; V.origSrc = src; V.dirty = false;
    syncVwSaveBtn();
    var img = $('vwImg');
    img.onload = function () { fitImage(); };
    img.src = src;
    $('viewer').classList.add('on');
    $('vwCropBar').classList.remove('on');
    V.crop = false; V.rect = null;
    clearCropMask();
  }

  function closeViewer() {
    document.body.classList.remove('vw-open', 'crop-mode');
    $('viewer').classList.remove('on');
    $('vwCropBar').classList.remove('on');
    V.crop = false; V.rect = null;
    clearCropMask();
  }

  function fitImage() {
    var img = $('vwImg'), stage = document.querySelector('.vw-stage');
    var sw = stage.clientWidth, sh = stage.clientHeight;
    var nw = img.naturalWidth, nh = img.naturalHeight;
    var k = Math.min(sw / nw, sh / nh, 1);
    img.style.width = Math.round(nw * k) + 'px';
    img.style.height = 'auto';
    V.scale = 1; V.tx = 0; V.ty = 0;
    applyView();
  }

  function applyView() {
    var img = $('vwImg');
    img.style.transform = 'translate(-50%,-50%) translate(' + V.tx + 'px,' + V.ty + 'px) scale(' + V.scale + ')';
    $('vwInfo').textContent = V.scale.toFixed(1) + '×';
  }

  function clearCropMask() {
    var m = document.getElementById('cropBox');
    if (m) m.remove();
  }

  function applyRatio(ratio) {
    var img = $('vwImg'), stage = document.querySelector('.vw-stage');
    var ir = img.getBoundingClientRect(), sr = stage.getBoundingClientRect();
    var ix = ir.left - sr.left, iy = ir.top - sr.top;
    var iw = ir.width, ih = ir.height;
    var w, h;
    if (!ratio) { w = iw; h = ih; }
    else if (ratio >= iw / ih) { w = iw; h = iw / ratio; }
    else { h = ih; w = ih * ratio; }
    w *= 0.94; h *= 0.94;
    var x = ix + (iw - w) / 2, y = iy + (ih - h) / 2;
    V.rect = { x0: x, y0: y, x1: x + w, y1: y + h };
    var box = document.getElementById('cropBox');
    if (box) {
      box.style.display = 'block';
      box.style.left = x + 'px'; box.style.top = y + 'px';
      box.style.width = w + 'px'; box.style.height = h + 'px';
    }
  }

  function enterCrop() {
    document.body.classList.add('crop-mode');
    V.crop = true; V.rect = null;
    V.scale = 1; V.tx = 0; V.ty = 0; applyView();
    $('vwCropBar').classList.add('on');
    clearCropMask();
    var stage = document.querySelector('.vw-stage');
    document.querySelectorAll('.cropPresets button').forEach(function (x) { x.classList.remove('on'); });
    var box = document.createElement('div');
    box.id = 'cropBox';
    box.style.cssText = 'position:absolute;border:1.5px solid #2ee06a;background:rgba(46,224,106,.12);' +
      'display:none;pointer-events:none;border-radius:2px';
    stage.appendChild(box);
    applyRatio(1);
    var first = document.querySelector('.cropPresets button');
    if (first) first.classList.add('on');
  }

  function stagePoint(e) {
    var r = document.querySelector('.vw-stage').getBoundingClientRect();
    var p = e.touches ? e.touches[0] : e;
    return { x: p.clientX - r.left, y: p.clientY - r.top };
  }

  function bindViewer() {
    var stage = document.querySelector('.vw-stage');
    var img = $('vwImg');

    stage.addEventListener('touchstart', function (e) {
      if (V.crop) {
        var p = stagePoint(e);
        V.rect = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
        return;
      }
      if (e.touches.length === 2) {
        var a = e.touches[0], b = e.touches[1];
        V.pinch = {
          d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY),
          s: V.scale, cx: (a.clientX + b.clientX) / 2, cy: (a.clientY + b.clientY) / 2,
          tx: V.tx, ty: V.ty
        };
      } else if (e.touches.length === 1) {
        V.pan = { x: e.touches[0].clientX, y: e.touches[0].clientY, tx: V.tx, ty: V.ty };
      }
    }, { passive: true });

    stage.addEventListener('touchmove', function (e) {
      if (V.crop && V.rect) {
        var p = stagePoint(e);
        V.rect.x1 = p.x; V.rect.y1 = p.y;
        var box = document.getElementById('cropBox');
        if (box) {
          box.style.display = 'block';
          box.style.left = Math.min(V.rect.x0, V.rect.x1) + 'px';
          box.style.top = Math.min(V.rect.y0, V.rect.y1) + 'px';
          box.style.width = Math.abs(V.rect.x1 - V.rect.x0) + 'px';
          box.style.height = Math.abs(V.rect.y1 - V.rect.y0) + 'px';
        }
        e.preventDefault();
        return;
      }
      if (V.pinch && e.touches.length === 2) {
        var a = e.touches[0], b = e.touches[1];
        var d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        V.scale = Math.max(1, Math.min(6, V.pinch.s * d / V.pinch.d));
        applyView();
        e.preventDefault();
        return;
      }
      if (V.pan && e.touches.length === 1 && V.scale > 1) {
        V.tx = V.pan.tx + (e.touches[0].clientX - V.pan.x);
        V.ty = V.pan.ty + (e.touches[0].clientY - V.pan.y);
        applyView();
        e.preventDefault();
      }
    }, { passive: false });

    stage.addEventListener('touchend', function () { V.pinch = null; V.pan = null; });

    // 双击放大/还原
    var lastTap = 0;
    stage.addEventListener('click', function (e) {
      if (V.crop) return;
      var now = Date.now();
      if (now - lastTap < 300) {
        V.scale = V.scale > 1.2 ? 1 : 2.4;
        if (V.scale === 1) { V.tx = 0; V.ty = 0; }
        applyView();
      }
      lastTap = now;
    });

    var vwSx = 0, vwSy = 0;
    stage.addEventListener('touchstart', function (e) {
      if (e.touches.length === 1) { vwSx = e.touches[0].clientX; vwSy = e.touches[0].clientY; }
    }, { passive: true });
    stage.addEventListener('touchend', function (e) {
      var dx = e.changedTouches[0].clientX - vwSx, dy = e.changedTouches[0].clientY - vwSy;
      if (dx > 110 && Math.abs(dy) < Math.abs(dx) * 0.7) closeViewer();
    }, { passive: true });
    $('vwClose').onclick = closeViewer;
    $('vwReset').onclick = function () {
      removeTextLayer();
      if (V.origSrc && V.src !== V.origSrc) { V.src = V.origSrc; $('vwImg').src = V.origSrc; }
      V.dirty = false;
      syncVwSaveBtn();
      fitImage();
    };
    $('vwCrop').onclick = function () { if (!V.crop) enterCrop(); };
    document.querySelectorAll('.cropPresets button').forEach(function (b) {
      b.onclick = function () {
        document.querySelectorAll('.cropPresets button').forEach(function (x) { x.classList.remove('on'); });
        b.classList.add('on');
        applyRatio(parseFloat(b.dataset.ratio));
      };
    });
    $('vwCropCancel').onclick = function () {
      V.crop = false; V.rect = null; clearCropMask();
      $('vwCropBar').classList.remove('on');
      document.body.classList.remove('crop-mode');
    };
    $('vwCropOk').onclick = function () { applyCrop(); };
    $('vwText').onclick = function () { addText(); };
    $('vwSave').onclick = function () {
      if (!V.src) return;
      if (!V.dirty) {
        var b64 = V.src.indexOf(',') >= 0 ? V.src.split(',')[1] : V.src;
        if (NATIVE && typeof N.saveImage === 'function') {
          var ok = N.saveImage('ridge_' + Date.now() + '.jpg', b64);
          toast(ok ? '已保存到手机相册' : '保存失败');
        } else {
          toast('已保存到手机相册');
        }
        return;
      }
      saveViewerAsPhoto(V.src);
    };
  }

  function currentBitmap() {
    return new Promise(function (resolve) {
      var im = new Image();
      im.onload = function () { resolve(im); };
      im.onerror = function () { resolve(null); };
      im.src = V.src;
    });
  }

  function applyCrop() {
    if (!V.rect) { toast('先在图上拖出区域'); return; }
    var img = $('vwImg'), stage = document.querySelector('.vw-stage');
    var ir = img.getBoundingClientRect();
    var sr = stage.getBoundingClientRect();
    var x0 = Math.min(V.rect.x0, V.rect.x1) + sr.left;
    var y0 = Math.min(V.rect.y0, V.rect.y1) + sr.top;
    var w = Math.abs(V.rect.x1 - V.rect.x0), h = Math.abs(V.rect.y1 - V.rect.y0);
    if (w < 24 || h < 24) { toast('选区太小'); return; }
    // 映射到原图坐标
    var k = img.naturalWidth / ir.width;
    var sx = Math.max(0, (x0 - ir.left) * k);
    var sy = Math.max(0, (y0 - ir.top) * k);
    var sw = Math.min(img.naturalWidth - sx, w * k);
    var sh = Math.min(img.naturalHeight - sy, h * k);
    if (sw < 8 || sh < 8) { toast('选区无效'); return; }
    currentBitmap().then(function (bmp) {
      if (!bmp) return;
      var cv = document.createElement('canvas');
      cv.width = Math.round(sw); cv.height = Math.round(sh);
      cv.getContext('2d').drawImage(bmp, sx, sy, sw, sh, 0, 0, cv.width, cv.height);
      V.src = cv.toDataURL('image/jpeg', 0.92);
      $('vwImg').src = V.src;
      V.crop = false; V.rect = null; clearCropMask();
      $('vwCropBar').classList.remove('on');
      document.body.classList.remove('crop-mode');
      V.dirty = true;
      syncVwSaveBtn();
      toast('已裁剪，点「保存修改」生效');
    });
  }

  function addText() {
    promptDialog({ title: '加文字', value: V.text ? V.text.value : '', placeholder: '写点什么', ok: '放上去' })
      .then(function (v) {
        if (v == null) return;
        if (!v) { removeTextLayer(); return; }
        showTextLayer(v);
      });
  }

  function showTextLayer(v) {
    removeTextLayer();
    var stage = document.querySelector('.vw-stage');
    var el = document.createElement('div');
    el.id = 'textLayer';
    el.textContent = v;
    el.style.cssText = 'position:absolute;left:50%;top:72%;transform:translate(-50%,-50%);' +
      'color:#fff;font-size:22px;font-weight:700;text-shadow:0 2px 8px rgba(0,0,0,.75),0 0 2px rgba(0,0,0,.9);' +
      'pointer-events:auto;padding:6px 10px;white-space:nowrap;max-width:90%;overflow:hidden';
    stage.appendChild(el);
    V.text = { value: v, x: stage.clientWidth / 2, y: stage.clientHeight * 0.72 };
    el.style.left = V.text.x + 'px';
    el.style.top = V.text.y + 'px';

    var dragging = false, sx = 0, sy = 0, ox = 0, oy = 0;
    el.addEventListener('touchstart', function (e) {
      dragging = true;
      sx = e.touches[0].clientX; sy = e.touches[0].clientY;
      ox = V.text.x; oy = V.text.y;
      e.stopPropagation();
    }, { passive: true });
    el.addEventListener('touchmove', function (e) {
      if (!dragging) return;
      V.text.x = ox + (e.touches[0].clientX - sx);
      V.text.y = oy + (e.touches[0].clientY - sy);
      el.style.left = V.text.x + 'px';
      el.style.top = V.text.y + 'px';
      e.stopPropagation();
      e.preventDefault();
    }, { passive: false });
    el.addEventListener('touchend', function () { dragging = false; });
    V.dirty = true;
    syncVwSaveBtn();
    toast('文字可拖动位置，调好后点「保存修改」');
  }

  function removeTextLayer() {
    var el = document.getElementById('textLayer');
    if (el) el.remove();
    V.text = null;
  }

  function saveViewerAsPhoto(dataUrl) {
    if (!NATIVE || !N.savePhotoFile) { toast('仅 App 内可用'); return; }
    var b64img = dataUrl.split(',')[1];
    if (V.text && V.text.value) { compososeAndSave(); return; }
    doSave(b64img);
  }

  function doSave(b64img) {
    if (!b64img) { toast('保存失败'); return; }
    var name = 'e' + Date.now() + '.jpg';
    var saved = N.savePhotoFile(name, b64img);
    if (!saved) { toast('保存失败'); return; }
    var ph = {
      id: 'ph' + Date.now(), thumb: b64img, file: saved, t: Date.now(),
      note: (V.ph && V.ph.note ? V.ph.note + ' · ' : '') + '编辑',
      la: V.ph ? V.ph.la : (S.lastFix ? S.lastFix.la : null),
      lo: V.ph ? V.ph.lo : (S.lastFix ? S.lastFix.lo : null),
      sessionId: S.sessionId, trackId: V.ph ? V.ph.trackId : null
    };
    S.photos.push(ph); DB.putPhoto(ph); drawPhotos();
    removeTextLayer();
    V.dirty = false;
    syncVwSaveBtn();
    toast('已保存修改后的照片');
  }

  function compososeAndSave() {
    currentBitmap().then(function (bmp) {
      if (!bmp) return;
      var img = $('vwImg'), stage = document.querySelector('.vw-stage');
      var ir = img.getBoundingClientRect(), sr = stage.getBoundingClientRect();
      var k = bmp.naturalWidth / ir.width;
      var cv = document.createElement('canvas');
      cv.width = bmp.naturalWidth; cv.height = bmp.naturalHeight;
      var ctx = cv.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      var size = Math.round(cv.width / 22);
      ctx.font = '700 ' + size + 'px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineWidth = Math.max(3, size / 8);
      ctx.strokeStyle = 'rgba(0,0,0,.75)';
      ctx.fillStyle = '#fff';
      var tx = (V.text.x + sr.left - ir.left) * k;
      var ty = (V.text.y + sr.top - ir.top) * k;
      ctx.strokeText(V.text.value, tx, ty);
      ctx.fillText(V.text.value, tx, ty);
      var b64 = cv.toDataURL('image/jpeg', 0.92).split(',')[1];
      doSave(b64);
    });
  }

  /* ---------- 导出 / 导入 ---------- */
  function b64(str) {
    var bytes = new TextEncoder().encode(str), bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function photosOfTrack(t) {
    return S.photos.filter(function (p) { return p.trackId === t.id && p.la != null; });
  }

  function exportTrack(t) {
    if (!t) return;
    var mode = 'share';
    function renderExp() {
      var h = '<h3>导出轨迹</h3>' +
        '<div class="seg" style="margin-bottom:10px">' +
          '<button class="' + (mode === 'share' ? 'on' : '') + '" id="expModeShare">直接发微信 / QQ 等</button>' +
          '<button class="' + (mode === 'save' ? 'on' : '') + '" id="expModeSave">保存到本地文件夹</button>' +
        '</div>' +
        '<div class="row" id="expBtSend"><div class="grow"><b>蓝牙近传给附近队友（无网可用）</b><small>直传轨迹与关联路点，队友打开蓝牙接收即可</small></div><span class="chev">›</span></div>' +
        '<div class="row" data-fmt="gpx"><div class="grow"><b>GPX</b><small>最通用，几乎所有户外与运动软件都认</small></div><span class="chev">›</span></div>' +
        '<div class="row" data-fmt="kml"><div class="grow"><b>KML</b><small>Google Earth / 奥维互动地图</small></div><span class="chev">›</span></div>' +
        '<div class="row" data-fmt="geojson"><div class="grow"><b>GeoJSON</b><small>GIS 工具与网页地图</small></div><span class="chev">›</span></div>' +
        '<div class="row" data-fmt="csv"><div class="grow"><b>CSV</b><small>丢进 Excel 算，每行一个点</small></div><span class="chev">›</span></div>' +
        '<div class="aboutLine" style="margin-top:10px">' +
          (mode === 'share' ? '点击格式后直接弹出系统分享面板，可一键发给微信 / QQ 好友' : '点击格式后弹出系统文件选择器，可自选文件夹保存') +
        '</div>';
      openSheet(h);
      if ($('expModeShare')) $('expModeShare').onclick = function () { mode = 'share'; renderExp(); };
      if ($('expModeSave')) $('expModeSave').onclick = function () { mode = 'save'; renderExp(); };
      if ($('expBtSend')) $('expBtSend').onclick = function () {
        var boundWpts = (S.wpts || []).filter(function (w) { return w.trackId === t.id; });
        openBtSendSheet({ v: 1, app: 'ridge', kind: 'track', track: t, wpts: boundWpts }, '轨迹「' + t.name + '」');
      };
      $('sheetBody').querySelectorAll('[data-fmt]').forEach(function (el) {
        el.onclick = function () {
          var fmt = el.dataset.fmt, body, mime;
          var base = safeName(t);
          if (fmt === 'gpx') {
            body = Geo.toGPX(t, S.wpts.concat(photosOfTrack(t).map(function (p) {
              return { la: p.la, lo: p.lo, name: (p.note || '照片'), note: p.note, t: p.t };
            })));
            mime = 'application/gpx+xml'; base += '.gpx';
          }
          else if (fmt === 'kml') { body = toKML(t); mime = 'application/vnd.google-earth.kml+xml'; base += '.kml'; }
          else if (fmt === 'geojson') { body = toGeoJSON(t); mime = 'application/geo+json'; base += '.geojson'; }
          else { body = toCSV(t); mime = 'text/csv'; base += '.csv'; }
          closeSheet();
          if (mode === 'share' && NATIVE && typeof N.shareTextFile === 'function') {
            N.shareTextFile(base, mime, body);
          } else if (NATIVE && N.exportFile) {
            N.exportFile(base, mime, body);
          } else {
            var a = document.createElement('a');
            a.href = URL.createObjectURL(new Blob([body], { type: mime }));
            a.download = base; a.click();
          }
        };
      });
    }
    renderExp();
  }

  function toKML(t) {
    var pts = t.points.filter(function (p) { return !p.gap; });
    var coords = pts.map(function (p) {
      return p.lo.toFixed(7) + ',' + p.la.toFixed(7) + ',' + (p.al != null ? p.al.toFixed(1) : '0');
    }).join(' ');
    return '<?xml version="1.0" encoding="UTF-8"?>\n<kml xmlns="http://www.opengis.net/kml/2.2">\n' +
      '<Document><name>' + Geo.esc(t.name) + '</name><Placemark><LineString><tessellate>1</tessellate>' +
      '<coordinates>' + coords + '</coordinates></LineString></Placemark></Document>\n</kml>\n';
  }

  function toGeoJSON(t) {
    var coords = [];
    t.points.forEach(function (p) {
      if (p.gap) return;
      coords.push([+p.lo.toFixed(7), +p.la.toFixed(7)].concat(p.al != null ? [+p.al.toFixed(1)] : []));
    });
    return JSON.stringify({
      type: 'Feature', properties: {
        name: t.name, time: t.created ? new Date(t.created).toISOString() : null,
        distance: Math.round(t.dist || 0), duration: Math.round((t.dur || 0) / 1000)
      },
      geometry: { type: 'LineString', coordinates: coords }
    }, null, 1);
  }

  var _remotePhotoQueue = {};
  var _rpPendingList = [];
  var _rpInFlight = 0;
  var _rpMaxConc = 4;
  var _rpBatchEnqueued = 0;
  var _rpBatchOk = 0;
  var _rpRedrawTimer = null;

  function scheduleMapPhotoRefresh(immediate) {
    if (_rpRedrawTimer) { clearTimeout(_rpRedrawTimer); _rpRedrawTimer = null; }
    if (immediate) {
      drawWpts();
      drawPhotos();
      if ($('sheet') && $('sheet').classList.contains('open') && typeof refreshSheet === 'function') {
        try { refreshSheet(); } catch (e) {}
      }
      return;
    }
    _rpRedrawTimer = setTimeout(function () {
      _rpRedrawTimer = null;
      drawWpts();
      drawPhotos();
    }, 350);
  }

  function resetRemotePhotoBatch() {
    _rpBatchEnqueued = 0;
    _rpBatchOk = 0;
  }

  function pumpRemotePhotoQueue() {
    while (_rpInFlight < _rpMaxConc && _rpPendingList.length > 0) {
      var job = _rpPendingList.shift();
      _rpInFlight++;
      var reqId = 'rp_' + job.ts + '_' + Math.floor(Math.random() * 100000);
      _remotePhotoQueue[reqId] = job;
      try {
        N.fetchRemotePhoto(reqId, job.url);
      } catch (e) {
        delete _remotePhotoQueue[reqId];
        _rpInFlight = Math.max(0, _rpInFlight - 1);
      }
    }
  }

  function queueRemoteWptPhoto(w, trackId, url, ts) {
    if (_rpBatchEnqueued >= 300) return;
    _rpBatchEnqueued++;
    _rpPendingList.push({ w: w, trackId: trackId, url: url, ts: ts, retries: 0 });
    pumpRemotePhotoQueue();
  }

  window.onRemotePhoto = function (reqId, fullData, thumbData) {
    var job = _remotePhotoQueue[reqId];
    delete _remotePhotoQueue[reqId];
    _rpInFlight = Math.max(0, _rpInFlight - 1);
    if (job) {
      if (!fullData) {
        if (job.retries < 1) {
          job.retries++;
          setTimeout(function () {
            _rpPendingList.push(job);
            pumpRemotePhotoQueue();
          }, 600);
        }
      } else {
        var th = thumbData || fullData;
        var w = job.w;
        if (!w.thumb) { w.thumb = th; DB.putWpt(w); }
        var ph = {
          id: 'ph_' + job.ts + '_' + Math.floor(Math.random() * 1000),
          wptId: w.id,
          trackId: job.trackId || '',
          la: w.la, lo: w.lo,
          t: w.t || job.ts,
          note: w.name || '',
          thumb: th,
          data: fullData
        };
        S.photos.push(ph);
        DB.putPhoto(ph);
        _rpBatchOk++;
        scheduleMapPhotoRefresh(false);
      }
    }
    pumpRemotePhotoQueue();
    if (_rpInFlight === 0 && _rpPendingList.length === 0 && _rpBatchOk > 0) {
      var doneCnt = _rpBatchOk;
      _rpBatchOk = 0;
      scheduleMapPhotoRefresh(true);
      toast('已补全 ' + doneCnt + ' 张路点照片');
    }
  };

  window.onKmzProgress = function () {
    toast('正在流式解压 KMZ 轨迹与照片…');
  };
  window.onKmzReady = function (base64, name) {
    var imgsJson = '{}';
    if (NATIVE && typeof N.popKmzImages === 'function') {
      try { imgsJson = N.popKmzImages() || '{}'; } catch (e) {}
    }
    window.onKmzPicked(base64, name, imgsJson);
  };
  window.onKmzPicked = function (base64, name, imagesJson) {
    try { window._pendingKmzImgs = imagesJson ? JSON.parse(imagesJson) : null; } catch (e) { window._pendingKmzImgs = null; }
    window.onFilePicked(base64, name, null);
  };

  window.onFilePicked = function (base64, name, err) {
    if (err === 'TOO_BIG') { toast('文件太大（>60MB）'); return; }
    if (!base64) { toast('没有选择文件'); return; }
    try {
      var bin = atob(base64), bytes = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      var lower0 = (name || '').toLowerCase();
      if (lower0.indexOf('.fit') >= 0 || (bytes[0] === 0x1f && bytes[1] === 0x8b)) {
        importFit(bytes, name);
        return;
      }
      var text = new TextDecoder('utf-8').decode(bytes);
      if (pendingAction === 'restore') { pendingAction = 'import'; restoreBackup(text); return; }
      pendingAction = 'import';
      var bundle = parseOutdoorBundle(name, text);
      if (!bundle || (!bundle.tracks.length && !bundle.waypoints.length)) {
        if (!S_BATCH.on) toast('没解析出轨迹或路点');
        return;
      }
      var addedT = 0, addedW = 0, lastTrack = null, lastWpt = null;
      var batchTracks = [], batchWpts = [], batchPhotos = [];
      var baseTs = Date.now();
      bundle.tracks.forEach(function (t, idx) {
        t.id = 't' + (baseTs + idx) + '_' + Math.floor(Math.random() * 1000);
        t.created = t.created || (baseTs - 1000 + idx);
        t.dist = calcSmartDist(t.points);
        t.dur = t.dur || 0;
        t.color = t.color || PALETTE[(S.tracks.length + idx) % PALETTE.length];
        S.tracks.unshift(t); batchTracks.push(t);
        showTrackOnMap(t, S_BATCH.on || idx > 0);
        lastTrack = t; addedT++;
      });
      var kmzImgs = window._pendingKmzImgs || null;
      window._pendingKmzImgs = null;
      var kmzImgIdx = null;
      if (kmzImgs) {
        kmzImgIdx = {};
        Object.keys(kmzImgs).forEach(function (k) {
          var v = kmzImgs[k];
          if (!v) return;
          var n = String(k).replace(/\\/g, '/').replace(/^\.\//, '');
          var bn = n.split('/').pop();
          kmzImgIdx[n] = v;
          kmzImgIdx[n.toLowerCase()] = v;
          kmzImgIdx[bn] = v;
          kmzImgIdx[bn.toLowerCase()] = v;
        });
      }
      resetRemotePhotoBatch();
      var addedP = 0, _remotePhotoPendingNow = 0;
      bundle.waypoints.forEach(function (w, idx) {
        w.id = 'w' + (baseTs + idx) + '_' + Math.floor(Math.random() * 1000);
        if (lastTrack) {
          w.trackId = lastTrack.id;
          w.folder = lastTrack.name || w.folder || '导入路点';
        }
        if (kmzImgs && w.imgRefs && w.imgRefs.length) {
          w.imgRefs.forEach(function (ref, ri) {
            var norm = String(ref || '').replace(/\\/g, '/').replace(/^\.\//, '');
            var baseNm = norm.split('/').pop();
            var hit = kmzImgIdx && (kmzImgIdx[norm] || kmzImgIdx[norm.toLowerCase()] || kmzImgIdx[baseNm] || kmzImgIdx[baseNm.toLowerCase()]);
            if (hit && hit.thumb) {
              if (!w.thumb) w.thumb = hit.thumb;
              var ph = {
                id: 'ph' + (baseTs + idx * 10 + ri) + '_' + Math.floor(Math.random() * 1000),
                wptId: w.id,
                trackId: lastTrack ? lastTrack.id : '',
                la: w.la, lo: w.lo,
                t: w.t || baseTs,
                note: w.name || '',
                thumb: hit.thumb,
                data: hit.data || hit.thumb
              };
              S.photos.push(ph);
              batchPhotos.push(ph);
              addedP++;
            }
          });
        }
        var remoteUrls = (w.imgRefs || []).filter(function (u) { return /^https?:\/\//i.test(String(u || '')); });
        delete w.imgRefs;
        w.t = w.t || (baseTs + idx);
        S.wpts.push(w); DB.putWpt(w);
        lastWpt = w; addedW++;
        if (remoteUrls.length && NATIVE && typeof N.fetchRemotePhoto === 'function') {
          remoteUrls.slice(0, 3).forEach(function (u, ri) {
            _remotePhotoPendingNow++; queueRemoteWptPhoto(w, lastTrack ? lastTrack.id : '', u, baseTs + idx * 10 + ri);
          });
        }
      });
      if (batchTracks.length && DB.putTracksBatch) DB.putTracksBatch(batchTracks);
      if (batchWpts.length && DB.putWptsBatch) DB.putWptsBatch(batchWpts);
      if (batchPhotos.length && DB.putPhotosBatch) DB.putPhotosBatch(batchPhotos);
      if (addedW > 0) drawWpts();
      if (addedP > 0) drawPhotos();
      if (S_BATCH.on) {
        S_BATCH.tracks += addedT; S_BATCH.wpts += addedW; S_BATCH.files++;
        if (lastTrack) S_BATCH.lastTrack = lastTrack;
        if (lastWpt) S_BATCH.lastWpt = lastWpt;
      } else {
        if (!lastTrack && lastWpt && S.map) S.map.setView(disp(lastWpt.la, lastWpt.lo), Math.max(S.map.getZoom(), 14));
        closeSheet();
        var parts = [];
        if (addedT) parts.push(addedT + ' 条轨迹');
        if (addedW) parts.push(addedW + ' 个路点');
        if (addedP) parts.push(addedP + ' 张照片');
        var noImgHint = (!addedP && addedW > 0 && !_remotePhotoPendingNow) ? '（文件内不含图片）' : '';
        toast('已导入：' + parts.join(' · ') + noImgHint);
      }
    } catch (e) { toast('导入失败：' + e.message); }
  };

  function importFit(bytes, name) {
    (async function () {
      try {
        if (bytes[0] === 0x1f && bytes[1] === 0x8b && window.DecompressionStream) {
          var ds = new DecompressionStream('gzip');
          var stream = new Blob([bytes]).stream().pipeThrough(ds);
          var buf = await new Response(stream).arrayBuffer();
          bytes = new Uint8Array(buf);
        }
        var t = parseFIT(bytes, name);
        if (!t) { toast('FIT 里没解析出轨迹'); return; }
        t.id = 't' + Date.now(); t.created = t.points[0].t || Date.now();
        t.dist = Geo.trackDist(t.points);
        t.dur = (t.points[t.points.length - 1].t || 0) - (t.points[0].t || 0);
        S.tracks.unshift(t); DB.putTrack(t); showTrackOnMap(t); closeSheet();
        toast('已导入 FIT：' + t.points.length + ' 个点');
      } catch (e) { toast('FIT 解析失败：' + e.message); }
    })();
  }

  // 精简 FIT 解析：只取 record 消息（位置/海拔/时间/速度）
  function parseFIT(bytes, name) {
    var n = bytes.length;
    if (n < 14) return null;
    var hdr = bytes[0];
    if (hdr !== 12 && hdr !== 14) return null;
    var dataSize = bytes[4] | (bytes[5] << 8) | (bytes[6] << 16) | (bytes[7] << 24);
    var dataEnd = Math.min(n, hdr + dataSize);
    var defs = [], pts = [], pos = hdr, lastTs = 0;

    function u16(p, big) {
      return big ? (bytes[p] << 8 | bytes[p + 1]) : (bytes[p] | (bytes[p + 1] << 8));
    }

    while (pos < dataEnd) {
      var b0 = bytes[pos];
      var isDef = (b0 & 0x40) === 0x40;
      var compressed = !isDef && (b0 & 0x80) === 0;
      if (isDef) {
        var local = b0 & 0x0f;
        var dev = (b0 & 0x20) === 0x20;
        pos += 1;           // header
        pos += 1;           // reserved
        var arch = bytes[pos++];
        var gmn = u16(pos, arch === 1); pos += 2;
        var nf = bytes[pos++];
        var fields = [];
        for (var f = 0; f < nf; f++) {
          fields.push({ num: bytes[pos], size: bytes[pos + 1] });
          pos += 3;
        }
        if (dev) {
          var nd = bytes[pos++];
          pos += 3 * nd;
        }
        if (pos > dataEnd) break;
        defs[local] = { gmn: gmn, fields: fields, big: arch === 1 };
        continue;
      }
      // 数据消息
      var localType, timeOffset = null;
      if (b0 & 0x80) {                 // 压缩时间戳头
        timeOffset = b0 & 0x1f;
        localType = (b0 >> 5) & 0x03;
      } else {                         // 普通数据头
        localType = b0 & 0x0f;
      }
      pos += 1;
      var def = defs[localType];
      if (!def) break;
      var vals = {};
      for (var i = 0; i < def.fields.length; i++) {
        var fd = def.fields[i];
        if (pos + fd.size > dataEnd) { pos = dataEnd; break; }
        var v = 0;
        for (var k = 0; k < fd.size; k++) {
          var byte = bytes[pos + (def.big ? k : fd.size - 1 - k)];
          v = v * 256 + byte;
        }
        var invalid = (fd.size === 1 && v === 0xff) || (fd.size === 2 && v === 0xffff) ||
                      (fd.size === 4 && v === 0xffffffff);
        if (fd.num !== 253 && !invalid) vals[fd.num] = v;
        if (fd.num === 253 && !invalid) { vals[253] = v; lastTs = v; }
        pos += fd.size;
      }
      if (def.gmn === 20) {
        var la = vals[0], lo = vals[1];
        if (la == null || lo == null) continue;
        var lat = la >= 0x80000000 ? la - 0x100000000 : la;
        var lon = lo >= 0x80000000 ? lo - 0x100000000 : lo;
        var plat = lat * (180 / 2147483648), plon = lon * (180 / 2147483648);
        if (!isFinite(plat) || !isFinite(plon) || Math.abs(plat) > 90 || Math.abs(plon) > 180) continue;
        var p = { la: plat, lo: plon };
        if (vals[2] != null) p.al = vals[2] / 5 - 500;
        var ts = vals[253];
        if (ts == null && lastTs && timeOffset != null) {
          ts = lastTs + ((timeOffset - (lastTs % 32) + 32) % 32);
        }
        if (ts != null) p.t = 631065600000 + ts * 1000;
        pts.push(p);
      }
    }
    if (pts.length < 2) return null;
    return finalize(name, name.replace(/\.[^.]+$/, ''), pts);
  }

  var S_BATCH = { on: false, total: 0, files: 0, tracks: 0, wpts: 0, lastTrack: null, lastWpt: null };
  window.onBatchStart = function (n) {
    S_BATCH = { on: true, total: n || 0, files: 0, tracks: 0, wpts: 0, lastTrack: null, lastWpt: null };
    toast('正在批量导入 ' + (n || '') + ' 个文件…');
  };
  window.onBatchEnd = function () {
    var b = S_BATCH;
    S_BATCH = { on: false, total: 0, files: 0, tracks: 0, wpts: 0, lastTrack: null, lastWpt: null };
    if (b.lastTrack) showTrackOnMap(b.lastTrack, false);
    else if (b.lastWpt && S.map) S.map.setView(disp(b.lastWpt.la, b.lastWpt.lo), Math.max(S.map.getZoom(), 14));
    closeSheet();
    var parts = [];
    if (b.tracks) parts.push(b.tracks + ' 条轨迹');
    if (b.wpts) parts.push(b.wpts + ' 个路点');
    toast(parts.length ? ('批量导入完成（' + b.files + ' 个文件）：' + parts.join('、')) : '批量导入未解析出有效轨迹或路点');
  };

  function stripHtmlClean(s) {
    return String(s || '').replace(/<[^>]+>/g, ' ').replace(/&nbsp;/gi, ' ').replace(/\s+/g, ' ').trim();
  }
  function calcSmartDist(pts) {
    var d = 0, prev = null;
    for (var i = 0; i < (pts || []).length; i++) {
      var p = pts[i];
      if (!p || p.gap) { prev = null; continue; }
      if (prev) d += Geo.dist([prev.la, prev.lo], [p.la, p.lo]);
      prev = p;
    }
    return d;
  }

  function parseOutdoorBundle(name, text) {
    var lower = (name || '').toLowerCase();
    var cleanFile = (name || '导入').replace(/\.(gpx|kml|kmz|tcx|geojson|json)$/i, '');
    if (lower.indexOf('.gpx') >= 0 || text.indexOf('<gpx') >= 0) {
      return parseGPXBundle(text, cleanFile);
    }
    if (lower.indexOf('.kml') >= 0 || lower.indexOf('.kmz') >= 0 || text.indexOf('<kml') >= 0) {
      return parseKMLBundle(text, cleanFile);
    }
    var single = parseTrackFile(name, text);
    return { tracks: single ? [single] : [], waypoints: [] };
  }

  function parseGPXBundle(text, cleanFile) {
    var doc = new DOMParser().parseFromString(text, 'text/xml');
    var tracks = [], waypoints = [];
    // 1. All <trk> elements
    var trks = allByLocal(doc, 'trk');
    trks.forEach(function (trk, idx) {
      var nmEl = trk.getElementsByTagName('name')[0];
      var descEl = trk.getElementsByTagName('desc')[0];
      var segs = trk.getElementsByTagName('trkseg');
      var list = segs.length ? segs : [trk];
      var pts = [];
      for (var s = 0; s < list.length; s++) {
        var nodes = list[s].getElementsByTagName('trkpt');
        for (var i = 0; i < nodes.length; i++) {
          var n = nodes[i], la = parseFloat(n.getAttribute('lat')), lo = parseFloat(n.getAttribute('lon'));
          if (isNaN(la) || isNaN(lo)) continue;
          var ele = n.getElementsByTagName('ele')[0], tm = n.getElementsByTagName('time')[0];
          var p = { la: la, lo: lo };
          if (ele) { var ev = parseFloat(ele.textContent); if (!isNaN(ev)) p.al = ev; }
          if (tm) { var d = parseIsoTime(tm.textContent); if (!isNaN(d)) p.t = d; }
          if (i === 0 && s > 0) p.gap = true;
          pts.push(p);
        }
      }
      if (pts.length >= 2) {
        var t = finalize(cleanFile, (nmEl && nmEl.textContent) || (trks.length > 1 ? (cleanFile + ' #' + (idx + 1)) : cleanFile), pts);
        if (descEl) t.note = stripHtmlClean(descEl.textContent);
        t.group = cleanFile;
        tracks.push(t);
      }
    });
    // 2. Fallback <rte> routes if no <trk>
    if (!tracks.length) {
      allByLocal(doc, 'rte').forEach(function (rte, idx) {
        var nmEl = rte.getElementsByTagName('name')[0];
        var pts = [];
        var rpts = rte.getElementsByTagName('rtept');
        for (var i = 0; i < rpts.length; i++) {
          var n = rpts[i], la = parseFloat(n.getAttribute('lat')), lo = parseFloat(n.getAttribute('lon'));
          if (isNaN(la) || isNaN(lo)) continue;
          var ele = n.getElementsByTagName('ele')[0];
          var p = { la: la, lo: lo };
          if (ele) { var ev = parseFloat(ele.textContent); if (!isNaN(ev)) p.al = ev; }
          pts.push(p);
        }
        if (pts.length >= 2) {
          var t = finalize(cleanFile, (nmEl && nmEl.textContent) || cleanFile, pts);
          t.group = cleanFile;
          tracks.push(t);
        }
      });
    }
    // 3. All <wpt> waypoints (2bulu / Fooooot / Garmin)
    allByLocal(doc, 'wpt').forEach(function (w, idx) {
      var la = parseFloat(w.getAttribute('lat')), lo = parseFloat(w.getAttribute('lon'));
      if (isNaN(la) || isNaN(lo)) return;
      var nmEl = w.getElementsByTagName('name')[0];
      var descEl = w.getElementsByTagName('desc')[0] || w.getElementsByTagName('cmt')[0];
      var eleEl = w.getElementsByTagName('ele')[0];
      var al = eleEl ? parseFloat(eleEl.textContent) : null;
      waypoints.push({
        name: (nmEl && nmEl.textContent.trim()) || ('路点 ' + (idx + 1)),
        note: descEl ? stripHtmlClean(descEl.textContent) : '',
        folder: cleanFile || 'GPX导入',
        icon: 'pin', color: '#2997ff',
        la: la, lo: lo, al: (al != null && !isNaN(al)) ? al : null,
        showName: true
      });
    });
    return { tracks: tracks, waypoints: waypoints };
  }

  function parseKMLBundle(text, cleanFile) {
    var doc = new DOMParser().parseFromString(text, 'text/xml');
    var tracks = [], waypoints = [];
    function parseCoordStr(str) {
      var pts = [];
      (str || '').trim().split(/\s+/).forEach(function (tok) {
        var c = tok.split(',');
        if (c.length < 2) return;
        var lo = parseFloat(c[0]), la = parseFloat(c[1]), al = c.length > 2 ? parseFloat(c[2]) : NaN;
        if (isNaN(la) || isNaN(lo)) return;
        var p = { la: la, lo: lo };
        if (!isNaN(al)) p.al = al;
        pts.push(p);
      });
      return pts;
    }
    function directChildText(el, tag) {
      for (var i = 0; i < el.childNodes.length; i++) {
        var c = el.childNodes[i];
        if (c.nodeType === 1 && (c.localName || c.nodeName.split(':').pop()) === tag) return (c.textContent || '').trim();
      }
      return '';
    }
    var docName = '';
    var docEl = allByLocal(doc, 'Document')[0];
    if (docEl) docName = directChildText(docEl, 'name') || '';
    var genericRe = /^(轨迹片段|轨迹|主轨迹|路径|路线|脚印|标注点|track|route|path|segment|line)[\s_\-]*\d*$/i;
    var bestRouteName = (docName && !genericRe.test(docName.trim())) ? docName.trim() : (cleanFile || '导入轨迹');

    function extractImgRefs(el) {
      var refs = [];
      var rawDesc = directChildText(el, 'description') || '';
      var re = /<img[^>]+src=["']([^"']+)["']/gi, m;
      while ((m = re.exec(rawDesc)) !== null) if (refs.indexOf(m[1]) < 0) refs.push(m[1]);
      var urlRe = /https?:\/\/[^\s"'<>]+\.(?:jpg|jpeg|png|webp)(?:\?[^\s"'<>]*)?/gi;
      var um = rawDesc.match(urlRe);
      if (um) um.forEach(function (u) { if (refs.indexOf(u) < 0) refs.push(u); });
      allByLocal(el, 'link').forEach(function (lk) {
        var href = lk.getAttribute('href') || '';
        if (/\.(?:jpg|jpeg|png|webp)(?:\?|$)/i.test(href) && refs.indexOf(href) < 0) refs.push(href);
      });
      var exts = allByLocal(el, 'Data').concat(allByLocal(el, 'SimpleData'));
      exts.forEach(function (d) {
        var txt = (d.textContent || '').trim();
        var nm = (d.getAttribute('name') || '').toLowerCase();
        var ms = txt.match(/[^\s"'<>]+\.(?:jpg|jpeg|png|webp)(?:\?[^\s"'<>]*)?/gi);
        if (ms) ms.forEach(function (x) { if (refs.indexOf(x) < 0) refs.push(x); });
        if (/(?:img|photo|pic|media|attach|url)/i.test(nm) || /2bulu\.com|foooooot\.com/i.test(txt)) {
          var u2 = txt.match(/https?:\/\/[^\s"'<>]+/gi);
          if (u2) u2.forEach(function (x) { if (refs.indexOf(x) < 0) refs.push(x); });
        }
      });
      return refs;
    }

    function walk(node, folderName) {
      if (!node || node.nodeType !== 1) return;
      var ln = node.localName || node.nodeName.split(':').pop();
      if (ln === 'Folder' || ln === 'Document') {
        var fn = directChildText(node, 'name');
        var nextFolder = (ln === 'Folder' && fn && !genericRe.test(fn.trim())) ? fn.trim() : (folderName || bestRouteName);
        for (var i = 0; i < node.childNodes.length; i++) walk(node.childNodes[i], nextFolder);
        return;
      }
      if (ln === 'Placemark') {
        var rawPmName = directChildText(node, 'name');
        var pmName = (rawPmName && !genericRe.test(rawPmName.trim())) ? rawPmName.trim() : bestRouteName;
        var pmDesc = stripHtmlClean(directChildText(node, 'description'));
        var pmImgs = extractImgRefs(node);
        var grp = (folderName && !genericRe.test(folderName.trim())) ? folderName.trim() : bestRouteName;
        // Check LineString(s)
        var lines = allByLocal(node, 'LineString');
        if (lines.length) {
          var pts = [];
          lines.forEach(function (ls, li) {
            var cEl = allByLocal(ls, 'coordinates')[0];
            var segPts = parseCoordStr(cEl ? cEl.textContent : '');
            if (segPts.length) {
              if (li > 0) segPts[0].gap = true;
              pts = pts.concat(segPts);
            }
          });
          if (pts.length >= 2) {
            var t = finalize(cleanFile, pmName, pts);
            t.group = '导入轨迹'; if (pmDesc) t.note = pmDesc;
            tracks.push(t);
          }
        }
        // Check gx:Track
        var gxTrks = allByLocal(node, 'Track');
        if (!lines.length && gxTrks.length) {
          var gPts = [];
          gxTrks.forEach(function (gt, gi) {
            var coords = allByLocal(gt, 'coord');
            var whens = allByLocal(gt, 'when');
            coords.forEach(function (ce, ci) {
              var sp = (ce.textContent || '').trim().split(/\s+/);
              if (sp.length < 2) return;
              var lo = parseFloat(sp[0]), la = parseFloat(sp[1]), al = sp.length > 2 ? parseFloat(sp[2]) : NaN;
              if (isNaN(la) || isNaN(lo)) return;
              var p = { la: la, lo: lo };
              if (!isNaN(al)) p.al = al;
              if (whens[ci]) { var d = parseIsoTime(whens[ci].textContent); if (!isNaN(d)) p.t = d; }
              if (ci === 0 && gi > 0) p.gap = true;
              gPts.push(p);
            });
          });
          if (gPts.length >= 2) {
            var t2 = finalize(cleanFile, pmName, gPts);
            t2.group = '导入轨迹'; if (pmDesc) t2.note = pmDesc;
            tracks.push(t2);
          }
        }
        // Check Point (OviMap / 2bulu Waypoints)
        var points = allByLocal(node, 'Point');
        points.forEach(function (ptNode) {
          var cEl = allByLocal(ptNode, 'coordinates')[0];
          var arr = parseCoordStr(cEl ? cEl.textContent : '');
          if (!arr.length) return;
          waypoints.push({
            name: (rawPmName && rawPmName.trim()) ? rawPmName.trim() : (pmName || '导入路点'),
            note: pmDesc,
            folder: bestRouteName,
            imgRefs: pmImgs,
            icon: 'pin', color: '#75A9C9',
            la: arr[0].la, lo: arr[0].lo, al: arr[0].al != null ? arr[0].al : null,
            showName: true
          });
        });
        return;
      }
      for (var j = 0; j < node.childNodes.length; j++) walk(node.childNodes[j], folderName);
    }
    walk(doc.documentElement, bestRouteName);
    if (tracks.length > 1) {
      tracks.forEach(function (tk, ti) {
        if (tk.name === bestRouteName) tk.name = bestRouteName + ' (' + (ti + 1) + ')';
      });
    }
    return { tracks: tracks, waypoints: waypoints };
  }

  function parseTrackFile(name, text) {
    var lower = (name || '').toLowerCase();
    if (lower.indexOf('.gpx') >= 0 || text.indexOf('<gpx') >= 0) return parseGPX(text, name);
    if (lower.indexOf('.tcx') >= 0 || text.indexOf('<TrainingCenterDatabase') >= 0) return parseTCX(text, name);
    if (lower.indexOf('.kmz') >= 0) text = text; // 原生已解出 kml
    if (lower.indexOf('.kml') >= 0 || lower.indexOf('.kmz') >= 0 || text.indexOf('<kml') >= 0) return parseKML(text, name);
    if (text.trim().charAt(0) === '{') return parseGeoJSON(text, name);
    return null;
  }

  function parseGPX(text, name) {
    var doc = new DOMParser().parseFromString(text, 'text/xml');
    var trk = doc.querySelector('trk');
    var nm = trk && trk.querySelector('name');
    var pts = [], prevSeg = null;
    var segs = doc.querySelectorAll('trkseg').length ? doc.querySelectorAll('trkseg') : [doc];
    for (var s = 0; s < segs.length; s++) {
      var nodes = segs[s].querySelectorAll('trkpt');
      for (var i = 0; i < nodes.length; i++) {
        var n = nodes[i], la = parseFloat(n.getAttribute('lat')), lo = parseFloat(n.getAttribute('lon'));
        if (isNaN(la) || isNaN(lo)) continue;
        var ele = n.querySelector('ele'), tm = n.querySelector('time');
        var p = { la: la, lo: lo };
        if (ele) p.al = parseFloat(ele.textContent);
        if (tm) { var d = parseIsoTime(tm.textContent); if (!isNaN(d)) p.t = d; }
        if (i === 0 && s > 0) p.gap = true;
        pts.push(p);
      }
    }
    if (!pts.length) return null;
    return finalize(name, nm && nm.textContent, pts);
  }

  function allByLocal(doc, name) {
    var out = [], els = doc.getElementsByTagName('*');
    for (var i = 0; i < els.length; i++) {
      var e = els[i], ln = e.localName || e.nodeName.split(':').pop();
      if (ln === name) out.push(e);
    }
    return out;
  }

  function parseTCX(text, name) {
    var doc = new DOMParser().parseFromString(text, 'text/xml');
    var nm = doc.getElementsByTagName('Name')[0] || doc.getElementsByTagName('name')[0];
    var nodes = doc.getElementsByTagName('Trackpoint');
    var pts = [];
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      var la = parseFloat(n.getElementsByTagName('LatitudeDegrees')[0] && n.getElementsByTagName('LatitudeDegrees')[0].textContent);
      var lo = parseFloat(n.getElementsByTagName('LongitudeDegrees')[0] && n.getElementsByTagName('LongitudeDegrees')[0].textContent);
      if (isNaN(la) || isNaN(lo)) continue;
      var p = { la: la, lo: lo };
      var al = n.getElementsByTagName('AltitudeMeters')[0];
      if (al) p.al = parseFloat(al.textContent);
      var tm = n.getElementsByTagName('Time')[0];
      if (tm) { var d = parseIsoTime(tm.textContent); if (!isNaN(d)) p.t = d; }
      pts.push(p);
    }
    return pts.length ? finalize(name, nm && nm.textContent, pts) : null;
  }

  function parseKML(text, name) {
    var doc = new DOMParser().parseFromString(text, 'text/xml');
    var nmEl = allByLocal(doc, 'name')[0];
    var pts = [];
    allByLocal(doc, 'LineString').forEach(function (line) {
      var cs = allByLocal(line, 'coordinates')[0];
      if (!cs) return;
      var arr = cs.textContent.trim().split(/\s+/);
      arr.forEach(function (c, i) {
        var a = c.split(',');
        if (a.length < 2) return;
        var lo = parseFloat(a[0]), la = parseFloat(a[1]);
        if (isNaN(la) || isNaN(lo)) return;
        if (i === 0 && pts.length) pts.push({ gap: true });
        pts.push({ la: la, lo: lo, al: a[2] ? parseFloat(a[2]) : undefined });
      });
    });
    allByLocal(doc, 'Track').forEach(function (tr) {          // Google gx:Track
      var coords = allByLocal(tr, 'coord'), whens = allByLocal(tr, 'when');
      if (!coords.length) return;
      if (pts.length) pts.push({ gap: true });
      for (var i = 0; i < coords.length; i++) {
        var a = coords[i].textContent.trim().split(/\s+/);
        var lo = parseFloat(a[0]), la = parseFloat(a[1]);
        if (isNaN(la) || isNaN(lo)) continue;
        var p = { la: la, lo: lo, al: a[2] ? parseFloat(a[2]) : undefined };
        if (whens[i]) { var d = parseIsoTime(whens[i].textContent); if (!isNaN(d)) p.t = d; }
        pts.push(p);
      }
    });
    return pts.length ? finalize(name, nmEl && nmEl.textContent, pts) : null;
  }

  function parseGeoJSON(text, name) {
    var j = JSON.parse(text), pts = [];
    function line(coords) {
      for (var i = 0; i < coords.length; i++) {
        if (i === 0 && pts.length) pts.push({ gap: true });
        pts.push({ la: coords[i][1], lo: coords[i][0], al: coords[i][2] });
      }
    }
    (function walk(f) {
      if (!f) return;
      if (f.type === 'FeatureCollection') f.features.forEach(walk);
      else if (f.type === 'Feature') walk(f.geometry);
      else if (f.type === 'LineString') line(f.coordinates);
      else if (f.type === 'MultiLineString') f.coordinates.forEach(line);
    })(j.type === 'FeatureCollection' || j.type === 'Feature' ? j : { type: 'Feature', geometry: j });
    return pts.length ? finalize(name, null, pts) : null;
  }

  function parseIsoTime(str) {
    if (!str) return NaN;
    var s = String(str).trim();
    if (!s) return NaN;
    var m = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:?\d{2})?$/i.exec(s);
    if (m) {
      var ms = m[7] ? parseInt((m[7] + '000').slice(0, 3), 10) : 0;
      var tz = m[8];
      if (!tz || tz.toUpperCase() === 'Z') {
        return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], ms);
      }
      var sign = tz[0] === '-' ? -1 : 1;
      var tzClean = tz.slice(1).replace(':', '');
      var offMin = sign * (parseInt(tzClean.slice(0, 2), 10) * 60 + parseInt(tzClean.slice(2, 4), 10));
      return Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6], ms) - offMin * 60000;
    }
    return Date.parse(s);
  }

  function finalize(fileName, xmlName, pts) {
    var nm = (xmlName || '').trim() || (fileName || '导入轨迹').replace(/\.[^.]+$/, '');
    var dur = 0, t0 = pts[0].t, t1 = pts[pts.length - 1].t;
    if (t0 && t1 && t1 > t0) dur = t1 - t0;
    return { name: nm, kind: 'route', points: pts, dur: dur, created: t0 || Date.now() };
  }

  /* ---------- 事件 ---------- */
  function bind() {
    var tb = $('btnTheme');
    if (tb) tb.onclick = function () { toggleTheme(!document.body.classList.contains('light')); };
    if ($('btnSettings')) $('btnSettings').onclick = renderSettings;
    if ($('btnSearch')) $('btnSearch').onclick = renderPlaceSearch;
    if ($('btnFullMap')) $('btnFullMap').onclick = function () { setFullscreenMap(true); };
    if ($('btnLayers')) $('btnLayers').onclick = renderLayers;
    if ($('btnWeather')) $('btnWeather').onclick = function () { renderWeather(null); };
    function setPrimaryNav(active) {
      ['navMap', 'btnTools', 'btnData'].forEach(function (id) {
        var el = $(id);
        if (el) el.classList.toggle('active', id === active);
      });
    }
    if ($('navMap')) $('navMap').onclick = function () { setPrimaryNav('navMap'); closeSheet(); };
    if ($('btnData')) $('btnData').onclick = function () { setPrimaryNav('btnData'); renderDataHub(S.dataTab || 'tracks'); };
    if ($('btnTools')) $('btnTools').onclick = function () { setPrimaryNav('btnTools'); renderToolbox(); };
    if ($('sheetClose')) $('sheetClose').onclick = function () { window.goBack(); };
    if ($('btnTracks')) $('btnTracks').onclick = function () { renderDataHub('tracks'); };
    $('mask').onclick = closeSheet;
    S.map.on('dragstart', function () { S.follow = false; $('btnLocate').classList.remove('on'); });
    S.map.on('contextmenu', function (e) { addWpt(e.latlng); });
    S.map.on('mousedown', function (e) {
      if (!RECT.on) return;
      RECT.start = e.latlng;
      if (RECT.rect) { S.map.removeLayer(RECT.rect); RECT.rect = null; }
      S.map.dragging.disable();
    });
    S.map.on('mousemove', function (e) {
      if (!RECT.on || !RECT.start) return;
      var b = L.latLngBounds(RECT.start, e.latlng);
      if (!RECT.rect) {
        RECT.rect = L.rectangle(b, { color: '#FF6B2B', weight: 2, fillOpacity: 0.12 }).addTo(S.map);
      } else {
        RECT.rect.setBounds(b);
      }
    });
    function finishRectBounds(b) {
      RECT.start = null;
      if (RECT.mode === 'tiles') {
        endRectSelect(false);
        downloadArea(b);
        return;
      }
      var names = rectSegments(b);
      $('navRemain').textContent = '选中 ' + names.length + ' 个区块';
      $('navOff').textContent = '点确认开始下载';
      dialog({ title: '框选结果', msg: '覆盖 ' + names.length + ' 个区块：' + names.join('、'),
        ok: '下载这些', cancel: '重画' }).then(function (ok) {
        if (ok) { endRectSelect(false); queueSegments(names); }
        else { endRectSelect(false); startRectSelect(); }
      });
    }
    S.map.on('mouseup', function (e) {
      if (!RECT.on || !RECT.start) return;
      var b = L.latLngBounds(RECT.start, e.latlng);
      finishRectBounds(b);
    });
    (function () {
      var mc = S.map && S.map.getContainer ? S.map.getContainer() : $('map');
      if (!mc) return;
      var tPt0 = null, tLast = null;
      function touchToLL(t) {
        if (S.map.mouseEventToLatLng) return S.map.mouseEventToLatLng(t);
        var rc = mc.getBoundingClientRect();
        return S.map.containerPointToLatLng([t.clientX - rc.left, t.clientY - rc.top]);
      }
      mc.addEventListener('touchstart', function (e) {
        if (!RECT.on) return;
        if (e.touches.length !== 1) { tPt0 = null; RECT.start = null; return; }
        var t0 = e.touches[0];
        tPt0 = { x: t0.clientX, y: t0.clientY };
        tLast = tPt0;
        RECT.start = touchToLL(t0);
        if (RECT.rect) { S.map.removeLayer(RECT.rect); RECT.rect = null; }
        if (S.map.dragging) S.map.dragging.disable();
      }, { passive: true });
      mc.addEventListener('touchmove', function (e) {
        if (!RECT.on || !RECT.start || e.touches.length !== 1) return;
        e.preventDefault();
        var t0 = e.touches[0];
        tLast = { x: t0.clientX, y: t0.clientY };
        var b = L.latLngBounds(RECT.start, touchToLL(t0));
        if (!RECT.rect) {
          RECT.rect = L.rectangle(b, { color: '#FF6B2B', weight: 2.5, fillOpacity: 0.16 }).addTo(S.map);
        } else {
          RECT.rect.setBounds(b);
        }
      }, { passive: false });
      mc.addEventListener('touchend', function (e) {
        if (!RECT.on || !RECT.start || !tPt0) return;
        var dx = (tLast ? tLast.x : tPt0.x) - tPt0.x;
        var dy = (tLast ? tLast.y : tPt0.y) - tPt0.y;
        if (Math.hypot(dx, dy) < 12) {
          RECT.start = null; tPt0 = null;
          if (RECT.rect) { S.map.removeLayer(RECT.rect); RECT.rect = null; }
          return;
        }
        var endT = (e.changedTouches && e.changedTouches[0]) ? e.changedTouches[0] : { clientX: tLast.x, clientY: tLast.y };
        var b = L.latLngBounds(RECT.start, touchToLL(endT));
        tPt0 = null; tLast = null;
        finishRectBounds(b);
      }, { passive: true });
    })();

    S.map.on('click', function (e) {
      if (S_RETREAT_PICK) {
        var rw = undisp(e.latlng.lat, e.latlng.lng);
        retreatToPoint(rw[0], rw[1], '撤退目标点');
        return;
      }
      if (typeof DRAW_ROUTE !== 'undefined' && DRAW_ROUTE.on) { drawRouteTap(e.latlng); return; }
      if (S.measure) { measureTap(e.latlng); return; }
      if (ROUTE.on) { routeTap(e.latlng); return; }
    });
    var _mapOvTimer = null;
    function scheduleMapOverlays() {
      if (_mapOvTimer) clearTimeout(_mapOvTimer);
      _mapOvTimer = setTimeout(function () {
        _mapOvTimer = null;
        drawWpts();
        drawPhotos();
      }, 80);
    }
    S.map.on('moveend', function () { updateCoord(); scheduleMapOverlays(); });
    S.map.on('zoomend', function () { updateZoomBadge(); scheduleMapOverlays(); });
    var chip = $('coordChip'), chipT = null;
    chip.addEventListener('touchstart', function () {
      chipT = setTimeout(function () {
        chipT = null;
        COORD_FMT = COORD_FMT === 0 ? 1 : 0;
        updateCoord();
        toast(COORD_FMT === 0 ? '十进制度' : '度分秒');
      }, 520);
    }, { passive: true });
    ['touchend', 'touchcancel', 'touchmove'].forEach(function (ev) {
      chip.addEventListener(ev, function () { if (chipT) { clearTimeout(chipT); chipT = null; } }, { passive: true });
    });
    chip.addEventListener('click', function () {
      if (chipT === null && !chip.textContent) return;
      if (NATIVE && N.copy) N.copy(chip.textContent);
    });
    $('btnLocate').onclick = function () {
      if (S.follow) { S.follow = false; $('btnLocate').classList.remove('on'); }
      else locate(true);
    };
    $('btnImport').onclick = function () { if (NATIVE) N.pickFile(); else toast('仅 App 内可用'); };
    $('btnPhoto').onclick = function () { if (NATIVE) N.takePhoto(); else toast('仅 App 内可用'); };
    var recBtn = $('btnRecord'), longT = null, wasLong = false;
    recBtn.addEventListener('touchstart', function () {
      wasLong = false;
      if (!S.rec) return;
      longT = setTimeout(function () {
        wasLong = true;
        if (S.rec) {
          if (S.rec.paused) resumeRec(false); else pauseRec(false);
          if (navigator.vibrate) navigator.vibrate(18);
          toast(S.rec.paused ? '已暂停' : '继续记录');
        }
      }, 520);
    }, { passive: true });
    ['touchend', 'touchcancel', 'touchmove'].forEach(function (ev) {
      recBtn.addEventListener(ev, function () { if (longT) { clearTimeout(longT); longT = null; } }, { passive: true });
    });
    recBtn.onclick = function () {
      if (wasLong) { wasLong = false; return; }
      if (!S.rec) startRec();
      else renderRecSheet();
    };
    document.querySelector('.navInfo').onclick = function () {
      if (!PLAY) return;
      PLAY.playing = !PLAY.playing;
      PLAY.last = Date.now();
      $('navRemain').textContent = PLAY.playing ? '回放中' : '已暂停';
      if ($('navHint')) $('navHint').textContent = PLAY.playing ? '点这条横幅暂停' : '点这条横幅继续';
    };
    $('navStop').onclick = function () {
      if (PLAY) { stopPlayback(); return; }
      if (S.measure) { stopMeasure(); return; }
      if (S_RETREAT_PICK) { cancelRetreatPick(); return; }
      if (ROUTE.on) { cancelRoute(); return; }
      stopNav();
    };
    if ($('btnPause')) $('btnPause').onclick = function () {
      if (!S.rec) return;
      if (S.rec.paused) resumeRec(false); else pauseRec(false);
      if (navigator.vibrate) navigator.vibrate(12);
      if (S.rec) toast(S.rec.paused ? '已暂停' : '继续记录');
    };
    // 2bulu-inspired Recording Dashboard Controls + Hold-to-Pause (800ms)
    var rpFoldToggle = function () {
      var rp = $('recPanel');
      if (rp) { rp.classList.toggle('collapsed'); syncRecPanelHeight(); }
    };
    if ($('rpToggle')) $('rpToggle').onclick = rpFoldToggle;
    if ($('rpFoldBtn')) $('rpFoldBtn').onclick = rpFoldToggle;
    if ($('rpAltChip')) $('rpAltChip').onclick = function () { openBaroCalib(); };
    if ($('rpSlotL')) $('rpSlotL').onclick = function () { openSlotPicker('L'); };
    if ($('rpSlotL2')) $('rpSlotL2').onclick = function () { openSlotPicker('L2'); };
    if ($('rpSlotR')) $('rpSlotR').onclick = function () { openSlotPicker('R'); };
    if ($('rpSlotR2')) $('rpSlotR2').onclick = function () { openSlotPicker('R2'); };
    if ($('btnExitFull')) $('btnExitFull').onclick = function () { setFullscreenMap(false); };
    if ($('rpWpt')) $('rpWpt').onclick = function () {
      var pos = S.pos ? S.pos.getLatLng() : S.map.getCenter();
      addWpt(pos);
    };
    var rpTakePhoto = function () { if (NATIVE) N.takePhoto(); else toast('仅 App 内可用'); };
    if ($('rpPhoto')) $('rpPhoto').onclick = rpTakePhoto;
    if ($('rpPhoto2')) $('rpPhoto2').onclick = rpTakePhoto;
    if ($('rpTools')) $('rpTools').onclick = renderToolbox;
    if ($('rpMineBtn')) $('rpMineBtn').onclick = function (e) { e.stopPropagation(); renderDataHub('tracks'); };
    if ($('rpSet')) $('rpSet').onclick = renderSettings;
    if ($('rpResume')) $('rpResume').onclick = function () {
      if (!S.rec) return;
      resumeRec(false);
      if (navigator.vibrate) navigator.vibrate(16);
      toast('已继续记录');
    };
    function openFinishModal() {
      if (!S.rec) return;
      var m = $('finishModal');
      if (!m) { stopRec(true); return; }
      var distM = Geo.trackDist(S.rec.points);
      var st = calcLiveStats(S.rec.points);
      if ($('finDist')) $('finDist').textContent = Geo.fmtKm(distM);
      if ($('finTime')) $('finTime').textContent = fmtHms(activeMs());
      if ($('finGain')) $('finGain').textContent = '+' + st.gain + 'm';
      var inp = $('finName');
      if (inp) inp.value = '徒步 ' + fmtNow();
      m.classList.add('on');
    }
    function closeFinishModal() {
      var m = $('finishModal');
      if (m) m.classList.remove('on');
    }
    if ($('rpStop')) $('rpStop').onclick = openFinishModal;
    if ($('rpMiniStop')) $('rpMiniStop').onclick = function (e) { e.stopPropagation(); openFinishModal(); };
    if ($('finCancel')) $('finCancel').onclick = closeFinishModal;
    if ($('finSave')) $('finSave').onclick = function () {
      var nm = $('finName') ? $('finName').value : '';
      closeFinishModal();
      stopRec(true, nm);
    };
    if ($('finDiscard')) $('finDiscard').onclick = function () {
      closeFinishModal();
      stopRec(false);
    };
    // Sync horizontal swipe pager dot indicators
    var pager = $('rpPager');
    if (pager) {
      pager.addEventListener('scroll', function () {
        var w = pager.clientWidth || 1;
        var idx = Math.max(0, Math.min(2, Math.round(pager.scrollLeft / w)));
        var dots = document.querySelectorAll('#rpDots i');
        dots.forEach(function (d, i) { d.classList.toggle('on', i === idx); });
        if (idx === 0 && S.rec) {
          var st = calcLiveStats(S.rec.points);
          drawLiveEleChart(st.alts, st.minAl, st.maxAl);
        }
      }, { passive: true });
      document.querySelectorAll('#rpDots i').forEach(function (dot) {
        dot.onclick = function () {
          var pg = Number(dot.dataset.pg) || 0;
          pager.scrollTo({ left: pg * (pager.clientWidth || 300), behavior: 'smooth' });
        };
      });
    }
    function bindHoldPause(btn, allowResumeTap) {
      if (!btn) return;
      var holdTimer = null, holdFired = false, lastTouch = 0;
      var startHold = function (e) {
        if (e.type === 'mousedown' && Date.now() - lastTouch < 600) return;
        if (e.type === 'touchstart') { lastTouch = Date.now(); e.preventDefault(); }
        if (!S.rec) return;
        if (S.rec.paused) {
          if (allowResumeTap) {
            resumeRec(false);
            if (navigator.vibrate) navigator.vibrate(18);
            toast('已继续记录');
          }
          return;
        }
        holdFired = false;
        btn.classList.add('holding');
        clearTimeout(holdTimer);
        holdTimer = setTimeout(function () {
          holdFired = true;
          holdTimer = null;
          btn.classList.remove('holding');
          if (S.rec && !S.rec.paused) {
            pauseRec(false);
            if (navigator.vibrate) navigator.vibrate(24);
            toast('已暂停记录');
          }
        }, 500);
      };
      var endHold = function (e) {
        if (e.type === 'mouseup' && Date.now() - lastTouch < 600) return;
        var wasRunning = !!holdTimer;
        if (holdTimer) { clearTimeout(holdTimer); holdTimer = null; }
        btn.classList.remove('holding');
        if (!holdFired && wasRunning && S.rec && !S.rec.paused && (e.type === 'touchend' || e.type === 'mouseup')) {
          toast('请长按暂停，防止误触');
        }
      };
      btn.addEventListener('contextmenu', function (e) { e.preventDefault(); });
      btn.addEventListener('touchstart', startHold, { passive: false });
      btn.addEventListener('touchend', endHold, { passive: true });
      btn.addEventListener('touchcancel', endHold, { passive: true });
      btn.addEventListener('mousedown', startHold);
      btn.addEventListener('mouseup', endHold);
      btn.addEventListener('mouseleave', endHold);
    }
    bindHoldPause($('rpHoldPause'), false);
    bindHoldPause($('rpMiniPause'), true);
    if ($('rpMiniPhoto')) $('rpMiniPhoto').onclick = function (e) { e.stopPropagation(); if (NATIVE && N.takePhoto) N.takePhoto(); else toast('仅 App 内可用'); };
    // v9.8.6: 半屏弹窗支持跟手下滑收起（全屏页 #sheet.page 不受影响，且绝不响应横滑）
    (function bindHalfSheetSwipeDown() {
      var sh = $('sheet');
      if (!sh) return;
      var sy = 0, sx = 0, dragging = false, dyCur = 0;
      sh.addEventListener('touchstart', function (e) {
        if (!sh.classList.contains('open') || sh.classList.contains('page')) return;
        var body = $('sheetBody');
        var onHandle = !e.target.closest('.sheet-body');
        var atTop = !body || body.scrollTop <= 2;
        if (!onHandle && !atTop) return;
        sy = e.touches[0].clientY;
        sx = e.touches[0].clientX;
        dyCur = 0;
        dragging = true;
      }, { passive: true });
      sh.addEventListener('touchmove', function (e) {
        if (!dragging) return;
        var dy = e.touches[0].clientY - sy;
        var dx = e.touches[0].clientX - sx;
        if (dy <= 0 || Math.abs(dx) > Math.abs(dy) * 1.1) {
          if (dyCur > 0) { sh.classList.remove('dragging'); sh.style.transform = ''; dyCur = 0; }
          if (dy < -8) dragging = false;
          return;
        }
        dyCur = dy;
        sh.classList.add('dragging');
        sh.style.transform = 'translateY(' + Math.min(dy, 360) + 'px)';
      }, { passive: true });
      function endDrag() {
        if (!dragging) return;
        dragging = false;
        sh.classList.remove('dragging');
        if (dyCur > 82) {
          sh.style.transform = '';
          window.goBack();
        } else {
          sh.style.transform = '';
        }
        dyCur = 0;
      }
      sh.addEventListener('touchend', endDrag, { passive: true });
      sh.addEventListener('touchcancel', endDrag, { passive: true });
    })();

    $('sheet').addEventListener('touchmove', function (e) {
      if (e.target.closest('.sheet-body')) return;
      e.preventDefault();
    }, { passive: false });
  }


  /* ---------- 手绘攻略路线 (v9.8.3) ---------- */
  var DRAW_ROUTE = { on: false, pts: [], line: null, casing: null, dots: [], closed: false };

  function demAltAt(la, lo) {
    if (NATIVE && typeof N.demQuery === 'function') {
      try {
        var raw = N.demQuery(la, lo);
        if (raw) {
          var d = JSON.parse(raw);
          if (typeof d.alt === 'number' && isFinite(d.alt)) return Math.round(d.alt);
        }
      } catch (e) {}
    }
    return null;
  }

  function calcDrawMetrics(pts) {
    var dist = 0, gain = 0, hasAlt = false;
    for (var i = 1; i < pts.length; i++) {
      dist += Geo.dist([pts[i - 1].la, pts[i - 1].lo], [pts[i].la, pts[i].lo]);
      if (pts[i - 1].al != null && pts[i].al != null) {
        hasAlt = true;
        var da = pts[i].al - pts[i - 1].al;
        if (da > 0) gain += da;
      }
    }
    var durMs = Math.round(((dist / 1000) / 3.8 + gain / 600) * 3600000);
    return { dist: dist, gain: gain, hasAlt: hasAlt, durMs: durMs };
  }

  function renderDrawRouteLayer() {
    if (!S.map) return;
    if (DRAW_ROUTE.casing) { S.map.removeLayer(DRAW_ROUTE.casing); DRAW_ROUTE.casing = null; }
    if (DRAW_ROUTE.line) { S.map.removeLayer(DRAW_ROUTE.line); DRAW_ROUTE.line = null; }
    DRAW_ROUTE.dots.forEach(function (m) { S.map.removeLayer(m); });
    DRAW_ROUTE.dots = [];
    var latlngs = DRAW_ROUTE.pts.map(function (p) { return disp(p.la, p.lo); });
    if (latlngs.length >= 2) {
      DRAW_ROUTE.casing = L.polyline(latlngs, { color: '#141916', weight: 6, opacity: 0.72, lineCap: 'round', lineJoin: 'round' }).addTo(S.map);
      DRAW_ROUTE.line = L.polyline(latlngs, { color: '#75A9C9', weight: 3.5, opacity: 0.96, dashArray: '8 5', lineCap: 'round', lineJoin: 'round' }).addTo(S.map);
    }
    latlngs.forEach(function (ll, idx) {
      var isEnd = (idx === 0 || idx === latlngs.length - 1);
      var mk = L.circleMarker(ll, {
        radius: isEnd ? 5.5 : 4,
        color: '#141916', weight: 1.5,
        fillColor: idx === 0 ? '#70A77B' : '#75A9C9', fillOpacity: 1
      }).addTo(S.map);
      DRAW_ROUTE.dots.push(mk);
    });
    var stEl = $('drStats');
    if (stEl) {
      if (!DRAW_ROUTE.pts.length) {
        stEl.textContent = '点地图或点「准星落点」添加途经点';
      } else {
        var m = calcDrawMetrics(DRAW_ROUTE.pts);
        stEl.textContent = '已画 ' + DRAW_ROUTE.pts.length + ' 点 · 预计 ' + Geo.fmtKm(m.dist) + ' km' +
          (m.hasAlt ? (' · 爬升 ' + Math.round(m.gain) + ' m') : '') +
          ' · 预计 ' + Geo.fmtDur(m.durMs);
      }
    }
  }

  function startDrawRoute() {
    if (S.measure && typeof stopMeasure === 'function') stopMeasure();
    if (ROUTE && ROUTE.on && typeof stopRoute === 'function') stopRoute();
    DRAW_ROUTE.on = true;
    DRAW_ROUTE.pts = [];
    DRAW_ROUTE.closed = false;
    document.body.classList.add('draw-route-on');
    if ($('crosshair')) $('crosshair').classList.remove('hidden');
    var bar = $('drawRouteBar');
    if (bar) bar.classList.add('on');
    renderDrawRouteLayer();
    toast('已进入手绘路线模式，点地图落点');
  }

  function stopDrawRoute() {
    DRAW_ROUTE.on = false;
    if (S.map) {
      if (DRAW_ROUTE.casing) { S.map.removeLayer(DRAW_ROUTE.casing); DRAW_ROUTE.casing = null; }
      if (DRAW_ROUTE.line) { S.map.removeLayer(DRAW_ROUTE.line); DRAW_ROUTE.line = null; }
      DRAW_ROUTE.dots.forEach(function (m) { S.map.removeLayer(m); });
    }
    DRAW_ROUTE.dots = [];
    DRAW_ROUTE.pts = [];
    document.body.classList.remove('draw-route-on');
    if ($('crosshair')) $('crosshair').classList.toggle('hidden', !S_CROSSHAIR_ON && !S_MOVING_WPT);
    var bar = $('drawRouteBar');
    if (bar) bar.classList.remove('on');
  }

  function drawRouteTap(latlng) {
    var w = undisp(latlng.lat, latlng.lng);
    DRAW_ROUTE.pts.push({ la: w[0], lo: w[1], al: demAltAt(w[0], w[1]), t: Date.now() });
    renderDrawRouteLayer();
  }

  function saveDrawRoute() {
    if (DRAW_ROUTE.pts.length < 2) { toast('请至少点出 2 个途经点'); return; }
    var d = new Date();
    var defName = '手绘路线 ' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') + ' ' +
      String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
    promptDialog({ title: '保存为计划路线', value: defName, placeholder: '路线名称', ok: '保存' }).then(function (nm) {
      if (nm == null) return;
      var name = nm.trim() || defName;
      var pts = DRAW_ROUTE.pts.map(function (p) { return { la: p.la, lo: p.lo, al: p.al, t: p.t }; });
      function finishSavePlan(finalPts) {
        var m = calcDrawMetrics(finalPts);
        var trk = {
          id: 'p' + Date.now(),
          name: name,
          kind: 'plan',
          est: true,
          color: '#75A9C9',
          group: '计划路线',
          points: finalPts,
          dist: m.dist,
          dur: m.durMs,
          created: Date.now(),
          createdAt: Date.now()
        };
        S.tracks.unshift(trk);
        DB.putTrack(trk);
        stopDrawRoute();
        showTrackOnMap(trk);
        toast('已保存计划路线「' + name + '」');
        renderTrackDetail(trk);
      }
      var needEle = pts.some(function (p) { return p.al == null; });
      if (needEle && pts.length <= 95 && typeof fetch === 'function') {
        toast('正在联网补全路线海拔…');
        var lats = pts.map(function (p) { return p.la.toFixed(5); }).join(',');
        var lons = pts.map(function (p) { return p.lo.toFixed(5); }).join(',');
        var done = false;
        var tmr = setTimeout(function () { if (!done) { done = true; finishSavePlan(pts); } }, 4500);
        fetch('https://api.open-meteo.com/v1/elevation?latitude=' + lats + '&longitude=' + lons)
          .then(function (r) { return r.json(); })
          .then(function (j) {
            if (done) return;
            done = true; clearTimeout(tmr);
            if (j && Array.isArray(j.elevation) && j.elevation.length === pts.length) {
              pts.forEach(function (p, i) { if (p.al == null && typeof j.elevation[i] === 'number') p.al = Math.round(j.elevation[i]); });
            }
            finishSavePlan(pts);
          }).catch(function () {
            if (!done) { done = true; clearTimeout(tmr); finishSavePlan(pts); }
          });
      } else {
        finishSavePlan(pts);
      }
    });
  }

  (function bindDrawRouteBar() {
    var bAdd = $('drAddCenter'), bUndo = $('drUndo'), bLoop = $('drLoop'), bSave = $('drSave'), bCancel = $('drCancel');
    if (bAdd) bAdd.onclick = function () {
      if (!DRAW_ROUTE.on || !S.map) return;
      drawRouteTap(S.map.getCenter());
    };
    if (bUndo) bUndo.onclick = function () {
      if (!DRAW_ROUTE.pts.length) return;
      DRAW_ROUTE.pts.pop();
      renderDrawRouteLayer();
    };
    if (bLoop) bLoop.onclick = function () {
      if (DRAW_ROUTE.pts.length < 3) { toast('至少 3 个点才能闭合环线'); return; }
      var first = DRAW_ROUTE.pts[0];
      DRAW_ROUTE.pts.push({ la: first.la, lo: first.lo, al: first.al, t: Date.now() });
      renderDrawRouteLayer();
      toast('已闭合为环线');
    };
    if (bSave) bSave.onclick = saveDrawRoute;
    if (bCancel) bCancel.onclick = function () { stopDrawRoute(); toast('已退出手绘路线'); };
  })();

  /* ---------- 无网蓝牙近传给附近队友 (v9.8.3) ---------- */
  function openBtSendSheet(payloadObj, label) {
    var devices = [], errMsg = '';
    if (NATIVE && typeof N.btListDevices === 'function') {
      try {
        var r = JSON.parse(N.btListDevices() || '{}');
        if (r.err) errMsg = r.err;
        if (Array.isArray(r.devices)) devices = r.devices;
      } catch (e) { errMsg = '读取蓝牙设备失败'; }
    } else {
      errMsg = '请在手机 App 内使用蓝牙近传';
    }
    var h = '<h3>蓝牙近传 · ' + Geo.esc(label || '数据') + '</h3>' +
      '<div class="plan-est-note">双方先在手机系统蓝牙中配对一次；队友打开「山脊 → 接收队友蓝牙传输」后，点下方对应设备即可无网直传。</div>';
    if (errMsg) {
      h += '<div class="empty" style="padding:18px 0">' + Geo.esc(errMsg) + '</div>';
    } else if (!devices.length) {
      h += '<div class="empty" style="padding:18px 0">未找到已配对的蓝牙设备<br>请先在手机系统设置 → 蓝牙中与队友配对</div>';
    } else {
      devices.forEach(function (dv, idx) {
        h += '<div class="row" data-bt-idx="' + idx + '">' +
          '<div class="grow"><b>' + Geo.esc(dv.name || '蓝牙设备') + '</b><small>' + Geo.esc(dv.addr || '') + '</small></div>' +
          '<button type="button" class="segBtn on" style="flex:0 0 auto;height:30px;padding:0 12px">发送</button></div>';
      });
    }
    h += '<button class="btn-ghost" id="btRefreshDevs" style="margin-top:10px">刷新已配对设备</button>';
    openSheet(h);
    if ($('btRefreshDevs')) $('btRefreshDevs').onclick = function () { openBtSendSheet(payloadObj, label); };
    $('sheetBody').querySelectorAll('[data-bt-idx]').forEach(function (el) {
      el.onclick = function () {
        var dv = devices[parseInt(el.dataset.btIdx, 10)];
        if (!dv || !dv.addr) return;
        toast('正在通过蓝牙发送给 ' + (dv.name || dv.addr) + '…');
        if (NATIVE && typeof N.btSendPayload === 'function') {
          N.btSendPayload(dv.addr, JSON.stringify(payloadObj));
        }
      };
    });
  }

  function openBtReceiveSheet() {
    if (NATIVE && typeof N.btStartListen === 'function') {
      try { N.btStartListen(); } catch (e) {}
    }
    var h = '<h3>等待队友蓝牙传输</h3>' +
      '<div class="plan-est-note">本机已进入蓝牙接收状态（无需网络）。请队友在「山脊」中打开要分享的轨迹或路点，点「蓝牙近传给附近队友」并选择你的手机。</div>' +
      '<div class="empty" id="btRecvStatus" style="padding:26px 0">正在监听附近蓝牙传输…</div>' +
      '<button class="btn-ghost" id="btStopRecv">停止接收</button>';
    openSheet(h);
    if ($('btStopRecv')) $('btStopRecv').onclick = function () {
      if (NATIVE && typeof N.btStopListen === 'function') N.btStopListen();
      closeSheet();
      toast('已停止蓝牙接收');
    };
  }

  window.onBtSendDone = function (ok, msg) {
    toast(ok ? '蓝牙发送成功' : ('发送失败：' + (msg || '请确认队友已打开接收界面')));
  };

  window.onBtReceived = function () {
    if (!NATIVE || typeof N.popBtPayload !== 'function') return;
    var raw = N.popBtPayload();
    if (!raw) return;
    try {
      var data = JSON.parse(raw);
      var importedTracks = 0, importedWpts = 0;
      var newTrkId = null;
      if (data.track && Array.isArray(data.track.points) && data.track.points.length) {
        var t = Object.assign({}, data.track);
        newTrkId = 'bt' + Date.now();
        t.id = newTrkId;
        t.group = t.group || '蓝牙接收';
        S.tracks.unshift(t);
        DB.putTrack(t);
        importedTracks++;
      }
      if (Array.isArray(data.wpts) && data.wpts.length) {
        data.wpts.forEach(function (w0, i) {
          if (w0 && w0.la != null && w0.lo != null) {
            var w = Object.assign({}, w0);
            w.id = 'bw' + Date.now() + '_' + i;
            if (newTrkId && w0.trackId) w.trackId = newTrkId;
            S.wpts.push(w);
            DB.putWpt(w);
            importedWpts++;
          }
        });
      }
      if (newTrkId && S.tracks[0]) showTrackOnMap(S.tracks[0]);
      drawWpts();
      if (NATIVE && typeof N.btStopListen === 'function') N.btStopListen();
      var summary = [];
      if (importedTracks) summary.push(importedTracks + ' 条轨迹');
      if (importedWpts) summary.push(importedWpts + ' 个路点');
      toast(summary.length ? ('已通过蓝牙接收 ' + summary.join('、')) : '已收到蓝牙数据');
      if (newTrkId && S.tracks[0]) renderTrackDetail(S.tracks[0]);
      else closeSheet();
    } catch (e) {
      toast('解析蓝牙传输数据失败');
    }
  };


  /* ---------- v9.8.7: 30m 离线高程区块计算 & 回调 ---------- */
  function computeDemTilesForBounds(south, west, north, east) {
    var tiles = [];
    var sLat = Math.floor(south), nLat = Math.floor(north);
    var wLon = Math.floor(west), eLon = Math.floor(east);
    for (var la = sLat; la <= nLat; la++) {
      for (var lo = wLon; lo <= eLon; lo++) {
        if (tiles.length >= 6) break;
        var ns = la >= 0 ? 'N' : 'S';
        var ew = lo >= 0 ? 'E' : 'W';
        var t = ns + String(Math.abs(la)).padStart(2, '0') + ew + String(Math.abs(lo)).padStart(3, '0');
        if (tiles.indexOf(t) < 0) tiles.push(t);
      }
    }
    return tiles;
  }
  window.onDemDownloadDone = function (ok, skip, fail) {
    if (ok > 0) toast('30m 离线高程已就绪（新增 ' + ok + ' 块' + (skip ? ('，跳过 ' + skip + ' 块') : '') + '）');
    else if (skip > 0 && !fail) toast('该区域 30m 离线高程已缓存');
    else if (fail > 0) toast('离线高程下载失败（需联网）');
    updateCoord();
  };

  /* ---------- v9.8.7: 纯离线天文日出/日落/天黑计算 (NOAA 简化算法) ---------- */
  function calcSunTimes(lat, lon, date) {
    var d = date || new Date();
    var start = new Date(d.getFullYear(), 0, 0);
    var doy = Math.floor((d - start) / 86400000);
    var rad = Math.PI / 180;
    function calcEvent(isRise, zenithDeg) {
      var lngHour = lon / 15;
      var t = doy + ((isRise ? 6 : 18) - lngHour) / 24;
      var M = (0.9856 * t) - 3.289;
      var L = M + (1.916 * Math.sin(M * rad)) + (0.020 * Math.sin(2 * M * rad)) + 282.634;
      L = ((L % 360) + 360) % 360;
      var RA = Math.atan(0.91764 * Math.tan(L * rad)) / rad;
      RA = ((RA % 360) + 360) % 360;
      var Lq = Math.floor(L / 90) * 90, RAq = Math.floor(RA / 90) * 90;
      RA = (RA + (Lq - RAq)) / 15;
      var sinDec = 0.39782 * Math.sin(L * rad);
      var cosDec = Math.cos(Math.asin(sinDec));
      var cosH = (Math.cos(zenithDeg * rad) - (sinDec * Math.sin(lat * rad))) / (cosDec * Math.cos(lat * rad));
      if (cosH > 1 || cosH < -1) return null;
      var H = (isRise ? (360 - Math.acos(cosH) / rad) : (Math.acos(cosH) / rad)) / 15;
      var T = H + RA - (0.06571 * t) - 6.622;
      var UT = ((T - lngHour) % 24 + 24) % 24;
      var tzOffsetHr = -d.getTimezoneOffset() / 60;
      var localHr = ((UT + tzOffsetHr) % 24 + 24) % 24;
      var dt = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0);
      dt.setMinutes(Math.round(localHr * 60));
      return dt;
    }
    var rise = calcEvent(true, 90.833) || new Date(d.getFullYear(), d.getMonth(), d.getDate(), 6, 0);
    var set = calcEvent(false, 90.833) || new Date(d.getFullYear(), d.getMonth(), d.getDate(), 18, 0);
    var dusk = calcEvent(false, 96.0) || new Date(set.getTime() + 26 * 60000);
    function fmtHM(dt) { return String(dt.getHours()).padStart(2, '0') + ':' + String(dt.getMinutes()).padStart(2, '0'); }
    var nowMs = d.getTime();
    var afterSunset = nowMs >= set.getTime();
    var beforeSunrise = nowMs < rise.getTime();
    var remMin = 0, headline = '', shortTxt = '', progress = 0;
    if (beforeSunrise) {
      remMin = Math.max(1, Math.round((rise.getTime() - nowMs) / 60000));
      headline = '距日出还有 ' + Math.floor(remMin / 60) + ' 小时 ' + (remMin % 60) + ' 分';
      shortTxt = '日出 ' + Math.floor(remMin / 60) + 'h' + (remMin % 60) + 'm';
      progress = 0;
    } else if (!afterSunset) {
      remMin = Math.max(0, Math.round((set.getTime() - nowMs) / 60000));
      headline = '距日落还有 ' + Math.floor(remMin / 60) + ' 小时 ' + (remMin % 60) + ' 分';
      shortTxt = Math.floor(remMin / 60) + 'h' + String(remMin % 60).padStart(2, '0') + 'm';
      progress = Math.max(0, Math.min(1, (nowMs - rise.getTime()) / Math.max(1, set.getTime() - rise.getTime())));
    } else {
      var nextRise = new Date(rise.getTime() + 86400000);
      remMin = Math.max(1, Math.round((nextRise.getTime() - nowMs) / 60000));
      headline = '已日落 · 距明日日出 ' + Math.floor(remMin / 60) + 'h ' + (remMin % 60) + 'm';
      shortTxt = '已日落';
      progress = 1;
    }
    return {
      sunriseStr: fmtHM(rise), sunsetStr: fmtHM(set), duskStr: fmtHM(dusk),
      remainingMin: remMin, afterSunset: afterSunset, beforeSunrise: beforeSunrise,
      headline: headline, shortTxt: shortTxt, progress: progress
    };
  }

  function beaufortInfo(kmh) {
    var ms = kmh / 3.6;
    var tbl = [
      [0.3, 0, '无风'], [1.6, 1, '软风'], [3.4, 2, '轻风'], [5.5, 3, '微风'],
      [8.0, 4, '和风'], [10.8, 5, '清风'], [13.9, 6, '强风'], [17.2, 7, '疾风'],
      [20.8, 8, '大风'], [24.5, 9, '烈风'], [28.5, 10, '狂风'], [32.7, 11, '暴风']
    ];
    for (var i = 0; i < tbl.length; i++) if (ms < tbl[i][0]) return { level: tbl[i][1], name: tbl[i][2] };
    return { level: 12, name: '飓风' };
  }

  function windDirArrow(dirStr) {
    var map = { '北风': 180, '东北风': 225, '东风': 270, '东南风': 315, '南风': 0, '西南风': 45, '西风': 90, '西北风': 135 };
    if (map[dirStr] != null) return map[dirStr];
    return 0;
  }

  /* ---------- v9.8.7: 气压海拔补偿趋势 & 记录面板新指标辅助 ---------- */
  var S_BARO_HIST = [];
  function recordBaroSample(rawHpa, altM) {
    if (!rawHpa || !isFinite(rawHpa) || rawHpa < 300 || rawHpa > 1100) return;
    var alt = (typeof altM === 'number' && isFinite(altM)) ? altM : 0;
    var psl = rawHpa * Math.pow(1 - (0.0065 * Math.max(-200, Math.min(8500, alt))) / 288.15, -5.255);
    var now = Date.now();
    if (!S_BARO_HIST.length || (now - S_BARO_HIST[S_BARO_HIST.length - 1].t) >= 45000) {
      S_BARO_HIST.push({ t: now, psl: psl });
      var cutoff = now - 3.5 * 3600000;
      while (S_BARO_HIST.length > 2 && S_BARO_HIST[0].t < cutoff) S_BARO_HIST.shift();
    }
  }
  function getWxData() {
    if (!S_WX_CACHE) return null;
    return S_WX_CACHE.data || S_WX_CACHE;
  }
  function getBaroTrend() {
    if (S_BARO_HIST.length < 2) {
      var wd = getWxData();
      var curP = (wd && wd.pressure) ? (wd.pressure + 'hPa') : '平稳';
      return { delta: 0, shortTxt: curP, status: '数据采集中' };
    }
    var latest = S_BARO_HIST[S_BARO_HIST.length - 1];
    var oldest = S_BARO_HIST[0];
    var d = latest.psl - oldest.psl;
    var sign = d > 0.1 ? '+' : '';
    var st = d <= -3.5 ? '骤降预警' : (d <= -1.5 ? '缓慢下降' : (d >= 1.5 ? '稳步上升' : '气压平稳'));
    return { delta: d, shortTxt: sign + d.toFixed(1) + 'hPa', status: st };
  }

  function calcMovingMs() {
    var pts = S.rec ? (S.rec.points || S.rec.pts) : null;
    if (!pts || pts.length < 2) return 0;
    var mv = 0;
    for (var i = 1; i < pts.length; i++) {
      if (pts[i].gap) continue;
      var dt = (pts[i].t || 0) - (pts[i - 1].t || 0);
      if (dt <= 0 || dt > 120000) continue;
      var dm = Geo.dist([pts[i - 1].la, pts[i - 1].lo], [pts[i].la, pts[i].lo]);
      if (dm / (dt / 1000) >= 0.25) mv += dt;
    }
    return mv;
  }

  function getNavMetrics() {
    var navTrk = S.nav && (S.nav.t || S.nav.track);
    if (!navTrk || !navTrk.points || !navTrk.points.length || !S.lastFix) {
      return { on: false, remDistTxt: '—', remGainTxt: '—', etaTxt: '—', offTxt: '—' };
    }
    var pts = navTrk.points;
    var bestI = 0, bestD = 1e9;
    for (var i = 0; i < pts.length; i++) {
      var d = Geo.dist([S.lastFix.la, S.lastFix.lo], [pts[i].la, pts[i].lo]);
      if (d < bestD) { bestD = d; bestI = i; }
    }
    var remM = 0, remGain = 0;
    for (var j = bestI + 1; j < pts.length; j++) {
      if (pts[j].gap) continue;
      remM += Geo.dist([pts[j - 1].la, pts[j - 1].lo], [pts[j].la, pts[j].lo]);
      if (pts[j - 1].al != null && pts[j].al != null && pts[j].al > pts[j - 1].al) {
        remGain += (pts[j].al - pts[j - 1].al);
      }
    }
    var hrs = (remM / 1000) / 3.8 + remGain / 600;
    var etaDt = new Date(Date.now() + Math.round(hrs * 3600000));
    var etaStr = String(etaDt.getHours()).padStart(2, '0') + ':' + String(etaDt.getMinutes()).padStart(2, '0');
    return {
      on: true,
      remDistTxt: (remM / 1000).toFixed(2),
      remGainTxt: '+' + Math.round(remGain),
      etaTxt: etaStr,
      offTxt: Math.round(bestD) + 'm'
    };
  }

  function getLivePosLatLon() {
    if (S.lastFix && S.lastFix.la != null) return [S.lastFix.la, S.lastFix.lo];
    if (S.map) { var c = S.map.getCenter(); return undisp(c.lat, c.lng); }
    return [30.0, 121.0];
  }
  function getLiveSunsetShort() {
    var ll = getLivePosLatLon();
    return calcSunTimes(ll[0], ll[1], new Date()).shortTxt;
  }
  function getLiveWindShort() {
    var wd = getWxData();
    if (!wd || wd.windSpeed == null) return '—';
    return wd.windSpeed + 'km/h';
  }
  function getLiveTempShort() {
    var wd = getWxData();
    if (!wd || wd.temp == null) return '—';
    return wd.temp + '°C';
  }
  function getLiveSlopeTxt() {
    var ll = getLivePosLatLon();
    if (NATIVE && typeof N.demQuery === 'function') {
      try {
        var r = JSON.parse(N.demQuery(ll[0], ll[1]) || '{}');
        if (typeof r.slope === 'number' && isFinite(r.slope)) {
          var pct = Math.round(Math.tan(r.slope * Math.PI / 180) * 100);
          return pct + '%';
        }
      } catch (e) {}
    }
    return '—';
  }
  function getEleDiffTxt() {
    var pts = S.rec ? (S.rec.points || S.rec.pts) : null;
    if (!pts || !pts.length) return '—';
    var a0 = pts[0].al;
    var a1 = S.lastFix ? S.lastFix.al : pts[pts.length - 1].al;
    if (a0 == null || a1 == null) return '—';
    var diff = Math.round(a1 - a0);
    return (diff >= 0 ? '+' : '') + diff + 'm';
  }

  /* ---------- v9.8.7: 户外主动安全预警系统 ---------- */
  var S_ALERT_STATE = { sun60Day: '', sun30Day: '', stormTs: 0, hrOverSince: 0, hrLastTs: 0 };

  function showSafetyAlert(title, sub, level) {
    var el = $('safetyAlertBanner');
    if (!el) return;
    el.classList.toggle('warn-amber', level === 'amber');
    if ($('sbTitle')) $('sbTitle').textContent = title;
    if ($('sbSub')) $('sbSub').textContent = sub || '';
    el.classList.add('on');
    try { if (navigator.vibrate) navigator.vibrate([120, 80, 120]); } catch (e) {}
  }

  if ($('sbDismiss')) $('sbDismiss').onclick = function () {
    if ($('safetyAlertBanner')) $('safetyAlertBanner').classList.remove('on');
  };

  function checkSafetyAlerts() {
    var now = Date.now();
    var today = new Date().toISOString().slice(0, 10);
    if (S.lastFix && S.lastFix.bp) recordBaroSample(S.lastFix.bp, S.lastFix.al);

    if (localStorage.getItem('warn_sunset') !== '0' && !!S.rec) {
      var ll = getLivePosLatLon();
      var sun = calcSunTimes(ll[0], ll[1], new Date());
      if (!sun.afterSunset && !sun.beforeSunrise) {
        if (sun.remainingMin <= 30 && sun.remainingMin > 0 && S_ALERT_STATE.sun30Day !== today) {
          S_ALERT_STATE.sun30Day = today;
          showSafetyAlert('距日落仅剩 ' + sun.remainingMin + ' 分钟', '预计 ' + sun.duskStr + ' 彻底天黑，请立即备好头灯', 'red');
        } else if (sun.remainingMin <= 60 && sun.remainingMin > 30 && S_ALERT_STATE.sun60Day !== today) {
          S_ALERT_STATE.sun60Day = today;
          showSafetyAlert('距日落不足 1 小时（剩 ' + sun.remainingMin + ' 分）', '请评估下撤时间并提前检查头灯电量', 'amber');
        }
      }
    }

    if (localStorage.getItem('warn_storm') !== '0') {
      var bt = getBaroTrend();
      if (bt.delta <= -3.5 && (now - S_ALERT_STATE.stormTs) > 2 * 3600000) {
        S_ALERT_STATE.stormTs = now;
        showSafetyAlert('气压异常骤降（' + bt.shortTxt + '）', '山间可能即将变天、起大风或降雨，注意及时避险', 'red');
      }
    }

    if (localStorage.getItem('warn_hr') !== '0' && S.hr && S.hr.on && S.hr.bpm) {
      var maxHr = parseInt(localStorage.getItem('warn_hr_max') || '175', 10) || 175;
      if (S.hr.bpm >= maxHr) {
        if (!S_ALERT_STATE.hrOverSince) S_ALERT_STATE.hrOverSince = now;
        if ((now - S_ALERT_STATE.hrOverSince) >= 15000 && (now - S_ALERT_STATE.hrLastTs) > 600000) {
          S_ALERT_STATE.hrLastTs = now;
          showSafetyAlert('心率偏高预警（' + S.hr.bpm + ' bpm）', '已持续超过设定的 ' + maxHr + ' bpm 上限，建议放慢节奏调整呼吸', 'red');
        }
      } else {
        S_ALERT_STATE.hrOverSince = 0;
      }
    }
  }
  setInterval(function () {
    if (S.hr && S.hr.bpm && S.hr.lastTs && (Date.now() - S.hr.lastTs) > 12000) {
      S.hr.bpm = null;
      if ($('rpHrChip')) { $('rpHrChip').textContent = '— bpm'; $('rpHrChip').classList.add('hidden'); }
    }
    checkSafetyAlerts();
  }, 5000);

  /* ---------- v9.9.0: 记录面板 9 格配置 + 锁屏打点 + 战术圆表盘大屏全修复 ---------- */
  var S_RP_P2_SLOTS = ['loss', 'maxAlt', 'vam', 'movTime', 'remDist', 'remGain', 'sunsetCd', 'baroTrend', 'acc'];
  try {
    var svP2 = JSON.parse(localStorage.getItem('rp_p2_slots') || 'null');
    if (Array.isArray(svP2) && svP2.length === 9) S_RP_P2_SLOTS = svP2;
  } catch (e) {}

  function openP2SlotPicker(idx) {
    var cur = S_RP_P2_SLOTS[idx] || 'acc';
    var h = '<h3>选择第 ' + (idx + 1) + ' 格显示指标</h3><div class="slotList">';
    RP_METRIC_OPTS.forEach(function (opt) {
      h += '<button type="button" class="row ' + (cur === opt[0] ? 'sel' : '') + '" data-p2opt="' + opt[0] + '" style="width:100%;text-align:left"><div class="grow"><b>' +
        Geo.esc(opt[1]) + '</b></div>' + (cur === opt[0] ? '<span class="chev">✓</span>' : '') + '</button>';
    });
    h += '</div>';
    openSheet(h);
    $('sheetBody').querySelectorAll('[data-p2opt]').forEach(function (el) {
      el.onclick = function () {
        S_RP_P2_SLOTS[idx] = el.dataset.p2opt;
        try { localStorage.setItem('rp_p2_slots', JSON.stringify(S_RP_P2_SLOTS)); } catch (e) {}
        closeSheet();
        if (typeof updateRecPanel === 'function') updateRecPanel();
        toast('已更新第 ' + (idx + 1) + ' 格指标');
      };
    });
  }

  function openP2AllConfig() {
    var h = '<h3>自定义 9 格专业数据</h3><div class="aboutLine" style="margin-bottom:8px">点击任意一格更换显示的指标</div>';
    for (var i = 0; i < 9; i++) {
      var k = S_RP_P2_SLOTS[i] || 'acc';
      var found = RP_METRIC_OPTS.filter(function (x) { return x[0] === k; })[0];
      h += '<div class="row" data-p2cfg="' + i + '"><div class="grow"><b>第 ' + (i + 1) + ' 格</b><small>' + Geo.esc(found ? found[1] : k) + '</small></div><span class="chev">更换 ›</span></div>';
    }
    h += '<button class="btn-ghost" id="rpP2Reset" style="margin-top:10px">重置为默认 9 格</button>';
    openSheet(h);
    if ($('rpP2Reset')) $('rpP2Reset').onclick = function () {
      S_RP_P2_SLOTS = ['loss', 'maxAlt', 'vam', 'movTime', 'remDist', 'remGain', 'sunsetCd', 'baroTrend', 'acc'];
      try { localStorage.setItem('rp_p2_slots', JSON.stringify(S_RP_P2_SLOTS)); } catch (e) {}
      if (typeof updateHud === 'function') updateHud();
      toast('已恢复默认 9 格指标');
      openP2AllConfig();
    };
    $('sheetBody').querySelectorAll('[data-p2cfg]').forEach(function (el) {
      el.onclick = function () { openP2SlotPicker(parseInt(el.dataset.p2cfg, 10)); };
    });
  }

  (function bindP2Grid() {
    var g = $('rpProGrid');
    if (g) g.querySelectorAll('[data-p2]').forEach(function (el) {
      el.onclick = function (e) { e.stopPropagation(); openP2SlotPicker(parseInt(el.dataset.p2, 10)); };
    });
    if ($('rpProCfg')) $('rpProCfg').onclick = function (e) { e.stopPropagation(); openP2AllConfig(); };
  })();

  window.onQuickWptFromLock = function () {
    var ll = getLivePosLatLon();
    var d = new Date();
    var w = {
      id: 'wl' + Date.now(),
      name: '锁屏打点 ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'),
      folder: '锁屏快捷打点',
      la: ll[0], lo: ll[1],
      al: (S.lastFix && S.lastFix.al != null) ? Math.round(S.lastFix.al) : null,
      icon: 'pin', color: '#D4B66C', showName: true, t: Date.now()
    };
    S.wpts.push(w);
    DB.putWpt(w);
    drawWpts();
    toast('已锁屏打点：' + w.name);
  };

  var _cockpitTimer = null;
  var _cockpitHeadingTimer = null;
  var _cpUnwrappedDeg = 0;
  var _cpHasDeg = false;
  var S_CP_SPD_MODE = localStorage.getItem('cp_spd_mode') || 'pace'; // 'pace' | 'spd'

  function calcLiveWalkingSlope(pts) {
    if (!pts || pts.length < 3) return null;
    var last = pts[pts.length - 1];
    if (!last || last.al == null) return null;
    var distAcc = 0, ref = null;
    for (var i = pts.length - 2; i >= 0; i--) {
      if (pts[i].gap) break;
      distAcc += Geo.dist([pts[i].la, pts[i].lo], [pts[i + 1].la, pts[i + 1].lo]);
      if (distAcc >= 25 && pts[i].al != null) { ref = pts[i]; break; }
      if (distAcc > 120) break;
    }
    if (!ref || distAcc < 20) return null;
    var pct = ((last.al - ref.al) / distAcc) * 100;
    return Math.max(-60, Math.min(60, pct));
  }

  function polarXY(cx, cy, r, deg) {
    var rad = (deg - 90) * Math.PI / 180;
    return [cx + r * Math.cos(rad), cy + r * Math.sin(rad)];
  }
  function svgArcPath(cx, cy, r, startDeg, endDeg) {
    var p1 = polarXY(cx, cy, r, startDeg);
    var p2 = polarXY(cx, cy, r, endDeg);
    var large = (endDeg - startDeg) > 180 ? 1 : 0;
    return 'M' + p1[0].toFixed(1) + ' ' + p1[1].toFixed(1) + ' A' + r + ' ' + r + ' 0 ' + large + ' 1 ' + p2[0].toFixed(1) + ' ' + p2[1].toFixed(1);
  }
  function buildTickMarks(cx, cy, rOut, rIn, startDeg, endDeg, count) {
    var d = [];
    for (var i = 0; i <= count; i++) {
      var a = startDeg + (endDeg - startDeg) * (i / count);
      var len = (i % 5 === 0) ? (rOut - rIn + 3) : (rOut - rIn);
      var p1 = polarXY(cx, cy, rOut, a);
      var p2 = polarXY(cx, cy, rOut - len, a);
      d.push('M' + p1[0].toFixed(1) + ' ' + p1[1].toFixed(1) + 'L' + p2[0].toFixed(1) + ' ' + p2[1].toFixed(1));
    }
    return d.join(' ');
  }

  function buildBigArcGauge(opts) {
    var frac = Math.max(0, Math.min(1, opts.frac || 0));
    var sDeg = -135, eDeg = 135;
    var valDeg = sDeg + (eDeg - sDeg) * Math.max(0.02, frac);
    var ticks = buildTickMarks(80, 80, 65, 60, sDeg, eDeg, 30);
    var bgArc = svgArcPath(80, 80, 72, sDeg, eDeg);
    var fgArc = svgArcPath(80, 80, 72, sDeg, valDeg);
    var gid = opts.gradId || 'gAlt';
    var glowCls = opts.amberGlow ? 'cp-arc-glow-amber' : 'cp-arc-glow';
    return '<div class="cp-big-dial"><svg viewBox="0 0 160 160">' +
      '<defs><linearGradient id="' + gid + '" x1="0%" y1="100%" x2="100%" y2="0%">' +
        '<stop offset="0%" stop-color="' + opts.c1 + '"/><stop offset="100%" stop-color="' + opts.c2 + '"/>' +
      '</linearGradient></defs>' +
      '<circle cx="80" cy="80" r="76" fill="none" stroke="rgba(255,255,255,0.06)" stroke-width="1"/>' +
      '<path d="' + bgArc + '" fill="none" stroke="var(--cp-track)" stroke-width="6.5" stroke-linecap="round"/>' +
      '<path class="' + glowCls + '" d="' + fgArc + '" fill="none" stroke="url(#' + gid + ')" stroke-width="6.5" stroke-linecap="round"/>' +
      '<path d="' + ticks + '" fill="none" stroke="var(--cp-dim)" stroke-width="1" opacity="0.45"/>' +
      (opts.iconSvg || '') +
      '<text x="80" y="54" text-anchor="middle" fill="var(--cp-dim)" font-size="10.5" font-weight="600">' + Geo.esc(opts.label) + '</text>' +
      '<text x="80" y="91" text-anchor="middle" fill="' + (opts.valColor || 'var(--cp-txt)') + '" font-size="30" font-weight="800" style="font-variant-numeric:tabular-nums">' + Geo.esc(opts.val) + '</text>' +
      '<text x="80" y="108" text-anchor="middle" fill="var(--cp-dim)" font-size="10.5">' + Geo.esc(opts.unit) + '</text>' +
      '<text x="36" y="121" text-anchor="middle" fill="var(--cp-dim)" font-size="8.5" opacity="0.72">' + Geo.esc(opts.minLbl) + '</text>' +
      '<text x="124" y="121" text-anchor="middle" fill="var(--cp-dim)" font-size="8.5" opacity="0.72">' + Geo.esc(opts.maxLbl) + '</text>' +
      '<text x="80" y="139" text-anchor="middle" fill="var(--cp-dim)" font-size="9.5">' + Geo.esc(opts.foot) + '</text>' +
    '</svg></div>';
  }

  function updateCockpitCompassSmooth() {
    var raw = (typeof S.heading === 'number' && isFinite(S.heading)) ? S.heading : 0;
    if (!_cpHasDeg) { _cpUnwrappedDeg = raw; _cpHasDeg = true; }
    else {
      var diff = ((raw - (_cpUnwrappedDeg % 360) + 540) % 360) - 180;
      _cpUnwrappedDeg += diff;
    }
    var needle = $('cpCompassNeedle');
    if (needle) needle.style.transform = 'rotate(' + _cpUnwrappedDeg.toFixed(1) + 'deg)';
    var txtEl = $('cpCompassTxt');
    if (txtEl) {
      var d = ((Math.round(raw) % 360) + 360) % 360;
      var dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
      txtEl.textContent = dirs[Math.round(d / 45) % 8] + ' ' + d + '°';
    }
  }

  function buildCompassDial(deg) {
    var d = ((Math.round(deg || 0) % 360) + 360) % 360;
    var dirs = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    var dirTxt = dirs[Math.round(d / 45) % 8] + ' ' + d + '°';
    var ticks = buildTickMarks(60, 60, 54, 50, 0, 345, 23);
    var initRot = _cpHasDeg ? _cpUnwrappedDeg : d;
    return '<div class="cp-sm-dial"><svg viewBox="0 0 120 120">' +
      '<path d="' + ticks + '" fill="none" stroke="var(--cp-dim)" stroke-width="1" opacity="0.42"/>' +
      '<text x="60" y="21" text-anchor="middle" fill="var(--cp-green)" font-size="11" font-weight="800">N</text>' +
      '<text x="102" y="64" text-anchor="middle" fill="var(--cp-dim)" font-size="10">E</text>' +
      '<text x="18" y="64" text-anchor="middle" fill="var(--cp-dim)" font-size="10">W</text>' +
      '<text x="60" y="109" text-anchor="middle" fill="var(--cp-dim)" font-size="9.5">S</text>' +
      '<g id="cpCompassNeedle" class="cp-arc-glow" style="transform-origin:60px 52px;transform:rotate(' + initRot.toFixed(1) + 'deg)"><polygon points="60,27 52.5,57 60,51 67.5,57" fill="var(--cp-green)"/></g>' +
      '<text id="cpCompassTxt" x="60" y="84" text-anchor="middle" fill="var(--cp-txt)" font-size="13.5" font-weight="700" style="font-variant-numeric:tabular-nums">' + dirTxt + '</text>' +
      '<text x="60" y="96" text-anchor="middle" fill="var(--cp-dim)" font-size="8.5">航向</text>' +
    '</svg></div>';
  }

  function buildSlopeDial(slopePct) {
    var pct = (typeof slopePct === 'number' && isFinite(slopePct)) ? slopePct : 0;
    var tilt = Math.max(-30, Math.min(30, -pct * 0.8));
    var txt = (typeof slopePct === 'number' && isFinite(slopePct)) ? ((pct > 0 ? '+' : '') + pct.toFixed(1) + '%') : '—';
    return '<div class="cp-sm-dial"><svg viewBox="0 0 120 120">' +
      '<defs>' +
        '<clipPath id="cpSlopeClip"><circle cx="60" cy="60" r="51"/></clipPath>' +
        '<linearGradient id="cpSlopeG" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="var(--cp-green)" stop-opacity="0.34"/><stop offset="100%" stop-color="var(--cp-green)" stop-opacity="0"/></linearGradient>' +
      '</defs>' +
      '<circle cx="60" cy="60" r="53" fill="none" stroke="var(--cp-track)" stroke-width="3.5"/>' +
      '<g clip-path="url(#cpSlopeClip)" transform="rotate(' + tilt.toFixed(1) + ' 60 90)">' +
        '<rect x="6" y="90" width="108" height="32" fill="url(#cpSlopeG)"/>' +
        '<line class="cp-arc-glow" x1="16" y1="90" x2="104" y2="90" stroke="var(--cp-green)" stroke-width="2.4" stroke-linecap="round"/>' +
      '</g>' +
      '<g transform="translate(52,20)" fill="none" stroke="var(--cp-green)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' +
        '<polygon points="1,13 15,13 15,3" fill="var(--cp-green)" fill-opacity="0.22"/><line x1="1" y1="13" x2="15" y2="3"/>' +
      '</g>' +
      '<text x="60" y="48" text-anchor="middle" fill="var(--cp-dim)" font-size="9.5">当前坡度</text>' +
      '<text x="60" y="74" text-anchor="middle" fill="var(--cp-txt)" font-size="19.5" font-weight="800" style="font-variant-numeric:tabular-nums">' + txt + '</text>' +
    '</svg></div>';
  }

  function buildPaceOrSpeedDial(paceTxt, kmh) {
    var isPace = (S_CP_SPD_MODE !== 'spd');
    var v = (typeof kmh === 'number' && isFinite(kmh)) ? Math.max(0, kmh) : 0;
    var frac = isPace ? (paceTxt && paceTxt !== "--'--''" && paceTxt !== '—' ? 0.62 : 0.04) : Math.min(1, v / 12);
    var bgArc = svgArcPath(60, 60, 53, -135, 135);
    var fgArc = svgArcPath(60, 60, 53, -135, -135 + 270 * Math.max(0.03, frac));
    var showVal = isPace ? (paceTxt || "--'--") : v.toFixed(1);
    return '<div class="cp-sm-dial" id="cpSpeedDial" style="cursor:pointer" title="点击切换配速/速度"><svg viewBox="0 0 120 120">' +
      '<path d="' + bgArc + '" fill="none" stroke="var(--cp-track)" stroke-width="5.5" stroke-linecap="round"/>' +
      '<path class="cp-arc-glow" d="' + fgArc + '" fill="none" stroke="var(--cp-green)" stroke-width="5.5" stroke-linecap="round"/>' +
      '<g transform="translate(51,18)" fill="none" stroke="var(--cp-green)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">' +
        '<circle cx="11" cy="3.5" r="2" fill="var(--cp-green)" stroke="none"/>' +
        '<path d="M5 10l3-2.5 3 1.5 2.5-2M9 9l-1.5 5 3.5 2M7.5 14l-3 2"/>' +
      '</g>' +
      '<text x="60" y="49" text-anchor="middle" fill="var(--cp-dim)" font-size="9.5">' + (isPace ? '平均配速 ⇄' : '实时速度 ⇄') + '</text>' +
      '<text x="60" y="75" text-anchor="middle" fill="var(--cp-txt)" font-size="' + (isPace ? '18.5' : '22') + '" font-weight="800" style="font-variant-numeric:tabular-nums">' + Geo.esc(showVal) + '</text>' +
      '<text x="60" y="92" text-anchor="middle" fill="var(--cp-dim)" font-size="9.5">' + (isPace ? '/km' : 'km/h') + '</text>' +
    '</svg></div>';
  }

  function buildCockpitEleChart(pts, curIdx) {
    var alts = [];
    (pts || []).forEach(function (p) { if (p && p.al != null && isFinite(p.al)) alts.push(p.al); });
    if (alts.length < 2) {
      return '<div style="font-size:11px;color:var(--cp-dim);padding:18px 0;text-align:center">开始记录或开启轨迹导航后自动绘制实时海拔剖面</div>';
    }
    var step = Math.max(1, Math.floor(alts.length / 70));
    var samp = [];
    for (var i = 0; i < alts.length; i += step) samp.push(alts[i]);
    if (samp[samp.length - 1] !== alts[alts.length - 1]) samp.push(alts[alts.length - 1]);
    var mn = Math.min.apply(null, samp), mx = Math.max.apply(null, samp);
    var span = Math.max(10, mx - mn);
    var W = 320, H = 74, L = 34, R = 6, T = 8, B = 8;
    var pw = W - L - R, ph = H - T - B;
    var coords = samp.map(function (v, idx) {
      var x = L + (idx / Math.max(1, samp.length - 1)) * pw;
      var y = T + ph - ((v - mn) / span) * ph;
      return [x, y];
    });
    var line = 'M' + coords.map(function (c) { return c[0].toFixed(1) + ',' + c[1].toFixed(1); }).join(' L');
    var area = line + ' L' + (L + pw).toFixed(1) + ',' + (T + ph) + ' L' + L + ',' + (T + ph) + ' Z';
    var midAlt = Math.round((mn + mx) / 2);
    var dotIdx = curIdx != null ? Math.min(coords.length - 1, Math.max(0, Math.round((curIdx / Math.max(1, alts.length - 1)) * (coords.length - 1)))) : (coords.length - 1);
    var dc = coords[dotIdx];
    return '<svg class="cp-ele-svg" viewBox="0 0 ' + W + ' ' + H + '">' +
      '<defs><linearGradient id="cpEleFill" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="var(--cp-green)" stop-opacity="0.34"/><stop offset="100%" stop-color="var(--cp-green)" stop-opacity="0.02"/></linearGradient></defs>' +
      '<line x1="' + L + '" y1="' + T + '" x2="' + (L + pw) + '" y2="' + T + '" stroke="var(--cp-border)" stroke-dasharray="2 3"/>' +
      '<line x1="' + L + '" y1="' + (T + ph / 2) + '" x2="' + (L + pw) + '" y2="' + (T + ph / 2) + '" stroke="var(--cp-border)" stroke-dasharray="2 3"/>' +
      '<line x1="' + L + '" y1="' + (T + ph) + '" x2="' + (L + pw) + '" y2="' + (T + ph) + '" stroke="var(--cp-border)"/>' +
      '<text x="' + (L - 4) + '" y="' + (T + 4) + '" text-anchor="end" fill="var(--cp-dim)" font-size="9">' + Math.round(mx) + '</text>' +
      '<text x="' + (L - 4) + '" y="' + (T + ph / 2 + 3) + '" text-anchor="end" fill="var(--cp-dim)" font-size="9">' + midAlt + '</text>' +
      '<text x="' + (L - 4) + '" y="' + (T + ph) + '" text-anchor="end" fill="var(--cp-dim)" font-size="9">' + Math.round(mn) + '</text>' +
      '<path d="' + area + '" fill="url(#cpEleFill)"/>' +
      '<path d="' + line + '" fill="none" stroke="var(--cp-green)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>' +
      '<line x1="' + dc[0].toFixed(1) + '" y1="' + dc[1].toFixed(1) + '" x2="' + dc[0].toFixed(1) + '" y2="' + (T + ph) + '" stroke="var(--cp-amber)" stroke-width="1.2" stroke-dasharray="3 2"/>' +
      '<circle cx="' + dc[0].toFixed(1) + '" cy="' + dc[1].toFixed(1) + '" r="4" fill="var(--cp-dial-bg)" stroke="var(--cp-amber)" stroke-width="2.2"/>' +
    '</svg>';
  }

  function fmtHMSExact(ms) {
    var s = Math.max(0, Math.floor(ms / 1000));
    var h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return String(h).padStart(2, '0') + ':' + String(m).padStart(2, '0') + ':' + String(sec).padStart(2, '0');
  }

  function renderCockpitBody() {
    var body = $('cpBody');
    if (!body) return;
    var isRec = !!S.rec;
    var isPaused = !!(S.rec && S.rec.paused);
    var recPts = (S.rec && Array.isArray(S.rec.points)) ? S.rec.points : [];
    var ll = getLivePosLatLon();
    var sun = calcSunTimes(ll[0], ll[1], new Date());
    var nav = getNavMetrics();
    var bt = getBaroTrend();
    var elapsedMs = isRec ? activeMs() : 0;
    var distM = isRec ? Geo.trackDist(recPts) : 0;
    var distKm = distM / 1000;

    var curAlt = (S.lastFix && S.lastFix.al != null) ? Math.round(S.lastFix.al) : null;
    var slopePct = calcLiveWalkingSlope(recPts);
    if (NATIVE && typeof N.demQuery === 'function') {
      try {
        var dq = JSON.parse(N.demQuery(ll[0], ll[1]) || '{}');
        if (curAlt == null && typeof dq.alt === 'number') curAlt = Math.round(dq.alt);
        if (slopePct == null && typeof dq.slope === 'number' && isFinite(dq.slope)) slopePct = Math.tan(dq.slope * Math.PI / 180) * 100;
      } catch (e) {}
    }

    var gain = 0, loss = 0, maxAlt = curAlt;
    if (recPts.length > 1) {
      for (var i = 1; i < recPts.length; i++) {
        var a0 = recPts[i - 1].al, a1 = recPts[i].al;
        if (a1 != null && (maxAlt == null || a1 > maxAlt)) maxAlt = Math.round(a1);
        if (a0 != null && a1 != null) { if (a1 > a0 + 2) gain += (a1 - a0); else if (a0 > a1 + 2) loss += (a0 - a1); }
      }
    }
    var vam = (elapsedMs >= 60000 && gain >= 5) ? Math.round(gain / (elapsedMs / 3600000)) : 0;
    var spdKmh = (S.lastFix && S.lastFix.sp != null) ? (S.lastFix.sp * 3.6) : 0;
    var paceTxt = (distM >= 30 && elapsedMs >= 5000) ? fmtPace(distM, elapsedMs) : "--'--";
    var heading = (typeof S.heading === 'number' && isFinite(S.heading)) ? S.heading : 0;

    var hasHr = !!(S.hr && S.hr.on && S.hr.bpm);
    var batPct = (NATIVE && typeof N.getBatteryPct === 'function') ? N.getBatteryPct() : -1;
    var satCnt = (NATIVE && typeof N.getSatCount === 'function') ? N.getSatCount() : 0;
    var accTxt = (S.lastFix && S.lastFix.ac != null) ? ('±' + Math.round(S.lastFix.ac) + 'm') : '待定位';
    var gpsOk = !!(S.lastFix && S.lastFix.la != null);

    var nowD = new Date();
    var setParts = sun.sunsetStr.split(':');
    var setDate = new Date(nowD.getFullYear(), nowD.getMonth(), nowD.getDate(), parseInt(setParts[0], 10) || 18, parseInt(setParts[1], 10) || 0, 0);
    var sunRemMs = setDate.getTime() - nowD.getTime();
    var sunCdHMS = sunRemMs > 0 ? fmtHMSExact(sunRemMs) : '已日落';
    var sunUrgent = sunRemMs > 0 && sunRemMs <= 3600000;

    var wx = getWxData();

    var officialLogo = '<svg viewBox="0 0 512 512" width="24" height="24" style="color:var(--cp-green);flex-shrink:0">' +
      '<defs><mask id="cpRidgeMask"><rect width="512" height="512" fill="#fff"/><polyline points="178,402 362,318 164,258 312,186" fill="none" stroke="#000" stroke-width="26" stroke-linecap="round" stroke-linejoin="miter" stroke-miterlimit="6"/></mask></defs>' +
      '<polygon points="232,96 286,204 304,200 374,316 408,396 106,396" fill="currentColor" mask="url(#cpRidgeMask)"/>' +
    '</svg>';

    var h = '<div class="cp-topbar">' +
      '<button type="button" class="cp-top-back" id="cpBackTop" aria-label="返回地图"><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 18 9 12 15 6"/></svg></button>' +
      '<div class="cp-brand">' + officialLogo + '<div class="cp-brand-txt"><b>RIDGE</b><small>OUTDOOR DASHBOARD</small></div></div>' +
      '<div class="cp-gps-blk"><b><i class="cp-gps-dot ' + (gpsOk ? '' : 'off') + '"></i>' + (gpsOk ? 'GPS 已定位' : '搜索卫星') + '</b><small>' + (satCnt > 0 ? (satCnt + ' 卫星') : accTxt) + '</small></div>' +
      '<div class="cp-dur-blk"><b>' + fmtHMSExact(elapsedMs) + '</b><small>' + (isPaused ? '已暂停' : '运动时长') + '</small></div>' +
    '</div>';

    var altIcon = '<g transform="translate(68,24)" fill="var(--cp-dim)"><path d="M2 15L9 4l4 6 3-4 6 9H2z" opacity="0.85"/><path d="M9 4l2.2 3.3-1.4.8L9 7l-.9 1.1-1.2-.8L9 4z" fill="var(--cp-txt)"/></g>';
    var hrIcon = '<g transform="translate(70,24)" fill="none" stroke="var(--cp-red)" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M10 15.5s-6.5-4.2-6.5-8.2A3.6 3.6 0 0 1 10 5a3.6 3.6 0 0 1 6.5 2.3c0 4-6.5 8.2-6.5 8.2z" fill="var(--cp-red)" fill-opacity="0.22"/></g>';
    var baroIcon = '<g transform="translate(70,24)" fill="none" stroke="var(--cp-amber)" stroke-width="1.6" stroke-linecap="round"><circle cx="10" cy="10" r="6.5"/><path d="M10 10l3.2-3.2"/></g>';

    var altGauge = buildBigArcGauge({
      gradId: 'gAlt', c1: '#6FA85A', c2: '#B5DF86', iconSvg: altIcon,
      label: '海拔', val: curAlt != null ? curAlt.toLocaleString('en-US') : '—', unit: 'm',
      minLbl: '0', maxLbl: '3000',
      foot: '最高 ' + (maxAlt != null ? (maxAlt + ' m') : '—'),
      frac: curAlt != null ? Math.min(1, Math.max(0, curAlt / 3000)) : 0
    });
    var rightGauge = hasHr ? buildBigArcGauge({
      gradId: 'gHr', c1: '#E5A14B', c2: '#E05749', valColor: 'var(--cp-amber)', amberGlow: true, iconSvg: hrIcon,
      label: '心率', val: String(S.hr.bpm), unit: 'bpm',
      minLbl: '50', maxLbl: '200',
      foot: '实时心率监测',
      frac: Math.min(1, Math.max(0, (S.hr.bpm - 50) / 150))
    }) : buildBigArcGauge({
      gradId: 'gDist', c1: '#D4B66C', c2: '#E89B4C', valColor: 'var(--cp-amber)', amberGlow: true, iconSvg: baroIcon,
      label: isRec ? '里程' : '气压',
      val: isRec ? distKm.toFixed(2) : ((wx && wx.pressure) ? String(wx.pressure) : '1013'),
      unit: isRec ? 'km' : 'hPa',
      minLbl: isRec ? '0' : '960', maxLbl: isRec ? '30' : '1040',
      foot: isRec ? ('配速 ' + paceTxt) : bt.status,
      frac: isRec ? Math.min(1, distKm / 30) : 0.65
    });

    var vamBars = [22, 32, 40, 48, 56, 68, 82, 95].map(function (bh, idx) {
      var op = (vam > 0) ? (0.35 + idx * 0.08) : 0.22;
      return '<rect x="' + (idx * 7 + 2) + '" y="' + (24 - Math.round(bh * 0.22)) + '" width="4.5" height="' + Math.round(bh * 0.22) + '" rx="1.5" fill="var(--cp-green)" opacity="' + op.toFixed(2) + '"/>';
    }).join('');
    var vamTrendSvg = '<svg viewBox="0 0 36 18" width="32" height="16" fill="none" stroke="var(--cp-green)" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 14 14 6 20 11 31 3"/><polyline points="24 3 31 3 31 10"/></svg>';

    h += '<div class="cp-row-gauges">' +
      altGauge +
      '<div class="cp-vam-col">' +
        '<small>爬升率</small>' +
        '<div><b>' + vam + '</b><em>m/h</em></div>' +
        vamTrendSvg +
        '<svg viewBox="0 0 60 26" width="56" height="24">' + vamBars + '</svg>' +
      '</div>' +
      rightGauge +
    '</div>';

    h += '<div class="cp-row-smalls">' +
      buildCompassDial(heading) +
      buildSlopeDial(slopePct) +
      buildPaceOrSpeedDial(paceTxt, spdKmh) +
    '</div>';

    var icoFlag = '<span class="cp-ico" style="color:var(--cp-green)"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 21V4h12l-2 4 2 4H4"/></svg></span>';
    var icoTarget = '<span class="cp-ico" style="color:var(--cp-green)"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="12" r="7"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg></span>';
    var icoRoad = '<span class="cp-nav-ico"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M6 20L10 4M18 20L14 4M12 8v3M12 15v3"/></svg></span>';
    var icoUp = '<span class="cp-nav-ico"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 15 12 9 18 15"/><line x1="12" y1="9" x2="12" y2="20"/></svg></span>';
    var icoDn = '<span class="cp-nav-ico"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="6 9 12 15 18 9"/><line x1="12" y1="4" x2="12" y2="15"/></svg></span>';
    var icoClk = '<span class="cp-nav-ico"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><circle cx="12" cy="12" r="8"/><polyline points="12 8 12 12 15 14"/></svg></span>';

    var offNum = nav.on ? parseInt(nav.offTxt, 10) : 0;
    var offWarn = nav.on && offNum >= 50;
    h += '<div class="cp-row-nav">' +
      '<div class="cp-panel">' +
        '<div class="cp-p-head"><b>' + icoFlag + '导航信息</b><span>' + (nav.on ? ('剩余 ' + nav.remDistTxt + ' km ›') : '未开启循迹') + '</span></div>' +
        '<div class="cp-nav-4">' +
          '<div>' + icoRoad + '<b>' + distKm.toFixed(2) + '</b><small>累计 km</small></div>' +
          '<div>' + icoUp + '<b>' + Math.round(gain) + ' m</b><small>累计爬升</small></div>' +
          '<div>' + icoDn + '<b>' + Math.round(loss) + ' m</b><small>累计下降</small></div>' +
          '<div>' + icoClk + '<b>' + nav.etaTxt + '</b><small>预计抵达</small></div>' +
        '</div>' +
      '</div>' +
      '<div class="cp-panel cp-off-card">' +
        '<div class="cp-p-head" style="justify-content:center;margin-bottom:2px"><b>' + icoTarget + '偏离路线</b></div>' +
        '<div class="cp-off-val ' + (offWarn ? 'warn' : '') + '">' + (nav.on ? (offNum + '<i>m</i>') : '—') + '</div>' +
        '<div class="cp-off-bar"><i style="width:' + (nav.on ? Math.min(100, Math.max(12, offNum)) : 18) + '%"></i></div>' +
      '</div>' +
    '</div>';

    var icoMtn = '<span class="cp-ico" style="color:var(--cp-green)"><svg viewBox="0 0 24 24" width="13" height="13" fill="currentColor"><path d="M3 19L10 7l4 6 3-4 4 10H3z"/></svg></span>';
    var profPts = (nav.on && S.nav && S.nav.track && S.nav.track.points) ? S.nav.track.points : recPts;
    var startAlt = profPts.length && profPts[0].al != null ? (Math.round(profPts[0].al) + ' m') : '—';
    var endAlt = profPts.length && profPts[profPts.length - 1].al != null ? (Math.round(profPts[profPts.length - 1].al) + ' m') : '—';
    h += '<div class="cp-panel">' +
      '<div class="cp-p-head"><b>' + icoMtn + '海拔剖面</b><span>' + (nav.on ? ('剩余爬升 ' + nav.remGainTxt + ' m') : ('累计爬升 +' + Math.round(gain) + ' m')) + '</span></div>' +
      buildCockpitEleChart(profPts, null) +
      '<div class="cp-ele-foot"><span>起点 ' + startAlt + '</span><b>当前 ' + (curAlt != null ? (curAlt + ' m') : '—') + '</b><span>终点 ' + endAlt + '</span></div>' +
    '</div>';

    var icoWx = '<span class="cp-ico" style="color:var(--cp-amber)"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9"><circle cx="10" cy="10" r="4"/><path d="M10 3v1.5M4 10H2.5M5.5 5.5l1 1M13 18h5a3 3 0 0 0 0-6 4 4 0 0 0-7.5-1"/></svg></span>';
    var icoWind = '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="var(--cp-blue)" stroke-width="2" stroke-linecap="round"><path d="M3 9h12a2.5 2.5 0 1 0-2.5-2.5M3 14h15a2.5 2.5 0 1 1-2.5 2.5"/></svg>';
    var icoDrop = '<svg viewBox="0 0 24 24" width="11" height="11" fill="var(--cp-blue)"><path d="M12 3s6 7.2 6 11a6 6 0 1 1-12 0c0-3.8 6-11 6-11z"/></svg>';
    var icoSunset = '<span class="cp-ico" style="color:var(--cp-amber)"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M12 3v3M5.6 7.6l2 2M18.4 7.6l-2 2M3 16h18M7 16a5 5 0 0 1 10 0M6 20h12"/></svg></span>';
    var icoBatSm = '<span class="cp-ico" style="color:var(--cp-green)"><svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9"><rect x="6" y="4" width="12" height="17" rx="2"/><line x1="10" y1="2" x2="14" y2="2"/></svg></span>';
    var icoSat = '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="var(--cp-dim)" stroke-width="2"><circle cx="12" cy="12" r="5"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/></svg>';
    var icoAcc = '<svg viewBox="0 0 24 24" width="11" height="11" fill="none" stroke="var(--cp-dim)" stroke-width="2"><polygon points="12 4 20 19 4 19"/></svg>';

    var tStr = (wx && wx.temp != null) ? (wx.temp + '°C') : '—';
    var flStr = (wx && wx.feelsLike != null) ? (wx.feelsLike + '°C') : '—';
    var wMsStr = (wx && wx.windSpeed != null) ? ((Number(wx.windSpeed) / 3.6).toFixed(1) + 'm/s') : '—';
    var humStr = (wx && wx.humidity != null) ? (wx.humidity + '%') : '—';

    h += '<div class="cp-row-bot">' +
      '<div class="cp-panel">' +
        '<div class="cp-p-head" style="margin-bottom:4px"><b>' + icoWx + '环境信息</b></div>' +
        '<div class="cp-env-2x2">' +
          '<div><b>' + tStr + '</b><small>气温</small></div>' +
          '<div><b>' + flStr + '</b><small>体感</small></div>' +
          '<div><b class="cp-env-val">' + icoWind + wMsStr + '</b><small>风速</small></div>' +
          '<div><b class="cp-env-val">' + icoDrop + humStr + '</b><small>湿度</small></div>' +
        '</div>' +
      '</div>' +
      '<div class="cp-panel" style="display:flex;flex-direction:column;justify-content:space-between">' +
        '<div class="cp-p-head" style="margin-bottom:0"><b>' + icoSunset + '日落倒计时</b></div>' +
        '<div class="cp-sun-big ' + (sunUrgent ? 'urgent' : '') + '">' + sunCdHMS + '</div>' +
        '<div class="cp-sun-sub">' + sun.sunsetStr + ' 日落</div>' +
      '</div>' +
      '<div class="cp-panel" style="display:flex;flex-direction:column;justify-content:space-between">' +
        '<div class="cp-p-head" style="margin-bottom:0"><b>' + icoBatSm + '设备状态</b></div>' +
        '<div class="cp-bat-row">' +
          '<svg viewBox="0 0 28 16" width="24" height="14" fill="none"><rect x="1" y="2" width="22" height="12" rx="3" stroke="var(--cp-green)" stroke-width="1.6"/><rect x="3.5" y="4.5" width="' + Math.round(17 * ((batPct >= 0 ? batPct : 80) / 100)) + '" height="7" rx="1.2" fill="var(--cp-green)"/><rect x="24.5" y="5.5" width="2.2" height="5" rx="1" fill="var(--cp-green)"/></svg>' +
          '<b>' + (batPct >= 0 ? (batPct + '%') : '—') + '</b>' +
        '</div>' +
        '<div class="cp-dev-2"><div><b class="cp-dev-val">' + icoSat + (satCnt > 0 ? satCnt : '—') + '</b>卫星</div><div><b class="cp-dev-val">' + icoAcc + accTxt + '</b>精度</div></div>' +
      '</div>' +
    '</div>';

    var coordStr = ll[0].toFixed(5) + ', ' + ll[1].toFixed(5);
    h += '<div class="cp-coord-strip" id="cpCopyCoord"><span>当前 WGS-84 坐标</span><b>' + coordStr + ' · 复制</b></div>';
    h += '<div class="cp-quick-bar">' +
      '<button type="button" class="cp-qbtn ' + (isRec ? 'rec-on' : 'primary') + '" id="cpQRec">' +
        (isRec ? (isPaused ? '继续记录' : '暂停记录') : '开始记录') +
      '</button>' +
      '<button type="button" class="cp-qbtn" id="cpQWpt">打点</button>' +
      '<button type="button" class="cp-qbtn" id="cpQPhoto">拍照</button>' +
      '<button type="button" class="cp-qbtn" id="cpQMap">地图</button>' +
    '</div>';

    body.innerHTML = h;
    if ($('cpBackTop')) $('cpBackTop').onclick = closeCockpit;
    if ($('cpQMap')) $('cpQMap').onclick = closeCockpit;
    if ($('cpSpeedDial')) $('cpSpeedDial').onclick = function () {
      S_CP_SPD_MODE = (S_CP_SPD_MODE === 'spd') ? 'pace' : 'spd';
      try { localStorage.setItem('cp_spd_mode', S_CP_SPD_MODE); } catch (e) {}
      renderCockpitBody();
    };
    if ($('cpCopyCoord')) $('cpCopyCoord').onclick = function () {
      if (NATIVE && typeof N.copy === 'function') N.copy(coordStr);
      toast('坐标已复制：' + coordStr);
    };
    if ($('cpQRec')) $('cpQRec').onclick = function () {
      if (!isRec) {
        if ($('btnRecord')) $('btnRecord').click();
      } else if (isPaused) {
        if (typeof resumeRec === 'function') resumeRec();
        else if ($('btnResume')) $('btnResume').click();
      } else {
        if (typeof pauseRec === 'function') pauseRec();
        else if ($('btnPause')) $('btnPause').click();
      }
      setTimeout(renderCockpitBody, 120);
    };
    if ($('cpQWpt')) $('cpQWpt').onclick = function () {
      closeCockpit();
      var llNow = getLivePosLatLon();
      if (typeof openWptEditor === 'function') openWptEditor({ la: llNow[0], lo: llNow[1], al: curAlt }, true);
    };
    if ($('cpQPhoto')) $('cpQPhoto').onclick = function () {
      if (NATIVE && typeof N.takePhoto === 'function') N.takePhoto();
      else toast('仅 App 内可用');
    };
  }

  function openCockpit() {
    var cp = $('cockpit');
    if (!cp) return;
    cp.classList.add('on');
    if (!getWxData() && typeof refreshWeatherPill === 'function') {
      try { refreshWeatherPill(false); } catch (e) {}
    }
    renderCockpitBody();
    if (_cockpitTimer) clearInterval(_cockpitTimer);
    if (_cockpitHeadingTimer) clearInterval(_cockpitHeadingTimer);
    _cockpitTimer = setInterval(renderCockpitBody, 1000);
    _cockpitHeadingTimer = setInterval(updateCockpitCompassSmooth, 120);
  }

  function closeCockpit() {
    var cp = $('cockpit');
    if (cp) cp.classList.remove('on');
    if (_cockpitTimer) { clearInterval(_cockpitTimer); _cockpitTimer = null; }
    if (_cockpitHeadingTimer) { clearInterval(_cockpitHeadingTimer); _cockpitHeadingTimer = null; }
  }

  if ($('cpClose')) $('cpClose').onclick = closeCockpit;
  if ($('rpCockpitBtn')) $('rpCockpitBtn').onclick = function (e) { e.stopPropagation(); openCockpit(); };


  window.onerror = function (msg, src, line, col, err) {
    console.error('JS ERROR ' + msg + ' @' + src + ':' + line + (err && err.stack ? '\n' + err.stack : ''));
  };
  window.addEventListener('unhandledrejection', function (e) {
    console.error('JS REJECT ' + (e.reason && e.reason.stack ? e.reason.stack : e.reason));
  });

  function syncRecPagerHeight(forceIdx) {
    var pg = $('rpPager');
    if (!pg) return;
    var pages = pg.querySelectorAll('.rp-page');
    if (!pages.length) return;
    var idx = (typeof forceIdx === 'number') ? forceIdx : (pg.clientWidth > 0 ? Math.round(pg.scrollLeft / pg.clientWidth) : 1);
    idx = Math.max(0, Math.min(pages.length - 1, idx));
    var h = Math.ceil(pages[idx].scrollHeight);
    if (h > 40) pg.style.height = h + 'px';
    if (typeof syncRecPanelHeight === 'function') setTimeout(syncRecPanelHeight, 200);
  }
  (function bindRecPagerAutoHeight() {
    var pg = $('rpPager');
    if (!pg || pg._ahBound) return;
    pg._ahBound = true;
    var tmr = null;
    pg.addEventListener('scroll', function () {
      if (tmr) clearTimeout(tmr);
      tmr = setTimeout(function () { syncRecPagerHeight(); }, 70);
    }, { passive: true });
    window.addEventListener('resize', function () { syncRecPagerHeight(); });
  })();

  /* ---------- 启动 ---------- */
  function boot() {
    initMap();
    bind();
    if (NATIVE) N.askPermission();
    if (NATIVE && N.listMbtiles) {
      try {
        S.mbtiles = JSON.parse(N.listMbtiles() || '[]');
        S.mbtiles.forEach(function (pk) { if (pk.gcj == null) pk.gcj = false; });
      } catch (e) { S.mbtiles = []; }
    }
    DB.getMeta('areas').then(function (v) { S.areas = v || []; });
    DB.getMeta('overlay').then(function (v) {
      if (v && v.key && v.key !== 'none') {
        S.overlayKey = v.key; S.overlayOpacity = v.opacity || 0.6;
        applyOverlay(v.key, S.overlayOpacity);
      }
    });
    DB.getMeta('theme').then(function (v) { if (v === 'light') toggleTheme(true); });
    DB.getMeta('src').then(function (v) {
      if (!v) return;
      if (v.indexOf('pack:') === 0) {
        var pk = S.mbtiles.filter(function (x) { return 'pack:' + x.id === v; })[0];
        if (pk) setBasePack(pk);
      } else if (BASE[v] && v !== S.src) setBase(v, false);
    });
    DB.allWpts().then(function (list) { S.wpts = list || []; drawWpts(); });
    DB.allPhotos().then(function (list) {
      S.photos = list || [];
      var migrated = false;
      S.photos.forEach(function (ph, idx) {
        if (ph.wptId || ph.la == null || ph.lo == null) return;
        var wId = 'w_ph_' + (ph.id || idx);
        if (!S.wpts.some(function (x) { return x.id === wId; })) {
          var d = new Date(ph.t || Date.now());
          var nm = (ph.note && ph.note.slice(0, 12)) || ('随手拍 ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'));
          var w = { id: wId, name: nm, note: ph.note || '', folder: '随手拍', icon: 'camera', color: '#30d158',
                    la: ph.la, lo: ph.lo, al: null, t: ph.t || Date.now(), thumb: ph.thumb, showName: false };
          S.wpts.push(w); DB.putWpt(w);
        }
        ph.wptId = wId; DB.putPhoto(ph);
        migrated = true;
      });
      if (S.photoLayer) S.photoLayer.clearLayers();
      drawWpts();
    });
    DB.allTracks().then(function (list) {
      S.tracks = (list || []).sort(function (a, b) { return b.created - a.created; });
      S.tracks.forEach(function (t) {
        if (t.hidden || S.trackLayers[t.id]) return;
        showTrackOnMap(t, true);
      });
    });
    startWatch();
    startCompass();
    bindViewer();
    setTimeout(updateCoord, 600);
    window.onNetChanged = function (online) {
      document.body.classList.toggle('is-offline', !online);
    };
    function syncNetStatus() {
      if (NATIVE && typeof N.isOnline === 'function') {
        try { window.onNetChanged(!!N.isOnline()); return; } catch (e) {}
      }
      window.onNetChanged(navigator.onLine !== false);
    }
    window.addEventListener('online', function () { window.onNetChanged(true); });
    window.addEventListener('offline', function () { window.onNetChanged(false); });
    syncNetStatus();
    setInterval(syncNetStatus, 4000);
    document.addEventListener('visibilitychange', function () { if (!document.hidden) syncNetStatus(); });
    setTimeout(function () { refreshWeatherPill(true); }, 1400);
    S.map.on('moveend', function () { refreshWeatherPill(false); });
    setTimeout(autoConnectHR, 1200);
    if (NATIVE && N.tileCacheInfo) {
      try {
        var ti = JSON.parse(N.tileCacheInfo());
        S.tileCount = ti.count; S.tileBytes = ti.bytes;
      } catch (e) {}
    }
    DB.getMeta('hrOnly').then(function (v) { if (v === false) S.hrOnly = false; });
    DB.getMeta('voice').then(function (v) { if (v === false) S.voice = false; });
    DB.getMeta('lang').then(function (v) {
      S.lang = v || 'zh';
      document.documentElement.lang = S.lang === 'en' ? 'en' : 'zh-CN';
      if (S.lang === 'en') translateNode(document.body);
    });
    DB.setMeta('pin', null);
    DB.getMeta('hrAlert').then(function (v) {
      if (v) {
        S.hrAlert.on = v.on !== false;
        if (v.low) S.hrAlert.low = v.low;
        if (v.high) S.hrAlert.high = v.high;
      }
    });
    setTimeout(function () { locate(true); }, 800);
  }

  document.addEventListener('DOMContentLoaded', boot);
  window.onPerm = function (ok) { if (ok) { startWatch(); locate(true); } else toast('未获得定位权限'); };
  window.onTrackStarted = function () { };
  window.addEventListener('resize', function () { if (S.map) S.map.invalidateSize(); });

  /* ---------- Strava 透明 PNG 分享贴纸工坊 ---------- */
  function openStickerStudio(track) {
    var pts = (track && track.points && track.points.length >= 2) ? track.points.map(function(p){ return { lat: p.la, lng: p.lo, alt: p.bal != null ? p.bal : (p.al || 0) }; }) : [
      { lat: 30.118, lng: 118.172, alt: 880 }, { lat: 30.134, lng: 118.171, alt: 1320 },
      { lat: 30.152, lng: 118.166, alt: 1864 }, { lat: 30.167, lng: 118.171, alt: 1860 },
      { lat: 30.161, lng: 118.189, alt: 1810 }, { lat: 30.147, lng: 118.184, alt: 1380 }
    ];
    var _st = (track && track.points && track.points.length >= 2) ? trackStats(track) : null; var distKm = _st ? (_st.dist / 1000).toFixed(2) : '16.42';
    var gainM = _st ? Math.round(_st.gain) : 1186;
    var durMs = _st ? _st.dur : (5 * 3600 + 28 * 60) * 1000;
    var hh = Math.floor(durMs / 3600000), mm = Math.floor((durMs % 3600000) / 60000);
    var timeStr = (hh > 0 ? hh + '小时 ' : '') + mm + 'm';
    var maxAlt = pts.reduce(function (m, p) { return Math.max(m, p.alt || p.ele || 0); }, 0);
    var spd = durMs > 0 ? (parseFloat(distKm) / (durMs / 3600000)).toFixed(1) + ' km/h' : '3.5 km/h';
    var dateStr = new Date((track && track.t) || Date.now()).toLocaleDateString('en-US', { month: 'short', day: '2-digit', year: 'numeric' }).toUpperCase();

    var selTpl = 'vertical';
    var ink = 'white';

    var h = '<h3>共享活动 · 透明贴纸</h3>' +
      '<div class="stkr-grid">' +
        '<div class="stkr-card sel" data-stpl="vertical"><span class="stkr-badge">新建</span><span class="stkr-chk">✓</span><canvas id="stkr-vertical" width="540" height="720"></canvas></div>' +
        '<div class="stkr-card" data-stpl="pills"><span class="stkr-badge">新建</span><span class="stkr-chk">✓</span><canvas id="stkr-pills" width="540" height="720"></canvas></div>' +
        '<div class="stkr-card" data-stpl="receipt"><span class="stkr-chk">✓</span><canvas id="stkr-receipt" width="540" height="720"></canvas></div>' +
        '<div class="stkr-card" data-stpl="minimal"><span class="stkr-chk">✓</span><canvas id="stkr-minimal" width="540" height="720"></canvas></div>' +
      '</div>' +
      '<div class="stkr-actions">' +
        '<button class="stkr-act" id="stkrCopy"><div class="stkr-circle"><svg viewBox="0 0 24 24"><rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/></svg></div><span>复制到剪贴板</span></button>' +
        '<button class="stkr-act" id="stkrSave"><div class="stkr-circle"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><polyline points="8 12 12 16 16 12"/><line x1="12" y1="8" x2="12" y2="16"/></svg></div><span>保存透明图</span></button>' +
        '<button class="stkr-act" id="stkrShare"><div class="stkr-circle"><svg viewBox="0 0 24 24"><path d="M4 12v7a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-7"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg></div><span>更多分享</span></button>' +
        '<button class="stkr-act" id="stkrInk"><div class="stkr-circle"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 3v18"/></svg></div><span id="stkrInkTxt">白色字</span></button>' +
      '</div>';
    openSheet(h);

    function drawRoute(ctx, bx, by, bw, bh, lw) {
      var minLa = 90, maxLa = -90, minLo = 180, maxLo = -180;
      pts.forEach(function (p) {
        var la = p.lat != null ? p.lat : p[0], lo = p.lng != null ? p.lng : p[1];
        if (la < minLa) minLa = la; if (la > maxLa) maxLa = la;
        if (lo < minLo) minLo = lo; if (lo > maxLo) maxLo = lo;
      });
      ctx.save();
      ctx.beginPath();
      pts.forEach(function (p, i) {
        var la = p.lat != null ? p.lat : p[0], lo = p.lng != null ? p.lng : p[1];
        var x = bx + ((lo - minLo) / (maxLo - minLo || 0.001)) * bw;
        var y = by + bh - ((la - minLa) / (maxLa - minLa || 0.001)) * bh;
        if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      });
      ctx.strokeStyle = '#FC4C02';
      ctx.lineWidth = lw; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
      ctx.stroke();
      ctx.restore();
    }

    function drawAll() {
      var fg = ink === 'white' ? '#FFFFFF' : '#111113';
      var sub = ink === 'white' ? 'rgba(255,255,255,0.78)' : 'rgba(17,17,19,0.62)';

      // 1. Vertical Strava Route
      var c1 = $('stkr-vertical'), x1 = c1.getContext('2d');
      x1.clearRect(0, 0, 540, 720);
      drawRoute(x1, 130, 88, 280, 560, 10);
      x1.textAlign = 'center'; x1.fillStyle = fg; x1.font = '900 30px sans-serif';
      x1.fillText('FIELDMAP', 270, 150);
      [['距离', distKm + ' km'], ['海拔爬升', gainM + ' m'], ['时间', timeStr], ['均速', spd], ['最高海拔', Math.round(maxAlt) + ' m']].forEach(function (r, idx) {
        var y = 220 + idx * 94;
        x1.fillStyle = sub; x1.font = '500 18px sans-serif'; x1.fillText(r[0], 270, y);
        x1.fillStyle = fg; x1.font = '800 36px sans-serif'; x1.fillText(r[1], 270, y + 38);
      });

      // 2. Outline Pills
      var c2 = $('stkr-pills'), x2 = c2.getContext('2d');
      x2.clearRect(0, 0, 540, 720);
      var rows = [['FIELDMAP', dateStr], ['距离 ' + distKm + ' KM', '爬升 ' + gainM + 'M'], ['时间 ' + timeStr, '均速 ' + spd], ['最高 ' + Math.round(maxAlt) + 'M']];
      x2.font = '600 19px sans-serif'; x2.textAlign = 'center'; x2.textBaseline = 'middle';
      var py = 250;
      rows.forEach(function (row) {
        var ws = row.map(function (t) { return x2.measureText(t).width + 32; });
        var tot = ws.reduce(function (a, b) { return a + b; }, 0) + (row.length - 1) * 10;
        var px = (540 - tot) / 2;
        row.forEach(function (t, i) {
          var w = ws[i], hh2 = 42, r = 21;
          x2.beginPath();
          x2.moveTo(px + r, py); x2.lineTo(px + w - r, py); x2.arcTo(px + w, py, px + w, py + r, r);
          x2.lineTo(px + w, py + hh2 - r); x2.arcTo(px + w, py + hh2, px + w - r, py + hh2, r);
          x2.lineTo(px + r, py + hh2); x2.arcTo(px, py + hh2, px, py + hh2 - r, r);
          x2.lineTo(px, py + r); x2.arcTo(px, py, px + r, py, r); x2.closePath();
          x2.strokeStyle = fg; x2.lineWidth = 2; x2.stroke();
          x2.fillStyle = fg; x2.fillText(t, px + w / 2, py + hh2 / 2 + 1);
          px += w + 10;
        });
        py += 56;
      });
      x2.textBaseline = 'alphabetic';

      // 3. Receipt
      var c3 = $('stkr-receipt'), x3 = c3.getContext('2d');
      x3.clearRect(0, 0, 540, 720);
      var rList = [['距离', distKm + ' km'], ['海拔爬升', gainM + ' m'], ['时间', timeStr], ['均速', spd], ['最高海拔', Math.round(maxAlt) + ' m']];
      x3.font = '600 20px monospace';
      var ry = 240;
      rList.forEach(function (pair) {
        x3.textAlign = 'left'; x3.fillStyle = sub; x3.fillText(pair[0], 46, ry);
        x3.textAlign = 'right'; x3.fillStyle = fg; x3.fillText(pair[1], 494, ry);
        x3.beginPath(); x3.setLineDash([3, 6]);
        x3.moveTo(58 + x3.measureText(pair[0]).width, ry - 6);
        x3.lineTo(482 - x3.measureText(pair[1]).width, ry - 6);
        x3.strokeStyle = sub; x3.lineWidth = 1.6; x3.stroke(); x3.setLineDash([]);
        ry += 52;
      });

      // 4. Minimal Silhouette
      var c4 = $('stkr-minimal'), x4 = c4.getContext('2d');
      x4.clearRect(0, 0, 540, 720);
      drawRoute(x4, 130, 120, 280, 340, 11);
      x4.textAlign = 'center'; x4.fillStyle = sub; x4.font = '600 16px sans-serif';
      x4.fillText('距离', 135, 535); x4.fillText('爬升', 270, 535); x4.fillText('用时', 405, 535);
      x4.fillStyle = fg; x4.font = '800 26px sans-serif';
      x4.fillText(distKm + 'km', 135, 574); x4.fillText(gainM + 'm', 270, 574); x4.fillText(timeStr, 405, 574);
    }

    drawAll();

    document.querySelectorAll('.stkr-card').forEach(function (el) {
      el.onclick = function () {
        document.querySelectorAll('.stkr-card').forEach(function (c) { c.classList.remove('sel'); });
        el.classList.add('sel');
        selTpl = el.getAttribute('data-stpl');
      };
    });

    function getB64() {
      return $('stkr-' + selTpl).toDataURL('image/png').split(',')[1];
    }

    $('stkrInk').onclick = function () {
      ink = ink === 'white' ? 'black' : 'white';
      $('stkrInkTxt').textContent = ink === 'white' ? '白色字' : '黑色字';
      drawAll();
    };
    $('stkrCopy').onclick = function () {
      var nm = 'Sticker_' + selTpl + '_' + Date.now() + '.png';
      if (NATIVE && typeof N.copyImage === 'function') N.copyImage(nm, getB64());
      else toast('请在安卓 App 内一键复制到剪贴板');
    };
    $('stkrSave').onclick = function () {
      var nm = 'Sticker_' + selTpl + '_' + Date.now() + '.png';
      if (NATIVE && typeof N.saveImage === 'function') { N.saveImage(nm, getB64()); toast('已保存透明 PNG 到相册'); }
    };
    $('stkrShare').onclick = function () {
      var nm = 'Sticker_' + selTpl + '_' + Date.now() + '.png';
      if (NATIVE && typeof N.shareImage === 'function') N.shareImage(nm, getB64());
    };
  }


  /* ---------- Douglas-Peucker 轨迹抽稀算法 & 准星移动事件 ---------- */
  function simplifyPointsDP(pts, tolMeters) {
    if (!pts || pts.length <= 2) return pts || [];
    function perpDist(p, a, b) {
      var x = p.lo, y = p.la, x1 = a.lo, y1 = a.la, x2 = b.lo, y2 = b.la;
      var dx = x2 - x1, dy = y2 - y1;
      if (dx === 0 && dy === 0) return Geo.dist([y, x], [y1, x1]);
      var t = Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / (dx * dx + dy * dy)));
      return Geo.dist([y, x], [y1 + t * dy, x1 + t * dx]);
    }
    function dpSeg(seg) {
      if (seg.length <= 2) return seg;
      var keep = new Array(seg.length);
      keep[0] = true; keep[seg.length - 1] = true;
      var stack = [[0, seg.length - 1]];
      while (stack.length) {
        var pair = stack.pop(), s = pair[0], e = pair[1];
        var maxD = 0, idx = -1;
        for (var i = s + 1; i < e; i++) {
          var d = perpDist(seg[i], seg[s], seg[e]);
          if (d > maxD) { maxD = d; idx = i; }
        }
        if (maxD > tolMeters && idx !== -1) {
          keep[idx] = true;
          stack.push([s, idx], [idx, e]);
        }
      }
      var res = [];
      for (var j = 0; j < seg.length; j++) if (keep[j]) res.push(seg[j]);
      return res;
    }
    var out = [], cur = [];
    for (var k = 0; k < pts.length; k++) {
      var p = pts[k];
      if (!p || p.gap || typeof p.la !== 'number' || typeof p.lo !== 'number' || !isFinite(p.la) || !isFinite(p.lo)) {
        if (cur.length) { out = out.concat(dpSeg(cur)); cur = []; }
        if (p && p.gap) out.push(p);
      } else {
        cur.push(p);
      }
    }
    if (cur.length) out = out.concat(dpSeg(cur));
    return out;
  }

  if ($('moveWptCancel')) {
    $('moveWptCancel').onclick = function () {
      S_MOVING_WPT = null;
      $('moveWptBar').classList.add('hidden');
      $('crosshair').classList.toggle('hidden', !S_CROSSHAIR_ON);
    };
  }
  if ($('moveWptOk')) {
    $('moveWptOk').onclick = function () {
      if (!S_MOVING_WPT) return;
      var c = S.map.getCenter();
      var w2 = undisp(c.lat, c.lng);
      S_MOVING_WPT.la = w2[0];
      S_MOVING_WPT.lo = w2[1];
      DB.putWpt(S_MOVING_WPT);
      drawWpts();
      updateWptNavLine();
      toast('已精确移动「' + S_MOVING_WPT.name + '」');
      S_MOVING_WPT = null;
      $('moveWptBar').classList.add('hidden');
      $('crosshair').classList.toggle('hidden', !S_CROSSHAIR_ON);
    };
  }
  if ($('crosshair') && S_CROSSHAIR_ON) {
    $('crosshair').classList.remove('hidden');
  }


  /* ---------- v7.4 缩放数字角标 · 轨迹浮卡 · 路点快捷胶囊事件 ---------- */
  function updateZoomBadge() {
    var zb = $('zoomBadge');
    if (zb && S.map) zb.textContent = S.map.getZoom().toFixed(1);
  }
  setTimeout(function () {
    if (S.map) {
      updateZoomBadge();
      S.map.on('zoom', updateZoomBadge);
      S.map.on('click', function () { hideWptQuickPill(); });
    }
  }, 600);

  if ($('trkInfoCard')) {
    ['touchstart', 'mousedown', 'click'].forEach(function (ev) {
      $('trkInfoCard').addEventListener(ev, function (e) { e.stopPropagation(); }, { passive: true });
    });
  }
  if ($('ticClose')) $('ticClose').onclick = hideTrackInfoCard;
  if ($('ticDetail')) $('ticDetail').onclick = function () {
    var t = S_CLICK_TRACK;
    hideTrackInfoCard();
    if (t) renderTrackDetail(t);
  };
  if ($('wqpClose')) $('wqpClose').onclick = hideWptQuickPill;
  if ($('wqpEdit')) $('wqpEdit').onclick = function () { if (S_QUICK_WPT) showWptSheet(S_QUICK_WPT); };
  if ($('wqpNav')) $('wqpNav').onclick = function () { if (S_QUICK_WPT) openExternalNavDialog(S_QUICK_WPT); };
  if ($('wqpPhoto')) $('wqpPhoto').onclick = function () {
    if (!S_QUICK_WPT) return;
    window._pendingWptPhotoId = S_QUICK_WPT.id;
    hideWptQuickPill();
    if (NATIVE && typeof N.takePhoto === 'function') N.takePhoto();
    else toast('请在安卓 App 内拍摄现场照片');
  };

  // Hook photo creation to link wptId if triggered from a waypoint
  if (typeof window.onPhotoPicked === 'function') {
    var _origPhotoPicked = window.onPhotoPicked;
    window.onPhotoPicked = function () {
      var res = _origPhotoPicked.apply(this, arguments);
      if (window._pendingWptPhotoId && S.photos.length) {
        var lastPh = S.photos[S.photos.length - 1];
        if (lastPh && !lastPh.wptId) {
          lastPh.wptId = window._pendingWptPhotoId;
          DB.putPhoto(lastPh);
          toast('照片已挂接到路点附件');
        }
        window._pendingWptPhotoId = null;
      }
      return res;
    };
  }

})();


