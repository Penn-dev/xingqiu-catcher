import path from 'node:path'

import type { DownloadResult, GroupSiteExport, GroupSiteMetadata, SearchIndexEntry } from '../../shared/contracts.js'
import type { RenderablePost } from './markdown-writer.js'

export type BuiltHtmlDocument = {
  fileName: string
  relativePath: string
  html: string
}

type OutlineHeading = {
  id: string
  level: 2 | 3
  text: string
}

type LocalizedArticlePageInput = {
  fileName: string
  relativePath: string
  title: string
  markdown: string
  sourceUrl: string
  parentTitle: string
  parentHref: string
}

export function buildPostHtmlDocument(post: RenderablePost, siteInput?: GroupSiteMetadata | string): BuiltHtmlDocument {
  const site = normalizeSiteMetadata(siteInput)
  const fileName = `${post.publishDate}_${post.topicId}.html`
  const relativePath = path.posix.join(site.groupId, 'posts', fileName)
  const renderedMarkdown = post.htmlBodyMarkdown ?? post.bodyMarkdown
  const headings = extractOutlineHeadings(renderedMarkdown)
  const readableTime = formatReadableTime(post.publishTime)
  const postBodyHtml = markdownToHtml(renderedMarkdown || '正文为空。', headings)
  const stylesheetHref = withCacheBuster('../assets/styles.css')

  const html = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(post.title)} - ${escapeHtml(site.groupName)}</title>
    <link rel="stylesheet" href="${escapeAttribute(stylesheetHref)}" />
  </head>
  <body class="reader-page">
    <header class="site-topbar">
      <div class="site-topbar__inner">
        <a class="site-brand" href="../index.html">
          <span class="site-brand__eyebrow">知识星球静态归档</span>
          <strong>${escapeHtml(site.groupName)}</strong>
        </a>
        <div class="site-topbar__actions">
          <a class="site-action" href="../../index.html">切换星球</a>
          <a class="site-action" href="../index.html">返回索引</a>
          <a class="site-action site-action--primary" href="${escapeAttribute(post.sourceUrl)}" target="_blank" rel="noreferrer">打开原帖</a>
        </div>
      </div>
    </header>
    <div class="reader-shell">
      <aside class="reader-sidebar">
        <section class="reader-panel reader-meta-card">
          <p class="reader-kicker">帖子信息</p>
          <h1>${escapeHtml(post.title)}</h1>
          <dl>
            <div><dt>星球</dt><dd>${escapeHtml(site.groupName)}</dd></div>
            <div><dt>作者</dt><dd>${escapeHtml(post.author)}</dd></div>
            <div><dt>发布时间</dt><dd>${escapeHtml(readableTime)}</dd></div>
            <div><dt>类型</dt><dd>${escapeHtml(formatTopicTypeLabel(post.topicType))}</dd></div>
            <div><dt>Topic ID</dt><dd>${escapeHtml(post.topicId)}</dd></div>
          </dl>
        </section>
        ${renderOutline(headings)}
      </aside>
      <main class="reader-main">
        <section class="reader-panel reader-hero">
          <p class="reader-kicker">星球阅读页</p>
          <h1>${escapeHtml(post.title)}</h1>
          <p class="article-subtitle">${escapeHtml(post.author)} - ${escapeHtml(readableTime)}</p>
          ${post.excerpt ? `<p class="article-lead">${escapeHtml(post.excerpt)}</p>` : ''}
        </section>
        <article class="reader-panel article-body">${postBodyHtml}</article>
      </main>
    </div>
    ${buildLocalFileFallbackScript()}
  </body>
</html>`

  return { fileName, relativePath, html }
}
export function buildLocalizedArticleHtmlDocument(
  article: LocalizedArticlePageInput,
  siteInput?: GroupSiteMetadata | string,
): BuiltHtmlDocument {
  const site = normalizeSiteMetadata(siteInput)
  const articleBodyMarkdown = stripLeadingHeading(article.markdown, article.title)
  const headings = extractOutlineHeadings(articleBodyMarkdown)
  const articleBodyHtml = markdownToHtml(articleBodyMarkdown || '正文为空。', headings)
  const stylesheetHref = withCacheBuster('../../assets/styles.css')

  const html = `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(article.title)} - ${escapeHtml(site.groupName)}</title>
    <link rel="stylesheet" href="${escapeAttribute(stylesheetHref)}" />
  </head>
  <body class="reader-page linked-article-page">
    <header class="site-topbar">
      <div class="site-topbar__inner">
        <a class="site-brand" href="../../index.html">
          <span class="site-brand__eyebrow">知识星球静态归档</span>
          <strong>${escapeHtml(site.groupName)}</strong>
        </a>
        <div class="site-topbar__actions">
          <a class="site-action" href="../../../index.html">切换星球</a>
          <a class="site-action" href="${escapeAttribute(article.parentHref)}">返回原帖</a>
          <a class="site-action site-action--primary" href="${escapeAttribute(article.sourceUrl)}" target="_blank" rel="noreferrer">打开原文</a>
        </div>
      </div>
    </header>
    <main class="linked-article-shell">
      <section class="reader-panel linked-article-hero">
        <p class="reader-kicker">站内引用文章</p>
        <h1>${escapeHtml(article.title)}</h1>
        <p class="article-subtitle">来源文章已本地化保存，可以从这里继续阅读。</p>
        <p class="linked-article-parent">原帖：<a href="${escapeAttribute(article.parentHref)}">${escapeHtml(article.parentTitle)}</a></p>
      </section>
      <article class="reader-panel article-body">${articleBodyHtml}</article>
    </main>
    ${buildLocalFileFallbackScript()}
  </body>
