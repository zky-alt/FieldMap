package com.dshgo.fieldmap;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.ContentValues;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Environment;
import android.provider.MediaStore;
import android.util.Base64;
import android.view.WindowManager;
import android.view.View;
import android.webkit.GeolocationPermissions;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;
import org.json.JSONObject;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;

public class MainActivity extends Activity implements GpsService.Listener {

    WebView web;
    static final int REQ_PERM = 11;
    static final int REQ_FILE = 12;
    static final int REQ_CAMERA = 13;
    static final int REQ_GALLERY = 14;
    static final int REQ_SAVE = 15;
    static final int REQ_SHARE_PHOTO = 18;
    String pendingSaveB64 = null;
    String pendingSaveName = null;
    String pendingSaveMime = null;
    android.net.Uri pendingPhotoUri = null;
    double lastLat = Double.NaN, lastLng = Double.NaN;
    boolean jsAlive = false;
    static MainActivity inst;
        volatile String pendingKmzImagesJson = "{}";
        volatile int satCount = 0;
        android.location.GnssStatus.Callback gnssCallback = null;
    volatile String pendingBtPayload = "";
    volatile android.bluetooth.BluetoothServerSocket btServerSock = null;
    volatile boolean btListening = false;
    static final java.util.UUID RIDGE_BT_UUID = java.util.UUID.fromString("8e7c5a10-3f2b-4d91-9b14-526964676542");
    volatile long lastCachePruneMs = 0;
    static void emit(String jsCode) {
        MainActivity a = inst;
        if (a != null) a.js(jsCode);
    }
    HRManager hr;
    android.speech.tts.TextToSpeech tts;
    boolean ttsReady = false;
    static void log(String tag, String msg) {
        MainActivity a = inst;
        if (a != null) a.logTo("gps.log", (tag == null ? "" : tag + " ") + msg);
    }

