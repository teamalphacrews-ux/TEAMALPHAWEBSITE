package com.studioxos.mobile.beta;

import android.app.*;
import android.content.*;
import android.graphics.*;
import android.graphics.drawable.GradientDrawable;
import android.hardware.biometrics.*;
import android.net.Uri;
import android.os.*;
import android.provider.Settings;
import android.view.*;
import android.webkit.*;
import android.widget.*;
import java.io.*;
import java.nio.charset.StandardCharsets;

public final class StudioActivity extends Activity {
    private static final int AUTH = BiometricManager.Authenticators.BIOMETRIC_STRONG
            | BiometricManager.Authenticators.DEVICE_CREDENTIAL;
    private static final String LOCK = "studio-lock";
    private WebView web;
    private FrameLayout root;
    private LinearLayout cover;
    private TextView heading, detail;
    private Button action;
    private StudioBrowser browser;
    private DevicePort bridge;
    private boolean locked, ready, failed, started, authenticating;
    private String destination;
    private int navigation;
    private CancellationSignal authentication;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        getWindow().setDecorFitsSystemWindows(false);
        root=new FrameLayout(this);
        root.setBackgroundColor(0xff090c1c);
        setContentView(root);
        root.setOnApplyWindowInsetsListener((view, insets) -> {
            Insets area=insets.getInsets(WindowInsets.Type.systemBars() | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
            view.setPadding(area.left,area.top,area.right,area.bottom);
            return WindowInsets.CONSUMED;
        });
        web=new WebView(this);
        root.addView(web,match());
        web.setBackgroundColor(0xff090c1c);
        web.setSaveEnabled(false);
        WebSettings prefs=web.getSettings();
        prefs.setJavaScriptEnabled(true);
        prefs.setDomStorageEnabled(true);
        prefs.setAllowFileAccess(false);
        prefs.setAllowContentAccess(false);
        prefs.setMixedContentMode(WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        prefs.setUserAgentString(prefs.getUserAgentString()+" StudioXOS/Android");
        prefs.setSupportMultipleWindows(false);
        prefs.setJavaScriptCanOpenWindowsAutomatically(false);
        CookieManager.getInstance().setAcceptThirdPartyCookies(web,false);
        bridge=new DevicePort(this,web,asset("workspace.js"));
        browser=new StudioBrowser(this);
        web.setWebViewClient(browser);
        web.setWebChromeClient(browser.chrome);
        makeCover();
        destination=StudioPolicy.start(getIntent().getAction());
        locked=lockEnabled();
        if (Build.VERSION.SDK_INT>=33) getOnBackInvokedDispatcher().registerOnBackInvokedCallback(
                android.window.OnBackInvokedDispatcher.PRIORITY_DEFAULT,this::goBack);
        renderState();
    }

    private String asset(String file) {
        try (InputStream src=getAssets().open(file); ByteArrayOutputStream buf=new ByteArrayOutputStream()) {
            byte[] bytes=new byte[8192];
            int n;
            while ((n=src.read(bytes))!=-1) buf.write(bytes,0,n);
            return new String(buf.toByteArray(),StandardCharsets.UTF_8);
        } catch (IOException e) { throw new IllegalStateException("Workspace bridge missing",e); }
    }

    private int dp(int value){return Math.round(value*getResources().getDisplayMetrics().density);}
    private FrameLayout.LayoutParams match(){return new FrameLayout.LayoutParams(-1,-1);}
    private TextView label(int size,int color,int top) {
        TextView text=new TextView(this);
        text.setTextSize(size); text.setTextColor(color); text.setGravity(Gravity.CENTER);
        text.setPadding(0,dp(top),0,0);
        cover.addView(text);
        return text;
    }

    private void makeCover() {
        cover=new LinearLayout(this);
        cover.setOrientation(LinearLayout.VERTICAL);
        cover.setGravity(Gravity.CENTER);
        cover.setPadding(dp(28),dp(18),dp(28),dp(18));
        cover.setBackground(new GradientDrawable(GradientDrawable.Orientation.TL_BR,
            new int[]{0xff181e4d,0xff080b1b,0xff12112a}));
        ImageView mark=new ImageView(this);
        mark.setImageResource(R.drawable.studio);
        cover.addView(mark,dp(80),dp(80));
        heading=label(25,Color.WHITE,22);
        heading.setTypeface(Typeface.DEFAULT_BOLD);
        detail=label(16,0xffc2c9e7,12);
        detail.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_POLITE);
        action=new Button(this);
        GradientDrawable button=new GradientDrawable(GradientDrawable.Orientation.LEFT_RIGHT,
                new int[]{0xff1562e5,0xff6141d8});
        button.setCornerRadius(dp(28));
        action.setBackground(button); action.setAllCaps(false); action.setTextColor(Color.WHITE);
        action.setOnClickListener(v -> {if(locked) authenticate(true,null);else load();});
        LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(dp(200),dp(54));lp.topMargin=dp(26);
        cover.addView(action,lp);
        root.addView(cover,match());
    }

