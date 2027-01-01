package com.studioxos.mobile.beta;

import java.io.*;
import java.util.Base64;
import java.util.UUID;

/** One ordered, size-bounded document at a time. Never use a web filename for a local path. */
final class Transfer implements AutoCloseable {
    private static final int BLOCK = 192 * 1024;
    private final String id;
    private final int length;
    final String name, mime;
    private final File file;
    private OutputStream stream;
    private int index, written;

    Transfer(File dir, String id, String filename, int size, String mime) throws IOException {
        if (!UUID.fromString(id).toString().equals(id) || size<0 || size>50*1024*1024)
            throw new IllegalArgumentException("Invalid file");
        this.id=id;
        this.length=size;
        this.name=StudioPolicy.filename(filename);
        this.mime=mime.matches("[\\w.+-]{1,30}/[\\w.+-]{1,100}") ? mime : "application/octet-stream";
        file=File.createTempFile("export-", ".part", dir);
        stream=new BufferedOutputStream(new FileOutputStream(file));
    }

    boolean matches(String key) { return id.equals(key); }

    void append(String key, int pos, String b64) throws IOException {
        if (stream==null || !matches(key) || index!=pos || b64.length()>BLOCK*4/3)
            throw new IOException("Invalid chunk");
        byte[] bytes=Base64.getDecoder().decode(b64);
        if (bytes.length==0 || bytes.length!=Math.min(length-written,BLOCK))
            throw new IOException("Unexpected length");
        stream.write(bytes);
        written+=bytes.length;
        index++;
    }

    void finish(String key) throws IOException {
        if (stream==null || !matches(key) || written!=length) throw new IOException("Incomplete file");
        stream.close();
        stream=null;
    }

    void copyTo(OutputStream out) throws IOException {
        if (stream!=null || out==null) throw new IOException("No document");
        try (InputStream in=new FileInputStream(file)) {
            byte[] buffer=new byte[32768];
            int count;
            while ((count=in.read(buffer))!=-1) out.write(buffer,0,count);
            out.flush();
        }
    }

    @Override public void close() {
        if (stream!=null) try { stream.close(); } catch (IOException ignored) { }
        stream=null;
        file.delete();
    }
}
