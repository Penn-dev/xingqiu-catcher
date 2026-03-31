import fs from 'node:fs/promises'
import path from 'node:path'

import type { GroupSiteExport } from '../../shared/contracts.js'
import { buildLibraryHomeHtml, siteStyles } from './html-writer.js'

export async function refreshLibraryHome(outputRoot: string): Promise<GroupSiteExport[]> {
  const groups = await readGroupExports(outputRoot)
  const assetsDir = path.join(outputRoot, 'assets')

  await fs.mkdir(assetsDir, { recursive: true })
  await Promise.all([
    fs.writeFile(path.join(outputRoot, 'groups.json'), JSON.stringify(groups, null, 2), 'utf8'),
    fs.writeFile(path.join(outputRoot, 'index.html'), buildLibraryHomeHtml(groups), 'utf8'),
    fs.writeFile(path.join(assetsDir, 'styles.css'), siteStyles, 'utf8'),
  ])

  return groups
}

async function readGroupExports(outputRoot: string): Promise<GroupSiteExport[]> {
  const entries = await fs.readdir(outputRoot, { withFileTypes: true }).catch(() => [])
  const groups = await Promise.all(
    entries
      .filter((entry) => entry.isDirectory())
      .map(async (entry) => {
        const sitePath = path.join(outputRoot, entry.name, 'site.json')
        try {
          const raw = await fs.readFile(sitePath, 'utf8')
          const parsed = JSON.parse(raw) as GroupSiteExport
          if (!parsed.groupId || !parsed.groupName) {
            return null
          }
          return parsed
        } catch {
          return null
        }
      }),
  )

  return groups
    .filter((group): group is GroupSiteExport => Boolean(group))
    .sort((left, right) => right.exportedAt.localeCompare(left.exportedAt))
}
