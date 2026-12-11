# 知行工作站私有同步服务

独立 EdgeOne Makers 项目 zhixing-sync-relay 服务于 sync.nolansage.online。内容、软件发布和设备权限使用不同资源。本站的存储服务保存加密的工作站内容，解密密钥由 Windows 和获准的手机持有。

## 2.0 设备

安卓使用本机不可导出的 RSA 密钥签署请求。新设备向 `POST /api/device` 登记公钥。Windows 用已有的所有者凭据核对设备指纹、批准设备或撤销权限。Windows 用手机公钥包装内容密钥。手机通过已签名的 status 请求取得自己的密钥封包。

已登记的手机使用 `GET /api/device?op=data`、`op=wiki&part=head` 和 `op=release` 读取日程、Wiki 和签名软件。每个请求校验设备签名、请求时间、完整路径和撤销状态。客户端可发送已知版本，未变更时返回 204。长时间离线时，手机通过 `op=history&page=N` 补收经过授权范围筛选的加密变更页，每页 16 条。电脑先发布各页，再发布日程快照的新游标。2.3 的随手记、关联备注、复习勾选和专注经独立加密的个人记录通道双向同步。

原手机从 1.x 升级时可以提交迁移证明。已授权电脑同时核实旧读取令牌和内容密钥的持有证明，一次自动迁移后，其余新设备需要人工核对。1.x 兼容接口在切换后仅提供冻结的旧快照与升级包。Wiki 仓库的 GitHub Actions 继续使用限定于 Wiki 的发布凭据。

## 2.1 私人日记

已授权的手机首次打开日记时向独立的 `/api/diary` 请求设备专用密钥封包。Windows 用已批准的手机公钥包装日记密钥。日记中转使用独立的 `zhixing-diary-v1` 存储。手机离线保存修改，联网后可按同一操作 ID 重发。中转接收操作后，手机显示「等待 Windows 入库回执」。Windows 通过 Wiki 日记命令行写入，随后将加密回执交给手机。修订冲突会保留两端版本供用户核对。撤销设备后，日记接口会拒绝该设备后续请求。

## 部署

在现有环境中运行 `node --test test.mjs device.test.mjs`，再运行 `python package_upload.py`。打包使用固定版本 Blob SDK 和 esbuild，ZIP 只含函数、依赖及原项目静态入口。仅含源码的私有 Git 仓库和生产部署各自更新。

从已登录的 EdgeOne CLI 部署到此项目的 Production 环境。仓库版本的 ZIP 在 dist 下。

```powershell
npx.cmd --yes edgeone@1.7.7 makers deploy "dist/zhixing-sync-relay.zip" --name zhixing-sync-relay --env production --area overseas --skip-ai-gateway-sync
```

Production 环境沿用 ZHIXING_READ_TOKEN 和 ZHIXING_WRITE_TOKEN。旧读取令牌为旧版升级服务，写令牌供受信的桌面发布端管理设备与数据。私有凭据不进入安装包和源码。

## 2.3 个人记录与配图

个人记录复用设备指纹审批与撤销、加密操作和 Windows 入库回执。请求走 `/api/diary?scope=workspace`，独立的 Blob 存储及每设备派生密钥承载记录和分页视图。日记继续使用自己的存储及接口。

配图使用签名读取的 `/api/device?op=images&part=head` 及分块。Windows 仅打包授权正文实际引用的本地图片，先写备用分块再切换清单。手机逐块校验并保留上次完整下载。
