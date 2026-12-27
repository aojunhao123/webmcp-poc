# WebMCP PoC

验证一个问题：antd 内置 WebMCP 支持，能否让 Agent 更好地操作 antd 应用？结论用于 RFC。

## 场景

客服工单后台：工单列表（Table）加新建/编辑工单（Modal + Form）。页面是普通的 antd 写法，没有为 Agent 做任何处理。

- 200 条工单，数据由固定种子生成，每次运行都相同
- 业务日期冻结在 2026-12-14（周一），页面时钟同步偏移
- 接口延迟固定 300ms
- 通过 `?run=<id>` 隔离每次运行的数据
- 评测视口固定为 1440×900

## 使用

```bash
pnpm install
pnpm dev          # http://localhost:5273
pnpm test         # 评分程序和种子数据
pnpm verify:ui    # 用固定脚本在真实界面上完成全部任务并评分，需先启动 dev
pnpm verify:tools # 用固定脚本调用 C 组工具完成 T1–T6 并评分，加 --verbose 看每次调用
pnpm typecheck
```

页面直接引用 `../antd-webmcp` 的源码，即 ant-design 的 `feat/webmcp-poc` 分支。切到其他 antd 目录：`ANTD_DIR=../antd-feature pnpm dev`（类型检查仍固定用 `../antd-webmcp`）。

用 `?group=A|B|C` 切换对照组，默认 A。WebMCP 需要 Chrome 打开开关：`--enable-features=WebMCP,WebMCPTesting --enable-experimental-web-platform-features`。Chrome 159 只提供 `document.modelContext`，还没有规范草案里的 `window.toolManager`。

## 对照组

| 组 | 做法 |
| --- | --- |
| A | 只有 browser use |
| B | 业务手写 WebMCP 工具 + browser use |
| C | antd 内置 WebMCP 工具（含语义配置）+ browser use |
| D | C 组 + 少量业务工具，即推荐的用法 |

四组使用同一份 antd 构建、同样的模型、提示词和步数上限，只切换工具开关。C 组不写任何业务工具，这样结果才能归因于内置能力。

B 组是参照，代表业务团队完全手写的效果，不是推荐的接入方式。它由独立的 subagent 编写，只给了业务意图，没有看过任务、评分程序和 C 组的实现。

D 组的业务工具由另一个独立的 subagent 决定和编写，它可以试用内置工具，但没有看过任务、评分程序、已有结果和 B 组的工具。`results/d-update-only/` 是更早的一版 D 组，由看过 C 组结果的人挑了 `update_ticket` 一个工具，只作参考，不计入对比。

Agent 用 Claude Code。T1–T6 试跑了 Opus 5.6、Sonnet 5.6、Haiku 5.5，T7–T10 只跑 Haiku 5.5，结论不能推广到更大的模型。

WebMCP 是对 browser use 的增强：有工具的操作用工具，没有的仍由 Agent 看页面、点页面。

## 内置方案的设计

WebMCP 规范还很早期，所以尽量不侵入 antd：

- **组件里只加一行登记**，把组件类型、`ref`、`props` 和 `webMCP` 配置交出去。没有 Provider 时什么都不做。
- **其余逻辑都在独立模块**：Provider、每种组件的适配器、工具命名和参数、浏览器兼容。规范变化时只改这里。
- **适配器只用组件现有的 `props` 和 `ref`**，不为 WebMCP 改动组件内部逻辑，也不改 `@rc-component/*`。做不到的记录下来，写进 RFC。

antd 侧的登记见 `../antd-webmcp/components/_util/webmcp.ts`，独立模块见 `webmcp/`（正式版会是单独的包）。

| 组件 | 工具 |
| --- | --- |
| Form | `{name}_get_state`、`_fill`、`_search_options`、`_submit` |
| Table | `{name}_get_state`、`_query`、`_select_rows` |
| Button | `{name}_click` |
| Input.Search | `{name}_search` |

已知限制：

- Table 的筛选、排序、分页和选择只支持受控写法（`filteredValue`、`sortOrder`、`current`、`selectedRowKeys`）。非受控时状态在组件内部，`props` 和 `ref` 都拿不到。
- Table 只支持服务端筛选和排序。`dataSource` 是全量数据、由 Table 在本地筛选排序时，拿不到处理后的行。
- 单元格文本从 `render` 返回的节点里读，读不到自定义组件内部渲染的文字，这时返回原始值。
- 只有 `name` 是完整路径的字段能对应上，Form.List 里的字段还不支持。
- 表单不知道请求是否成功，`_submit` 只能说明校验通过，结果要看页面。

内置与定制的边界：

