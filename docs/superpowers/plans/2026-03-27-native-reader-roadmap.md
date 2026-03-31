# 本地原生阅读站升级 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 把当前单星球静态导出站升级成“接近知识星球原生阅读体验”的本地阅读站，并补齐搜索、索引和未来多星球扩展能力。

**Architecture:** 保留现有“抓取 -> 结构化 -> 渲染 -> 输出静态文件”主链路，不改数据抓取方式。新增站点元数据层、搜索索引层和站点导航层；同时重写 HTML/CSS 渲染模板，使导出结果从“Markdown 展示页”升级成“静态阅读站”。

**Tech Stack:** Node.js、TypeScript、现有静态 HTML 生成链路、轻量客户端 JS（原生 DOM，无需额外框架）

---

## 现状结论

- 当前站点主问题不在抓取层，而在渲染层：
  - `server/services/html-writer.ts` 仍是极简模板，缺少阅读层次、导航结构、组件化信息块。
  - `index.html` 只有卡片流，没有搜索、筛选、排序、年份归档、作者索引。
  - 站点头部直接显示 `groupId`，缺少星球名称等展示元数据。
  - 现有正文 HTML 转换能力只够“能读”，离“像知识星球网页端”还有明显距离。
- 架构上仍是“单星球单站点输出”，没有全局入口和多星球导航层。

## 目标拆分

### 目标 1：阅读体验升级

- 索引页更接近“星球首页”
- 帖子页更接近“星球详情页”
- 字体、字号、留白、层级、卡片、图片、引用、链接都要统一设计语言
- 支持上一篇 / 下一篇 / 返回索引 / 同作者更多 / 同年份更多

### 目标 2：索引与搜索增强

- 支持按标题、作者、正文摘要搜索
- 支持年份、类型、作者筛选
- 支持排序：最新优先 / 最旧优先 / 标题排序
- 索引页支持年月归档视图与卡片视图切换

### 目标 3：多星球扩展准备

- 输出结构不再默认“只有一个 groupId”
- 每个星球拥有独立元数据与索引
- 根目录提供全局导航页，支持以后切换多个星球

## 文件结构规划

### 现有文件修改

- `E:\dev\projects\xingqiu-catcher\server\services\job-runner.ts`
  - 写入站点元数据、搜索索引、全局目录页
- `E:\dev\projects\xingqiu-catcher\server\services\html-writer.ts`
  - 重构索引页和帖子页模板
  - 重构站点样式与少量前端脚本输出
- `E:\dev\projects\xingqiu-catcher\server\services\markdown-writer.ts`
  - 强化摘要生成、结构化正文分段、同类内容的展示标签
- `E:\dev\projects\xingqiu-catcher\shared\contracts.ts`
  - 增加星球元数据、站点索引类型、搜索索引类型
- `E:\dev\projects\xingqiu-catcher\scripts\full-export-group.ts`
  - 注入星球名称与导出级别元数据
- `E:\dev\projects\xingqiu-catcher\tests\html-writer.test.ts`
  - 新增索引页、帖子页、导航、搜索索引输出测试
- `E:\dev\projects\xingqiu-catcher\tests\job-runner.test.ts`
  - 新增站点元数据与多文件输出测试

### 建议新增文件

- `E:\dev\projects\xingqiu-catcher\server\services\site-metadata.ts`
  - 统一封装星球名称、简介、封面、导出时间、计数等站点元信息
- `E:\dev\projects\xingqiu-catcher\server\services\search-index.ts`
  - 生成 `search-index.json`、作者索引、年份索引
- `E:\dev\projects\xingqiu-catcher\server\services\site-writer.ts`
  - 负责输出根级 `index.html`、每个星球目录页、共享资源
- `E:\dev\projects\xingqiu-catcher\tests\search-index.test.ts`
  - 测试搜索索引生成与字段规范
- `E:\dev\projects\xingqiu-catcher\tests\site-metadata.test.ts`
  - 测试星球名、描述、输出路径与兼容逻辑

## 分阶段执行

### Task 1：补齐站点元数据层

**Files:**
- Create: `E:\dev\projects\xingqiu-catcher\server\services\site-metadata.ts`
- Modify: `E:\dev\projects\xingqiu-catcher\shared\contracts.ts`
- Modify: `E:\dev\projects\xingqiu-catcher\server\services\job-runner.ts`
- Test: `E:\dev\projects\xingqiu-catcher\tests\site-metadata.test.ts`

- [ ] 定义 `GroupSiteMetadata` 类型，至少包含 `groupId`、`groupName`、`groupDescription`、`coverImageUrl`、`exportedAt`、`postCount`
- [ ] 从已有数据链路中给 `groupName` 留入口
- [ ] 先支持环境变量或脚本参数注入星球名，避免卡在抓取链路
- [ ] 导出 `site.json` 到 `output/<groupId>/site.json`
- [ ] 测试：
  - 缺省名称时回退 `groupId`
  - 提供名称时索引页使用名称而不是 `groupId`

### Task 2：重做帖子阅读页骨架

**Files:**
- Modify: `E:\dev\projects\xingqiu-catcher\server\services\html-writer.ts`
- Modify: `E:\dev\projects\xingqiu-catcher\server\services\markdown-writer.ts`
- Test: `E:\dev\projects\xingqiu-catcher\tests\html-writer.test.ts`

- [ ] 把帖子页拆成 4 个视觉区块：
  - 顶部星球导航栏
  - 主内容区
  - 右侧信息栏或吸顶目录栏
  - 页尾关联导航
