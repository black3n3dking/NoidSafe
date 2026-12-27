package app.noidsafe;

import android.content.Context;
import android.net.Uri;
import java.io.File;

/** The signed payment that the person hands to somebody, for example with Quick Share. Only the app they choose can read it. */
public class PaymentFile extends UpdateFile {
  static final Uri ADDRESS = Uri.parse("content://" + BuildInfo.APP + ".payment/payment.noidpay");
  static final String TYPE = "application/octet-stream";

  static File in(Context context) {
    return new File(context.getCacheDir(), "payment.noidpay");
  }

  @Override
  Uri address() {
    return ADDRESS;
  }

  @Override
  File file(Context context) {
    return in(context);
  }

  @Override
  public String getType(Uri uri) {
    return TYPE;
  }
}
