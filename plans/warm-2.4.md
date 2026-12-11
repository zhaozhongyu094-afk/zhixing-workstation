# 知行工作站 2.4.0-beta.2 暖灰版核验记录

2026 年 12 月 11 日　构建 32　基于 `20f6134`。以下截图均使用隔离的合成数据。安卓画面来自编译进 APK 的离线页面，桌面画面来自应用实际静态资源，两者在 Chromium 中运行。

![桌面实际首页](warm-2.4/desktop.png)

[桌面课程与随手记](warm-2.4/sidebar.png) · [深色搜索](warm-2.4/search.png) · [手机首页](warm-2.4/android.png) · [手机深色详情](warm-2.4/sheet.png)

## 操作变化

| 区域 | 核对方法 |
|---|---|
| 外观 | 两端切换明暗，重开检查偏好。切主页面时观察导航和正文，开启减少动态效果后再试。暖灰底、纸白阅读层、炭黑按钮在静态档也应可用。 |
| 今日 | 先看有课日，再换到无课日。排除取消项，起止时间不完整时查看课表。课程名称相同时按场次定位。 |
| 课表 | 电脑端打开详情并输入文字，刷新时改变教室。原输入节点、选区和草稿保留。「定位课表」聚焦对应周与场次。手机端拖手柄、反向、取消，确认正文滚动独立。 |
| 检索 | 试中文组词、旧结果晚到、同名资料、长列表，以及从搜索连读两篇再逐层返回。退出搜索后不把检索词保存在历史记录里。 |
| 学习与项目 | 在近期安排、期末复习和进度记录间切换。学习证据取自可查的来源。项目按当前与历史筛选，项目表单分别保留草稿，远端结果只更新对应项目。协会可以按类别和历史通知查阅。 |
| 记录 | 电脑任务按版本写入和撤销，操作回执与状态在同一事务中更新。手机同步来的任务只读。日记切换日期保留本次会话草稿，中文组词期间禁止误保存。 |
| 同步 | 等待批准和撤权时隐藏受限内容，保留离线文件和个人记录。收到有效快照或核验过的 204 后才按当轮功能授权处理可选的工作区同步和配图传输。重新授权后再次核对。 |

## 本轮结果

| 检查 | 观察 |
|---|---|
| Python | 39 项通过，包括原有服务、版本检查、导入、个人事务、幂等写入、条件撤销与数据回滚。 |
| Node 与 Chromium | 17 项通过。覆盖桌面动效降级、查询乱序、跨页阅读、日记输入、任务交互、课表定位和 320 至 1600 像素内多种宽度。 |
| Android SDK 36 | 以 Java 8 源码兼容参数编译，经 D8、aapt 和 zipalign，检查清单、DEX、资源、字体和许可。对齐后未签名 APK 为 237,573 字节，旧基线同环境为 255,224 字节。 |
| APK 内页面 | 离线学习、触控、暖灰主题三组运行通过。首页与课表分别开关详情 24 次。核对 80 像素跟手、六档宽度、五个标签、搜索第 28 项、撤权与本地输入。徽标边缘 571 个像素超过阈值，中央为 0。 |

## 复测方法

使用带 Node 和 Python Playwright 的隔离环境。浏览器脚本默认使用 Edge，也可以把 `ZHIXING_TEST_BROWSER` 设为本机 Chromium 可执行文件。下列命令在仓库根目录运行，`$apk` 指向本地候选包。

```powershell
python -m unittest discover -p "test_*.py"
node --test test_change_inbox.mjs test_command.cjs test_desktop_learning.cjs test_entry_safety.cjs test_glass_lens.cjs test_glass_material.cjs test_note_reader.cjs test_today_flow.cjs
$offline = Join-Path $env:TEMP "zhixing-check-32.html"
python -c "from pathlib import Path; import sys,zipfile; Path(sys.argv[2]).write_bytes(zipfile.ZipFile(sys.argv[1]).read('assets/dashboard.html'))" $apk $offline
node android/tests/study_home.cjs $offline
node android/tests/warm_home.cjs $offline
python android/tests/touch_feedback.py $apk
```

## 发布前待核对

- 当前环境未执行 Windows 原生 WebView2 和安卓实体设备的安装、升级、原生输入法、返回手势、通知与小组件复验。模拟长按未选中文字，普通选区验证通过，需在安卓真机上复测长按。
- 新增的 Android 框架测试需要 Robolectric 与 JUnit。隔离 JVM 对同步状态分支的验证不能代替完整设备联调。尚未完成同机三轮滚动性能对照。
- 真实发布需用原密钥签名并核对最终大小、证书、升级及数据恢复。260 KiB 的更新限制保持不变。本轮没有发布、写入正式更新通道或合并主分支。
