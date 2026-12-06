# 识海桌面版（shihai-desktop）

识海的桌面壳：把「Edge `--app` 快捷方式 + 手动开 run-service.cmd」收进一个真正的桌面应用 ——
任务栏/托盘有自己的名字与图标、单实例、服务家族自拉起、关窗驻托盘、NSIS 安装包。

## 它做什么

- **单实例**：重复点图标 = 唤起已有窗口，不双开。
- **服务家族自拉起**：壳(12742) 不健康 → detached 隐藏拉起 `service/supervisor.mjs`
  （12741 服务 + 12742 壳的自愈仍由监督器全权负责，桌面壳不越权当第二个监督器）。
- **token 零存储**：每次从数据家凭据文件现读
  （`<dataHome>\home\shihai-shell\web-token.json`、`<dataHome>\home\.dsh-remember\service-token.json`）。
  token 轮换（删文件重启即轮换）桌面壳零感知、零改配置。
- **托盘常驻**：打开识海 / 打开星图 / 重启服务家族 / 打开数据与日志目录 / 开机自启 / 退出。
  关窗 = 隐藏到托盘（服务照役）；「退出」只退桌面壳，**不动服务家族**。
- **窗口边界记忆** + 启动页（服务醒来前进度与失败真话，可重试/开日志）。
- 页面里点星图等 loopback 新窗 → 开桌面窗；外链 → 系统浏览器。

## 开发

```cmd
cd desktop
npm install          （建议 ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/）
npm start
```

## 打安装包

```cmd
cd desktop
npm run dist
```

产物：`dist\Shihai-Desktop-Setup-<版本>.exe`（NSIS 向导式安装：可选目录、桌面+开始菜单快捷方式）。

## 配置

`%APPDATA%\ShihaiDesktop\settings.json`（首启生成默认值）：

```json
{
  "repoRoot": "E:\\大肥鱼\\shihai",
  "dataHome": "E:\\大肥鱼\\数据",
  "shellPort": 12742,
  "servicePort": 12741,
  "nodeExe": "",
  "openAtLogin": false,
  "windowBounds": null
}
```

- `nodeExe` 空 = 用 PATH 上的 node，回退 `E:\nodejs\node.exe`；
- 换数据家/源码位置只改这两个字段，token 路径从 `dataHome` 级联派生（与 supervisor 同源单源）。

## 日志与排障

- 桌面壳日志：`%APPDATA%\ShihaiDesktop\shihai-desktop.log`
- 家族日志：`service\supervisor-stdout.log`、`service\service-*.log`、`shell\shell-out.log`
- 启动页失败时给出真话路径，可「重试 / 打开日志 / 数据目录 / 退出」。

## 红线

- 本壳只做「窗 + 托盘 + 拉起监督器」，不碰账本、不碰数据文件（读 token 文件只为进页面）；
- 不存 token、不写服务目录、不改 shell/service 任何行为。
