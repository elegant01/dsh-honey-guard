# Changelog

本文件记录 dsh-honey-guard 面向用户的显著变更。格式参考 Keep a Changelog，版本遵循语义化版本（SemVer）。

## [0.4.0] - 2026-12-18

本次发布补齐检测覆盖面、误报/漏报治理、脱敏可观测性与告警可操作性。

### 新增

**P0 · 检测器扩展与自定义规则**
- 内置新增 6 类检测器：GCP Service Account JSON（`"type": "service_account"`）、Azure Storage 连接串（`DefaultEndpointsProtocol=`）、Slack token（`xoxb-`/`xoxp-`）、Stripe live key（`sk_live_`/`rk_live_`）、npm token（`npm_`）、JWT（三段 base64url，要求 `eyJ` 头）。
- 每类新增检测器都配有结构合法的蜜罐生成规则。
- 新增配置 `customDetectors: { name, pattern, replacement }[]`：启动时编译并纳入扫描管线；命中时日志 `hits` 记录规则名，便于统计触发频次。

**P1 · 误报/漏报反馈闭环**
- 新增 `honey_feedback` 工具：支持 false positive（误报）与 false negative（漏报）两类反馈。误报记录检测器名、上下文摘要（不含真实值）与时间戳；漏报样本落盘前需二次确认。反馈写入 `~/.dsh/honey-guard/feedback.jsonl`。
- 面板按检测器展示误报计数与误报率（误报次数 / 总命中次数）；误报率偏高时提示「检测器 X 近期误报率偏高，建议检查正则边界」。

**P2 · 脱敏覆盖率与扫描盲区**
- 在 `agent/pre-step` 与 `tools/post-execute` 记录扫描文本总长度与命中替换长度，覆盖率 = 命中替换长度 / 总扫描长度；面板展示会话级与全局趋势。某轮文本量很大但零命中时提示「本轮未触发任何检测器，请确认是否包含未覆盖格式的敏感值」。
- 出站消息 surface 不在已知挂载点时记录 `unscanned` 事件；面板汇总 unscanned 计数与最近事件。

**P3 · 金丝雀告警上下文与自动处置**
- 金丝雀跨会话命中时，系统通知附带来源会话 ID、当前会话 ID、金丝雀注册时间，以及命中的金丝雀片段（仅含金丝雀本身，不含周围上下文）。
- 新增配置 `autoIsolateOnCanary`（默认关闭）：开启后跨会话命中会把会话标记为「隔离」，其后续出站消息强制额外扫描一次，面板高亮隔离会话。
- 金丝雀命中写入 `canary-events.jsonl`（来源/目标会话与时间），面板提供时间线视图。
- 面板常驻展示「金丝雀（canary token）」的通俗说明与空状态提示，避免用户看不懂该区块。

**P4 · 脱敏日志查询与回放**
- 新增 `honey_query` 工具：按时间范围、检测器类别、会话 ID、surface 过滤查询替换记录，返回过滤后记录（不含真实值与蜜罐值）。
- 回放模式：给定会话 ID，按时间顺序展示该会话每次替换的类别与数量。
- 面板日志卡片增加过滤输入框与类别筛选下拉。

**界面**
- 新增设置页专属入口 `settings.section`（id `honey-guard`，order 45），可直接从设置页进入「蜜罐守卫」面板。
- 新增插件图标 `assets/icon.svg`（盾牌 + 蜜罐滴 + 金丝雀点），通过 `package.json` 的 `icon` 字段声明，替换设置标签页的默认齿轮图标。

### 变更
- 检测类别枚举新增 `gcp_service_account`、`azure_connection`、`slack_token`、`stripe_key`、`npm_token`、`jwt`，并为每类补充对应蜜罐生成规则；同一会话同一真实值仍映射到同一蜜罐（保持替换确定性）。

### 安全 / 修复
- 新检测器正则避免灾难性回溯：GCP/Azure 使用无嵌套量词的有界字符类，JWT 要求 `eyJ` 头与最短段长，避免误伤 `1.2.3` 这类版本号。
- 自定义规则配置错误（正则非法/不安全）时 fail-open：记录 warn 日志，跳过该规则，不阻塞出站消息。
- 反馈与告警落盘遵循既有值安全约定：日志、统计、审计事件不含真实值或蜜罐值，除非用户显式提交漏报样本并二次确认。
- 新增字段写入既有 JSON 时保持向后兼容，旧版本读取不报错。

## 更早版本

- **0.3.0** — 选中文本即标记、会话面板告警、标准路由鉴权；兼容 DSH 0.3.0（去掉已移除的设置页包注入、放宽 host 包 peer 上限）。
- **0.2.x** — `honey_log` in-chat 替换日志查看器、设置卡片；opt-in 值安全替换日志（`logFile` / `logHoneys`）；JSON Schema 子集修复。
- **0.1.x** — 首个可用版本：出站密钥→蜜罐替换（F1–F11）、金丝雀（canary token）告警、值安全统计，以及 `honey_mark` / `honey_restore` / `honey_stats` 工具；GitHub Actions OIDC 发布流水线。
