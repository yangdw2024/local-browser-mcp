# Local Browser & Agent Bridge — Chrome & Edge 通用侧边栏扩展

一套基于 **Manifest V3 + Side Panel API** 的浏览器侧边栏扩展，原生兼容 **Google Chrome (114+)** 和 **Microsoft Edge (114+)**。

## 功能概览

1. **控制总台（替代 IDE 专属侧边栏）**：
   - 连接本地 `127.0.0.1:8768` 网关，支持一键切换工作区（Workspace）、开关路由、查看实时审计日志、紧急熔断（Kill Switch）。
   - 一键复制公网 MCP 地址（`/agent/mcp`、`/browser/mcp`）和授权口令（Passcode），方便接入 **Gemini / ChatGPT / Claude** 原生 Connector。
2. **通用网页 AI 桥接（适配所有无 MCP 网页端 AI）**：
   - 内置站点适配器：**DeepSeek**、**豆包**、**Kimi**、**通义千问**、**Gemini**、**ChatGPT**、**Claude**、**Grok**、**Perplexity**，并支持**任意网页通用降级模式**。
   - 一键注入 `<local_tool>` 桥接协议与工作区文件/Git 上下文。
   - 自动捕获网页 AI 输出的 `<local_tool>` 调用卡片：支持「只读工具自动执行并回传」，写入/命令执行需点击「批准执行并回传」（或按需开启会话级信任模式）。

---

## 安装步骤（Chrome / Edge 通用）

### 1. 获取本地配对 Token
在终端运行（一次获取，重启网关后依然有效）：

```bash
node dist/cli.js gateway token
```

复制输出的 `adminToken` 和 `port`（默认 `8768`）。

### 2. 在 Chrome 中加载
1. 打开 `chrome://extensions`
2. 开启右上角 **开发者模式 (Developer mode)**
3. 点击 **加载已解压的扩展程序 (Load unpacked)**，选择本仓库下的 `browser-extension` 目录（例如 `./browser-extension`）
4. 点击浏览器右上角扩展图标，打开侧边栏并填入 `adminToken` 点 **连接并保存**。

### 3. 在 Microsoft Edge 中加载
1. 打开 `edge://extensions`
2. 开启左侧/左下角 **开发人员模式 (Developer mode)**
3. 点击 **加载解压缩的扩展 (Load unpacked)**，选择同一个 `browser-extension` 目录（例如 `./browser-extension`）
4. 点击 Edge 右上角扩展图标即可展开侧边栏（也可右键扩展图标固定到工具栏）。

> 说明：Chrome 137+ 已不再响应 `--load-extension` 命令行开关，加载未打包扩展请统一通过上面的 `chrome://extensions` / `edge://extensions` 界面操作（或调试时使用 CDP `Extensions.loadUnpacked`）。

## 桥接协议 v2

侧边栏与网页 AI 之间的文本协议已升级为 v2：

- **`id` 闭环**：AI 调用时带唯一 `id`（如 `<local_tool id="c1" name="...">`），回填结果原样带回 `<local_tool_result id="c1" ...>`，避免结果错位。
- **批量回填**：一轮内所有调用只合并成一条结果消息，并附 `request:` 原始参数。
- **中转站（结果缓存）**：超过 700 字符的结果完整保存在侧边栏，聊天里只发摘要 + `R:<id>` 句柄；AI 用 `local_result_page {"id":"R:c1","offset":0}` 按需分页读取，不再把长文本全部刷进对话。
- **空闲才回填**：检测到网页 AI 仍在生成时先等待，避免结果与新一轮回答交叉导致“延迟回填/丢失”。
- **结束标记**：AI 输出 `<local_tool_done/>` 后停止自动回传，避免无限探测。
- **内容哈希去重**：同一调用在重新渲染、消息序号变化后不会被重复执行。
- **限速与轮次上限**：自动回传间隔 ≥1.2 秒；轮次上限默认 30，可在面板调整（1–200）或一键重置。
- **会话重置检测**：切换对话后自动清空已处理记录。

---

## 常见提示与处理

| 提示 | 含义 | 处理 |
|---|---|---|
| `Cannot access contents of the page...` / 「当前站点尚未授权」 | 扩展没有该网站的访问权限（`activeTab` 已失效） | 点「授权当前站点」并在弹窗确认，再点「连接当前页」 |
| `No chat input found on ...` | 页面里没找到聊天输入框 | 确认已登录、已打开对话页并加载完成；必要时刷新页面 |
| 「已填入，但页面未响应发送」 | 文本已进入编辑器，但发送按钮/回车未被页面接受 | 手动点输入框后按 Enter；或关闭「信任模式」重试 |
| 「桥接脚本还没在这个页面运行」 | 页面是扩展加载前就打开的旧标签页 | 点「连接当前页」注入，或直接刷新页面 |

> 建议保持「信任模式：写文件/命令也自动放行」关闭，除非你明确需要网页 AI 自动执行写操作。

---

## 进阶：精简工具 Profile 与 ChatGPT / Claude 连接引导

```bash
# 查看 / 新增精简工具 Profile（例如只暴露 local_* 与 agent_*）
node dist/cli.js gateway profile list
node dist/cli.js gateway profile add coding-minimal --sources /agent/mcp --include "local_*,agent_*" --label "Coding Minimal"

# 打印 ChatGPT / Claude 网页端 Connector 的分步引导（加 --open 直接打开设置页）
node dist/cli.js gateway connector chatgpt --route /coding-minimal/mcp --open
node dist/cli.js gateway connector claude --route /agent/mcp
```

Profile 改动需重启网关进程后生效；侧边栏「路由与审计」标签页可直接开关各条 `/mcp` 路由并启用急停。

当前版本：**v1.2.1**（2026-12-31）
