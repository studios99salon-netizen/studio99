package com.studio99.attendance;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;

/** Downloads for the updaters. Every file is checked against its SHA-256 before it is used. */
final class Net {
    /** The only server updates come from. A test build can name another one (see android/app/build.gradle). */
    static final String ORIGIN = BuildConfig.UPDATES_ORIGIN;

    interface Progress { void at(long received, long total); }

    private Net() { }

    private static HttpURLConnection open(String url) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(url).openConnection();
        connection.setConnectTimeout(15000);
        connection.setReadTimeout(30000);
        connection.setUseCaches(false);
        int status = connection.getResponseCode();
        if (status != 200) {
            connection.disconnect();
            throw new IOException("HTTP " + status);
        }
        return connection;
    }

    static String text(String url, int maxBytes) throws IOException {
        try (InputStream in = open(url).getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[16 * 1024];
            int read;
            while ((read = in.read(buffer)) != -1) {
                out.write(buffer, 0, read);
                if (out.size() > maxBytes) throw new IOException("Too large");
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    /** Saves the file only when it is exactly the expected one. Returns false when it was damaged. */
    static boolean file(String url, String sha256, File target, Progress progress) throws Exception {
        File part = new File(target.getPath() + ".part");
        part.getParentFile().mkdirs();
        try {
            HttpURLConnection connection = open(url);
            long total = connection.getContentLengthLong();
            MessageDigest sha = MessageDigest.getInstance("SHA-256");
            long received = 0;
            // Closing the stream, not the connection, lets the next small file reuse it.
            try (InputStream in = connection.getInputStream(); OutputStream out = new FileOutputStream(part)) {
                byte[] buffer = new byte[64 * 1024];
                int read;
                while ((read = in.read(buffer)) != -1) {
                    out.write(buffer, 0, read);
                    sha.update(buffer, 0, read);
                    received += read;
                    if (progress != null) progress.at(received, total);
                }
            }
            if (!hex(sha.digest()).equals(sha256)) return false;
            target.delete();
            return part.renameTo(target);
        } finally {
            part.delete();
        }
    }

    static String hex(byte[] bytes) {
        StringBuilder hex = new StringBuilder(bytes.length * 2);
        for (byte b : bytes) hex.append(Character.forDigit((b >> 4) & 15, 16)).append(Character.forDigit(b & 15, 16));
        return hex.toString();
    }
}
