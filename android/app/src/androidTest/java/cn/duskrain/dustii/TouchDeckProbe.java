package cn.duskrain.dustii;

import android.app.Instrumentation;
import android.graphics.PointF;
import android.os.SystemClock;
import android.view.InputDevice;
import android.view.MotionEvent;
import android.webkit.WebView;
import org.json.JSONArray;
import org.json.JSONObject;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

/** Send Android touch events directly to this test activity's WebView. Screen
 * coordinates are derived from the installed layout, including iframe offsets. */
final class TouchDeckProbe {
    private final Instrumentation runner;
    private final WebView game;

    TouchDeckProbe(Instrumentation runner, WebView game) {
        this.runner = runner;
        this.game = game;
    }

    static String read(Instrumentation runner, WebView game, String js) throws Exception {
        var done = new CountDownLatch(1);
        var answer = new AtomicReference<String>();
        runner.runOnMainSync(() -> game.evaluateJavascript(js, value -> {
            answer.set(value);
            done.countDown();
        }));
        if (!done.await(5, TimeUnit.SECONDS)) return "frame timed out";
        return answer.get();
    }

    // A normal tap on the visible provider page in this isolated test WebView.
    // No header override, consent cookie or hidden navigation is supplied.
    void enterTestSite(String invitedHost) throws Exception {
        String getButton = """
            (() => {
              if (location.protocol!=='https:' || location.hostname!==%s ||
                  !document.title.startsWith('Caution - you are about to visit') ||
                  !document.title.includes('pinggy.io')) return null;
              const choice = [...document.querySelectorAll('button')]
                .find(b=>!b.disabled && b.innerText.trim().replace(/\\s+/g,' ')==='Enter site');
              if(!choice) return null;
              choice.scrollIntoView({block:'center',behavior:'instant'});
              const r=choice.getBoundingClientRect(), x=r.left+r.width/2,y=r.top+r.height/2;
              if(!choice.contains(document.elementFromPoint(x,y))) return null;
              const scale=devicePixelRatio*(window.visualViewport?.scale||1);
              return [x*scale,y*scale];
            })()
            """.replace("%s", JSONObject.quote(invitedHost));
        String xy = read(runner,game,getButton);
        if(xy==null||!xy.startsWith("["))throw new AssertionError("Expected a visible Enter site button");
        Thread.sleep(200);
        PointF pos=point(new JSONArray(xy));
        long start=SystemClock.uptimeMillis();
        send(start,MotionEvent.ACTION_DOWN,pos);
        Thread.sleep(85);
        send(start,MotionEvent.ACTION_UP,pos);
    }

    private JSONObject state() throws Exception {
        String value = read(runner,game,"""
            (() => {
              const frame = document.querySelector('iframe'), view = frame?.contentWindow;
              const d = frame?.contentDocument;
              if (!d?.body) return {};
              const box = frame.getBoundingClientRect(), px = window.devicePixelRatio;
              const pos = (x,y) => [px*(box.left+x),px*(box.top+y)];
              const find = q => {
                const b = d.querySelector(q), r = b?.getBoundingClientRect();
                if (!r?.width || !r.height) return null;
                const x = r.left+r.width/2, y = r.top+r.height/2;
                return b.contains(d.elementFromPoint(x,y))?pos(x,y):null;
              };
              const x = view.innerWidth*.31, y = view.innerHeight*.61;
              const pad = d.elementFromPoint(x,y)?.closest('[data-touch-kind="move"]');
              return {play: find('.room-play'), pad: pad && pos(x,y), fire: find('.touch-fire'),
                inspect:find('.touch-inspect:enabled'),
                inspecting:view.__dust2?.getStatus?.()?.viewModel?.action==='inspect',
                shop:find('.touch-toolbar [data-action=buy]:enabled'),
                close:find('#close-buy'),category:find('[data-category=grenades]'),
                buy:find('[data-buy=flashbang]:enabled'),
                funds:d.querySelector('#shop-money')?.textContent,
                signup:find('.relay-toggle:enabled'),
                role:d.querySelector('.relay-toggle')?.getAttribute('aria-pressed')==='true',
                result:d.querySelector('#shop-result')?.textContent,
                reason:d.querySelector('#buy-note')?.textContent,
                request:find('#request-weapon-button:enabled'),
                handoff:d.querySelector('#request-weapon-button')?.textContent==='请求道具',
                options:Array.from(d.querySelectorAll('#request-weapon option:not(:disabled)')).map(o=>o.value),
                slot:find('.touch-weapons [data-action=utility]:enabled'),
                armed:d.body.classList.contains('touch-utility'),
                drop:find('.touch-weapons [data-action=drop][aria-label=丢道具]:enabled'),
                moveHeld: !!d.querySelector('.touch-joystick.engaged'),
                fireHeld: !!d.querySelector('.touch-fire.pressed'),
                size:[view.innerWidth,view.innerHeight,px]};
            })()
            """);
        return value != null && value.startsWith("{") ? new JSONObject(value) : new JSONObject();
    }

    private static PointF point(JSONArray p) throws Exception {
        return new PointF((float)p.getDouble(0),(float)p.getDouble(1));
    }

