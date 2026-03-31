# 腾讯知识星球抓取工具

这是一个本地运行的知识星球抓取与归档工具，当前已经支持：

- 登录知识星球并自动同步登录态
- 自动发现“我加入的星球 / 我创建或管理的星球”
- 直接选择星球执行抓取或更新
- 生成本地静态阅读站、Markdown 归档和索引文件

## 当前主流程

1. 启动本地服务
2. 在工具页完成知识星球登录同步
3. 自动拉取账号下的星球列表
4. 直接选择某个星球执行抓取或更新
5. 打开本地主页查看导出结果

## 启动方式

```powershell
npm install
npm run dev
```

启动后默认地址：

- 前端工具页：`http://localhost:5174`
- 后端接口：`http://localhost:8787`

## 稳定接口边界

下面这些接口会作为后续封装版本的稳定边界保留：

- `GET /api/auth/status`
- `GET /api/groups/status`
- `POST /api/groups/:groupId/sync`
- `GET /api/jobs/:jobId`

## 计划中的封装目标

- 桌面应用（Tauri）
- Codex Skill 封装

## 常用校验

```powershell
npm test
npm run build
```
