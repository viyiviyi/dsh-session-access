# dsh-session-access（会话互访）

让**被授权的会话**查看本机 DSH 里任意普通会话（可跨工作区）的内容，并向它们异步发送消息。每个调用方会话还可以给目标会话起一套只属于自己的口语备注。

## 授权模型

- **授权对象是调用方会话**：在 Web 界面里勾选哪些会话可以使用这组工具。不限于钉钉 IM 会话，任何普通会话都可以被授权。
- 未被授权的会话，工具清单里根本没有这四个工具；直接调用会得到 `Unknown tool` 错误。授权变化对正在运行的会话从下一步生效，对新建会话自动生效。
- **目标没有白名单**：只要有工具，就能列出、读取、发送到本机任意普通会话，包括其他工作区的会话。
- **备注按调用方各自隔离**：同一个目标会话，调用方甲叫它“前端样式那个”，调用方乙可以叫它别的，互不影响。备注独立于会话标题。
- **只有用户能从 Web 界面授权或撤权**；Agent 工具不能改授权，也没有任何工具能改授权。

## 四个工具

以下工具只对被授权的调用方会话可见。

| 工具 | 作用 |
|---|---|
| `session_access_list` | 列出本机 DSH 的普通会话（跨工作区），带会话 id、标题、**当前调用方视角的备注**、工作区、路径、运行中/已归档状态、最近更新时间。支持 `query` 关键词过滤、`include_archived`、`limit`、`offset`。默认不含已归档会话，不含 subagent 自己派生的会话。 |
| `session_access_read` | 只读地查看某个会话最近的对话。只返回用户与助手说过的文字消息，不含系统提示、思考、工具调用与工具参数；单条超过 4000 字符会截断并注明。`limit` 默认 12、最大 50；用返回的 `next_before_seq` 作为 `before_seq` 可向前翻页。不会唤醒、打断或改变目标会话。 |
| `session_access_send` | 向另一个普通会话发送一条文字消息，入队成功立即返回 `accepted: true` 与 `request_id`，**不等待目标回复，也不把目标回答带回来**。目标空闲时会开始一轮，运行中会在下一个输入边界收到。消息正文前会标注来自哪个调用方会话。不能发给自己、已归档会话或其他不可用目标。要看后续进展，用 `session_access_read` 读目标会话。 |
| `session_access_note` | 设置或清除**当前调用方自己**给某个会话的备注（`note` 空字符串清除，最多 200 字符，空白会折叠）。只影响自己的备注，不改会话标题，不影响其他调用方。 |

## 在 Web 界面管理

打开 DSH Web 的**插件**页 → 找到本插件 **会话互访** → 打开它的配置区：

1. **授权使用工具的会话**：列出全部普通会话（标题、工作区、路径、运行中/已归档状态、会话 ID），每行一个勾选框和行内结果提示。勾选即授予该会话使用工具，取消即撤权；结果立即写入磁盘并对运行中的会话下一步生效。已归档会话显示为“已归档，先取消归档才能授权”并禁用勾选（已授权的归档会话仍可取消授权）。已授权但已从会话列表消失的 ID 仍保留一行“已不在会话列表中”，可在这里撤权。请求进行中该行显示“正在授权…／正在撤权…”，各会话互不干扰。
2. **会话备注（按调用方）**：先选择一个已获授权的调用方会话（下方显示它的标题、工作区、归档状态与 ID），再在该调用方视角下为任意会话填写或清除备注。备注是“这个调用方会话平时用口语怎么称呼那个会话”，只出现在这个调用方自己的工具结果里。每行的保存、清除结果就地显示。撤权不会删除该调用方的备注；重新授权后原备注会恢复。

两个列表各有一个独立的搜索框：授权列表按标题、路径、工作区、会话 ID 过滤；备注列表另外按当前调用方的备注过滤。界面文案跟随 DSH 语言（中文/英文）与明暗主题，只使用宿主主题变量；输入框和按钮带清晰焦点环，粗指针设备上放大输入字号与点击区域。备注输入支持 Enter 保存（输入法组字期间不会误提交），最多 200 个字符，保存时去掉首尾空白并合并连续空白。

## 数据存在哪里

授权名单与备注存放在插件自己的状态目录：

