package cn.duskrain.dustii;

import android.content.res.AssetManager;
import android.net.Uri;
import android.webkit.WebResourceResponse;
import java.io.IOException;
import java.io.InputStream;
import java.util.HashMap;
import java.util.Map;
import java.util.regex.Pattern;

/** The signed application supplies the UI and game bundle. Mutable data,
 * room listings and new model versions always go to the selected gateway. */
final class MobileShell {
    private static final Pattern PLAY = Pattern.compile("/perf/(quality/)?play/de_[a-z0-9_]+/");
    private static final Pattern ASSET = Pattern.compile("/perf/assets/[-a-zA-Z0-9_.]+-[a-zA-Z0-9_-]{8}\\.(js|css|png|svg|woff2|otf|webp|glb|mp3|bin)");
    private static final Pattern PREVIEW = Pattern.compile("/perf/(mode-previews/(de_[-a-z0-9_]+\\.webp|previews\\.json)|ui/icon\\.png)");
    private final AssetManager assets;
    final boolean available;
    final MatchCache cache;
    MobileShell(AssetManager assets){
        this.assets=assets;
        this.cache=new MatchCache(assets);
        boolean present=false;
        try(InputStream lobby=assets.open("mobile/lobby.html")){present=lobby.read()>=0;}
        catch(IOException ignored){ }
        available=present;
    }
    static String mime(String file){
        switch(file.substring(file.lastIndexOf('.')+1)){
            case "html":return "text/html";
            case "js":return "text/javascript";
            case "css":return "text/css";
            case "json":return "application/json";
            case "png":return "image/png";
            case "svg":return "image/svg+xml";
            case "webp":return "image/webp";
            case "otf":return "font/otf";
            case "woff2":return "font/woff2";
            case "jpg":return "image/jpeg";
            case "ogg":return "audio/ogg";
            case "gltf":return "model/gltf+json";
            case "f32":case "u8":case "bin":return "application/octet-stream";
            case "glb":return "model/gltf-binary";
            case "mp3":return "audio/mpeg";
            default:return null;
        }
    }
    // The guest always loads its top-level page, interstitials, invitations,
    // WebSocket, room list and server configuration from the remote origin.
    WebResourceResponse immutable(Uri uri){
        if(!available||uri==null||uri.getUserInfo()!=null||uri.getEncodedFragment()!=null)return null;
        WebResourceResponse cached=cache.read(uri);
        if(cached!=null)return cached;
        String path=uri.getEncodedPath();
        if(uri.getEncodedQuery()!=null||path==null||path.length()>220)return null;
        if(ASSET.matcher(path).matches()||path.matches("/perf/mode-previews/de_[a-z0-9_]+-(film1|[a-f0-9]{12})-(cover|tile|small|classic)\\.webp"))
            return load(uri);
        return null;
    }
    WebResourceResponse load(Uri uri){
        if(!available)return null;
        String path=uri.getEncodedPath(),file;
        if(path==null||path.length()>220||path.contains(".."))return null;
        if(path.equals("/"))file="lobby.html";
        else if(path.equals("/perf/tools/")&&"1".equals(uri.getQueryParameter("embedded")))file="tools.html";
        else if(PLAY.matcher(path).matches()&&"1".equals(uri.getQueryParameter("engine")))file="play.html";
        else if(ASSET.matcher(path).matches()||PREVIEW.matcher(path).matches())file=path.substring("/perf/".length());
        else return cache.read(uri);
        try {
            String type=mime(file);
            if(type==null)return null;
            InputStream contents=assets.open("mobile/"+file,AssetManager.ACCESS_STREAMING);
            Map<String,String> headers=new HashMap<>();
            headers.put("Cache-Control","no-store");
            headers.put("X-Dusk-Source","app");
            headers.put("X-Content-Type-Options","nosniff");
            String encoding=type.startsWith("text/")||type.equals("application/json")?"UTF-8":null;
            return new WebResourceResponse(type,encoding,200,"OK",headers,contents);
        } catch(IOException missing){return null;}
    }
}
