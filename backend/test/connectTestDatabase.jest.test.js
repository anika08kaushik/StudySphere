import { afterEach, describe, expect, it } from '@jest/globals'
import { createTestMongoUri } from './helpers/connectTestDatabase.js'

const originalTestMongoUri = process.env.TEST_MONGO_URI
const originalMongoUri = process.env.MONGO_URI

afterEach(() => {
  if (originalTestMongoUri === undefined) delete process.env.TEST_MONGO_URI
  else process.env.TEST_MONGO_URI = originalTestMongoUri
  if (originalMongoUri === undefined) delete process.env.MONGO_URI
  else process.env.MONGO_URI = originalMongoUri
})

describe('test database URI safety', () => {
  it('requires TEST_MONGO_URI', () => {
    delete process.env.TEST_MONGO_URI
    process.env.MONGO_URI = 'mongodb://cluster.example.com/studysphere'
    expect(() => createTestMongoUri('suite')).toThrow('TEST_MONGO_URI is required')
  })

  it('rejects cloud MongoDB hosts', () => {
    process.env.TEST_MONGO_URI = 'mongodb://cluster.example.com/studysphere_test'
    expect(() => createTestMongoUri('suite')).toThrow('loopback MongoDB host')
  })

  it('rejects the SRV protocol', () => {
    process.env.TEST_MONGO_URI = 'mongodb+srv://localhost/studysphere_test'
    expect(() => createTestMongoUri('suite')).toThrow('mongodb: protocol')
  })

  it('rejects a database other than the dedicated test base', () => {
    process.env.TEST_MONGO_URI = 'mongodb://127.0.0.1:27017/studysphere'
    expect(() => createTestMongoUri('suite')).toThrow('database must be exactly studysphere_test')
  })

  it('derives a unique per-suite database on the local test base', () => {
    process.env.TEST_MONGO_URI = 'mongodb://127.0.0.1:27017/studysphere_test'
    const first = new URL(createTestMongoUri('analytics'))
    const second = new URL(createTestMongoUri('analytics'))

    expect(first.hostname).toBe('127.0.0.1')
    expect(first.pathname).toMatch(/^\/studysphere_test_analytics_/)
    expect(first.pathname).not.toBe('/studysphere_test')
    expect(first.pathname).not.toBe(second.pathname)
  })

  it('keeps generated database names within MongoDB limits for long suite names', () => {
    process.env.TEST_MONGO_URI = 'mongodb://127.0.0.1:27017/studysphere_test'
    const databaseName = decodeURIComponent(new URL(createTestMongoUri('a'.repeat(100))).pathname.slice(1))

    expect(databaseName.length).toBeLessThanOrEqual(63)
  })
})
