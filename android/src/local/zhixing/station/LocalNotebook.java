package local.zhixing.station;

import android.content.Context;
import android.content.SharedPreferences;
import android.webkit.JavascriptInterface;
import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** The device notebook only exposes records with local ownership. */
final class LocalNotebook {
    private final SharedPreferences store;

    LocalNotebook(Context context) {
        store = context.getSharedPreferences("notebook", Context.MODE_PRIVATE);
    }

    private static JSONArray localItems(JSONObject book, JSONArray unknown) throws JSONException {
        JSONArray all = book.getJSONArray("items"), local = new JSONArray();
        boolean mixed = Boolean.TRUE.equals(book.opt("workspaceMigrated"));
        for (int i = 0; i < all.length(); i++) {
            JSONObject item = all.getJSONObject(i);
            if (!mixed || Boolean.TRUE.equals(item.opt("owned"))) {
                local.put(item.put("owned", true));
            } else if (unknown != null) {
                unknown.put(item);
            }
        }
        return local;
    }

    @JavascriptInterface public synchronized String read() {
        String raw = store.getString("tools", "");
        if (raw.isEmpty()) return "";
        try {
            JSONObject book = new JSONObject(raw);
            return book.put("items", localItems(book, null)).toString();
        } catch (JSONException invalid) {
            return "{\"items\":[]}";
        }
    }

    @JavascriptInterface public synchronized boolean save(String json) {
        if (json == null || json.length() > 128 * 1024) return false;
        try {
            JSONObject next = new JSONObject(json);
            next.put("items", localItems(next, null));
            SharedPreferences.Editor edit = store.edit();
            // Older releases persisted downloaded and locally created rows in the same list.
            // Preserve ambiguous rows privately when replacing it with the ownership-aware store.
            String raw = store.getString("tools", "");
            if (!raw.isEmpty() && !store.contains("legacyUnattributed")) {
                JSONArray unknown = new JSONArray();
                localItems(new JSONObject(raw), unknown);
                if (unknown.length() > 0) edit.putString("legacyUnattributed", unknown.toString());
            }
            return edit.putString("tools", next.toString()).commit();
        } catch (JSONException invalid) {
            return false;
        }
    }
}
