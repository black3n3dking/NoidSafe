package app.noidsafe;

import android.content.Context;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;
import org.json.JSONException;
import org.json.JSONObject;

/** Loads a newer NoidSafe from the project's releases on GitHub. Only an app with this name and this signature is ever offered to Android. */
final class Updates {
  private static final int MOST = 256 << 20; // bytes of an app
  /** Both ways to ask. Android 9, 10 and 13 only know the older one for an app that is still a file. */
  private static final int SIGNERS = PackageManager.GET_SIGNING_CERTIFICATES | PackageManager.GET_SIGNATURES;

  private static final int PATIENCE = 20; // tries in a row that bring nothing, about four minutes, before the person is asked

  /** Trying again would not help. */
  private static final class Refused extends IOException {
    Refused(String why) {
      super(why);
    }
  }

  private static boolean busy;
  private static volatile String stage = ""; // load, wait, check, ready or failed
  private static volatile String problem = "";
  private static volatile long got, total;

  /** What the newest release says about itself. */
  static String latest() throws Exception {
    HttpURLConnection c = open(BuildInfo.RELEASES + "/latest/download/latest.json", 0);
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    try (InputStream in = c.getInputStream()) {
      byte[] part = new byte[4096];
      for (int n; (n = in.read(part)) > 0; ) {
        out.write(part, 0, n);
        if (out.size() > 64 << 10) throw new Refused("Too large.");
      }
    } finally {
      c.disconnect();
    }
    String version = new JSONObject(out.toString("UTF-8")).getString("version");
    if (!version.matches("\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}")) throw new Refused("Not a version.");
    return version;
  }

  /** How far it is, for the page. */
  static String state() throws JSONException {
    return new JSONObject().put("stage", stage).put("got", got).put("total", total).put("problem", problem).toString();
  }

  /** Loads the newest app of the same kind, with or without the node, unless that is happening already. */
  static synchronized void start(Context context, String server) {
    if (busy) return;
    busy = true;
    problem = "";
    got = total = 0;
    stage = "load";
    new Thread(() -> run(context.getApplicationContext(), server)).start();
  }

  private static void run(Context context, String server) {
    try {
      File file = file(context);
      for (int tries = 0; ; tries++) {
        fetch(context, file, server);
        stage = "check";
        if (ours(context, file)) break;
        file.delete();
        if (tries > 0) throw new SecurityException("The file is damaged or not signed by NoidSafe, so it was deleted.");
        got = 0;
        stage = "load"; // once more from the start, in case only the way here was bad
      }
      stage = "ready";
    } catch (SecurityException e) {
      fail(e.getMessage());
    } catch (Refused e) {
      fail("The update is not available right now. Try again later.");
    } catch (Exception e) {
      fail("No connection. What was loaded is kept.");
    } finally {
      synchronized (Updates.class) {
        busy = false;
      }
    }
  }

  private static void fail(String why) {
    problem = why;
    stage = "failed";
  }

  /** Goes on where the last try stopped, also after the app was closed. Our server first, and GitHub whenever that brings nothing. */
  private static void fetch(Context context, File file, String server) throws Exception {
    File part = null;
    boolean ours = !server.isEmpty();
    for (int idle = 0; ; ) {
      long before = part == null ? 0 : part.length();
      try {
        if (part == null) {
          String version = latest();
          if (version.equals(versionOf(context, file))) return; // loaded before the app was closed
          String name = BuildInfo.LITE ? "NoidSafe-Lite_" + version : "NoidSafe_" + version + "_node";
          part = new File(context.getCacheDir(), name + ".part");
          forgetOthers(context, part);
          before = part.length();
        }
        String apk = part.getName().replace(".part", ".apk");
        String github = BuildInfo.RELEASES + "/download/v" + apk.split("_|\\.apk")[1] + "/" + apk;
        resume(ours ? server + "/download/" + apk + "/data" : github, part);
        file.delete();
        if (!part.renameTo(file)) throw new Refused("No place.");
        return;
      } catch (IOException e) {
        if (e instanceof Refused && (!ours || part == null)) throw e;
        if (part != null && part.length() == before) ours = !ours && !server.isEmpty();
        if (e instanceof Refused) continue;
        idle = part != null && part.length() > before ? 0 : idle + 1;
        if (idle >= PATIENCE) throw e;
        stage = "wait";
        Thread.sleep(Math.min(15, 1 + 2 * idle) * 1000L);
        stage = "load";
      }
    }
  }

