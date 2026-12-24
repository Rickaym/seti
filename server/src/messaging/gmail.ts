import { plainLine, type MessagingAdapter } from '@seti/shared'
import { gmailSendFields } from '../gmail/fields.js'
import { newestInThread, seenMessage } from '../gmail/reads.js'
import { plainGmail } from '../policy/plain-gmail-manage.js'
import { plainMcp } from '../policy/plain-mcp.js'
import { gmailSentIn } from '../threads/gmail-send.js'
import { GMAIL_PROFILE } from './profiles.js'

/** Gmail behind the messaging seam: addresses as written, a message named by an earlier read. */
export const GMAIL_ADAPTER: MessagingAdapter = {
  ...GMAIL_PROFILE,
  sendFields: gmailSendFields,
  namesIn: () => [],
  display: (id, name) => plainLine(name ?? id),
  words: async ({ taskId, tool, input }) => {
    const server = tool.split('__')[1] ?? ''
    const look = {
      message: (id: string) => seenMessage(taskId, server, id),
      newest: (thread: string) => newestInThread(taskId, server, thread),
    }
    return Promise.resolve(plainGmail(tool, input, look) ?? plainMcp(tool, input))
  },
  sentIn: gmailSentIn,
  summary: async () => Promise.resolve(null),
}
