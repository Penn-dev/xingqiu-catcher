# ZSXQ Automation Console

## 目标

这个 Skill 骨架用于后续封装知识星球自动化抓取能力，复用现有自动化控制台背后的抓取核心，而不是复制实现。

## 计划支持的能力

- 检查当前登录状态
- 列出账号下的星球
- 查看某个星球的本地状态
- 抓取或更新某个星球
- 打开导出结果

## 当前阶段

当前只交付：

- 调用边界约定
- 文档骨架
- 后续可继续扩展的 Skill 入口目录

当前不直接作为最终可安装 Skill 发布。

## 复用边界

后续 Skill 应优先复用以下稳定接口：

- `GET /api/auth/status`
- `GET /api/groups/status`
- `POST /api/groups/:groupId/sync`
- `GET /api/jobs/:jobId`
