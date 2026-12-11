package local.zhixing.station;

import java.io.*;
import java.net.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.*;
import java.security.cert.CertificateFactory;
import javax.net.ssl.*;
import javax.crypto.spec.SecretKeySpec;
import org.json.*;

/** JVM host for the actual mobile queue, signed HTTP client, encryption and receipt processing. */
public final class DiaryPeer implements DiarySync.Link {
    final KeyPair rsa;
    final String origin,id;
    final DiaryBook book,work;
    java.util.Set<String> pages=java.util.Collections.emptySet();
    boolean online=true;
    DiaryPeer(Path dir,String origin,JSONObject identity)throws Exception{
        this.origin=origin;
        KeyStore trust=KeyStore.getInstance(KeyStore.getDefaultType());trust.load(null,null);
        try(InputStream in=Files.newInputStream(dir.resolve("stage-ca.pem"))){
            trust.setCertificateEntry("stage",CertificateFactory.getInstance("X.509").generateCertificate(in));
        }
        TrustManagerFactory tm=TrustManagerFactory.getInstance(TrustManagerFactory.getDefaultAlgorithm());tm.init(trust);
        SSLContext ssl=SSLContext.getInstance("TLS");ssl.init(null,tm.getTrustManagers(),null);HttpsURLConnection.setDefaultSSLSocketFactory(ssl.getSocketFactory());
        if(identity==null){KeyPairGenerator gen=KeyPairGenerator.getInstance("RSA");gen.initialize(2048);rsa=gen.generateKeyPair();}
        else{
            KeyFactory f=KeyFactory.getInstance("RSA");
            rsa=new KeyPair(f.generatePublic(new java.security.spec.X509EncodedKeySpec(DeviceAccess.decode(identity.getString("pub")))),
                f.generatePrivate(new java.security.spec.PKCS8EncodedKeySpec(DeviceAccess.decode(identity.getString("priv")))));
        }
        id=DeviceAccess.hex(MessageDigest.getInstance("SHA-256").digest(rsa.getPublic().getEncoded()));
        byte[] fixtureKey=new byte[32];if(identity==null)new SecureRandom().nextBytes(fixtureKey);else fixtureKey=DeviceAccess.decode(identity.getString("aes"));
        SecretKeySpec aes=new SecretKeySpec(fixtureKey,"AES");Path store=dir.resolve("peer.enc");
        book=new DiaryBook(new DiaryBook.Storage(){
            public String read()throws Exception{return Files.exists(store)?DiarySync.reveal(aes,Files.readString(store)):null;}
            public void save(String data)throws Exception{Files.writeString(store,DiarySync.protect(aes,data));}
        });
        Path workFile=dir.resolve("work-peer.enc");
        work=new DiaryBook(new DiaryBook.Storage(){
            public String read()throws Exception{return Files.exists(workFile)?DiarySync.reveal(aes,Files.readString(workFile)):null;}
            public void save(String data)throws Exception{Files.writeString(workFile,DiarySync.protect(aes,data));}
        },true);
    }
    public String identity(){return id;}
    public byte[] unwrap(String s)throws Exception{return DeviceAccess.unwrap(rsa.getPrivate(),s);}
    public DeviceAccess.Reply exchange(String method,String query,JSONObject body)throws Exception{
        if(!online)throw new IOException();
        String path="/api/diary?"+query;HttpsURLConnection c=(HttpsURLConnection)new URL(origin+path).openConnection(Proxy.NO_PROXY);
        c.setConnectTimeout(4500);c.setReadTimeout(4500);return DeviceAccess.signedDiaryRequest(c,rsa.getPrivate(),id,path,method,body);
    }
    JSONObject execute(JSONObject msg)throws Exception{
        switch(msg.getString("cmd")){
            case "register": {
                HttpsURLConnection c=(HttpsURLConnection)new URL(origin+"/api/device").openConnection(Proxy.NO_PROXY);
                c.setDoOutput(true);c.setRequestMethod("POST");c.setRequestProperty("Content-Type","application/json");
                JSONObject body=new JSONObject().put("action","register").put("publicKey",DeviceAccess.encode(rsa.getPublic().getEncoded())).put("name","隔离验收设备");
                try(OutputStream out=c.getOutputStream()){out.write(body.toString().getBytes(StandardCharsets.UTF_8));}
                try(InputStream in=c.getInputStream()){JSONObject r=new JSONObject(new String(in.readAllBytes(),StandardCharsets.UTF_8));
                    if(!id.equals(r.getString("id")))throw new IOException();return r;}finally{c.disconnect();}
            }
            case "work-round":pages=DiarySync.workRound(work,this,pages);break;
            case "work-apply":return work.enqueue(msg.getJSONObject("op"));
            case "work-view":return work.view("workspace");
            case "work-resolve":work.resolve("workspace","work.set",msg.getString("item"),msg.getBoolean("keep"),msg.getInt("rev"));break;
            case "apply":return book.enqueue(msg.getJSONObject("op"));
            case "view":return book.view(msg.getString("date"));
            case "connect":online=msg.getBoolean("online");break;
            case "round":DiarySync.round(book,this,msg.getString("date"));break;
            case "resolve":book.resolve(msg.getString("date"),msg.getString("type"),msg.getString("item"),msg.getBoolean("keep"),msg.getInt("rev"));break;
            default:throw new IllegalArgumentException();
        }
        return new JSONObject().put("ok",true);
    }
    public static void main(String[] args)throws Exception{
        BufferedReader in=new BufferedReader(new InputStreamReader(System.in,StandardCharsets.UTF_8));
        DiaryPeer peer=new DiaryPeer(Path.of(args[0]),args[1],args.length>2?new JSONObject(in.readLine()):null);
        String raw;while((raw=in.readLine())!=null){
            JSONObject result;
            try{result=peer.execute(new JSONObject(raw));}
            catch(DeviceAccess.HttpFailure e){result=new JSONObject().put("http",e.code);}
            catch(Exception e){result=new JSONObject().put("error",e.getClass().getSimpleName());}
            System.out.println(result);System.out.flush();
        }
    }
}
