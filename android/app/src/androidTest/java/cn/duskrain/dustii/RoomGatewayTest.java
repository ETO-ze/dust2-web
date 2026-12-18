package cn.duskrain.dustii;

import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.SystemClock;
import android.test.ActivityInstrumentationTestCase2;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;
import org.json.JSONObject;

import java.util.concurrent.atomic.AtomicReference;

/** Instrumented contract for the installed app. Only the opt-in build connects
 * to a room. The fixture is bound to the build device's loopback adapter. */
@SuppressWarnings("deprecation")
public final class RoomGatewayTest extends ActivityInstrumentationTestCase2<MainActivity> {
    public RoomGatewayTest() { super(MainActivity.class); }

    public void testInvitationHandlers() {
        var context = getInstrumentation().getTargetContext();
        var manager = context.getPackageManager();
        var share = new Intent(Intent.ACTION_SEND).setPackage(context.getPackageName())
            .setType("text/plain").putExtra(Intent.EXTRA_TEXT,"https://lobby.example/?room=DUSK72");
        var handler = manager.resolveActivity(share,PackageManager.MATCH_DEFAULT_ONLY);
        assertNotNull(handler);
        assertEquals(MainActivity.class.getName(),handler.activityInfo.name);
        assertNull(manager.resolveActivity(share.setType("text/html"), PackageManager.MATCH_DEFAULT_ONLY));
        var link = new Intent(Intent.ACTION_VIEW,Uri.parse("https://cs2.duskrain.cn/?room=DUSK72"))
            .setPackage(context.getPackageName()).addCategory(Intent.CATEGORY_BROWSABLE);
        assertNotNull(manager.resolveActivity(link,PackageManager.MATCH_DEFAULT_ONLY));
        link.setData(Uri.parse("https://lobby.example/?room=DUSK72"));
        assertNull(manager.resolveActivity(link,PackageManager.MATCH_DEFAULT_ONLY));
    }

    public void testBundleAndDynamicAssetsAreSeparated() throws Exception {
        MobileShell shell = new MobileShell(getInstrumentation().getTargetContext().getAssets());
        assertTrue(shell.available);
        String host = "https://cs2.duskrain.cn";
        for (String path : new String[]{"/", "/perf/play/de_dust2/?engine=1", "/perf/tools/?embedded=1"}) {
            WebResourceResponse asset = shell.load(Uri.parse(host + path));
            assertNotNull(path, asset);
            assertEquals("app", asset.getResponseHeaders().get("X-Dusk-Source"));
            try (var body = asset.getData()) { assertTrue(body.read() >= 0); }
        }
        for (String path : new String[]{"/perf/download-config.json", "/perf/equipment/catalog.json",
                "/perf/play/de_dust2/private-map.json", "/perf/play/de_dust2/ws", "/perf/assets/../mobile/lobby.html"}) {
            assertNull(path, shell.load(Uri.parse(host + path)));
        }
    }

    public void testPinnedMediaAreSeparatedFromGuestState() throws Exception {
        String base="https://studio.free.pinggy.net";
        var app=getInstrumentation().getTargetContext();
        MobileShell shell=new MobileShell(app.getAssets());
        assertTrue(RoomTarget.parse(base+"/?room=DUSK72",false).usesAppMedia());
        assertFalse(RoomTarget.parse(base,false).usesAppMedia());
        assertFalse(RoomTarget.parse(base+".invalid/?room=DUSK72",false).usesAppMedia());
        for (String path : new String[]{"/","/perf/play/de_dust2/?engine=1","/perf/share.json","/perf/catalog.json",
            "/perf/rooms.json","/perf/equipment/catalog.json","/perf/assets/asset-manifest-mobile.json","/perf/play/de_dust2/ws",
            "/perf/assets/../mobile/lobby.html","/perf/maps/de_dust2/nav.json?v=old"}) {
            assertNull(path,shell.immutable(Uri.parse(base+path)));
        }
        if(shell.cache.size()==0)return;
        int count=0;
        var kinds=new java.util.HashSet<String>();
        try(var lines=new java.io.BufferedReader(new java.io.InputStreamReader(app.getAssets().open("mobile-cache/routes.tsv")))){
            String line;
            while((line=lines.readLine())!=null){
                String key=line.split("\\t")[0];count++;
                String kind=key.contains("/equipment/") ? "gear" : key.contains("physics.f32?") ? "physics"
                    : key.contains("render/map.gltf?") ? "gltf" : key.contains("render/map.bin?") ? "mesh" : "ui";
                if(!kinds.add(kind))continue;
                assertNull(shell.immutable(Uri.parse(base+key+"0")));
                assertNull(shell.immutable(Uri.parse(base+key+"#other")));
                var response=shell.immutable(Uri.parse(base+key));
                assertNotNull(key,response);
                assertEquals("apk-data",response.getResponseHeaders().get("X-Dusk-Source"));
                try(var body=response.getData()){
                    byte[] chunk=new byte[32768];
                    var digest=java.security.MessageDigest.getInstance("SHA-256");
                    int expected=Integer.parseInt(line.split("\\t")[2]);
                    assertNull(response.getResponseHeaders().get("Content-Length"));
                    assertEquals(expected,body.available());
                    int seen=0;
                    for(int n;(n=body.read(chunk))!=-1;){
                        seen+=n;
                        digest.update(chunk,0,n);
                        assertEquals(expected-seen,body.available());
                    }
                    assertEquals(expected,seen);
                    String hex=String.format(java.util.Locale.ROOT,"%064x",new java.math.BigInteger(1,digest.digest()));
                    assertEquals(line.split("\\t")[1].substring(0,64),hex);
                }
            }
        }
        assertEquals(5,kinds.size());
        assertEquals(count,shell.cache.size());
    }
    private WebView browser(View view) {
        if (view instanceof WebView) return (WebView) view;
        if (view instanceof ViewGroup group) for (int i=0; i<group.getChildCount(); i++) {
            WebView child = browser(group.getChildAt(i));
            if (child != null) return child;
        }
        return null;
    }

