import { describe, expect, it } from 'vitest'

import { buildIndexMarkdown, buildMarkdownDocument, sanitizeFileSegment } from '../server/services/markdown-writer.js'

describe('markdown writer', () => {
  it('builds a markdown document with YAML metadata and trimmed body', () => {
    const document = buildMarkdownDocument(
      {
        topic_id: '123456',
        title: 'Topic Title',
        create_time: '2026-03-10T12:00:00.000Z',
        talk: {
          text: 'Topic Title\nFirst body line\nSecond body line',
          owner: { name: 'Author A' },
        },
      },
      {
        topicId: '123456',
        url: 'https://t.zsxq.com/topic/123456',
      },
      '888',
    )

    expect(document.fileName).toBe('20260310_Topic Title.md')
    expect(document.markdown).toContain('title: "Topic Title"')
    expect(document.markdown).toContain('## Body')
    expect(document.markdown).toContain('First body line')
    expect(document.markdown).not.toContain('Topic Title\nFirst body line')
    expect(document.relativePath).toBe('888/20260310_Topic Title.md')
  })

  it('renders solution posts with owner, image, and related task link', () => {
    const document = buildMarkdownDocument(
      {
        topic_id: '2858448414425111',
        title: 'Claude 今日份小作文。',
        type: 'solution',
        create_time: '2024-12-26T17:45:39.415+0800',
        solution: {
          owner: { name: '小七姐' },
          text: '题眼就一句：算了，再爱下去都不礼貌了。',
          task_id: '5121428281151414',
          images: [
            {
              original: {
                url: 'https://images.zsxq.com/original.png',
              },
            },
          ],
        },
      },
      {
        topicId: '2858448414425111',
        url: 'https://wx.zsxq.com/group/48884222841448/topic/2858448414425111',
      },
      '48884222841448',
    )

    expect(document.markdown).toContain('author: "小七姐"')
    expect(document.markdown).toContain('题眼就一句：算了，再爱下去都不礼貌了。')
    expect(document.markdown).toContain('![Image 1](https://images.zsxq.com/original.png)')
    expect(document.markdown).toContain('[查看作业题目](https://wx.zsxq.com/group/48884222841448/topic/5121428281151414)')
    expect(document.markdown).not.toContain('Body is empty.')
  })

  it('renders q&a posts with decoded answer links', () => {
    const document = buildMarkdownDocument(
      {
        topic_id: '2852184115281421',
        type: 'q&a',
        title: '问答示例',
        create_time: '2025-08-05T09:38:00.087+0800',
        question: {
          owner: { name: '提问者' },
          questionee: { name: '小七姐' },
          text: '结构化提示词模板在哪里找？',
        },
        answer: {
          owner: { name: '小七姐' },
          text: '<e type="web" href="https%3A%2F%2Fexample.com%2Fdoc" title="https%3A%2F%2Fexample.com%2Fdoc" />',
        },
      },
      { topicId: '2852184115281421' },
      '48884222841448',
    )

    expect(document.markdown).toContain('## Question')
    expect(document.markdown).toContain('结构化提示词模板在哪里找？')
    expect(document.markdown).toContain('[https://example.com/doc](https://example.com/doc)')
    expect(document.markdown).toContain('- Answered By: 小七姐')
  })

  it('prefers topic_uid and only keeps summary plus article url before localization', () => {
    const document = buildMarkdownDocument(
      {
        topic_id: '45811514151842530',
        topic_uid: '45811514151842531',
        type: 'talk',
        title: '文章帖',
        create_time: '2026-02-19T15:49:33.285+0800',
        talk: {
          owner: { name: '作者A' },
          text: '这是一段摘要',
          article: {
            article_url: 'https://articles.zsxq.com/id_ai8zww0zjz8t.html',
            inline_article_url: 'https://articles.zsxq.com/inline_form/id_ai8zww0zjz8t.html',
            markdown: '## Memory Work\n\n这是正文。\n\n![配图](https://article-images.zsxq.com/demo.png)',
          },
        },
      },
      { topicId: '45811514151842530' },
      '48884222841448',
    )

    expect(document.topicId).toBe('45811514151842531')
    expect(document.sourceUrl).toBe('https://wx.zsxq.com/group/48884222841448/topic/45811514151842531')
    expect(document.markdown).toContain('这是一段摘要')
    expect(document.markdown).toContain('[查看原文](https://articles.zsxq.com/id_ai8zww0zjz8t.html)')
    expect(document.markdown).not.toContain('<!--anchor:linked-article-->')
    expect(document.markdown).not.toContain('## Memory Work')
    expect(document.markdown).not.toContain('这是正文。')
    expect(document.markdown).not.toContain('![配图](https://article-images.zsxq.com/demo.png)')
  })

  it('cleans collapsed markdown markers from article preview text before export', () => {
    const document = buildMarkdownDocument(
      {
        topic_id: '82811424118528812',
        type: 'talk',
        title: '求个程序员！',
        create_time: '2026-03-27T14:29:53.447+0800',
        talk: {
          owner: { name: '小七姐' },
          text: '###Agent引擎开发者：HerEngin##我们在做什么Her是一个PersonalAgent产品——带人格、记忆和潜意识的AI搭档，不是聊天套壳。* 我们要做的：自研 Agent',
          article: {
            article_url: 'https://articles.zsxq.com/id_hcmwvh5c7b2g.html',
            inline_article_url: 'https://articles.zsxq.com/inline_form/id_hcmwvh5c7b2g.html',
            markdown: '## Agent 引擎开发者 · HerEngin\n\n正文',
          },
        },
      },
      { topicId: '82811424118528812' },
      '48884222841448',
    )

    expect(document.bodyMarkdown).not.toContain('###Agent')
    expect(document.bodyMarkdown).not.toContain('##我们在做什么')
    expect(document.excerpt).not.toContain('###')
    expect(document.excerpt).toContain('Agent引擎开发者')
  })

  it('preserves line breaks inside article preview summaries instead of collapsing them into one paragraph', () => {
    const document = buildMarkdownDocument(
      {
        topic_id: '45811514151842528',
        type: 'talk',
        title: '贾维斯和 her',
        create_time: '2026-02-19T15:49:33.285+0800',
        talk: {
          owner: { name: '小七姐' },
          text: [
            'Memory Work：让 AI 记住你是谁',
            'Anthropic: "Intelligenceisnotthebottleneck,contextis."',
            '你的 AI 不需要更聪明，它需要记住关于你的一切。',
            '—— 刚在星球发布了开源项目，没来得及写详细的说明，这篇是对它的补充说明。',
          ].join('\n'),
          article: {
            article_url: 'https://articles.zsxq.com/id_ai8zww0zjz8t.html',
          },
        },
      },
      { topicId: '45811514151842528' },
      '48884222841448',
    )

    expect(document.bodyMarkdown).toContain('Memory Work：让 AI 记住你是谁\nAnthropic')
    expect(document.bodyMarkdown).toContain('你的 AI 不需要更聪明')
    expect(document.bodyMarkdown).toContain('[查看原文](https://articles.zsxq.com/id_ai8zww0zjz8t.html)')
  })

  it('renders topic file attachments as document links', () => {
    const document = buildMarkdownDocument(
      {
        topic_id: '1525185415122552',
        type: 'talk',
        title: 'Attachment topic',
        create_time: '2025-01-14T17:44:50.805+0800',
        talk: {
          owner: { name: 'Author' },
          text: 'Body with attachment',
          files: [
            {
              file_id: '218814882114411',
              name: 'Guide.pdf',
              url: './attachments/1525185415122552/Guide.pdf',
            },
          ],
        },
      },
      { topicId: '1525185415122552' },
      '48884222841448',
    )

    expect(document.bodyMarkdown).toContain('## 附件')
    expect(document.bodyMarkdown).toContain('[Guide.pdf](./attachments/1525185415122552/Guide.pdf)')
  })

  it('normalizes escaped line breaks, removes duplicate paragraphs, and drops lone dash blocks', () => {
    const document = buildMarkdownDocument(
      {
        topic_id: '411548454882828',
        type: 'talk',
        title: '体系化的提示词学习地图',
        create_time: '2023-09-24T21:14:06.618+0800',
        talk: {
          owner: { name: '小七姐' },
          text: [
            '点击链接访问（免费知识地图）',
            'https://gitmind.cn/app/docs/m3h1hqj7',
            '基本框架截图如下：&lt;br /&gt;基于这份地图的学习路径，有任何学习问题欢迎在星球提问&lt;br /&gt;每个目录可以再展开。',
            '',
            '点击链接访问（免费知识地图）',
            'https://gitmind.cn/app/docs/m3h1hqj7',
            '基本框架截图如下：&lt;br /&gt;基于这份地图的学习路径，有任何学习问题欢迎在星球提问&lt;br /&gt;每个目录可以再展开。',
            '',
            '-',
          ].join('\n'),
        },
      },
      { topicId: '411548454882828' },
      '48884222841448',
    )

    expect(document.bodyMarkdown).toContain('基本框架截图如下：\n基于这份地图的学习路径，有任何学习问题欢迎在星球提问\n每个目录可以再展开。')
    expect(document.bodyMarkdown).not.toContain('&lt;br /&gt;')
    expect(document.bodyMarkdown).not.toContain('\n-\n')
    expect(document.bodyMarkdown.match(/点击链接访问（免费知识地图）/g)?.length).toBe(1)
  })

  it('creates an index with success links and failure reasons', () => {
    const markdown = buildIndexMarkdown('888', [
      {
        topicId: '1',
        status: 'success',
        title: 'Saved Topic',
        filePath: 'E:/out/888/20260310_success_1.md',
      },
      {
        topicId: '2',
        status: 'failed',
        reason: '401',
      },
    ])

    expect(markdown).toContain('[Saved Topic](./20260310_success_1.md)')
    expect(markdown).toContain('2: 401')
  })

  it('sanitizes file names for Windows paths', () => {
    expect(sanitizeFileSegment('A/B:C*D?')).toBe('A_B_C_D_')
  })

  it('drops trailing display ellipsis from markdown file names', () => {
    const document = buildMarkdownDocument(
      {
        topic_id: '999',
        title: '这是一个很长的标题...',
        create_time: '2026-03-10T12:00:00.000Z',
        talk: {
          text: '正文',
          owner: { name: '作者' },
        },
      },
      { topicId: '999' },
      '888',
    )

    expect(document.fileName).toBe('20260310_这是一个很长的标题.md')
  })
})
