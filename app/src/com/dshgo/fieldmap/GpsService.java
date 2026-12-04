package com.dshgo.fieldmap;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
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

    @Override public void onCreate() {
        super.onCreate();
        cur = this;
        lm = (LocationManager) getSystemService(Context.LOCATION_SERVICE);
        sm = (SensorManager) getSystemService(Context.SENSOR_SERVICE);
        if (sm != null) pressureSensor = sm.getDefaultSensor(Sensor.TYPE_PRESSURE);
    }

    @Override public int onStartCommand(Intent intent, int flags, int startId) {
        String a = intent == null ? "" : String.valueOf(intent.getAction());
        if ("start_record".equals(a)) begin();
        else if ("pause".equals(a)) { pause(); }
        else if ("resume".equals(a)) { resume(); }
        else if ("stop".equals(a)) { finishFromNotification(); return START_NOT_STICKY; }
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
        return "正在记录 · " + km + " · " + points.length() + " 点";
    }

    Notification buildNotification(String text) {
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (Build.VERSION.SDK_INT >= 26) {
            NotificationChannel ch = new NotificationChannel("gps", "轨迹记录", NotificationManager.IMPORTANCE_LOW);
            ch.setShowBadge(false);
            nm.createNotificationChannel(ch);
        }
        Intent it = new Intent(this, MainActivity.class);
        PendingIntent pi = PendingIntent.getActivity(this, 0, it,
                PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0));
        Notification.Builder b = Build.VERSION.SDK_INT >= 26
                ? new Notification.Builder(this, "gps") : new Notification.Builder(this);
        b.setContentTitle(recording ? (paused ? "山脊 · 已暂停" : "山脊 · 轨迹记录中") : "山脊")
         .setContentText(text)
         .setSmallIcon(android.R.drawable.ic_menu_mylocation)
         .setContentIntent(pi).setOngoing(true);
        if (recording && !paused) {
            b.setShowWhen(true).setUsesChronometer(true)
             .setWhen(System.currentTimeMillis() - activeElapsedMs());
        } else {
            b.setUsesChronometer(false).setShowWhen(false);
        }
        if (recording) {
            int flags = PendingIntent.FLAG_UPDATE_CURRENT | (Build.VERSION.SDK_INT >= 23 ? PendingIntent.FLAG_IMMUTABLE : 0);
            Intent pi2 = new Intent(this, GpsService.class).setAction(paused ? "resume" : "pause");
            b.addAction(new Notification.Action.Builder(
                    paused ? android.R.drawable.ic_media_play : android.R.drawable.ic_media_pause,
                    paused ? "继续" : "暂停", PendingIntent.getService(this, 1, pi2, flags)).build());
            Intent pi3 = new Intent(this, GpsService.class).setAction("stop");
            b.addAction(new Notification.Action.Builder(android.R.drawable.ic_menu_save,
                    "结束保存", PendingIntent.getService(this, 2, pi3, flags)).build());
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
              .put("recording", recording).put("paused", paused).put("startedAt", startedAt); }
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
        if (last != null) { float d = last.distanceTo(l); if (d >= 0.5f && d < 500f) totalDistM += d; }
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
        try { lm.removeUpdates(this); } catch (Exception ignored) {}
        try { if (sm != null) sm.unregisterListener(this); } catch (Exception ignored) {}
        cur = null;
        super.onDestroy();
    }
}
