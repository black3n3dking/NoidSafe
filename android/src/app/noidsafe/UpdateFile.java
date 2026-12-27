package app.noidsafe;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;

/** Lets Android's own installer read the downloaded update. It knows this one file, and only whoever NoidSafe allows can read it. */
public class UpdateFile extends ContentProvider {
  static final Uri ADDRESS = Uri.parse("content://" + BuildInfo.APP + ".update/NoidSafe.apk");

  Uri address() {
    return ADDRESS;
  }

  File file(Context context) {
    return Updates.file(context);
  }

  @Override
  public ParcelFileDescriptor openFile(Uri uri, String mode) throws FileNotFoundException {
    if (!address().equals(uri) || !"r".equals(mode)) throw new FileNotFoundException();
    return ParcelFileDescriptor.open(file(getContext()), ParcelFileDescriptor.MODE_READ_ONLY);
  }

  @Override
  public Cursor query(Uri uri, String[] columns, String where, String[] values, String order) {
    File file = file(getContext());
    MatrixCursor answer = new MatrixCursor(new String[] {OpenableColumns.DISPLAY_NAME, OpenableColumns.SIZE});
    answer.addRow(new Object[] {address().getLastPathSegment(), file.length()});
    return answer;
  }

  @Override
  public String getType(Uri uri) {
    return "application/vnd.android.package-archive";
  }

  @Override
  public boolean onCreate() {
    return true;
  }

  @Override
  public Uri insert(Uri uri, ContentValues values) {
    return null;
  }

  @Override
  public int delete(Uri uri, String where, String[] values) {
    return 0;
  }

  @Override
  public int update(Uri uri, ContentValues values, String where, String[] args) {
    return 0;
  }
}
