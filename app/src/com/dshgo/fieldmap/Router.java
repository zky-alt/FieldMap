package com.dshgo.fieldmap;

import org.json.JSONArray;
import org.json.JSONObject;
import java.io.File;
import java.util.ArrayList;
import java.util.List;
import btools.router.OsmNodeNamed;
import btools.router.OsmPathElement;
import btools.router.OsmTrack;
import btools.router.RoutingContext;
import btools.router.RoutingEngine;

/** BRouter 封装：同步调用离线路由，返回精简 JSON。 */
public class Router {

    static OsmNodeNamed node(String name, double lat, double lon) {
        OsmNodeNamed n = new OsmNodeNamed();
        n.name = name;
        n.ilon = (int) Math.round((lon + 180.0) * 1000000);
        n.ilat = (int) Math.round((lat + 90.0) * 1000000);
        return n;
    }

    static String err(String msg) {
        try { return new JSONObject().put("ok", false).put("error", msg).toString(); }
        catch (Exception e) { return "{\"ok\":false}"; }
    }

    public static String route(File segDir, String profilePath,
                               double lat1, double lon1, double lat2, double lon2,
                               int timeoutMs) {
        try {
            List<OsmNodeNamed> wps = new ArrayList<>();
            wps.add(node("起点", lat1, lon1));
            wps.add(node("终点", lat2, lon2));
            RoutingContext rc = new RoutingContext();
            rc.localFunction = profilePath;
            long t0 = System.currentTimeMillis();
            RoutingEngine cr = new RoutingEngine(null, null, segDir, wps, rc);
            cr.quite = true;
            cr.doRun(timeoutMs);
            if (cr.getErrorMessage() != null) return err(cr.getErrorMessage());
            OsmTrack t = cr.getFoundTrack();
            if (t == null || t.nodes == null || t.nodes.size() < 2) return err("没有找到路线");

            JSONArray pts = new JSONArray();
            for (int i = 0; i < t.nodes.size(); i++) {
                OsmPathElement p = t.nodes.get(i);
                JSONArray a = new JSONArray();
                a.put(Math.round((p.getILat() / 1000000.0 - 90.0) * 10000000.0) / 10000000.0);
                a.put(Math.round((p.getILon() / 1000000.0 - 180.0) * 10000000.0) / 10000000.0);
                a.put(Math.round(p.getElev() * 10.0) / 10.0);
                pts.put(a);
            }
            JSONObject o = new JSONObject();
            o.put("ok", true);
            o.put("distance", t.distance);
            o.put("ascend", t.ascend);
            o.put("ms", System.currentTimeMillis() - t0);
            o.put("points", pts);
            return o.toString();
        } catch (Throwable e) {
            return err(String.valueOf(e));
        }
    }
}
