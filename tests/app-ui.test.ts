import { describe, expect, it } from 'vitest'

import { formatAuthSource } from '../src/app-ui.js'

describe('formatAuthSource', () => {
  it('将自动登录同步来源映射成中文', () => {
    expect(formatAuthSource('playwright-sync')).toBe('自动登录同步')
  })

  it('将运行态配置来源映射成中文', () => {
    expect(formatAuthSource('runtime-config')).toBe('本地运行态配置')
  })

  it('对未知来源返回通用中文文案', () => {
    expect(formatAuthSource('custom-source')).toBe('本地已同步状态')
    expect(formatAuthSource()).toBe('未知来源')
  })
})
