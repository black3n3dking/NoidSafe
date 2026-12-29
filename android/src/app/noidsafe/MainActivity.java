package app.noidsafe;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.ComponentName;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.graphics.Insets;
import android.net.Uri;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.Base64;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.PermissionRequest;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.webkit.RenderProcessGoneDetail;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import org.json.JSONException;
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
  private static final int MOST_PAYMENT = 2 << 20;
  private static final int MOST_LINK = 60_000;
  private final ExecutorService network = Executors.newFixedThreadPool(6);
  private static final int PICK = 1;
  private static final int CAMERA = 2;
  private WebView web;
  private PermissionRequest camera; // the page waits for the person's answer
  private int picking; // the question that waits for a file
  private static Node node; // stays when Android makes a new window for the app
  private Uri handed; // a payment file that another app opened with NoidSafe
  private volatile String linked = ""; // a link that was opened outside. The page reads it and decides what it is
  private final Runnable reveal = () -> getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);

  @Override
  protected void onCreate(Bundle state) {
    super.onCreate(state);
    if (node == null) node = new Node(getApplicationContext());
    if (!Node.inside(this)) network.execute(node::clear);
    boolean debug = (getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
    WebView.setWebContentsDebuggingEnabled(debug);
    web = new WebView(this);
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setTextZoom(100); // the page has its own proportions and its own larger size. The font setting of a phone would tear it apart
    s.setMinimumFontSize(1);
    s.setMinimumLogicalFontSize(1);
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(false);
    // A test build may talk to a server on this computer. A released build only accepts https.
    s.setMixedContentMode(debug ? WebSettings.MIXED_CONTENT_ALWAYS_ALLOW : WebSettings.MIXED_CONTENT_NEVER_ALLOW);
    web.addJavascriptInterface(new Bridge(), "NoidSafeApp");
    web.setWebViewClient(new Client());
    web.setWebChromeClient(new Camera());
    if (state == null) take(getIntent());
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
  protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    take(intent);
    if (handed != null) web.evaluateJavascript("globalThis.noidSafeHanded?.()", null);
    if (!linked.isEmpty()) web.evaluateJavascript("globalThis.noidSafeLinked?.()", null);
  }

  private void take(Intent intent) {
    boolean again = (intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0;
    Uri file = Intent.ACTION_VIEW.equals(intent.getAction()) ? intent.getData()
        : Intent.ACTION_SEND.equals(intent.getAction()) ? (Uri) intent.getParcelableExtra(Intent.EXTRA_STREAM) : null;
    if (again || file == null) return;
    if ("content".equals(file.getScheme())) handed = file;
    else if ("https".equals(file.getScheme()) || "noidsafe".equals(file.getScheme())) {
      String link = file.toString();
      if (link.length() <= MOST_LINK) linked = link;
    }
  }

  /** The bytes of a chosen file, as text. Empty if it is far too large for a payment. */
  private String load(Uri file) throws IOException {
    try (InputStream in = getContentResolver().openInputStream(file)) {
      ByteArrayOutputStream all = new ByteArrayOutputStream();
      byte[] part = new byte[16384];
      for (int n; in != null && (n = in.read(part)) > 0; ) {
        all.write(part, 0, n);
        if (all.size() > MOST_PAYMENT) return "";
      }
      return Base64.encodeToString(all.toByteArray(), Base64.NO_WRAP);
    }
  }

  @Override
  protected void onActivityResult(int request, int result, Intent data) {
    super.onActivityResult(request, result, data);
    if (request != PICK) return;
    int id = picking;
    Uri file = result == RESULT_OK && data != null ? data.getData() : null;
    network.execute(() -> {
      String text = "";
      try {
        if (file != null) text = load(file);
      } catch (IOException | RuntimeException e) { /* the page treats it like no file */ }
      answer(id, 200, text);
    });
  }

  /** Only our own page, only the camera, and only after the person said yes to Android. */
  private class Camera extends WebChromeClient {
    @Override
    public void onPermissionRequest(PermissionRequest r) {
      String[] asked = r.getResources();
      boolean video = asked.length == 1 && PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(asked[0]);
      if (!video || !HOST.equals(r.getOrigin().getHost())) {
        r.deny();
      } else if (checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
        r.grant(asked);
      } else {
        camera = r;
        requestPermissions(new String[] {Manifest.permission.CAMERA}, CAMERA);
      }
    }
  }

  @Override
  public void onRequestPermissionsResult(int request, String[] names, int[] results) {
    super.onRequestPermissionsResult(request, names, results);
    if (request != CAMERA || camera == null) return;
    boolean yes = results.length > 0 && results[0] == PackageManager.PERMISSION_GRANTED;
    if (yes) camera.grant(new String[] {PermissionRequest.RESOURCE_VIDEO_CAPTURE});
    else camera.deny();
    camera = null;
  }

  @Override
  protected void onStart() {
    super.onStart();
    node.seen(true);
  }

  @Override
  protected void onStop() {
    super.onStop();
    node.seen(false);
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

    /** Offers a signed payment to the apps that can pass it on. Quick Share works without internet. */
    @JavascriptInterface
    public void hand(String payment) {
      network.execute(() -> {
        try (FileOutputStream out = new FileOutputStream(PaymentFile.in(MainActivity.this))) {
          out.write(Base64.decode(payment, Base64.NO_WRAP));
        } catch (IOException | RuntimeException e) {
          return;
        }
        Intent send = new Intent(Intent.ACTION_SEND)
            .setType(PaymentFile.TYPE)
            .putExtra(Intent.EXTRA_STREAM, PaymentFile.ADDRESS)
            .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
        send.setClipData(ClipData.newRawUri("NoidSafe", PaymentFile.ADDRESS));
        Intent choose = Intent.createChooser(send, null)
            .putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, new ComponentName[] {getComponentName()});
        runOnUiThread(() -> startActivity(choose));
      });
    }

    /** Lets the person choose a file. */
    @JavascriptInterface
    public void pick(int id) {
      picking = id;
      Intent open = new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE).setType("*/*");
      runOnUiThread(() -> startActivityForResult(open, PICK));
    }

    /** The link that was opened outside, once. */
    @JavascriptInterface
    public String link() {
      String text = linked;
      linked = "";
      return text;
    }

    /** The payment file that was opened with NoidSafe, once. */
    @JavascriptInterface
    public String handed() {
      Uri file = handed;
      handed = null;
      try {
        return file == null ? "" : load(file);
      } catch (IOException | RuntimeException e) {
        return "";
      }
    }

    /** Keeps recovery words out of screenshots and the recent apps list. Lifted late, once the words have left the screen. */
    @JavascriptInterface
    public void secret(boolean on) {
      runOnUiThread(() -> {
        web.removeCallbacks(reveal);
        if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE); else web.postDelayed(reveal, 1500);
      });
    }

    /** Keeps the screen on while a slow phone signs, or shows a code to somebody. */
    @JavascriptInterface
    public void awake(boolean on) {
      runOnUiThread(() -> {
        if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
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
            c.setConnectTimeout(15000);
            c.setReadTimeout(45000);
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

    @JavascriptInterface
    public boolean passkeys() {
      return Passkeys.possible(MainActivity.this);
    }

    @JavascriptInterface
    public void passkeyCreate(int id, String json) {
      runOnUiThread(() -> Passkeys.create(MainActivity.this, json, text -> answer(id, 200, text)));
    }

    @JavascriptInterface
    public void passkeyGet(int id, String json) {
      runOnUiThread(() -> Passkeys.get(MainActivity.this, json, text -> answer(id, 200, text)));
    }

    /** Asks the node inside this app. */
    @JavascriptInterface
    public void askNode(int id, String body) {
      network.execute(() -> {
        try {
          answer(id, 200, node.ask(body));
        } catch (IOException | RuntimeException e) {
          answer(id, 0, "");
        }
      });
    }

    @JavascriptInterface
    public void nodeStatus(int id) {
      network.execute(() -> answer(id, 200, node.status()));
    }

    @JavascriptInterface
    public boolean hasNode() {
      return Node.inside(MainActivity.this);
    }

    /** Switches the node inside the app on or off. */
    @JavascriptInterface
    public void runNode(boolean on) {
      node.on(on);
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

    /** Loads the newest version and checks it. The page asks how far it is. */
    @JavascriptInterface
    public void updateStart(String server) {
      Updates.start(MainActivity.this, server);
    }

    @JavascriptInterface
    public String updateState() throws JSONException {
      return Updates.state();
    }

    /** Opens Android's own window that installs what was loaded. */
    @JavascriptInterface
    public void updateInstall() {
      Intent install = new Intent(Intent.ACTION_VIEW)
          .setDataAndType(UpdateFile.ADDRESS, "application/vnd.android.package-archive")
          .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
      runOnUiThread(() -> startActivity(install));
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

  static String read(InputStream in) throws IOException {
    ByteArrayOutputStream all = new ByteArrayOutputStream();
    byte[] part = new byte[16384];
    for (int n; (n = in.read(part)) > 0; ) {
      all.write(part, 0, n);
      if (all.size() > MOST) throw new IOException("Too large.");
    }
    return new String(all.toByteArray(), StandardCharsets.UTF_8);
  }

  private final long shown = SystemClock.elapsedRealtime();

  private class Client extends WebViewClient {
    /** Android takes the page away when memory runs out. Then the app starts again, locked, instead of closing. */
    @Override
    public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
      if (SystemClock.elapsedRealtime() - shown > 10_000) recreate();
      else finish(); // it would only happen again
      return true;
    }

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
