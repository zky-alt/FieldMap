package com.dshgo.fieldmap;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

public class LockScreenActivity extends Activity {

    private Handler handler;
    private ImageView cardImg;
    private TextView tvStatus;
    private TextView btnPause;
    private final Runnable ticker = new Runnable() {
        @Override public void run() {
            refreshCard();
            if (handler != null) handler.postDelayed(this, 1500);
        }
    };

    private int dp(int v) {
        return Math.round(TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v, getResources().getDisplayMetrics()));
    }

    private GradientDrawable pillBg(int fill, int stroke, int radiusDp) {
        GradientDrawable gd = new GradientDrawable();
        gd.setColor(fill);
        gd.setCornerRadius(dp(radiusDp));
        if (stroke != 0) gd.setStroke(dp(1), stroke);
        return gd;
    }

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(false);
        } else {
            getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
        }
        getWindow().setStatusBarColor(Color.parseColor("#111513"));
        getWindow().setNavigationBarColor(Color.parseColor("#111513"));

        handler = new Handler(Looper.getMainLooper());

        LinearLayout root = new LinearLayout(this);
        root.setOrientation(LinearLayout.VERTICAL);
        root.setBackgroundColor(Color.parseColor("#111513"));
        root.setPadding(dp(18), dp(48), dp(18), dp(36));
        root.setGravity(Gravity.CENTER_VERTICAL);

        // Card container
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setBackground(pillBg(Color.parseColor("#1B211E"), Color.argb(40, 255, 255, 255), 18));
        card.setPadding(dp(16), dp(16), dp(16), dp(16));

        // Header row
        LinearLayout head = new LinearLayout(this);
        head.setOrientation(LinearLayout.HORIZONTAL);
        head.setGravity(Gravity.CENTER_VERTICAL);

        TextView title = new TextView(this);
        title.setText("山脊 · 锁屏户外卡片");
        title.setTextColor(Color.parseColor("#EEF2F0"));
        title.setTextSize(15);
        title.getPaint().setFakeBoldText(true);
        LinearLayout.LayoutParams lpTitle = new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1f);
        head.addView(title, lpTitle);

        tvStatus = new TextView(this);
        tvStatus.setText("记录中");
        tvStatus.setTextColor(Color.parseColor("#70A77B"));
        tvStatus.setTextSize(12);
        tvStatus.setPadding(dp(10), dp(4), dp(10), dp(4));
        tvStatus.setBackground(pillBg(Color.argb(38, 112, 167, 123), Color.argb(90, 112, 167, 123), 20));
        head.addView(tvStatus);
        card.addView(head);

        // Live telemetry + mini-track bitmap
        cardImg = new ImageView(this);
        cardImg.setScaleType(ImageView.ScaleType.FIT_CENTER);
        cardImg.setAdjustViewBounds(true);
        LinearLayout.LayoutParams lpImg = new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, dp(170));
        lpImg.topMargin = dp(14);
        lpImg.bottomMargin = dp(14);
        card.addView(cardImg, lpImg);

        // 3 Quick Action Buttons: Pause/Resume | Quick Waypoint | Open Map
        LinearLayout btns = new LinearLayout(this);
        btns.setOrientation(LinearLayout.HORIZONTAL);
        btns.setGravity(Gravity.CENTER);

        btnPause = makeBtn("暂停", Color.parseColor("#2A322D"), Color.parseColor("#EEF2F0"));
        btnPause.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                GpsService gs = GpsService.cur;
                if (gs != null && gs.recording) {
                    Intent it = new Intent(LockScreenActivity.this, GpsService.class)
                        .setAction(gs.paused ? "resume" : "pause");
                    startService(it);
                    handler.postDelayed(new Runnable() { @Override public void run() { refreshCard(); } }, 200);
                }
            }
        });

        TextView btnWpt = makeBtn("快捷打点", Color.parseColor("#2A322D"), Color.parseColor("#D4B66C"));
        btnWpt.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                Intent it = new Intent(LockScreenActivity.this, GpsService.class).setAction("quick_wpt");
                startService(it);
                tvStatus.setText("已打点");
            }
        });

        TextView btnMap = makeBtn("进入地图", Color.parseColor("#70A77B"), Color.parseColor("#0F1512"));
        btnMap.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                Intent it = new Intent(LockScreenActivity.this, MainActivity.class);
                it.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP);
                startActivity(it);
                finish();
            }
        });

        LinearLayout.LayoutParams bLp = new LinearLayout.LayoutParams(0, dp(46), 1f);
        bLp.setMargins(dp(4), 0, dp(4), 0);
        btns.addView(btnPause, bLp);
        btns.addView(btnWpt, bLp);
        btns.addView(btnMap, bLp);
        card.addView(btns);

        // Dismiss hint
        TextView btnClose = new TextView(this);
        btnClose.setText("收起卡片（回到系统锁屏）");
        btnClose.setTextColor(Color.argb(135, 238, 242, 240));
        btnClose.setTextSize(12);
        btnClose.setGravity(Gravity.CENTER);
        btnClose.setPadding(0, dp(16), 0, dp(4));
        btnClose.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { finish(); } });
        card.addView(btnClose);

        root.addView(card, new LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT));
        setContentView(root);
        refreshCard();
    }

    private TextView makeBtn(String label, int bg, int fg) {
        TextView tv = new TextView(this);
        tv.setText(label);
        tv.setTextColor(fg);
        tv.setTextSize(13.5f);
        tv.getPaint().setFakeBoldText(true);
        tv.setGravity(Gravity.CENTER);
        tv.setBackground(pillBg(bg, Color.argb(30, 255, 255, 255), 12));
        return tv;
    }

    private void refreshCard() {
        GpsService gs = GpsService.cur;
        if (gs == null || !gs.recording) {
            finish();
            return;
        }
        tvStatus.setText(gs.paused ? "已暂停" : "记录中");
        tvStatus.setTextColor(Color.parseColor(gs.paused ? "#D4B66C" : "#70A77B"));
        btnPause.setText(gs.paused ? "继续" : "暂停");
        Bitmap bmp = gs.renderLiveActivityBitmap();
        if (bmp != null) cardImg.setImageBitmap(bmp);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (handler != null) {
            handler.removeCallbacks(ticker);
            handler.post(ticker);
        }
    }

    @Override
    protected void onPause() {
        super.onPause();
        if (handler != null) handler.removeCallbacks(ticker);
    }
}
