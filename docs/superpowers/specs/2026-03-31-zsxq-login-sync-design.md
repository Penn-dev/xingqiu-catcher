# 知识星球登录同步设计

## 目标

让用户在抓取工具页面中直接发起知识星球登录，并在登录完成后自动同步当前浏览器登录态中的 `zsxq_access_token` 与 `zsxqsessionid`，避免继续手工打开开发者工具查 cookie。

本次设计只补“登录同步链路”，不改现有帖子导入、批量下载、静态站导出主链路。

## 设计边界

- 不实现 iframe 内嵌登录。
- 不修改现有导出逻辑的输入输出格式。
- 不把抓到的凭证回写到 `.env`。
- 不引入浏览器扩展。
- 不增加新的外部服务依赖。

## 推荐方案

采用“弹出登录窗口 + 本地回收 cookie + 运行态配置文件”的方案。

原因：

- 对知识星球页面的安全策略更稳妥，避免被 `X-Frame-Options` 或 CSP 拦截。
- 对现有代码侵入最小，只新增登录同步入口和凭证读取优先级。
- 即使后续支持多个星球，登录态同步逻辑也可以复用。

## 用户流程

1. 用户打开抓取工具页面。
2. 点击“登录并同步”按钮。
3. 工具打开一个新的知识星球登录窗口。
4. 用户在该窗口完成登录。
5. 登录窗口回到工具控制页后，前端轮询或监听同步结果。
6. 后端保存同步到的 `zsxq_access_token`、`zsxqsessionid` 和同步时间。
7. 工具页显示“已登录 / 已同步”的状态。
8. 后续导入与下载逻辑自动优先使用这份运行态登录信息。

## 技术设计

### 1. 凭证存储

新增本地运行态凭证文件：

- [ /E:/dev/projects/xingqiu-catcher/.local/credentials.json ](/E:/dev/projects/xingqiu-catcher/.local/credentials.json)

建议结构：

```json
{
  "zsxq": {
    "accessToken": "masked-at-runtime",
    "sessionId": "masked-at-runtime",
    "updatedAt": "2026-03-31T10:00:00.000+08:00",
    "source": "browser-sync"
  }
}
```

规则：

- 文件加入 `.gitignore`
- 只在本地运行时写入
- 服务端响应里永远不回传明文 token

### 2. 配置优先级

现有配置读取改成：

1. 先读运行态凭证文件
2. 再回退 `.env`

结果：

- 用户如果已经通过网页同步过登录态，就不必再维护 `.env` 中的 token
- `.env` 仍可作为后备方式存在

### 3. 前端改动

主要修改文件：

- [ /E:/dev/projects/xingqiu-catcher/src/App.tsx ](/E:/dev/projects/xingqiu-catcher/src/App.tsx)
- [ /E:/dev/projects/xingqiu-catcher/src/api.ts ](/E:/dev/projects/xingqiu-catcher/src/api.ts)
- [ /E:/dev/projects/xingqiu-catcher/src/App.css ](/E:/dev/projects/xingqiu-catcher/src/App.css)

新增能力：

- “登录并同步”按钮
- 登录状态卡片
- 最近同步时间展示
- 登录窗口发起逻辑
- 登录完成后的结果轮询

前端状态示例：

- 未登录
- 登录窗口已打开
- 已同步 `access_token`
- 已同步 `session_id`
- 登录失败 / 未检测到结果

### 4. 后端改动

主要修改文件：

- [ /E:/dev/projects/xingqiu-catcher/server/create-app.ts ](/E:/dev/projects/xingqiu-catcher/server/create-app.ts)
- [ /E:/dev/projects/xingqiu-catcher/server/config.ts ](/E:/dev/projects/xingqiu-catcher/server/config.ts)

新增服务文件：

- [ /E:/dev/projects/xingqiu-catcher/server/services/runtime-credentials.ts ](/E:/dev/projects/xingqiu-catcher/server/services/runtime-credentials.ts)
- [ /E:/dev/projects/xingqiu-catcher/server/services/login-sync.ts ](/E:/dev/projects/xingqiu-catcher/server/services/login-sync.ts)

建议新增接口：

- `GET /api/auth/status`
  - 返回当前是否已有同步凭证
  - 返回最近同步时间
  - 不返回明文 token

- `POST /api/auth/session`
  - 创建一次性登录会话
  - 返回 `sessionId`、`launchUrl`

- `POST /api/auth/complete`
  - 登录完成后写入凭证
  - 仅后端内部页面或本地受控页面可调用

- `GET /api/auth/session/:id`
  - 查询本次登录会话是否成功完成

### 5. 登录回收方式

优先方案：

- 后端提供一个本地中转页，例如：
  - `http://127.0.0.1:8787/auth/bridge`
- 用户登录知识星球后，引导进入这个本地桥接页
- 桥接页在与知识星球同域可访问 cookie 的前提下，读取 cookie 并 POST 给本地后端

现实风险：

- 浏览器同源限制下，本地桥接页未必能直接读取知识星球域 cookie

因此实现时需要准备降级方案：

降级方案 A：

- 登录窗口里注入一段只在本地控制流使用的脚本
- 在知识星球登录后的同域页面执行脚本，将 cookie 或必要字段通过 `window.opener.postMessage()` 回传给工具页

降级方案 B：

- 使用 Playwright 浏览器上下文登录
- 用户在受控浏览器窗口完成登录
- 后端直接从浏览器上下文读取 cookie

推荐实现顺序：

1. 先尝试“窗口 + postMessage”方案
2. 若知识星球页面限制过强，再切换到“Playwright 受控登录窗口”

## 安全约束

- 不在前端持久化明文 token
- 不在页面上输出 cookie 内容
- 不在日志中打印 token
- 本地凭证文件仅保存必要字段
- 所有同步接口只允许 `localhost / 127.0.0.1`

## 失败场景

### 登录窗口被拦截

- 前端提示用户允许弹窗

### 登录完成但未同步成功

- 前端显示“未检测到登录结果，请重试”

### 只拿到 access token，没拿到 session id

- 按当前项目既有策略允许继续使用
- UI 显示“session 可选，当前未同步”

### 运行态凭证损坏

- 后端自动回退 `.env`
- UI 提示“本地凭证不可用，已回退环境变量”

## 测试策略

### 单元测试

- 运行态凭证文件读写
- 配置优先级判断
- 登录会话状态转换

### 集成测试

- `POST /api/auth/session`
- `GET /api/auth/status`
- `GET /api/auth/session/:id`
- `POST /api/auth/complete`

### 手工验收

1. 打开抓取工具页面
2. 点击“登录并同步”
3. 在新窗口中完成知识星球登录
4. 返回工具页确认状态变为已同步
5. 不填写 `.env` token 的情况下执行一次导入和下载
6. 成功则说明自动登录态链路跑通

## 风险与取舍

最大风险是浏览器同源策略导致“直接从登录窗口读取 cookie”不可行。

如果这个风险落地，推荐立即切换成“Playwright 受控登录窗口”方案，而不是继续硬凿同域脚本。这样虽然实现稍重，但稳定性更高，也更可控。

## 本次实现要求

- 先做最小可行版本
- 不影响现有导入、下载、导出
- 保留 `.env` 兼容路径
- 登录失败时不能破坏原有手工配置流程
