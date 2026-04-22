import { describe, expect, it } from 'vitest'

import {
  buildIndexHtml,
  buildLibraryHomeHtml,
  buildLocalizedArticleHtmlDocument,
  buildPostHtmlDocument,
  siteStyles,
} from '../server/services/html-writer.js'
import type { SearchIndexEntry } from '../shared/contracts.js'

describe('html writer', () => {
  it('uses the group name on the index page and renders Chinese topic labels', () => {
    const searchIndex: SearchIndexEntry[] = [
      {
        topicId: '123',
        title: '求个程序员！',
        author: '小七姐',
        excerpt: '这是摘要',
        publishTime: '2026-03-27T14:29:53.447+0800',
        year: '2026',
        topicType: 'talk',
        htmlPath: './posts/20260327_demo_123.html',
      },
    ]

    const html = buildIndexHtml(
      {
        groupId: '48884222841448',
        groupName: '小七姐 Prompt 提示词',
        groupDescription: '关于提示词、AI 工作流与知识整理的归档。',
      },
      [
        {
          topicId: '123',
          status: 'success',
          title: '求个程序员！',
          author: '小七姐',
          excerpt: '这是摘要',
          publishTime: '2026-03-27T14:29:53.447+0800',
          topicType: 'talk',
          htmlFilePath: 'E:/dev/projects/xingqiu-catcher/output/48884222841448/posts/20260327_demo_123.html',
        },
      ],
      searchIndex,
    )

    expect(html).toContain('小七姐 Prompt 提示词')
    expect(html).not.toContain('<h1>48884222841448</h1>')
    expect(html).toContain('id="index-search"')
    expect(html).not.toContain('id="filter-author"')
    expect(html).toContain('window.__ZSXQ_SEARCH_INDEX__')
    expect(html).toContain('20260327_demo_123.html')
    expect(html).toContain('>帖子</span>')
    expect(html).toContain('class="post-card__header"')
    expect(html).toContain('class="post-card__link" href="./posts/20260327_demo_123.html"')
    expect(html).not.toContain('post-card__cta')
    expect(html).toContain('class="index-masthead reader-panel"')
    expect(html).not.toContain('class="index-hero reader-panel"')
    expect(html).not.toContain('id="year-nav"')
    expect(html).not.toContain('全部帖子</h2>')
    expect(html).toContain('class="index-search-toolbar index-search-toolbar--posts"')
    expect(html).not.toContain('id="filter-author"')
    expect(html).not.toContain('id="reset-filters"')
    expect(html).toContain('id="results-summary" class="results-summary"')
    expect(html).toContain('./assets/styles.css?v=')
  })

  it('renders post pages with group name and outline anchors', () => {
    const document = buildPostHtmlDocument(
      {
        fileName: '20260327_demo_123.md',
        relativePath: '48884222841448/20260327_demo_123.md',
        markdown: '',
        title: '求个程序员！',
        author: '小七姐',
        sourceUrl: 'https://wx.zsxq.com/group/48884222841448/topic/123',
        excerpt: '摘录',
        topicType: 'talk',
        bodyMarkdown: '开场白\n\n## 我们在做什么\n第一段\n### 加分项\n- 读过 Claude Code',
        htmlBodyMarkdown: '开场白\n\n## 我们在做什么\n第一段\n### 加分项\n- 读过 Claude Code',
        publishDate: '20260327',
        publishTime: '2026-03-27T12:00:00.000+0800',
        topicId: '123',
      },
      {
        groupId: '48884222841448',
        groupName: '小七姐 Prompt 提示词',
      },
    )

    expect(document.fileName).toBe('20260327_123.html')
    expect(document.relativePath).toBe('48884222841448/posts/20260327_123.html')
    expect(document.html).toContain('小七姐 Prompt 提示词')
    expect(document.html).toContain('href="../../index.html"')
    expect(document.html).toContain('../assets/styles.css?v=')
    expect(document.html).toContain('href="#section-1"')
    expect(document.html).toContain('href="#section-2"')
    expect(document.html).toContain('id="section-1"')
    expect(document.html).toContain('id="section-2"')
    expect(document.html).not.toContain('小节标题。/p>')
    expect(document.html).toContain('/api/open-file')
  })

  it('keeps localized article jumps as standalone local links on post pages', () => {
    const document = buildPostHtmlDocument(
      {
        fileName: '20260327_demo_123.md',
        relativePath: '48884222841448/20260327_demo_123.md',
        markdown: '',
        title: 'Demo',
        author: 'Author',
        sourceUrl: 'https://wx.zsxq.com/group/48884222841448/topic/123',
        excerpt: 'excerpt',
        topicType: 'talk',
        bodyMarkdown: '[查看原文](./posts/linked-articles/123_id_demo.html)',
        htmlBodyMarkdown: '[查看原文](./linked-articles/123_id_demo.html)',
        publishDate: '20260327',
        publishTime: '2026-03-27T12:00:00.000+0800',
        topicId: '123',
      },
      {
        groupId: '48884222841448',
        groupName: '测试星球',
      },
    )

    expect(document.html).toContain('<a href="./linked-articles/123_id_demo.html" data-local-link="true">查看原文</a>')
    expect(document.html).not.toContain('class="article-linked-block"')
    expect(document.html).not.toContain('articles.zsxq.com')
  })

  it('renders standalone localized article pages with a backlink to the original post', () => {
    const document = buildLocalizedArticleHtmlDocument(
      {
        fileName: '123_id_demo.html',
        relativePath: '48884222841448/posts/linked-articles/123_id_demo.html',
        title: 'Memory Work：让 AI 记住你是谁',
        sourceUrl: 'https://articles.zsxq.com/id_demo.html',
        markdown: '## 背景\n\n这是原文正文。',
        parentTitle: '贾维斯和 her',
        parentHref: '../20260219_demo_123.html',
      },
      {
        groupId: '48884222841448',
        groupName: '小七姐 Prompt 提示词',
      },
    )

    expect(document.relativePath).toBe('48884222841448/posts/linked-articles/123_id_demo.html')
    expect(document.html).toContain('返回原帖')
    expect(document.html).toContain('../20260219_demo_123.html')
    expect(document.html).toContain('../../assets/styles.css?v=')
    expect(document.html).toContain('Memory Work：让 AI 记住你是谁')
    expect(document.html).toContain('这是原文正文。')
    expect(document.html).toContain('https://articles.zsxq.com/id_demo.html')
  })

  it('keeps the library home search and top sorting controls', () => {
    const html = buildLibraryHomeHtml([
      {
        groupId: '48884222841448',
        groupName: '小七姐 Prompt 提示词',
        groupDescription: '提示词、AI 工作流与知识整理的归档。',
        exportedAt: '2026-03-28T01:30:00.000Z',
        total: 123456,
        successful: 123456,
        failed: 0,
      },
      {
        groupId: '1234567890',
        groupName: '认知赚钱小红书',
        exportedAt: '2026-03-27T01:30:00.000Z',
        total: 12,
        successful: 12,
        failed: 0,
      },
    ])

    expect(html).toContain('./48884222841448/index.html')
    expect(html).toContain('./1234567890/index.html')
    expect(html).toContain('id="group-search"')
    expect(html).not.toContain('id="group-search-trigger"')
    expect(html).toContain('id="group-sort"')
    expect(html).toContain('window.__ZSXQ_GROUP_INDEX__')
    expect(html).toContain('我的星球库')
    expect(html).toContain('class="index-masthead reader-panel"')
    expect(html).toContain('./assets/styles.css?v=')
    expect(html).not.toContain('class="index-hero reader-panel"')
    expect(html).not.toContain('全部星球')
    expect(html).toContain('group-card__heading')
    expect(html).toContain('99999+')
  })

  it('keeps library home cards readable without squeezing titles into vertical columns', () => {
    expect(siteStyles).toContain('.group-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(360px, 1fr)); gap: 18px; }')
    expect(siteStyles).toContain('.group-card__heading { display: flex; flex-direction: column; gap: 12px; min-width: 0; }')
    expect(siteStyles).toContain('.group-card__stats { display: grid; grid-template-columns: repeat(3, minmax(84px, 1fr)); gap: 8px; width: min(100%, 320px); margin: 2px 0 0; }')
    expect(siteStyles).toContain('.group-card h2 { margin: 0; font-family: var(--reading-font); font-size: 1.32rem; line-height: 1.28;')
  })

  it('locks the reader sidebar width and reduces headline sizes for the detail page', () => {
    expect(siteStyles).toContain('.reader-shell { grid-template-columns: 320px minmax(0, 1fr); }')
    expect(siteStyles).toContain('.reader-sidebar { width: 320px; min-width: 320px; max-width: 320px; }')
    expect(siteStyles).toContain('.reader-meta-card h1 { font-size: 1.5rem; line-height: 1.2; }')
    expect(siteStyles).toContain('.reader-hero h1 { font-size: clamp(1.72rem, 2.4vw, 2.5rem); line-height: 1.12; }')
    expect(siteStyles).toContain('.article-body h1 { font-size: 1.52rem; }')
    expect(siteStyles).toContain('.article-body h2 { font-size: 1.28rem; }')
    expect(siteStyles).toContain('.linked-article-shell { width: min(920px, calc(100% - 32px));')
  })
})