</html>`

  return {
    fileName: article.fileName,
    relativePath: article.relativePath,
    html,
  }
}
export function buildIndexHtml(
  siteInput: GroupSiteMetadata | string,
  results: DownloadResult[],
  searchIndexInput?: SearchIndexEntry[],
): string {
  const site = normalizeSiteMetadata(siteInput)
  const successRows = results
    .filter((result) => result.status === 'success' && result.htmlFilePath)
    .sort((a, b) => (b.publishTime ?? '').localeCompare(a.publishTime ?? ''))
  const failedRows = results.filter((result) => result.status === 'failed')
  const searchIndex = searchIndexInput ?? successRows.map((row) => toSearchEntry(row))
  const cards = searchIndex.map((entry) => renderIndexCard(entry)).join('\n')
  const stylesheetHref = withCacheBuster('./assets/styles.css')

  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${escapeHtml(site.groupName)} - 知识星球静态归档</title>
    <link rel="stylesheet" href="${escapeAttribute(stylesheetHref)}" />
  </head>
  <body class="index-page">
    <div class="index-shell">
      <header class="index-masthead reader-panel">
        <div class="index-masthead__brand">
          <p class="reader-kicker">知识星球静态归档</p>
          <h1>${escapeHtml(site.groupName)}</h1>
        </div>
        <dl class="index-masthead__stats">
          <div><dt>总帖数</dt><dd>${results.length}</dd></div>
          <div><dt>成功导出</dt><dd>${successRows.length}</dd></div>
          <div><dt>失败</dt><dd>${failedRows.length}</dd></div>
          <div><dt>导出时间</dt><dd>${escapeHtml(formatReadableTime(new Date().toISOString()))}</dd></div>
        </dl>
        <div class="index-masthead__actions">
          <a class="site-action" href="../index.html">切换星球</a>
          <a class="site-action" href="#index-search">筛选帖子</a>
        </div>
      </header>

      <section class="reader-panel index-controls">
        <div class="index-controls__header">
          <p class="reader-kicker">搜索内容</p>
          <p id="results-summary" class="results-summary">显示 ${searchIndex.length} / ${searchIndex.length} 篇帖子</p>
        </div>
        <div class="index-search-toolbar index-search-toolbar--posts">
          <label class="search-box" for="index-search">
            <input id="index-search" type="search" placeholder="搜索标题、作者、摘要" />
          </label>
          <label class="search-select search-select--compact">
            <select id="sort-order">
              <option value="latest">最新优先</option>
              <option value="oldest">最早优先</option>
              <option value="title">标题排序</option>
            </select>
          </label>
          <label class="search-select search-select--compact">
            <select id="filter-year"><option value="">全部年份</option></select>
          </label>
          <label class="search-select search-select--compact">
            <select id="filter-type"><option value="">全部类型</option></select>
          </label>
        </div>
      </section>

      <main class="index-sections">
        <section class="index-year-section">
          <div id="results-grid" class="index-grid">${cards}</div>
          <div id="empty-state" class="reader-panel empty-state" hidden>
            <p class="reader-kicker">暂无结果</p>
            <h2>没有匹配到帖子</h2>
            <p>换一个关键词，或者清空筛选条件再试试。</p>
          </div>
        </section>
      </main>

      ${renderFailedSection(failedRows)}
    </div>
    <script>
      window.__ZSXQ_SEARCH_INDEX__ = ${serializeForInlineScript(searchIndex)};
      ${buildIndexEnhancementScript()}
    </script>
  </body>
</html>`
}

export function buildLibraryHomeHtml(groups: GroupSiteExport[]): string {
  const totalPosts = groups.reduce((sum, group) => sum + group.total, 0)
  const successful = groups.reduce((sum, group) => sum + group.successful, 0)
  const cards = groups.map((group) => renderGroupCard(group)).join('\n')
  const stylesheetHref = withCacheBuster('./assets/styles.css')

  return `<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>知识星球总览</title>
    <link rel="stylesheet" href="${escapeAttribute(stylesheetHref)}" />
  </head>
  <body class="library-page">
    <div class="index-shell">
      <header class="index-masthead reader-panel">
        <div class="index-masthead__brand">
          <p class="reader-kicker">知识星球总览</p>
          <h1>我的星球库</h1>
        </div>
        <dl class="index-masthead__stats">
          <div><dt>星球数</dt><dd>${groups.length}</dd></div>
          <div><dt>总帖数</dt><dd>${totalPosts}</dd></div>
          <div><dt>成功导出</dt><dd>${successful}</dd></div>
          <div><dt>最新导出</dt><dd>${escapeHtml(groups[0] ? formatReadableTime(groups[0].exportedAt) : '未知时间')}</dd></div>
        </dl>
        <div class="index-masthead__actions">
          <label class="search-select search-select--masthead">
            <span id="group-results-summary" class="search-label search-label--summary">显示 ${groups.length} / ${groups.length} 个星球</span>
            <select id="group-sort">
              <option value="latest">最新导出</option>
              <option value="name">按名称</option>
              <option value="posts">按帖数</option>
            </select>
          </label>
        </div>
      </header>

      <section class="reader-panel index-controls">
        <div class="index-search-row index-search-row--library">
          <label class="search-box" for="group-search">
            <span class="search-label">搜索星球</span>
            <input id="group-search" type="search" placeholder="搜索星球名称、简介、ID" />
          </label>
        </div>
      </section>

      <main class="index-sections">
        <section class="index-year-section">
          <div id="group-grid" class="group-grid">
            ${cards}
          </div>
          <div id="group-empty-state" class="reader-panel empty-state" hidden>
            <p class="reader-kicker">暂无结果</p>
            <h2>没有匹配到星球</h2>
            <p>换一个关键词，或者清空搜索条件再试试。</p>
          </div>
        </section>
      </main>
    </div>
    <script>
      window.__ZSXQ_GROUP_INDEX__ = ${serializeForInlineScript(groups)};
      ${buildLibraryHomeEnhancementScript()}
    </script>
  </body>
</html>`
}

