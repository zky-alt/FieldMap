/* 极简 IndexedDB：轨迹 + 设置 */
window.DB = (function () {
  var dbp = null;
  function open() {
    if (dbp) return dbp;
    dbp = new Promise(function (res, rej) {
      var r = indexedDB.open('fieldmap', 3);
      r.onupgradeneeded = function (e) {
        var db = e.target.result;
        if (!db.objectStoreNames.contains('tracks')) db.createObjectStore('tracks', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('meta')) db.createObjectStore('meta', { keyPath: 'k' });
        if (!db.objectStoreNames.contains('photos')) db.createObjectStore('photos', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('waypoints')) db.createObjectStore('waypoints', { keyPath: 'id' });
      };
      r.onsuccess = function () { res(r.result); };
      r.onerror = function () { rej(r.error); };
    });
    return dbp;
  }
  function tx(store, mode) {
    return open().then(function (db) { return db.transaction(store, mode).objectStore(store); });
  }
  function req(r) { return new Promise(function (res, rej) { r.onsuccess = function () { res(r.result); }; r.onerror = function () { rej(r.error); }; }); }
  return {
    putTrack: function (t) { return tx('tracks', 'readwrite').then(function (s) { return req(s.put(t)); }); },
    allTracks: function () { return tx('tracks', 'readonly').then(function (s) { return req(s.getAll()); }); },
    delTrack: function (id) { return tx('tracks', 'readwrite').then(function (s) { return req(s.delete(id)); }); },
    getMeta: function (k) { return tx('meta', 'readonly').then(function (s) { return req(s.get(k)); }).then(function (r) { return r ? r.v : null; }); },
    setMeta: function (k, v) { return tx('meta', 'readwrite').then(function (s) { return req(s.put({ k: k, v: v })); }); },
    putPhoto: function (p) { return tx('photos', 'readwrite').then(function (s) { return req(s.put(p)); }); },
    allPhotos: function () { return tx('photos', 'readonly').then(function (s) { return req(s.getAll()); }); },
    delPhoto: function (id) { return tx('photos', 'readwrite').then(function (s) { return req(s.delete(id)); }); },
    putWpt: function (w) { return tx('waypoints', 'readwrite').then(function (s) { return req(s.put(w)); }); },
    allWpts: function () { return tx('waypoints', 'readonly').then(function (s) { return req(s.getAll()); }); },
    delWpt: function (id) { return tx('waypoints', 'readwrite').then(function (s) { return req(s.delete(id)); }); },
    putBatch: function (store, items) {
      if (!items || !items.length) return Promise.resolve();
      return open().then(function (db) {
        return new Promise(function (res, rej) {
          var t = db.transaction(store, 'readwrite');
          var s = t.objectStore(store);
          for (var i = 0; i < items.length; i++) s.put(items[i]);
          t.oncomplete = function () { res(); };
          t.onerror = function () { rej(t.error); };
          t.onabort = function () { rej(t.error); };
        });
      });
    },
    putTracksBatch: function (list) { return this.putBatch('tracks', list); },
    putPhotosBatch: function (list) { return this.putBatch('photos', list); },
    putWptsBatch: function (list) { return this.putBatch('waypoints', list); }
  };
})();
