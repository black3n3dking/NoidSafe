package app.noidsafe;

import android.app.ActivityManager;
import android.content.Context;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.TimeUnit;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * The Parano1d node inside the app. It does nothing until somebody switches it on, and then runs only while the app is open. It mines
 * nothing and accepts no visitors.
 */
final class Node {
  private static final long AWAY = 60_000; // how long it goes on after the app has left the screen

  private static final long LEAST = 3_300_000_000L; // memory of a phone sold with 4 GB, as Android counts it
  private static final int ALONE = 30; // looks, two seconds apart, without a single connection

  private final Context context;
  private boolean on;
  private boolean seen;
  private long hidden;
  private Thread work;
  private volatile String stage = "";
  private volatile String problem = "";
  private volatile int port;
  private volatile int peers;

  Node(Context context) {
    this.context = context;
  }

  private static File program(Context context) {
    return new File(context.getApplicationInfo().nativeLibraryDir, "libparano1d.so");
  }

  /** There are two apps, one with the node and one without. */
  static boolean inside(Context context) {
    return program(context).exists();
  }

  /** Frees the space after somebody changed to the app without the node. Its data is public, and its own wallet is never used. */
  void clear() {
    delete(folder());
  }

  private static void delete(File f) {
    File[] files = f.listFiles();
    if (files != null) for (File x : files) delete(x);
    f.delete();
  }

  synchronized void on(boolean on) {
    this.on = on;
    problem = "";
    wake();
  }

  /** Whether the app is on the screen. */
  synchronized void seen(boolean seen) {
    this.seen = seen;
    hidden = System.currentTimeMillis();
    wake();
  }

  private void wake() {
    if (!on || !seen || work != null || !problem.isEmpty()) return;
    stage = "starting";
    work = new Thread(this::live, "node");
    work.start();
  }

  private synchronized boolean wanted() {
    return on && (seen || System.currentTimeMillis() - hidden < AWAY);
  }

  private synchronized void ended() {
    work = null;
    stage = "";
    peers = 0;
    wake(); // it may have been wanted again meanwhile
  }

  private File folder() {
    return new File(context.getNoBackupFilesDir(), "node");
  }

  /** What the page shows about it. */
  String status() {
    try {
      return new JSONObject()
          .put("stage", stage)
          .put("peers", peers)
          .put("problem", problem)
          .put("bytes", size(folder()))
          .toString();
    } catch (JSONException e) {
      return "{}";
    }
  }

  private static long size(File f) {
    File[] inside = f.listFiles();
    if (inside == null) return f.length();
    long all = 0;
    for (File x : inside) all += size(x);
    return all;
  }

  /** Asks the node on this phone. Nothing leaves the phone. */
  String ask(String body) throws IOException {
    if (port == 0) throw new IOException("Asleep.");
    HttpURLConnection c = (HttpURLConnection) new URL("http://127.0.0.1:" + port).openConnection();
    try {
      c.setConnectTimeout(3000);
      c.setReadTimeout(20000);
      c.setRequestMethod("POST");
      c.setDoOutput(true);
      c.setRequestProperty("Content-Type", "application/json");
      c.getOutputStream().write(body.getBytes(StandardCharsets.UTF_8));
      try (InputStream in = c.getInputStream()) {
        return MainActivity.read(in);
      }
    } finally {
      c.disconnect();
    }
  }

  private void live() {
    Process node = null;
    try {
      if (memory().totalMem < LEAST) {
        problem = "This phone has too little memory for a node. It takes 4 GB.";
        return;
      }
      node = start();
      follow(node);
    } catch (IOException | InterruptedException | RuntimeException e) {
      problem = "It could not start.";
    } finally {
      end(node);
      ended();
    }
  }

  private ActivityManager.MemoryInfo memory() {
    ActivityManager.MemoryInfo now = new ActivityManager.MemoryInfo();
    context.getSystemService(ActivityManager.class).getMemoryInfo(now);
    return now;
  }

  private Process start() throws IOException {
    File home = folder();
    File data = new File(home, "data");
    if (!data.isDirectory() && !data.mkdirs()) throw new IOException("There is no space for it.");
    int rpc = freePort();
    ProcessBuilder b = new ProcessBuilder(
        "/system/bin/nice", "-n", "10", // the app itself goes first
        program(context).getPath(),
        "--config", new File(home, "parano1d.toml").getPath(),
        "--data-dir", data.getPath(),
        "--p2p-listen", "127.0.0.1:" + freePort(),
        "--rpc-listen", "127.0.0.1:" + rpc);
    b.environment().put("HOME", home.getPath());
    b.environment().put("TMPDIR", context.getCacheDir().getPath());
    b.directory(home).redirectErrorStream(true).redirectOutput(new File(home, "node.log"));
    Process node = b.start();
    port = rpc;
    return node;
  }

  private void follow(Process node) throws InterruptedException {
    int alone = 0;
    for (int look = 1; wanted(); look++) {
      // Android would close the whole app for its memory. Better the node stops alone.
      if (memory().lowMemory) {
        problem = "It stopped, because this phone ran out of free memory.";
        return;
      }
      boolean gone = node.waitFor(500, TimeUnit.MILLISECONDS);
      if (!gone && look % 4 != 0) continue;
      if (gone) {
        // 137: Android took its memory back.
        problem = node.exitValue() == 137 ? "This phone has too little free memory." : "It stopped: " + lastWords(node.exitValue());
        return;
      }
      try {
        JSONObject s = new JSONObject(ask("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"paranoid_getNodeStatus\",\"params\":[]}")).getJSONObject("result");
        peers = s.optInt("p2p_connected_peers");
        // The node itself goes on saying that it is up to date after it has lost everybody who could tell.
        alone = peers > 0 ? 0 : alone + 1;
        stage = !s.optBoolean("synced") ? s.optString("sync_stage") : alone < ALONE ? "synced" : "tip";
      } catch (IOException | JSONException e) { /* it does not answer yet */ }
    }
  }

  /** The reason it gave itself: the last line it wrote. */
  private String lastWords(int code) {
    String last = "";
    try (BufferedReader r = new BufferedReader(new InputStreamReader(new FileInputStream(new File(folder(), "node.log")), StandardCharsets.UTF_8))) {
      for (String line; (line = r.readLine()) != null; ) if (!line.trim().isEmpty()) last = line.trim();
    } catch (IOException e) { /* then only the number */ }
    last = last.replaceAll("\u001B\\[[0-9;]*m", "");
    return last.isEmpty() ? "code " + code : last.substring(0, Math.min(last.length(), 160));
  }

  /** Asks it politely first, so that it can close its database. */
  private void end(Process node) {
    if (node == null) return;
    try {
      try {
        ask("{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"paranoid_stop\",\"params\":[]}");
      } catch (IOException e) { /* then without */ }
      if (!node.waitFor(8, TimeUnit.SECONDS)) node.destroy();
      if (!node.waitFor(4, TimeUnit.SECONDS)) node.destroyForcibly();
    } catch (InterruptedException e) {
      node.destroyForcibly();
    }
    port = 0;
  }

  private static int freePort() throws IOException {
    try (ServerSocket s = new ServerSocket(0, 1, InetAddress.getLoopbackAddress())) {
      return s.getLocalPort();
    }
  }
}
