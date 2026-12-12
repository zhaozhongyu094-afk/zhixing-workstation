using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Text;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

internal static class Program {
    [DllImport("shell32.dll", CharSet=CharSet.Unicode)]
    private static extern int SetCurrentProcessExplicitAppUserModelID(string id);
    [DllImport("user32.dll")]
    private static extern bool AllowSetForegroundWindow(uint pid);
    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
    [DllImport("user32.dll", CharSet=CharSet.Unicode)]
    private static extern IntPtr FindWindow(string type, string caption);

    [STAThread]
    public static void Main(string[] args) {
        Uri origin;
        bool preview=args.Length==3 && args[2]=="--preview";
        if((args.Length!=2 && !preview) || !Uri.TryCreate(args[0],UriKind.Absolute,out origin) ||
           origin.Scheme!="http" || origin.Host!="127.0.0.1" || origin.AbsolutePath!="/" ||
           origin.UserInfo!="" || origin.Query!="" || origin.Fragment!="" || !Path.IsPathRooted(args[1])) return;
        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        string scope=@"Local\Zhixing.Window."+WindowsIdentity.GetCurrent().User.Value+"."+origin.Port;
        SetCurrentProcessExplicitAppUserModelID(preview?"NolanSage.Zhixing.LocalCandidate":"NolanSage.Zhixing.Workstation");
        bool first;
        using(var focus=new EventWaitHandle(false,EventResetMode.AutoReset,scope+".Focus"))
        using(var single=new Mutex(true,scope,out first)) {
            if(!first) {
                uint pid;
                IntPtr previous=FindWindow(null,origin.Port==8766?"知行工作站 · 日记验收":StationWindow.Title);
                if(previous!=IntPtr.Zero && GetWindowThreadProcessId(previous,out pid)!=0) AllowSetForegroundWindow(pid);
                focus.Set();
                return;
            }
            using(var window=new StationWindow(origin,args[1],focus,preview)) Application.Run(window);
        }
    }
}

internal sealed class StationWindow : Form {
    internal const string Title="知行工作站";
    private readonly Uri origin;
    private readonly string profile;
    private readonly bool preview;
    private readonly EventWaitHandle focus;
    private readonly WebView2 web=new WebView2();
    private RegisteredWaitHandle activateWait;
    private Panel errorPanel;
    private bool initializing;
    private bool checkingClose, closeAccepted;

