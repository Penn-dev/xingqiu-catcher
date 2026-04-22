import { describe, expect, it, vi } from 'vitest'

import { createZsxqClient, ZsxqClientError } from '../server/services/zsxq-client.js'
import type { RuntimeConfig } from '../server/config.js'

const config: RuntimeConfig = {
  port: 8787,
  outputDir: 'E:/tmp/output',
  zsxq: {
    accessToken: 'token',
    sessionId: 'session',
    groupId: 'group',
    apiBaseUrl: 'https://api.zsxq.com/v2',
    requestDelayMs: 0,
    concurrency: 1,
  },
}

describe('createZsxqClient', () => {
  it('retries after 429 and returns the topic payload', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ message: 'slow down' }), {
          status: 429,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            resp_data: {
              topic: {
                topic_id: '123456',
                title: 'Topic title',
              },
            },
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      )

    const client = createZsxqClient(config, fetchMock)
    const topic = await client.fetchTopicDetail({ topicId: '123456' })

    expect(topic.title).toBe('Topic title')
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('throws a helpful auth error after all signature attempts fail', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ message: 'forbidden' }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    const client = createZsxqClient(config, fetchMock)

    await expect(client.fetchTopicDetail({ topicId: '123456' })).rejects.toBeInstanceOf(ZsxqClientError)
    await expect(client.fetchTopicDetail({ topicId: '123456' })).rejects.toThrow('Authentication failed')
  })

  it('rejects responses that do not contain resp_data.topic', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async () =>
      new Response(JSON.stringify({ resp_data: {} }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    )

    const client = createZsxqClient(config, fetchMock)

    await expect(client.fetchTopicDetail({ topicId: '123456' })).rejects.toThrow(
      'ZSXQ response did not contain resp_data.topic.',
    )
  })

  it('extracts a single article body and keeps images without alt text', async () => {
    const html = `
      <html>
        <body>
          <div class="content ql-editor">
            <p>第一段</p>
            <p><br></p>
            <p><a href="https://example.com/doc">https://example.com/doc</a></p>
            <p><img src="https://article-images.zsxq.com/demo.png"></p>
          </div>
          <div class="milkdown-preview">
            <p>第一段</p>
            <p><br></p>
            <p><a href="https://example.com/doc">https://example.com/doc</a></p>
            <p><img src="https://article-images.zsxq.com/demo.png"></p>
          </div>
        </body>
      </html>
    `

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(html, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }),
    )

    const client = createZsxqClient(config, fetchMock)
    const markdown = await client.fetchInlineArticleMarkdown('https://articles.zsxq.com/inline_form/id_demo.html')

    expect(markdown).toContain('第一段')
    expect(markdown.match(/第一段/g)?.length).toBe(1)
    expect(markdown).toContain('[https://example.com/doc](https://example.com/doc)')
    expect(markdown).toContain('![Image](https://article-images.zsxq.com/demo.png)')
  })

  it('extracts full nested article content instead of stopping at the first closing div', async () => {
    const html = `
      <html>
        <body>
          <div class="content ql-editor">
            <div class="milkdown-editor">
              <div class="milkdown">
                <div class="ProseMirror prose">
                  <h2>背景：</h2>
                  <p>第一段</p>
                  <div>
                    <p>第二段</p>
                  </div>
                  <p>第三段</p>
                  <ul>
                    <div><li><div><p>列表一</p></div></li></div>
                    <div><li><div><p>列表二</p></div></li></div>
                  </ul>
                </div>
              </div>
            </div>
          </div>
        </body>
      </html>
    `

    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(html, {
        status: 200,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
      }),
    )

    const client = createZsxqClient(config, fetchMock)
    const markdown = await client.fetchInlineArticleMarkdown('https://articles.zsxq.com/id_nested.html')

    expect(markdown).toContain('## 背景：')
    expect(markdown).toContain('第一段')
    expect(markdown).toContain('第二段')
    expect(markdown).toContain('第三段')
    expect(markdown).toContain('- 列表一')
    expect(markdown).toContain('- 列表二')
  })

  it('prefers topic_uid over topic_id when building imported topics from list responses', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          resp_data: {
            topics: [
              {
                topic_id: 82811424118528820,
                topic_uid: '82811424118528812',
                title: '求个程序员！',
                create_time: '2026-03-27T14:29:53.447+0800',
              },
            ],
          },
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    )

    const client = createZsxqClient(config, fetchMock)
    const topics = await client.fetchTopicsFromListUrl('https://api.zsxq.com/v2/groups/group/topics?scope=all&count=20')

    expect(topics).toHaveLength(1)
    expect(topics[0]?.topicId).toBe('82811424118528812')
  })

  it('retries transient 1059 errors while loading topic lists', async () => {
    const fetchMock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            succeeded: false,
            code: 1059,
            info: '',
            resp_data: {},
            error: '内部错误',
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            resp_data: {
              topics: [
                {
                  topic_uid: '2421112121',
                  title: '重试成功',
                  create_time: '2026-04-15T12:00:00.000+0800',
                },
              ],
            },
          }),
          {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          },
        ),
      )

    const client = createZsxqClient(config, fetchMock)
    const topics = await client.fetchTopicsFromListUrl('https://api.zsxq.com/v2/groups/group/topics?scope=all&count=20')

    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(topics).toHaveLength(1)
    expect(topics[0]?.topicId).toBe('2421112121')
  })

  it('fetches a signed download url for topic file attachments', async () => {
    const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(
        JSON.stringify({
          resp_data: {
            download_url: 'https://files.zsxq.com/demo.pdf?token=redacted',
          },
        }),
        {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        },
      ),
    )

    const client = createZsxqClient(config, fetchMock)
    const downloadUrl = await client.fetchFileDownloadUrl('218814882114411')

    expect(downloadUrl).toBe('https://files.zsxq.com/demo.pdf?token=redacted')
    expect(fetchMock).toHaveBeenCalledWith(
      'https://api.zsxq.com/v2/files/218814882114411/download_url',
      expect.objectContaining({
        headers: expect.objectContaining({
          Accept: 'application/json, text/plain, */*',
        }),
      }),
    )
  })
})
