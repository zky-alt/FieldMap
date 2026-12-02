package com.dshgo.fieldmap;

import android.content.Context;
import java.io.File;
import java.io.RandomAccessFile;
import java.util.Locale;

/**
 * 本地 SRTM .hgt (1弧秒 3601x3601 / 3弧秒 1201x1201) 离线高程与坡度引擎。
 */
public class DemReader {

    public static File dir(Context ctx) {
        File d = new File(ctx.getFilesDir(), "dem");
        if (!d.exists()) d.mkdirs();
        return d;
    }

    public static String tileNameFor(double lat, double lon) {
        int latF = (int) Math.floor(lat);
        int lonF = (int) Math.floor(lon);
        String ns = latF >= 0 ? "N" : "S";
        String ew = lonF >= 0 ? "E" : "W";
        return String.format(Locale.US, "%s%02d%s%03d.hgt", ns, Math.abs(latF), ew, Math.abs(lonF));
    }

    public static Double getElevation(Context ctx, double lat, double lon) {
        File f = new File(dir(ctx), tileNameFor(lat, lon));
        if (!f.exists()) return null;
        long len = f.length();
        int dim;
        if (len == 3601L * 3601L * 2L) dim = 3601;
        else if (len == 1201L * 1201L * 2L) dim = 1201;
        else return null;

        double latFrac = lat - Math.floor(lat);
        double lonFrac = lon - Math.floor(lon);
        double rowF = (1.0 - latFrac) * (dim - 1);
        double colF = lonFrac * (dim - 1);
        int r0 = Math.max(0, Math.min(dim - 2, (int) Math.floor(rowF)));
        int c0 = Math.max(0, Math.min(dim - 2, (int) Math.floor(colF)));
        double dr = rowF - r0;
        double dc = colF - c0;

        RandomAccessFile raf = null;
        try {
            raf = new RandomAccessFile(f, "r");
            Double h00 = readSample(raf, dim, r0, c0);
            if (h00 == null) return null;
            Double h01 = readSample(raf, dim, r0, c0 + 1);
            Double h10 = readSample(raf, dim, r0 + 1, c0);
            Double h11 = readSample(raf, dim, r0 + 1, c0 + 1);
            if (h01 == null) h01 = h00;
            if (h10 == null) h10 = h00;
            if (h11 == null) h11 = h00;
            double top = h00 * (1.0 - dc) + h01 * dc;
            double bot = h10 * (1.0 - dc) + h11 * dc;
            return top * (1.0 - dr) + bot * dr;
        } catch (Throwable ignored) {
            return null;
        } finally {
            if (raf != null) {
                try { raf.close(); } catch (Throwable ignored) {}
            }
        }
    }

    public static Double getSlopeDegrees(Context ctx, double lat, double lon) {
        double d = 0.0003;
        Double hN = getElevation(ctx, lat + d, lon);
        Double hS = getElevation(ctx, lat - d, lon);
        Double hE = getElevation(ctx, lat, lon + d);
        Double hW = getElevation(ctx, lat, lon - d);
        if (hN == null || hS == null || hE == null || hW == null) return null;

        double dy = 2.0 * d * 111320.0;
        double dx = 2.0 * d * 111320.0 * Math.max(0.1, Math.cos(Math.toRadians(lat)));
        double dzdy = (hN - hS) / dy;
        double dzdx = (hE - hW) / dx;
        return Math.toDegrees(Math.atan(Math.hypot(dzdx, dzdy)));
    }

    public static int countFiles(Context ctx) {
        File[] files = dir(ctx).listFiles();
        if (files == null) return 0;
        int n = 0;
        for (File f : files) {
            if (f.isFile() && f.getName().toLowerCase(Locale.US).endsWith(".hgt")) n++;
        }
        return n;
    }

    public static void clearAll(Context ctx) {
        File[] files = dir(ctx).listFiles();
        if (files == null) return;
        for (File f : files) {
            if (f.isFile() && f.getName().toLowerCase(Locale.US).endsWith(".hgt")) f.delete();
        }
    }

    private static Double readSample(RandomAccessFile raf, int dim, int row, int col) throws Exception {
        long offset = ((long) row * (long) dim + (long) col) * 2L;
        raf.seek(offset);
        int b1 = raf.read();
        int b2 = raf.read();
        if (b1 < 0 || b2 < 0) return null;
        short val = (short) ((b1 << 8) | b2);
        if (val == -32768) return null;
        return (double) val;
    }
}
