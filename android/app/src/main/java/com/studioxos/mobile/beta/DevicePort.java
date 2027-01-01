package com.studioxos.mobile.beta;

import android.app.*;
import android.content.*;
import android.net.Uri;
import android.print.*;
import android.provider.Settings;
import android.webkit.*;
import org.json.*;
import java.io.*;
import java.util.UUID;

/** A new, revocable capability per first-party top-level document. */
final class DevicePort {
    private final StudioActivity app;
    private final WebView web;
    private final String script;
    private static final int EXPORT=73;
    private WebMessagePort channel;
    private int generation;
    private boolean starting;
    private String workspace="", exportRequest;
    private Transfer transfer;
    private final File directory;

    DevicePort(StudioActivity app,WebView web,String script){
        this.app=app;this.web=web;this.script=script;
        directory=new File(app.getCacheDir(),"studio-exports");
        directory.mkdirs();
        File[] old=directory.listFiles();
        if(old!=null)for(File f:old)if(f.getName().endsWith(".part"))f.delete();
    }

    void attach(){
        if(channel!=null || starting || !app.active())return;
        String nonce=UUID.randomUUID().toString();
        int page=generation;
        starting=true;
        web.evaluateJavascript(script.replace("__STUDIO_NONCE__",nonce),value->{
            if(page!=generation)return;
            starting=false;
            if(!app.active() || !"true".equals(value))return;
            WebMessagePort[] pair=web.createWebMessageChannel();
            channel=pair[0];
            channel.setWebMessageCallback(new WebMessagePort.WebMessageCallback(){
                @Override public void onMessage(WebMessagePort port,WebMessage message){
                    if(port!=channel || generation!=page)return;
                    String raw=message.getData();
                    if(raw==null || raw.length()>280000)return;
                    String id="";
                    try{
                        JSONObject m=new JSONObject(raw);
                        id=m.getString("requestId");
                        if(!UUID.fromString(id).toString().equals(id))return;
                        if(!app.active() && !"contextChanged".equals(m.optString("type"))){
                            fail(id,"Unlock your studio first.");return;
                        }
                        handle(id,m);
                    }catch(Exception e){
                        fail(id,"Unable to complete this action. Try again.");
                    }
                }
            });
            web.postWebMessage(new WebMessage(nonce,new WebMessagePort[]{pair[1]}),Uri.parse(StudioPolicy.ORIGIN));
        });
    }

    private void handle(String key,JSONObject m) throws Exception {
        String kind=m.getString("type"),id=m.optString("id");
        switch(kind){
            case "deviceStatus":
                reply(key,new JSONObject().put("platform","android")
                        .put("privacyLockEnabled",app.lockEnabled()).put("canAuthenticate",app.canLock())
                        .put("pushConfigured",false).put("pushOptIn",false));return;
            case "workspaceContext":
                String next=m.getString("userId")+":"+m.getString("workspaceKey");
                if(!workspace.equals(next))abort();
                workspace=next;break;
            case "contextChanged":workspace="";abort();break;
            case "privacyLock":app.authenticate(m.getBoolean("enabled"),key);return;
            case "openSystemSettings":
                app.startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,Uri.parse("package:"+app.getPackageName())));break;
            case "open":
                String target=m.getString("url");
                if(!StudioPolicy.external(target))throw new IllegalArgumentException();
                if(StudioPolicy.trusted(target) && Uri.parse(target).getPath().startsWith("/quote-preview/")){
                    web.loadUrl(target);
                }else app.startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse(target)).addCategory(Intent.CATEGORY_BROWSABLE));
                break;
            case "share":
                String url=m.optString("url"),text=m.optString("text"),title=m.optString("title");
                if((!url.isEmpty()&&!StudioPolicy.external(url)) || title.length()>200 || text.length()>10000)
                    throw new IllegalArgumentException();
                String body=text.isEmpty() && url.isEmpty()?title:(text+"\n"+url).trim();
                app.startActivity(Intent.createChooser(new Intent(Intent.ACTION_SEND).setType("text/plain")
                        .putExtra(Intent.EXTRA_SUBJECT,title).putExtra(Intent.EXTRA_TEXT,body),"Share from Studio X OS"));
                break;
            case "print":
                app.getSystemService(PrintManager.class).print("Studio X OS",web.createPrintDocumentAdapter("Studio X OS"),new PrintAttributes.Builder().build());
                break;
            case "documentStart":
                if(transfer!=null || exportRequest!=null){fail(key,"Finish the current download first.");return;}
                transfer=new Transfer(directory,id,m.getString("filename"),m.getInt("size"),m.optString("mime"));
                break;
            case "documentAbort":
                if(transfer!=null && transfer.matches(id))abort();
                break;
            case "documentChunk":
                if(transfer==null)throw new IOException();
                transfer.append(id,m.getInt("index"),m.getString("data"));break;
            case "documentEnd":
                if(transfer==null || exportRequest!=null)throw new IOException();
                transfer.finish(id);
                Intent save=new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                        .setType(transfer.mime).putExtra(Intent.EXTRA_TITLE,transfer.name);
                app.startActivityForResult(save,EXPORT);
                exportRequest=key;return;
            default:fail(key,"This option is unavailable on this device.");return;
        }
        reply(key,true);
    }

    void picked(int code,int result,Intent data){
        if(code!=EXPORT || exportRequest==null)return;
        String id=exportRequest;
        exportRequest=null;
        Uri uri=data==null?null:data.getData();
        if(result!=Activity.RESULT_OK || uri==null || !"content".equals(uri.getScheme()) || transfer==null){
            abort();fail(id,"Download cancelled.");return;
        }
        int page=generation;
        Transfer selected=transfer;
        transfer=null;
        new Thread(()->{
            try(Transfer source=selected;OutputStream out=app.getContentResolver().openOutputStream(uri,"w")){
                source.copyTo(out);
            }catch(Exception e){
                app.runOnUiThread(()->{if(generation==page)fail(id,"Unable to save this file.");});
                return;
            }
            app.runOnUiThread(()->{if(generation==page)reply(id,true);});
        },"studio-download").start();
    }

    private void abort(){
        if(transfer!=null)transfer.close();
        transfer=null;
        if(exportRequest!=null)fail(exportRequest,"Download cancelled.");
        exportRequest=null;
    }

    void reset(){
        generation++;starting=false;
        if(channel!=null)channel.close();
        channel=null;workspace="";abort();
    }
    void reply(String key,Object value){respond(key,"result",value);}
    void fail(String key,String text){respond(key,"error",text);}
    private void respond(String key,String field,Object value){
        if(channel==null || key.isEmpty())return;
        try{channel.postMessage(new WebMessage(new JSONObject().put("requestId",key).put(field,value).toString()));}
        catch(JSONException | IllegalStateException ignored){/* Document closed during delivery. */}
    }
}
