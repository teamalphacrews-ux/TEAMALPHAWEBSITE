package com.studioxos.mobile.beta;

import java.io.*;
import java.nio.file.Files;
import java.util.*;

public class StudioChecks {
    private static int checks;
    private static void check(boolean ok) {
        if(!ok)throw new AssertionError("Failed check "+(checks+1));
        checks++;
    }
    interface Operation { void run() throws IOException; }
    private static void rejected(Operation action) {
        try { action.run(); throw new AssertionError("Unexpected success"); }
        catch (IOException | IllegalArgumentException expected){ checks++; }
    }

    public static void main(String[] args) throws Exception {
        check(StudioPolicy.trusted(StudioPolicy.LOGIN));
        check(StudioPolicy.trusted("https://studioxos.com:443/admin"));
        for(String bad:new String[]{null,"http://studioxos.com","https://studioxos.com:80",
                "https://studioxos.com@photos.invalid/admin","https://studioxos.com.photos.invalid/",
                "https://studioxos.com./login","https://user@studioxos.com/","file:///etc/hosts",
                "javascript:alert(0)","https://photos.invalid/#https://studioxos.com","//studioxos.com"}){
            check(!StudioPolicy.trusted(bad));
        }
        for(String bad:new String[]{"https://user@photos.invalid","https://photos.invalid/#token=foo",
                "https://photos.invalid/?%61ccess_token=test", "intent://photos", "file:///camera",
                "https://photos.invalid:1234","https://photos.invalid/?code=mock"}){
            check(!StudioPolicy.external(bad));
        }
        check(StudioPolicy.external("https://studioxos.com/quote/sample-wedding"));
        check(StudioPolicy.start(null).equals(StudioPolicy.LOGIN));
        check(StudioPolicy.start("https://untrusted.invalid").equals(StudioPolicy.LOGIN));
        check(StudioPolicy.start("com.studioxos.SHOOT").endsWith("/admin/shoot-day"));
        check(StudioPolicy.start("com.studioxos.TASKS").endsWith("/admin/post-production"));
        check(StudioPolicy.start("com.studioxos.CHAT").endsWith("/admin/team-chat"));
        check(StudioPolicy.filename("../../../a.pdf").indexOf('/')==-1);
        String id=UUID.randomUUID().toString();
        File dir=Files.createTempDirectory("test-transfer").toFile();
        rejected(()->new Transfer(dir,id,"x",50*1024*1024+1,"text/plain"));
        rejected(()->new Transfer(dir,id,"x",-1,"text/plain"));
        byte[] bytes=new byte[192*1024+9];
        new Random(100).nextBytes(bytes);
        var encode=Base64.getEncoder();
        String first=encode.encodeToString(Arrays.copyOf(bytes,bytes.length-9));
        String last=encode.encodeToString(Arrays.copyOfRange(bytes,bytes.length-9,bytes.length));
        try(Transfer t=new Transfer(dir,id,"Quote.pdf",bytes.length,"application/pdf")){
            rejected(()->t.append("other",0,first));
            rejected(()->t.append(id,1,last));
            rejected(()->t.append(id,0,"?"));
            rejected(()->t.append(id,0,last));
            t.append(id,0,first);
            rejected(()->t.append(id,0,first));
            rejected(()->t.finish(id));
            t.append(id,1,last);
            t.finish(id);
            ByteArrayOutputStream target=new ByteArrayOutputStream();
            t.copyTo(target);
            check(Arrays.equals(bytes,target.toByteArray()));
        }
        check(dir.delete());
        System.out.println(checks+" Android policy and document checks passed");
    }
}