    private String observe(WebView game) throws Exception {
        String status = """
            (() => {
              const frame = document.querySelector('iframe');
              const d = frame?.contentDocument;
              if (!d?.body) return 'portal ' + (document.body?.innerText||'').slice(-160);
              const active = d.body.classList;
              if (active.contains('playing') && active.contains('touch-device') &&
                  d.querySelector('#hud:not([hidden])') && d.querySelector('.touch-combat .touch-fire') &&
                  d.querySelector('.touch-weapons [data-action="drop"]')) {
                const run = JSON.parse(localStorage.getItem('dust2.runtime-diagnostics.v1')||'{}');
                const find = type => run.events?.findLast(e => e.type === type);
                return {started:run.startedAt,room:find('room-skins-ready'),gpu:find('private-map-gpu-ready'),
                  shaders:find('private-map-shaders-ready'),connected:find('connected')?.at};
              }
              return [...active].join(' ') + ' ' + d.body.innerText.slice(-160);
            })()
            """;
        return TouchDeckProbe.read(getInstrumentation(),game,status);
    }


    /** Explicit opt-in. Only accepts a lab invite on an allowed, ephemeral HTTPS host.
     * The test gets no forward to the PC, no app bridge and no pre-seeded cookies.
     * It exercises the native room prompt on the isolated debug device first. */
    public void testRemoteRoomOnEmulator() throws Exception {
        if (!BuildConfig.DEBUG || BuildConfig.EMULATOR_PORT == 0) return;
        var runner = (android.test.InstrumentationTestRunner)getInstrumentation();
        String host = runner.getArguments().getString("testGameHost");
        if (host == null) return;
        RoomTarget invite = RoomTarget.fromSharedText("https://"+host+
            "/?map=de_dust2&mode=performance&room=DUSK72&join=1&matchMode=deathmatch");
        assertNotNull("Requires a complete game invitation", invite);
        assertTrue("Only a verified lab connector hostname", invite.usesAppMedia() && invite.host.equals(host));
        MainActivity app = getActivity();
        var web = new AtomicReference<WebView>();
        var ask = MainActivity.class.getDeclaredMethod("askServer", RoomTarget.class);
        var prompt = MainActivity.class.getDeclaredField("roomPrompt");
        ask.setAccessible(true);
        prompt.setAccessible(true);
        runner.runOnMainSync(() -> {
            try {
                ask.invoke(app,invite);
                var dialog = (android.app.AlertDialog)prompt.get(app);
                assertTrue(dialog.isShowing());
                var text = (android.widget.TextView)dialog.findViewById(android.R.id.message);
                assertTrue(text.getText().toString().contains(host));
                assertTrue(text.getText().toString().contains(invite.room));
                var connect = dialog.getButton(android.content.DialogInterface.BUTTON_POSITIVE);
                assertEquals("连接",connect.getText().toString());
                connect.performClick();
            } catch(ReflectiveOperationException e) { throw new AssertionError(e); }
        });
        // AlertDialog dispatches the confirmation through its main-thread
        // handler. Looking up the WebView during performClick grabs the old one.
        runner.waitForIdleSync();
        runner.runOnMainSync(() -> web.set(browser(app.getWindow().getDecorView())));
        WebView game = web.get();
        assertNotNull(game);
        JSONObject first = observeRemote(game,host,null);
        runner.runOnMainSync(() -> game.loadUrl(invite.url));
        JSONObject second = observeRemote(game,host,first.getString("started"));
        JSONObject room = second.getJSONObject("room");
        assertTrue(room.getInt("files") > 0);
        assertEquals(room.getInt("files"),room.getInt("cached"));
        assertEquals(0,room.getLong("downloadBytes"));
    }

