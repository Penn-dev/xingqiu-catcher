export function formatAuthSource(source?: string): string {
  if (!source) {
    return '未知来源'
  }

  if (source === 'playwright-sync') {
    return '自动登录同步'
  }

  if (source === 'runtime-config') {
    return '本地运行态配置'
  }

  return '本地已同步状态'
}
