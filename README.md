# 知行工作站

个人学习工作站，包含 Windows 桌面端、安卓离线客户端、课表与 Wiki 阅读、随手记、日记及设备同步。首个 GitHub 版本基线为 **2.3.4（build 30）**。

## 3.0.0-beta.4（build 39）

从变化列表进入当前事项可以逐层返回，搜索定位保留原来的课表周次和复习筛选。安卓在「更多」里切换 Wiki 原文与阅读视图时记住段落，刚写下的随手记可立即勾选，撤销入口在底栏上方。连续改选从屏幕当前的位置和亮度接续。触屏保存成功可使用系统确认触觉，关闭触觉或动效也能看到结果。

Windows 保留搜索前的编辑位置，收到其他端的新记录时不重开专注窗口。旧冲突确认不能放弃之后输入的内容。两端可以找回本次会话中已失去原记录的草稿。关闭窗口前提示有未保存的内容，这些草稿不会因此写入通用浏览器存储。

安卓通过「更多 → 立即刷新 → 安装新版」更新。Windows 提供可写版和独立的只读试用版。开启双端发布后，电脑在关闭工作站窗口时自动安装已校验的新版。[交互问题清单、模块边界和复测方法](plans/interaction-3.0-beta.4.md)

## 3.0.0-beta.3（build 38）

安卓底栏和 Windows 侧栏切页时，标题与正文一起指示方向。换日期、翻课表、切换复习科目、进出 Wiki、展开项目和开始专注都有对应的内容反馈。触屏可在转场途中继续点按。

仅开启系统「减少透明度」时使用实色表面，保留页面过渡。选择「静态」或开启系统减少动态、高对比度时关闭动效。安卓更新入口为「更多 → 立即刷新 → 安装新版」。Windows 本轮提供本地只读候选。[动效范围与复测方法](plans/content-motion-3.0-beta.3.md)

## 3.0.0-beta.2（build 37）

本次改进安卓和桌面端的按压、滑选、弹窗与返回。重点检查了手指移出、切换途中反向、键盘快速切页，以及减少动态效果。安卓「更多 → 立即刷新 → 安装新版」用于获取签名更新。Windows 仍为本地只读候选。[交互检查与复测数据](plans/interaction-3.0-beta.2.md)

## 3.0.0-beta.1（安卓 build 36 已推送，Windows 只读候选）

从「今日」进入下一科，或在「学习 → 期末复习」按状态选择科目。考核安排与建议复习日单独显示，打开依据和专注均不会自动改动进度。手机仅使用已授权清单与本机已有的离线笔记。[迭代计划与验证](plans/zhixing-3.0.md)

## 安卓 2.4.0-beta.4（build 34）

底栏支持按住滑选，松手切页，滑回原项或移出底栏可取消。顶栏显示当前页面，阅读笔记时可返回原处。已安装并授权的手机可在「更多 → 立即刷新 → 安装新版」获取已发布的签名包。

Windows 源码保留 beta.3 的课程侧栏、全局搜索与独立草稿。两端均支持暖灰明暗主题和三档材质。[交互验收记录](plans/warm-v11.md) · [早期暖灰版截图](plans/warm-2.4.md)

## 本机双端更新

在已开启双端更新的发布机上，`python android/build.py` 会校验签名并将正式 APK 推送到安卓「软件更新」。Windows 与安卓版本号和构建号一致时，发布程序会构建可写 EXE，校验入口、内置版本和页面资源，备份旧版并更新电脑。若先构建 Windows，配套 APK 就绪前会保留当前程序。

| 操作 | 命令 |
| --- | --- |
| 将单独验收过的 APK 用于双端发布 | `python publish_release.py --both --android "<验收通过的 APK>"` |
| 同时指定验收过的 Windows 可写包 | 在上述命令后加 `--windows "<可写 EXE>"` |
| 只发布安卓 | `python publish_release.py --android-only --android "<验收通过的 APK>"` |
| 用同版本的已签名 APK 补发或重试电脑更新 | `python windows_release.py` |

两个开关分别位于安装目录，默认关闭，仅对该安装库及关联 Git 工作树生效。移除对应文件即可停止该端后续自动发布。

- 安卓使用 `发布包/安卓软件更新/auto-publish.enabled`，内容为 `zhixing-android-auto-v1`。
- Windows 使用 `发布包/软件更新/auto-install.enabled`，内容为 `zhixing-windows-auto-v1`。需要已有的已签名桌面版本和本机发布环境。正在使用时会等窗口关闭，再切换后台服务。更新记录保存在同目录的 `auto-update.json`。

构建号应递增。已安装相同文件时跳过，遇到同号异包或校验失败时停止。日记验收版、`--local-candidate`、`--output-dir` 和 `ZHIXING_APK_OUT` 均不触发自动发布。仅拉取 Git 仓库也不会安装更新。手机完成刷新后仍由本人确认安装。

当转发服务暂时不可达时，上传最多尝试三次，失败会报错并保留签名文件供重试。若提示构建号冲突或请求超限，先核对版本与体积。

## 安装与版本记录

已发布的 Windows EXE 和原签名安卓 APK 见 [v2.3.4 Release](https://github.com/zhaozhongyu094-afk/zhixing-workstation/releases/tag/v2.3.4)。2.3.4 的导航、文字折射与输入保护记录在[交互优化计划与验收](plans/2.3.4交互优化计划单.md)。功能入口和安装步骤见[使用说明](使用说明.md)。

## 本地开发

在 Windows 使用 Python 3.13。首次检出，用下面的 PowerShell 命令准备空课表示例。恢复个人配置时，可从原电脑单独复制 reviewed.json。

```powershell
if (!(Test-Path reviewed.json)) { Copy-Item reviewed.example.json reviewed.json }
python -m pip install cryptography
python -m unittest discover -p "test_*.py"
```

桌面入口是 app.py，前端在 static/，WebView2 宿主在 windows/。安卓客户端位于 android/，构建脚本会将共享界面资源打进 APK。两个正式构建入口分别是 build_windows.py 和 android/build.py，所需 Windows、Android 工具链和本机签名材料见对应脚本。安卓构建使用 ANDROID_HOME 或 ANDROID_SDK_ROOT，以及 JAVA_HOME 或 PATH 中的 JDK。

relay-edgeone/ 保存本次工作站源码所带的同步服务快照。同步服务独立仓库见 [zhixing-sync](https://github.com/zhaozhongyu094-afk/zhixing-sync)。个人课表、Wiki 正文、日记数据库、设备凭据和签名私钥均保存在各自的本机位置。

## 本机目录

桌面端从用户配置目录 `%LOCALAPPDATA%/StudyWorkbench/workstation-paths.json` 读取路径。缺省时，Wiki 位于工作站目录下的 `wiki-vault/`，项目列表包含知识库自身。可用下列配置添加项目；相对路径以工作站目录为基准。保留已有项目的 ID 即可继续使用已绑定的对话和记录。

```json
{
  "wikiRoot": "wiki-vault",
  "traceFile": "example-sources/trace.csv",
  "projects": {
    "example": {"name": "示例项目", "field": "学习", "directory": "projects/example", "entry": "README.md"}
  }
}
```

若打包的桌面程序与 `reviewed.json` 分开存放，可在同一配置中用 `stationRoot` 指定安装资料目录。该配置留在本机。