    internal StationWindow(Uri origin,string profile,EventWaitHandle focus,bool preview) {
        this.origin=origin; this.profile=profile; this.focus=focus; this.preview=preview;
        Text=preview?"知行工作站 · 本地只读候选":origin.Port==8766?"知行工作站 · 日记验收":Title; Icon=Icon.ExtractAssociatedIcon(Application.ExecutablePath);
        StartPosition=FormStartPosition.CenterScreen; AutoScaleMode=AutoScaleMode.Dpi;
        var bounds=Screen.FromPoint(Cursor.Position).WorkingArea;
        Size=new Size(Math.Min(1280,(int)(bounds.Width*.92)),Math.Min(900,(int)(bounds.Height*.9)));
        MinimumSize=new Size(440,360); BackColor=Color.FromArgb(247,246,243);
        web.Dock=DockStyle.Fill; web.DefaultBackgroundColor=BackColor;
        Controls.Add(web);
        Shown+=delegate {
            activateWait=ThreadPool.RegisterWaitForSingleObject(focus,delegate {
                if(!IsDisposed && IsHandleCreated) {
                    try { BeginInvoke((Action)FocusWindow); } catch(InvalidOperationException) { }
                }
            },null,Timeout.Infinite,false);
            InitializeBrowser();
        };
        FormClosing+=CheckDraftsBeforeClosing;
        FormClosed+=delegate { if(activateWait!=null) activateWait.Unregister(null); };
    }
    // Disposing a WebView can bypass beforeunload. Ask the local page only
    // whether anything is at risk, never for the contents of the drafts.
    private async void CheckDraftsBeforeClosing(object sender, FormClosingEventArgs e) {
        if(closeAccepted || e.CloseReason!=CloseReason.UserClosing || e.Cancel ||
           !web.Visible || web.CoreWebView2==null) return;
        e.Cancel=true;
        if(checkingClose) return;
        checkingClose=true;
        string state=null;
        try {
            var check=web.ExecuteScriptAsync("Boolean(window.Work?.hasDrafts?.())");
            if(await Task.WhenAny(check,Task.Delay(1800))==check) state=await check;
        } catch(Exception) { state=null; }
        if(IsDisposed || Disposing) return;
        if(state!="false") {
            string message=state=="true"?
                "本窗口有未保存的草稿或正在保存的记录。关闭后可能丢失内容。仍要关闭吗？":
                "暂时无法确认草稿是否已经保存。仍要关闭窗口吗？";
            if(MessageBox.Show(this,message,Title,MessageBoxButtons.YesNo,MessageBoxIcon.Warning,
                               MessageBoxDefaultButton.Button2)!=DialogResult.Yes) {
                checkingClose=false;
                return;
            }
        }
        closeAccepted=true;
        BeginInvoke((Action)Close);
    }
    private void FocusWindow() {
        if(WindowState==FormWindowState.Minimized) WindowState=FormWindowState.Normal;
        Show(); Activate(); BringToFront();
        if(web.Visible) web.Focus();
    }
    private bool Local(Uri uri) {
        return uri.Scheme==origin.Scheme && uri.Host==origin.Host && uri.Port==origin.Port && uri.UserInfo=="";
    }
    private void OpenExternal(Uri uri) {
        if(preview) return;
        if(uri.Scheme!="http" && uri.Scheme!="https" && uri.Scheme!="obsidian") return;
        try { Process.Start(new ProcessStartInfo(uri.AbsoluteUri){UseShellExecute=true}); }
        catch(Exception) { MessageBox.Show(this,"Windows 未能打开此链接。",Title); }
    }
    private async void OpenLocalDocument(Uri uri) {
        try {
            var request=(HttpWebRequest)WebRequest.Create(uri);
            request.Proxy=null; request.AllowAutoRedirect=false; request.Timeout=10000;
            using(var response=(HttpWebResponse)await request.GetResponseAsync())
            using(var reader=new StreamReader(response.GetResponseStream(),Encoding.UTF8)) {
                if(response.StatusCode!=HttpStatusCode.OK || response.ContentLength>500000) return;
                string content=await reader.ReadToEndAsync();
                if(IsDisposed) return;
                var popup=new Form {Text="导入原件 · "+Title,Icon=Icon,StartPosition=FormStartPosition.CenterParent,Size=new Size(820,560)};
                popup.Controls.Add(new TextBox {Dock=DockStyle.Fill,Multiline=true,ReadOnly=true,ScrollBars=ScrollBars.Both,WordWrap=false,Text=content});
                popup.Show(this);
            }
        } catch(Exception) { if(!IsDisposed) MessageBox.Show(this,"原件暂时无法读取。",Title); }
    }
    private async void InitializeBrowser() {
        if(initializing || IsDisposed) return;
        initializing=true;
        try {
            if(web.CoreWebView2==null) {
                var environment=await CoreWebView2Environment.CreateAsync(null,profile);
                if(IsDisposed) return;
                await web.EnsureCoreWebView2Async(environment);
                if(IsDisposed) return;
                var core=web.CoreWebView2;
                core.Settings.IsStatusBarEnabled=false;
                core.Settings.AreHostObjectsAllowed=false;
                core.NavigationStarting+=delegate(object sender,CoreWebView2NavigationStartingEventArgs e) {
                    Uri uri;
                    if(!Uri.TryCreate(e.Uri,UriKind.Absolute,out uri) || !Local(uri)) {
                        e.Cancel=true;
                        if(uri!=null && e.IsUserInitiated) OpenExternal(uri);
                    }
                };
                core.NewWindowRequested+=delegate(object sender,CoreWebView2NewWindowRequestedEventArgs e) {
                    e.Handled=true;
                    Uri uri;
                    if(!e.IsUserInitiated || !Uri.TryCreate(e.Uri,UriKind.Absolute,out uri)) return;
                    if(Local(uri)) {
                        if(uri.AbsolutePath=="/api/import-original") OpenLocalDocument(uri);
                        else core.Navigate(uri.AbsoluteUri);
                    } else OpenExternal(uri);
                };
                core.DownloadStarting+=delegate(object sender,CoreWebView2DownloadStartingEventArgs e) {
                    if(preview) { e.Cancel=true;return; }
                    var deferral=e.GetDeferral();
                    BeginInvoke((Action)delegate {
                        try {
                            using(var save=new SaveFileDialog()) {
                                save.Title="保存文件"; save.FileName=Path.GetFileName(e.ResultFilePath);
                                save.OverwritePrompt=true; save.AddExtension=false;
                                if(save.ShowDialog(this)==DialogResult.OK) e.ResultFilePath=save.FileName;
                                else e.Cancel=true;
                                e.Handled=true;
                            }
                        } finally { deferral.Complete(); }
                    });
                };
                core.NavigationCompleted+=delegate(object sender,CoreWebView2NavigationCompletedEventArgs e) {
                    if(!e.IsSuccess && e.WebErrorStatus!=CoreWebView2WebErrorStatus.OperationCanceled)
                        ShowError("暂时无法连接本机工作站。后台服务重启后可重新连接。");
                };
                core.ProcessFailed+=delegate(object sender,CoreWebView2ProcessFailedEventArgs e) {
                    if(e.ProcessFailedKind==CoreWebView2ProcessFailedKind.BrowserProcessExited)
                        ShowError("窗口运行时已退出，请关闭窗口并重新打开知行工作站。");
                };
            }
            if(errorPanel!=null) { Controls.Remove(errorPanel); errorPanel.Dispose(); errorPanel=null; }
            web.Visible=true; web.CoreWebView2.Navigate(origin.AbsoluteUri);
        }
        catch(Exception) { if(!IsDisposed) ShowError("窗口无法启动。请检查 Microsoft Edge WebView2 运行时，或关闭窗口后重试。"); }
        finally { initializing=false; }
    }
    private void ShowError(string message) {
        if(IsDisposed) return;
        web.Visible=false;
        if(errorPanel!=null) { Controls.Remove(errorPanel); errorPanel.Dispose(); }
        var panel=new FlowLayoutPanel {Dock=DockStyle.Fill,FlowDirection=FlowDirection.TopDown,Padding=new Padding(36)};
        panel.Controls.Add(new Label {Text=message,AutoSize=true,MaximumSize=new Size(660,0)});
        var retry=new Button {Text="重新连接",AutoSize=true,Margin=new Padding(0,16,0,0)};
        retry.Click+=delegate { InitializeBrowser(); }; panel.Controls.Add(retry); Controls.Add(panel);
        errorPanel=panel;
    }
}
