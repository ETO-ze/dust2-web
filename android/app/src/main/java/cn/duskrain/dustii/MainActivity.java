package cn.duskrain.dustii;

import android.annotation.SuppressLint;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.net.http.SslError;
import android.os.Build;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.SslErrorHandler;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;
import android.widget.Toast;
import org.json.JSONObject;
import androidx.webkit.WebViewCompat;
import androidx.webkit.WebViewAssetLoader;
import androidx.webkit.ServiceWorkerControllerCompat;
import androidx.webkit.ServiceWorkerClientCompat;
import android.webkit.WebResourceResponse;
import androidx.webkit.WebViewFeature;
import java.nio.charset.StandardCharsets;
import java.util.Collections;
import java.io.OutputStream;

/** Fullscreen host for the existing game. The server remains authoritative. */
public final class MainActivity extends Activity {
    private static final String HOME = "https://cs2.duskrain.cn/__installed__/index.html";
    private WebViewAssetLoader assetLoader;
    private static final int PICK_FILE = 20;
    private static final int SAVE_FILE = 21;
    private FrameLayout root;
    private WebView game;
    private View recovery, customView;
    private WebChromeClient.CustomViewCallback customCallback;
    private ValueCallback<Uri[]> fileCallback;
    private volatile String startUrl = HOME;
    private volatile boolean guest;
    private volatile String approvedMediaHost;
    private AlertDialog roomPrompt;
    private MobileShell shell;
    private boolean pageFailed;
    private String pendingBackup;
    private MotionBridge motion;

