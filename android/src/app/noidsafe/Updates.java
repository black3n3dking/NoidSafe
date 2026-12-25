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
import org.json.JSONObject;

/** Loads a newer NoidSafe from the project's releases on GitHub. Only an app with this name and this signature is ever offered to Android. */
final class Updates {
  private static final int MOST = 256 << 20; // bytes of an app
  /** Both ways to ask. Android 9, 10 and 13 only know the older one for an app that is still a file. */
  private static final int SIGNERS = PackageManager.GET_SIGNING_CERTIFICATES | PackageManager.GET_SIGNATURES;

  /** What the newest release says about itself. */
  static String latest() throws Exception {
    ByteArrayOutputStream out = new ByteArrayOutputStream();
    load(BuildInfo.RELEASES + "/latest/download/latest.json", out, 64 << 10);
    String version = new JSONObject(out.toString("UTF-8")).getString("version");
    if (!version.matches("\\d{1,3}\\.\\d{1,3}\\.\\d{1,3}")) throw new IOException("Not a version.");
    return version;
  }

  /** The newest app of the same kind, with or without the node, ready to be installed. */
  static File download(Context context) throws Exception {
    String version = latest();
    File file = file(context);
    try (OutputStream out = new FileOutputStream(file)) {
      String kind = Node.inside(context) ? "_node" : "";
      load(BuildInfo.RELEASES + "/download/v" + version + "/NoidSafe_" + version + kind + ".apk", out, MOST);
    } catch (IOException e) {
      file.delete(); // half an app is only in the way
      throw e;
    }
    if (!ours(context, file)) {
      file.delete();
      throw new SecurityException("The new version is not signed by NoidSafe, so it was thrown away.");
    }
    return file;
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
  private static void load(String address, OutputStream out, int most) throws IOException {
    URL url = new URL(address);
    for (int hops = 0; hops < 5; hops++) {
      if (!BuildInfo.DEBUG && !trusted(url)) throw new IOException("Not GitHub.");
      HttpURLConnection c = (HttpURLConnection) url.openConnection();
      try {
        c.setConnectTimeout(8000);
        c.setReadTimeout(30000);
        c.setInstanceFollowRedirects(false);
        c.setRequestProperty("User-Agent", "noidsafe"); // the usual one names the phone
        int status = c.getResponseCode();
        if (status >= 300 && status < 400) {
          url = new URL(url, c.getHeaderField("Location"));
          continue;
        }
        if (status != 200) throw new IOException("No answer.");
        try (InputStream in = c.getInputStream()) {
          byte[] part = new byte[16384];
          int size = 0;
          for (int n; (n = in.read(part)) > 0; ) {
            if ((size += n) > most) throw new IOException("Too large.");
            out.write(part, 0, n);
          }
        }
        return;
      } finally {
        c.disconnect();
      }
    }
    throw new IOException("Too many redirects.");
  }

  private static boolean trusted(URL url) {
    String host = url.getHost();
    return "https".equals(url.getProtocol()) && (host.equals("github.com") || host.endsWith(".githubusercontent.com"));
  }

  private Updates() {}
}
