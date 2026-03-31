import 'dotenv/config'

import { readConfig } from '../server/config.js'
import { createJobRunner } from '../server/services/job-runner.js'
import { createZsxqClient } from '../server/services/zsxq-client.js'
import type { ImportedTopic } from '../shared/contracts.js'

async function main() {
  const config = readConfig(process.env)
  const groupId = config.zsxq.groupId

  if (!groupId) {
    throw new Error('Missing ZSXQ_GROUP_ID')
  }

  const client = createZsxqClient(config)
  const allTopics: ImportedTopic[] = []
  let endTime: string | undefined

  for (let page = 0; page < 200; page += 1) {
    const listUrl = buildListUrl(groupId, endTime)
    const pageTopics = await client.fetchTopicsFromListUrl(listUrl)
    if (pageTopics.length === 0) {
      break
    }

    allTopics.push(...pageTopics)
    const lastPublishTime = pageTopics[pageTopics.length - 1]?.createTimeHint
    if (!lastPublishTime) {
      break
    }

    const previousTick = toPreviousTick(lastPublishTime)
    if (!previousTick || previousTick === endTime) {
      break
    }

    endTime = previousTick
  }

  const deduped = new Map<string, ImportedTopic>()
  for (const topic of allTopics) {
    if (!deduped.has(topic.topicId)) {
      deduped.set(topic.topicId, topic)
    }
  }

  const topics = Array.from(deduped.values())
  const runner = createJobRunner({
    ...config,
    zsxq: {
      ...config.zsxq,
      requestDelayMs: config.zsxq.requestDelayMs,
      concurrency: config.zsxq.concurrency,
    },
  })

  const jobId = await runner.start(topics)

  for (;;) {
    const snapshot = runner.get(jobId)
    if (!snapshot) {
      throw new Error('Job snapshot disappeared unexpectedly.')
    }

    if (!['queued', 'running'].includes(snapshot.status)) {
      console.log(
        JSON.stringify(
          {
            jobId: snapshot.jobId,
            status: snapshot.status,
            total: snapshot.total,
            successful: snapshot.successful,
            failed: snapshot.failed,
            outputDir: snapshot.outputDir,
          },
          null,
          2,
        ),
      )
      break
    }

    await wait(250)
  }
}

function buildListUrl(groupId: string, endTime?: string): string {
  const url = new URL(`https://api.zsxq.com/v2/groups/${groupId}/topics`)
  url.searchParams.set('scope', 'all')
  url.searchParams.set('count', '20')
  if (endTime) {
    url.searchParams.set('end_time', endTime)
  }
  return url.toString()
}

function toPreviousTick(isoLike: string): string | undefined {
  const parsed = new Date(isoLike)
  const time = parsed.getTime()
  if (Number.isNaN(time)) {
    return undefined
  }
  return new Date(time - 1).toISOString().replace('Z', '+0000')
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

await main()