    private JSONObject engineInfo() {
        JSONObject info=new JSONObject();
        try {
            android.content.pm.PackageInfo p=WebViewCompat.getCurrentWebViewPackage(this);
            info.put("name","WebView").put("version",p==null?"unknown":p.versionName).put("package",p==null?"unknown":p.packageName)
                .put("lastRendererExit",getPreferences(MODE_PRIVATE).getString("rendererExit","none"));
        } catch(Exception ignored) { }
        return info;
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        if(Build.VERSION.SDK_INT>=33){
            getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT, this::requestExit);
        }
        int orientation=getResources().getInteger(R.integer.play_orientation);
        if(getRequestedOrientation()!=orientation)setRequestedOrientation(orientation);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams params = getWindow().getAttributes();
            params.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(params);
        }
        shell=new MobileShell(getAssets());
        startUrl=shell.available?RoomTarget.HOME:HOME;
        String action=getIntent().getAction();
        boolean launcher=action==null||Intent.ACTION_MAIN.equals(action);
        String qa=RoomTarget.debugOrigin(BuildConfig.DEBUG,launcher,BuildConfig.EMULATOR_PORT,
                BuildConfig.DEBUG&&launcher?getIntent().getStringExtra("qaUrl"):null);
        if (qa!=null) startUrl=qa;
        RoomTarget invite=Intent.ACTION_VIEW.equals(getIntent().getAction())
            ?RoomTarget.parse(getIntent().getDataString(),true):null;
        if(invite!=null&&invite.room!=null)startUrl=firstParty(invite);
        root = new FrameLayout(this);root.setBackgroundColor(Color.rgb(17,23,21));setContentView(root);
        root.setOnApplyWindowInsetsListener((view,insets) -> {
            int left=0,top=0,right=0,bottom=0;
            if (Build.VERSION.SDK_INT >= 28 && insets.getDisplayCutout() != null) {
                left=insets.getDisplayCutout().getSafeInsetLeft();top=insets.getDisplayCutout().getSafeInsetTop();
                right=insets.getDisplayCutout().getSafeInsetRight();bottom=insets.getDisplayCutout().getSafeInsetBottom();
            }
            if (Build.VERSION.SDK_INT >= 30) bottom=Math.max(bottom,insets.getInsets(WindowInsets.Type.ime()).bottom);
            view.setPadding(left,top,right,bottom);return insets;
        });
        assetLoader=new WebViewAssetLoader.Builder().setDomain("cs2.duskrain.cn").addPathHandler("/__installed__/",new WebViewAssetLoader.AssetsPathHandler(this)).build();
        if(WebViewFeature.isFeatureSupported(WebViewFeature.SERVICE_WORKER_BASIC_USAGE))ServiceWorkerControllerCompat.getInstance().setServiceWorkerClient(new ServiceWorkerClientCompat(){
            @Override public WebResourceResponse shouldInterceptRequest(WebResourceRequest request){return resource(request);}
        });
        createGame();immersive();
        if (state==null) consumeShare(getIntent());
    }

    private boolean consumeShare(Intent intent) {
        if (intent==null || !Intent.ACTION_SEND.equals(intent.getAction())) return false;
        RoomTarget shared=null;
        if ("text/plain".equals(intent.getType())) {
            try { shared=RoomTarget.fromSharedText(intent.getCharSequenceExtra(Intent.EXTRA_TEXT)); }
            catch (RuntimeException ignored) { /* Invalid extras from an external sender. */ }
        }
        // Discard the payload. Recreating the activity must not replay the share.
        setIntent(new Intent(this, MainActivity.class).setAction(Intent.ACTION_MAIN));
        if (shared==null) {
            Toast.makeText(this,"请单独分享一条 HTTPS 房间邀请链接",Toast.LENGTH_SHORT).show();
        } else {
            askServer(shared);
        }
        return true;
    }

    private String firstParty(RoomTarget target) {
        return shell.available ? target.url : HOME+(target.room==null?"":"?room="+target.room);
    }
    private WebResourceResponse resource(WebResourceRequest request) {
        if(!"GET".equals(request.getMethod()) || !owned(request.getUrl()))return null;
        String range = null;
        for (var header : request.getRequestHeaders().entrySet()) {
            if ("range".equalsIgnoreCase(header.getKey())) { range=header.getValue(); break; }
        }
        if(guest){
            Uri uri=request.getUrl();
            String approved=approvedMediaHost;
            if(request.isForMainFrame()||approved==null||!"https".equals(uri.getScheme())||
                    !approved.equals(uri.getEncodedAuthority()))return null;
            return range==null ? shell.immutable(uri) : shell.cache.read(uri,range);
        }
        if(shell.available)return range==null ? shell.load(request.getUrl()) : shell.cache.read(request.getUrl(),range);
        return assetLoader.shouldInterceptRequest(request.getUrl());
    }
    private void switchServer(String url,boolean external) {
        pauseInput();
        if(customView!=null)hideCustom();
        if(fileCallback!=null){fileCallback.onReceiveValue(null);fileCallback=null;}
        approvedMediaHost=null;
        guest=external;
        startUrl=url;
        RoomTarget target=external?RoomTarget.parse(url,false):null;
        if(target!=null&&target.usesAppMedia())approvedMediaHost=target.host;
        createGame();immersive();
    }
    private void askServer(RoomTarget target) {
        if(target==null||isFinishing()||isDestroyed())return;
        if(roomPrompt!=null&&roomPrompt.isShowing())roomPrompt.dismiss();
        pauseInput();
        boolean external=!target.url.startsWith(RoomTarget.HOME);
        roomPrompt=new AlertDialog.Builder(this).setTitle(external?"连接电脑房间":"打开房间邀请")
            .setMessage("服务器  "+target.host+(target.room==null?"":"\n房间  "+target.room)+
             (external?"\n\n仅连接可信房主。切换后会断开当前对局，外部服务器无法使用本机文件和原生传感器接口。":"\n\n进入房间会离开当前页面。"))
            .setNegativeButton("取消",null)
            .setPositiveButton("连接",(d,w)->switchServer(external?target.url:firstParty(target),external)).show();
    }
    private boolean owned(Uri uri) {
        Uri base = Uri.parse(startUrl);
        return uri!=null&&uri.getUserInfo()==null&&base.getScheme().equals(uri.getScheme())
                &&base.getHost().equals(uri.getHost())&&base.getPort()==uri.getPort();
    }

    @SuppressLint("SetJavaScriptEnabled") private void createGame() {
        if(motion!=null)motion.close();motion=new MotionBridge(this,engineInfo());
        if (game != null) { root.removeView(game);game.destroy(); }
        if (recovery != null) { root.removeView(recovery);recovery = null; }
        game = new WebView(this);game.setBackgroundColor(Color.rgb(17,23,21));
        game.setOverScrollMode(View.OVER_SCROLL_NEVER);
        game.setVerticalScrollBarEnabled(false);game.setHorizontalScrollBarEnabled(false);
        WebView.setWebContentsDebuggingEnabled(BuildConfig.DEBUG);
        WebSettings settings = game.getSettings();settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);settings.setCacheMode(WebSettings.LOAD_DEFAULT);
        settings.setUserAgentString(settings.getUserAgentString() + (guest?" DustIIGuest/":" DustIIAndroid/") + BuildConfig.VERSION_NAME);
        java.util.regex.Matcher engine=java.util.regex.Pattern.compile("Chrome/(\\d+)").matcher(settings.getUserAgentString());
        if (!engine.find() || Integer.parseInt(engine.group(1))<110) {
            game.destroy();game=null;
            showRecovery("请先更新 Android System WebView", "当前系统网页组件版本较旧。请在应用商店更新 Android System WebView，再重新进入游戏。");return;
        }
        settings.setAllowFileAccess(false);settings.setAllowContentAccess(!guest);
        settings.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        settings.setMediaPlaybackRequiresUserGesture(true);
        CookieManager.getInstance().setAcceptThirdPartyCookies(game, false);
        if (!guest && WebViewFeature.isFeatureSupported(WebViewFeature.WEB_MESSAGE_LISTENER)) {
            Uri origin=Uri.parse(startUrl);
            String allowed=origin.getScheme()+"://"+origin.getAuthority();
            WebViewCompat.addWebMessageListener(game,"DustIIHost",Collections.singleton(allowed),(view,message,sourceOrigin,isMainFrame,reply) -> {
                if (guest || view!=game || !owned(sourceOrigin) || view.getUrl()==null ||
                        !owned(Uri.parse(view.getUrl())) || !Uri.parse(startUrl).getPath().equals(Uri.parse(view.getUrl()).getPath())) return;
                try {
                    String data=message.getData();if (data==null || data.length()>262144) return;
                    JSONObject request=new JSONObject(data);
                    // Only the bundled, same-origin match iframe may use the
                    // motion protocol. Server switching and exports are top-level.
                    if((isMainFrame||shell.available)&&motion.handle(request,response -> reply.postMessage(response.toString())))return;
                    if(!isMainFrame)return;
                    if(shell.available&&"openRoomHost".equals(request.optString("type"))){
                        RoomTarget target=RoomTarget.parse(request.optString("url"),false);
                        JSONObject result=new JSONObject().put("requestId",request.opt("requestId"));
                        if(target==null)result.put("error","邀请链接无效");
                        reply.postMessage(result.toString());
                        if(target!=null)askServer(target);
                        return;
                    }
                    boolean diagnostic="exportDiagnostics".equals(request.optString("type"));
                    if ((!diagnostic&&!"exportPreferences".equals(request.optString("type"))) || pendingBackup!=null) return;
                    JSONObject backup=request.getJSONObject("data");
                    if (backup.optInt("version")!=1 || (!diagnostic&&!backup.has("preferences"))) return;
                    pendingBackup=backup.toString(2);
                    Intent save=new Intent(Intent.ACTION_CREATE_DOCUMENT).setType("application/json").addCategory(Intent.CATEGORY_OPENABLE).putExtra(Intent.EXTRA_TITLE,diagnostic?"dust2-runtime-diagnostics.json":"DustII-游戏设置.json");
                    startActivityForResult(save,SAVE_FILE);
                    reply.postMessage(new JSONObject().put("type","exportPreferences").put("requestId",request.opt("requestId")).toString());
                } catch (Exception e) { pendingBackup=null;Toast.makeText(MainActivity.this,"无法导出设置，请重试",Toast.LENGTH_SHORT).show(); }
            });
        }
        game.setWebViewClient(new WebViewClient() {
            @Override public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                return resource(request);
            }
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                Uri uri = request.getUrl();
                if (owned(uri)) return false;
                if (guest || !request.hasGesture())return true;
                if (request.isForMainFrame() && ("https".equals(uri.getScheme()) || "http".equals(uri.getScheme()))) {
                    try { startActivity(new Intent(Intent.ACTION_VIEW, uri)); } catch (Exception e) { Toast.makeText(MainActivity.this,"无法打开外部链接",Toast.LENGTH_SHORT).show(); }
                }
                return true;
            }
            @Override public void onPageStarted(WebView view, String url, Bitmap icon) { motion.stop();pageFailed = false; }
            @Override public void onPageFinished(WebView view, String url) {
                if (!pageFailed && recovery != null) { root.removeView(recovery);recovery = null; }
                immersive();
            }
            @Override public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
                if (request.isForMainFrame()) { pageFailed = true;showRecovery("暂时无法连接游戏", "请检查网络后重试。已经保存的设置和资源会保留。"); }
            }
            @Override public void onReceivedSslError(WebView view, SslErrorHandler handler, SslError error) {
                handler.cancel();pageFailed = true;showRecovery("安全连接未建立", "请检查手机日期和网络后重试。");
            }
            @Override public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                motion.stop();getPreferences(MODE_PRIVATE).edit().putString("rendererExit",(detail.didCrash()?"crash":"system-killed")+" priority="+detail.rendererPriorityAtExit()+" time="+System.currentTimeMillis()).apply();
                if (customView != null) hideCustom();
                root.removeView(view);view.destroy();game = null;
                showRecovery("游戏画面已停止", "渲染进程已退出，设置和资源缓存仍保留。重新进入后建议使用最低画质。");return true;
            }
        });
        game.setWebChromeClient(new WebChromeClient() {
            @Override public void onShowCustomView(View view, CustomViewCallback callback) {
                if (customView != null) { callback.onCustomViewHidden();return; }
                customView = view;customCallback = callback;root.addView(view, new FrameLayout.LayoutParams(-1,-1));immersive();
            }
            @Override public void onHideCustomView() { hideCustom(); }
            @Override public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if(guest||view!=game||view.getUrl()==null||!owned(Uri.parse(view.getUrl())))return false;
                if (fileCallback != null) fileCallback.onReceiveValue(null);fileCallback = callback;
                boolean zip = false;
                for (String type : params.getAcceptTypes()) {
                    if ("application/zip".equals(type) || ".zip".equals(type)) zip = true;
                }
                Intent pick = new Intent(Intent.ACTION_OPEN_DOCUMENT)
                    .setType(zip ? "application/zip" : "application/json").addCategory(Intent.CATEGORY_OPENABLE);
                if (zip) pick.putExtra(Intent.EXTRA_MIME_TYPES, new String[]{"application/zip","application/x-zip-compressed"});
                try { startActivityForResult(pick, PICK_FILE); } catch (Exception e) { fileCallback.onReceiveValue(null);fileCallback = null; }
                return true;
            }
        });
        root.addView(game, 0, new FrameLayout.LayoutParams(-1,-1));game.loadUrl(startUrl);
    }

    private void hideCustom() {
        if (customView != null) { root.removeView(customView);customView = null; }
        if (customCallback != null) { customCallback.onCustomViewHidden();customCallback = null; }immersive();
    }
    private void pauseInput() {
        if(motion!=null)motion.stop();
        if (game != null) game.evaluateJavascript("window.dispatchEvent(new Event('blur'))", null);
    }
    private void showRecovery(String title, String message) {
        if (isFinishing() || isDestroyed()) return;
        if (recovery != null) root.removeView(recovery);
        LinearLayout panel = new LinearLayout(this);panel.setOrientation(LinearLayout.VERTICAL);panel.setGravity(Gravity.CENTER);
        panel.setPadding(40,30,40,30);panel.setBackgroundColor(Color.rgb(17,23,21));
        TextView heading = new TextView(this);heading.setText(title);heading.setTextColor(Color.rgb(232,202,138));heading.setTextSize(23);panel.addView(heading);
        TextView text = new TextView(this);text.setText(message);text.setTextColor(Color.WHITE);text.setTextSize(15);text.setPadding(0,18,0,18);text.setGravity(Gravity.CENTER);panel.addView(text);
        Button retry = new Button(this);retry.setText("重新进入游戏");retry.setOnClickListener(v -> createGame());panel.addView(retry);
        if(guest){
            Button home=new Button(this);home.setText("返回我的大厅");home.setOnClickListener(v->switchServer(RoomTarget.HOME,false));panel.addView(home);
        }
        recovery = panel;root.addView(panel, new FrameLayout.LayoutParams(-1,-1));immersive();
    }

    private void immersive() {
        if (Build.VERSION.SDK_INT >= 30) {
            getWindow().setDecorFitsSystemWindows(false);
            WindowInsetsController controller = getWindow().getInsetsController();
            if (controller != null) { controller.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);controller.hide(WindowInsets.Type.systemBars()); }
        } else {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE);
        }
    }
    @Override public void onWindowFocusChanged(boolean focused) { super.onWindowFocusChanged(focused);if (focused) immersive();else pauseInput(); }
    @Override public void onBackPressed() { requestExit(); }
    private void requestExit() {
        if (customView != null) { hideCustom();return; }
        if(guest){
            pauseInput();new AlertDialog.Builder(this).setTitle("离开电脑房间？").setMessage(Uri.parse(startUrl).getAuthority())
                .setNegativeButton("继续游戏",(d,w)->immersive()).setPositiveButton("返回我的大厅",(d,w)->switchServer(RoomTarget.HOME,false)).show();
            return;
        }
        pauseInput();new AlertDialog.Builder(this).setTitle("离开游戏？").setMessage("退出会断开当前对局。资源缓存和设置会保留。")
            .setNegativeButton("继续游戏", (d,w) -> immersive()).setPositiveButton("退出", (d,w) -> finish()).show();
    }
    @Override protected void onPause() { pauseInput();if (game != null) game.onPause();super.onPause(); }
    @Override protected void onResume() { super.onResume();if (game != null) game.onResume();immersive(); }
    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode,resultCode,data);
        if (requestCode == PICK_FILE && fileCallback != null) { fileCallback.onReceiveValue(resultCode == RESULT_OK && data != null ? new Uri[]{data.getData()} : null);fileCallback = null; }
        if (requestCode == SAVE_FILE && pendingBackup != null) {
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                try (OutputStream file=getContentResolver().openOutputStream(data.getData(),"wt")) {
                    if (file!=null) { file.write(pendingBackup.getBytes(StandardCharsets.UTF_8));Toast.makeText(this,"设置备份已保存",Toast.LENGTH_SHORT).show(); }
                } catch (Exception e) { Toast.makeText(this,"设置备份未保存，请重试",Toast.LENGTH_SHORT).show(); }
            }
            pendingBackup=null;
        }
    }
    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if(consumeShare(intent)||!Intent.ACTION_VIEW.equals(intent.getAction()))return;
        RoomTarget target=RoomTarget.parse(intent.getDataString(),true);
        if(target==null||target.room==null)return;
        askServer(target);
    }
    @Override protected void onDestroy() {
        if(roomPrompt!=null){roomPrompt.dismiss();roomPrompt=null;}
        if(motion!=null)motion.close();
        if(WebViewFeature.isFeatureSupported(WebViewFeature.SERVICE_WORKER_BASIC_USAGE))
            ServiceWorkerControllerCompat.getInstance().setServiceWorkerClient(null);
        if (fileCallback != null) { fileCallback.onReceiveValue(null);fileCallback = null; }
        if (game != null) { root.removeView(game);game.destroy();game = null; }super.onDestroy();
    }
}
