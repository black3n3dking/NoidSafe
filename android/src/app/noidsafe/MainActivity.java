package app.noidsafe;

import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONObject;

/** Shows the NoidSafe web app from files inside this package. Only blockchain data and the sealed list come from the network. */
public class MainActivity extends Activity {
  private static final String HOST = "noidsafe.app.internal"; // answered from this package, never from the internet
  /** Closes the top dialog (1), or says whether this is the first page (2) or another one (3). */
  private static final String BACK = "(() => {"
      + "const open = [...document.querySelectorAll('dialog[open]')].pop();"
      + "if (open) { open.close(); return 1; }"
      + "return location.pathname === '/' ? 2 : 3;"
      + "})()";
  private static final int MOST = 8 << 20; // bytes of one answer
  private final ExecutorService network = Executors.newFixedThreadPool(6);
  private WebView web;
  private final Runnable reveal = () -> getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);

  @Override
  protected void onCreate(Bundle state) {
    super.onCreate(state);
    boolean debug = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
    WebView.setWebContentsDebuggingEnabled(debug);
    web = new WebView(this);
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(false);
    // A test build may talk to a server on this computer. A released build only accepts https.
    s.setMixedContentMode(debug ? WebSettings.MIXED_CONTENT_ALWAYS_ALLOW : WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    web.addJavascriptInterface(new Bridge(), "NoidSafeApp");
    web.setWebViewClient(new Client());
    web.setOnApplyWindowInsetsListener((v, insets) -> {
      if (android.os.Build.VERSION.SDK_INT >= 30) {
        Insets i = insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
        ((View) v.getParent()).setPadding(i.left, i.top, i.right, i.bottom);
        return WindowInsets.CONSUMED;
      }
      return v.onApplyWindowInsets(insets);
    });
    setContentView(web);
    // No other app may draw over NoidSafe, or catch or fake taps through a window on top of it.
    web.setFilterTouchesWhenObscured(true);
    if (android.os.Build.VERSION.SDK_INT >= 31) getWindow().setHideOverlayWindows(true);
    look(true); // the page says so if the person chose light
    if (state == null || web.restoreState(state) == null) web.loadUrl("https://" + HOST + "/");
    if (android.os.Build.VERSION.SDK_INT >= 33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(0, this::back);
  }

  @Override
  protected void onSaveInstanceState(Bundle out) {
    super.onSaveInstanceState(out);
    web.saveState(out);
  }

  @Override
  public void onBackPressed() {
    back();
  }

  /** Close what is on top, or go back, or leave the app. */
  private void back() {
    web.evaluateJavascript(BACK, r -> {
      if ("2".equals(r) || ("3".equals(r) && !web.canGoBack())) moveTaskToBack(true);
      else if ("3".equals(r)) web.goBack();
    });
  }

  private void look(boolean dark) {
    int color = dark ? Color.rgb(0x0D, 0x0D, 0x0D) : Color.rgb(0xF4, 0xF4, 0xF4);
    getWindow().getDecorView().setBackgroundColor(color);
    ((View) web.getParent()).setBackgroundColor(color);
    web.setBackgroundColor(color);
    if (android.os.Build.VERSION.SDK_INT >= 30) {
      int bars = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
      getWindow().getInsetsController().setSystemBarsAppearance(dark ? 0 : bars, bars);
    }
  }

  private class Bridge {
    @JavascriptInterface
    public void copy(String text) {
      runOnUiThread(() -> {
        ClipData clip = ClipData.newPlainText("NoidSafe", text);
        getSystemService(ClipboardManager.class).setPrimaryClip(clip);
      });
    }

    @JavascriptInterface
    public void share(String text) {
      Intent send = new Intent(Intent.ACTION_SEND).setType("text/plain").putExtra(Intent.EXTRA_TEXT, text);
      runOnUiThread(() -> startActivity(Intent.createChooser(send, null)));
    }

    /** Keeps recovery words out of screenshots and the recent apps list. Lifted late, once the words have left the screen. */
    @JavascriptInterface
    public void secret(boolean on) {
      runOnUiThread(() -> {
        web.removeCallbacks(reveal);
        if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE); else web.postDelayed(reveal, 1500);
      });
    }

    /** Asks a node, because nodes do not answer web pages. A question without a body is a plain read. */
    @JavascriptInterface
    public void ask(int id, String url, String body) {
      network.execute(() -> {
        int status = 0;
        String text = "";
        try {
          HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
          try {
            if (!BuildInfo.DEBUG && !"https".equals(c.getURL().getProtocol())) throw new IOException("Only https.");
            c.setConnectTimeout(8000);
            c.setReadTimeout(20000);
            c.setInstanceFollowRedirects(false);
            c.setRequestProperty("User-Agent", "noidsafe"); // the usual one names the phone
            if (body != null) {
              c.setRequestMethod("POST");
              c.setDoOutput(true);
              c.setRequestProperty("Content-Type", "application/json");
              c.getOutputStream().write(body.getBytes(StandardCharsets.UTF_8));
            }
            int answered = c.getResponseCode();
            InputStream in = answered < 400 ? c.getInputStream() : c.getErrorStream();
            if (in != null) text = read(in);
            status = answered;
          } finally {
            c.disconnect();
          }
        } catch (IOException | RuntimeException e) {
          text = ""; // a status of 0 says that there was no answer
        }
        answer(id, status, text);
      });
    }

    /** The newest version on GitHub. */
    @JavascriptInterface
    public void latest(int id) {
      network.execute(() -> {
        try {
          answer(id, 200, Updates.latest());
        } catch (Exception e) {
          answer(id, 0, "");
        }
      });
    }

    /** Loads the newest version, checks it, and opens Android's own window that installs it. */
    @JavascriptInterface
    public void update(int id) {
      network.execute(() -> {
        try {
          Updates.download(MainActivity.this);
          Intent install = new Intent(Intent.ACTION_VIEW)
              .setDataAndType(UpdateFile.ADDRESS, "application/vnd.android.package-archive")
              .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
          runOnUiThread(() -> startActivity(install));
          answer(id, 200, "");
        } catch (SecurityException e) {
          answer(id, 403, e.getMessage());
        } catch (Exception e) {
          answer(id, 0, "");
        }
      });
    }

    @JavascriptInterface
    public void dark(boolean on) {
      runOnUiThread(() -> look(on));
    }
  }

  private void answer(int id, int status, String text) {
    String call = "globalThis.noidSafeAnswer?.(" + id + "," + status + "," + JSONObject.quote(text) + ")";
    runOnUiThread(() -> web.evaluateJavascript(call, null));
  }

  private static String read(InputStream in) throws IOException {
    ByteArrayOutputStream all = new ByteArrayOutputStream();
    byte[] part = new byte[16384];
    for (int n; (n = in.read(part)) > 0; ) {
      all.write(part, 0, n);
      if (all.size() > MOST) throw new IOException("Too large.");
    }
    return new String(all.toByteArray(), StandardCharsets.UTF_8);
  }

  private class Client extends WebViewClient {
    @Override
    public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest r) {
      if (HOST.equals(r.getUrl().getHost())) return false;
      try {
        if ("https".equals(r.getUrl().getScheme())) startActivity(new Intent(Intent.ACTION_VIEW, r.getUrl()));
        else if ("mailto".equals(r.getUrl().getScheme())) startActivity(new Intent(Intent.ACTION_SENDTO, r.getUrl()));
      } catch (android.content.ActivityNotFoundException e) { /* no app for it; the page also offers to copy the address */ }
      return true;
    }
    @Override
    public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest r) {
      Uri u = r.getUrl();
      if (!HOST.equals(u.getHost())) return null;
      // Pages have no dot in their address, and all of them are the same file. See js/pages.js.
      String path = u.getPath() == null || !u.getPath().contains(".") ? "/index.html" : u.getPath();
      Map<String, String> head = new HashMap<>();
      head.put("Content-Security-Policy", BuildInfo.CSP);
      head.put("X-Content-Type-Options", "nosniff");
      head.put("Cache-Control", "no-cache");
      String encoding = path.endsWith(".png") || path.endsWith(".wasm") ? null : "utf-8";
      try {
        return new WebResourceResponse(type(path), encoding, 200, "OK", head, getAssets().open("public" + path));
      } catch (IOException e) {
        return new WebResourceResponse("text/plain", "utf-8", 404, "Not found", head, new ByteArrayInputStream(new byte[0]));
      }
    }
  }

  private static String type(String p) {
    if (p.endsWith(".html")) return "text/html";
    if (p.endsWith(".js")) return "text/javascript";
    if (p.endsWith(".css")) return "text/css";
    if (p.endsWith(".svg")) return "image/svg+xml";
    if (p.endsWith(".wasm")) return "application/wasm";
    if (p.endsWith(".webmanifest")) return "application/manifest+json";
    return "application/octet-stream";
  }
}
