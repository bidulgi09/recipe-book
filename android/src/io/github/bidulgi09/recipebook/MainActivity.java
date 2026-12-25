package io.github.bidulgi09.recipebook;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.ClipData;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;
import android.view.PixelCopy;
import android.view.View;
import android.view.WindowManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebMessage;
import android.webkit.WebMessagePort;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import org.json.JSONException;
import org.json.JSONObject;

/** 웹앱을 띄우고, 웹이 못 하는 세 가지(화면 캡처, 파일 저장, 공유 받기)를 맡는다. */
public class MainActivity extends Activity {
  static final String ORIGIN = "https://bidulgi09.github.io", HOME = ORIGIN + "/recipe-book/";
  static final int PICK = 1, SAVE = 2;
  private final Handler ui = new Handler(Looper.getMainLooper());
  private FrameLayout root;
  private WebView web;
  private WebMessagePort port;
  private ValueCallback<Uri[]> picking;
  private View full;
  private WebChromeClient.CustomViewCallback fullDone;
  private String shared;

  @Override protected void onCreate(Bundle state) {
    super.onCreate(state);
    if ((getApplicationInfo().flags & android.content.pm.ApplicationInfo.FLAG_DEBUGGABLE) != 0) WebView.setWebContentsDebuggingEnabled(true); // 시험판에서만
    root = new FrameLayout(this);
    setContentView(root);
    if (state == null) take(getIntent());
    open();
  }

  private void open() {
    web = new WebView(this);
    root.addView(web, new FrameLayout.LayoutParams(-1, -1));
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setMediaPlaybackRequiresUserGesture(false);
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(true); // 고른 사진을 웹이 읽는 데 필요하다
    s.setUserAgentString(s.getUserAgentString() + " RecipeBookApp/1");
    web.setWebViewClient(new Client());
    web.setWebChromeClient(new Chrome());
    web.loadUrl(HOME);
  }

  private static boolean ours(Uri u) {
    return "https".equals(u.getScheme()) && "bidulgi09.github.io".equals(u.getHost()) && u.getPath() != null && u.getPath().startsWith("/recipe-book/");
  }