export const siteStyles = `:root {
  --bg: #f3f1e9;
  --panel: rgba(255, 252, 246, 0.94);
  --line: rgba(28, 45, 36, 0.12);
  --text: #1a2a22;
  --muted: #6f766e;
  --accent: #0f8f67;
  --accent-soft: rgba(15, 143, 103, 0.1);
  --shadow: 0 18px 60px rgba(48, 44, 31, 0.08);
  --radius-xl: 32px;
  --radius-lg: 24px;
  --ui-font: "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif;
  --reading-font: var(--ui-font);
}
* { box-sizing: border-box; }
html { scroll-behavior: smooth; }
html, body { margin: 0; padding: 0; min-height: 100%; background: linear-gradient(180deg, #f6f3ec 0%, #f2eee5 100%); color: var(--text); font-family: var(--ui-font); }
body { line-height: 1.6; }
a { color: var(--accent); }
img { display: block; max-width: 100%; border-radius: 20px; }
figure { margin: 1.6rem 0; }
.reader-kicker { margin: 0 0 0.7rem; font-size: 0.78rem; letter-spacing: 0.16em; text-transform: uppercase; color: #8f7a57; }
.index-shell, .reader-shell, .site-topbar__inner { width: min(1280px, calc(100% - 32px)); margin: 0 auto; }
.index-shell { padding: 28px 0 56px; }
.site-topbar { position: sticky; top: 0; z-index: 20; backdrop-filter: blur(18px); background: rgba(243, 241, 233, 0.8); border-bottom: 1px solid rgba(28, 45, 36, 0.06); }
.site-topbar__inner { padding: 14px 0; display: flex; align-items: center; justify-content: space-between; gap: 16px; }
.site-brand { color: inherit; text-decoration: none; display: flex; flex-direction: column; gap: 2px; }
.site-brand__eyebrow { font-size: 0.75rem; text-transform: uppercase; letter-spacing: 0.14em; color: var(--muted); }
.site-topbar__actions { display: flex; align-items: center; gap: 10px; }
.site-action, .year-pill { border: 1px solid var(--line); background: rgba(255,255,255,0.8); color: var(--text); text-decoration: none; border-radius: 999px; display: inline-flex; align-items: center; justify-content: center; gap: 8px; font-weight: 600; padding: 10px 16px; cursor: pointer; }
.site-action--primary, .year-pill.is-active { background: var(--accent); border-color: var(--accent); color: white; }
.reader-panel { border: 1px solid var(--line); background: var(--panel); box-shadow: var(--shadow); border-radius: var(--radius-lg); }
.index-masthead { display: grid; grid-template-columns: 240px minmax(0, 1fr) auto; gap: 16px; align-items: center; padding: 22px 24px; }
.index-masthead h1, .reader-hero h1, .reader-panel h1, .index-year-heading h2, .empty-state h2, .failed-section h2 { font-family: var(--reading-font); }
.index-masthead__brand { min-width: 0; }
.index-masthead__brand h1 { margin: 0; font-size: clamp(1.45rem, 2vw, 2.15rem); line-height: 1.08; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.index-page .index-masthead__brand h1 { font-size: clamp(1.08rem, 1.2vw, 1.3rem); letter-spacing: -0.01em; }
.index-masthead__stats { display: grid; grid-template-columns: repeat(4, minmax(120px, 1fr)); gap: 10px; margin: 0; }
.index-masthead__stats div { min-height: 92px; border: 1px solid rgba(15, 143, 103, 0.08); border-radius: 18px; background: rgba(255,255,255,0.72); padding: 12px 14px; display: flex; flex-direction: column; justify-content: center; }
.index-masthead__stats dt { color: var(--muted); font-size: 0.8rem; margin-bottom: 7px; }
.index-masthead__stats dd { margin: 0; font-size: 1.06rem; font-weight: 700; white-space: nowrap; }
.index-masthead__actions { display: flex; align-items: center; gap: 10px; }
.index-controls { margin-top: 14px; padding: 20px; }
.index-controls__header { display: flex; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 12px; }
.index-controls__header .reader-kicker { margin-bottom: 0; }
.index-search-row, .index-filter-row, .index-search-toolbar { display: grid; gap: 14px; }
.index-search-row { grid-template-columns: minmax(0, 1fr) 220px; }
.library-page .index-search-row { grid-template-columns: minmax(0, 1fr); align-items: end; }
.index-filter-row { grid-template-columns: repeat(3, minmax(0, 1fr)) auto; margin-top: 14px; align-items: end; }
.index-search-toolbar--posts { grid-template-columns: minmax(320px, 1.55fr) 170px 150px 150px; align-items: end; }
.search-box, .search-select { display: grid; gap: 8px; }
.search-select--masthead { min-width: 180px; }
.search-select--compact { min-width: 0; }
.search-label--summary { white-space: nowrap; }
.search-label { color: var(--muted); font-size: 0.82rem; font-weight: 600; }
.search-box input, .search-select select { width: 100%; border: 1px solid var(--line); background: rgba(255,255,255,0.92); color: var(--text); border-radius: 16px; padding: 14px 16px; font: inherit; }
.year-nav { display: flex; flex-wrap: wrap; gap: 10px; }
.results-summary { margin: 0 2px 0 auto; color: var(--muted); text-align: right; white-space: nowrap; }
.index-sections { display: grid; gap: 24px; margin-top: 24px; }
.index-year-heading { display: flex; align-items: end; justify-content: space-between; gap: 16px; margin: 16px 2px 14px; }
.index-year-heading h2 { margin: 0; font-size: 2rem; }
.index-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 16px; grid-auto-rows: 1fr; }
.group-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(360px, 1fr)); gap: 18px; }
.group-card { display: flex; flex-direction: column; gap: 14px; padding: 24px; border: 1px solid var(--line); box-shadow: var(--shadow); border-radius: var(--radius-lg); background: linear-gradient(180deg, rgba(255,255,255,0.84), rgba(255,252,246,0.96)); color: inherit; text-decoration: none; transition: transform 160ms ease, box-shadow 160ms ease, border-color 160ms ease, background 160ms ease; min-height: 220px; }
.group-card:hover, .group-card:focus-visible { transform: translateY(-2px); border-color: rgba(15, 143, 103, 0.18); box-shadow: 0 24px 72px rgba(48, 44, 31, 0.12); background: rgba(255, 255, 255, 0.72); }
.group-card__meta, .group-card__description { color: var(--muted); }
.group-card__meta { margin: 0; font-size: 0.92rem; }
.group-card__heading { display: flex; flex-direction: column; gap: 12px; min-width: 0; }
.group-card__heading-main { min-width: 0; }
.group-card h2 { margin: 0; font-family: var(--reading-font); font-size: 1.32rem; line-height: 1.28; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.group-card__description { margin: 12px 0 0; line-height: 1.75; max-width: 56ch; display: -webkit-box; -webkit-line-clamp: 4; -webkit-box-orient: vertical; overflow: hidden; }
.group-card__stats { display: grid; grid-template-columns: repeat(3, minmax(84px, 1fr)); gap: 8px; width: min(100%, 320px); margin: 2px 0 0; }
.group-card__stats div { border: 1px solid rgba(15, 143, 103, 0.08); border-radius: 12px; background: rgba(255,255,255,0.72); padding: 8px 10px; min-width: 0; display: grid; align-items: center; justify-items: center; text-align: center; }
.group-card__stats dt { color: var(--muted); font-size: 0.74rem; margin-bottom: 3px; text-align: center; }
.group-card__stats dd { margin: 0; font-size: 1rem; font-weight: 700; text-align: center; }
.post-card { height: 100%; border: 1px solid var(--line); box-shadow: var(--shadow); border-radius: var(--radius-lg); background: linear-gradient(180deg, rgba(255,255,255,0.84), rgba(255,252,246,0.96)); }
.post-card__link { height: 100%; display: flex; flex-direction: column; padding: 22px; color: inherit; text-decoration: none; border-radius: inherit; }
.post-card__link:hover { background: rgba(255, 255, 255, 0.22); }
.post-card__meta, .post-card__author, .post-card__excerpt { color: var(--muted); }
.post-card__meta { margin: 0; font-size: 0.92rem; }
.post-card__header { display: flex; align-items: flex-start; gap: 10px; margin: 12px 0 10px; }
.post-card__type { display: inline-flex; flex: 0 0 auto; margin-top: 0; padding: 4px 10px; border-radius: 999px; background: var(--accent-soft); color: var(--accent); font-size: 0.78rem; font-weight: 700; }
.post-card h2 { margin: 0; font-family: var(--reading-font); font-size: 1.38rem; line-height: 1.24; min-width: 0; flex: 1 1 auto; }
.post-card h2 { display: -webkit-box; -webkit-line-clamp: 1; -webkit-box-orient: vertical; overflow: hidden; }
.post-card__author { margin: 0; font-weight: 600; }
.post-card__excerpt { margin: 14px 0 0; flex: 1 1 auto; line-height: 1.9; display: -webkit-box; -webkit-line-clamp: 5; -webkit-box-orient: vertical; overflow: hidden; }
.empty-state, .failed-section { margin-top: 16px; padding: 24px; }
.failed-section ul { margin: 18px 0 0; padding: 0; list-style: none; display: grid; gap: 12px; }
.failed-section li { padding: 14px 16px; border-radius: 16px; background: rgba(255,255,255,0.72); border: 1px solid rgba(211,154,82,0.18); display: grid; gap: 6px; }
.reader-shell { padding: 24px 0 56px; display: grid; grid-template-columns: 320px minmax(0, 1fr); gap: 24px; align-items: start; }
.reader-sidebar { position: sticky; top: 88px; align-self: start; display: grid; gap: 16px; width: 320px; min-width: 320px; max-width: 320px; }
.reader-panel { padding: 22px; }
.reader-meta-card h1 { margin: 0 0 18px; font-size: 1.5rem; line-height: 1.2; }
.reader-meta-card dl { display: grid; gap: 14px; margin: 0; }
.reader-meta-card dt { color: var(--muted); font-size: 0.78rem; text-transform: uppercase; letter-spacing: 0.12em; }
.reader-meta-card dd { margin: 6px 0 0; line-height: 1.65; font-size: 0.98rem; }
.reader-section-label { margin: 0 0 12px; font-size: 0.82rem; text-transform: uppercase; letter-spacing: 0.12em; color: #8f7a57; }
.reader-outline ol { margin: 0; padding: 0; list-style: none; display: grid; gap: 10px; }
.outline-item--3 { padding-left: 14px; }
.outline-item a { text-decoration: none; color: var(--muted); }
.reader-outline--empty p:last-child { margin: 0; color: var(--muted); }
.reader-main { min-width: 0; display: grid; gap: 18px; }
.reader-hero { padding: 30px 34px; }
.reader-hero h1 { margin: 0; font-size: clamp(1.72rem, 2.4vw, 2.5rem); line-height: 1.12; letter-spacing: -0.02em; }
.article-subtitle { margin: 16px 0 0; color: var(--muted); }
.article-lead { margin: 16px 0 0; font-size: 0.98rem; line-height: 1.85; color: #435249; }
.article-body { padding: 34px; font-family: var(--reading-font); font-size: 1rem; line-height: 1.92; }
.article-body > :first-child { margin-top: 0; }
.article-body h1, .article-body h2, .article-body h3 { scroll-margin-top: 110px; line-height: 1.28; }
.article-body h1 { margin: 2rem 0 0.95rem; font-size: 1.52rem; }
.article-body h2 { margin: 2rem 0 0.85rem; font-size: 1.28rem; }
.article-body h3 { margin: 1.6rem 0 0.75rem; font-size: 1.08rem; }
.article-body p, .article-body ul, .article-body ol, .article-body blockquote { margin: 1rem 0; }
.article-body ul, .article-body ol { padding-left: 1.45rem; }
.article-body blockquote { padding: 1rem 1.1rem; background: rgba(15,143,103,0.08); border-left: 4px solid rgba(15,143,103,0.35); border-radius: 16px; }
.article-body hr { border: none; border-top: 1px solid var(--line); margin: 2rem 0; }
.article-body a { text-decoration-thickness: 0.08em; text-underline-offset: 0.18em; }
.article-body figure { overflow: hidden; border: 1px solid rgba(28,45,36,0.08); background: rgba(255,255,255,0.8); padding: 10px; }
.article-linked-block { margin: 1.5rem 0 0; padding: 1.2rem 1.2rem 0; border: 1px solid rgba(15, 143, 103, 0.12); border-radius: 20px; background: rgba(255,255,255,0.68); }
.article-linked-block__eyebrow { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 0 0 0.9rem; color: var(--muted); font-size: 0.82rem; font-weight: 600; }
.article-linked-block__eyebrow span:last-child { color: var(--accent); }
.reader-shell { grid-template-columns: 320px minmax(0, 1fr); }
.reader-sidebar { width: 320px; min-width: 320px; max-width: 320px; }
.reader-meta-card h1 { font-size: 1.5rem; line-height: 1.2; }
.reader-hero h1 { font-size: clamp(1.72rem, 2.4vw, 2.5rem); line-height: 1.12; }
.article-body h1 { font-size: 1.52rem; }
.article-body h2 { font-size: 1.28rem; }
.article-body h3 { font-size: 1.08rem; }
.linked-article-shell { width: min(920px, calc(100% - 32px)); margin: 0 auto; padding: 24px 0 56px; display: grid; gap: 18px; }
.linked-article-hero h1 { margin: 0; font-size: clamp(1.72rem, 2.2vw, 2.3rem); line-height: 1.14; }
.linked-article-parent { margin: 14px 0 0; color: var(--muted); }
@media (max-width: 1080px) {
  .index-masthead, .index-search-row, .index-filter-row, .reader-shell { grid-template-columns: 1fr; }
  .index-search-toolbar--posts { grid-template-columns: 1fr 1fr; }
  .index-masthead__stats { grid-template-columns: repeat(2, minmax(120px, 1fr)); }
  .index-masthead__actions { justify-content: flex-start; }
  .index-controls__header { flex-direction: column; align-items: flex-start; }
  .results-summary { margin-left: 0; text-align: left; }
  .group-card__stats { grid-template-columns: repeat(3, minmax(84px, 1fr)); width: 100%; }
  .reader-sidebar { position: static; order: 2; }
}
@media (max-width: 720px) {
  .index-shell, .reader-shell, .site-topbar__inner { width: min(100% - 20px, 100%); }
  .site-topbar__inner { padding: 12px 0; flex-direction: column; align-items: stretch; }
  .site-topbar__actions { justify-content: space-between; }
  .index-masthead, .index-controls, .reader-panel, .article-body, .post-card, .failed-section, .empty-state { padding: 22px; }
  .index-masthead__stats, .index-grid, .group-grid, .group-card__stats { grid-template-columns: 1fr; }
  .index-masthead__actions { width: 100%; justify-content: space-between; }
  .library-page .index-search-row { grid-template-columns: 1fr; }
  .index-search-toolbar--posts { grid-template-columns: 1fr; }
}`

