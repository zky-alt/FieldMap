package com.dshgo.fieldmap;

import android.Manifest;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanResult;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.*;

/** 蓝牙心率带：扫描/连接/订阅标准心率服务 0x180D / 0x2A37。 */
public class HRManager {

    static final UUID SVC_HR = UUID.fromString("0000180d-0000-1000-8000-00805f9b34fb");
    static final UUID CH_HR = UUID.fromString("00002a37-0000-1000-8000-00805f9b34fb");
    static final UUID CCCD = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");

    final Context ctx;
    BluetoothAdapter adapter;
    BluetoothLeScanner scanner;
    BluetoothGatt gatt;
    boolean scanning;
    boolean subscribed;
    int lastBpm = -1;
    final Map<String, String> seen = new LinkedHashMap<>();

    HRManager(Context c) {
        ctx = c;
        BluetoothManager bm = (BluetoothManager) c.getSystemService(Context.BLUETOOTH_SERVICE);
        if (bm != null) adapter = bm.getAdapter();
    }

    private boolean hasScanPerm() {
        return Build.VERSION.SDK_INT < 31
                || ctx.checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean hasConnectPerm() {
        return Build.VERSION.SDK_INT < 31
                || ctx.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
    }

    String devicesJson() {
        JSONArray arr = new JSONArray();
        for (Map.Entry<String, String> e : seen.entrySet()) {
            try {
                JSONObject o = new JSONObject();
                o.put("addr", e.getKey());
                o.put("name", e.getValue());
                arr.put(o);
            } catch (Exception ignored) {}
        }
        return arr.toString();
    }

    void emit(String code, String extra) {
        JSONObject o = new JSONObject();
        try {
            o.put("state", code);
            if (extra != null) o.put("info", extra);
            o.put("bpm", lastBpm);
        } catch (Exception ignored) {}
        MainActivity.emit("window.onHRState&&window.onHRState(" + o.toString() + ")");
    }

    void startScan() {
        try {
            if (Build.VERSION.SDK_INT >= 31 && ctx.checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) != PackageManager.PERMISSION_GRANTED) {
                emit("error", "缺少蓝牙扫描权限，请在系统权限中允许「附近设备」");
                return;
            }
            if (adapter == null || !adapter.isEnabled()) { emit("error", "蓝牙未开启"); return; }
            scanner = adapter.getBluetoothLeScanner();
            if (scanner == null) { emit("error", "扫描器不可用"); return; }
            seen.clear();
            scanning = true;
            android.bluetooth.le.ScanSettings st = new android.bluetooth.le.ScanSettings.Builder()
                    .setScanMode(android.bluetooth.le.ScanSettings.SCAN_MODE_LOW_LATENCY)
                    .build();
            scanner.startScan(null, st, cb);
            emit("scanning", null);
            new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(new Runnable() {
                public void run() { if (scanning) { stopScan(); emit("scan-stop", null); } }
            }, 15000);
        } catch (SecurityException e) { emit("error", "缺少蓝牙权限"); }
        catch (Exception e) { emit("error", String.valueOf(e)); }
    }

