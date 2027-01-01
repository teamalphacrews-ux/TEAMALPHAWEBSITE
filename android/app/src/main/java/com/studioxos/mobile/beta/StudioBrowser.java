package com.studioxos.mobile.beta;

import android.Manifest;
import android.app.*;
import android.content.*;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.net.Uri;
import android.os.Message;
import android.webkit.*;
import java.util.*;

final class StudioBrowser extends WebViewClient {
    private final StudioActivity app;
    private ValueCallback<Uri[]> picker;
    private PermissionRequest capture;
    private AlertDialog dialog;
    private static final int MEDIA=71,UPLOAD=72;
    StudioBrowser(StudioActivity app){this.app=app;}

    @Override public boolean shouldOverrideUrlLoading(WebView web, WebResourceRequest request){
        if (!request.isForMainFrame()) return false;
        Uri uri=request.getUrl();
        if (StudioPolicy.trusted(uri.toString())) return false;
        if (request.hasGesture() && app.active()) {
            String scheme=uri.getScheme();
            if (StudioPolicy.external(uri.toString())) open(uri);
            else if ("tel".equals(scheme)||"mailto".equals(scheme)||"sms".equals(scheme)){
                try {app.startActivity(new Intent("tel".equals(scheme)?Intent.ACTION_DIAL:Intent.ACTION_SENDTO,uri));}
                catch(ActivityNotFoundException ignored){unavailable();}
            } else unavailable();
        } else unavailable();
        return true;
    }

    private void unavailable(){
        android.widget.Toast.makeText(app,"Use email to sign in. Open other services in your browser.",
                android.widget.Toast.LENGTH_LONG).show();
    }

    private void open(Uri uri){
        try{app.startActivity(new Intent(Intent.ACTION_VIEW,uri).addCategory(Intent.CATEGORY_BROWSABLE));}
        catch(ActivityNotFoundException ignored){unavailable();}
    }

    @Override public void onPageStarted(WebView view,String url, Bitmap icon){
        app.navigating();
        if(!StudioPolicy.trusted(url)){view.stopLoading();app.failure();}
    }
    @Override public void onPageCommitVisible(WebView view,String url){app.loaded(url);}
    @Override public void onPageFinished(WebView view,String url){app.loaded(url);}
    @Override public void onReceivedHttpError(WebView view,WebResourceRequest request,WebResourceResponse response){
        if(request.isForMainFrame())app.failure();
    }
    @Override public void onReceivedError(WebView view,WebResourceRequest request,WebResourceError error){
        if(request.isForMainFrame())app.failure();
    }

    void cancelRequests(){
        if(picker!=null){picker.onReceiveValue(null);picker=null;}
        if(dialog!=null){dialog.dismiss();dialog=null;}
        if(capture!=null){capture.deny();capture=null;}
    }

    void picked(int code,int result,Intent data){
        if(code!=UPLOAD || picker==null)return;
        ValueCallback<Uri[]> reply=picker;
        picker=null;
        ArrayList<Uri> uris=new ArrayList<>();
        if(result==Activity.RESULT_OK && data!=null){
            ClipData clip=data.getClipData();
            if(clip!=null){
                for(int i=0;i<Math.min(clip.getItemCount(),20);i++)uris.add(clip.getItemAt(i).getUri());
            }else uris.add(data.getData());
        }
        uris.removeIf(u->u==null || !"content".equals(u.getScheme()));
        reply.onReceiveValue(uris.isEmpty()?null:uris.toArray(new Uri[0]));
    }

    void permissions(int code,int[] results){
        if(code!=MEDIA || capture==null)return;
        PermissionRequest r=capture;capture=null;
        boolean allowed=app.active() && results.length==r.getResources().length;
        for(int result:results)allowed&=result==PackageManager.PERMISSION_GRANTED;
        if(allowed)r.grant(r.getResources());else r.deny();
    }

    final WebChromeClient chrome=new WebChromeClient(){
        @Override public boolean onShowFileChooser(WebView web,ValueCallback<Uri[]> callback,FileChooserParams p){
            if(!app.active() || picker!=null)return false;
            Intent intent=new Intent(Intent.ACTION_OPEN_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                .setType("*/*").putExtra(Intent.EXTRA_ALLOW_MULTIPLE,p.getMode()==FileChooserParams.MODE_OPEN_MULTIPLE);
            String[] types=p.getAcceptTypes();
            if(types.length>0 && types[0].contains("/")) intent.putExtra(Intent.EXTRA_MIME_TYPES, types);
            picker=callback;
            try{app.startActivityForResult(intent,UPLOAD);}
            catch(ActivityNotFoundException e){picker=null;callback.onReceiveValue(null);}
            return true;
        }
        @Override public void onPermissionRequest(PermissionRequest r){
            if(!app.active() || !StudioPolicy.trusted(r.getOrigin().toString()) || capture!=null){
                r.deny();return;
            }
            List<String> permissions=new ArrayList<>();
            for(String resource:r.getResources()){
                if(PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(resource))permissions.add(Manifest.permission.RECORD_AUDIO);
                else if(PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(resource))permissions.add(Manifest.permission.CAMERA);
                else {r.deny();return;}
            }
            if(permissions.isEmpty()){r.deny();return;}
            capture=r;
            String devices=permissions.size()>1?"your camera and microphone":permissions.contains(Manifest.permission.CAMERA)?"your camera":"your microphone";
            dialog=new AlertDialog.Builder(app).setTitle("Studio X OS")
                .setMessage("Allow the studio to use "+devices+" for this call or recording?")
                .setPositiveButton("Continue",(d,i)->{
                    if(capture==r)app.requestPermissions(permissions.toArray(new String[0]),MEDIA);
                }).setNegativeButton("Cancel",(d,i)->{r.deny();capture=null;})
                .setOnCancelListener(d->{r.deny();capture=null;}).show();
        }
        @Override public void onPermissionRequestCanceled(PermissionRequest r){
            if(r==capture){capture=null;if(dialog!=null)dialog.dismiss();}
        }
    };
}
