# Agent Note: 以仅 Host 投影单元实现本地用量账本

Status: implemented

[English](2026-12-14-local-usage-ledger.md) | 中文

## 问题

此前只能按会话查看 token 用量。`tokenUsage` 和 `sessionStats` 投影会再次折叠分叉会话继承的前缀，因此跨会话求和会让父会话的用量按分叉数重复计入；它们也不保存路由和小时，无法支撑按模型或按天的汇总。[规格 session/0002](../../../../specs/session/0002-local-usage-dashboard.md) 负责用户可见的契约。

## 决策

`@squidharness/squid-session-usage` 注册仅 Host 的投影单元 `usageLedger`，并提供 `usage` Remote 命名空间。[包 README](../../../../packages/session/session-usage/README.zh.md) 负责其 Config 和 Remote 参考。

- 该单元只计算位于会话继承切点及之后的事件；路由和步骤跟踪也读取继承事件，因此分叉会话自己的首次尝试也有路由。
- 行按 UTC 小时、类型（`chat` | `compaction`）、提供方和模型为键，只保存计数器。Host 按请求的时区把小时换算为本地日期；比率由客户端推导。
- 尝试由 token-meter 的 `normalizeAttemptUsage` 归一化，与 `deriveTurnTokenUsage` 使用同一校验器，因此面板与轮次披露对有效样本的判断一致。同一 `(turn, step)` 的重复结算会替换先前的结算，即使它位于更早的小时。
- 活跃会话通过 `sessionProjections.stateOf` 读取；已存储会话通过 `sessionProjectionCache.cachedState` 读取，这是受生命周期标识保护、零 I/O 的已存储检查点读取。`SessionProjectionRegistry.stateOfCheckpoint` 是为仅 Host 单元提供服务的注册表接口，`viewCheckpoint` 会跳过这些单元。
- 没有已存储账本的会话在首次请求汇总时惰性建立索引，每次 `backfillConcurrency` 个，通过 `observeSession(..., { projectionMode: 'none' })` 读取，并用 `coldSnapshot` 回写，因此每个旧日志跨重启只读取一次。崩溃收尾事件是确定性的，因此回写结果与之后实时恢复时折叠的结果一致。
- `session.delete` 在所有存储都遗忘该会话后发出仅 Host 的 `api-session/deleted`；服务移除该会话并发出会被转发的 `usage/updated`，客户端据此重新获取。

## 考虑过的替代方案

**通过 `cachedSnapshot` 读取 `wire` 单元。** 现有的两个读取接口只服务 `wire` 单元，而 `session.list` 和实时投影帧会把所有 `wire` 单元发送给浏览器，因此每个列表行都会携带其会话的小时账本。

**对 `tokenUsage` 求和。** 它没有路由、小时或分叉切点。

**为账本设立单独的存储域。** 这会重复投影缓存的写入路径和失效逻辑。

**用 Host 时钟决定“今天”。** 客户端发送 `asOf` 和时区，使汇总在测试中保持确定，并在时钟不一致时符合用户的日期。

**只在下一次列表中检测删除。** 已打开的页面会继续显示已删除的用量，直到其他操作触发重新获取。

## 影响

账本随活跃小时增长（每天使用 8 小时、持续一年的会话约每个模型 3,000 行）。偏移为 :30 或 :45 的时区可能把最多 45 分钟的用量移到相邻日期。崩溃后落后于日志的已存储行最多滞后正在运行的那一轮，直到会话再次打开。会话日志未记录的模型调用（例如标题生成）不计入。

## 测试

`packages/session/session-usage/tests` 覆盖尝试去重与重试、分叉切点、压缩行、计时、UTC、America/Sao_Paulo 和 Asia/Kolkata 的本地日期分桶、热力图四分位、连续天数、带回写且无网络访问的惰性索引，以及删除。注册表、缓存、token-meter 和 session-controller 包分别测试其新增接口。
