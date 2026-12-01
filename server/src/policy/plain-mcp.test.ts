import { describe, expect, it } from 'vitest'
import { plainMcp } from './plain-mcp.js'

const line = (tool: string, input: Record<string, unknown> = {}) => plainMcp(tool, input)?.actions[0]?.text ?? null

describe('the generic form of an MCP call', () => {
  it('names the action in words and the server by its display name', () => {
    expect(line('mcp__linear__save_issue')).toBe('Save issue in Linear')
    expect(line('mcp__plugin_slack_slack__slack_add_reaction')).toBe('Add reaction in Slack')
    expect(line('mcp__claude_ai_Google_Drive__share_file')).toBe('Share file in Google Drive')
    expect(line('mcp__clickup__clickup_create_task_comment')).toBe('Create task comment in Clickup')
    expect(line('mcp__calendar__createEvent')).toBe('Create event in Calendar')
  })

  it('states up to three telling arguments and counts the rest, which stay under Details', () => {
    const input = { title: 'Fix login', team: 'ENG', project: 'Auth', priority: 2, labels: ['bug'], description: 'x' }
    expect(plainMcp('mcp__linear__save_issue', input)).toMatchObject({
      note: 'title: "Fix login", team: "ENG", project: "Auth", 2 more arguments under Details',
      message: 'x',
      quick: false,
      sends: false,
      accounted: false,
    })
  })

  it('takes Yes and No only for a call that only reads and carries no text', () => {
    expect(plainMcp('mcp__linear__list_issues', { query: 'login' })?.quick).toBe(true)
    expect(plainMcp('mcp__linear__get_issue', { id: 'ENG-1' })?.quick).toBe(true)
    expect(plainMcp('mcp__linear__list_issues', { query: 'x', body: 'y' })?.quick).toBe(false)
    expect(plainMcp('mcp__linear__delete_comment', { id: 'c1' })?.quick).toBe(false)
    expect(plainMcp('mcp__drive__getAndShare', { id: 'f' })?.quick).toBe(false)
    expect(plainMcp('mcp__mail__read_and_delete', { id: 'm' })?.quick).toBe(false)
  })

  it('keeps values on one short clean line and removes hidden characters from the message', () => {
    const plain = plainMcp('mcp__mail__create_draft', {
      subject: `Q3 \u202Eplan\n${'x'.repeat(100)}`,
      body: 'Hi\u200B team',
    })
    expect(plain?.note).toMatch(/^subject: "Q3 plan x+\.\.\."/)
    expect(plain?.note?.length).toBeLessThan(120)
    expect(plain).toMatchObject({ message: 'Hi team', warn: true })
    expect(plain?.note).toContain('Hidden characters removed here')
  })

  it('takes the text of a key such as comment_text as the message', () => {
    expect(
      plainMcp('mcp__clickup__clickup_create_task_comment', { task_id: 't', comment_text: 'Shipped.' }),
    ).toMatchObject({
      message: 'Shipped.',
      note: 'task_id: "t"',
    })
  })

  it('never names an argument it does not show, and says how many it left out', () => {
    const plain = plainMcp('mcp__payments__transfer', { amount: 900, to_account: 'X', memo: 'rent' })
    expect(plain?.note).toBe('3 more arguments under Details')
  })

  it('is no form for a call that is not an MCP call', () => {
    expect(plainMcp('Bash', { command: 'ls' })).toBeNull()
    expect(plainMcp('mcp__onlyserver', {})).toBeNull()
  })
})