  private static String versionOf(Context context, File file) {
    PackageInfo info = file.exists() ? context.getPackageManager().getPackageArchiveInfo(file.getPath(), 0) : null;
    return info == null ? null : info.versionName;
  }

  private static void forgetOthers(Context context, File part) {
    File[] all = context.getCacheDir().listFiles((folder, name) -> name.endsWith(".part"));
    if (all != null) for (File other : all) if (!other.equals(part)) other.delete();
  }

  private static void resume(String address, File part) throws IOException {
    long from = part.length();
    HttpURLConnection c = open(address, from);
    try {
      int status = c.getResponseCode();
      String range = c.getHeaderField("Content-Range"); // bytes 100-199/200
      if (status == 416) {
        if (range != null && range.endsWith("/" + from)) return; // all of it is here already
        part.delete();
        throw new IOException("Starts again.");
      }
      boolean more = status == 206 && range != null && range.startsWith("bytes " + from + "-");
      if (status == 206 && !more) throw new IOException("Another part.");
      if (!more) from = 0;
      long size = c.getContentLengthLong();
      if (size < 0) throw new Refused("No size.");
      total = from + size;
      got = from;
      if (total > MOST) throw new Refused("Too large.");
      try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(part, more)) {
        byte[] piece = new byte[16384];
        for (int n; (n = in.read(piece)) > 0 && got + n <= total; got += n) out.write(piece, 0, n);
      }
      if (part.length() != total) throw new IOException("It broke off.");
    } finally {
      c.disconnect();
    }
  }

  static File file(Context context) {
    return new File(context.getCacheDir(), "NoidSafe.apk");
  }

  /** The same app, a higher version, and the same signature as the one that is running. Android checks the signature again. */
  private static boolean ours(Context context, File file) throws Exception {
    PackageManager all = context.getPackageManager();
    PackageInfo now = all.getPackageInfo(context.getPackageName(), SIGNERS);
    PackageInfo next = all.getPackageArchiveInfo(file.getPath(), SIGNERS);
    if (next == null || !now.packageName.equals(next.packageName)) return false;
    if (next.getLongVersionCode() <= now.getLongVersionCode()) return false;
    Set<Signature> a = signers(now), b = signers(next);
    return !a.isEmpty() && a.equals(b);
  }

  private static Set<Signature> signers(PackageInfo app) {
    Signature[] found = app.signingInfo != null ? app.signingInfo.getApkContentsSigners() : app.signatures;
    return found == null ? Set.of() : new HashSet<>(Arrays.asList(found));
  }

  /** GitHub hands its files out from a second address, so a few redirects are followed, but never to somebody else. */
  private static HttpURLConnection open(String address, long from) throws IOException {
    URL url = new URL(address);
    for (int hops = 0; hops < 5; hops++) {
      if (!BuildInfo.DEBUG && !trusted(url)) throw new Refused("Not GitHub.");
      HttpURLConnection c = (HttpURLConnection) url.openConnection();
      c.setConnectTimeout(8000);
      c.setReadTimeout(20000);
      c.setInstanceFollowRedirects(false);
      c.setRequestProperty("User-Agent", "noidsafe"); // the usual one names the phone
      c.setRequestProperty("Accept-Encoding", "identity"); // otherwise its size is unknown
      if (from > 0) c.setRequestProperty("Range", "bytes=" + from + "-");
      int status;
      try {
        status = c.getResponseCode();
      } catch (IOException e) {
        c.disconnect();
        throw e;
      }
      if (status == 200 || status == 206 || status == 416) return c;
      String next = c.getHeaderField("Location");
      c.disconnect();
      if (status == 404) throw new Refused("Not there.");
      if (status < 300 || status >= 400 || next == null) throw new IOException("No answer.");
      url = new URL(url, next);
    }
    throw new Refused("Too many redirects.");
  }

  private static boolean trusted(URL url) {
    String host = url.getHost();
    return "https".equals(url.getProtocol()) && (host.equals("github.com") || host.endsWith(".githubusercontent.com") || host.equals("app.noidsafe.com"));
  }

  private Updates() {}
}