  private class Client extends WebViewClient {
    @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
      String scheme = r.getUrl().getScheme();
      if (!r.isForMainFrame()) return !"https".equals(scheme);
      if (ours(r.getUrl())) return false;
      if ("https".equals(scheme) || "http".equals(scheme)) {
        try { startActivity(new Intent(Intent.ACTION_VIEW, r.getUrl()).addCategory(Intent.CATEGORY_BROWSABLE)); } catch (ActivityNotFoundException e) { /* 열 앱이 없다 */ }
      }
      return true;
    }
    @Override public void onPageFinished(WebView v, String url) {
      if (!ours(Uri.parse(url))) return;
      // 유튜브 같은 안쪽 프레임에는 닿지 않게, 맨 위 페이지에만 통로를 건넨다
      WebMessagePort[] pair = v.createWebMessageChannel();
      port = pair[0];
      port.setWebMessageCallback(new WebMessagePort.WebMessageCallback() {
        @Override public void onMessage(WebMessagePort p, WebMessage m) { hear(m.getData()); }
      });
      v.postWebMessage(new WebMessage("recipe-app", new WebMessagePort[] {pair[1]}), Uri.parse(ORIGIN));
    }
    @Override public void onReceivedError(WebView v, WebResourceRequest r, WebResourceError e) {
      if (!r.isForMainFrame()) return;
      v.loadDataWithBaseURL(null, "<meta name=viewport content='width=device-width'><body style='font:17px sans-serif;padding:32px 24px;line-height:1.6'><b>인터넷에 연결되지 않았어요.</b><br>연결을 확인하고 다시 눌러 주세요.<p><a href='" + HOME + "' style='color:#111'>다시 열기</a>", "text/html", "utf-8", null);
    }
    @Override public boolean onRenderProcessGone(WebView v, RenderProcessGoneDetail d) {
      root.removeView(v); v.destroy(); port = null; open();
      return true;
    }
  }

  private class Chrome extends WebChromeClient {
    @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> done, FileChooserParams p) {
      if (picking != null) picking.onReceiveValue(null);
      picking = done;
      StringBuilder types = new StringBuilder();
      for (String t : p.getAcceptTypes()) for (String one : t.split(",")) if (one.startsWith("image/") || one.startsWith("video/")) types.append(types.length() > 0 ? "," : "").append(one.trim());
      Intent i = new Intent(Intent.ACTION_GET_CONTENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
      if (types.length() > 0) i.putExtra(Intent.EXTRA_MIME_TYPES, types.toString().split(","));
      i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, p.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
      try { startActivityForResult(i, PICK); } catch (ActivityNotFoundException e) { picking = null; return false; }
      return true;
    }
    @Override public void onShowCustomView(View v, CustomViewCallback cb) {
      if (full != null) { cb.onCustomViewHidden(); return; }
      full = v; fullDone = cb;
      v.setBackgroundColor(0xff000000);
      root.addView(v, new FrameLayout.LayoutParams(-1, -1));
      getWindow().addFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
      root.setSystemUiVisibility(View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY);
    }
    @Override public void onHideCustomView() {
      if (full == null) return;
      root.removeView(full); full = null; fullDone = null;
      getWindow().clearFlags(WindowManager.LayoutParams.FLAG_FULLSCREEN);
      root.setSystemUiVisibility(0);
    }
  }

  /* ---------- 웹과 주고받기 ---------- */
  private void hear(String data) {
    try {
      JSONObject j = new JSONObject(data);
      switch (j.getString("op")) {
        case "ready": giveShared(); break;
        case "awake": if (j.getBoolean("on")) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); break;
        case "shot": shot(j); break;
        case "chunk": try (OutputStream o = new FileOutputStream(temp(), !j.optBoolean("first"))) { o.write(j.getString("text").getBytes(StandardCharsets.UTF_8)); } break;
        case "save": startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("application/json").putExtra(Intent.EXTRA_TITLE, j.getString("name")), SAVE); break;
        default:
      }
    } catch (JSONException | IOException | ActivityNotFoundException e) { say("saved", false); }
  }
  private File temp() { return new File(getCacheDir(), "backup.json"); }
  private void say(String key, Object value) {
    if (port == null) return;
    try { port.postMessage(new WebMessage(new JSONObject().put(key, value).toString())); } catch (JSONException | IllegalStateException e) { /* 페이지가 바뀌었다 */ }
  }
  private void reply(int id, String img) {
    if (port == null) return;
    try { port.postMessage(new WebMessage(new JSONObject().put("id", id).put("img", img).toString())); } catch (JSONException | IllegalStateException e) { /* 페이지가 바뀌었다 */ }
  }
  /** 화면에 보이는 네모를 그대로 찍는다. 좌표는 웹뷰 안의 픽셀이다. */
  private void shot(JSONObject j) throws JSONException {
    final int id = j.getInt("id");
    int[] at = new int[2];
    web.getLocationInWindow(at);
    int x = Math.max(0, j.getInt("x")), y = Math.max(0, j.getInt("y"));
    Rect r = new Rect(at[0] + x, at[1] + y, at[0] + Math.min(web.getWidth(), x + j.getInt("w")), at[1] + Math.min(web.getHeight(), y + j.getInt("h")));
    if (r.width() < 40 || r.height() < 40) { reply(id, ""); return; }
    final Bitmap b = Bitmap.createBitmap(r.width(), r.height(), Bitmap.Config.ARGB_8888);
    try {
      PixelCopy.request(getWindow(), r, b, code -> {
        if (code != PixelCopy.SUCCESS) { reply(id, ""); return; }
        ByteArrayOutputStream o = new ByteArrayOutputStream();
        b.compress(Bitmap.CompressFormat.JPEG, 88, o);
        reply(id, Base64.encodeToString(o.toByteArray(), Base64.NO_WRAP));
      }, ui);
    } catch (IllegalArgumentException e) { reply(id, ""); }
  }

  /* ---------- 공유 받기 ---------- */
  private void take(Intent i) {
    if (i != null && Intent.ACTION_SEND.equals(i.getAction())) shared = i.getStringExtra(Intent.EXTRA_TEXT);
  }
  private void giveShared() { if (shared != null && port != null) { say("share", shared); shared = null; } }
  @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); take(i); giveShared(); }

  @Override protected void onActivityResult(int code, int result, Intent data) {
    if (code == PICK && picking != null) {
      Uri[] out = null;
      if (result == RESULT_OK && data != null) {
        ClipData c = data.getClipData();
        if (c != null) { out = new Uri[c.getItemCount()]; for (int i = 0; i < out.length; i++) out[i] = c.getItemAt(i).getUri(); }
        else if (data.getData() != null) out = new Uri[] {data.getData()};
      }
      picking.onReceiveValue(out); picking = null;
    } else if (code == SAVE) {
      if (result != RESULT_OK || data == null || data.getData() == null) { temp().delete(); return; }
      final Uri to = data.getData();
      new Thread(() -> {
        boolean ok = true;
        try (InputStream in = new FileInputStream(temp()); OutputStream o = getContentResolver().openOutputStream(to, "w")) {
          byte[] buf = new byte[65536]; int n; while ((n = in.read(buf)) > 0) o.write(buf, 0, n);
        } catch (IOException | RuntimeException e) { ok = false; }
        temp().delete();
        final boolean done = ok; ui.post(() -> say("saved", done));
      }).start();
    }
  }

  @Override public void onBackPressed() {
    if (full != null) { fullDone.onCustomViewHidden(); return; }
    if (web.canGoBack()) web.goBack(); else moveTaskToBack(true);
  }
  @Override protected void onDestroy() { root.removeAllViews(); web.destroy(); super.onDestroy(); }
}
