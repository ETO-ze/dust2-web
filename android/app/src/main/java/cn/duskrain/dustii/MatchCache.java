package cn.duskrain.dustii;

import android.content.res.AssetManager;
import android.net.Uri;
import android.webkit.WebResourceResponse;

import java.io.BufferedReader;
import java.io.FilterInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Pattern;
import java.util.zip.GZIPInputStream;

/** Optional, read-only APK data. There is no writable file namespace here.
 * Only complete raw URL matches in the signed table resolve to an APK asset. */
final class MatchCache {
    private static final String FOLDER = "mobile-cache/";
    private static final Pattern OBJECT = Pattern.compile("[a-f0-9]{64}\\.(glb|gltf|svg|json|bin|mp3|ogg|png|jpg|webp|f32|u8)(?:\\.dpack)?");
    private final AssetManager assets;
    private record ObjectInfo(String file, int length) {}
    private final Map<String, ObjectInfo> routes;
    // WebView may use available() as the HTTP response length. A bare
    // GZIPInputStream reports 1 until EOF, even for a multi-megabyte mesh.
    // Only apply this to local streams with a known, signed decoded size.
    private static final class DecodedStream extends FilterInputStream {
        private int left;
        DecodedStream(InputStream input, int size) { super(input); left = size; }
        @Override public int available() { return left; }
        @Override public int read() throws IOException {
            int value = in.read();
            if (value >= 0) consumed(1); else finished();
            return value;
        }
        @Override public int read(byte[] buffer, int offset, int length) throws IOException {
            int count = in.read(buffer, offset, length);
            if (count >= 0) consumed(count); else finished();
            return count;
        }
        @Override public long skip(long bytes) throws IOException {
            long count = in.skip(Math.min(Math.max(0L, bytes), left));
            consumed((int)count);
            return count;
        }
        private void consumed(int count) throws IOException {
            if (count > left) throw new IOException("Decoded data exceeds signed size");
            left -= count;
        }
        private void finished() throws IOException {
            if (left != 0) throw new IOException("Incomplete data in app bundle");
        }
    }
    /**
     * Android WebView computes Content-Length and usually skips the requested
     * prefix itself, but can leave the body open to EOF. Supply the exact tail
     * bound, and support both WebView positioning and a direct stream read.
     */
    private static final class Slice extends FilterInputStream {
        private final int total, first, stop;
        private int position;
        Slice(InputStream input, int total, int first, int stop) {
            super(input);
            this.total = total;
            this.first = first;
            this.stop = stop;
        }
        @Override public int available() { return total - position; }
        @Override public long skip(long bytes) throws IOException {
            long count = in.skip(Math.min(Math.max(0L, bytes), stop-position));
            position += (int)count;
            return count;
        }
        private void seekStart() throws IOException {
            while (position < first) {
                if (skip(first-position)==0) {
                    if (in.read() < 0) throw new IOException("Missing local range prefix");
                    position++;
                }
            }
        }
        @Override public int read() throws IOException {
            seekStart();
            if (position >= stop) return -1;
            int value=in.read();
            if (value < 0) throw new IOException("Incomplete local object range");
            position++;
            return value;
        }
        @Override public int read(byte[] buffer, int offset, int length) throws IOException {
            if (length==0) return 0;
            seekStart();
            if (position >= stop) return -1;
            int count=in.read(buffer,offset,Math.min(length,stop-position));
            if (count < 0) throw new IOException("Incomplete local object range");
            position+=count;
            return count;
        }
    }
    private static final Pattern RANGE = Pattern.compile("bytes=([0-9]{1,9})-([0-9]{1,9})");
    MatchCache(AssetManager assets) {
        this.assets = assets;
        this.routes = readTable(assets);
    }
    private static Map<String,ObjectInfo> readTable(AssetManager assets) {
        try(BufferedReader reader = new BufferedReader(new InputStreamReader(
                assets.open(FOLDER + "routes.tsv"), StandardCharsets.UTF_8))) {
            Map<String, ObjectInfo> routes = new HashMap<>();
            String line;
            while ((line = reader.readLine()) != null) {
                int sep = line.indexOf('\t');
                if (sep < 1 || sep > 360 || routes.size() >= 10000) return Collections.emptyMap();
                String key = line.substring(0, sep);
                int last = line.lastIndexOf('\t');
                if (last <= sep) return Collections.emptyMap();
                String file = line.substring(sep + 1, last);
                int size = Integer.parseInt(line.substring(last + 1));
                if (size <= 0 || size > 128 * 1024 * 1024) return Collections.emptyMap();
                if (!OBJECT.matcher(file).matches() || key.contains("..") || !key.startsWith("/perf/") ||
                        routes.put(key, new ObjectInfo(file, size)) != null) return Collections.emptyMap();
            }
            return Collections.unmodifiableMap(routes);
        } catch(IOException | NumberFormatException absent) { return Collections.emptyMap(); }
    }
    int size(){ return routes.size(); }

    WebResourceResponse read(Uri uri) { return read(uri,null); }
    WebResourceResponse read(Uri uri, String requestedRange) {
        if (routes.isEmpty() || uri == null || !uri.isHierarchical() || uri.getUserInfo()!=null ||
                uri.getEncodedFragment()!=null) return null;
        String path = uri.getEncodedPath(), query = uri.getEncodedQuery();
        if (path==null || path.length()>280 || (query!=null && query.length()>66)) return null;
        ObjectInfo info = routes.get(query==null ? path : path+"?"+query);
        if (info == null) return null;
        int first=0, last=info.length()-1;
        if (requestedRange != null) {
            var range = RANGE.matcher(requestedRange);
            if (!range.matches() || !path.startsWith("/perf/equipment/objects/")) return null;
            first = Integer.parseInt(range.group(1));
            last = Math.min(last,Integer.parseInt(range.group(2)));
            if (first>last) return null;
        }
        String file = info.file();
        boolean packed = file.endsWith(".dpack");
        String mime = MobileShell.mime(packed ? file.substring(0,file.length()-6) : file);
        if (mime == null) return null;
        try {
            InputStream stream = assets.open(FOLDER + file, AssetManager.ACCESS_STREAMING);
            if(packed){
                try {stream = new GZIPInputStream(stream,64*1024);}
                catch(IOException error){stream.close();return null;}
            }
            Map<String, String> headers = new HashMap<>();
            headers.put("X-Dusk-Source","apk-data");
            // WebView provides Content-Length from available(). A second
            // header would produce a comma-joined, invalid HTTP length.
            if (packed) stream = new DecodedStream(stream, info.length());
            if (requestedRange!=null) {
                headers.put("Accept-Ranges","bytes");
                headers.put("Content-Range","bytes "+first+"-"+last+"/"+info.length());
                headers.put("Cache-Control","no-store");
                headers.put("X-Content-Type-Options","nosniff");
                headers.put("Cross-Origin-Resource-Policy","same-origin");
                return new WebResourceResponse(mime,null,206,"Partial Content",headers,
                    new Slice(stream,info.length(),first,last+1));
            }
            headers.put("Cache-Control","no-store");
            headers.put("X-Content-Type-Options","nosniff");
            headers.put("Cross-Origin-Resource-Policy","same-origin");
            return new WebResourceResponse(mime, mime.endsWith("json")?"UTF-8":null,200,"OK",headers,stream);
        } catch(IOException absent) { return null; }
    }
}
