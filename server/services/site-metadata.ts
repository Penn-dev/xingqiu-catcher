import type { RuntimeConfig } from '../config.js'
import type { DownloadResult, GroupSiteExport, GroupSiteMetadata } from '../../shared/contracts.js'

export function resolveGroupSiteMetadata(config: RuntimeConfig): GroupSiteMetadata {
  const groupId = cleanText(config.zsxq.groupId) || 'unknown-group'
  const groupName = cleanText(config.zsxq.groupName) || groupId
  const groupDescription = cleanText(config.zsxq.groupDescription) || undefined

  return {
    groupId,
    groupName,
    groupDescription,
  }
}

export function buildGroupSiteExport(
  metadata: GroupSiteMetadata,
  results: DownloadResult[],
  exportedAt = new Date().toISOString(),
): GroupSiteExport {
  const successful = results.filter((result) => result.status === 'success').length

  return {
    ...metadata,
    exportedAt,
    total: results.length,
    successful,
    failed: results.length - successful,
  }
}

function cleanText(value?: string): string {
  return value?.trim() ?? ''
}
