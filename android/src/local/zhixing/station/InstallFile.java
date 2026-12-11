package local.zhixing.station;

import android.content.ContentProvider;
import android.content.ContentValues;
import android.database.Cursor;
import android.database.MatrixCursor;
import android.net.Uri;
import android.os.ParcelFileDescriptor;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileNotFoundException;

public class InstallFile extends ContentProvider {
    static final Uri URI=Uri.parse("content://local.zhixing.station.install/ready.apk");
    @Override public boolean onCreate(){return true;}
    @Override public String getType(Uri u){return URI.equals(u)?"application/vnd.android.package-archive":null;}
    @Override public ParcelFileDescriptor openFile(Uri u,String mode)throws FileNotFoundException{
        if(!URI.equals(u)||!"r".equals(mode))throw new FileNotFoundException();
        return ParcelFileDescriptor.open(SoftwareUpdate.apk(getContext()),ParcelFileDescriptor.MODE_READ_ONLY);
    }
    @Override public Cursor query(Uri u,String[] projection,String selection,String[] args,String order){
        if(!URI.equals(u))throw new IllegalArgumentException();
        String[] cols=projection==null?new String[]{OpenableColumns.DISPLAY_NAME,OpenableColumns.SIZE}:projection;
        MatrixCursor result=new MatrixCursor(cols);Object[] row=new Object[cols.length];
        File f=SoftwareUpdate.apk(getContext());
        for(int i=0;i<cols.length;i++){
            if(OpenableColumns.DISPLAY_NAME.equals(cols[i]))row[i]="知行工作站.apk";
            else if(OpenableColumns.SIZE.equals(cols[i]))row[i]=f.length();
        }
        result.addRow(row);return result;
    }
    @Override public Uri insert(Uri u,ContentValues values){throw new UnsupportedOperationException();}
    @Override public int delete(Uri u,String s,String[] a){throw new UnsupportedOperationException();}
    @Override public int update(Uri u,ContentValues v,String s,String[] a){throw new UnsupportedOperationException();}
}
