package com.dshgo.fieldmap;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.app.KeyguardManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.IntentFilter;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.IBinder;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * 前台定位服务：记录开始后一直挂着，锁屏/切后台也继续采点。
 * 采到的点堆在内存里，界面存活时实时推给 JS，界面回来时用 sync() 补点。
 */
public class GpsService extends Service implements LocationListener, SensorEventListener {

    public interface Listener { void onFix(JSONObject p); void onState(String json); }

    static void logS(String m) { MainActivity.log(null, m); }

    static GpsService cur;
    static Listener listener;

    final JSONArray points = new JSONArray();
    boolean recording = false, paused = false, probe = false;
    long startedAt = 0, pauseStartedAt = 0, pausedTotalMs = 0;
    double totalDistM = 0.0;
    Location last = null;
    long lastGpsAt = 0;

    LocationManager lm;
    SensorManager sm;
    Sensor pressureSensor;
    float lastPressure = -1f;
    long lastPressureAt = 0;

    public static GpsService get() { return cur; }

    private BroadcastReceiver screenOnRx = null;

    @Override public void onCreate() {
        super.onCreate();
        cur = this;
        lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        sm = (SensorManager) getSystemService(Context.SENSOR_SERVICE);
        try {
            screenOnRx = new BroadcastReceiver() {
                @Override public void onReceive(Context ctx, Intent intent) {
                    if (!recording || intent == null) return;
                    boolean enabled = getSharedPreferences("ridge_prefs", MODE_PRIVATE).getBoolean("lock_card_on", true);
                    if (!enabled) return;
                    String act = intent.getAction();
                    boolean shouldShow = false;
                    if (Intent.ACTION_SCREEN_OFF.equals(act)) {
                        shouldShow = true;
                    } else if (Intent.ACTION_SCREEN_ON.equals(act)) {
                        KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
                        shouldShow = (km != null && km.isKeyguardLocked());
                    }
                    if (shouldShow) {
                        Intent li = new Intent(ctx, LockScreenActivity.class);
                        li.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_NO_USER_ACTION);
                        try { startActivity(li); } catch (Throwable ignored) {}
                    }
                }
            };
            IntentFilter flt = new IntentFilter();
            flt.addAction(Intent.ACTION_SCREEN_OFF);
            flt.addAction(Intent.ACTION_SCREEN_ON);
            if (Build.VERSION.SDK_INT >= 33) {
                registerReceiver(screenOnRx, flt, Context.RECEIVER_EXPORTED);
            } else {
                registerReceiver(screenOnRx, flt);
            }
        } catch (Throwable ignored) {}
        if (sm != null) pressureSensor = sm.getDefaultSensor(Sensor.TYPE_PRESSURE);
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        String a = intent == null ? "" : String.valueOf(intent.getAction());
        if ("start_record".equals(a)) begin();
        else if ("pause".equals(a)) { pause(); }
        else if ("resume".equals(a)) { resume(); }
        else if ("stop".equals(a)) { finishFromNotification(); return START_NOT_STICKY; }
        else if ("quick_wpt".equals(a)) {
            if (MainActivity.inst != null) {
                MainActivity.inst.js("window.onQuickWptFromLock&&window.onQuickWptFromLock()");
            }
        }
        else if (!recording) probe = true;
        startForeground(1, buildNotification(notifText()));
        if (sm != null && pressureSensor != null) {
            sm.registerListener(this, pressureSensor, SensorManager.SENSOR_DELAY_NORMAL);
        }
        try {
            lm.requestLocationUpdates(LocationManager.GPS_PROVIDER, 1000, 0f, this);
            lm.requestLocationUpdates(LocationManager.NETWORK_PROVIDER, 2000, 0f, this);
        } catch (SecurityException e) {
            stopSelf();
        }
        return START_STICKY;
    }

    long activeElapsedMs() {
        if (!recording || startedAt <= 0) return 0;
        long now = paused && pauseStartedAt > 0 ? pauseStartedAt : System.currentTimeMillis();
        return Math.max(0, now - startedAt - pausedTotalMs);
    }

    String fmtElapsed(long ms) {
        long s = ms / 1000;
        long h = s / 3600, m = (s % 3600) / 60, sec = s % 60;
        return String.format(java.util.Locale.US, "%02d:%02d:%02d", h, m, sec);
    }

    String notifText() {
        if (!recording) return "正在定位";
        String km = String.format(java.util.Locale.US, "%.2f 公里", totalDistM / 1000.0);
        if (paused) return "已暂停 · " + fmtElapsed(activeElapsedMs()) + " · " + km;
        return "正在记录 · " + km + " · 用时 " + fmtElapsed(activeElapsedMs());
    }

    private long lastCardTs = 0L;
    private Bitmap cachedCardBmp = null;

    Bitmap renderLiveActivityBitmap() {
        long now = System.currentTimeMillis();
        if (cachedCardBmp != null && !cachedCardBmp.isRecycled() && (now - lastCardTs) < 2800L) {
            return cachedCardBmp;
        }
        try {
            int W = 640, H = 220;
            Bitmap bmp = Bitmap.createBitmap(W, H, Bitmap.Config.ARGB_8888);
            Canvas c = new Canvas(bmp);
            c.drawColor(Color.parseColor("#161B18"));

            // Subtle tactical grid lines
            Paint gridP = new Paint(Paint.ANTI_ALIAS_FLAG);
            gridP.setColor(Color.argb(26, 166, 163, 140));
            gridP.setStrokeWidth(1f);
            for (int x = 320; x < W; x += 40) c.drawLine(x, 14, x, H - 14, gridP);
            for (int y = 24; y < H; y += 40) c.drawLine(320, y, W - 16, y, gridP);

            // Divider line between metrics (left) and mini-track map (right)
            Paint divP = new Paint(Paint.ANTI_ALIAS_FLAG);
            divP.setColor(Color.argb(42, 255, 255, 255));
            divP.setStrokeWidth(1.2f);
            c.drawLine(308, 22, 308, H - 22, divP);

            // Left half: live metrics
            Paint lblP = new Paint(Paint.ANTI_ALIAS_FLAG);
            lblP.setColor(Color.argb(150, 232, 236, 233));
            lblP.setTextSize(20f);

            Paint heroP = new Paint(Paint.ANTI_ALIAS_FLAG);
            heroP.setColor(Color.parseColor("#D4B66C"));
            heroP.setTextSize(56f);
            heroP.setFakeBoldText(true);

            Paint subP = new Paint(Paint.ANTI_ALIAS_FLAG);
            subP.setColor(Color.parseColor("#EEF2F0"));
            subP.setTextSize(28f);
            subP.setFakeBoldText(true);

            String kmVal = String.format(java.util.Locale.US, "%.2f", totalDistM / 1000.0);
            c.drawText(paused ? "已暂停 · 里程 (km)" : "实时记录 · 里程 (km)", 24, 46, lblP);
            c.drawText(kmVal, 24, 114, heroP);
            c.drawText("用时 " + fmtElapsed(activeElapsedMs()), 24, 164, subP);
            String altStr = "海拔 —";
            if (points.length() > 0) {
                JSONObject lastP = points.optJSONObject(points.length() - 1);
                if (lastP != null && lastP.has("al")) {
                    altStr = "海拔 " + Math.round(lastP.optDouble("al", 0)) + " m";
                }
            }
            c.drawText(altStr, 24, 198, lblP);

            // Right half: simplified live vector track mini-map
            int n = points.length();
            float mapL = 330, mapT = 24, mapR = W - 24, mapB = H - 24;
            if (n >= 2) {
                double minLa = 999, maxLa = -999, minLo = 999, maxLo = -999;
                int step = Math.max(1, n / 120);
                for (int i = 0; i < n; i += step) {
                    JSONObject p = points.optJSONObject(i);
                    if (p == null) continue;
                    double la = p.optDouble("la", Double.NaN), lo = p.optDouble("lo", Double.NaN);
                    if (Double.isNaN(la) || Double.isNaN(lo)) continue;
                    if (la < minLa) minLa = la; if (la > maxLa) maxLa = la;
                    if (lo < minLo) minLo = lo; if (lo > maxLo) maxLo = lo;
                }
                double spanLa = Math.max(0.0005, maxLa - minLa);
                double spanLo = Math.max(0.0005, maxLo - minLo);
                double scale = Math.min((mapR - mapL) / spanLo, (mapB - mapT) / spanLa);
                float offX = (float) (mapL + ((mapR - mapL) - spanLo * scale) / 2.0);
                float offY = (float) (mapT + ((mapB - mapT) - spanLa * scale) / 2.0);

                Path path = new Path();
                float sx = 0, sy = 0, ex = 0, ey = 0;
                boolean started = false;
                for (int i = 0; i < n; i += step) {
                    JSONObject p = points.optJSONObject(i);
                    if (p == null) continue;
                    double la = p.optDouble("la", Double.NaN), lo = p.optDouble("lo", Double.NaN);
                    if (Double.isNaN(la) || Double.isNaN(lo)) continue;
                    float x = (float) (offX + (lo - minLo) * scale);
                    float y = (float) (offY + (maxLa - la) * scale);
                    if (!started) { path.moveTo(x, y); sx = x; sy = y; started = true; }
                    else path.lineTo(x, y);
                    ex = x; ey = y;
                }
                Paint trkP = new Paint(Paint.ANTI_ALIAS_FLAG);
                trkP.setStyle(Paint.Style.STROKE);
                trkP.setStrokeWidth(5.5f);
                trkP.setStrokeCap(Paint.Cap.ROUND);
                trkP.setStrokeJoin(Paint.Join.ROUND);
                trkP.setColor(Color.parseColor("#D4B66C"));
                c.drawPath(path, trkP);

                Paint dotP = new Paint(Paint.ANTI_ALIAS_FLAG);
                dotP.setColor(Color.parseColor("#70A77B"));
                c.drawCircle(sx, sy, 7f, dotP);
                dotP.setColor(Color.parseColor("#FF5C5C"));
                c.drawCircle(ex, ey, 8.5f, dotP);
                dotP.setStyle(Paint.Style.STROKE);
                dotP.setStrokeWidth(2.5f);
                dotP.setColor(Color.WHITE);
                c.drawCircle(ex, ey, 8.5f, dotP);
            } else {
                c.drawText("等待轨迹点绘制路线简图…", 354, 118, lblP);
            }
            cachedCardBmp = bmp;
            lastCardTs = now;
            return bmp;
        } catch (Throwable ignored) {
            return null;
        }
    }

    Notification buildNotification(String text) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        String chId = "gps_live";
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel(chId, "轨迹记录", NotificationManager.IMPORTANCE_DEFAULT);
            ch.setShowBadge(false);
            ch.setSound(null, null);
            ch.enableVibration(false);
            ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            nm.createNotificationChannel(ch);
        }
        Intent it = new Intent(this, MainActivity.class);
        int pFlags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
        PendingIntent pi = PendingIntent.getActivity(this, 0, it, pFlags);
        Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, chId) : new Notification.Builder(this);
        b.setContentTitle(recording ? (paused ? "山脊 · 已暂停" : "山脊 · 户外记录中") : "山脊")
         .setContentText(text)
         .setSmallIcon(android.R.drawable.ic_menu_mylocation)
         .setVisibility(Notification.VISIBILITY_PUBLIC)
         .setOnlyAlertOnce(true)
         .setContentIntent(pi).setOngoing(true);
        if (recording && !paused) {
            b.setShowWhen(true).setUsesChronometer(true)
             .setWhen(System.currentTimeMillis() - activeElapsedMs());
        } else {
            b.setUsesChronometer(false).setShowWhen(false);
        }
        if (recording) {
            Intent itToggle = new Intent(this, GpsService.class).setAction(paused ? "resume" : "pause");
            b.addAction(0, paused ? "继续" : "暂停", PendingIntent.getService(this, 101, itToggle, pFlags));
            Intent itWpt = new Intent(this, GpsService.class).setAction("quick_wpt");
            b.addAction(0, "打点", PendingIntent.getService(this, 102, itWpt, pFlags));
            Intent itStop = new Intent(this, GpsService.class).setAction("stop");
            b.addAction(0, "结束", PendingIntent.getService(this, 103, itStop, pFlags));

            Bitmap cardBmp = renderLiveActivityBitmap();
            if (cardBmp != null) {
                b.setStyle(new Notification.BigPictureStyle()
                    .bigPicture(cardBmp)
                    .setBigContentTitle(paused ? "山脊 · 已暂停" : "山脊 · 实时活动")
                    .setSummaryText(text));
            }
        }
        return b.build();
    }

    void refreshNotification() {
        try {
            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            nm.notify(1, buildNotification(notifText()));
        } catch (Throwable ignored) {}
    }

    void finishFromNotification() {
        JSONObject o = new JSONObject();
        try {
            recording = false; paused = false;
            o.put("stopped", true).put("startedAt", startedAt)
             .put("points", points).put("endedAt", System.currentTimeMillis());
        } catch (Exception ignored) {}
        if (listener != null) listener.onState(o.toString());
        stopSelf();
    }

    void notifyState() {
        refreshNotification();
        if (listener == null) return;
        try {
            JSONObject s = new JSONObject();
            s.put("recording", recording).put("paused", paused)
             .put("count", points.length()).put("startedAt", startedAt);
            listener.onState(s.toString());
        } catch (Exception ignored) {}
    }

    public void begin() {
        probe = false;
        synchronized (points) { while (points.length() > 0) points.remove(points.length() - 1); }
        recording = true; paused = false; startedAt = System.currentTimeMillis();
        pauseStartedAt = 0; pausedTotalMs = 0; totalDistM = 0.0; last = null;
        notifyState();
    }

    public void pause() {
        if (!paused) { paused = true; pauseStartedAt = System.currentTimeMillis(); }
        notifyState();
    }
    public void resume() {
        if (paused) {
            if (pauseStartedAt > 0) pausedTotalMs += Math.max(0, System.currentTimeMillis() - pauseStartedAt);
            pauseStartedAt = 0; paused = false; last = null;
        }
        notifyState();
    }

    public String finish() {
        recording = false; paused = false;
        JSONObject o = new JSONObject();
        try { o.put("startedAt", startedAt).put("points", points).put("endedAt", System.currentTimeMillis()); }
        catch (Exception ignored) {}
        synchronized (points) { points.length(); }
        notifyState();
        stopSelf();
        return o.toString();
    }

    public String sync(long since) {
        JSONArray out = new JSONArray();
        synchronized (points) {
            for (int i = 0; i < points.length(); i++) {
                try {
                    JSONObject p = points.optJSONObject(i);
                    if (p != null && p.optLong("t", 0) > since) out.put(p);
                } catch (Exception ignored) {}
            }
        }
        JSONObject o = new JSONObject();
        try { o.put("points", out).put("count", points.length())
              .put("recording", recording).put("paused", paused).put("startedAt", startedAt).put("totalDistM", totalDistM); }
        catch (Exception ignored) {}
        return o.toString();
    }

    @Override public void onLocationChanged(Location l) {
        if (l == null) return;
        boolean isGps = LocationManager.GPS_PROVIDER.equals(l.getProvider());
        long now = System.currentTimeMillis();
        if (isGps) lastGpsAt = now;
        else if (now - lastGpsAt < 12000) return;   // GPS 可用时忽略网络点，避免跨源跳变
        if (!recording || paused) {
            if (listener != null) listener.onFix(fixOf(l));
            if (probe) { probe = false; stopSelf(); }   // 只是探一次位置，拿到就撤
            return;
        }
        JSONObject p = fixOf(l);
        synchronized (points) {
            if (points.length() > 0) {
                JSONObject prev = points.optJSONObject(points.length() - 1);
                if (prev != null && prev.optLong("t", 0) >= p.optLong("t", 0)) return;
            }
            points.put(p);
        }
        if (last != null) { float d = last.distanceTo(l); float acc = l.hasAccuracy() ? l.getAccuracy() : 99f; if (acc <= 25f && d >= 5.0f && d < 120f) totalDistM += d; }
        last = l;
        if (listener != null) listener.onFix(p);
        int n = points.length();
        if (n % 5 == 0) notifyState();
    }

    JSONObject fixOf(Location l) {
        JSONObject p = new JSONObject();
        try {
            p.put("t", l.getTime()).put("la", l.getLatitude()).put("lo", l.getLongitude());
            if (l.hasAltitude()) p.put("al", l.getAltitude());
            if (l.hasAccuracy()) p.put("ac", l.getAccuracy());
            if (l.hasSpeed()) p.put("sp", l.getSpeed());
            if (l.hasBearing()) p.put("br", l.getBearing());
            p.put("src", LocationManager.GPS_PROVIDER.equals(l.getProvider()) ? "g" : "n");
            if (lastPressure > 0 && System.currentTimeMillis() - lastPressureAt < 30000) {
                p.put("bp", Math.round(lastPressure * 100) / 100.0);
            }
            p.put("sig", readSignalLevel());
        } catch (Exception ignored) {}
        return p;
    }

    int readSignalLevel() {
        try {
            android.net.ConnectivityManager cm = (android.net.ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            boolean hasInternet = false;
            boolean isWifi = false;
            if (cm != null) {
                android.net.Network net = cm.getActiveNetwork();
                if (net != null) {
                    android.net.NetworkCapabilities nc = cm.getNetworkCapabilities(net);
                    if (nc != null && nc.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_INTERNET)) {
                        hasInternet = true;
                        isWifi = nc.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI);
                    }
                }
            }
            if (isWifi) return 3;
            if (Build.VERSION.SDK_INT >= 28) {
                try {
                    android.telephony.TelephonyManager tm = (android.telephony.TelephonyManager) getSystemService(Context.TELEPHONY_SERVICE);
                    if (tm != null) {
                        android.telephony.SignalStrength ss = tm.getSignalStrength();
                        if (ss != null) {
                            int lvl = ss.getLevel(); // 0..4
                            if (!hasInternet && lvl <= 0) return 0;
                            if (lvl <= 0) return hasInternet ? 1 : 0;
                            if (lvl == 1) return 1;
                            if (lvl == 2) return 2;
                            return 3; // 3 or 4
                        }
                    }
                } catch (Throwable ignoredTm) {}
            }
            return hasInternet ? 2 : 0;
        } catch (Throwable ignored) {
            return -1;
        }
    }

    @Override public void onSensorChanged(SensorEvent e) {
        if (e.sensor.getType() == Sensor.TYPE_PRESSURE && e.values.length > 0) {
            lastPressure = e.values[0];
            lastPressureAt = System.currentTimeMillis();
        }
    }

    @Override public void onAccuracyChanged(Sensor s, int acc) {}

    @Override public void onProviderEnabled(String s) {}
    @Override public void onProviderDisabled(String s) {}
    @Override public void onStatusChanged(String s, int i, Bundle b) {}

    @Override public IBinder onBind(Intent intent) { return null; }

    @Override public void onDestroy() {
        try { if (screenOnRx != null) { unregisterReceiver(screenOnRx); screenOnRx = null; } } catch (Throwable ignored) {}
        try { lm.removeUpdates(this); } catch (Exception ignored) {}
        try { if (sm != null) sm.unregisterListener(this); } catch (Exception ignored) {}
        cur = null;
        super.onDestroy();
    }
}
