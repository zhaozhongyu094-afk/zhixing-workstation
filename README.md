# 知行工作站

个人学习工作站，包含 Windows 桌面端、安卓离线客户端、课表与 Wiki 阅读、随手记、日记及设备同步。首个 GitHub 版本基线为 **2.3.4（build 30）**。

## 2.4.0-beta.2 暖灰工作区

开发分支版本为 **2.4.0-beta.2（构建 32）**。桌面、安卓共用暖灰明暗主题。日期选择、课程详情和随手记直接使用工作站数据。原版的材质档位仍可分别设置。

- Windows 左侧导航可以收起。用 Ctrl+K 搜课程、待办、本地记录、项目和资料。无关键词时提供快捷操作。按 Esc 可从关联笔记逐层回到搜索结果。
- 安卓底栏依次为「今日、课表、学习、事项、记录」。拖动详情顶部的手柄可以收起或回位，点「定位课表」可跳到对应课程。已同步的桌面待办保持只读。
- 本轮修改在开发分支验证。安装与更新请继续使用经原签名验证的发布版本。

[桌面首页](plans/warm-2.4/desktop.png) · [安卓首页](plans/warm-2.4/android.png) · [暖灰版交互与核验记录](plans/warm-2.4.md) · [上一版记录](plans/glass-2.4.md)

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
