import { describe, expect, it } from 'vitest'
import { migrateWith } from './test-migration.js'

const follow = (id: number, task: string, place: string, activity: string) =>
  `INSERT INTO thread_follow (id, task_id, service, space, container, thread, since, url, last_sent_at,
    last_activity_at, replies, created_at, lifetime, addressees, read_at)
  VALUES (${String(id)}, '${task}', ${place}, '${activity}', '${activity}', 1, 'x', 'day', '{}', NULL);`

const reply = (followId: number, message: string) =>
  `INSERT INTO thread_reply (follow_id, message, author, bot, text, bytes, received_at)
    VALUES (${String(followId)}, '${message}', 'U0OTHER0001', false, '', 0, 'x');`

const P = '1700000000.000100'
const R = '1700000050.000200'
const slack = (thread: string, since: string) => `'slack', 'acme', 'C0SAME1234', '${thread}', '${since}', NULL`
const gmail = (id: string) => `'gmail', '', '${id}', '${id}', '18c0ffee00abcdef', NULL`

const SEED = `
  INSERT INTO task (id, title, cwd, status, created_at, updated_at) VALUES
    ('a', 'A', '/tmp', 'idle', 'x', 'x'), ('b', 'B', '/tmp', 'idle', 'x', 'x');
  ${follow(1, 'a', gmail('18C0FFEE00ABCDEF'), '2026-12-01')}
  ${follow(2, 'a', gmail('18c0ffee00abcdef'), '2026-12-03')}
  UPDATE thread_follow SET lifetime = 'kept', read_at = '2026-12-02', replies = 2 WHERE id = 1;
  ${reply(1, 'm1')} ${reply(2, 'm1')} ${reply(2, 'm2')}
  ${follow(3, 'a', slack(P, P), '2026-12-05')}
  ${follow(4, 'a', slack(R, '1700000060.000300'), '2026-12-04')}
  UPDATE thread_follow SET addressees = '{U1}' WHERE id = 3;
  UPDATE thread_follow SET addressees = '{U2}' WHERE id = 4;
  ${reply(3, R)}
  ${follow(5, 'b', slack(R, '1700000070.000400'), '2026-12-06')}
  ${follow(6, 'b', slack('C0SAME1234', '1700000000.000000'), '2026-12-02')}`

interface Row {
  id: number
  task_id: string
  container: string
  thread: string
  since: string
  replies: number
  lifetime: string
  read_at: string | null
  addressees: string[]
}

describe('the follow once migration', () => {
  it('merges follows of one thread per agent into the most recent, keeping every reply once', async () => {
    const result = await migrateWith('follow_once', SEED, async (tx) => ({
      follows: await tx<Row[]>`SELECT id::int AS id, task_id, container, thread, since, replies, lifetime, read_at,
          addressees FROM thread_follow ORDER BY id`,
      replies: await tx<{ follow_id: number; message: string }[]>`SELECT follow_id::int AS follow_id, message
          FROM thread_reply ORDER BY follow_id, message`,
    }))
    expect(result.follows).toMatchObject([
      {
        id: 2,
        task_id: 'a',
        container: '18c0ffee00abcdef',
        thread: '18c0ffee00abcdef',
        since: '18c0ffee00abcdef',
        replies: 3,
        lifetime: 'kept',
        read_at: '2026-12-02',
        addressees: [],
      },
      {
        id: 3,
        task_id: 'a',
        container: 'C0SAME1234',
        thread: P,
        since: '1700000060.000300',
        replies: 2,
        lifetime: 'day',
        read_at: null,
        addressees: ['U1', 'U2'],
      },
      { id: 5, task_id: 'b', thread: P, since: '1700000070.000400', replies: 1, addressees: [] },
      { id: 6, task_id: 'b', thread: 'C0SAME1234', replies: 1 },
    ])
    expect(result.replies).toEqual([
      { follow_id: 2, message: 'm1' },
      { follow_id: 2, message: 'm2' },
      { follow_id: 3, message: R },
    ])
  })

  it('runs on a database without duplicates and changes nothing there', async () => {
    const seed = `INSERT INTO task (id, title, cwd, status, created_at, updated_at) VALUES ('c', 'C', '/tmp', 'idle', 'x', 'x');
      ${follow(7, 'c', slack(P, P), '2026-12-01')}`
    const rows = await migrateWith(
      'follow_once',
      seed,
      async (tx) => tx<{ id: number; thread: string }[]>`SELECT id::int AS id, thread FROM thread_follow`,
    )
    expect(rows).toEqual([{ id: 7, thread: P }])
  })
})
