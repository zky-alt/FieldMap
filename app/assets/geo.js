/* 坐标与几何工具：所有数据一律 WGS-84 存储，显示时按底图坐标系统换算 */
window.Geo = (function () {
  var PI = Math.PI, A = 6378245.0, EE = 0.00669342162296594323;
  function outOfChina(lng, lat) { return !(lng > 73.66 && lng < 135.05 && lat > 3.86 && lat < 53.55); }
  function tLat(x, y) {
    var r = -100 + 2 * x + 3 * y + 0.2 * y * y + 0.1 * x * y + 0.2 * Math.sqrt(Math.abs(x));
    r += (20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2 / 3;
    r += (20 * Math.sin(y * PI) + 40 * Math.sin(y / 3 * PI)) * 2 / 3;
    r += (160 * Math.sin(y / 12 * PI) + 320 * Math.sin(y * PI / 30)) * 2 / 3;
    return r;
  }
  function tLng(x, y) {
    var r = 300 + x + 2 * y + 0.1 * x * x + 0.1 * x * y + 0.1 * Math.sqrt(Math.abs(x));
    r += (20 * Math.sin(6 * x * PI) + 20 * Math.sin(2 * x * PI)) * 2 / 3;
    r += (20 * Math.sin(x * PI) + 40 * Math.sin(x / 3 * PI)) * 2 / 3;
    r += (150 * Math.sin(x / 12 * PI) + 300 * Math.sin(x / 30 * PI)) * 2 / 3;
    return r;
  }
  // WGS-84 -> GCJ-02（火星坐标）
  function wgs2gcj(lat, lng) {
    if (outOfChina(lng, lat)) return [lat, lng];
    var dLat = tLat(lng - 105, lat - 35), dLng = tLng(lng - 105, lat - 35);
    var radLat = lat / 180 * PI, magic = Math.sin(radLat);
    magic = 1 - EE * magic * magic;
    var sq = Math.sqrt(magic);
    dLat = (dLat * 180) / ((A * (1 - EE)) / (magic * sq) * PI);
    dLng = (dLng * 180) / (A / sq * Math.cos(radLat) * PI);
    return [lat + dLat, lng + dLng];
  }
  // GCJ-02 -> WGS-84（迭代反解，误差厘米级）
  function gcj2wgs(lat, lng) {
    if (outOfChina(lng, lat)) return [lat, lng];
    var wLat = lat, wLng = lng;
    for (var i = 0; i < 4; i++) {
      var g = wgs2gcj(wLat, wLng);
      wLat -= g[0] - lat; wLng -= g[1] - lng;
    }
    return [wLat, wLng];
  }
  function dist(a, b) {
    var R = 6371000, dLat = (b[0] - a[0]) * PI / 180, dLng = (b[1] - a[1]) * PI / 180;
    var la1 = a[0] * PI / 180, la2 = b[0] * PI / 180;
    var h = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
            Math.cos(la1) * Math.cos(la2) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }
  function trackDist(pts) {
    var d = 0, prev = null;
    for (var i = 0; i < pts.length; i++) {
      var p = pts[i];
      if (p.gap) { prev = null; continue; }
      if (prev) {
        var seg = dist([prev.la, prev.lo], [p.la, p.lo]);
        if (seg < 500) d += seg; // 防跳点
      }
      prev = p;
    }
    return d;
  }
  function fmtDur(ms) {
    if (!ms || ms < 0) ms = 0;
    var s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60);
    s = s % 60;
    var p = function (n) { return (n < 10 ? '0' : '') + n; };
    return h > 0 ? h + ':' + p(m) + ':' + p(s) : p(m) + ':' + p(s);
  }
  function fmtKm(m) { return (m / 1000).toFixed(2); }
  function iso(ms) { return new Date(ms).toISOString(); }
  function esc(s) {
    return String(s).replace(/[<>&'"]/g, function (c) {
      return { '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c];
    });
  }
  function toGPX(t, waypoints) {
    var out = '<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="户外地图" xmlns="http://www.topografix.com/GPX/1/1">\n';
    (waypoints || []).forEach(function (w) {
      out += '<wpt lat="' + w.la.toFixed(7) + '" lon="' + w.lo.toFixed(7) + '"><name>' +
        esc(w.name || '路点') + '</name>' + (w.note ? '<desc>' + esc(w.note) + '</desc>' : '') +
        (w.t ? '<time>' + iso(w.t) + '</time>' : '') + '</wpt>\n';
    });
    out += '<trk><name>' + esc(t.name) + '</name><trkseg>\n';
    for (var i = 0; i < t.points.length; i++) {
      var p = t.points[i];
      if (p.gap) { out += '</trkseg><trkseg>\n'; continue; }
      out += '<trkpt lat="' + p.la.toFixed(7) + '" lon="' + p.lo.toFixed(7) + '">';
      if (p.al != null) out += '<ele>' + p.al.toFixed(1) + '</ele>';
      if (p.t) out += '<time>' + iso(p.t) + '</time>';
      out += '</trkpt>\n';
    }
    return out + '</trkseg></trk>\n</gpx>\n';
  }
  return { wgs2gcj: wgs2gcj, gcj2wgs: gcj2wgs, dist: dist, trackDist: trackDist,
           fmtDur: fmtDur, fmtKm: fmtKm, iso: iso, toGPX: toGPX, esc: esc };
})();
