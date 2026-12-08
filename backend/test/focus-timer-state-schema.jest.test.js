import { describe, expect, it } from '@jest/globals'
import FocusTimerState from '../src/models/FocusTimerState.js'

describe('FocusTimerState recovery compatibility', () => {
  it('stores a selected subject and defaults legacy states to unassigned', () => {
    const selected = new FocusTimerState({
      subject: 'Mathematics',
      sessionEventId: 'stable-session-event',
    })
    const legacy = new FocusTimerState({})

    expect(selected.subject).toBe('Mathematics')
    expect(selected.sessionEventId).toBe('stable-session-event')
    expect(legacy.subject).toBeNull()
    expect(legacy.sessionEventId).toBeNull()
  })
})
