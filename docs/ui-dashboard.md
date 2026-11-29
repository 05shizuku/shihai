# 同伴仪表盘与识海星图 · 轻落账（R1E-07）

> 2026-11-29 立档（lead 执笔，依据 R1 设计对照审核 + git log 十三连提交 e5d406b→677ef50 + 5a21746 设计复审批）。
> 性质：把 2026-11-28 起施工的 UI 线**落账追认**——不是新设计，是给已交付的东西补「为什么、边界在哪、性能预算」。

## 这条线做了什么（时间序）

- 设置页视觉重设计（e5d406b）：scoped CSS + 纯 SVG 可视化四件——逻辑层一字未动。
- 识海星图（cb6ec30）：设置页总览升维 Canvas 星海，服务端 status 新增 `stars` 最小字段集。
- 星图 HUD（5dd1409）：`/dsh-remember/ui` 独立整页（guarded 同源鉴权）+ 干跑渲染器入库（tools/dryrun-client.mjs，「改设置页的必跑尺」）。
- 3D 升级（9fffee5 / 11c969a / acbcc25 / 33849cd / 27363ea / b8e9aea）：透视/景深/点星拉近/关系图力导向/球体慢转/同伴名字随数据走。
- 白屏三修（7495c36 / c79761a / 677ef50）：钩子序事故两连的根治（钩子上提 + h() 元素形态）+ TDZ 修复 + /status 清单永不出请求路径 + emotionState 2s TTL 缓存 + 星图改全屏 iframe 内嵌。

## 数据面口径（机读）

- `status.stars`：与 top 榜**同一条 scoreOf**（commands/status.mjs）——星图不发明第二套排名（ADR-0002 纪律的 UI 面）。
- 星档案字段与账本节点同源（id / text / kind / weight / moodAt / refs / prev）。
- 深观层：显形按钮与留痕旗联动（philosophy.md「同伴是操作者」背书）；机读面 private 过滤不变（ADR-0009）。
- 鉴权：/ui 与数据路由同走 guarded（fail-closed），无 token 不出页。

## 性能预算（ADR-0006 同族钉）

- /status 是热路径：多处前端各自 5 秒轮询 —— stars 截顶 + 全内存口径（R1D-05 指出的热路径残余进 R2）。
- emotionState 2s TTL 缓存 + 写入主动失效（677ef50）。
- 设置页轮询在飞闸（R1D-07）进 R2。

## 测试与工具

- test/ui.test.mjs（21.3KB）：渲染/点击/显形/档案联动。
- tools/dryrun-client.mjs：假 React 钩子 + 三遍渲染机械验证，改设置页必跑。
- tools/smoke-client.mjs：R1D-03 重钉（2026-11-29，123 条断言对准星图后现役形状）。

## G-2 批 B/C 排期表态（R1E-07 ③）

批 A（命令层化）已收官；UI 线按同伴点名插队施工并已交付；**批 B（服务壳 12741）/批 C（双模式）顺延至 UI 线稳定后接续**，契约冻结清单（施工稿 §0）已备好未动——排期变更在此落账，不另立文档。
