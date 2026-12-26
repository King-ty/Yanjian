package app.yanjian.mobile;

import android.content.Context;
import android.content.SharedPreferences;
import android.security.keystore.KeyGenParameterSpec;
import android.security.keystore.KeyProperties;
import android.util.Base64;

import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.KeyStore;

import javax.crypto.Cipher;
import javax.crypto.KeyGenerator;
import javax.crypto.SecretKey;
import javax.crypto.spec.GCMParameterSpec;

public final class SecureStore {
    private static final String KEY_ALIAS = "yanjian_mobile_cred_key";
    private static final String PREFS = "yanjian_secure_prefs";
    private static final String[] SLOTS = {"github", "zotero", "obsidianVault"};

    private final SharedPreferences prefs;

    public SecureStore(Context ctx) {
        this.prefs = ctx.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static boolean validSlot(String slot) {
        for (String s : SLOTS) if (s.equals(slot)) return true;
        return false;
    }

    private SecretKey key() throws Exception {
        KeyStore ks = KeyStore.getInstance("AndroidKeyStore");
        ks.load(null);
        if (!ks.containsAlias(KEY_ALIAS)) {
            KeyGenerator gen = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore");
            gen.init(new KeyGenParameterSpec.Builder(KEY_ALIAS, KeyProperties.PURPOSE_ENCRYPT | KeyProperties.PURPOSE_DECRYPT)
                .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
                .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
                .setKeySize(256)
                .build());
            gen.generateKey();
        }
        return (SecretKey) ks.getKey(KEY_ALIAS, null);
    }

    private String encrypt(String plain) throws Exception {
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.ENCRYPT_MODE, key());
        byte[] iv = c.getIV();
        byte[] ct = c.doFinal(plain.getBytes(StandardCharsets.UTF_8));
        return Base64.encodeToString(iv, Base64.NO_WRAP) + ":" + Base64.encodeToString(ct, Base64.NO_WRAP);
    }

    private String decrypt(String packed) throws Exception {
        String[] parts = packed.split(":");
        if (parts.length != 2) throw new Exception("bad format");
        byte[] iv = Base64.decode(parts[0], Base64.NO_WRAP);
        byte[] ct = Base64.decode(parts[1], Base64.NO_WRAP);
        Cipher c = Cipher.getInstance("AES/GCM/NoPadding");
        c.init(Cipher.DECRYPT_MODE, key(), new GCMParameterSpec(128, iv));
        return new String(c.doFinal(ct), StandardCharsets.UTF_8);
    }

    public synchronized JSONObject readAll() {
        JSONObject slots = new JSONObject();
        try {
            for (String slot : SLOTS) {
                String enc = prefs.getString("cred." + slot, null);
                if (enc == null) {
                    slots.put(slot, JSONObject.NULL);
                    continue;
                }
                try {
                    JSONObject v = new JSONObject(decrypt(enc));
                    slots.put(slot, v.getString("token").isEmpty() ? JSONObject.NULL : v);
                } catch (Exception inner) {
                    slots.put(slot, JSONObject.NULL);
                }
            }
        } catch (Exception e) {
            throw new RuntimeException("storage_unavailable");
        }
        JSONObject out = new JSONObject();
        try { out.put("slots", slots); } catch (Exception ignored) {}
        return out;
    }

    public synchronized void write(String slot, JSONObject value) throws Exception {
        if (!validSlot(slot) || value == null) throw new Exception("invalid_args");
        String token = value.optString("token", "");
        boolean remembered = value.optBoolean("remembered", true);
        if (!remembered || token.isEmpty()) {
            prefs.edit().remove("cred." + slot).apply();
            return;
        }
        JSONObject clean = new JSONObject();
        clean.put("token", token);
        clean.put("remembered", true);
        clean.put("generation", value.optString("generation", "native"));
        if (value.has("expiresAt") && !value.isNull("expiresAt")) clean.put("expiresAt", value.getDouble("expiresAt"));
        String enc = encrypt(clean.toString());
        prefs.edit().putString("cred." + slot, enc).apply();
    }

    public synchronized void remove(String slot) throws Exception {
        if (!validSlot(slot)) throw new Exception("invalid_args");
        prefs.edit().remove("cred." + slot).apply();
    }
}
