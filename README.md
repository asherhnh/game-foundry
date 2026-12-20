# Game Foundry

> AI 原生、本地优先、面向单人独立开发者的游戏设计与迭代工作台  
> AI-native, local-first game design and iteration workbench for solo developers

[简体中文](#简体中文) · [English](#english)

---

## 简体中文

### 项目定位

Game Foundry 不是通用图数据库、文档系统或聊天壳。它把外部品类证据、人的立项决定和后续制作变成同一条可审计链：

**R0 调研 → G0 立项 → G1 原型 → G2 切片 → G3 受控生产 → G4 RC → G5 人工 GO、发布与回退 → G6 线上迭代。**

- AI 负责组织、生成、生产、验证、记忆和下一轮提案。
- 人只负责意义、审美、价值判断和最终授权。
- 每次输入都必须改变推演、实验、任务、证据、门禁或下一动作；否则不写。
- R0–G6 控制面已落地；真实无头测试、GdUnit4、Windows 渲染输入、Windows 导出已实测。真实 itch 外发只差账号目标与凭据配置。

### 一分钟快速启动

环境要求：Node.js 24+、Godot 4.7.2。Windows 启动器会在 `pnpm` 不在 PATH 时，通过 Node.js 自带的 Corepack 自动取得项目锁定的 pnpm；只有直接执行下面的 pnpm 命令时才需先启用 pnpm。

在 Windows 上直接双击：

```text
outputs\启动 Game Foundry.exe
```

启动器会：

1. 无命令行窗口地完成依赖检查、构建与后台启动；
2. 等待 `http://127.0.0.1:4317` 就绪并自动打开浏览器；
3. 页面每 5 秒发送工作台心跳；
4. 关闭最后一个工作台浏览器窗口后，后台服务通常约 2.5 秒自动退出；
5. 浏览器被强制结束时，最多约 20 秒心跳失效后自动退出。

不需要额外停止脚本。详细操作见 [平台使用说明书](docs/平台使用说明书.md)。

### 项目切换与项目中心

- 全新安装不会默认载入 Ember Ring；首页只显示“新建我的项目”和“浏览示例项目”。
- 顶部项目名旁的 **切换项目** 按钮打开“项目中心”。
- 项目中心分为：**我的项目 / 已归档 / 示例项目**；示例区默认折叠。
- 新建项目只填三项：名称、可选一句说明、起点模板（空白或三个示例模板）。
- 从示例模板创建只复制意图图与关系，不复制场景、实验、轨迹、证据、锦标赛或审计运行数据。
- 支持编辑项目名称和一句说明（最多 400 字）、归档、恢复；永久删除只允许已归档用户项目，并必须输入准确项目名确认。
- 当前项目保存在服务端 `meta`，刷新或重新启动仍回到上次项目；归档当前项目后自动切到最近用户项目，否则回首页。
- 示例项目不可重命名、归档或删除；可以主动查看或以其为模板新建。
- 每个项目有独立工作目录。新建时可点“选择目录”用内置网页文件夹选择器浏览磁盘、粘贴绝对路径或新建文件夹；留空自动创建到 `workspaces/<项目ID>`。也可在“环境设置”里修改当前项目目录、用同一选择器挑选，或直接在资源管理器打开。
- 后续生成的 Godot 微原型与设计产物写入当前项目目录的 `labs/` 等子目录；归档或永久删除只清理平台数据，不会替你删除工作目录里的源码与素材。
- 三个内置示例使用 `.foundry/sample-workspaces/` 下的隔离目录，避免示例实验污染你的正式项目。

### 全局 Agent 与常设董事会 Board Room

- **只有一个 Agent 界面**：统一 `AgentWorkspace` 嵌入 Director Studio 左栏和 Board Room 主区；其他房间使用带待确认数量的右下折叠 pill 和右侧遮罩抽屉，不挤压页面。线程按项目隔离，可新建、切换、重命名、归档／恢复、删除；历史 Director 会话继续兼容。
- **交互契约**：Agent 不把必填信息做成表单。一次最多问一个关键问题，可用快捷选项；用户用自然语言修正，AI 自动合并。未确认内容只留在线程草案里；确认后的关键事实写入项目权威状态并长期复用，除非用户要求修改，否则不再重复询问。
- **异步、可追踪、幂等**：发送消息只创建持久 Run 并立即返回 `202 + runId`；阶段来自真实 `agent_turn_runs`（读取上下文→生成→校验→执行），不画假进度。相同 `clientMessageId` 并发提交只产生一次模型调用与一条用户消息。
- **格式失败不拖垮对话**：Codex 返回合法结构化 JSON 时执行工具；返回普通文本或损坏的 JSON 包装时，保存可恢复的回复正文并按纯文本回复，不再把整轮判失败。BoardMemo 若无法解析为合法结构，降级为本地确定性备忘录并记录 `model_fallback` 审计，而不是卡死或报错停摆。
- **三层上下文**：服务端生成 `AgentContextPack`（核心层→房间层→按需读取），超预算显式写入 `omittedSections`，锚点只能属于当前项目。上下文查看器会显示将发送给哪个 Provider／模型、估算 tokens、digest；API Key、admin token、其他项目内容不会进入上下文。
- **环境沿用与隐私**：OpenAI 兼容、DeepSeek、Codex CLI、Claude Code、本地确定性五类入口共用当前配置，默认思考等级 `max`。本地 CLI 在空临时目录、只读、无工具／无 MCP、最小环境下运行；财务明细可标为仅本地预算校验不发送给模型，但 Board 仍可在本地用限额与 runway 做确定性检查。
- **工具分级由服务端决定**：只读、可逆草稿、需人工确认三层；确认接口只接收 `actionId`，使用服务端保存的参数并校验状态、过期、项目、基线修订与摘要，重复确认返回同一结果。发布、冻结点、花费、删除、Board 表决、G0 确认与最终 GO/NO-GO 从不注册为 Agent 工具。
- **Board Agent 是常设委员会，不是调研页换皮**：独立于 Project Agent，只回答“现在是否还值得投下一档、有没有更值得的替代方向、什么信号应当缩范围／转向／暂停／停止”。首屏是“第一次董事会”和三个开头 chip；`InvestmentMandate`（所有者目标、时间、工时、现金与 AI 预算、最大损失、底线、币种、财务隐私）只在对话里逐步问清、自动合并，并显示为一张纯摘要卡；哪项不对继续在对话里说，用户只点一次确认。已生效授权书的修改也走对话＋确认卡，不出现表单。
- **投资档案与一屏决策**：右侧投资档案分论题／资源账本／调研／历史；主区始终是最新 `BoardMemo` 或 Board 对话。Memo 包含建议与置信度、三条事实／推断／假设依据、最强反证、最弱假设、2–3 个附成本与风险的具体选项、KILL／SCALE 标准、下一证据与下次触发点。人可改选，但覆盖建议必须写理由，同时保留 Board 异议供下次复议先复核。
- **分档放款与资源账本**：每次决议只批准下一档工时、现金、AI 预算与期限；账本自动汇总 Job、Grant、Agent usage 与手工确认，最多让用户确认实际工时与实际花费两项，未知保持 `null`，超过 7 天未确认标 stale，不估算利润或销量。
- **触发与反 fake work**：V1 自动触发 `r0_brief_ready`、G0 后首个 `first_experiment_outcome`、预算／工期偏差 ≥20%；任意房间可手动召开董事会。无新证据或资源变化时确定性返回“无需复议”，0 次模型调用、0 份纪要；自动模型复议每项目每日最多 2 次且受 AI 预算约束。已批准后再运行 `research.run` 会升级为人工确认，并明确警告会替代旧调研、退回 R0、使旧批准失效。
- **当前范围**：单项目、单 Board、自动触发默认开启、周例会默认关闭；跨项目投资组合、多 Board 人格、动态并行、后台无人值守与远程多用户后置。

### R0 调研证据 + G0 立项门

- 新建用户项目从 **Board Room** 开始。Board 主区负责投资对话、授权书与复议；点击右上“调研证据”进入原 Steam 调研与人工 R0/G0 页面。
- AI 从 Steam 美国区公共商店接口抓取品类顶部样本，保存名称、价格、上线日期、类型、单人/多人标签、Steam 用户推荐数和原始来源 URL。
- 每份来源快照有 SHA-256；外部事实与 AI 推断分开显示，并保留最强反证与下一步最便宜的验证。
- 有效比较样本少于 3 个时保持“证据不足”，不能由人强推；快照 30 天后自动过期，重新调研会让旧批准和旧 G0 确认失效。
- 人只做一个决定：带反证推进到 G0、先写清范围限制再立项，或停止这个方向。
- 调研通过后，Director 读取同一份调研记忆并补齐宪章、玩家承诺、体验支柱、核心循环；人再确认一次当前 G0 草案。
- G0 确认绑定宪章核心内容的摘要。后续改了支柱或承诺，旧确认自动失效；机制层普通迭代不会误伤它。
- 当前真实连接器覆盖 Steam 商店元数据，不代表销量、利润或完整行业报告；它用于发现可比样本与反证，不伪造市场规模。

### G2 垂直切片与生产准入

- G1 无硬阻塞通过后，在 **Slice Room** 启动 G2；Director 根据当前项目生成可核对的切片合同草案。
- 合同冻结代表性内容族、循环暴露、目标平台/输入/分辨率/FPS、最终品质描述和排除项；冻结后不再允许原地修改。
- 目标平台输入与性能必须由当前切片重新产生有效技术证据；G1 旧证据不能冒充 G2 检查。
- 冻结后必须新建真人 `player_behavior` 与 `echo` 实验；G2 回响实验可直接在 Experiment Lab 顶部选择“回响 · echo”创建。G1 旧玩家证据不会自动通过 G2。
- 商业或公开传播项目需记录至少 3 名首次接触目标玩家：能复述玩法、记得具体瞬间、主动继续、能向朋友描述，四项均需至少 2 个正向且严格多于负向。
- 最终品质样例必须是项目工作目录内真实文件；平台计算 SHA-256，人只做接受或退回。文件变化会使旧确认立即失效。
- 产能预测只能使用已进入游戏并通过验收的实际单位成本，或乐观/正常/悲观三档；单位公式至少 20% 缓冲、剩余至少 3 个同类单位；正常档超期时 G2 保持阻塞，先砍范围再重算。
- G2 门同时检查合同、技术、真人行为、回响、展示钩子、人工品质确认与产能；全部通过后由人放行进入 G3。

### G3 正式生产、独立验证与 Alpha 冻结

- G2 通过进入 G3 后，Production Room 启动 Alpha 周期，建立 Beta 风险测试与占位替换台账。
- **WorkOrder** 必须包含目标、允许写入范围、可观察验收和自治策略；当前 worker 写入范围固定为 `game/`，凭据与目录外路径被拒绝。
- 模型入口先返回 Schema 校验的结构化文件包；真正落盘的 Worker 在零能力 Windows AppContainer 中运行，只能看到临时配置目录，不能读取用户秘密、越界写文件或访问网络。
- 沙箱退出后，Host 只回传普通文件；平台核对回执、逐文件摘要和未批准文件清单，再经 `fs.write` Capability Grant 写入正式 staging。
- Production Room 支持有界并行批次：生产目标每行一个，最多 3 路 Worker 同时生成与隔离落盘；服务/API 上限为 4 路。Integrator 与 Verifier 按项目锁严格串行，每个成功候选都基于上一个已合入构建继续叠加，不能并发改主构建。
- G3 的 Production Room 与 G4 都能进行素材收件/Provider 生成/人工验收。G3 已接受素材会把 `id / role / kind / resourcePath` 清单提供给后续 Worker，Worker 只能通过 `assetIds` 引用清单内资源；Integrator 经 `git.write` Grant 把清理后的 PNG/WAV 复制进候选构建，独立 Verifier 在干净副本里让 Godot 真实导入并运行，最终二进制素材写入不可变 MANIFEST。
- Integrator 在上一构建副本上叠加交付，候选目录通过 `git.write` Grant 形成；不直接修改已合入构建。
- 独立 Verifier 重新计算完整文件 manifest/tree SHA-256，并用受限、无 Shell 的 Command Broker 运行 Godot 4 无头启动；脚本解析错误、非零退出、超时或越界文件都会拒绝构建。
- 只有 Verifier 通过的候选才原子改名进入不可变 `production/builds/<buildId>/`，成为 Alpha 当前主构建，并生成新的技术证据。
- 失败或恶意路径只留在 rejected／失败记录，不增加构建编号，不改变 Alpha 当前构建。
- Alpha 冻结要求至少一个通过验证的整合构建、没有 queued/running 工作单、Beta 风险测试非空、占位均有替换方案与日期；冻结后项目阶段进入 G4，不再接收新工作单。
- 当前模型入口可使用本地确定性样例、OpenAI 兼容 API、DeepSeek 直连、本地 Codex CLI 或本地 Claude Code；模型调用与隔离落盘 Worker 分离。沙箱 Worker 不继承 API Key；超时由 Job Object 终止整棵进程树并删除临时 AppContainer profile。

### G4 Beta 验收与唯一 RC 冻结

- Alpha 冻结进入 G4 后，在 **Beta & RC Room** 启动验收；平台自动建立：
  - 5 项必做测试与 6 项条件适用测试
  - Alpha 阶段登记的每个 Beta 风险项
  - S1–S4 缺陷流程
  - 7 类资产/字体/第三方/AI 来源授权台账
  - 候选发布材料与 6 类玩家福祉检查
- 条件测试若标为“不适用”，必须写明当前构建不适用的依据；必做项不能跳过。
- RC 冻结前可在测试矩阵添加／移除**项目专项测试**（必做或条件适用，例如手柄热插拔、低配显卡帧率）；它们与平台矩阵共用同一 G4 门禁并进入冻结快照。
- S1/S2 不能延期或接受，只能修复后绑定真实整合构建完成回归验证；S3/S4 必须明确验证、延期或接受并留理由。
- 资产授权台账只有来源、授权、证据位置齐全且被接受才算闭合。
- 候选发布材料由 AI 根据项目、真实 Alpha 构建 MANIFEST 与 G2 品质样例生成；价格与支持入口由人确认，引用的产物必须实际存在。
- **从当前 Alpha 构建采集真实商店画面**：Beta & RC Room 用锁定 Godot Movie Maker 在真实 Windows 窗口采集 PNG 原帧与最多 90 帧/30 FPS 的 AVI，写入截图/视频 SHA-256、引擎摘要、构建摘要与采集日志。界面显示真实截图和可下载录屏；技术采集通过不等于美术合格，是否进入商店仍由人决定。重采会替换该构建候选，RC 清单绑定最终画面摘要，发布材料只引用真实存在的文件。
- **AI 素材收件、Provider 适配与人工验收**：外部图像/音频 AI 工具产物可放入项目 `assets/inbox/`，也可用 `FOUNDRY_ASSET_PROVIDER_BIN` + `FOUNDRY_ASSET_PROVIDER_ARGS_JSON` 配置可信外部 Provider。平台向 Provider 发送严格 JSON 请求并让其只在 `assets/generated/runs/<runId>/` 写 PNG/WAV；无论收件还是 Provider 产物都走同一套 PNG CRC/chunk 清理、16-bit PCM WAV 静音裁剪/峰值归一化、SHA-256 去重和损坏/全静音/超限拒绝。技术校验与人的审美、用途、来源、授权、AI 标记严格分开。本机未配置 Provider，因此不伪造 AI 生成成功。
- 玩家福祉六类检查全部通过并写有当前构建事实记录后，才能冻结 RC。
- 冻结生成 `<workspace>/production/rc/rc-1/RC_MANIFEST.json` 与 SHA-256，并产生独立的 `verifier` 与 `rights` 证据；G4 门通过，RC 不可原地覆盖，后续任何改动必须生成新候选。

### G5 人工 GO、发布、频道核对与回退

- 只有 RC 已冻结、清单文件存在且重新计算 SHA-256 一致的候选才能创建发布记录。
- **Release Room** 先执行 Windows 导出、干净目录启动验证与包目录 tree SHA-256；失败不会进入 GO。本机已用 Godot 4.7.2 官方模板实测导出，并验证导出 EXE 能启动、走完核心路径和正常退出。
- 人只看到一张发布决策卡：版本、包摘要、RC 摘要、最强反证、回退方案与授权范围，并明确选择 **GO / NO-GO**。
- GO 绑定 RC 摘要、发布包摘要、频道 `windows`、可见性 `unlisted`、单次发布、允许回退与窄热修范围；RC 或包变化会使旧 GO 失效。
- 发布只能经 Release Broker 调用 Butler；结果未知时不自动重发，只读回查频道真实版本后才允许继续。
- 发布成功必须回读频道版本与本地一致，再写入正式发布记录与技术证据；G5 Open 门通过后项目进入 G6。
- 第二次发布成功会把上一已发布版本标为 archived；允许回退时只重推上一哈希包并再次核对频道版本。
- 本机已安装 Godot 导出模板和 Butler；未配置 itch 凭据与 `FOUNDRY_ITCH_TARGET` 时真实外发仍明确阻塞。发布控制面、GO 绑定、频道核对和回退链已用受控测试执行器验证；配置后可显式运行真实发布 Spike。

### G6 线上反馈、自动止损、窄热修与观察窗口

- 已核对发布进入 G6 后，**Online Room** 接收社区、商店、缺陷、创作者、已告知遥测和玩家描述；相同来源、摘要、细节、报告人自动去重。
- 也支持把 JSON 数组放入项目 `feedback/inbox.json` 后由平台导入。
- 支持带凭据的外部反馈连接器：配置 `FOUNDRY_FEEDBACK_URL`、`FOUNDRY_FEEDBACK_TOKEN` 与可选 `FOUNDRY_FEEDBACK_SOURCE`。平台用 Bearer token 拉取数组或 `{items:[]}`，只允许 HTTPS 或 localhost HTTP，拒绝重定向、响应超过 2 MiB、未知来源项与无效 JSON；token 不进入前端状态、审计、目标地址或错误文本，URL 查询串也不落审计。拉取项进入同一去重、分诊与 Director 闭环。
- 每条反馈必须分诊为接受、暂缓、拒绝或补证据；接受会生成一个可证伪问题，并可交给 Director Studio 进入下一轮设计，而不是制作虚荣报表。
- S1/S2 关键事件分轨：数据丢失、安全、隐私、付费错误、玩家伤害、启动崩溃。优先自动回退到上一已核对发布版本；无法回退时标 needs_user，不扩权、不加功能。
- 只有当前 GO 的窄允许清单内的“阻断启动/崩溃修复”和“数据损坏修复”可生成自动窄热修；其他范围会拒绝。
- 窄热修自动走新版本发布候选：RC/包摘要 → Windows 导出与干净目录验证 → Director AI 受控 GO（绑定 hotfix 证据）→ Broker 发布 → 频道回读。任何一步失败只留下 failed 记录，不伪造补丁成功。
- 发布后观察窗口记录窗口小时、说明、新错误与残余问题；有关键事件未处置时不能通过。通过会产生线上技术证据，G6 Gate 才通过。

也可以手动运行：

```powershell
pnpm install
pnpm run dev:server
```

浏览器打开 <http://127.0.0.1:4317>。

### Director 统一 Agent、局部影响图与数值系统

- **统一 AgentWorkspace**：Director Studio 左栏、Board Room 主区和其他房间抽屉使用同一套线程、上下文、异步 Run 与动作卡组件；会话按项目保存在本机，可新建、切换、重命名、归档／恢复、永久删除。
- **工作空间记忆隔离**：记忆写入当前项目工作目录的 `.foundry/memory/`；切换项目即切换会话列表与记忆，A 项目不会读取 B 项目的会话、提案、项目上下文或待决事项。
- **Local Impact Map**：局部影响图提供玩家体验、系统关系、制作依赖、证据门禁四种投影，突出本次改动直接影响的 5–20 个节点、连锁波及、失效证据与受影响门禁；支持缩放、平移、聚焦、键盘操作与全屏。人只在需要解释影响时查看，不维护第二套图。
- **Systems & Numbers Studio**：从空白或热量模板可视化建模数值系统；8 类流节点（来源／资源池／转换器／门／寄存器／延迟／消耗／终局统计）可增删、拖动、连线；模型名称／说明／模拟回合／种子／备注、节点（含 ID 改名自动迁移引用、颜色、公式）、参数（显示名／单位／说明／范围／绑定属性）、类／属性／枚举（增删改、字段值与默认值）、派生分析维度、保存视图全部可编辑。
- 支持安全公式校验、确定性逐回合模拟、参数敏感性、自定义派生维度、关系散点／Pearson r／R²／斜率与滞后分析；保存走 DesignPatch，生成绑定模型指纹的模拟技术证据，并输出 Godot 运行时契约预览。
- **可编辑边界**：未冻结的模型、项目名称与说明可改；已冻结的切片合同、证据、Build、RC、发布记录与门禁结果不可原地改写，只能生成新修订或新版本；门禁由服务端计算，不接受手工改状态。

### 三个真实 Godot 机制

| 基线项目 | 机制 | 验证的核心未知 | 默认操作 |
|---|---|---|---|
| Ember Ring | 余烬热量：攻击蓄热、停手、释放、破绽窗口 | 风险是否值得、固定最优是否被打破 | Space 攻击、S 停手、R 释放、Enter 重开、Esc 退出 |
| Lantern Measure | 双壶量水：填满、倒空、互倒 | 玩家是在规划还是碰运气 | 1–6 倒水动作、Enter 重开、Esc 退出 |
| Pulse Gate | 单键节拍：移动目标进入命中区时敲击 | 玩家是否在读节奏并调整时机 | Space 敲击、Enter 重开、Esc 退出 |

三个机制使用同一套 Director 提案、机制搜索、场景、实验、真实轨迹、证据、门禁、锦标赛、提升与回退内核。它们证明平台可以承载不同决策形状，不代表三款完整商业游戏。

### 标准迭代闭环

1. **Board Room**：第一次董事会确认投资授权书；检索并评估品类样本，生成带反证、选项、KILL／SCALE 的 BoardMemo，人决定下一档资源。
2. **G0 立项确认**：Project Agent 把调研、论题与反证写成宪章 DesignPatch 草案；人确认提交并放行当前 G0。
3. **Director Studio**：输入一个机制或体验方向，读取推荐、最强反证、替代方案、实时规则与迭代记忆。
4. **Sketch / Iteration Lab**：发散想法先放 Sketch；明确采用后成为隔离场景，不修改主线。
5. **机制搜索**：只扫描插件声明的有界候选空间，先淘汰退化、支配、静态、不可操作或过宽方案。
6. **配对锦标赛**：2–3 个幸存者进入隔离场景；使用盲码、平衡顺序、固定练习局和计划玩家。
7. **纯玩家入口**：受限期票只允许打开当前 trial，不泄露候选名、信号、推荐或历史。
8. **真实 Godot 采集**：轨迹绑定 session、实验、修订、引擎、构建摘要与原始 SHA-256；脚本自检不能冒充真人。
9. **一次信号判断**：关闭 Godot 后，人只确认或改判信号一次；样本不足或结果不稳定不制造 DecisionCard。
10. **DecisionCard**：重复稳定分歧才需要人选择；选中项保持开放，败者场景与实验放弃，主线仍不变。
11. **明确提升**：CAS 校验、实验判定、技术／玩家证据、场景状态、快照与审计原子提交。
12. **证据与回退**：G1 检查真实覆盖；方向错误时回退生成新修订，旧证据按依赖失效，历史不删除。
13. **G2 Slice Room**：冻结切片合同，补齐技术、真人行为、回响、展示钩子、人工品质确认与产能，再放行到 G3。
14. **G3 Production Room**：工作单 → 受限 Worker 隔离文件包 → Integrator 候选构建 → 独立 Verifier 清单与 Godot 无头复验 → 不可变构建 → Alpha 冻结。
15. **G4 Beta & RC**：闭合测试矩阵、S1–S4、资产授权、真实发布候选材料与玩家福祉，冻结唯一 RC 清单。
16. **G5 Release Room**：导出与干净目录验证 → 人工 GO/NO-GO → Broker 发布 → 频道版本核对 → 不可变发布记录与回退链。
17. **G6 Online Room**：反馈去重与分诊 → 可证伪问题 → 关键事件自动回退/窄热修 → 观察窗口 → G6 通过。

### 已实现的核心能力

#### 设计意图与规则

- R0 研究快照、可核对事实、AI 推断、人工调研决定与 G0 确认形成独立于图编辑的硬门禁。
- 12 类强类型节点与 8 种关系：宪章、玩家承诺、支柱、核心循环、机制、系统、约束、假设、实验、证据、决定、产物。
- G2 合同、技术检查、真人行为/回响、展示钩子、品质文件摘要、产能预测和 G2 门共同决定是否进入正式生产。
- G3 WorkOrder、Capability Grant、Job、AgentRun、独立 Verifier、不可变构建、占位替换与 Beta 风险测试共同冻结 Alpha。
- G4 适用性测试、缺陷处置、授权台账、发布材料、玩家福祉和 RC 清单共同决定能否进入发布阶段。
- G5 人工 GO、包摘要、Broker 发布、频道回读、归档和回退共同决定是否完成正式发布。
- G6 反馈分诊、自动回退、窄热修、观察窗口与线上证据决定发布后的持续迭代是否闭合。
- `hard`、`warning`、`advisory` 三层规则；趣味和审美不编码成自动通过规则。
- 全图确定性重算；规则版本和代码摘要锁定。
- Design Health 不使用伪精确总分，只报告 `covered / thin / missing`、具体缺口和修复动作。

#### 迭代记忆与冲突

- Director 读取当前有效证据、最近实验结论、已否决候选、回退和当前 G0–G6 缺口。
- OpenAI 兼容模型请求携带同一份 `Iteration memory`。
- 同一上下文已否决或已回退候选默认不重新进入搜索幸存列表。
- 机制外上下文改变后才自动重开；否则必须点击“明确复测已有候选”。
- 对话提案、轨迹自动复盘和反馈生成下一层都会校验机制签名；重提旧方案返回 `memoryConflict`。

#### 场景、原子提升与回退

- 场景是“不可变基线 + 有序补丁层”，不允许场景之间合并。
- 补丁基于当前修订做 Compare-And-Swap；过期直接拒绝。
- 每个主线修订保存快照；回退生成新修订，不改写旧历史。
- 创建锦标赛、实验判定、场景提升和锦标赛提升均使用 SQLite 嵌套保存点保证原子性。
- 故障注入验证：即使图已合并后失败，图、快照、审计、证据与状态全部回滚。

#### 实验严谨性

- 实验创建时可选择 `player_behavior`（真人行为）或 `echo`（回响）证据类型；在记录第一条观察前，名称、目标玩家、样本下限、假设与三种信号均可编辑，第一条观察落库后自动锁定，防止事后修改判定标准；要改只能新建实验。
- 玩家行为实验至少 2 名不同参与者；同一参与者重复记录、大小写变化不凑数。
- 通过必须同时满足：样本下限、至少一次正向行为、正向数量严格多于负向。
- 平局、零正、负向多数均不能 `passed`；可如实记录 `failed` 或 `inconclusive`。
- 实验严格绑定场景修订；场景加层后旧实验只保留历史，不能继续采集或重复生成下一层。
- 场景提交、放弃或回退会关闭仍在运行的关联实验。

#### 证据与门禁

- 证据绑定对象、依赖摘要、环境摘要、修订、原始产物与 SHA-256。
- 依赖变化自动过期；旧修订、旧构建、脚本回放、口头评价都不能冒充当前玩家证据。
- G1 要求技术＋玩家证据、至少一个激活实验被 `validates` 覆盖、每个激活体验支柱沿 `produces / supports` 链被有效玩家证据覆盖。
- 证据缺口给出阻断代码、对象 ID、说明和可执行修复。
- Evidence Viewer 分栏显示技术、玩家、回响、授权与未验证边界。

#### 真实 Godot 与轨迹

- 三个插件都生成真实 Godot 项目并运行真实状态机。
- 真实窗口记录语义轨迹、开始／结果截图、耗时、构建摘要和引擎版本。
- 轨迹以临时文件写入并原子改名，校验 schema、session、实验、场景、修订、变体、引擎与构建。
- 篡改、越界、崩溃无轨迹、修订变化后的旧轨迹全部拒绝。
- 同一场景修订重复运行会生成新轨迹，但技术证据按修订幂等，不重复撞主键。

#### 锦标赛与人工选择

- 2–3 个候选，随机盲码，AB/BA 或 Latin Square 平衡顺序。
- 固定练习局；一次只解锁一个计划 trial；受限期票单 trial 一次性使用。
- 顺序效应、疲劳和熟悉度诊断；剩余轮次可事务性重排。
- 只有重复稳定分歧生成一张 DecisionCard。
- 真实开始／结果截图与固定像素事实并列展示；像素指标不判断美丑。
- 人否决 AI 推荐后仍可提升方案，但无正向行为时实验只能 `inconclusive`，不会伪造玩家通过证据。

#### 安全与恢复

- 本地服务只绑定 `127.0.0.1`，校验 Host、Origin、CSRF、CSP 和会话令牌。
- 管理令牌只注入工作台 HTML；纯玩家页面无管理令牌、无候选、信号或历史。
- Capability Grant 绑定动作、范围、预算、时限、修订与产物摘要，支持撤销和防重放。
- Command Broker 路径隔离、参数数组、无 Shell、进程树终止。
- Job 队列支持幂等键、租约、心跳、重试上限与 `unknown_outcome`。
- Outbox 启动对账，未完成外部操作不盲目重试。

### 验证命令

```powershell
pnpm test                 # 当前 103 项自动测试
pnpm build                # 服务端 + Web 生产构建
pnpm run doctor           # 检查 Godot / Butler 真实状态
pnpm run m0               # 查看发布前 M0 阻塞项
pnpm run m0:godot         # 真实 Godot 无头基线
pnpm run m0:gdunit        # 真实 GdUnit4 6.2.3 无头测试
pnpm run m0:window        # 真实 Windows 渲染、脚本输入、截屏、录屏、性能和存档
pnpm run m0:export        # 真实 Windows 导出、干净目录启动、核心路径与退出
pnpm run m0:sandbox       # 真实 AppContainer：禁秘密读取、越界写入、网络与进程树逃逸
pnpm run m0:itch          # 人工配置凭据/目标后显式执行真实 unlisted itch 发布 Spike

pnpm run smoke:pulse-ui          # Pulse 隔离浏览器验收
pnpm run smoke:tournament-ui     # 人工否决、提升、证据与回退验收
pnpm run smoke:projects-ui       # 首页、新建、切换、编辑名称与说明、归档、恢复、确认删除
pnpm run smoke:settings-ui       # 12px 字号、布局、AI 配置脱敏、项目目录
pnpm run smoke:research-ui       # R0 快照、事实/推断分离、调研决策、G0 人工确认
pnpm run smoke:board-ui          # 授权书→调研→自动Memo→覆盖决议→G0→G1自动复议→上下文→全局抽屉
pnpm run smoke:experiment-ui     # 回响实验创建、实验设计编辑与持久化、首条观察后锁定
pnpm run smoke:director-ui       # Director 对话、局部影响图四投影、缩放/聚焦/全屏
pnpm run smoke:conversation-ui   # 会话持久化、重命名、归档/恢复、项目记忆隔离
pnpm run smoke:systems-ui        # 数值系统建模、可编辑字段、模拟、关系分析、证据指纹
pnpm run smoke:slice-ui          # G2 合同、技术、回响、钩子、品质、产能与进入 G3
pnpm run smoke:production-ui     # G3 WorkOrder、隔离 Worker、Godot 验证、不可变构建与 Alpha 冻结
pnpm run smoke:beta-ui           # G4 测试矩阵、缺陷、授权、发布材料、福祉与唯一 RC
pnpm run smoke:release-ui        # G5 导出、人工 GO、发布、频道核对与回退
pnpm run smoke:online-ui         # G6 反馈分诊、止损回退、观察窗口与 Director 交接

pnpm run dev:server
pnpm exec tsx scripts/ui-smoke.ts
pnpm exec tsx scripts/holdout-ui-smoke.ts
```

上述会启动隔离临时数据库和本地服务的 15 套浏览器回归：`smoke:board-ui`、`smoke:projects-ui`、`smoke:settings-ui`、`smoke:research-ui`、`smoke:experiment-ui`、`smoke:director-ui`、`smoke:conversation-ui`、`smoke:systems-ui`、`smoke:slice-ui`、`smoke:production-ui`、`smoke:beta-ui`、`smoke:release-ui`、`smoke:online-ui`、`smoke:pulse-ui` 与 `smoke:tournament-ui`；手动 UI smoke 需要先启动 `dev:server`。

### 当前 M0 与能力边界

- 已打通 R0 → G6 全阶段控制面与常设 Board 闭环，并由 103 项自动测试与 15 套浏览器回归验证。
- Godot 4.7.2、Windows x86_64 导出模板和 Godot 引擎摘要已锁定；`m0:godot`、`m0:gdunit`、`m0:window`、`m0:export`、`m0:sandbox` 全部真实通过。
- 真实 Windows 导出包在干净目录启动退出码 0，核心路径输出 `FOUNDRY_SMOKE_PASS`；包与归档摘要已记录。
- Butler 已安装；缺少 itch 凭据和预先创建的 unlisted 目标页配置，真实外部发布保持阻塞。
- Worker OS 隔离已实测：AppContainer SID、0 capabilities、无网络能力、目录外读写被拒绝、API Key 未继承，超时后父子进程均终止、临时 profile 被清理。
- 已实现单机有界并行 Worker（界面 3 路、服务/API 上限 4 路）与串行合入验证、从 Alpha 当前构建真实采集截图/视频候选、外部 AI 素材收件/确定性清理/人工验收、已接受 PNG/WAV 进入 Godot 构建并由 Verifier 导入验证、可替换外部 AI 素材 Provider 适配协议，以及带凭据 G6 JSON 反馈连接器。本机未配置真实媒体 Provider，不能声称模型已生成；分布式 Worker 调度/弹性扩容仍需后续实现。
- 平台最低 2 名不同参与者是防伪底线；SOP 的 3 名首次接触目标玩家仍需额外补足，不能混称完整验证。
- 当前没有全玩法可视化编程器；Systems & Numbers Studio 已支持数值系统的可视化建模、编辑、模拟与分析，但新的 Godot 玩法机制仍通过 `GameMechanismPlugin` 一次注册。
- 本地 Codex CLI 已实测只读复用当前 `CODEX_HOME` 的 Provider、模型、Profile 与认证并实际调用自选 Provider（DeepSeek）；本地 Claude Code 已适配本机配置读取与调用（本机尚未登录认证）。
- 实验设计支持首条观察前编辑、首条观察后锁定；可创建 `echo` 回响实验用于 G2；Beta 测试矩阵支持项目专项测试并纳入 G4 门禁。

### 环境设置：AI 提供方与项目目录

左侧进入 **环境设置**，无需改 `.env` 或重启：

| 提供方 | 配置方式 | 适用场景 |
|---|---|---|
| 本地确定性 | 无需网络或密钥 | 离线验收完整流程，结果可重复 |
| OpenAI 兼容 API | Base URL、模型、API Key | OpenAI 或兼容 `/chat/completions` 的服务 |
| DeepSeek 直连 | `DEEPSEEK_API_KEY` 或页面密钥、Base URL、模型 | 直接调用 `/chat/completions`，不经 CLI 插件/MCP 冷启动；当前默认 `deepseek-flash` |
| 本地 Codex CLI | 自动探测 `codex`；模型可留空沿用本机配置 | 只读复用当前 `CODEX_HOME` 的 Provider、模型、Profile、认证与 `config.toml`；只读挂载本机 `.codex/skills`（含系统 Skills）并继续发现 `.agents/skills`；单次 exec 剥离插件、MCP、桌面市场和通知进程；缺认证时卡片只读显示状态 |
| 本地 Claude Code | 自动探测 `claude`；模型可留空沿用本机配置 | 只读复用本机 `settings.json`／`.claude.json` 的 Provider、模型、认证与配置；使用 `--safe-mode --strict-mcp-config --tools "" --no-session-persistence`，不写平台会话 |

- 环境设置会区分“未安装 / 已安装未认证 / 已接入”，只读显示探测路径、版本、配置文件、Provider、模型、认证来源与推理等级；要改这些参数就改本机 CLI 配置后重新保存。
- API Key 只保存在本机工作台数据库，前端只看到是否已配置和末四位；清除后不写入项目源码、Worker 或发布适配器。
- 模型只生成受 Schema 校验的 `DesignPatch`，不能绕过 CAS、硬规则、证据或人工决策。
- 默认模型调用超时 5 分钟；可用 `FOUNDRY_AI_TIMEOUT_MS` 覆盖。
- Skills 与插件市场分开：禁用插件同步不会禁用 Skills。Codex 临时 Home 会以只读目录链接暴露本机 Skills，调用结束只删除临时链接，不改动源 Skill 文件；已实测同一次调用能看到 `open-game-skills`、`game-planning`、`godot`、`lark-doc`。OpenAI 兼容／DeepSeek 直连 API 不具备本地文件系统读取权限，不会自动读取本机 Skills；需要 Skill 时选本地 Codex CLI。
- 所有模型通道的默认思考/推理等级统一为 `max`：OpenAI 兼容与 DeepSeek 发送 `reasoning_effort: "max"`，Codex 调用传 `-c model_reasoning_effort="max"`，Claude Code 传 `--effort max`。需要调试时才用 `FOUNDRY_REASONING_EFFORT` 显式覆盖。
- 环境变量 `OPENAI_API_KEY`、`OPENAI_BASE_URL`、`OPENAI_MODEL` 仍可作为首次启动前的默认值。
- 当前验收：本机 DeepSeek 直连已真实返回合法机制提案；本地 Codex CLI 已实测复用本机配置调用自选 Provider（DeepSeek）；Claude Code 完成配置读取与调用适配（本机尚未登录认证）；OpenAI 兼容路径通过本地模拟服务验证。

### 文档

- [平台使用说明书](docs/平台使用说明书.md)
- [飞书 SOP：独立游戏开发操作手册](https://gcnw76y7x5f3.feishu.cn/wiki/CIamwUMHPiimIdkuPLWcTeZRnFI?from=from_copylink)
- [GitHub 仓库](https://github.com/asherhnh/game-foundry)

---

## English

### Overview

Game Foundry is a local-first, single-user, AI-native workbench for **game design and iteration**, not a document generator or generic graph editor. One design change should become an isolated scenario, real Godot evidence, a controlled player experiment, an explicit human tradeoff, an explainable gate result and a safe rollbackable main revision.

The R0 → G6 control plane is implemented. Real headless Godot, GdUnit4, Windows rendering/input capture and Windows export have been verified locally. Real external itch publishing remains gated only by account target and credential configuration.

### Quick start

Requirements: Node.js 24+ and Godot 4.7.2. When pnpm is not on PATH, the Windows launcher automatically obtains the project-pinned pnpm through the Corepack bundled with Node.js. Direct pnpm commands below still require pnpm to be enabled first.

On Windows, double-click:

```text
outputs\启动 Game Foundry.exe
```

The native Windows GUI launcher builds and starts the local server, opens `http://127.0.0.1:4317`, and exits automatically after the last workbench browser window closes. No separate stop script is required. Rebuild it from source with `pnpm run build:launcher`.

Manual start:

```powershell
pnpm install
pnpm run dev:server
```

### Projects and Project Center

- A fresh install opens an onboarding home instead of loading sample business data.
- The top-bar **Switch project** button opens **My Projects / Archived / Sample Projects**; samples are collapsed.
- Creating a project needs only a name, optional one-line description and a starter (blank or one of the three samples).
- Creating from a sample copies only the intent graph and edges, never scenarios, experiments, traces, evidence, tournaments or audit run data.
- User projects support editing the name and one-line description (up to 400 characters), soft archive, restore and confirmed permanent deletion. Samples are read-only templates.
- The active project is persisted server-side and restored after reload/restart.
- Every project has its own workspace. While creating a project, click **Choose folder** to use the built-in web folder picker (browse drives, paste an absolute path, or create a new folder), or leave it blank to auto-create `workspaces/<projectId>`; change it later in **Environment Settings** with the same picker, or open it in Explorer.
- Generated Godot micro-prototypes and design artifacts go under the current project workspace (for example `labs/`). Archiving or permanently deleting a project removes platform records only; it never deletes your source files or assets.
- Built-in samples use isolated directories under `.foundry/sample-workspaces/`.

### Global Agent and standing Board Room

- **One Agent interface**: the shared `AgentWorkspace` is embedded in Director Studio's left column and the Board Room main area. Other rooms expose a collapsible bottom-right pill with pending-decision count and a masked right-side drawer that never squeezes the page. Threads are project-isolated and can be created, switched, renamed, archived/restored and deleted; legacy Director conversations stay readable.
- **Interaction contract**: the Agent never turns required information into a form. It asks at most one critical question at a time, can offer suggested-answer chips, and merges natural-language corrections. Unconfirmed content stays as a thread draft; confirmed project-critical facts are persisted as authoritative state and reused without asking again unless the user requests a change.
- **Asynchronous, observable and idempotent**: a turn persists a Run and returns `202 + runId`; phases come from real `agent_turn_runs` records (read context → generate → validate → execute), never fake animation. Ten concurrent submissions with the same `clientMessageId` create one user message and one model call.
- **Layered context**: the server builds an `AgentContextPack` (core → room → on-demand reads), records every `omittedSections` cut, and rejects anchors outside the current project. The context inspector shows provider/model, estimated tokens and digest; API keys, admin tokens and other projects never enter the pack.
- **Reuse and privacy**: all five providers (OpenAI-compatible, DeepSeek, Codex CLI, Claude Code, local deterministic) reuse existing configuration and default to `max` reasoning. Local CLIs run read-only in an empty temporary cwd with no tools/MCP and a minimal environment. Mandate and ledger amounts may be marked local-only for deterministic budget checks and withheld from the model.
- **Server-owned tool authority**: read, reversible draft and human-confirmed tiers are enforced by the Tool Registry. Confirmation accepts only `actionId` and uses server-stored args after checking state, expiry, project, base revision and digest; replay returns the same result. Publishing, freezing, spending, deletion, Board voting, G0 confirmation and final GO/NO-GO are never registered as Agent tools.
- **Board Agent is a standing committee**: independent of the Project Agent, it answers whether the current direction still deserves the next tranche, whether a concrete alternative is better, and what signal should cause narrowing/pivot/pause/stop. Cold start shows “First Board Meeting” and three opening chips. The `InvestmentMandate` (owner objective, deadline, hours, cash/AI budgets, max loss, red lines, currency, financial privacy) is gathered and merged only through conversation, then shown as a read-only summary card; corrections stay in chat and the human only clicks confirm once. Changes to an active Mandate also use chat plus a confirmation card, never a form.
- **One-screen memo, versioned thesis and resource ledger**: the archive holds thesis / resource ledger / research / history; the main area always shows the current BoardMemo or Board conversation. A memo contains recommendation and confidence, three fact/inference/assumption findings, strongest counterargument, weakest assumption, 2–3 concrete options with cost/risk, KILL/SCALE criteria, next evidence and next trigger. Overriding the recommendation requires a written reason and preserves the Board reservation for the next review. Each decision approves only the next tranche of hours, cash, AI budget and deadline. The ledger aggregates jobs, grants and Agent usage, asks the human for at most actual hours and actual spend, keeps unknown values `null`, marks data stale after seven days and never fabricates profit or sales.
- **Triggers without fake work**: V1 automatically reviews `r0_brief_ready`, the first post-G0 `first_experiment_outcome`, and budget/deadline deviation ≥20%; any room can request a manual review. With no new evidence or resource change, the platform returns “no review needed” deterministically with zero model calls and zero minutes. Automatic model reviews are capped at two per project per day and constrained by the AI budget. Re-running `research.run` after approval becomes a human-confirmed action that warns it will replace research, return to R0 and invalidate prior approvals.
- **Boundary**: single project, single Board, automatic triggers on, weekly meeting off. Cross-project portfolio Board, multiple Board personas, dynamic parallelism, unattended operation, remote access and multi-user mode are deferred.

### R0 research and G0 charter gate

- New user projects start in **Board Room**. The main area hosts investment conversation, Mandate and reviews; **Research Evidence** opens the existing Steam research and human R0/G0 page.
- The Research Agent captures top comparable games from Steam's public US storefront API: price, release date, genres, single/multiplayer tags, Steam recommendation totals and original source URLs.
- Every source snapshot carries a SHA-256 digest. External facts and AI inferences are shown separately with the strongest counterargument and cheapest next validation.
- Fewer than 3 valid comparables stays **insufficient evidence** and cannot be forced through. Snapshots expire after 30 days; re-running invalidates prior approvals and G0 confirmations.
- The human makes one research decision: proceed with the counterargument, narrow scope with a written limit, or stop.
- After research approval, Director receives the research memory; the human then confirms the current G0 charter, promise, pillars and core loop.
- G0 confirmation is bound to a digest of the charter-level nodes. Changing pillars or promises invalidates the confirmation; ordinary mechanic iteration does not.
- This connector covers Steam storefront metadata, not sales, profit or a full industry report. It is evidence for comparable discovery and falsification, not fabricated market sizing.

### G2 vertical slice and production readiness

- After G1 has no hard blockers, start G2 in **Slice Room**; Director generates an editable slice contract draft from the current project.
- Freezing locks the representative content family, loop exposure, target platform/input/resolution/FPS, final-quality description and exclusions.
- Platform/input and performance checks must be produced for the frozen slice; old G1 evidence cannot masquerade as G2 checks.
- New post-freeze human `player_behavior` and `echo` experiments are required; the `echo` experiment can be created directly from the Experiment Lab evidence-kind selector. Old G1 player evidence does not pass G2.
- Commercial/public projects require at least 3 first-contact players across four dimensions: restate gameplay, remember a moment, want to continue and describe it to a friend. Each dimension needs at least 2 positives and a strict positive majority.
- The final-quality sample must be a real file inside the project workspace. The platform hashes it with SHA-256; the human accepts or rejects it. Later file changes invalidate the approval.
- Capacity uses only accepted actual unit costs or optimistic/normal/pessimistic estimates. The unit formula requires at least 3 remaining similar units and at least 20% buffer; an over-capacity normal estimate blocks G2 until scope is cut.
- The G2 gate checks contract, platform/performance, post-freeze human behavior, echo, display hook, human quality approval and capacity together before a human can advance to G3.

### G3 formal production, independent verification and Alpha freeze

- After G2 advances to G3, Production Room starts the Alpha cycle and creates the Beta risk-test and placeholder replacement lists.
- A **WorkOrder** carries an objective, observable acceptance and autonomy policy. Worker writes are restricted to `game/`; credentials and parent-directory escapes are rejected.
- The configured AI provider returns a structured file bundle that can only be written into the work order staging directory. Every `fs.write` is authorized through a Capability Grant bound to the content digest.
- The model call and file-materializing Worker are separate roles. The Worker runs in a zero-capability Windows AppContainer; it cannot read user secrets, write outside its isolated directory or access the network. The trusted host copies back regular files only, and the platform verifies receipt, per-file digests and the unexpected-file list before canonical staged writes.
- Production Room accepts one goal per line as a bounded batch: up to 3 Workers generate and materialize concurrently in the UI, with a service/API cap of 4. A per-project lock serializes Integrator and Verifier so every accepted candidate overlays the latest integrated build and concurrent tasks can never mutate the main build.
- Both G3 Production Room and G4 expose asset inbox/Provider generation/human acceptance. Accepted G3 assets are supplied to later Workers as an `id / role / kind / resourcePath` manifest; Workers may reference only manifest ids through `assetIds`. Integrator copies cleaned PNG/WAV into the candidate through a `git.write` Grant, and the independent Verifier performs real Godot import and runtime verification in a clean copy. Binary assets are listed in the immutable build MANIFEST.
- Integrator overlays the staged files onto a copy of the previous build through a scoped `git.write` Grant; the existing integrated build is never modified in place.
- An independent Verifier recomputes the complete manifest/tree SHA-256 and runs Godot 4 headless through the shell-free Command Broker. Script errors, non-zero exit, timeout or out-of-scope files reject the candidate.
- Only a passing candidate is atomically renamed into immutable `production/builds/<buildId>/`, becomes the Alpha main build and emits fresh technical evidence.
- Rejected or malicious candidates never increment the integrated build count or replace the Alpha main build.
- Alpha freeze requires at least one verified integrated build, no queued/running work orders, non-empty Beta risk tests and every placeholder carrying a replacement plan and due date. Freezing advances the project to G4 and closes new work orders.
- Model providers may be local deterministic output, an OpenAI-compatible API, DeepSeek direct, local Codex CLI or local Claude Code; they do not receive the sandbox's filesystem or network authority. The AppContainer Worker never inherits API keys. A Job Object terminates the whole process tree on timeout and the ephemeral AppContainer profile is deleted.

### G4 Beta acceptance and unique RC freeze

- After Alpha freeze enters G4, start acceptance in **Beta & RC Room**. The platform creates five required tests, six conditional tests, every Alpha Beta-risk item, S1–S4 defect flow, seven asset/font/third-party/AI rights records, candidate release materials and six player-welfare checks.
- Conditional tests marked not applicable must include a concrete reason; required tests cannot be skipped.
- Before RC freeze, the test matrix accepts project-specific tests (required or conditional, e.g. controller hot-plug or low-end GPU frame rate). They share the same G4 gate and are captured in the frozen RC snapshot.
- S1/S2 defects cannot be deferred or accepted; they close only as verified against a real integrated regression build. S3/S4 need an explicit verified/deferred/accepted disposition and reason.
- A rights record closes only when source, license and proof location are present and accepted.
- AI prepares candidate store materials from the project, real Alpha build manifest and G2 quality artifact; the human confirms price and support path. Referenced artifacts must exist.
- **Real store-media capture from the current Alpha build**: Beta & RC Room runs the pinned Godot Movie Maker in a real Windows window to capture PNG frames and an AVI of up to 90 frames at 30 FPS. The manifest records screenshot/video SHA-256, engine digest, build digest and capture logs. The UI displays the real screenshot and exposes the recording. Technical capture does not decide aesthetics; the human still decides whether it belongs in the store. Re-capture replaces the candidate for that build, the frozen RC snapshot binds the final media hashes, and release materials reference only files that exist.
- **AI asset inbox, provider adapter and human acceptance**: Put outputs from external image/audio AI tools into `assets/inbox/`, or configure a trusted external Provider with `FOUNDRY_ASSET_PROVIDER_BIN` + `FOUNDRY_ASSET_PROVIDER_ARGS_JSON`. The platform sends a strict JSON request and lets the Provider write PNG/WAV only under `assets/generated/runs/<runId>/`; inbox files and Provider outputs then enter the same PNG CRC/chunk cleanup, 16-bit PCM WAV silence trimming and peak normalization, SHA-256 dedupe and corrupt/silent/oversized rejection. Technical screening is separate from human decisions on aesthetics, role, source, license and AI provenance. No real Provider is configured here, so the platform does not pretend model generation succeeded.
- All six welfare checks must be passed with a current-build fact record before RC freeze.
- Freezing writes `<workspace>/production/rc/rc-1/RC_MANIFEST.json` with a SHA-256 and emits independent `verifier` and `rights` evidence. G4 passes; the RC is immutable and any later change must create another candidate.

### G5 human GO, publish verification and rollback

- A release record can start only from a frozen RC whose manifest exists and whose recomputed SHA-256 matches.
- **Release Room** first performs Windows export, clean-directory launch verification and package tree SHA-256; failures never reach GO. The official Godot 4.7.2 Windows templates are installed here, and the exported EXE has been verified to start, complete its core path and exit cleanly.
- The human sees one release decision card with version, package/RC digests, strongest counterargument, rollback plan and exact authorization scope, then chooses **GO / NO-GO**.
- GO is bound to the RC digest, package digest, `windows` channel, `unlisted` visibility, one publish, rollback permission and a narrow hotfix scope. RC or package changes invalidate GO.
- Publish happens only through Release Broker calling Butler. Unknown outcomes are never auto-retried; channel state must be read back first.
- Success requires the channel version to match the signed local version before a release record and technical evidence are finalized. G5 passes and the project moves to G6.
- Publishing a second version archives the previous published build; rollback re-pushes that previous package and re-verifies the channel version.
- Godot export templates and Butler are installed. Real external publishing remains blocked until itch credentials and `FOUNDRY_ITCH_TARGET` are configured; after setup, the real publish spike runs only as an explicit command. The release control plane, GO binding, channel verification and rollback chain are also covered through the controlled test toolkit.

### G6 live feedback, automatic stop-loss, narrow hotfix and observation window

- After a verified publish enters G6, **Online Room** accepts store, community, defect, creator, informed telemetry and player-note feedback; identical source/summary/detail/reporter entries are deduplicated.
- A JSON array in `<workspace>/feedback/inbox.json` can be imported by the platform.
- A credentialed external feedback connector is available through `FOUNDRY_FEEDBACK_URL`, `FOUNDRY_FEEDBACK_TOKEN` and optional `FOUNDRY_FEEDBACK_SOURCE`. It fetches an array or `{items:[]}` with a Bearer token, allows HTTPS or localhost HTTP only, rejects redirects and responses over 2 MiB, and sends fetched items into the same dedupe/triage/Director loop. The token never enters browser state, audit, target URLs or error text; URL query strings are not audited.
- Every feedback item must be triaged as accepted/deferred/rejected/needs evidence. Accepted feedback produces a falsifiable question and can be handed to Director Studio for the next iteration instead of a vanity report.
- S1/S2 incidents cover data loss, security, privacy, payment error, player harm and crash. Automatic stop-loss first rolls back to the previous channel-verified release; when impossible it becomes needs_user without expanding authority.
- Only “blocking start-up/crash fix” and “data-corruption fix” inside the current GO hotfix allowlist can become an automatic narrow hotfix; other scopes are rejected.
- A narrow hotfix runs through a fresh release candidate, digest checks, Windows export and clean-directory verification, a Director-AI GO bound to hotfix evidence, Broker publish and channel readback. Failed steps remain failed records and never pretend success.
- A post-release observation window records hours, scope, new errors and residual notes. It cannot pass while critical incidents are unresolved; passing emits online technical evidence and only then completes G6.

### Director as the unified Agent, local impact map and Systems & Numbers Studio

- **Unified AgentWorkspace**: Director Studio's left column, Board Room's main area and non-Board room drawers share the same thread, context, asynchronous Run and action-card components. Threads are stored locally per project and support create, switch, rename, archive/restore and permanent deletion.
- **Workspace memory isolation**: memory is written under the current project's `.foundry/memory/`. Switching projects switches both conversation history and memory; project A never reads project B's conversations, proposals, project context or pending questions.
- **Local Impact Map**: four projections — player experience, system relationships, production dependencies and evidence/gates — expand only the 5–20 nodes affected by the current change, including cascaded impact, invalidated evidence and affected gates. Zoom, pan, focus, keyboard shortcuts and fullscreen are supported. You open it only when you need to understand impact; there is no second graph to maintain.
- **Systems & Numbers Studio**: build numeric systems from a blank or heat template. Eight node kinds (source, pool, converter, gate, register, delay, drain, sink) can be added, deleted, dragged and connected. Model name/description/ticks/seed/note, nodes (renaming a node ID migrates every formula, edge, dimension and saved view reference; color and formulas included), parameters (label, unit, description, range, bound attribute), classes/attributes/enums (add, edit, delete, field values and defaults), derived analysis dimensions and saved views are all editable.
- Safe formula validation, deterministic per-tick simulation, parameter sensitivity, custom derived dimensions, relationship scatter with Pearson r / R² / slope / lag and saved views are included. Saving goes through a DesignPatch, emits simulation technical evidence bound to the model fingerprint, and previews a Godot runtime contract.
- **Editable vs. frozen**: unfrozen models, project names and descriptions are editable. Frozen slice contracts, evidence, builds, RCs, release records and gate results cannot be rewritten in place; create a new revision or version instead. Gates are always computed server-side and never hand-edited.

### Environment Settings: AI provider and project workspace

Open **Environment Settings** in the left rail. Changes take effect for the next Director request; no `.env` edit or restart is required.

| Provider | Configuration | When to use |
|---|---|---|
| Local deterministic | None | Offline, repeatable process verification |
| OpenAI-compatible API | Base URL, model, API key | OpenAI or any compatible `/chat/completions` endpoint |
| DeepSeek direct | `DEEPSEEK_API_KEY` or page key, base URL, model | Calls `/chat/completions` directly, avoiding CLI plugin/MCP cold-start; defaults to `deepseek-flash` |
| Local Codex CLI | Auto-detected `codex`; leave model empty to reuse local config | Read-only reuse of the current `CODEX_HOME` provider, model, profiles, auth and `config.toml`; read-only mount of local `.codex/skills` (including system skills) while `.agents/skills` remains discoverable; one-shot exec strips plugins, MCP, desktop marketplaces and notify hooks; missing auth is shown read-only on the card |
| Local Claude Code | Auto-detected `claude`; leave model empty to reuse local config | Read-only reuse of local `settings.json` / `.claude.json` provider, model, auth and settings; runs with `--safe-mode --strict-mcp-config --tools "" --no-session-persistence` |

- The UI separates **not installed / installed but not authenticated / connected**, and shows the detected path, version, config file, provider, model, auth source and reasoning effort as read-only values. To change them, edit the local CLI config and save again.
- The API key stays in the local workbench database. The browser sees only `hasApiKey` and the last four characters; the key is never sent to project code, Workers or release adapters.
- Model output is still only a schema-validated `DesignPatch`; it cannot bypass CAS, hard rules, evidence or human decisions.
- Default model timeout is 5 minutes; override with `FOUNDRY_AI_TIMEOUT_MS`.
- Skills are separate from plugin marketplaces: disabling plugin sync does not disable Skills. The temporary Codex home exposes local Skills through read-only directory links and removes only the temporary links after the call. A real probe confirmed that one invocation sees `open-game-skills`, `game-planning`, `godot` and `lark-doc`. Direct OpenAI-compatible/DeepSeek HTTP providers have no local filesystem access and do not load local Skills automatically; use local Codex CLI when Skills are required.
- Every model channel defaults to `max` thinking/reasoning: OpenAI-compatible and DeepSeek send `reasoning_effort: "max"`, Codex is invoked with `-c model_reasoning_effort="max"`, and Claude Code receives `--effort max`. Use `FOUNDRY_REASONING_EFFORT` only for an explicit temporary override.
- `OPENAI_API_KEY`, `OPENAI_BASE_URL` and `OPENAI_MODEL` remain available as first-run defaults.
- Verified here: the DeepSeek direct path returned a valid real proposal; local Codex CLI reused the local provider configuration and actually called a self-selected provider (DeepSeek); Claude Code config inspection and invocation are implemented but this machine is not logged in; the OpenAI-compatible path passed against a local mock endpoint.

### Three real Godot mechanisms

| Project | Mechanism | Core uncertainty |
|---|---|---|
| Ember Ring | Heat, cooling, release and opening windows | Whether risk is worth taking and fixed dominant loops are broken |
| Lantern Measure | Two-jug measuring puzzle | Whether the player plans or guesses |
| Pulse Gate | One-button timing against a moving target | Whether the player reads rhythm and adjusts timing |

All three share the same Director, bounded search, scenario, experiment, trace, evidence, tournament, promotion and rollback kernel.

### Core loop

`R0 research → G0 charter → G1 iteration → G2 slice → G3 scoped production → G4 RC → G5 GO/publish/rollback → G6 feedback triage → automatic rollback or narrow hotfix → observation window → next Director iteration`

### Key guarantees

- Typed 12-node intent graph; deterministic hard/warning/advisory rules.
- R0 source snapshots, fact/inference separation, expiry, human decision and G0 confirmation are enforced as hard gate conditions.
- Iteration memory in chat and automatic trace review; rejected/rolled-back candidates are not silently re-proposed.
- Candidate and proposal signatures; `memoryConflict` on same-context retries.
- SQLite CAS, immutable revision snapshots, nested savepoints and atomic promote/outcome/tournament operations.
- Rollback creates a new revision; old evidence is recalculated by dependency digest and history remains intact.
- Player-behavior pass requires at least 2 distinct participants, at least one preset positive behavior, and positive count strictly greater than negative count.
- Experiment design is editable before the first observation (name, evidence kind `player_behavior`/`echo`, target players, sample floor, hypothesis and three signals) and locks automatically after the first observation, preventing post-hoc criteria changes.
- Experiments bind to an exact scenario revision; stale experiments are historical-only.
- G1 requires fresh technical + player evidence, an active experiment covered through `validates`, and every active pillar reachable through `produces/supports`.
- Real Godot trace binding to session, experiment, scenario revision, engine and build digest; scripted traces never become human evidence.
- Paired tournaments use blind codes, balanced ordering, fixed practice, order-effect checks and one repeated-divergence DecisionCard.
- Loopback-only local HTTP, token/Origin/Host/CSP checks, scoped revocable grants, path-jailed shell-free broker, job leases, `unknown_outcome` and outbox reconciliation.

### Verification

```powershell
pnpm test
pnpm build
pnpm run smoke:projects-ui
pnpm run smoke:settings-ui
pnpm run smoke:research-ui
pnpm run smoke:board-ui
pnpm run smoke:experiment-ui
pnpm run smoke:director-ui
pnpm run smoke:conversation-ui
pnpm run smoke:systems-ui
pnpm run smoke:slice-ui
pnpm run smoke:production-ui
pnpm run smoke:beta-ui
pnpm run smoke:release-ui
pnpm run smoke:online-ui
pnpm run smoke:pulse-ui
pnpm run smoke:tournament-ui
pnpm run doctor
pnpm run m0
pnpm run m0:sandbox
```

The current automated suite has 103 passing tests. Fifteen isolated browser smokes cover the full Board loop (Mandate → research → automatic memo → override decision → G0 draft and human approval → automatic post-G1 review → context inspector → global drawer), project lifecycle and metadata editing, environment/settings, R0/G0 research, echo-experiment creation plus editable experiment design that locks after the first observation, unified Agent Director and the four-projection impact map, thread persistence and workspace memory isolation, Systems & Numbers modeling/editability/simulation evidence, G2 slice readiness, G3 bounded parallel production/Alpha freeze, G4 real-media capture/asset acceptance/custom project tests/Beta/RC freeze, G5 release/rollback, G6 external feedback pull/feedback/incident/observation, Pulse timing and tournament rollback using temporary databases and local servers.

### Current boundary

- The R0 → G6 control plane is integrated and tested. Real Godot headless, GdUnit4, Windows rendering/input capture and Windows export pass locally with pinned engine and template hashes.
- External publishing is the only M0 step waiting on local setup: Butler is installed, but itch credentials and a pre-created target page have not been configured. A generic credentialed JSON feedback connector is implemented and tested against a real local HTTP fixture; no vendor-specific store/community account is configured here.
- OS-level Worker isolation is now verified with a real Windows AppContainer: zero capabilities, no network capability, outside-secret read and outside-write denied, no inherited Butler key, process-tree termination on timeout and ephemeral profile cleanup. Production WorkOrders use this path before digest-verified canonical staging.
- Bounded single-host Worker parallelism (3 lanes in the UI, service/API cap 4) with serialized integration/verification, real store screenshot/video capture from the current Alpha build, external AI asset inbox/screening/human acceptance routed into verified Godot builds, a replaceable external AI Provider adapter protocol, and a credentialed JSON feedback connector are implemented. No real media Provider or vendor-specific feedback account is configured here, so those external integrations remain unverified beyond local fixtures. Distributed scheduling/elastic scaling remain future work.
- The platform minimum of 2 distinct participants is an anti-fabrication floor, not the full SOP target of 3 first-contact players.
- There is no full visual gameplay programmer yet. Systems & Numbers Studio supports visual modeling, editing, simulation and analysis of numeric systems; new Godot gameplay mechanics are still registered through one `GameMechanismPlugin`.
- Local Codex CLI has been verified to reuse the current `CODEX_HOME` provider/model/profiles/auth read-only and actually call a self-selected provider (DeepSeek). Local Claude Code config reuse and invocation are implemented; this machine is not authenticated.
- Experiment design is editable before the first observation and locked afterwards; `echo` experiments can be created from the UI for G2; Beta Room accepts project-specific tests that feed the G4 gate.

See also:

- [Chinese platform manual](docs/平台使用说明书.md)
- [Feishu SOP](https://gcnw76y7x5f3.feishu.cn/wiki/CIamwUMHPiimIdkuPLWcTeZRnFI?from=from_copylink)
- [GitHub repository](https://github.com/asherhnh/game-foundry)