- [ ] 帖子页保留这些核心元素：
  - 星球名
  - 作者
  - 发布时间
  - 帖子类型
  - 原帖链接
  - 上一篇 / 下一篇
- [ ] 优化正文渲染：
  - 标题层级
  - 引用块
  - 图片展示
  - 站内链接卡片化或强调
  - 文章内联内容采用分段容器而不是纯长段落
- [ ] 测试：
  - 本地锚点链接可用
  - 图片与引用块输出正确
  - 帖子页包含星球名与返回星球索引入口

### Task 3：重做星球索引页

**Files:**
- Modify: `E:\dev\projects\xingqiu-catcher\server\services\html-writer.ts`
- Modify: `E:\dev\projects\xingqiu-catcher\server\services\job-runner.ts`
- Test: `E:\dev\projects\xingqiu-catcher\tests\html-writer.test.ts`

- [ ] 索引页头部改成“星球首页”风格：
  - 星球名
  - 简介
  - 总帖数
  - 导出时间
- [ ] 帖子列表支持两种视图：
  - 卡片流
  - 紧凑列表
- [ ] 添加索引结构：
  - 年份分组
  - 作者分组
  - 类型分组
- [ ] 在 HTML 中预埋筛选控件容器，供客户端 JS 接管
- [ ] 测试：
  - `groupName` 正常显示
  - 卡片链接正确
  - 失败导出仍保留失败区块

### Task 4：新增客户端搜索与筛选

**Files:**
- Create: `E:\dev\projects\xingqiu-catcher\server\services\search-index.ts`
- Modify: `E:\dev\projects\xingqiu-catcher\server\services\job-runner.ts`
- Modify: `E:\dev\projects\xingqiu-catcher\server\services\html-writer.ts`
- Test: `E:\dev\projects\xingqiu-catcher\tests\search-index.test.ts`
- Test: `E:\dev\projects\xingqiu-catcher\tests\html-writer.test.ts`

- [ ] 生成 `search-index.json`
  - 最少字段：`topicId`、`title`、`author`、`publishTime`、`excerpt`、`topicType`、`htmlPath`
- [ ] 索引页内置原生 JS 搜索框
  - 支持标题、作者、摘要关键字搜索
- [ ] 添加筛选：
  - 年份
  - 类型
  - 作者
- [ ] 添加排序：
  - 最新优先
  - 最旧优先
  - 标题 A-Z
- [ ] 测试：
  - 搜索索引字段完整
  - 搜索脚本引用正确
  - 空搜索与筛选结果状态正常

### Task 5：补齐多星球目录壳

**Files:**
- Create: `E:\dev\projects\xingqiu-catcher\server\services\site-writer.ts`
- Modify: `E:\dev\projects\xingqiu-catcher\server\services\job-runner.ts`
- Modify: `E:\dev\projects\xingqiu-catcher\scripts\full-export-group.ts`
- Test: `E:\dev\projects\xingqiu-catcher\tests\job-runner.test.ts`

- [ ] 在 `output/` 根目录生成全局入口页
  - 展示全部已导出的星球
  - 每个星球有名称、更新时间、帖子数
- [ ] 每个星球保留独立站点目录
- [ ] 定义共享资源策略：
  - 可先复用每个星球自己的 `assets`
  - 后续再统一抽共享资源
- [ ] 测试：
  - 单星球时根页也可正常打开
  - 多星球时根页可跳转到各自索引页

### Task 6：视觉 polish 与回归

**Files:**
- Modify: `E:\dev\projects\xingqiu-catcher\server\services\html-writer.ts`
- Modify: `E:\dev\projects\xingqiu-catcher\tests\html-writer.test.ts`

- [ ] 字体体系改成“标题偏黑体、正文偏宋体/阅读字体”的双字体组合
- [ ] 调整字号、行高、卡片圆角、留白、边框与背景层级
- [ ] 颜色贴近知识星球网页端，但不机械复制
- [ ] 移动端断点单独优化
- [ ] 回归检查：
  - 索引页
  - 帖子页
  - 图片帖
  - article 帖
  - solution / q&a / task

## 推荐实施顺序

1. 先做 Task 1 和 Task 2  
   先把“星球名 + 正文阅读体验”立住，这是主体验。

2. 再做 Task 3 和 Task 4  
   把索引页真正变成“可用首页”，搜索和筛选跟上。

3. 最后做 Task 5 和 Task 6  
   多星球壳和视觉 polish 是放大器，不应在主体验没立住前先投入。

## 风险与决策

- **风险 1：星球名称来源不稳定**
  - 解决：第一阶段先允许通过环境变量或脚本参数显式注入
- **风险 2：纯静态站搜索能力有限**
  - 解决：先做前端本地 JSON 搜索，数据量再大时再考虑分片
- **风险 3：正文结构差异大**
  - 解决：继续在 `markdown-writer.ts` 聚合正文，`html-writer.ts` 只负责展示，不把结构判断散落到模板里
- **风险 4：多星球与单星球目录兼容**
  - 解决：根目录增加聚合页，不破坏现有 `output/<groupId>/index.html` 链接

## 验收标准

- 索引页头部显示星球名称，而不是裸 `groupId`
- 帖子页具备接近网页阅读的排版与导航体验
- 本地双击 `index.html` 即可搜索、筛选、跳转
- 未来新增第二个星球后，无需重构目录结构
- 全量导出后原有抓取/本地化能力不回退

## 我建议的下一步

- 下一轮直接开始 **Task 1 + Task 2**
- 范围控制在：
  - 星球名称元数据接入
  - 帖子页骨架重构
  - 站点 CSS 第一版重写

