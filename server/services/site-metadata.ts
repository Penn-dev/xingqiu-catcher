import type { RuntimeConfig } from '../config.js'
import type { DownloadResult, GroupSiteExport, GroupSiteMetadata } from '../../shared/contracts.js'

export type GroupSiteMetadataOverrides = {
  groupIdOverride?: string
  groupNameOverride?: string
  groupDescriptionOverride?: string
}

export function resolveGroupSiteMetadata(
  config: RuntimeConfig,
  overrides: GroupSiteMetadataOverrides = {},
): GroupSiteMetadata {
  const groupId = resolveGroupId(overrides.groupIdOverride ?? config.zsxq.groupId)
  const groupName = cleanText(overrides.groupNameOverride) || cleanText(config.zsxq.groupName) || groupId
  const groupDescription =
    cleanText(overrides.groupDescriptionOverride) || cleanText(config.zsxq.groupDescription) || undefined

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

function resolveGroupId(value?: string): string {
  const groupId = cleanText(value)
  if (!groupId) {
    throw new Error('Invalid groupId: expected a non-empty digit string.')
  }

  if (!/^\d+$/.test(groupId)) {
    throw new Error(`Invalid groupId: "${groupId}". Expected digits only.`)
  }

  return groupId
}

function cleanText(value?: string): string {
  return value?.trim() ?? ''
}