    private void send(long start, int action, PointF... fingers) {
        var pp = new MotionEvent.PointerProperties[fingers.length];
        var pc = new MotionEvent.PointerCoords[fingers.length];
        for (int i=0; i<fingers.length; i++) {
            pp[i] = new MotionEvent.PointerProperties();
            pp[i].id = i;
            pp[i].toolType = MotionEvent.TOOL_TYPE_FINGER;
            pc[i] = new MotionEvent.PointerCoords();
            pc[i].x = fingers[i].x;
            pc[i].y = fingers[i].y;
            pc[i].pressure = 1;
            pc[i].size = .15f;
        }
        runner.runOnMainSync(() -> {
            var event = MotionEvent.obtain(start, SystemClock.uptimeMillis(), action, pp.length, pp, pc,
                0,0,1,1,0,0,InputDevice.SOURCE_TOUCHSCREEN,0);
            try { game.dispatchTouchEvent(event); }
            finally { event.recycle(); }
        });
    }

    private JSONObject until(java.util.function.Predicate<JSONObject> matches) throws Exception {
        return until(matches,6500);
    }

    private JSONObject until(java.util.function.Predicate<JSONObject> matches, long timeout) throws Exception {
        long stop = SystemClock.elapsedRealtime()+timeout;
        JSONObject last;
        do {
            Thread.sleep(125);
            last = state();
            if (matches.test(last)) return last;
        } while (SystemClock.elapsedRealtime()<stop);
        throw new AssertionError("Unexpected touch layout " + last);
    }

    private void tap(String key) throws Exception {
        PointF pos = point(until(v -> !v.isNull(key)).getJSONArray(key));
        long start = SystemClock.uptimeMillis();
        send(start,MotionEvent.ACTION_DOWN,pos);
        Thread.sleep(85);
        send(start,MotionEvent.ACTION_UP,pos);
    }

    void shopAndDrop() throws Exception {
        tap("play");
        tap("shop");
        tap("signup");
        until(v -> v.optBoolean("role"));
        tap("category");
        String before = until(v -> !v.isNull("buy")).optString("funds");
        tap("buy");
        var bought = until(v -> !before.equals(v.optString("funds")));
        tap("close");
        if (!until(v -> !v.isNull("slot")).optBoolean("armed")) tap("slot");
        until(v -> v.optBoolean("armed") && !v.isNull("drop"));
        tap("drop");
        var done = until(v -> !v.optBoolean("armed") && v.isNull("slot") && !v.isNull("fire"));
        android.util.Log.i("RoomGatewayTest","utility handoff " + before + " -> " +
            bought.optString("funds") + " " + bought.optString("result") + " " + done.optJSONArray("size"));
        tap("shop");
        // Let the real server clock expire. The request selector must switch to
        // existing inventory only, without reopening purchases or losing the role.
        var live = until(v -> v.optBoolean("handoff") && !v.isNull("request"),40000);
        var options = live.getJSONArray("options");
        if (options.length()!=5 || !live.optBoolean("role") || !live.isNull("buy"))
            throw new AssertionError("Purchase state leaked into handoff " + live);
        tap("request");
        until(v -> v.optString("result").contains("已向队友请求道具"));
        tap("signup");
        until(v -> !v.optBoolean("role"));
        tap("close");
        android.util.Log.i("RoomGatewayTest","live request verified " + options);
    }

    void twoThumbs() throws Exception {
        var menu = until(v -> !v.isNull("play"));
        PointF play = point(menu.getJSONArray("play"));
        long start = SystemClock.uptimeMillis();
        send(start,MotionEvent.ACTION_DOWN,play);
        Thread.sleep(85);
        send(start,MotionEvent.ACTION_UP,play);
        until(v -> !v.isNull("inspect"),15000);
        tap("inspect");
        until(v -> v.optBoolean("inspecting"));
        var deck = until(v -> !v.isNull("pad") && !v.isNull("fire"));
        PointF pad = point(deck.getJSONArray("pad")), fire = point(deck.getJSONArray("fire"));
        start = SystemClock.uptimeMillis();
        send(start, MotionEvent.ACTION_DOWN, pad);
        Thread.sleep(80);
        pad.y-=55;
        send(start, MotionEvent.ACTION_MOVE, pad);
        until(v -> v.optBoolean("moveHeld"));
        int second = 1 << MotionEvent.ACTION_POINTER_INDEX_SHIFT;
        send(start, MotionEvent.ACTION_POINTER_DOWN | second, pad, fire);
        Thread.sleep(90);
        fire.x-=28;
        send(start, MotionEvent.ACTION_MOVE, pad, fire);
        until(v -> v.optBoolean("fireHeld") && v.optBoolean("moveHeld"));
        send(start, MotionEvent.ACTION_POINTER_UP | second, pad, fire);
        until(v -> !v.optBoolean("fireHeld") && v.optBoolean("moveHeld"));
        send(start, MotionEvent.ACTION_UP, pad);
        until(v -> !v.isNull("fire") && !v.optBoolean("moveHeld") && !v.optBoolean("fireHeld"));
        android.util.Log.i("RoomGatewayTest","independent thumbs " + deck);
    }
}
