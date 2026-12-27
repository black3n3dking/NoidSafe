package app.noidsafe;

import android.app.Activity;
import android.app.KeyguardManager;
import android.credentials.CreateCredentialException;
import android.credentials.CreateCredentialRequest;
import android.credentials.CreateCredentialResponse;
import android.credentials.CredentialManager;
import android.credentials.CredentialOption;
import android.credentials.GetCredentialException;
import android.credentials.GetCredentialRequest;
import android.credentials.GetCredentialResponse;
import android.os.Build;
import android.os.Bundle;
import android.os.OutcomeReceiver;
import java.util.function.Consumer;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * Passkeys for the page, because a page inside an app has none. Android 14 and newer can do this without an extra library. The names
 * below are the ones that Google's library uses, and password managers expect them. The website lists this app in
 * .well-known/assetlinks.json, so a passkey works on the website and in the app.
 */
final class Passkeys {
  private static final String NAMES = "androidx.credentials.";
  private static final String TYPE = NAMES + "TYPE_PUBLIC_KEY_CREDENTIAL";
  private static final String SUBTYPE = NAMES + "BUNDLE_KEY_SUBTYPE";
  private static final String REQUEST = NAMES + "BUNDLE_KEY_REQUEST_JSON";

  private Passkeys() {}

  static boolean possible(Activity activity) {
    return Build.VERSION.SDK_INT >= 34
        && activity.getSystemService(CredentialManager.class) != null
        && activity.getSystemService(KeyguardManager.class).isDeviceSecure();
  }

  /** `tell` gets the answer in the words of the web standard, or {"error": "…"} with the name a browser would use. */
  static void create(Activity activity, String json, Consumer<String> tell) {
    if (Build.VERSION.SDK_INT < 34) {
      tell.accept(error("NotSupportedError"));
      return;
    }
    try {
      JSONObject user = new JSONObject(json).getJSONObject("user");
      Bundle shown = new Bundle();
      shown.putCharSequence(NAMES + "BUNDLE_KEY_USER_ID", user.getString("name"));
      shown.putCharSequence(NAMES + "BUNDLE_KEY_USER_DISPLAY_NAME", user.getString("displayName"));
      Bundle data = data("BUNDLE_VALUE_SUBTYPE_CREATE_PUBLIC_KEY_CREDENTIAL_REQUEST", json);
      data.putBundle(NAMES + "BUNDLE_KEY_REQUEST_DISPLAY_INFO", shown);
      CreateCredentialRequest request =
          new CreateCredentialRequest.Builder(TYPE, data, data).setAlwaysSendAppInfoToProvider(true).build();
      activity.getSystemService(CredentialManager.class).createCredential(activity, request, null, activity.getMainExecutor(),
          new OutcomeReceiver<CreateCredentialResponse, CreateCredentialException>() {
            @Override
            public void onResult(CreateCredentialResponse answer) {
              tell.accept(answer(answer.getData(), "BUNDLE_KEY_REGISTRATION_RESPONSE_JSON"));
            }

            @Override
            public void onError(CreateCredentialException e) {
              tell.accept(error(name(e.getType())));
            }
          });
    } catch (JSONException | RuntimeException e) {
      tell.accept(error("NotSupportedError"));
    }
  }

  static void get(Activity activity, String json, Consumer<String> tell) {
    if (Build.VERSION.SDK_INT < 34) {
      tell.accept(error("NotSupportedError"));
      return;
    }
    try {
      Bundle data = data("BUNDLE_VALUE_SUBTYPE_GET_PUBLIC_KEY_CREDENTIAL_OPTION", json);
      GetCredentialRequest request = new GetCredentialRequest.Builder(new Bundle())
          .addCredentialOption(new CredentialOption.Builder(TYPE, data, data).build())
          .build();
      activity.getSystemService(CredentialManager.class).getCredential(activity, request, null, activity.getMainExecutor(),
          new OutcomeReceiver<GetCredentialResponse, GetCredentialException>() {
            @Override
            public void onResult(GetCredentialResponse answer) {
              tell.accept(answer(answer.getCredential().getData(), "BUNDLE_KEY_AUTHENTICATION_RESPONSE_JSON"));
            }

            @Override
            public void onError(GetCredentialException e) {
              tell.accept(error(name(e.getType())));
            }
          });
    } catch (RuntimeException e) {
      tell.accept(error("NotSupportedError"));
    }
  }

  private static Bundle data(String kind, String json) {
    Bundle data = new Bundle();
    data.putString(SUBTYPE, NAMES + kind);
    data.putString(REQUEST, json);
    return data;
  }

  private static String answer(Bundle data, String key) {
    String json = data.getString(NAMES + key);
    return json == null ? error("NotSupportedError") : json;
  }

  private static String name(String type) {
    if (type.contains("NO_CREDENTIAL")) return "NotFoundError";
    boolean stopped = type.contains("CANCELED") || type.contains("INTERRUPTED") || type.contains("NOT_ALLOWED");
    return stopped ? "NotAllowedError" : "NotSupportedError";
  }

  private static String error(String name) {
    return "{\"error\":\"" + name + "\"}";
  }
}