    private JSONObject observeRemote(WebView game, String host, String last) throws Exception {
        long start = SystemClock.elapsedRealtime();
        String seen = "";
        int missed=0;
        boolean entered=false;
        while (SystemClock.elapsedRealtime() - start < 480_000L) {
            Thread.sleep(1800);
            String state = observe(game);
            if ("frame timed out".equals(state)) {
                if (++missed >= 8) fail("Unresponsive guest WebView");
            } else missed=0;
            if(entered && state!=null && state.equals(seen) && state.contains("Pinggy") &&
                SystemClock.elapsedRealtime()-start>45_000L) fail("Guest page did not advance");
            if (state == null || state.equals(seen)) continue;
            seen = state;
            if (state.startsWith("{")) {
                JSONObject run = new JSONObject(state);
                if (!run.has("connected") || run.getString("started").equals(last)) continue;
                assertTrue(run.has("gpu"));
                android.util.Log.i("RemoteRoomQA","Load receipt "+run.getJSONObject("room"));
                assertEquals(0,run.getJSONObject("room").getInt("degraded"));
                assertEquals("true",TouchDeckProbe.read(getInstrumentation(),game,
                    "location.protocol==='https:' && location.hostname==='"+host+
                    "' && typeof DustIIHost==='undefined' && typeof document.querySelector('iframe').contentWindow.DustIIHost==='undefined'"));
                android.util.Log.i("RemoteRoomQA", "joinMs="+(SystemClock.elapsedRealtime()-start)+" "+run);
                return run;
            }
            if(state.contains("重试加载") || state.contains("重新加入") || state.contains("无法连接房间")){
                android.util.Log.i("RemoteRoomQA","Load failed, "+state.replace(host,"<host>"));
                fail("Public room reported a load error");
            }
            if (state.startsWith("\"portal ") && state.contains("Pinggy") &&
               (host.endsWith(".free.pinggy.net")||host.endsWith(".run.pinggy-free.link"))) {
                assertFalse("Unexpected second guest confirmation",entered);
                entered=true;
                new TouchDeckProbe(getInstrumentation(),game).enterTestSite(host);
                android.util.Log.i("RemoteRoomQA","Confirmed the lab site on the normal provider screen");
                continue;
            }
            String clean = state.replace(host,"<host>").replaceAll("https?://[^\\s\"<>]+","<url>");
            android.util.Log.i("RemoteRoomQA",clean.substring(0,Math.min(clean.length(),250)));
        }
        throw new AssertionError("Public WebView did not enter a rendered room within 8 minutes");
    }

