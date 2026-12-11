package local.zhixing.station;

import android.app.job.JobInfo;
import android.app.job.JobParameters;
import android.app.job.JobScheduler;
import android.app.job.JobService;
import android.content.ComponentName;
import android.content.Context;

public class SyncJob extends JobService {
    private static final int ID=7020;
    private StationSync.Listener listener;
    static void schedule(Context c){
        JobScheduler jobs=(JobScheduler)c.getSystemService(Context.JOB_SCHEDULER_SERVICE);
        if(jobs!=null && jobs.getPendingJob(ID)==null){
            jobs.schedule(new JobInfo.Builder(ID,new ComponentName(c,SyncJob.class))
                    .setRequiredNetworkType(JobInfo.NETWORK_TYPE_ANY).setPeriodic(15*60*1000L).setPersisted(true).build());
        }
    }
    @Override public boolean onStartJob(JobParameters params){
        ClassReminder.refresh(this);
        listener=finished->{if(finished && listener!=null){listener=null;jobFinished(params,false);}};
        StationSync.request(this,listener);return true;
    }
    @Override public boolean onStopJob(JobParameters params){StationSync.cancel(listener);listener=null;return true;}
}
