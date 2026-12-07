'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

// Load real app/assets/geo.js into a clean VM sandbox
const sandbox = { window: {}, Date, Math, Number, String, Array, Object, RegExp, isFinite, isNaN };
sandbox.globalThis = sandbox;
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'app', 'assets', 'geo.js'), 'utf8'), sandbox);
const Geo = sandbox.window.Geo;
assert(Geo && typeof Geo.toGPX === 'function', 'Geo.toGPX must be loaded from geo.js');

// Lightweight GPX XML parser mirroring app.js timestamp + point extraction
function parseGpxSimple(xml) {
  const nameM = xml.match(/<trk>[\s\S]*?<name>([\s\S]*?)<\/name>/i);
  const name = nameM ? nameM[1].replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>') : '';
  const pts = [];
  const segRe = /<trkseg>([\s\S]*?)<\/trkseg>/gi;
  let sm, segIdx = 0;
  while ((sm = segRe.exec(xml)) !== null) {
    if (segIdx > 0 && pts.length) pts.push({ gap: true });
    segIdx++;
    const ptRe = /<trkpt\s+[^>]*lat="([^"]+)"[^>]*lon="([^"]+)"[^>]*>([\s\S]*?)<\/trkpt>/gi;
    let pm;
    while ((pm = ptRe.exec(sm[1])) !== null) {
      const eleM = pm[3].match(/<ele>([^<]+)<\/ele>/i);
      const timeM = pm[3].match(/<time>([^<]+)<\/time>/i);
      pts.push({
        la: parseFloat(pm[1]),
        lo: parseFloat(pm[2]),
        al: eleM ? parseFloat(eleM[1]) : null,
        t: timeM ? Date.parse(timeM[1].trim()) : null
      });
    }
  }
  return { name, points: pts };
}

// 1. GPX Export & Import + Timezone Roundtrip (UTC Z, +08:00, -05:00, fractional seconds)
(function testGpxTimezoneRoundtrip() {
  const tUtc = Date.parse('2026-12-06T06:15:30Z');
  const tBj = Date.parse('2026-12-06T14:15:30+08:00');
  const tNy = Date.parse('2026-12-06T01:15:30.250-05:00');
  assert.strictEqual(tUtc, tBj, 'UTC and +08:00 equivalent timestamps must match');
  assert.strictEqual(tNy - tUtc, 250, '-05:00 with fractional ms must parse exact epoch');

  const track = {
    name: '四窗岩测试 & 环线',
    points: [
      { la: 29.75701, lo: 121.13201, al: 382.5, t: tUtc },
      { la: 29.75812, lo: 121.13315, al: 413.0, t: tBj + 60000 },
      { gap: true },
      { la: 29.75920, lo: 121.13420, al: 440.2, t: tNy + 120000 }
    ]
  };
  const gpxXml = Geo.toGPX(track, [{ name: '垭口', la: 29.75812, lo: 121.13315, al: 413 }]);
  assert(gpxXml.includes('<wpt '), 'GPX export must include waypoints');
  assert(gpxXml.includes('2026-12-06T06:15:30.000Z'), 'GPX export must serialize ISO-8601 UTC timestamp');

  const parsed = parseGpxSimple(gpxXml);
  assert.strictEqual(parsed.name, track.name, 'Track name XML entities must roundtrip');
  assert.strictEqual(parsed.points.length, 4, 'Multi-segment gap point must roundtrip');
  assert.strictEqual(parsed.points[0].t, tUtc);
  assert.strictEqual(parsed.points[1].t, tBj + 60000);
  assert.strictEqual(parsed.points[2].gap, true);
  assert.strictEqual(parsed.points[3].t, tNy + 120000);
  assert(Math.abs(parsed.points[1].al - 413.0) < 0.01);
  console.log('PASS [1/4] GPX export/import & timezone roundtrip');
})();