    /** Exercise the actual WebView HTTP adapter, including Chromium's range handling. */
    public void testInstalledMediaRanges() throws Exception {
        if (!BuildConfig.DEBUG || BuildConfig.EMULATOR_PORT == 0) return;
        var context = getInstrumentation().getTargetContext();
        if (new MobileShell(context.getAssets()).cache.size()==0) return;
        String[] parts=null;
        try(var lines=new java.io.BufferedReader(new java.io.InputStreamReader(context.getAssets().open("mobile-cache/routes.tsv")))){
            String line;
            while((line=lines.readLine())!=null) {
                String[] entry=line.split("\\t");
                if (entry[0].startsWith("/perf/equipment/objects/") && Integer.parseInt(entry[2])>1100000){
                    parts=entry;
                    break;
                }
            }
        }
        assertNotNull(parts);
        var runner=getInstrumentation();
        var app=getActivity();
        var web=new AtomicReference<WebView>();
        runner.runOnMainSync(()->web.set(browser(app.getWindow().getDecorView())));
        WebView game=web.get();
        long limit=SystemClock.elapsedRealtime()+30000;
        while(!"true".equals(TouchDeckProbe.read(runner,game,
            "location.origin==='http://127.0.0.1:"+BuildConfig.EMULATOR_PORT+"' && document.readyState==='complete'"))){
            if (SystemClock.elapsedRealtime()>limit) fail("Local shell not ready");
            Thread.sleep(350);
        }
        String js="""
          (function(url){
             window.mediaOutput=[];
             (async()=>{
                for (let i=0;i<3;i++){
                  const from=(i-1)*524288;
                  try{
                    const headers=i?{'Range':'bytes='+from+'-'+(from+524287)}:{};
                    const r=await fetch(url,{credentials:'omit',cache:'no-store',redirect:'error',headers});
                    const info={status:r.status,source:r.headers.get('x-dusk-source'),len:r.headers.get('content-length'),
                       range:r.headers.get('content-range'),type:r.headers.get('content-type')};
                    try{
                      const buf=await r.arrayBuffer();
                      info.actual=buf.byteLength;
                      info.sha=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',buf)),
                        n=>n.toString(16).padStart(2,'0')).join('');
                    }catch(err){info.error=err.message;}
                    window.mediaOutput.push(info);
                  }catch(err){window.mediaOutput.push({error:err.message});}
                }
             })();
          })(%s)
          """.replace("%s",JSONObject.quote(parts[0]));
        TouchDeckProbe.read(runner,game,js);
        for(int i=0;i<100;i++){
            Thread.sleep(250);
            String value=TouchDeckProbe.read(runner,game,"window.mediaOutput?.length===3 ? window.mediaOutput : null");
            if (value==null || !value.startsWith("[")) continue;
            android.util.Log.i("MediaRangeQA",value);
            var rows=new org.json.JSONArray(value);
            int size=Integer.parseInt(parts[2]);
            for(int k=0;k<3;k++){
                JSONObject result=rows.getJSONObject(k);
                assertEquals("apk-data",result.getString("source"));
                int actual=result.getInt("actual");
                assertEquals(Integer.toString(actual),result.getString("len"));
                if (result.getInt("status")==200) {
                    assertEquals(size,actual);
                    assertEquals(parts[1].substring(0,64),result.getString("sha"));
                } else {
                    int start=(k-1)*524288;
                    assertTrue(k>0);
                    assertEquals(206,result.getInt("status"));
                    assertEquals(524288,actual);
                    assertEquals("bytes "+start+"-"+(start+524287)+"/"+size,result.getString("range"));
                }
            }
            return;
        }
        fail("Did not observe all media requests");
    }

    public void testInstalledRoomOnEmulator() throws Exception {
        if (!BuildConfig.DEBUG || BuildConfig.EMULATOR_PORT == 0) return;
        String host = "http://127.0.0.1:" + BuildConfig.EMULATOR_PORT + "/";
        String invite = host + "?map=de_dust2&mode=performance&room=DUSK72&join=1&matchMode=deathmatch";
        var app = getActivity();
        var target = new AtomicReference<WebView>();
        getInstrumentation().runOnMainSync(() -> {
            WebView view = browser(app.getWindow().getDecorView());
            assertNotNull(view);
            target.set(view);
        });
        WebView game = target.get();
        var first = visit(game,invite,null);
        // Load a fresh top level page, discarding all in-memory renderer caches.
        // A second visit must obtain the same equipment from persistent storage.
        getInstrumentation().runOnMainSync(() -> game.loadUrl(host));
        Thread.sleep(1400);
        var again = visit(game,invite,first.getString("started"));
        var record = again.getJSONObject("room");
        assertTrue(record.getInt("files") > 0);
        assertEquals(record.getInt("files"),record.getInt("cached"));
        assertEquals(0,record.getLong("downloadBytes"));
        var controls = new TouchDeckProbe(getInstrumentation(),game);
        controls.twoThumbs();
        // A separate private room starts a real buy window once both sides join.
        getInstrumentation().runOnMainSync(() -> game.loadUrl(host));
        Thread.sleep(1400);
        String supply = host + "?map=de_mirage&mode=performance&room=PASS72&join=1&matchMode=defuse";
        visit(game,supply,again.getString("started"));
        controls.shopAndDrop();
    }

    private JSONObject visit(WebView game, String invite, String last) throws Exception {
        long start = SystemClock.elapsedRealtime();
        getInstrumentation().runOnMainSync(() -> game.loadUrl(invite));
        long until = SystemClock.elapsedRealtime() + 150_000L;
        String status = null;
        while (SystemClock.elapsedRealtime() < until) {
            Thread.sleep(1000);
            String next = observe(game);
            if (next != null && next.startsWith("{")) {
                var run = new JSONObject(next);
                if (!run.has("connected") || run.getString("started").equals(last)) continue;
                android.util.Log.i("RoomGatewayTest", "joinMs=" + (SystemClock.elapsedRealtime()-start) + " " + run);
                assertTrue(run.has("gpu"));
                assertEquals(0,run.getJSONObject("room").getInt("degraded"));
                return run;
            }
            if (!java.util.Objects.equals(next,status)) android.util.Log.i("RoomGatewayTest", String.valueOf(next));
            status = next;
        }
        throw new AssertionError("Room did not enter touch play. Last view " + status);
    }
}