    @SuppressLint("SetJavaScriptEnabled")
    @Override
    protected void onCreate(Bundle b) {
        super.onCreate(b);
        inst = this;
        if (Build.VERSION.SDK_INT >= 33) {
            try {
                getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                    android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,
                    new android.window.OnBackInvokedCallback() {
                        @Override public void onBackInvoked() {
                            if (web != null) web.evaluateJavascript("window.onAndroidBack&&window.onAndroidBack()", null);
                        }
                    });
            } catch (Throwable ignored) {}
        }
        hr = new HRManager(this);
        tts = new android.speech.tts.TextToSpeech(this, new android.speech.tts.TextToSpeech.OnInitListener() {
            public void onInit(int status) {
                if (status != android.speech.tts.TextToSpeech.SUCCESS) return;
                try {
                    tts.setLanguage(java.util.Locale.SIMPLIFIED_CHINESE);
                    tts.setSpeechRate(1.05f);
                    ttsReady = true;
                } catch (Throwable ignored) {}
            }
        });
        if (Build.VERSION.SDK_INT >= 21) {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);
            getWindow().clearFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
            getWindow().setStatusBarColor(Color.TRANSPARENT);
            getWindow().setNavigationBarColor(Color.TRANSPARENT);
            getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
            );
        }
        if (Build.VERSION.SDK_INT >= 23) {
            try {
                android.view.Display disp = getWindowManager().getDefaultDisplay();
                android.view.Display.Mode cur = disp.getMode();
                android.view.Display.Mode best = cur;
                for (android.view.Display.Mode m : disp.getSupportedModes()) {
                    if (m.getPhysicalWidth() == cur.getPhysicalWidth()
                            && m.getPhysicalHeight() == cur.getPhysicalHeight()
                            && m.getRefreshRate() > best.getRefreshRate()) {
                        best = m;
                    }
                }
                if (best.getModeId() != cur.getModeId()) {
                    WindowManager.LayoutParams lp = getWindow().getAttributes();
                    lp.preferredDisplayModeId = best.getModeId();
                    getWindow().setAttributes(lp);
                }
            } catch (Throwable ignored) {}
        }
        if (Build.VERSION.SDK_INT >= 28) {
            getWindow().getAttributes().layoutInDisplayCutoutMode =
                    WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
        }

        web = new WebView(this);
        web.setBackgroundColor(Color.parseColor("#0b0f0d"));
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setGeolocationEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setCacheMode(WebSettings.LOAD_DEFAULT);
        s.setTextZoom(100);
        s.setSupportZoom(false);
        s.setBuiltInZoomControls(false);
        if (Build.VERSION.SDK_INT >= 21) s.setMixedContentMode(WebSettings.MIXED_CONTENT_COMPATIBILITY_MODE);

        initCrashLog();
        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public void onGeolocationPermissionsShowPrompt(String origin, GeolocationPermissions.Callback cb) {
                cb.invoke(origin, true, false);
            }
            @Override
            public boolean onConsoleMessage(android.webkit.ConsoleMessage m) {
                logTo("web.log", "[" + m.messageLevel() + "] " + m.message() + " @" + m.sourceId() + ":" + m.lineNumber());
                return true;
            }
        });
        web.setWebViewClient(new WebViewClient() {
            @Override
            public android.webkit.WebResourceResponse shouldInterceptRequest(WebView v, android.webkit.WebResourceRequest req) {
                android.net.Uri u = req.getUrl();
                if (u == null) return null;
                if (!"offline.fieldmap".equals(u.getHost())) {
                    // 已下载过的在线瓦片：直接读本地文件
                    String full = u.toString();
                    if (full.startsWith("http")) {
                        File cf = new File(tileDir(), sha1(full));
                        if (cf.exists() && cf.length() > 0) {
                            try {
                                cf.setLastModified(System.currentTimeMillis());
                                return new android.webkit.WebResourceResponse(mimeOf(full), null, 200, "OK",
                                        new java.util.HashMap<String, String>(), new java.io.FileInputStream(cf));
                            } catch (Throwable fe) { return null; }
                        }
                        if (isCacheableTileUrl(full)) {
                            byte[] fetched = fetchAndAutoCacheTile(full, cf);
                            if (fetched != null && fetched.length > 0) {
                                return new android.webkit.WebResourceResponse(mimeOf(full), null, 200, "OK",
                                        new java.util.HashMap<String, String>(), new java.io.ByteArrayInputStream(fetched));
                            }
                        }
                    }
                    return null;
                }
                try {
                    // https://offline.fieldmap/<pack>/<z>/<x>/<y>.png
                    String[] p = u.getPath().split("/");
                    String pack = p[1];
                    int z = Integer.parseInt(p[2]), x = Integer.parseInt(p[3]);
                    int y = Integer.parseInt(p[4].replaceAll("\\..*$", ""));
                    File f = new File(Mbtiles.dir(MainActivity.this), pack + ".mbtiles");
                    byte[] data = Mbtiles.tile(f, z, x, y);
                    if (data == null) return new android.webkit.WebResourceResponse("image/png", "utf-8", 404, "Not Found",
                            new java.util.HashMap<String, String>(), new java.io.ByteArrayInputStream(new byte[0]));
                    java.util.Map<String, String> h = new java.util.HashMap<>();
                    h.put("Cache-Control", "max-age=86400");
                    h.put("Access-Control-Allow-Origin", "*");
                    return new android.webkit.WebResourceResponse("image/png", null, 200, "OK", h,
                            new java.io.ByteArrayInputStream(data));
                } catch (Throwable t) { return null; }
            }
            @Override
            public void onPageFinished(WebView view, String url) {
                super.onPageFinished(view, url);
                pageReady = true;
                js("window.onNetChanged&&window.onNetChanged(" + queryOnline() + ")");
                if (!pendingImportUris.isEmpty()) {
                    final java.util.ArrayList<Uri> batch = new java.util.ArrayList<>(pendingImportUris);
                    pendingImportUris.clear();
                    view.postDelayed(new Runnable() {
                        public void run() { importUrisAsync(batch); }
                    }, 550);
                }
            }
        });
        web.addJavascriptInterface(new Bridge(), "N");
        setContentView(web);
        web.loadUrl("file:///android_asset/index.html");
        keepScreenAlive(true);
        registerNetMonitor();
        try {
            if (Build.VERSION.SDK_INT >= 24 && checkSelfPermission(android.Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED) {
                android.location.LocationManager lm = (android.location.LocationManager) getSystemService(Context.LOCATION_SERVICE);
                if (lm != null) {
                    gnssCallback = new android.location.GnssStatus.Callback() {
                        @Override public void onSatelliteStatusChanged(android.location.GnssStatus status) {
                            int used = 0, total = status.getSatelliteCount();
                            for (int i = 0; i < total; i++) if (status.usedInFix(i)) used++;
                            satCount = used > 0 ? used : total;
                        }
                    };
                    lm.registerGnssStatusCallback(gnssCallback, new Handler(Looper.getMainLooper()));
                }
            }
        } catch (Throwable ignored) {}
        handleIncomingIntent(getIntent());
    }

    android.net.ConnectivityManager.NetworkCallback netCallback = null;

    boolean queryOnline() {
        try {
            android.net.ConnectivityManager cm = (android.net.ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return false;
            android.net.Network[] all = cm.getAllNetworks();
            if (all == null || all.length == 0) return false;
            for (android.net.Network n : all) {
                android.net.NetworkCapabilities nc = cm.getNetworkCapabilities(n);
                if (nc == null) continue;
                boolean isPhysical = nc.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI)
                        || nc.hasTransport(android.net.NetworkCapabilities.TRANSPORT_CELLULAR)
                        || nc.hasTransport(android.net.NetworkCapabilities.TRANSPORT_ETHERNET);
                if (isPhysical && nc.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET)) {
                    return true;
                }
            }
            return false;
        } catch (Throwable t) {
            return false;
        }
    }

    void registerNetMonitor() {
        try {
            android.net.ConnectivityManager cm = (android.net.ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null || Build.VERSION.SDK_INT < 24) return;
            netCallback = new android.net.ConnectivityManager.NetworkCallback() {
                @Override public void onAvailable(android.net.Network n) {
                    js("window.onNetChanged&&window.onNetChanged(true)");
                }
                @Override public void onLost(android.net.Network n) {
                    js("window.onNetChanged&&window.onNetChanged(" + queryOnline() + ")");
                }
                @Override public void onCapabilitiesChanged(android.net.Network n, android.net.NetworkCapabilities nc) {
                    boolean ok = nc != null && nc.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET);
                    js("window.onNetChanged&&window.onNetChanged(" + ok + ")");
                }
            };
            cm.registerDefaultNetworkCallback(netCallback);
        } catch (Throwable ignored) {}
    }

    volatile boolean pageReady = false;
    final java.util.ArrayList<Uri> pendingImportUris = new java.util.ArrayList<>();

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleIncomingIntent(intent);
    }

    void handleIncomingIntent(Intent intent) {
        if (intent == null) return;
        String act = intent.getAction();
        java.util.ArrayList<Uri> list = new java.util.ArrayList<>();
        if (Intent.ACTION_VIEW.equals(act)) {
            if (intent.getData() != null) list.add(intent.getData());
        } else if (Intent.ACTION_SEND.equals(act)) {
            Uri u = intent.getParcelableExtra(Intent.EXTRA_STREAM);
            if (u != null) list.add(u);
        } else if (Intent.ACTION_SEND_MULTIPLE.equals(act)) {
            java.util.ArrayList<Uri> arr = intent.getParcelableArrayListExtra(Intent.EXTRA_STREAM);
            if (arr != null) list.addAll(arr);
        }
        if (list.isEmpty()) return;
        if (pageReady && web != null) {
            final java.util.ArrayList<Uri> batch = new java.util.ArrayList<>(list);
            web.postDelayed(new Runnable() {
                public void run() { importUrisAsync(batch); }
            }, 200);
        } else {
            pendingImportUris.addAll(list);
        }
    }

    // 日志先写内部目录，再定期复制到 下载/DSH-Go（MediaStore，宿主可直接读）
    int logCount = 0;
    void logTo(String file, String line) {
        try {
            File f = new File(getFilesDir(), file);
            if (f.exists() && f.length() > 300 * 1024) f.delete();
            FileOutputStream fo = new FileOutputStream(f, true);
            fo.write((new java.text.SimpleDateFormat("HH:mm:ss").format(new java.util.Date()) + " " + line + "\n").getBytes("UTF-8"));
            fo.close();
            if (++logCount % 8 == 0 || file.startsWith("crash")) publishLog(file, f);
        } catch (Exception ignored) {}
    }

    void publishLog(String name, File f) {
        if (Build.VERSION.SDK_INT < 29) return;
        try {
            if (f == null || !f.exists()) return;
            byte[] data = new byte[(int) f.length()];
            java.io.FileInputStream fi = new java.io.FileInputStream(f);
            fi.read(data); fi.close();
            String dn = "fm-" + name;
            android.net.Uri col = MediaStore.Downloads.EXTERNAL_CONTENT_URI;
            getContentResolver().delete(col, MediaStore.MediaColumns.DISPLAY_NAME + "=?", new String[]{dn});
            ContentValues v = new ContentValues();
            v.put(MediaStore.MediaColumns.DISPLAY_NAME, dn);
            v.put(MediaStore.MediaColumns.MIME_TYPE, "text/plain");
            v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/DSH-Go");
            android.net.Uri uri = getContentResolver().insert(col, v);
            OutputStream os = getContentResolver().openOutputStream(uri);
            os.write(data); os.close();
        } catch (Exception ignored) {}
    }

    void initCrashLog() {
        final Thread.UncaughtExceptionHandler def = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler(new Thread.UncaughtExceptionHandler() {
            public void uncaughtException(Thread t, Throwable e) {
                logTo("crash.log", "==== CRASH " + t.getName() + " ====\n" + android.util.Log.getStackTraceString(e));
                publishLog("crash.log", new File(getFilesDir(), "crash.log"));
                publishLog("web.log", new File(getFilesDir(), "web.log"));
                if (def != null) def.uncaughtException(t, e);
            }
        });
    }

    void keepScreenAlive(boolean on) {
        if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    void js(final String code) {
        runOnUiThread(new Runnable() {
            public void run() { if (web != null) web.evaluateJavascript(code, null); }
        });
    }

    void toast(final String m) {
        runOnUiThread(new Runnable() {
            public void run() { Toast.makeText(MainActivity.this, m, Toast.LENGTH_SHORT).show(); }
        });
    }

    boolean hasLocPerm() {
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    void askPerms() {
        if (Build.VERSION.SDK_INT < 23) return;
        java.util.ArrayList<String> need = new java.util.ArrayList<>();
        if (!hasLocPerm()) {
            need.add(Manifest.permission.ACCESS_FINE_LOCATION);
            need.add(Manifest.permission.ACCESS_COARSE_LOCATION);
        }
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) {
            need.add(Manifest.permission.POST_NOTIFICATIONS);
        }
        if (Build.VERSION.SDK_INT >= 31) {
            if (checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) != PackageManager.PERMISSION_GRANTED)
                need.add(Manifest.permission.BLUETOOTH_SCAN);
            if (checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED)
                need.add(Manifest.permission.BLUETOOTH_CONNECT);
        }
        if (checkSelfPermission(Manifest.permission.READ_PHONE_STATE) != PackageManager.PERMISSION_GRANTED) {
            need.add(Manifest.permission.READ_PHONE_STATE);
        }
        if (!need.isEmpty()) requestPermissions(need.toArray(new String[0]), REQ_PERM);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] perms, int[] res) {
        super.onRequestPermissionsResult(code, perms, res);
        boolean ok = hasLocPerm();
        js("window.onPerm(" + ok + ")");
    }

    // ---- 服务状态回调 ----
    @Override
    public void onFix(JSONObject p) {
        double la = p.optDouble("la", Double.NaN);
        if (!Double.isNaN(la)) { lastLat = la; lastLng = p.optDouble("lo"); }
        js("window.onFix&&window.onFix(" + p.toString() + ")");
    }

    @Override
    public void onState(String json) {
        js("window.onGpsState&&window.onGpsState(" + json + ")");
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (pageReady) js("window.onNetChanged&&window.onNetChanged(" + queryOnline() + ")");
        GpsService.listener = this;
    }

    @Override
    protected void onPause() {
        super.onPause();
        publishLog("web.log", new File(getFilesDir(), "web.log"));
        if (isFinishing()) GpsService.listener = null;
    }

    @Override
    protected void onActivityResult(int req, int res, Intent data) {
        super.onActivityResult(req, res, data);
        if (req == REQ_SAVE) {
            if (res == RESULT_OK && data != null && data.getData() != null && pendingSaveB64 != null) {
                try {
                    OutputStream os = getContentResolver().openOutputStream(data.getData());
                    os.write(Base64.decode(pendingSaveB64, Base64.DEFAULT));
                    os.close();
                    android.widget.Toast.makeText(this, "已保存：" + pendingSaveName, android.widget.Toast.LENGTH_SHORT).show();
                } catch (Exception e) { android.widget.Toast.makeText(this, "保存失败：" + e, android.widget.Toast.LENGTH_SHORT).show(); }
            }
            pendingSaveB64 = null;
            return;
        }
        if (req == REQ_CAMERA || req == REQ_GALLERY) {
            handlePhotoResult(req, res, data);
            return;
        }
        if (req == REQ_SHARE_PHOTO) {
            if (res == RESULT_OK && data != null) {
                final java.util.ArrayList<Uri> picked = new java.util.ArrayList<>();
                if (data.getClipData() != null) {
                    android.content.ClipData cd = data.getClipData();
                    for (int k = 0; k < cd.getItemCount(); k++) {
                        Uri u = cd.getItemAt(k).getUri();
                        if (u != null) picked.add(u);
                    }
                } else if (data.getData() != null) {
                    picked.add(data.getData());
                }
                if (!picked.isEmpty()) {
                    new Thread(new Runnable() { public void run() {
                        for (int idx = 0; idx < picked.size(); idx++) {
                            try {
                                Uri u = picked.get(idx);
                                int rotDeg = 0;
                                if (Build.VERSION.SDK_INT >= 24) {
                                    try {
                                        java.io.InputStream eis = getContentResolver().openInputStream(u);
                                        if (eis != null) {
                                            android.media.ExifInterface exif = new android.media.ExifInterface(eis);
                                            int ori = exif.getAttributeInt(android.media.ExifInterface.TAG_ORIENTATION, android.media.ExifInterface.ORIENTATION_NORMAL);
                                            if (ori == android.media.ExifInterface.ORIENTATION_ROTATE_90) rotDeg = 90;
                                            else if (ori == android.media.ExifInterface.ORIENTATION_ROTATE_180) rotDeg = 180;
                                            else if (ori == android.media.ExifInterface.ORIENTATION_ROTATE_270) rotDeg = 270;
                                            eis.close();
                                        }
                                    } catch (Throwable ignored) {}
                                }
                                java.io.InputStream is = getContentResolver().openInputStream(u);
                                android.graphics.Bitmap bmp = android.graphics.BitmapFactory.decodeStream(is);
                                if (bmp != null && rotDeg != 0) {
                                    android.graphics.Matrix mx = new android.graphics.Matrix();
                                    mx.postRotate(rotDeg);
                                    android.graphics.Bitmap rotBmp = android.graphics.Bitmap.createBitmap(bmp, 0, 0, bmp.getWidth(), bmp.getHeight(), mx, true);
                                    if (rotBmp != bmp) { bmp.recycle(); bmp = rotBmp; }
                                }
                                if (is != null) is.close();
                                if (bmp != null) {
                                    int mw = 1600, w = bmp.getWidth(), h = bmp.getHeight();
                                    if (w > mw || h > mw) {
                                        float sc = Math.min((float) mw / w, (float) mw / h);
                                        android.graphics.Bitmap scaled = android.graphics.Bitmap.createScaledBitmap(bmp, Math.round(w * sc), Math.round(h * sc), true);
                                        bmp.recycle();
                                        bmp = scaled;
                                    }
                                    java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
                                    bmp.compress(android.graphics.Bitmap.CompressFormat.JPEG, 88, bos);
                                    bmp.recycle();
                                    final String b64 = Base64.encodeToString(bos.toByteArray(), Base64.NO_WRAP);
                                    runOnUiThread(new Runnable() { public void run() {
                                        if (web != null) web.evaluateJavascript("window.__onSharePhoto && window.__onSharePhoto('data:image/jpeg;base64," + b64 + "')", null);
                                    }});
                                }
                            } catch (Exception ignored) {}
                        }
                    }}).start();
                }
            }
            return;
        }
        if (req != REQ_FILE) return;
        if (res != RESULT_OK || data == null) {
            js("window.onFilePicked&&window.onFilePicked(null,null,null)"); return;
        }
        java.util.ArrayList<Uri> uris = new java.util.ArrayList<>();
        if (data.getClipData() != null) {
            android.content.ClipData cd = data.getClipData();
            for (int k = 0; k < cd.getItemCount(); k++) {
                Uri u = cd.getItemAt(k).getUri();
                if (u != null) uris.add(u);
            }
        } else if (data.getData() != null) {
            uris.add(data.getData());
        }
        if (uris.isEmpty()) {
            js("window.onFilePicked&&window.onFilePicked(null,null,null)"); return;
        }
        importUrisAsync(uris);
    }

    void importUrisAsync(final java.util.List<Uri> uris) {
        if (uris == null || uris.isEmpty()) return;
        new Thread(new Runnable() {
            public void run() {
                final boolean batch = uris.size() > 1;
                if (batch) js("window.onBatchStart&&window.onBatchStart(" + uris.size() + ")");
                for (int idx = 0; idx < uris.size(); idx++) {
                    importSingleUriSync(uris.get(idx), batch);
                }
                if (batch) js("window.onBatchEnd&&window.onBatchEnd()");
            }
        }).start();
    }

    void importSingleUriSync(final Uri uri, final boolean inBatch) {
        if (uri == null) return;
        {
            {
                try {
                    String name = null;
                    try {
                        android.database.Cursor c = getContentResolver().query(uri, null, null, null, null);
                        if (c != null) {
                            int i = c.getColumnIndex(android.provider.OpenableColumns.DISPLAY_NAME);
                            if (c.moveToFirst() && i >= 0) name = c.getString(i);
                            c.close();
                        }
                    } catch (Exception ignored) {}
                    if (name == null || name.trim().isEmpty()) {
                        String seg = uri.getLastPathSegment();
                        if (seg != null && seg.contains("/")) seg = seg.substring(seg.lastIndexOf('/') + 1);
                        name = (seg != null && !seg.trim().isEmpty()) ? seg : "import.gpx";
                    }
                    String low = name.toLowerCase(java.util.Locale.ROOT);
                    boolean isZipMagic = false;
                    if (!low.endsWith(".kmz") && !low.endsWith(".mbtiles")) {
                        try {
                            InputStream probe = getContentResolver().openInputStream(uri);
                            if (probe != null) {
                                byte[] hdr = new byte[4];
                                int nr = probe.read(hdr);
                                probe.close();
                                if (nr >= 4 && hdr[0] == 0x50 && hdr[1] == 0x4B && hdr[2] == 0x03 && hdr[3] == 0x04) {
                                    isZipMagic = true;
                                }
                            }
                        } catch (Throwable ignored) {}
                    }
                    if (low.endsWith(".kmz") || isZipMagic) {
                        js("window.onKmzProgress&&window.onKmzProgress()");
                        InputStream kin = getContentResolver().openInputStream(uri);
                        if (kin == null) { js("window.onFilePicked&&window.onFilePicked(null,null,'OPEN_FAILED')"); return; }
                        JSONObject kmz = unzipKmzStream(kin);
                        try { kin.close(); } catch (Throwable ignored) {}
                        if (kmz == null || !kmz.has("kml")) {
                            js("window.onFilePicked&&window.onFilePicked(null,null,'KMZ_NO_KML')");
                            return;
                        }
                        String kmlB64 = kmz.optString("kml", "");
                        pendingKmzImagesJson = kmz.optJSONObject("images") != null ? kmz.optJSONObject("images").toString() : "{}";
                        String outName = low.endsWith(".kmz") ? (name.substring(0, name.length() - 4) + ".kml") : (name + ".kml");
                        js("window.onKmzReady?window.onKmzReady('" + kmlB64 + "'," + JSONObject.quote(outName) + "):window.onFilePicked&&window.onFilePicked('" + kmlB64 + "'," + JSONObject.quote(outName) + ")");
                        return;
                    }
                    InputStream in = getContentResolver().openInputStream(uri);
                    if (in == null) { js("window.onFilePicked&&window.onFilePicked(null,null,'OPEN_FAILED')"); return; }
                    ByteArrayOutputStream bo = new ByteArrayOutputStream();
                    byte[] buf = new byte[65536];
                    int n, total = 0; final int LIMIT = 60 * 1024 * 1024;
                    while ((n = in.read(buf)) > 0) {
                        total += n;
                        if (total > LIMIT) { in.close(); js("window.onFilePicked&&window.onFilePicked(null,null,'TOO_BIG')"); return; }
                        bo.write(buf, 0, n);
                    }
                    in.close();
                    byte[] raw = bo.toByteArray();
                    if (low.endsWith(".hgt")) {
                        File dst = new File(DemReader.dir(MainActivity.this), name.replaceAll("[^\\w.]", "_"));
                        FileOutputStream fo = new FileOutputStream(dst);
                        fo.write(raw); fo.close();
                        toast("已导入本地 DEM 高程文件：" + dst.getName());
                        js("window.onDemChanged&&window.onDemChanged()");
                        return;
                    }
                    if (low.endsWith(".mbtiles")) {
                        File dst = new File(Mbtiles.dir(MainActivity.this), name.replaceAll("[^\\w\\u4e00-\\u9fa5.]", "_"));
                        FileOutputStream fo = new FileOutputStream(dst);
                        fo.write(raw); fo.close();
                        js("window.onMbtiles&&window.onMbtiles(" + Mbtiles.list(MainActivity.this).toString() + ")");
                        js("window.toast&&window.toast('已导入离线包：" + name + "')");
                        return;
                    }
                    if (low.endsWith(".kmz")) {
                        JSONObject kmz = unzipKmzBundle(raw);
                        if (kmz == null || !kmz.has("kml")) {
                            js("window.onFilePicked&&window.onFilePicked(null,null,'KMZ_NO_KML')");
                            return;
                        }
                        String kmlB64 = kmz.optString("kml", "");
                        String imgsJson = kmz.optJSONObject("images") != null ? kmz.optJSONObject("images").toString() : "{}";
                        String outName = name.substring(0, name.length() - 4) + ".kml";
                        js("window.onKmzPicked?window.onKmzPicked('" + kmlB64 + "'," + JSONObject.quote(outName) + "," + JSONObject.quote(imgsJson) + "):window.onFilePicked&&window.onFilePicked('" + kmlB64 + "'," + JSONObject.quote(outName) + ")");
                        return;
                    }
                    String b64 = Base64.encodeToString(raw, Base64.NO_WRAP);
                    js("window.onFilePicked&&window.onFilePicked('" + b64 + "'," + JSONObject.quote(name) + ")");
                } catch (Exception e) {
                    js("window.onFilePicked&&window.onFilePicked(null,null," + JSONObject.quote(e.toString()) + ")");
                }
            }
        }
    }

    // ---- 照片 ----
    void handlePhotoResult(int req, int res, Intent data) {
        if (res != RESULT_OK) { js("window.onPhoto&&window.onPhoto(null)"); return; }
        android.net.Uri uri = null;
        if (req == REQ_CAMERA) uri = pendingPhotoUri;
        else if (data != null) uri = data.getData();
        if (uri == null) { js("window.onPhoto&&window.onPhoto(null)"); return; }
        try {
            byte[] raw = readAll(uri);
            if (raw == null || raw.length == 0) { js("window.onPhoto&&window.onPhoto(null)"); return; }
            File dir = new File(getFilesDir(), "photos");
            if (!dir.exists()) dir.mkdirs();
            String name = "p" + System.currentTimeMillis() + ".jpg";
            byte[] full = shrink(raw, 2400);
            FileOutputStream fo = new FileOutputStream(new File(dir, name));
            fo.write(full != null ? full : raw); fo.close();
            byte[] thumb = shrink(raw, 1000);
            String b64 = Base64.encodeToString(thumb != null ? thumb : raw, Base64.NO_WRAP);
            JSONObject o = new JSONObject();
            o.put("file", name).put("thumb", b64).put("t", System.currentTimeMillis());
            if (!Double.isNaN(lastLat)) { o.put("la", lastLat).put("lo", lastLng); }
            js("window.onPhoto&&window.onPhoto(" + o.toString() + ")");
        } catch (Exception e) {
            logTo("web.log", "photo fail: " + e);
            js("window.onPhoto&&window.onPhoto(null)");
        }
    }

    byte[] readAll(android.net.Uri uri) throws Exception {
        InputStream in = getContentResolver().openInputStream(uri);
        ByteArrayOutputStream bo = new ByteArrayOutputStream();
        byte[] b = new byte[65536]; int n, total = 0;
        while ((n = in.read(b)) > 0) {
            total += n;
            if (total > 40 * 1024 * 1024) break;
            bo.write(b, 0, n);
        }
        in.close();
        return bo.toByteArray();
    }

    byte[] shrink(byte[] data, int maxSide) {
        try {
            android.graphics.BitmapFactory.Options o = new android.graphics.BitmapFactory.Options();
            o.inJustDecodeBounds = true;
            android.graphics.BitmapFactory.decodeByteArray(data, 0, data.length, o);
            if (o.outWidth <= 0) return null;
            int scale = 1;
            while (o.outWidth / scale > maxSide || o.outHeight / scale > maxSide) scale *= 2;
            android.graphics.BitmapFactory.Options o2 = new android.graphics.BitmapFactory.Options();
            o2.inSampleSize = scale;
            android.graphics.Bitmap bmp = android.graphics.BitmapFactory.decodeByteArray(data, 0, data.length, o2);
            if (bmp == null) return null;
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            bmp.compress(android.graphics.Bitmap.CompressFormat.JPEG, 82, bo);
            bmp.recycle();
            return bo.toByteArray();
        } catch (Throwable t) { return null; }
    }

    // ---- 瓦片缓存 ----
    File tileDir() {
        File d = new File(getFilesDir(), "tiles");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    static String sha1(String s) {
        try {
            java.security.MessageDigest md = java.security.MessageDigest.getInstance("SHA-1");
            byte[] b = md.digest(s.getBytes("UTF-8"));
            StringBuilder sb = new StringBuilder();
            for (byte x : b) sb.append(String.format("%02x", x));
            return sb.toString();
        } catch (Exception e) { return String.valueOf(s.hashCode()); }
    }

    static String mimeOf(String url) {
        String u = url.toLowerCase(java.util.Locale.ROOT);
        if (u.contains(".png")) return "image/png";
        if (u.contains(".webp")) return "image/webp";
        return "image/jpeg";
    }

    byte[] httpGet(String url) {
        try {
            java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
            c.setConnectTimeout(12000);
            c.setReadTimeout(15000);
            c.setRequestProperty("User-Agent", "Mozilla/5.0 (Linux; Android 13) FieldMap/1.0");
            c.setRequestProperty("Accept", "image/*");
            int code = c.getResponseCode();
            if (code != 200) { c.disconnect(); return null; }
            InputStream in = c.getInputStream();
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[16384]; int n;
            while ((n = in.read(buf)) > 0) bo.write(buf, 0, n);
            in.close(); c.disconnect();
            return bo.toByteArray();
        } catch (Exception e) { return null; }
    }

    void downloadTiles(final String json) {
        new Thread(new Runnable() {
            public void run() {
                int ok = 0, total = 0, done = 0;
                try {
                    org.json.JSONArray arr = new org.json.JSONArray(json);
                    total = arr.length();
                    for (int i = 0; i < total; i++) {
                        String u = arr.optString(i);
                        if (u == null || u.length() < 10) { done++; continue; }
                        File f = new File(tileDir(), sha1(u));
                        if (!f.exists() || f.length() == 0) {
                            byte[] b = httpGet(u);
                            if (b != null && b.length > 200) {
                                FileOutputStream fo = new FileOutputStream(f);
                                fo.write(b); fo.close(); ok++;
                            }
                        }
                        done++;
                        if (done % 10 == 0) js("window.onTileProgress&&window.onTileProgress(" + done + "," + total + ")");
                    }
                } catch (Throwable ignored) {}
                js("window.onTileDone&&window.onTileDone(" + ok + "," + total + ")");
            }
        }).start();
    }

    boolean isCacheableTileUrl(String u) {
        if (u == null) return false;
        String low = u.toLowerCase(java.util.Locale.ROOT);
        return low.contains("autonavi.com/appmaptile") || low.contains("arcgisonline.com/arcgis/rest/services")
            || low.contains("tianditu.gov.cn") || low.contains("tile.openstreetmap.org")
            || low.contains("tile.opentopomap.org") || low.contains("cyclosm.org") || low.contains("mt1.google.com/vt");
    }

    byte[] fetchAndAutoCacheTile(String urlStr, File cf) {
        try {
            java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(urlStr).openConnection();
            c.setConnectTimeout(6000); c.setReadTimeout(8000);
            c.setRequestProperty("User-Agent", "RidgeFieldMap/9.8");
            if (c.getResponseCode() != 200) { c.disconnect(); return null; }
            InputStream is = c.getInputStream();
            ByteArrayOutputStream bo = new ByteArrayOutputStream();
            byte[] buf = new byte[8192]; int n;
            while ((n = is.read(buf)) > 0) bo.write(buf, 0, n);
            is.close(); c.disconnect();
            byte[] data = bo.toByteArray();
            if (data.length > 0 && data.length < 2 * 1024 * 1024) {
                File tmp = new File(cf.getParentFile(), cf.getName() + ".tmp");
                FileOutputStream fo = new FileOutputStream(tmp);
                fo.write(data); fo.close();
                tmp.renameTo(cf);
                long now = System.currentTimeMillis();
                if (now - lastCachePruneMs > 60000L) {
                    lastCachePruneMs = now;
                    new Thread(new Runnable() { public void run() { pruneTileCacheIfNeeded(500L * 1024L * 1024L); } }).start();
                }
            }
            return data;
        } catch (Throwable t) { return null; }
    }

    void pruneTileCacheIfNeeded(long maxBytes) {
        try {
            File[] fs = tileDir().listFiles();
            if (fs == null || fs.length < 50) return;
            long sum = 0;
            for (File f : fs) sum += f.length();
            if (sum <= maxBytes) return;
            java.util.Arrays.sort(fs, new java.util.Comparator<File>() {
                public int compare(File a, File b) { return Long.compare(a.lastModified(), b.lastModified()); }
            });
            long target = (long)(maxBytes * 0.85);
            for (File f : fs) {
                if (sum <= target) break;
                sum -= f.length();
                f.delete();
            }
        } catch (Throwable ignored) {}
    }

    byte[] unzipFirstKml(byte[] zip) {
        try {
            java.util.zip.ZipInputStream zin = new java.util.zip.ZipInputStream(new java.io.ByteArrayInputStream(zip));
            java.util.zip.ZipEntry e;
            while ((e = zin.getNextEntry()) != null) {
                if (e.getName().toLowerCase(java.util.Locale.ROOT).endsWith(".kml")) {
                    ByteArrayOutputStream o = new ByteArrayOutputStream();
                    byte[] b = new byte[8192]; int n;
                    while ((n = zin.read(b)) > 0) o.write(b, 0, n);
                    zin.close();
                    return o.toByteArray();
                }
            }
            zin.close();
        } catch (Exception ignored) {}
        return null;
    }


    JSONObject unzipKmzBundle(byte[] zip) {
        if (zip == null) return null;
        return unzipKmzStream(new java.io.ByteArrayInputStream(zip));
    }

    JSONObject unzipKmzStream(InputStream rawIn) {
        if (rawIn == null) return null;
        try {
            JSONObject res = new JSONObject();
            JSONObject imgs = new JSONObject();
            java.util.zip.ZipInputStream zin = new java.util.zip.ZipInputStream(new java.io.BufferedInputStream(rawIn, 32768));
            java.util.zip.ZipEntry e;
            int imgCount = 0;
            byte[] buf = new byte[16384];
            while ((e = zin.getNextEntry()) != null) {
                if (e.isDirectory()) continue;
                String ename = e.getName();
                if (ename == null) continue;
                String norm = ename.replace('\\', '/');
                while (norm.startsWith("./")) norm = norm.substring(2);
                while (norm.startsWith("/")) norm = norm.substring(1);
                String low = norm.toLowerCase(java.util.Locale.ROOT);
                if (low.endsWith(".kml") && !res.has("kml")) {
                    ByteArrayOutputStream o = new ByteArrayOutputStream();
                    int n, tot = 0;
                    while ((n = zin.read(buf)) > 0) {
                        tot += n;
                        if (tot > 40 * 1024 * 1024) break;
                        o.write(buf, 0, n);
                    }
                    res.put("kml", Base64.encodeToString(o.toByteArray(), Base64.NO_WRAP));
                } else if (imgCount < 300 && (low.endsWith(".jpg") || low.endsWith(".jpeg") || low.endsWith(".png") || low.endsWith(".webp")
                        || low.startsWith("files/") || low.startsWith("images/") || low.startsWith("media/"))) {
                    ByteArrayOutputStream o = new ByteArrayOutputStream();
                    int n, tot = 0;
                    boolean tooLarge = false;
                    while ((n = zin.read(buf)) > 0) {
                        tot += n;
                        if (tot > 12 * 1024 * 1024) { tooLarge = true; break; }
                        o.write(buf, 0, n);
                    }
                    if (tooLarge || tot < 64) continue;
                    byte[] rawImg = o.toByteArray();
                    android.graphics.BitmapFactory.Options o1 = new android.graphics.BitmapFactory.Options();
                    o1.inJustDecodeBounds = true;
                    android.graphics.BitmapFactory.decodeByteArray(rawImg, 0, rawImg.length, o1);
                    if (o1.outWidth <= 0 || o1.outHeight <= 0) continue;
                    int sFull = 1;
                    while (o1.outWidth / sFull > 1280 || o1.outHeight / sFull > 1280) sFull *= 2;
                    android.graphics.BitmapFactory.Options oFull = new android.graphics.BitmapFactory.Options();
                    oFull.inSampleSize = sFull;
                    android.graphics.Bitmap bmp = android.graphics.BitmapFactory.decodeByteArray(rawImg, 0, rawImg.length, oFull);
                    if (bmp == null) continue;
                    ByteArrayOutputStream fullOut = new ByteArrayOutputStream();
                    bmp.compress(android.graphics.Bitmap.CompressFormat.JPEG, 82, fullOut);
                    String fullB64 = Base64.encodeToString(fullOut.toByteArray(), Base64.NO_WRAP);
                    int tw = bmp.getWidth(), th = bmp.getHeight();
                    String thumbB64 = fullB64;
                    if (tw > 160 || th > 160) {
                        float sc = Math.min(160f / tw, 160f / th);
                        android.graphics.Bitmap tb = android.graphics.Bitmap.createScaledBitmap(bmp, Math.max(1, Math.round(tw * sc)), Math.max(1, Math.round(th * sc)), true);
                        ByteArrayOutputStream thumbOut = new ByteArrayOutputStream();
                        tb.compress(android.graphics.Bitmap.CompressFormat.JPEG, 70, thumbOut);
                        thumbB64 = Base64.encodeToString(thumbOut.toByteArray(), Base64.NO_WRAP);
                        if (tb != bmp) tb.recycle();
                    }
                    bmp.recycle();
                    JSONObject item = new JSONObject();
                    item.put("thumb", thumbB64);
                    item.put("data", fullB64);
                    imgs.put(norm, item);
                    imgCount++;
                }
            }
            zin.close();
            res.put("images", imgs);
            return res;
        } catch (Throwable ignored) {}
        return null;
    }

    // ---- JS 桥 ----
    class Bridge {
        @JavascriptInterface public void openExternalNav(final String uriStr, final String fallbackUri) {
            runOnUiThread(new Runnable() { public void run() {
                try {
                    Intent i = new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(uriStr));
                    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                    startActivity(i);
                } catch (Throwable e1) {
                    if (fallbackUri != null && fallbackUri.length() > 0) {
                        try {
                            Intent i2 = new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(fallbackUri));
                            i2.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                            startActivity(i2);
                            return;
                        } catch (Throwable ignored) {}
                    }
                    toast("未安装对应的地图软件");
                }
            }});
        }
        @JavascriptInterface public void sos(final String phone, final String text) {
            runOnUiThread(new Runnable() { public void run() {
                try {
                    Intent i = new Intent(Intent.ACTION_SENDTO, android.net.Uri.parse("smsto:" + phone));
                    i.putExtra("sms_body", text);
                    startActivity(i);
                } catch (Exception e) { toast("打不开短信：" + e); }
            }});
        }
        @JavascriptInterface public String listSegments() {
            try {
                File d = new File(getFilesDir(), "segments");
                if (!d.exists()) d.mkdirs();
                File[] fs = d.listFiles();
                org.json.JSONArray arr = new org.json.JSONArray();
                if (fs != null) for (File f : fs) {
                    if (f.getName().endsWith(".rd5.part")) {
                        org.json.JSONObject o = new org.json.JSONObject();
                        o.put("name", f.getName().replace(".rd5.part", ""));
                        o.put("size", 0);
                        o.put("part", f.length());
                        arr.put(o);
                        continue;
                    }
                    if (f.getName().endsWith(".rd5")) {
                        org.json.JSONObject o = new org.json.JSONObject();
                        o.put("name", f.getName().replace(".rd5", ""));
                        o.put("size", f.length());
                        arr.put(o);
                    }
                }
                return arr.toString();
            } catch (Exception e) { return "[]"; }
        }

        @JavascriptInterface public void downloadSegment(final String name, final String url) {
            new Thread(new Runnable() { public void run() {
                File dir = new File(getFilesDir(), "segments");
                if (!dir.exists()) dir.mkdirs();
                File dst = new File(dir, name + ".rd5");
                File part = new File(dir, name + ".rd5.part");
                try {
                    long have = part.exists() ? part.length() : 0;
                    java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
                    c.setConnectTimeout(20000);
                    c.setReadTimeout(60000);
                    c.setRequestProperty("User-Agent", "Mozilla/5.0 FieldMap/1.0");
                    if (have > 0) c.setRequestProperty("Range", "bytes=" + have + "-");
                    int code = c.getResponseCode();
                    if (code != 200 && code != 206) {
                        js("window.onSegDone&&window.onSegDone(null,'服务器返回 " + code + "')");
                        return;
                    }
                    long expect = c.getContentLengthLong();
                    if (code == 200) have = 0;                 // 服务器不支持续传，重头来
                    long total = (code == 206 && expect > 0) ? have + expect : expect;
                    java.io.InputStream in = c.getInputStream();
                    FileOutputStream fo = new FileOutputStream(part, code == 206);
                    byte[] buf = new byte[65536];
                    int n; long got = have; long lastPush = 0;
                    while ((n = in.read(buf)) > 0) {
                        fo.write(buf, 0, n);
                        got += n;
                        if (got - lastPush > 1048576) {
                            lastPush = got;
                            int pct = total > 0 ? (int) (got * 100 / total) : -1;
                            js("window.onSegProgress&&window.onSegProgress(" + got + "," + total + "," + pct + ")");
                        }
                    }
                    fo.close(); in.close(); c.disconnect();
                    if (total > 0 && got != total) {
                        js("window.onSegDone&&window.onSegDone(null,'下载不完整 " +
                           (got / 1048576) + "/" + (total / 1048576) + " MB，已保留进度，可继续下载')");
                        return;
                    }
                    if (dst.exists()) dst.delete();
                    if (!part.renameTo(dst)) {
                        js("window.onSegDone&&window.onSegDone(null,'保存失败')");
                        return;
                    }
                    js("window.onSegDone&&window.onSegDone('" + dst.getName() + "',null)");
                } catch (Exception e) {
                    long got = part.exists() ? part.length() : 0;
                    js("window.onSegDone&&window.onSegDone(null,'下载中断（已存 " +
                       (got / 1048576) + " MB，可重试续传）：" +
                       String.valueOf(e).replace("'", "").replace("\n", " ") + "')");
                }
            }}).start();
        }

        @JavascriptInterface public void speak(String text) {
            if (!ttsReady || tts == null || text == null || text.length() == 0) return;
            try {
                tts.speak(text, android.speech.tts.TextToSpeech.QUEUE_ADD, null, "fm" + System.currentTimeMillis());
            } catch (Throwable ignored) {}
        }
        @JavascriptInterface public void vibrate(int ms) {
            try {
                android.os.Vibrator v = (android.os.Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
                if (v == null || !v.hasVibrator()) return;
                int dur = Math.max(20, Math.min(1500, ms));
                if (Build.VERSION.SDK_INT >= 26) {
                    v.vibrate(android.os.VibrationEffect.createOneShot(dur, android.os.VibrationEffect.DEFAULT_AMPLITUDE));
                } else {
                    v.vibrate(dur);
                }
            } catch (Throwable ignored) {}
        }
        @JavascriptInterface public void vibratePattern(String csv) {
            try {
                android.os.Vibrator v = (android.os.Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
                if (v == null || !v.hasVibrator() || csv == null || csv.length() == 0) return;
                String[] parts = csv.split(",");
                long[] pat = new long[parts.length];
                for (int i = 0; i < parts.length; i++) {
                    pat[i] = Math.max(0L, Long.parseLong(parts[i].trim()));
                }
                if (Build.VERSION.SDK_INT >= 26) {
                    v.vibrate(android.os.VibrationEffect.createWaveform(pat, -1));
                } else {
                    v.vibrate(pat, -1);
                }
            } catch (Throwable ignored) {}
        }
        @JavascriptInterface public boolean isBatteryOptIgnored() {
            try {
                if (Build.VERSION.SDK_INT < 23) return true;
                android.os.PowerManager pm = (android.os.PowerManager) getSystemService(Context.POWER_SERVICE);
                return pm != null && pm.isIgnoringBatteryOptimizations(getPackageName());
            } catch (Throwable ignored) { return true; }
        }
        @JavascriptInterface public void requestIgnoreBatteryOpt() {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    if (Build.VERSION.SDK_INT >= 23) {
                        try {
                            Intent i = new Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                            i.setData(android.net.Uri.parse("package:" + getPackageName()));
                            startActivity(i);
                            return;
                        } catch (Throwable ignored) {}
                        try {
                            Intent i2 = new Intent(android.provider.Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS);
                            startActivity(i2);
                            return;
                        } catch (Throwable ignored) {}
                    }
                    try {
                        Intent i3 = new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                        i3.setData(android.net.Uri.parse("package:" + getPackageName()));
                        startActivity(i3);
                    } catch (Throwable ignored) {}
                }
            });
        }

        @JavascriptInterface public void hrScan() { hr.startScan(); }
        @JavascriptInterface public void hrStopScan() { hr.stopScan(); }
        @JavascriptInterface public void hrConnect(String addr) { hr.connect(addr); }
        @JavascriptInterface public void hrDisconnect() { hr.disconnect(); }
        @JavascriptInterface public String hrDevices() { return hr.devicesJson(); }

        @JavascriptInterface public String headSize(String url) {
            try {
                java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
                c.setRequestMethod("HEAD");
                c.setConnectTimeout(8000);
                c.setReadTimeout(8000);
                c.setRequestProperty("User-Agent", "Mozilla/5.0 FieldMap/1.0");
                long n = c.getContentLengthLong();
                c.disconnect();
                return String.valueOf(n);
            } catch (Exception e) { return "-1"; }
        }

        @JavascriptInterface public void delSegment(String name) {
            try {
                File d = new File(getFilesDir(), "segments");
                File f = new File(d, name + ".rd5");
                if (f.exists()) f.delete();
                File part = new File(d, name + ".rd5.part");
                if (part.exists()) part.delete();
            } catch (Throwable ignored) {}
        }

        @JavascriptInterface public void calcRoute(final double lat1, final double lon1,
                                                   final double lat2, final double lon2,
                                                   final String profile) {
            new Thread(new Runnable() { public void run() {
                try {
                    File seg = new File(getFilesDir(), "segments");
                    File pdir = new File(getFilesDir(), "profiles");
                    ensureProfiles(pdir);
                    File prof = new File(pdir, profile + ".brf");
                    if (!prof.exists()) prof = new File(pdir, "trekking.brf");
                    String json = Router.route(seg, prof.getAbsolutePath(), lat1, lon1, lat2, lon2, 30000);
                    js("window.onRoute&&window.onRoute(" + json + ")");
                } catch (Throwable e) {
                    js("window.onRoute&&window.onRoute({ok:false,error:'" + String.valueOf(e).replace("'", "") + "'})");
                }
            }}).start();
        }

        void copyAsset(String asset, File dst) throws Exception {
            android.content.res.AssetManager am = getAssets();
            InputStream in = am.open(asset);
            FileOutputStream fo = new FileOutputStream(dst);
            byte[] buf = new byte[8192]; int n;
            while ((n = in.read(buf)) > 0) fo.write(buf, 0, n);
            fo.close(); in.close();
        }

        void ensureProfiles(File dir) throws Exception {
            if (!dir.exists()) dir.mkdirs();
            File lk = new File(dir, "lookups.dat");
            if (!lk.exists() || lk.length() < 1000) copyAsset("profiles/lookups.dat", lk);
            String[] names = {"trekking", "hiking-mountain", "mtb", "fastbike"};
            for (String n : names) {
                File f = new File(dir, n + ".brf");
                if (!f.exists() || f.length() < 100) copyAsset("profiles/" + n + ".brf", f);
            }
        }

        File copyProfile(String name) throws Exception {
            File dir = new File(getFilesDir(), "profiles");
            if (!dir.exists()) dir.mkdirs();
            File lk = new File(dir, "lookups.dat");
            if (!lk.exists() || lk.length() < 1000) copyAsset("profiles/lookups.dat", lk);
            File dst = new File(dir, name + ".brf");
            if (!dst.exists() || dst.length() < 100) copyAsset("profiles/" + name + ".brf", dst);
            return dst;
        }

        @JavascriptInterface public void copy(String text) {
            try {
                android.content.ClipboardManager cm = (android.content.ClipboardManager)
                        getSystemService(Context.CLIPBOARD_SERVICE);
                cm.setPrimaryClip(android.content.ClipData.newPlainText("fieldmap", text));
                toast("已复制");
            } catch (Exception e) { toast("复制失败"); }
        }
        @JavascriptInterface public void toast(String m) {
            final String msg = m;
            runOnUiThread(new Runnable() { public void run() { Toast.makeText(MainActivity.this, msg, Toast.LENGTH_SHORT).show(); } });
        }
        @JavascriptInterface public void keepAwake(final boolean on) {
            runOnUiThread(new Runnable() { public void run() { keepScreenAlive(on); } });
        }
        @JavascriptInterface public boolean hasPermission() { return hasLocPerm(); }
        @JavascriptInterface public void askPermission() { runOnUiThread(new Runnable() { public void run() { askPerms(); } }); }

        @JavascriptInterface public void startTrack() {
            runOnUiThread(new Runnable() { public void run() {
                if (!hasLocPerm()) { askPerms(); js("window.onNeedPerm&&window.onNeedPerm()"); return; }
                GpsService.listener = MainActivity.this;
                Intent it = new Intent(MainActivity.this, GpsService.class);
                it.setAction("start_record");
                startService(it);
                js("window.onTrackStarted&&window.onTrackStarted()");
            }});
        }
        @JavascriptInterface public void locateOnce() {
            runOnUiThread(new Runnable() { public void run() {
                if (!hasLocPerm()) { askPerms(); return; }
                GpsService.listener = MainActivity.this;
                if (GpsService.get() == null) startService(new Intent(MainActivity.this, GpsService.class));
            }});
        }
        @JavascriptInterface public void pauseTrack() { if (GpsService.get() != null) GpsService.get().pause(); }
        @JavascriptInterface public void resumeTrack() { if (GpsService.get() != null) GpsService.get().resume(); }
        @JavascriptInterface public String stopTrack() {
            GpsService s = GpsService.get();
            String out = s == null ? "null" : s.finish();
            runOnUiThread(new Runnable() { public void run() { GpsService.listener = MainActivity.this; } });
            return out;
        }
        @JavascriptInterface public String sync(long since) {
            GpsService s = GpsService.get();
            return s == null ? "{\"points\":[],\"recording\":false}" : s.sync(since);
        }
        @JavascriptInterface public boolean isRecording() {
            GpsService s = GpsService.get();
            return s != null && s.recording;
        }
        @JavascriptInterface public void pickFile() {
            runOnUiThread(new Runnable() { public void run() {
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                i.setType("*/*");
                try { startActivityForResult(i, REQ_FILE); }
                catch (Exception e) { toast("没有可用的文件选择器"); }
            }});
        }
        String saveImageToGallery(String name, byte[] data) {
            try {
                boolean isJpg = name != null && (name.toLowerCase(java.util.Locale.US).endsWith(".jpg") || name.toLowerCase(java.util.Locale.US).endsWith(".jpeg"));
                ContentValues v = new ContentValues();
                v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                v.put(MediaStore.MediaColumns.MIME_TYPE, isJpg ? "image/jpeg" : "image/png");
                if (Build.VERSION.SDK_INT >= 29)
                    v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_PICTURES + "/山脊");
                android.net.Uri uri = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
                if (uri == null) return null;
                OutputStream os = getContentResolver().openOutputStream(uri);
                os.write(data); os.close();
                return uri.toString();
            } catch (Exception e) { logTo("web.log", "saveImage fail " + e); return null; }
        }

        @JavascriptInterface public boolean copyImage(String name, String base64) {
            try {
                byte[] data = Base64.decode(base64, Base64.DEFAULT);
                String uriStr = saveImageToGallery(name, data);
                if (uriStr == null) return false;
                final android.net.Uri uri = android.net.Uri.parse(uriStr);
                runOnUiThread(new Runnable() { public void run() {
                    try {
                        android.content.ClipboardManager cm = (android.content.ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
                        cm.setPrimaryClip(android.content.ClipData.newUri(getContentResolver(), "山脊透明贴纸", uri));
                        toast("透明 PNG 贴纸已复制到剪贴板");
                    } catch (Throwable e) {
                        toast("已保存到相册（系统限制剪贴板写入）");
                    }
                }});
                return true;
            } catch (Throwable e) {
                toast("复制贴纸失败");
                return false;
            }
        }
        @JavascriptInterface public boolean saveImage(final String name, final String base64) {
            new Thread(new Runnable() { public void run() {
                try {
                    String uri = saveImageToGallery(name, Base64.decode(base64, Base64.DEFAULT));
                    if (uri == null) { toast("保存失败"); return; }
                    toast("已保存到相册/山脊");
                } catch (Exception e) { toast("保存失败：" + e); }
            }}).start();
            return true;
        }

        @JavascriptInterface public void shareTextFile(final String name, final String mime, final String content) {
            runOnUiThread(new Runnable() { public void run() {
                try {
                    byte[] data = content.getBytes("UTF-8");
                    android.net.Uri uri = null;
                    if (Build.VERSION.SDK_INT >= 29) {
                        ContentValues v = new ContentValues();
                        v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                        v.put(MediaStore.MediaColumns.MIME_TYPE, mime != null && !mime.isEmpty() ? mime : "application/octet-stream");
                        v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/山脊");
                        uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                        if (uri != null) {
                            try (OutputStream os = getContentResolver().openOutputStream(uri)) {
                                if (os != null) os.write(data);
                            }
                        }
                    }
                    if (uri == null) { toast("生成分享文件失败"); return; }
                    Intent send = new Intent(Intent.ACTION_SEND);
                    send.setType(mime != null && !mime.isEmpty() ? mime : "*/*");
                    send.putExtra(Intent.EXTRA_STREAM, uri);
                    send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                    startActivity(Intent.createChooser(send, "发送轨迹文件到…"));
                } catch (Exception e) {
                    toast("分享失败：" + e.getMessage());
                }
            }});
        }

        @JavascriptInterface public void fetchTileAsync(final String reqId, final String url) {
            new Thread(new Runnable() { public void run() {
                final String dataUri = fetchTileDataUri(url);
                runOnUiThread(new Runnable() { public void run() {
                    if (web != null) {
                        String safeId = reqId.replace("'", "");
                        String safeUri = dataUri == null ? "" : dataUri.replace("'", "");
                        web.evaluateJavascript("window.__onTileUri && window.__onTileUri('" + safeId + "','" + safeUri + "')", null);
                    }
                }});
            }}).start();
        }

        @JavascriptInterface public String fetchTileDataUri(final String url) {
            try {
                java.io.InputStream is = null;
                java.net.HttpURLConnection c = (java.net.HttpURLConnection) new java.net.URL(url).openConnection();
                c.setConnectTimeout(5000);
                c.setReadTimeout(6000);
                c.setRequestProperty("User-Agent", "Mozilla/5.0 RidgeMap/9.7");
                if (c.getResponseCode() == 200) {
                    is = c.getInputStream();
                    java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
                    byte[] buf = new byte[8192];
                    int n;
                    while ((n = is.read(buf)) > 0) bos.write(buf, 0, n);
                    is.close();
                    c.disconnect();
                    byte[] bytes = bos.toByteArray();
                    if (bytes.length > 0) {
                        String ct = (bytes.length > 3 && bytes[0] == (byte)0xFF && bytes[1] == (byte)0xD8) ? "image/jpeg" : "image/png";
                        return "data:" + ct + ";base64," + Base64.encodeToString(bytes, Base64.NO_WRAP);
                    }
                } else {
                    c.disconnect();
                }
            } catch (Exception ignored) {}
            return "";
        }

        @JavascriptInterface public void shareImage(final String name, final String base64) {
            new Thread(new Runnable() { public void run() {
                try {
                    final boolean isJpg = name != null && (name.toLowerCase(java.util.Locale.US).endsWith(".jpg") || name.toLowerCase(java.util.Locale.US).endsWith(".jpeg"));
                    final String uriStr = saveImageToGallery(name, Base64.decode(base64, Base64.DEFAULT));
                    if (uriStr == null) { toast("生成图片失败"); return; }
                    runOnUiThread(new Runnable() { public void run() {
                        try {
                            Intent send = new Intent(Intent.ACTION_SEND);
                            send.setType(isJpg ? "image/jpeg" : "image/png");
                            send.putExtra(Intent.EXTRA_STREAM, android.net.Uri.parse(uriStr));
                            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
                            startActivity(Intent.createChooser(send, "分享这条轨迹"));
                        } catch (Exception e) { toast("没有可用的分享目标：" + e); }
                    }});
                } catch (Exception e) { toast("生成图片失败：" + e); }
            }}).start();
        }

        @JavascriptInterface public String savePhotoFile(String name, String base64) {
            try {
                File dir = new File(getFilesDir(), "photos");
                if (!dir.exists()) dir.mkdirs();
                byte[] data = Base64.decode(base64, Base64.DEFAULT);
                File f = new File(dir, name);
                FileOutputStream fo = new FileOutputStream(f);
                fo.write(data); fo.close();
                return name;
            } catch (Exception e) { logTo("web.log", "savePhotoFile " + e); return null; }
        }

        @JavascriptInterface public String getPhoto(String name) {
            try {
                File f = new File(new File(getFilesDir(), "photos"), name);
                if (!f.exists()) return null;
                byte[] data = new byte[(int) f.length()];
                java.io.FileInputStream fi = new java.io.FileInputStream(f);
                fi.read(data); fi.close();
                return Base64.encodeToString(data, Base64.NO_WRAP);
            } catch (Exception e) { return null; }
        }
        @JavascriptInterface public void deleteTiles(String json) {
            new Thread(new Runnable() { public void run() {
                try {
                    org.json.JSONArray arr = new org.json.JSONArray(json);
                    for (int i = 0; i < arr.length(); i++) {
                        File f = new File(tileDir(), sha1(arr.optString(i)));
                        if (f.exists()) f.delete();
                    }
                } catch (Throwable ignored) {}
                js("window.onTilesDeleted&&window.onTilesDeleted()");
            }}).start();
        }
        @JavascriptInterface public void downloadTiles(String json) { MainActivity.this.downloadTiles(json); }
        @JavascriptInterface public boolean isOnline() { return MainActivity.this.queryOnline(); }
        @JavascriptInterface public String tileCacheInfo() {
            long n = 0, bytes = 0;
            File[] fs = tileDir().listFiles();
            if (fs != null) for (File f : fs) { n++; bytes += f.length(); }
            return "{\"count\":" + n + ",\"bytes\":" + bytes + "}";
        }
        @JavascriptInterface public void clearTileCache() {
            File[] fs = tileDir().listFiles();
            if (fs != null) for (File f : fs) f.delete();
            js("window.onTileCacheCleared&&window.onTileCacheCleared()");
        }
        @JavascriptInterface public String listMbtiles() {
            return Mbtiles.list(MainActivity.this).toString();
        }
        @JavascriptInterface public void removeMbtiles(String id) {
            try {
                File f = new File(Mbtiles.dir(MainActivity.this), id + ".mbtiles");
                if (f.exists()) f.delete();
            } catch (Throwable ignored) {}
            js("window.onMbtiles&&window.onMbtiles(" + Mbtiles.list(MainActivity.this).toString() + ")");
        }
        @JavascriptInterface public void takePhoto() {
            runOnUiThread(new Runnable() { public void run() {
                try {
                    String dn = "fm_" + System.currentTimeMillis() + ".jpg";
                    ContentValues v = new ContentValues();
                    v.put(MediaStore.MediaColumns.DISPLAY_NAME, dn);
                    v.put(MediaStore.MediaColumns.MIME_TYPE, "image/jpeg");
                    if (Build.VERSION.SDK_INT >= 29)
                        v.put(MediaStore.MediaColumns.RELATIVE_PATH, "Pictures/山脊");
                    pendingPhotoUri = getContentResolver().insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
                    Intent i = new Intent(MediaStore.ACTION_IMAGE_CAPTURE);
                    i.putExtra(MediaStore.EXTRA_OUTPUT, pendingPhotoUri);
                    startActivityForResult(i, REQ_CAMERA);
                } catch (Exception e) {
                    toast("打不开相机：" + e);
                    js("window.onPhoto&&window.onPhoto(null)");
                }
            }});
        }
        @JavascriptInterface public void pickSharePhoto() {
            runOnUiThread(new Runnable() { public void run() {
                try {
                    Intent i;
                    if (Build.VERSION.SDK_INT >= 33) {
                        i = new Intent("android.provider.action.PICK_IMAGES");
                        i.putExtra("android.provider.extra.PICK_IMAGES_MAX", 9);
                    } else {
                        i = new Intent(Intent.ACTION_PICK, MediaStore.Images.Media.EXTERNAL_CONTENT_URI);
                        i.setType("image/*");
                        i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                    }
                    startActivityForResult(i, REQ_SHARE_PHOTO);
                } catch (Exception e) {
                    try {
                        Intent fb = new Intent(Intent.ACTION_PICK, MediaStore.Images.Media.EXTERNAL_CONTENT_URI);
                        fb.setType("image/*");
                        fb.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                        startActivityForResult(fb, REQ_SHARE_PHOTO);
                    } catch (Exception e2) {
                        toast("无法打开手机图库");
                    }
                }
            }});
        }
        @JavascriptInterface public void copyImageToClipboard(final String name, final String base64) {
            runOnUiThread(new Runnable() { public void run() {
                try {
                    String uriStr = saveImageToGallery(name, Base64.decode(base64, Base64.DEFAULT));
                    if (uriStr == null) { toast("复制失败"); return; }
                    android.content.ClipboardManager cm = (android.content.ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
                    if (cm != null) {
                        android.content.ClipData clip = android.content.ClipData.newUri(getContentResolver(), "山脊贴纸", android.net.Uri.parse(uriStr));
                        cm.setPrimaryClip(clip);
                        toast("已复制到剪贴板，可直接粘贴");
                    }
                } catch (Exception e) {
                    toast("复制失败：" + e.getMessage());
                }
            }});
        }
        @JavascriptInterface public void pickPhoto() {
            runOnUiThread(new Runnable() { public void run() {
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("image/*");
                startActivityForResult(i, REQ_GALLERY);
            }});
        }
        @JavascriptInterface public void saveAs(String name, String mime, String base64) {
            pendingSaveName = name; pendingSaveMime = mime; pendingSaveB64 = base64;
            runOnUiThread(new Runnable() { public void run() {
                try {
                    Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
                    i.addCategory(Intent.CATEGORY_OPENABLE);
                    i.setType(mime == null ? "application/octet-stream" : mime);
                    i.putExtra(Intent.EXTRA_TITLE, name);
                    startActivityForResult(i, REQ_SAVE);
                } catch (Exception e) { toast("没有可用的保存界面"); }
            }});
        }

        @JavascriptInterface public boolean saveFile(String name, String mime, String base64) {
            try {
                byte[] data = Base64.decode(base64, Base64.DEFAULT);
                if (Build.VERSION.SDK_INT >= 29) {
                    ContentValues v = new ContentValues();
                    v.put(MediaStore.MediaColumns.DISPLAY_NAME, name);
                    v.put(MediaStore.MediaColumns.MIME_TYPE, mime);
                    v.put(MediaStore.MediaColumns.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS + "/DSH-Go");
                    Uri uri = getContentResolver().insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
                    OutputStream os = getContentResolver().openOutputStream(uri);
                    os.write(data); os.close();
                } else {
                    File dir = new File(Environment.getExternalStoragePublicDirectory(
                            Environment.DIRECTORY_DOWNLOADS), "DSH-Go");
                    dir.mkdirs();
                    FileOutputStream fo = new FileOutputStream(new File(dir, name));
                    fo.write(data); fo.close();
                }
                toast("已保存到 下载/DSH-Go/" + name);
                return true;
            } catch (Exception e) {
                toast("保存失败：" + e);
                return false;
            }
        }
        @JavascriptInterface public String demQuery(double lat, double lon) {
            Double alt = DemReader.getElevation(MainActivity.this, lat, lon);
            if (alt == null) return "";
            Double slope = DemReader.getSlopeDegrees(MainActivity.this, lat, lon);
            if (slope == null) {
                return String.format(java.util.Locale.US, "{\"alt\":%.1f}", alt);
            }
            return String.format(java.util.Locale.US, "{\"alt\":%.1f,\"slope\":%.1f}", alt, slope);
        }
        @JavascriptInterface public int demCount() {
            return DemReader.countFiles(MainActivity.this);
        }
        @JavascriptInterface public void downloadDemTiles(final String tilesJson) {
            new Thread(new Runnable() {
                public void run() {
                    int ok = 0, skip = 0, fail = 0;
                    try {
                        org.json.JSONArray arr = new org.json.JSONArray(tilesJson);
                        File dir = DemReader.dir(MainActivity.this);
                        for (int i = 0; i < arr.length(); i++) {
                            String tile = arr.optString(i, "").trim().toUpperCase(java.util.Locale.US);
                            if (tile.length() != 7) continue;
                            File dst = new File(dir, tile + ".hgt");
                            if (dst.exists() && dst.length() > 1000000) { skip++; continue; }
                            String nsDir = tile.substring(0, 3);
                            String u = "https://s3.amazonaws.com/elevation-tiles-prod/skadi/" + nsDir + "/" + tile + ".hgt.gz";
                            java.net.HttpURLConnection conn = null;
                            File tmp = new File(dir, tile + ".hgt.tmp");
                            try {
                                conn = (java.net.HttpURLConnection) new java.net.URL(u).openConnection();
                                conn.setConnectTimeout(10000);
                                conn.setReadTimeout(25000);
                                conn.setInstanceFollowRedirects(true);
                                if (conn.getResponseCode() == 200) {
                                    java.util.zip.GZIPInputStream gis = new java.util.zip.GZIPInputStream(new java.io.BufferedInputStream(conn.getInputStream(), 32768));
                                    FileOutputStream fos = new FileOutputStream(tmp);
                                    byte[] buf = new byte[32768];
                                    int n;
                                    while ((n = gis.read(buf)) > 0) fos.write(buf, 0, n);
                                    fos.close();
                                    gis.close();
                                    if (tmp.length() > 1000000) {
                                        if (dst.exists()) dst.delete();
                                        tmp.renameTo(dst);
                                        ok++;
                                    } else {
                                        tmp.delete();
                                        fail++;
                                    }
                                } else {
                                    fail++;
                                }
                            } catch (Throwable ignored) {
                                try { if (tmp.exists()) tmp.delete(); } catch (Throwable ig2) {}
                                fail++;
                            } finally {
                                if (conn != null) conn.disconnect();
                            }
                        }
                    } catch (Throwable ignored) {}
                    js("window.onDemDownloadDone&&window.onDemDownloadDone(" + ok + "," + skip + "," + fail + ")");
                }
            }).start();
        }
        @JavascriptInterface public void demClear() {
            DemReader.clearAll(MainActivity.this);
        }
        @JavascriptInterface public String demGrid(double minLat, double minLon, double maxLat, double maxLon, int rows, int cols) {
            try {
                if (rows < 4 || cols < 4 || rows > 120 || cols > 120) return "";
                if (DemReader.countFiles(MainActivity.this) <= 0) return "";
                StringBuilder sb = new StringBuilder(rows * cols * 6);
                int valid = 0, total = rows * cols;
                for (int r = 0; r < rows; r++) {
                    double lat = maxLat - (maxLat - minLat) * ((double) r / (rows - 1));
                    for (int c = 0; c < cols; c++) {
                        double lon = minLon + (maxLon - minLon) * ((double) c / (cols - 1));
                        Double alt = DemReader.getElevation(MainActivity.this, lat, lon);
                        if (r > 0 || c > 0) sb.append(',');
                        if (alt != null) {
                            sb.append(Math.round(alt * 10.0) / 10.0);
                            valid++;
                        }
                    }
                }
                return valid >= total / 4 ? sb.toString() : "";
            } catch (Throwable e) { return ""; }
        }
        @JavascriptInterface public int getStatusBarHeightDp() {
            try {
                int id = getResources().getIdentifier("status_bar_height", "dimen", "android");
                int px = id > 0 ? getResources().getDimensionPixelSize(id) : 0;
                float d = getResources().getDisplayMetrics().density;
                return d > 0 ? Math.round(px / d) : 28;
            } catch (Throwable e) { return 28; }
        }
        @JavascriptInterface public void setStatusBarLight(final boolean light) {
            runOnUiThread(new Runnable() { public void run() {
                try {
                    if (Build.VERSION.SDK_INT >= 30) {
                        android.view.WindowInsetsController ic = getWindow().getInsetsController();
                        if (ic != null) {
                            int mask = android.view.WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS;
                            ic.setSystemBarsAppearance(light ? mask : 0, mask);
                        }
                    } else if (Build.VERSION.SDK_INT >= 23) {
                        int flags = getWindow().getDecorView().getSystemUiVisibility();
                        if (light) flags |= View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                        else flags &= ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
                        getWindow().getDecorView().setSystemUiVisibility(flags);
                    }
                } catch (Throwable ignored) {}
            }});
        }
                @JavascriptInterface public String popBtPayload() {
            String s = pendingBtPayload;
            pendingBtPayload = "";
            return s != null ? s : "";
        }
        @JavascriptInterface public String btListDevices() {
            try {
                if (Build.VERSION.SDK_INT >= 31 && checkSelfPermission(android.Manifest.permission.BLUETOOTH_CONNECT) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
                    runOnUiThread(new Runnable() { public void run() {
                        try { requestPermissions(new String[]{android.Manifest.permission.BLUETOOTH_CONNECT, android.Manifest.permission.BLUETOOTH_SCAN, android.Manifest.permission.BLUETOOTH_ADVERTISE}, 912); } catch (Throwable ignored) {}
                    }});
                    return "{\"err\":\"NEED_PERM\"}";
                }
                android.bluetooth.BluetoothAdapter ba = android.bluetooth.BluetoothAdapter.getDefaultAdapter();
                if (ba == null) return "{\"err\":\"NO_BT\"}";
                if (!ba.isEnabled()) return "{\"err\":\"BT_OFF\"}";
                org.json.JSONArray arr = new org.json.JSONArray();
                java.util.Set<android.bluetooth.BluetoothDevice> bonded = ba.getBondedDevices();
                if (bonded != null) {
                    for (android.bluetooth.BluetoothDevice d : bonded) {
                        org.json.JSONObject o = new org.json.JSONObject();
                        o.put("name", d.getName() != null ? d.getName() : d.getAddress());
                        o.put("addr", d.getAddress());
                        arr.put(o);
                    }
                }
                return "{\"devices\":" + arr.toString() + "}";
            } catch (Throwable e) { return "{\"err\":" + JSONObject.quote(e.toString()) + "}"; }
        }
        @JavascriptInterface public void btSendPayload(final String addr, final String payload) {
            if (Build.VERSION.SDK_INT >= 31 && checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
                runOnUiThread(new Runnable() { public void run() {
                    try { requestPermissions(new String[]{Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_SCAN}, 912); } catch (Throwable ignored) {}
                }});
                js("window.onBtSendDone&&window.onBtSendDone(false,'缺少蓝牙连接权限，请先允许「附近设备」')");
                return;
            }
            new Thread(new Runnable() { public void run() {
                android.bluetooth.BluetoothSocket sock = null;
                try {
                    if (Build.VERSION.SDK_INT >= 31 && checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
                        js("window.onBtSendDone&&window.onBtSendDone(false,'缺少蓝牙连接权限')");
                        return;
                    }
                    android.bluetooth.BluetoothAdapter ba = android.bluetooth.BluetoothAdapter.getDefaultAdapter();
                    if (ba == null || !ba.isEnabled()) { js("window.onBtSendDone&&window.onBtSendDone(false,'请先开启蓝牙')"); return; }
                    android.bluetooth.BluetoothDevice dev = ba.getRemoteDevice(addr);
                    sock = dev.createInsecureRfcommSocketToServiceRecord(RIDGE_BT_UUID);
                    if (Build.VERSION.SDK_INT < 31 || checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) == PackageManager.PERMISSION_GRANTED) {
                        try { ba.cancelDiscovery(); } catch (Throwable ignored) {}
                    }
                    sock.connect();
                    byte[] data = payload.getBytes("UTF-8");
                    java.io.DataOutputStream dos = new java.io.DataOutputStream(sock.getOutputStream());
                    dos.writeInt(data.length);
                    dos.write(data);
                    dos.flush();
                    Thread.sleep(250);
                    sock.close();
                    js("window.onBtSendDone&&window.onBtSendDone(true,'发送成功')");
                } catch (Throwable e) {
                    try { if (sock != null) sock.close(); } catch (Throwable ignored) {}
                    js("window.onBtSendDone&&window.onBtSendDone(false," + JSONObject.quote("连接失败，请确认队友已打开「接收队友蓝牙传输」") + ")");
                }
            }}).start();
        }
        @JavascriptInterface public void btStartListen() {
            if (Build.VERSION.SDK_INT >= 31 && checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
                runOnUiThread(new Runnable() { public void run() {
                    try { requestPermissions(new String[]{Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.BLUETOOTH_SCAN}, 912); } catch (Throwable ignored) {}
                }});
                js("window.onBtListenErr&&window.onBtListenErr('缺少蓝牙连接权限，请先允许「附近设备」')");
                return;
            }
            btStopListen();
            btListening = true;
            new Thread(new Runnable() { public void run() {
                try {
                    if (Build.VERSION.SDK_INT >= 31 && checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
                        js("window.onBtListenErr&&window.onBtListenErr('缺少蓝牙连接权限')");
                        return;
                    }
                    android.bluetooth.BluetoothAdapter ba = android.bluetooth.BluetoothAdapter.getDefaultAdapter();
                    if (ba == null || !ba.isEnabled()) { js("window.onBtListenErr&&window.onBtListenErr('请先开启手机蓝牙')"); return; }
                    btServerSock = ba.listenUsingInsecureRfcommWithServiceRecord("RidgeNearby", RIDGE_BT_UUID);
                    while (btListening && btServerSock != null) {
                        android.bluetooth.BluetoothSocket cs = btServerSock.accept();
                        if (cs != null) {
                            try {
                                java.io.DataInputStream dis = new java.io.DataInputStream(cs.getInputStream());
                                int len = dis.readInt();
                                if (len > 0 && len < 20 * 1024 * 1024) {
                                    byte[] buf = new byte[len];
                                    dis.readFully(buf);
                                    pendingBtPayload = new String(buf, "UTF-8");
                                    js("window.onBtReceived&&window.onBtReceived()");
                                }
                            } finally { try { cs.close(); } catch (Throwable ignored) {} }
                        }
                    }
                } catch (Throwable ignored) {}
            }}).start();
        }
        @JavascriptInterface public void btStopListen() {
            btListening = false;
            try { if (btServerSock != null) { btServerSock.close(); btServerSock = null; } } catch (Throwable ignored) {}
        }
        @JavascriptInterface public void fetchRemotePhoto(final String reqId, final String urlStr) {
            if (urlStr == null || (!urlStr.startsWith("http://") && !urlStr.startsWith("https://"))) {
                js("window.onRemotePhoto&&window.onRemotePhoto(" + JSONObject.quote(reqId) + ",null)");
                return;
            }
            new Thread(new Runnable() {
                public void run() {
                    java.net.HttpURLConnection conn = null;
                    try {
                        conn = (java.net.HttpURLConnection) new java.net.URL(urlStr).openConnection();
                        conn.setConnectTimeout(6000);
                        conn.setReadTimeout(8000);
                        conn.setInstanceFollowRedirects(true);
                        conn.setRequestProperty("User-Agent", "Mozilla/5.0");
                        if (conn.getResponseCode() >= 200 && conn.getResponseCode() < 300) {
                            InputStream is = conn.getInputStream();
                            java.io.ByteArrayOutputStream bos = new java.io.ByteArrayOutputStream();
                            byte[] buf = new byte[8192];
                            int n, tot = 0;
                            while ((n = is.read(buf)) > 0) {
                                tot += n;
                                if (tot > 6 * 1024 * 1024) break;
                                bos.write(buf, 0, n);
                            }
                            is.close();
                            byte[] raw = bos.toByteArray();
                            android.graphics.BitmapFactory.Options o1 = new android.graphics.BitmapFactory.Options();
                            o1.inJustDecodeBounds = true;
                            android.graphics.BitmapFactory.decodeByteArray(raw, 0, raw.length, o1);
                            int sample = 1;
                            while (o1.outWidth / sample > 1080 || o1.outHeight / sample > 1080) sample *= 2;
                            android.graphics.BitmapFactory.Options o2 = new android.graphics.BitmapFactory.Options();
                            o2.inSampleSize = sample;
                            android.graphics.Bitmap bmp = android.graphics.BitmapFactory.decodeByteArray(raw, 0, raw.length, o2);
                            if (bmp != null) {
                                java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream();
                                bmp.compress(android.graphics.Bitmap.CompressFormat.JPEG, 80, out);
                                String fullB64 = android.util.Base64.encodeToString(out.toByteArray(), android.util.Base64.NO_WRAP);
                                int tw = bmp.getWidth(), th = bmp.getHeight();
                                String thumbB64 = fullB64;
                                if (tw > 160 || th > 160) {
                                    float sc = Math.min(160f / tw, 160f / th);
                                    android.graphics.Bitmap tb = android.graphics.Bitmap.createScaledBitmap(
                                        bmp, Math.max(1, Math.round(tw * sc)), Math.max(1, Math.round(th * sc)), true);
                                    java.io.ByteArrayOutputStream tOut = new java.io.ByteArrayOutputStream();
                                    tb.compress(android.graphics.Bitmap.CompressFormat.JPEG, 70, tOut);
                                    thumbB64 = android.util.Base64.encodeToString(tOut.toByteArray(), android.util.Base64.NO_WRAP);
                                    if (tb != bmp) tb.recycle();
                                }
                                bmp.recycle();
                                js("window.onRemotePhoto&&window.onRemotePhoto(" + JSONObject.quote(reqId) + "," + JSONObject.quote(fullB64) + "," + JSONObject.quote(thumbB64) + ")");
                                return;
                            }
                        }
                    } catch (Throwable ignored) {
                    } finally {
                        if (conn != null) conn.disconnect();
                    }
                    js("window.onRemotePhoto&&window.onRemotePhoto(" + JSONObject.quote(reqId) + ",null)");
                }
            }).start();
        }
        @JavascriptInterface public String popKmzImages() {
            String s = pendingKmzImagesJson;
            pendingKmzImagesJson = "{}";
            return s != null ? s : "{}";
        }
        @JavascriptInterface public void moveToBackground() {
            runOnUiThread(new Runnable() { public void run() {
                try { moveTaskToBack(true); } catch (Throwable ignored) {}
            }});
        }
        @JavascriptInterface public int getBatteryPct() {
            try {
                android.os.BatteryManager bm = (android.os.BatteryManager) getSystemService(Context.BATTERY_SERVICE);
                if (bm != null) {
                    int pct = bm.getIntProperty(android.os.BatteryManager.BATTERY_PROPERTY_CAPACITY);
                    if (pct >= 0 && pct <= 100) return pct;
                }
            } catch (Throwable ignored) {}
            return -1;
        }
        @JavascriptInterface public void setLockCardEnabled(boolean on) {
            try { getSharedPreferences("ridge_prefs", MODE_PRIVATE).edit().putBoolean("lock_card_on", on).apply(); } catch (Throwable ignored) {}
        }
        @JavascriptInterface public void setSyncedDist(double distM) {
            if (GpsService.cur != null && GpsService.cur.recording && distM >= 0) {
                GpsService.cur.totalDistM = distM;
            }
        }
        @JavascriptInterface public boolean isLockCardEnabled() {
            try { return getSharedPreferences("ridge_prefs", MODE_PRIVATE).getBoolean("lock_card_on", true); } catch (Throwable ignored) {}
            return true;
        }
        @JavascriptInterface public void openAppPermissions() {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    try {
                        Intent mi = new Intent("miui.intent.action.APP_PERM_EDITOR");
                        mi.setClassName("com.miui.securitycenter", "com.miui.permcenter.permissions.PermissionsEditorActivity");
                        mi.putExtra("extra_pkgname", getPackageName());
                        mi.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(mi);
                        return;
                    } catch (Throwable ignored) {}
                    try {
                        Intent i = new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
                        i.setData(android.net.Uri.parse("package:" + getPackageName()));
                        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                        startActivity(i);
                    } catch (Throwable ignored) {}
                }
            });
        }
        @JavascriptInterface public void previewLockCard() {
            runOnUiThread(new Runnable() {
                @Override public void run() {
                    try {
                        Intent li = new Intent(MainActivity.this, LockScreenActivity.class);
                        li.putExtra("preview", true);
                        startActivity(li);
                    } catch (Throwable ignored) {}
                }
            });
        }
        @JavascriptInterface public int getSatCount() {
            return satCount;
        }
        @JavascriptInterface public String appInfo() {
            return "{\"sdk\":" + Build.VERSION.SDK_INT + ",\"device\":" + JSONObject.quote(Build.MODEL) + "}";
        }
    }

    @Override
    protected void onDestroy() {
        try {
            if (netCallback != null) {
                android.net.ConnectivityManager cm = (android.net.ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
                if (cm != null) cm.unregisterNetworkCallback(netCallback);
                netCallback = null;
            }
        } catch (Throwable ignored) {}
        try { if (tts != null) { tts.stop(); tts.shutdown(); } } catch (Throwable ignored) {}
        try { if (hr != null) hr.disconnect(); } catch (Throwable ignored) {}
        try {
            if (Build.VERSION.SDK_INT >= 24 && gnssCallback != null) {
                android.location.LocationManager lm = (android.location.LocationManager) getSystemService(Context.LOCATION_SERVICE);
                if (lm != null) lm.unregisterGnssStatusCallback(gnssCallback);
                gnssCallback = null;
            }
        } catch (Throwable ignored) {}
        inst = null;
        super.onDestroy();
    }

    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.onAndroidBack&&window.onAndroidBack()", null);
    }
}