function markdownToHtml(markdown: string, headings: OutlineHeading[]): string {
  const lines = markdown.replace(/\r/g, '').split('\n')
  const blocks: string[] = []
  let paragraphBuffer: string[] = []
  let listItems: string[] = []
  let headingIndex = 0
  let linkedArticleAnchor: string | null = null
  let linkedArticleBlockOpen = false

  function ensureLinkedArticleBlockOpen() {
    if (!linkedArticleAnchor || linkedArticleBlockOpen) {
      return
    }

    blocks.push(
      `<section id="${escapeAttribute(linkedArticleAnchor)}" class="article-linked-block"><div class="article-linked-block__eyebrow"><span>站内引用文章</span><span>本地化</span></div>`,
    )
    linkedArticleBlockOpen = true
  }

  function closeLinkedArticleBlock() {
    if (!linkedArticleBlockOpen) {
      linkedArticleAnchor = null
      return
    }

    blocks.push('</section>')
    linkedArticleBlockOpen = false
    linkedArticleAnchor = null
  }

  function flushParagraph() {
    if (paragraphBuffer.length > 0) {
      ensureLinkedArticleBlockOpen()
      blocks.push(`<p>${renderParagraph(paragraphBuffer)}</p>`)
      paragraphBuffer = []
    }
  }

  function flushList() {
    if (listItems.length > 0) {
      ensureLinkedArticleBlockOpen()
      blocks.push(`<ul>${listItems.map((item) => `<li>${renderInline(item)}</li>`).join('')}</ul>`)
      listItems = []
    }
  }

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (!trimmed) {
      flushParagraph()
      flushList()
      continue
    }

    const anchorMatch = trimmed.match(/^<!--anchor:([a-z0-9_-]+)-->$/i)
    if (anchorMatch) {
      flushParagraph()
      flushList()
      closeLinkedArticleBlock()
      if (/^linked-article(?:-ref-\d+)?$/i.test(anchorMatch[1])) {
        linkedArticleAnchor = anchorMatch[1]
      } else {
        blocks.push(`<div id="${escapeAttribute(anchorMatch[1])}"></div>`)
      }
      continue
    }

    if (/^#{1,6}$/.test(trimmed)) {
      continue
    }

    const headingMatch = trimmed.match(/^(#{1,3})\s+(.*)$/)
    if (headingMatch) {
      flushParagraph()
      flushList()
      const level = Math.min(headingMatch[1].length, 3)
      const outlineHeading = level >= 2 ? headings[headingIndex++] : undefined
      const idAttribute = outlineHeading ? ` id="${escapeAttribute(outlineHeading.id)}"` : ''
      ensureLinkedArticleBlockOpen()
      blocks.push(`<h${level}${idAttribute}>${renderInline(headingMatch[2])}</h${level}>`)
      continue
    }

    if (trimmed === '---') {
      flushParagraph()
      flushList()
      ensureLinkedArticleBlockOpen()
      blocks.push('<hr />')
      continue
    }

    const imageMatch = trimmed.match(/^!\[(.*)\]\((.*)\)$/)
    if (imageMatch) {
      flushParagraph()
      flushList()
      ensureLinkedArticleBlockOpen()
      blocks.push(`<figure><img src="${escapeAttribute(imageMatch[2])}" alt="${escapeAttribute(imageMatch[1])}" /></figure>`)
      continue
    }

    const quoteMatch = trimmed.match(/^>\s?(.*)$/)
    if (quoteMatch) {
      flushParagraph()
      flushList()
      ensureLinkedArticleBlockOpen()
      blocks.push(`<blockquote>${renderInline(quoteMatch[1])}</blockquote>`)
      continue
    }

    const listMatch = trimmed.match(/^- (.*)$/)
    if (listMatch) {
      flushParagraph()
      listItems.push(listMatch[1])
      continue
    }

    flushList()
    paragraphBuffer.push(trimmed)
  }

  flushParagraph()
  flushList()
  closeLinkedArticleBlock()
  return blocks.join('\n')
}

function stripLeadingHeading(markdown: string, title: string): string {
  const lines = markdown.replace(/\r/g, '').split('\n')
  const firstMeaningfulIndex = lines.findIndex((line) => line.trim())
  if (firstMeaningfulIndex === -1) {
    return markdown.trim()
  }

  const firstLine = lines[firstMeaningfulIndex].trim()
  if (/^#{1,3}\s+/.test(firstLine) && firstLine.replace(/^#{1,3}\s+/, '').trim() === title.trim()) {
    lines.splice(firstMeaningfulIndex, 1)
    while (lines[firstMeaningfulIndex] && !lines[firstMeaningfulIndex].trim()) {
      lines.splice(firstMeaningfulIndex, 1)
    }
  }

  return lines.join('\n').trim()
}
function extractOutlineHeadings(markdown: string): OutlineHeading[] {
  const headings: OutlineHeading[] = []
  let count = 0
  for (const rawLine of markdown.replace(/\r/g, '').split('\n')) {
    const match = rawLine.trim().match(/^(#{2,3})\s+(.*)$/)
    if (!match) {
      continue
    }
    count += 1
    headings.push({ id: `section-${count}`, level: match[1].length as 2 | 3, text: match[2].trim() })
  }
  return headings
}

function renderOutline(headings: OutlineHeading[]): string {
  if (headings.length === 0) {
    return `<div class="reader-panel reader-outline reader-outline--empty"><p class="reader-section-label">内容目录</p><p>这篇帖子没有可提取的小节标题。</p></div>`
  }

  return `<nav class="reader-panel reader-outline">
    <p class="reader-section-label">内容目录</p>
    <ol>${headings
      .map((heading) => `<li class="outline-item outline-item--${heading.level}"><a href="#${escapeAttribute(heading.id)}">${escapeHtml(heading.text)}</a></li>`)
      .join('')}</ol>
  </nav>`
}

function renderIndexCard(entry: SearchIndexEntry): string {
  return `<article class="post-card" data-year="${escapeAttribute(entry.year)}" data-author="${escapeAttribute(entry.author)}" data-type="${escapeAttribute(entry.topicType)}">
    <a class="post-card__link" href="${escapeAttribute(entry.htmlPath)}">
      <p class="post-card__meta">${escapeHtml(formatReadableTime(entry.publishTime))}</p>
      <div class="post-card__header">
        <span class="post-card__type">${escapeHtml(formatTopicTypeLabel(entry.topicType))}</span>
        <h2>${escapeHtml(entry.title)}</h2>
      </div>
      <p class="post-card__author">${escapeHtml(entry.author)}</p>
      ${entry.excerpt ? `<p class="post-card__excerpt">${escapeHtml(entry.excerpt)}</p>` : ''}
    </a>
  </article>`
}

function renderYearPills(entries: SearchIndexEntry[]): string {
  return uniqueValues(entries.map((entry) => entry.year))
    .sort((a, b) => b.localeCompare(a))
    .map((year) => {
      const count = entries.filter((entry) => entry.year === year).length
      return `<button class="year-pill" type="button" data-year="${escapeAttribute(year)}">${escapeHtml(year)}<span>${count}</span></button>`
    })
    .join('')
}

function formatMetricCount(value: number | string | undefined): string {
  const numeric = Number(value ?? 0)
  if (!Number.isFinite(numeric)) return '0'
  if (numeric > 99999) return '99999+'
  return String(Math.max(0, Math.trunc(numeric)))
}

function renderGroupCard(group: GroupSiteExport): string {
  const total = formatMetricCount(group.total)
  const successful = formatMetricCount(group.successful)
  const failed = formatMetricCount(group.failed)

  return `<a class="group-card" href="./${escapeAttribute(group.groupId)}/index.html" data-group-id="${escapeAttribute(group.groupId)}" data-group-name="${escapeAttribute(group.groupName)}" data-exported-at="${escapeAttribute(group.exportedAt)}" data-total="${group.total}">
    <p class="group-card__meta">${escapeHtml(formatReadableTime(group.exportedAt))}</p>
    <div class="group-card__heading">
      <div class="group-card__heading-main">
        <h2>${escapeHtml(group.groupName)}</h2>
        <p class="group-card__description">${escapeHtml(group.groupDescription || '\u8fd9\u4e2a\u661f\u7403\u76ee\u524d\u8fd8\u6ca1\u6709\u586b\u5199\u7b80\u4ecb\uff0c\u4f46\u5df2\u7ecf\u53ef\u4ee5\u70b9\u51fb\u8fdb\u5165\u9605\u8bfb\u3002')}</p>
      </div>
      <dl class="group-card__stats">
        <div><dt>\u5e16\u5b50</dt><dd>${total}</dd></div>
        <div><dt>\u6210\u529f</dt><dd>${successful}</dd></div>
        <div><dt>\u5931\u8d25</dt><dd>${failed}</dd></div>
      </dl>
    </div>
  </a>`
}

function renderFailedSection(rows: DownloadResult[]): string {
  if (rows.length === 0) {
    return ''
  }

  return `<section class="reader-panel failed-section">
    <div class="failed-section__header">
      <p class="reader-kicker">异常记录</p>
      <h2>导出失败</h2>
    </div>
    <ul>${rows
      .map((row) => `<li><strong>${escapeHtml(row.topicId)}</strong><span>${escapeHtml(row.reason ?? 'Unknown error')}</span></li>`)
      .join('')}</ul>
  </section>`
}

function buildLibraryHomeEnhancementScript(): string {
  return `(function () {
  const groups = Array.isArray(window.__ZSXQ_GROUP_INDEX__) ? window.__ZSXQ_GROUP_INDEX__ : [];
  const searchInput = document.getElementById('group-search');
  const sortSelect = document.getElementById('group-sort');
  const groupGrid = document.getElementById('group-grid');
  const summary = document.getElementById('group-results-summary');
  const emptyState = document.getElementById('group-empty-state');

  if (!searchInput || !sortSelect || !groupGrid || !summary || !emptyState) return;

  const esc = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const formatTime = (value) => {
    if (!value) return '未知时间';
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return value;
    const year = parsed.getFullYear();
    const month = String(parsed.getMonth() + 1).padStart(2, '0');
    const day = String(parsed.getDate()).padStart(2, '0');
    const hour = String(parsed.getHours()).padStart(2, '0');
    const minute = String(parsed.getMinutes()).padStart(2, '0');
    return year + '-' + month + '-' + day + ' ' + hour + ':' + minute;
  };
  const formatMetric = (value) => {
    const numeric = Number(value || 0);
    if (!Number.isFinite(numeric)) return '0';
    if (numeric > 99999) return '99999+';
    return String(Math.max(0, Math.trunc(numeric)));
  };
  const card = (group) => '<a class="group-card" href="./' + esc(group.groupId) + '/index.html" data-group-id="' + esc(group.groupId) + '" data-group-name="' + esc(group.groupName) + '" data-exported-at="' + esc(group.exportedAt) + '" data-total="' + esc(group.total) + '">' +
    '<p class="group-card__meta">' + esc(formatTime(group.exportedAt)) + '</p>' +
    '<div class="group-card__heading">' +
      '<div class="group-card__heading-main">' +
        '<h2>' + esc(group.groupName) + '</h2>' +
        '<p class="group-card__description">' + esc(group.groupDescription || '这个星球目前还没有填写简介，但已经可以点击进入阅读。') + '</p>' +
      '</div>' +
      '<dl class="group-card__stats">' +
        '<div><dt>帖子</dt><dd>' + esc(formatMetric(group.total)) + '</dd></div>' +
        '<div><dt>成功</dt><dd>' + esc(formatMetric(group.successful)) + '</dd></div>' +
        '<div><dt>失败</dt><dd>' + esc(formatMetric(group.failed)) + '</dd></div>' +
      '</dl>' +
    '</div>' +
  '</a>';

  const sortGroups = (list, mode) => {
    const clone = list.slice();
    if (mode === 'name') return clone.sort((a, b) => String(a.groupName).localeCompare(String(b.groupName), 'zh-Hans-CN'));
    if (mode === 'posts') return clone.sort((a, b) => Number(b.total || 0) - Number(a.total || 0));
    return clone.sort((a, b) => String(b.exportedAt || '').localeCompare(String(a.exportedAt || '')));
  };

  const render = () => {
    const query = String(searchInput.value || '').trim().toLowerCase();
    const sortMode = String(sortSelect.value || 'latest');
    const filtered = sortGroups(groups.filter((group) => {
      if (!query) return true;
      const haystack = [group.groupName, group.groupDescription, group.groupId].filter(Boolean).join(' ').toLowerCase();
      return haystack.includes(query);
    }), sortMode);

    groupGrid.innerHTML = filtered.map(card).join('');
    summary.textContent = '显示 ' + filtered.length + ' / ' + groups.length + ' 个星球';
    emptyState.hidden = filtered.length !== 0;
  };

  searchInput.addEventListener('input', render);
  sortSelect.addEventListener('change', render);
  render();
})();`
}

function buildIndexEnhancementScript(): string {
  return `(function () {
  const entries = Array.isArray(window.__ZSXQ_SEARCH_INDEX__) ? window.__ZSXQ_SEARCH_INDEX__ : [];
  const searchInput = document.getElementById('index-search');
  const yearSelect = document.getElementById('filter-year');
  const typeSelect = document.getElementById('filter-type');
  const sortSelect = document.getElementById('sort-order');
  const resultsGrid = document.getElementById('results-grid');
  const summary = document.getElementById('results-summary');
  const emptyState = document.getElementById('empty-state');
  if (!searchInput || !yearSelect || !typeSelect || !sortSelect || !resultsGrid || !summary || !emptyState) return;

  const unique = (values) => Array.from(new Set(values.filter(Boolean)));
  const esc = (value) => String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const typeLabel = (value) => {
    switch (String(value || '').toLowerCase()) {
      case 'talk': return '\u5e16\u5b50';
      case 'solution': return '\u4f5c\u4e1a';
      case 'task': return '\u4efb\u52a1';
      case 'q&a':
      case 'question':
      case 'answer': return '\u95ee\u7b54';
      case 'article': return '\u6587\u7ae0';
      default: return '\u5176\u4ed6';
    }
  };
  const formatTime = (value) => {
    if (!value) return '未知时间';
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return value;
    const year = parsed.getFullYear();
    const month = String(parsed.getMonth() + 1).padStart(2, '0');
    const day = String(parsed.getDate()).padStart(2, '0');
    const hour = String(parsed.getHours()).padStart(2, '0');
    const minute = String(parsed.getMinutes()).padStart(2, '0');
    return year + '-' + month + '-' + day + ' ' + hour + ':' + minute;
  };
  const populate = (select, values, placeholder) => {
    select.innerHTML = '<option value="">' + placeholder + '</option>' + values.map((value) => '<option value="' + esc(value) + '">' + esc(value) + '</option>').join('');
  };
  const populateTypes = (select, values, placeholder) => {
    select.innerHTML = '<option value="">' + placeholder + '</option>' + values.map((value) => '<option value="' + esc(value) + '">' + esc(typeLabel(value)) + '</option>').join('');
  };
  populate(yearSelect, unique(entries.map((entry) => entry.year)).sort((a, b) => String(b).localeCompare(String(a))), '全部年份');
  populateTypes(typeSelect, unique(entries.map((entry) => entry.topicType)).sort((a, b) => String(a).localeCompare(String(b), 'zh-Hans-CN')), '全部类型');

  const card = (entry) => '<article class="post-card" data-year="' + esc(entry.year) + '" data-author="' + esc(entry.author) + '" data-type="' + esc(entry.topicType) + '">' +
    '<a class="post-card__link" href="' + esc(entry.htmlPath) + '">' +
      '<p class="post-card__meta">' + esc(formatTime(entry.publishTime)) + '</p>' +
      '<div class="post-card__header">' +
        '<span class="post-card__type">' + esc(typeLabel(entry.topicType)) + '</span>' +
        '<h2>' + esc(entry.title) + '</h2>' +
      '</div>' +
      '<p class="post-card__author">' + esc(entry.author) + '</p>' +
      (entry.excerpt ? '<p class="post-card__excerpt">' + esc(entry.excerpt) + '</p>' : '') +
    '</a>' +
    '</article>';

  const sortEntries = (list, mode) => {
    const clone = list.slice();
    if (mode === 'oldest') return clone.sort((a, b) => String(a.publishTime).localeCompare(String(b.publishTime)));
    if (mode === 'title') return clone.sort((a, b) => String(a.title).localeCompare(String(b.title), 'zh-Hans-CN'));
    return clone.sort((a, b) => String(b.publishTime).localeCompare(String(a.publishTime)));
  };

  const render = () => {
    const query = String(searchInput.value || '').trim().toLowerCase();
    const selectedYear = String(yearSelect.value || '');
    const selectedType = String(typeSelect.value || '');
    const sortOrder = String(sortSelect.value || 'latest');

    const filtered = sortEntries(entries.filter((entry) => {
      if (selectedYear && entry.year !== selectedYear) return false;
      if (selectedType && entry.topicType !== selectedType) return false;
      if (!query) return true;
      const haystack = [entry.title, entry.author, entry.excerpt].join(' ').toLowerCase();
      return haystack.includes(query);
    }), sortOrder);

    resultsGrid.innerHTML = filtered.map(card).join('');
    summary.textContent = '显示 ' + filtered.length + ' / ' + entries.length + ' 篇帖子';
    emptyState.hidden = filtered.length !== 0;
  };

  [searchInput, yearSelect, typeSelect, sortSelect].forEach((element) => {
    element.addEventListener('input', render);
    element.addEventListener('change', render);
  });

  render();
})();`
}

function toSearchEntry(result: DownloadResult): SearchIndexEntry {
  return {
    topicId: result.topicId,
    title: result.title ?? result.topicId,
    author: result.author ?? 'Unknown',
    excerpt: result.excerpt ?? '',
    publishTime: result.publishTime ?? '',
    year: result.publishTime?.slice(0, 4) || '未知',
    topicType: result.topicType ?? 'talk',
    htmlPath: `./posts/${path.basename(result.htmlFilePath ?? '')}`,
  }
}

function uniqueValues(values: string[]): string[] {
  return Array.from(new Set(values.filter(Boolean)))
}

function formatTopicTypeLabel(topicType?: string): string {
  switch ((topicType || '').toLowerCase()) {
    case 'talk':
      return '\u5e16\u5b50'
    case 'solution':
      return '\u4f5c\u4e1a'
    case 'task':
      return '\u4efb\u52a1'
    case 'q&a':
    case 'question':
    case 'answer':
      return '\u95ee\u7b54'
    case 'article':
      return '\u6587\u7ae0'
    default:
      return '\u5176\u4ed6'
  }
}

function renderInline(input: string): string {
  const escaped = escapeHtml(input)
  return escaped.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_match, label, href) => {
    const escapedLabel = escapeHtml(label)
    const escapedHref = escapeAttribute(href)
    if (href.startsWith('#') || href.startsWith('./') || href.startsWith('../')) {
      return `<a href="${escapedHref}" data-local-link="true">${escapedLabel}</a>`
    }
    return `<a href="${escapedHref}" target="_blank" rel="noreferrer">${escapedLabel}</a>`
  })
}

function renderParagraph(lines: string[]): string {
  return lines.map((line) => renderInline(line)).join('<br />')
}

function buildLocalFileFallbackScript(): string {
  return `<script>
      (function () {
        const helperUrl = 'http://127.0.0.1:8787/api/open-file';
        const specialPattern = /[^\\x20-\\x7E]|%[0-9A-Fa-f]{2}/;
        document.addEventListener('click', function (event) {
          const target = event.target;
          if (!(target instanceof Element)) return;
          const link = target.closest('a[data-local-link]');
          if (!link) return;

          const href = link.getAttribute('href') || '';
          if (!href || !specialPattern.test(href) || window.location.protocol !== 'file:') {
            return;
          }

          event.preventDefault();

          try {
            const targetUrl = new URL(href, window.location.href);
            const decodedPath = decodeURIComponent(targetUrl.pathname)
              .replace(/^\\/([A-Za-z]:)/, '$1')
              .replace(/\\//g, '\\\\');

            fetch(helperUrl, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ path: decodedPath, selectFile: true }),
            }).catch(function () {
              window.location.href = href;
            });
          } catch (_error) {
            window.location.href = href;
          }
        }, true);
      })();
    </script>`
}

function normalizeSiteMetadata(siteInput?: GroupSiteMetadata | string): GroupSiteMetadata {
  if (typeof siteInput === 'string' || !siteInput) {
    const groupId = typeof siteInput === 'string' && siteInput.trim() ? siteInput : 'unknown-group'
    return { groupId, groupName: groupId }
  }

  return {
    groupId: siteInput.groupId || 'unknown-group',
    groupName: siteInput.groupName || siteInput.groupId || 'unknown-group',
    groupDescription: siteInput.groupDescription,
  }
}

function formatReadableTime(value?: string): string {
  if (!value) {
    return '未知时间'
  }

  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) {
    return value
  }

  const year = parsed.getFullYear()
  const month = `${parsed.getMonth() + 1}`.padStart(2, '0')
  const day = `${parsed.getDate()}`.padStart(2, '0')
  const hours = `${parsed.getHours()}`.padStart(2, '0')
  const minutes = `${parsed.getMinutes()}`.padStart(2, '0')
  return `${year}-${month}-${day} ${hours}:${minutes}`
}

function stripMarkdownExtension(fileName: string): string {
  return fileName.replace(/\.md$/i, '')
}

function serializeForInlineScript(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026')
}

function withCacheBuster(href: string): string {
  return `${href}?v=${Date.now()}`
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function escapeAttribute(value: string): string {
  return escapeHtml(value)
}




