import { threadFollows } from '../store/threads.js'
import { withTitles } from '../threads/thread-names.js'

const THREADS_SHOWN = 10

/** The threads an agent follows now for get_task, titled only when the agent asks about itself. */
export async function followedThreads(taskId: string) {
  const live = (await threadFollows.forTask(taskId)).filter((thread) => thread.stopped_at === null)
  const titled = await withTitles(taskId, live.slice(0, THREADS_SHOWN))
  return titled.map(({ id: thread_id, service, channel, thread, title, url, replies, last_activity_at }) => ({
    thread_id,
    service,
    channel,
    thread,
    title,
    url,
    replies,
    last_activity_at,
  }))
}
