package app.yanjian.mobile;

import android.os.Handler;
import android.os.SystemClock;

import org.json.JSONObject;

import java.io.File;
import java.io.IOException;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;

// One transfer per bridge. The temporary inode is unlinked before the first write.
// A failed transfer or a killed process cannot leave readable fragments behind.
final class BackupParts {
    private static final int MIB = 1024 * 1024;
    private static final long TIMEOUT = 90_000;
    private final Handler handler;
    private final File cache;
    private final Runnable expire = this::checkExpiry;
    private String transfer;
    private RandomAccessFile file;
    private int total, received;
    private long deadline;

    BackupParts(File cache, Handler handler) {
        this.cache = cache;
        this.handler = handler;
    }

    private synchronized void checkExpiry() {
        long left = deadline - SystemClock.elapsedRealtime();
        if (file == null) return;
        if (left <= 0) clear();
        else handler.postDelayed(expire, left);
    }

    synchronized void clear() {
        handler.removeCallbacks(expire);
        if (file != null) {
            try { file.close(); } catch (IOException ignored) {}
        }
        file = null;
        transfer = null;
        received = total = 0;
    }

    private void validate(boolean condition) throws Exception {
        if (!condition) throw new Exception("invalid_args");
    }

    synchronized JSONObject part(JSONObject args) throws Exception {
        String id = args.optString("transfer");
        validate(id.matches("[a-fA-F0-9-]{36}"));
        if ("abort".equals(args.optString("phase"))) {
            if (id.equals(transfer)) clear();
            return new JSONObject().put("ok", true);
        }
        validate("append".equals(args.optString("phase")) && args.opt("piece") instanceof String
                && args.opt("total") instanceof Integer && args.opt("offset") instanceof Integer);
        int length = args.getInt("total");
        int offset = args.getInt("offset");
        byte[] bytes = args.getString("piece").getBytes(StandardCharsets.UTF_8);
        validate(length > 5 * MIB && length <= 128 * MIB && offset >= 0
                && bytes.length > 0 && bytes.length <= MIB && offset <= length - bytes.length);
        if (file != null && deadline <= SystemClock.elapsedRealtime()) clear();
        validate(offset == received && (file == null || (id.equals(transfer) && total == length)));
        try {
            if (file == null) {
                File temp = File.createTempFile("backup-", ".tmp", cache);
                file = new RandomAccessFile(temp, "rw");
                if (!temp.delete()) throw new IOException();
                transfer = id;
                total = length;
                handler.postDelayed(expire, TIMEOUT);
            }
            file.write(bytes);
            received += bytes.length;
            deadline = SystemClock.elapsedRealtime() + TIMEOUT;
            return new JSONObject().put("received", received);
        } catch (IOException e) {
            clear();
            throw new Exception("storage_unavailable");
        }
    }

    synchronized RandomAccessFile take(JSONObject args) throws Exception {
        validate(file != null && transfer.equals(args.optString("transfer"))
                && Integer.valueOf(total).equals(args.opt("total")) && received == total
                && deadline > SystemClock.elapsedRealtime());
        try {
            if (file.length() != total) throw new IOException();
            file.seek(0);
            RandomAccessFile complete = file;
            file = null;
            return complete;
        } catch (IOException e) {
            throw new Exception("storage_unavailable");
        } finally {
            clear();
        }
    }
}
