import path from 'node:path'

import type { DownloadResult, SearchIndexEntry } from '../../shared/contracts.js'

export function buildSearchIndex(results: DownloadResult[]): SearchIndexEntry[] {
  return results
    .filter((result) => result.status === 'success' && result.htmlFilePath)
    .map((result) => ({
      topicId: result.topicId,
      title: result.title ?? result.topicId,
      author: result.author ?? 'Unknown',
      excerpt: result.excerpt ?? '',
      publishTime: result.publishTime ?? '',
      year: result.publishTime?.slice(0, 4) || '未分组',
      topicType: result.topicType ?? 'talk',
      htmlPath: `./posts/${path.basename(result.htmlFilePath ?? '')}`,
    }))
}