- 默认 `$DSH_HOME/dsh-session-access/state.json`；没有 `DSH_HOME` 时为 `~/.dsh/dsh-session-access/state.json`。
- 形状：`{ "version": 1, "authorized": [调用方会话 id...], "notes": { 调用方会话 id: { 目标会话 id: "备注" } } }`。
- 写入是原子的（临时文件后改名）；文件损坏时会改名为 `.corrupt-<时间戳>` 留证并从空状态启动。
- 禁用或卸载插件不会删这份文件；重新启用后授权与备注仍在。
- 不写入 profile 的 `cordis.patch.yml`，不写会话日志，不动会话标题。

## 安装

### 从 GitHub 仓库安装（v0.1.0）

本仓库首个版本为 `v0.1.0`。克隆或下载本仓库后，在 DSH 中让 Agent 用 `plugin_manager install_bundle` 安装克隆后的本地目录，或在 DSH Web 的**插件**页用**添加插件**选择该目录：

```sh
git clone https://github.com/viyiviyi/dsh-session-access.git
```

```text
plugin_manager install_bundle target: <克隆后的本地目录绝对路径>
```

安装后在**插件**页找到 **会话互访**，打开它的配置区授权会话。

### 从 npm 安装（发布后可用）

包名 `dsh-session-access`，目标版本 `0.1.0`。发布到公共 npm registry 后可用：

```text
plugin_manager install_bundle target: dsh-session-access@0.1.0
```

或 `npm install dsh-session-access@0.1.0 --registry=https://registry.npmjs.org/`。维护者发布命令：`npm publish --registry=https://registry.npmjs.org/ --access public`。

### 从本地工作目录安装（开发）

在开发机上可直接安装本目录（`C:/apps/dsh_workspace/dsh-session-access`）；源码修改后重载插件即可验证。开发辅助脚本 `verify-host.mjs` 与 `verify-client.mjs` 不包含在 npm 发布包内，但随 Git 仓库提供。

包清单声明了 `dsh.bundle.patch` 与 `dsh.client`；Host 入口为 `lib/index.js`，客户端入口为 `client.js`（注册 `plugins.bundle.config` 插槽）。不依赖任何第三方包。

项目主页：<https://github.com/viyiviyi/dsh-session-access>；问题反馈：<https://github.com/viyiviyi/dsh-session-access/issues>。

## 已知边界

- 只服务**本机同一个 DSH Host 进程**内的会话，不是跨进程或远程 Harness。
- 只能访问普通会话；subagent 自己派生的会话不在清单里，不能发送、授权或备注。
- 读取只返回 user / assistant 的文本块；图片仅标记 `[图片]`，文件仅标记 `[文件]`；工具调用、工具结果、思考过程不返回。
- 发送只发文字，不带附件；发出的消息在目标侧是一条来自其他会话的用户消息，目标的回答不会自动回到调用方。
- 列表与读取不会激活冷会话；发送会唤醒空闲或休眠的目标会话并在目标模型上产生调用消耗。
- 安全提醒：获得授权（或能操作这个 Web 管理界面）就能读取所有工作区会话并向它们下指令。请只授权你信任的会话（尤其是接入钉钉等外部渠道的会话，并确认该渠道只允许你本人驱动）。
- 管理界面的 HTTP 接口仅限本机同源请求（POST 带跨站 `Origin` 会被拒绝），没有额外的独立口令。

## 开发自检

```sh
node verify-host.mjs
node verify-client.mjs
```

离线验证用假的 DSH 服务驱动真实插件代码，覆盖：加载后未授权 Agent 被拒绝整组工具、授权/撤权即时同步、新建 Agent 自动判定、HTTP 状态与会话清单、跨站请求拒绝、列表过滤分页、备注按调用方隔离、读取文本提取与截断分页、异步发送不读不等、发送边界与错误、持久化恢复、卸载释放。

客户端自检检查：模块包装、插槽注册（`plugins.bundle.config`，key `dsh-session-access`）、中英文案键一致、源码引用的文案键齐全、样式只引用主题变量、不引用宿主客户端基座包、包清单与导出文件存在、图标合规。

## 文件

- `cordis.patch.yml`：bundle 配置层，插入 `session-access` 行。
- `lib/index.js`：Host 入口与按授权同步工具可见性。
- `lib/state.js`：授权与备注的状态存储。
- `lib/sessions.js`：列会话、读取表面文本、异步投递消息。
- `lib/tools.js`：四个工具的定义与主体授权检查。
- `lib/http.js`：管理界面的 Host 接口。
- `client.js`：Web 插件配置页界面。
- `locale/zh.json`、`locale/en.json`：插件标题、简介与界面文案。
- `icon.svg`：插件图标。
- `verify-host.mjs`：Host 侧离线验证。
- `verify-client.mjs`：客户端离线自检。