    void renderState() {
        boolean hidden=locked || failed || !ready;
        web.setVisibility(hidden?View.INVISIBLE:View.VISIBLE);
        cover.setVisibility(hidden?View.VISIBLE:View.GONE);
        action.setVisibility(locked||failed?View.VISIBLE:View.GONE);
        heading.setText(locked?R.string.locked:failed?R.string.err_title:R.string.app_name);
        detail.setText(locked?R.string.unlock_body:failed?R.string.err_body:R.string.launch);
        action.setText(locked?R.string.unlock:R.string.retry);
    }

    void load(){
        failed=false;ready=false;started=true;renderState();
        web.loadUrl(destination);
    }

    void navigating(){
        bridge.reset();
        browser.cancelRequests();
        int id=++navigation;
        failed=false;
        web.postDelayed(()->{
            if(id==navigation && !ready && !failed && !isDestroyed()){
                web.stopLoading();
                failure();
            }
        },30000);
    }
    void loaded(String url){
        if (failed || !StudioPolicy.trusted(url) || !StudioPolicy.trusted(web.getUrl())) return;
        ready=true;renderState();bridge.attach();
    }
    void failure(){
        failed=true;ready=false;bridge.reset();
        renderState();
    }
    boolean active(){return !locked && !isFinishing() && !isDestroyed() && ready && !failed && StudioPolicy.trusted(web.getUrl());}
    boolean lockEnabled(){return getPreferences(MODE_PRIVATE).getBoolean(LOCK,false);}
    boolean canLock(){return getSystemService(BiometricManager.class).canAuthenticate(AUTH)==BiometricManager.BIOMETRIC_SUCCESS;}
    void authenticate(boolean enabled, String request){
        if(authenticating || !canLock()){
            if(request!=null) bridge.fail(request,"Set a device screen lock first.");
            else detail.setText("Set up your device screen lock to unlock Studio X OS.");
            return;
        }
        authenticating=true;
        authentication=new CancellationSignal();
        int page=navigation;
        BiometricPrompt prompt=new BiometricPrompt.Builder(this)
                .setTitle(request==null?"Unlock Studio X OS":enabled?"Enable app lock":"Disable app lock")
                .setAllowedAuthenticators(AUTH).build();
        prompt.authenticate(authentication,getMainExecutor(),new BiometricPrompt.AuthenticationCallback(){
            @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult result){
                authenticating=false;
                if(isDestroyed()) return;
                if(request!=null && page==navigation && active()){
                    getPreferences(MODE_PRIVATE).edit().putBoolean(LOCK,enabled).apply();
                    bridge.reply(request,true);
                } else if (request==null) {
                    locked=false;
                    if(!started) load();else {renderState();bridge.attach();}
                }
            }
            @Override public void onAuthenticationError(int code, CharSequence message){
                authenticating=false;
                if(isDestroyed())return;
                if(request!=null && page==navigation) bridge.fail(request,"Authentication cancelled.");
                else if(locked) detail.setText(message);
            }
        });
    }

    @Override protected void onNewIntent(Intent intent){
        super.onNewIntent(intent);
        String page=StudioPolicy.start(intent.getAction());
        if(page.equals(StudioPolicy.LOGIN)) return;
        destination=page;
        if(locked) started=false;
        else load();
    }
    @Override protected void onResume(){
        super.onResume();
        web.onResume();
        if(locked) authenticate(true,null);
        else if(!started) load();
    }
    @Override protected void onPause(){
        web.onPause();CookieManager.getInstance().flush();super.onPause();
    }
    @Override protected void onStop(){
        if(lockEnabled() && !isChangingConfigurations()){locked=true;renderState();}
        super.onStop();
    }
    private void goBack(){
        if(locked || failed || !ready){finish();return;}
        final int page=navigation;
        web.evaluateJavascript("(()=>{let d=document.querySelector('dialog[open],[role=dialog],[aria-modal=true]');"+
          "let close=d?.querySelector('button[aria-label^=Close],button[title^=Close]')||document.querySelector('button[aria-label=\"Close More menu\"]');"+
          "if(close && close.getClientRects().length){close.click();return true}return false})()",handled->{
            if(page!=navigation || !active() || "true".equals(handled))return;
            if(web.canGoBack())web.goBack();else moveTaskToBack(true);
        });
    }
    @Override public void onBackPressed(){goBack();}
    @Override protected void onActivityResult(int code,int result,Intent intent){
        super.onActivityResult(code,result,intent);browser.picked(code,result,intent);bridge.picked(code,result,intent);
    }
    @Override public void onRequestPermissionsResult(int code,String[] names,int[] results){
        super.onRequestPermissionsResult(code,names,results);browser.permissions(code,results);
    }
    @Override protected void onDestroy(){
        navigation++;
        if(authentication!=null)authentication.cancel();
        bridge.reset();browser.cancelRequests();
        root.removeView(web);web.destroy();
        super.onDestroy();
    }
}
