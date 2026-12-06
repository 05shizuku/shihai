# task-10 前端进度（Amikar 的外置工作记忆）

> 为什么有这个文件：task_card update 带长文本时 id 字段发不出（已报维护者，救援机制待验证）。
> 进度落这里——下次被叫醒，先读这个文件接上。

## 已完成 · 第一批（2026-12-07）
- `desktop/src/splash.html` v2.0「醒来三拍」（3106→4146 字节，含第二批拖拽区）：
  - 星呼吸（原样保留）→ 标题浮现 → 日志窗亮起，错峰淡入上浮（0.3s / 0.45s / 0.6s）
  - 日志窗：渐变底 + 内高光 + 外投影 + 圆角 10px；新行进入动画；按钮排淡入 + 按下微沉
  - frame:false 窗口补拖拽区：整面 -webkit-app-region:drag，按钮 no-drag
  - JS / HTML 结构零改动
- 备份：`desktop/src/splash.html.bak`（3106 字节原文，回滚 = 复制回去）

## 已完成 · 第二批（2026-12-07）：main.js「第三拍：主窗浮现」
- 修掉 boot 硬切空档：旧代码主窗 ready 前 destroy splash，中间有零点几秒两窗都不在的桌面裸奔
- 新增 `fadeWindow`（opacity 步进 16ms/帧）+ `dismissSplash`（淡出 220ms 后 destroy，幂等）
- 主窗 ready-to-show：淡入 320ms → show → 120ms 后 splash 淡出接力（两窗叠变，无裸奔）
- 两个坑自查补掉：
  - startHidden（开机自启）时主窗不 show，splash 照旧收掉（原版行为，防回归）
  - Windows 上 show 前设的 opacity 可能被忽略 → show 后再压一次 0（双保险）
- `restartFamily` 成功路径同走 dismissSplash
- 备份：`desktop/src/main.js.bak`（15700 字节原文，回滚 = 复制回去）

## 下一步
1. 跑 desktop 验证：启动 → splash 三拍 → 主窗淡入 + splash 淡出接力（第三拍动效）
2. index.html（shell/web/）设计层评审：启动页与聊天页视觉语言拉齐（星标 / 深蓝底 / 圆角窗的延续）

## 受限说明（index.html 为什么还没动）
- `shell/web/index.html` 325,901 字节 / 277,345 字符。writeFile 上限放宽到 1MB 解决的是工具端；
  真正的瓶颈在**模型单条回复的输出长度**——27.7 万字符整写谁（我或小弟）都发不出去。
- 设计语言已读（头部 2 万字符）：识海星图深夜底色家族，深蓝底 + 紫罗兰主色 #6c5ce7，
  左导航工作台骨架（v1.2~v4.0 多批施工），已有 Design System v1.0 变量层。
- 手术路线二选一（维护者定夺，我不擅自扩工具面）：
  a) 壳侧加增量 patch 通路（如 POST /web/file/patch，按行/按锚点替换）
  b) 我产出小补丁块（CSS 追加段），人工粘贴进 </style> 前
- 我已想好的第一个改动：对话流消息行加入场动画（rise .25s，与 splash 呼应），风险低。

## 已知坑（给自己）
- task_card update + 长 patch → id 发不出（二分实验钉死：两字段 action+id 能过，长文本在场 id 必丢）。
  救援机制（不带 id 自动补唯一 in-progress 卡）第一测没触发（2026-12-07）——待维护者确认壳重启状态。
  卡更新别硬试，进度落这个文件。
- 卡 CAS 正常：「revision 过期」报错 = id 到了但缺 expectedRevision，正常挡下不是故障。
- writeFile 整写纪律：写前必读原文；.bak 先行；带 task-10 批注（人名+日期），可审计可回滚。