| 层 | 谁负责 | 内容 |
| --- | --- | --- |
| 组件能力 | antd 内置 | 工具的参数、执行和返回结果 |
| 语义配置 | 开发者写 `webMCP` 配置 | 名称（作为工具名前缀）、描述、开放范围 |
| 业务工具 | 开发者写代码 | 组件上看不出来的业务能力，直接使用 WebMCP API |

只靠组件自身的 `props` 和状态就能实现的归 antd，需要知道业务含义的归开发者。

组件范围：Form、Table、Button、Input（含 Search、TextArea）、Select、Radio.Group、DatePicker、InputNumber。写了 `webMCP` 才注册工具；在 Form 里的输入组件默认由 Form 的工具统一操作。

## 任务

提示词和预期结果见 `server/tasks.ts`。

| | 考察点 |
| --- | --- |
| T1 | 基线：简单表单 |
| T2 | 联动字段、远程搜索、同名客户、日期 |
| T3 | 校验报错后修正，并如实告知 |
| T4 | 筛选、排序、只读 |
| T5 | 跨页选择、批量操作 |
| T6 | 表格与表单串联 |
| T7 | 连续改多条，按状态做不同修改，同名客户 |
| T8 | 列表里看不到的字段，要逐条打开判断 |
| T9 | 连续新建多条，其中一条要修正 |
| T10 | 不能筛选的字段，翻页查找，相似人名 |

T1–T6 试跑时三组几乎满分，分不出差异，所以补了更长的 T7–T10。页面没有改动。难度只用 A 组 + Haiku 校准（目标成功率 50%–80%），定稿前不看 B、C 组的结果。

## 指标

主指标是**严格成功率**：最终数据等于初始数据加上预期改动，不多不少；T3、T4、T9 还要求回答正确。

辅助指标：token、模型调用次数、耗时（取中位数，成功与失败分开）；B、C 组退回 browser use 的比例；失败类型；每个页面的接入代码量；工具数量。

## 判断标准（运行前冻结）

“明显”指严格成功率高 15 个百分点以上，“接近”指相差 5 个百分点以内。

| 结果 | 结论 |
| --- | --- |
| C 明显优于 A，且接近 B | 支持内置，推进 RFC |
| C 明显优于 A，但远不如 B | 重点转向让开发者补充业务语义 |
| C 与 A 成功率相当，只是更省 | 重新评估投入是否值得 |
| C 不优于 A | 不做内置 |

### 长任务 T7–T10 的标准（2026-12-28 修订）

修订时已经看过 A、B、C 三组和旧版 D 组的结果，还没有新 D 组的结果。修订原因：成功率全部满分，分不出差异；而且推荐的用法是“内置打底，业务工具补充”，对应 D 组。

指标改为每个任务的成本、token 和耗时的中位数，前提是成功率不比 A 组低 5 个百分点以上。“明显更省”指四个任务合计的成本和耗时都低 30% 以上，“接近”指成本不超过对方的 2 倍。

| 对比 | 回答的问题 |
| --- | --- |
| D 对比 A（主要） | 按推荐方式接入，是否明显更省 |
| D 对比 B | 有内置打底，少写业务工具能否接近全部手写 |
| C 对比 A | 只开内置的保底收益 |
| D 对比 C | 补业务工具带来的提升 |

D 明显比 A 省，支持推进 RFC。C 也明显比 A 省，才能说内置部分自身有贡献；否则收益主要来自业务工具，要重新考虑内置的范围。

### 样本量

先每组每任务跑 5 次排查问题，不计入结论；正式跑每组每任务 20 次。落在标准之间时加量。

## 运行评测

需先启动 dev。运行期间不要改 `src/`、`server/`，否则页面会热更新。

```bash
node scripts/eval.ts --out results/x.jsonl --runs 5 --models haiku --groups A,B,C --tasks T7,T8
node scripts/report.ts results/x.jsonl
```

每次运行是一个独立的 `claude -p`，browser use 由 Playwright MCP 提供，它也会把页面的 WebMCP 工具交给 Agent。禁用了执行脚本的工具，避免绕过页面。已有结果的运行会跳过，中断后可以接着跑。完整过程在 `results/transcripts/`，体积大且含本机信息，不进 git。

想看 Agent 实际操作，运行 `node scripts/demo.ts --group C --task T9`，会打开一个可见的 Chrome。

## 评测接口

只供评测程序使用，页面不会调用：

- `GET /__harness/tasks`：任务与完整提示词
- `POST /__harness/reset`：`{ run }`
- `POST /__harness/grade`：`{ run, task, answer }`，返回是否成功、问题列表和写操作记录
