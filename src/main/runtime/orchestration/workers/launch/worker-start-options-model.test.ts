import { describe, expect, it } from 'vitest'
import { workerStartOptionsModel } from './worker-launch-observation'

const startOptions = (launch: unknown): string => JSON.stringify({ agent: 'codex', launch })

describe('the model a Dispatch was started with', () => {
  it('is the one its launch settled on, else the one it asked for, else none', () => {
    const asked = { agent: 'codex', model: 'gpt-5.2-codex', effort: 'high' }

    expect(workerStartOptionsModel(startOptions({ requested: asked, effective: asked }))).toBe(
      'gpt-5.2-codex'
    )
    expect(
      workerStartOptionsModel(
        startOptions({
          requested: asked,
          effective: { agent: 'codex', model: 'opus', effort: null }
        })
      )
    ).toBe('opus')
    expect(workerStartOptionsModel(startOptions({ requested: asked, effective: null }))).toBe(
      'gpt-5.2-codex'
    )

    const own = { agent: 'codex', model: null, effort: null }
    expect(workerStartOptionsModel(startOptions({ requested: own, effective: own }))).toBeNull()
    expect(workerStartOptionsModel(JSON.stringify({ agent: 'codex' }))).toBeNull()
    expect(workerStartOptionsModel(null)).toBeNull()
    expect(workerStartOptionsModel('not json')).toBeNull()
  })
})
