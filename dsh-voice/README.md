# dsh-voice —— 给她一副嗓子

识海标配插件（2026-12-20 猫猫拍板「这些都可以做成识海的标配，音色那些他们要自己去调整的」）：
常驻发声服务——POST /say 直接在扬声器上说话，不走 QQ 消息。

## 能力

- `POST /say` `{text, voice?, rate?, pitch?, volume?}` → edge-tts 合成（默认配方：Xiaoyi、rate -8%）→ ffmpeg 音量滤镜 → 扬声器同步播放 → `{ok, durationMs}`
- `GET /health` → `{ok, quietNow, edgeTtsFound, playing, config}`
- 时段护栏：默认 **23:00-08:00 安静**（深夜不出声；`quiet_hours` 是正常静音非报错）
- 音色是**默认值不锁死**：`voice`/`rate`/`pitch` 每家自己调（请求参数 > config > DEFAULTS）

## 配置

`<DSH_HOME>/.dsh-voice/config.json`（热读取）：

```json
{ "quietStart": "23:00", "quietEnd": "08:00", "volume": 50, "voice": "zh-CN-XiaoyiNeural", "rate": "-8%" }
```

## 依赖

edge-tts 可执行文件（探测顺序：`edgeTtsPath` 配置 → 仓库同级 `rvc/venv310/Scripts/edge-tts.exe` → PATH）。
探测失败服务照起，`/health.edgeTtsFound=false`，`/say` 返回 `edge_tts_not_found`。

## 启动

随识海加载（profile bundle 挂载）；服务起在 `http://127.0.0.1:50500`（仅回环）。

### 开机自启（可选，服务随识海启动通常已够）

```
schtasks /create /tn dsh-voice /tr "node E:\大肥鱼\shihai\dsh-voice\index.js" /sc onlogon
```

## 测试

```
node --test test/
```

覆盖：时段护栏纯逻辑（同日/跨午夜/边界/坏形保守）、出厂默认值形状。
HTTP 层（thin）不测——已在实机验证（voice-organ 第一期 + 主人亲耳验收 2026-12-20）。
