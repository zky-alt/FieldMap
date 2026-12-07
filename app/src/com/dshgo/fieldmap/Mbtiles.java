package com.dshgo.fieldmap;

import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import org.json.JSONArray;
import org.json.JSONObject;
import java.io.File;

/** MBTiles 离线包：直接读 SQLite，按瓦片查询。 */
public class Mbtiles {

    public static SQLiteDatabase open(File f) {
        try {
            return SQLiteDatabase.openDatabase(f.getAbsolutePath(), null, SQLiteDatabase.OPEN_READONLY);
        } catch (Throwable t) { return null; }
    }

    public static JSONObject meta(File f) {
        JSONObject o = new JSONObject();
        SQLiteDatabase db = open(f);
        if (db == null) return null;
        try {
            o.put("id", f.getName().replace(".mbtiles", ""));
            o.put("size", f.length());
            o.put("format", "png").put("name", f.getName());
            Cursor c = db.rawQuery("SELECT name, value FROM metadata", null);
            while (c.moveToNext()) {
                String k = c.getString(0), v = c.getString(1);
                if ("format".equalsIgnoreCase(k)) o.put("format", v);
                else if ("name".equalsIgnoreCase(k)) o.put("name", v);
                else if ("minzoom".equalsIgnoreCase(k)) o.put("minzoom", Integer.parseInt(v.trim()));
                else if ("maxzoom".equalsIgnoreCase(k)) o.put("maxzoom", Integer.parseInt(v.trim()));
                else if ("bounds".equalsIgnoreCase(k)) o.put("bounds", v);
                else if ("description".equalsIgnoreCase(k)) o.put("desc", v);
            }
            c.close();
            Cursor c2 = db.rawQuery("SELECT MIN(zoom_level), MAX(zoom_level), COUNT(*) FROM tiles", null);
            if (c2.moveToFirst()) {
                o.put("minzoom", c2.getInt(0));
                o.put("maxzoom", c2.getInt(1));
                o.put("tiles", c2.getLong(2));
            }
            c2.close();
            String fmt = o.optString("format", "png").toLowerCase(java.util.Locale.ROOT);
            o.put("mime", fmt.contains("jpg") || fmt.contains("jpeg") ? "image/jpeg"
                    : fmt.contains("webp") ? "image/webp" : "image/png");
            db.close();
            return o;
        } catch (Throwable t) {
            try { db.close(); } catch (Throwable ignored) {}
            return null;
        }
    }

    /** 取瓦片字节；y 用 TMS 行号（mbtiles 标准）。 */
    public static byte[] tile(File f, int z, int x, int y) {
        SQLiteDatabase db = open(f);
        if (db == null) return null;
        try {
            int row = (1 << z) - 1 - y;
            Cursor c = db.rawQuery(
                "SELECT tile_data FROM tiles WHERE zoom_level=? AND tile_column=? AND tile_row=?",
                new String[]{String.valueOf(z), String.valueOf(x), String.valueOf(row)});
            byte[] out = null;
            if (c.moveToFirst()) out = c.getBlob(0);
            c.close();
            db.close();
            return out;
        } catch (Throwable t) {
            try { db.close(); } catch (Throwable ignored) {}
            return null;
        }
    }

    public static File dir(android.content.Context c) {
        File d = new File(c.getFilesDir(), "mbtiles");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    public static JSONArray list(android.content.Context c) {
        JSONArray arr = new JSONArray();
        File[] fs = dir(c).listFiles();
        if (fs == null) return arr;
        for (File f : fs) {
            if (!f.getName().endsWith(".mbtiles")) continue;
            JSONObject m = meta(f);
            if (m != null) arr.put(m);
        }
        return arr;
    }
}
