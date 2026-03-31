# 腾讯知识星球帖子抓取工具

本项目是一个本地网页工具，用于把你已经手工加载完成的知识星球帖子批量下载成 Markdown 文档。

## 功能

- 从浏览器控制台提取当前页面已经加载过的知识星球列表 API URL
- 粘贴 JSON 到本地网页工具后自动去重、校验和预览
- 使用知识星球登录态调用 `api.zsxq.com/v2/topics/{topicId}/info`
- 每个帖子生成一个 Markdown 文件
- 自动生成 `index.md` 和 `index.json`

## 环境准备

1. 复制环境变量模板：

```bash
copy .env.example .env
```

2. 在 `.env` 中填写：

- `ZSXQ_ACCESS_TOKEN`
- `ZSXQ_GROUP_ID`
- `ZSXQ_SESSION_ID` 可选，没有也可以先试跑
- `OUTPUT_DIR` 可选，默认 `./output`

## 启动

```bash
npm install
npm run dev
```

- 前端页面：`http://localhost:5173`
- 前端页面：`http://localhost:5174`
- 后端接口：`http://localhost:8787`

## 使用步骤

1. 打开知识星球，手工完成登录、选择星球、加载全部帖子。
2. 打开浏览器开发者工具，在 Console 执行 [`scripts/extract-topics.console.js`](./scripts/extract-topics.console.js) 的内容。
3. 脚本会收集当前页面已经请求过的 `api.zsxq.com/v2/groups/<groupId>/topics?...` URL。
4. 把输出的 JSON 粘贴到本地工具里，点击“解析并预览”。
5. 确认 `.env` 已配置完整，点击“开始批量下载”。
6. 输出目录中会生成：
   - `output/<groupId>/<YYYYMMDD>_<title>_<topicId>.md`
   - `output/<groupId>/index.md`
   - `output/<groupId>/index.json`

## 说明

- 第一版只保存正文和元数据，不抓评论、图片、附件。
- 认证信息只从后端环境变量读取，不会暴露到前端。
- 当前实现会尝试多种 `x-timestamp / x-signature` 组合；如果知识星球接口策略变化，请以浏览器 Network 面板里的真实请求为准调整。
- 如果当前网页版没有 `zsxqsessionid`，可以先留空，只用 `ZSXQ_ACCESS_TOKEN + ZSXQ_GROUP_ID` 验证。

## 测试

```bash
npm test
```