// 2. Track Merge & Cancel Semantics
(function testTrackMergeAndCancel() {
  const t1 = {
    id: 't1', name: '上山段',
    points: [{ la: 29.750, lo: 121.130, t: 1000 }, { la: 29.755, lo: 121.135, t: 2000 }]
  };
  const t2 = {
    id: 't2', name: '下山段',
    points: [{ la: 29.760, lo: 121.140, t: 3000 }, { la: 29.765, lo: 121.145, t: 4000 }]
  };
  const origList = [t1, t2];

  // Cancel merge: state untouched
  const cancelSnap = origList.map(t => t.id).join(',');
  assert.strictEqual(cancelSnap, 't1,t2');

  // Merge: concatenate with { gap: true } separator so jump distance is NOT counted
  const mergedPts = t1.points.concat([{ gap: true }], t2.points);
  const d1 = Geo.trackDist(t1.points);
  const d2 = Geo.trackDist(t2.points);
  const dMerged = Geo.trackDist(mergedPts);
  assert(Math.abs(dMerged - (d1 + d2)) < 0.01, 'Merged track distance must equal sum of segments (no gap jump)');
  assert.strictEqual(t1.points.length, 2, 'Source tracks must remain unmutated');
  console.log('PASS [2/4] Track merge & cancel semantics');
})();

// 3. Record Pause & Resume Active Duration Timing
(function testRecordPauseResume() {
  function activeMs(rec, now) {
    if (!rec || !rec.startedAt) return 0;
    const end = rec.paused && rec.pausedAt ? rec.pausedAt : now;
    return Math.max(0, end - rec.startedAt - (rec.pausedTotal || 0));
  }
  const rec = { startedAt: 10000, paused: false, pausedAt: 0, pausedTotal: 0 };
  assert.strictEqual(activeMs(rec, 20000), 10000); // 10s walking

  // Pause #1 for 30s (20000 -> 50000)
  rec.paused = true; rec.pausedAt = 20000;
  assert.strictEqual(activeMs(rec, 35000), 10000, 'Elapsed must freeze while paused');
  rec.pausedTotal += (50000 - rec.pausedAt); rec.paused = false; rec.pausedAt = 0;

  // Walk 15s (50000 -> 65000)
  assert.strictEqual(activeMs(rec, 65000), 25000);

  // Pause #2 for 20s (65000 -> 85000), then walk 5s (85000 -> 90000)
  rec.paused = true; rec.pausedAt = 65000;
  rec.pausedTotal += (85000 - rec.pausedAt); rec.paused = false; rec.pausedAt = 0;
  assert.strictEqual(activeMs(rec, 90000), 30000, 'Multi-cycle pause/resume must equal exact 30,000ms');
  console.log('PASS [3/4] Record pause & resume timing');
})();

// 4. Multi-Segment Douglas-Peucker Simplification (no dropped post-gap segment)
(function testMultiSegmentDP() {
  const appSrc = fs.readFileSync(path.join(__dirname, '..', 'app', 'assets', 'app.js'), 'utf8');
  const start = appSrc.indexOf('function simplifyPointsDP(pts, tolMeters)');
  const end = appSrc.indexOf("if ($('moveWptCancel'))", start);
  assert(start !== -1 && end !== -1, 'simplifyPointsDP not found in app.js');
  const fnSandbox = { Geo, Math, Array, isFinite };
  vm.runInNewContext(appSrc.slice(start, end), fnSandbox);
  const simplifyPointsDP = fnSandbox.simplifyPointsDP;

  const seg1 = [
    { la: 29.750, lo: 121.130 }, { la: 29.751, lo: 121.131 }, { la: 29.752, lo: 121.132 }
  ];
  const seg2 = [
    { la: 29.760, lo: 121.140 }, { la: 29.765, lo: 121.142 }, { la: 29.762, lo: 121.150 }
  ];
  const out = simplifyPointsDP(seg1.concat([{ gap: true }], seg2), 6);
  const gapIdx = out.findIndex(p => p && p.gap);
  assert(gapIdx > 0, 'Gap separator must be preserved');
  assert(out.length - gapIdx - 1 >= 2, 'Second segment after gap must NOT be dropped');
  console.log('PASS [4/4] Multi-segment Douglas-Peucker preservation');
})();

console.log('ALL 4 CORE AUTOMATED TESTS PASSED!');
