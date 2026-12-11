# 知行工作站

个人学习工作站，包含 Windows 桌面端、安卓离线客户端、课表与 Wiki 阅读、随手记、日记及设备同步。首个 GitHub 版本基线为 **2.3.4（build 30）**。

## 2.4.0-beta.1 双端界面

本分支为 **2.4.0-beta.1（build 31）**，包含首页课程透镜、导航边缘折射、按压反馈和弹窗调整。Windows 在页面底部选择「玻璃效果」，安卓在右上角「更多操作」中选择。完整、轻量、静态三档分别保存在各自设备上。

[桌面首页](plans/glass-2.4/desktop.png) · [安卓首页](plans/glass-2.4/android.png) · [交互说明、测试结果与待验证项](plans/glass-2.4.md)

## 安装与版本记录

已发布的 Windows EXE 和原签名安卓 APK 见 [v2.3.4 Release](https://github.com/zhaozhongyu094-afk/zhixing-workstation/releases/tag/v2.3.4)。2.3.4 的导航、文字折射与输入保护记录在[交互优化计划与验收](plans/2.3.4交互优化计划单.md)。功能入口和安装步骤见[使用说明](使用说明.md)。

## 本地开发

在 Windows 使用 Python 3.13。首次检出，用下面的 PowerShell 命令准备空课表示例。恢复个人配置时，可从原电脑单独复制 reviewed.json。

```powershell
if (!(Test-Path reviewed.json)) { Copy-Item reviewed.example.json reviewed.json }
python -m pip install cryptography
python -m unittest discover -p "test_*.py"
```

桌面入口是 app.py，前端在 static/，WebView2 宿主在 windows/。安卓客户端位于 android/，构建脚本会将共享界面资源打进 APK。两个正式构建入口分别是 build_windows.py 和 android/build.py，所需 Windows、Android 工具链和本机签名材料见对应脚本。项目侧栏和 Wiki 阅读使用的个人目录由 sources.py 配置。

relay-edgeone/ 保存本次工作站源码所带的同步服务快照。同步服务独立仓库见 [zhixing-sync](https://github.com/zhaozhongyu094-afk/zhixing-sync)。个人课表、Wiki 正文、日记数据库、设备凭据和签名私钥均保存在各自的本机位置。
