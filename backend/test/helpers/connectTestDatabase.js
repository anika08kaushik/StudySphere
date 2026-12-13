import { randomUUID } from 'node:crypto'
import mongoose from 'mongoose'

const TEST_DATABASE_BASE = 'studysphere_test'
const LOCAL_MONGO_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '[::1]'])
let activeTestDatabaseName = null

export const createTestMongoUri = (suiteName) => {
  const configuredUri = process.env.TEST_MONGO_URI
  if (!configuredUri) {
    throw new Error('TEST_MONGO_URI is required to run database integration tests')
  }

  let uri
  try {
    uri = new URL(configuredUri)
  } catch {
    throw new Error('TEST_MONGO_URI must be a valid local MongoDB URI')
  }

  if (uri.protocol !== 'mongodb:') {
    throw new Error('TEST_MONGO_URI must use the mongodb: protocol')
  }

  if (!LOCAL_MONGO_HOSTS.has(uri.hostname.toLowerCase())) {
    throw new Error('TEST_MONGO_URI must use a loopback MongoDB host')
  }

  const configuredDatabase = decodeURIComponent(uri.pathname.replace(/^\/+/, ''))
  if (configuredDatabase !== TEST_DATABASE_BASE) {
    throw new Error(`TEST_MONGO_URI database must be exactly ${TEST_DATABASE_BASE}`)
  }

  const safeSuiteName = String(suiteName)
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
  if (!safeSuiteName) {
    throw new Error('A test suite name is required')
  }

  const uniqueSuffix = `${process.pid}_${randomUUID().replace(/-/g, '').slice(0, 12)}`
  const maxSuiteNameLength = 63 - TEST_DATABASE_BASE.length - uniqueSuffix.length - 2
  const databaseName = `${TEST_DATABASE_BASE}_${safeSuiteName.slice(0, maxSuiteNameLength)}_${uniqueSuffix}`
  uri.pathname = `/${databaseName}`
  return uri.toString()
}

export const connectTestDatabase = async (suiteName) => {
  const uri = createTestMongoUri(suiteName)
  const parsedUri = new URL(uri)
  const databaseName = decodeURIComponent(parsedUri.pathname.replace(/^\/+/, ''))
  if (mongoose.connection.readyState !== 0) {
    throw new Error('Refusing to reuse an existing MongoDB connection for a test database')
  }

  await mongoose.connect(uri, { serverSelectionTimeoutMS: 3000 })
  activeTestDatabaseName = databaseName
  return uri
}

export const dropTestDatabase = async () => {
  if (!activeTestDatabaseName) return

  if (mongoose.connection.name !== activeTestDatabaseName) {
    throw new Error('Refusing to drop a database other than this test suite database')
  }

  try {
    await mongoose.connection.dropDatabase()
  } finally {
    activeTestDatabaseName = null
    await mongoose.disconnect()
  }
}