    void stopScan() {
        try {
            if (Build.VERSION.SDK_INT >= 31 && ctx.checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) != PackageManager.PERMISSION_GRANTED) {
                scanning = false;
                return;
            }
            if (scanner != null && scanning) scanner.stopScan(cb);
        } catch (Exception ignored) {}
        scanning = false;
    }

    final ScanCallback cb = new ScanCallback() {
        @Override public void onScanResult(int type, ScanResult r) {
            try {
                BluetoothDevice d = r.getDevice();
                String name = null;
                if (Build.VERSION.SDK_INT < 31 || ctx.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED) {
                    name = d.getName();
                }
                if (name == null && r.getScanRecord() != null) name = r.getScanRecord().getDeviceName();
                if (name == null) return;
                if (name.trim().length() == 0) return;
                boolean isHR = false;
                if (r.getScanRecord() != null && r.getScanRecord().getServiceUuids() != null) {
                    for (android.os.ParcelUuid u : r.getScanRecord().getServiceUuids()) {
                        if (SVC_HR.equals(u.getUuid())) { isHR = true; break; }
                    }
                }
                String low = name.toLowerCase(Locale.ROOT);
                if (low.contains("hrm") || low.contains("heart") || low.contains("polar")
                    || low.contains("garmin") || low.contains("coros") || low.contains("forerunner")) isHR = true;
                String key = d.getAddress();
                String val = (isHR ? "*" : "") + name;
                String prev = seen.get(key);
                if (prev == null || (prev.startsWith("*") != isHR)) {
                    seen.put(key, val);
                    MainActivity.emit("window.onHRDevices&&window.onHRDevices(" + devicesJson() + ")");
                }
            } catch (Exception ignored) {}
        }
        @Override public void onScanFailed(int code) { emit("error", "扫描失败 " + code); }
    };

    void connect(String addr) {
        stopScan();
        try {
            if (Build.VERSION.SDK_INT >= 31 && ctx.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
                emit("error", "缺少蓝牙连接权限，请在系统权限中允许「附近设备」");
                return;
            }
            if (adapter == null) { emit("error", "蓝牙不可用"); return; }
            new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(new Runnable() {
                public void run() {
                    if (gatt != null && !subscribed) {
                        if (Build.VERSION.SDK_INT < 31 || ctx.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED) {
                            try { gatt.close(); } catch (Exception ignored) {}
                        }
                        gatt = null;
                        emit("error", "连接超时：确认手表在广播、且没被佳明 Connect 占用");
                    }
                }
            }, 12000);
            BluetoothDevice d = adapter.getRemoteDevice(addr);
            gatt = d.connectGatt(ctx, false, gattCb, BluetoothDevice.TRANSPORT_LE);
            emit("connecting", addr);
        } catch (SecurityException e) {
            emit("error", "缺少蓝牙连接权限");
        } catch (Exception e) { emit("error", "连接失败：" + e); }
    }

    void disconnect() {
        try {
            if (gatt != null) {
                if (Build.VERSION.SDK_INT < 31 || ctx.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED) {
                    gatt.disconnect();
                    gatt.close();
                }
            }
        } catch (Exception ignored) {}
        gatt = null; lastBpm = -1; subscribed = false;
        emit("disconnected", null);
    }

    final BluetoothGattCallback gattCb = new BluetoothGattCallback() {
        @Override public void onConnectionStateChange(BluetoothGatt g, int status, int newState) {
            if (status != 0 && newState != BluetoothProfile.STATE_CONNECTED) {
                emit("error", "连接失败（状态码 " + status + "）");
                return;
            }
            if (newState == BluetoothProfile.STATE_CONNECTED) {
                emit("connected", null);
                if (Build.VERSION.SDK_INT < 31 || ctx.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED) {
                    try { g.discoverServices(); } catch (Exception ignored) {}
                }
            } else if (newState == BluetoothProfile.STATE_DISCONNECTED) {
                emit("disconnected", null);
            }
        }

        @Override public void onServicesDiscovered(BluetoothGatt g, int status) {
            if (Build.VERSION.SDK_INT >= 31 && ctx.checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) != PackageManager.PERMISSION_GRANTED) {
                emit("error", "缺少蓝牙连接权限");
                return;
            }
            BluetoothGattService svc = g.getService(SVC_HR);
            if (svc == null) { emit("error", "设备没有心率服务"); return; }
            BluetoothGattCharacteristic ch = svc.getCharacteristic(CH_HR);
            if (ch == null) { emit("error", "没有心率特征"); return; }
            try {
                g.setCharacteristicNotification(ch, true);
                BluetoothGattDescriptor desc = ch.getDescriptor(CCCD);
                if (desc != null) {
                    if (Build.VERSION.SDK_INT >= 33) {
                        g.writeDescriptor(desc, BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);
                    } else {
                        desc.setValue(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);
                        g.writeDescriptor(desc);
                    }
                }
                subscribed = true;
                emit("subscribed", null);
            } catch (SecurityException e) { emit("error", "缺少蓝牙权限"); }
        }

        @Override public void onCharacteristicChanged(BluetoothGatt g, BluetoothGattCharacteristic ch) {
            byte[] v = ch.getValue();
            if (v == null || v.length < 2) return;
            int flags = v[0] & 0xff;
            int bpm;
            int idx;
            if ((flags & 0x01) != 0) {
                if (v.length < 3) return;
                bpm = (v[1] & 0xff) | ((v[2] & 0xff) << 8);
                idx = 3;
            } else {
                bpm = v[1] & 0xff;
                idx = 2;
            }
            int contactBits = flags & 0x06;
            boolean contactOk = (contactBits != 0x04);
            if (!contactOk || bpm <= 0 || bpm > 240) {
                bpm = 0;
            }
            lastBpm = bpm;
            JSONObject o = new JSONObject();
            try {
                o.put("bpm", bpm);
                o.put("contact", contactOk);
                o.put("t", System.currentTimeMillis());
                if ((flags & 0x10) != 0 && v.length >= idx + 2) {
                    int rr = ((v[idx] & 0xff) | ((v[idx + 1] & 0xff) << 8)) * 1000 / 1024;
                    o.put("rr", rr);
                }
            } catch (Exception ignored) {}
            MainActivity.emit("window.onHR&&window.onHR(" + o.toString() + ")");
        }
    };
}
