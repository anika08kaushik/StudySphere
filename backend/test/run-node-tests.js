import { readdir } from 'node:fs/promises'
import { spawnSync } from 'node:child_process'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const testDirectory = fileURLToPath(new URL('.', import.meta.url))
const backendDirectory = resolve(testDirectory, '..')
const nodeTestFilePatterns = [
  /\.test\.(?:c|m)?js$/,
  /-test\.(?:c|m)?js$/,
  /^test-.*\.(?:c|m)?js$/,
  /^test\.(?:c|m)?js$/,
]

const findNodeTestFiles = async (directory) => {
  const entries = await readdir(directory, { withFileTypes: true })
  const nestedFiles = await Promise.all(entries.map(async (entry) => {
    const entryPath = join(directory, entry.name)
    if (entry.isDirectory()) return findNodeTestFiles(entryPath)
    if (
      entry.isFile() &&
      !entry.name.endsWith('.jest.test.js') &&
      nodeTestFilePatterns.some((pattern) => pattern.test(entry.name))
    ) {
      return [entryPath]
    }
    return []
  }))
  return nestedFiles.flat().sort()
}

const testFiles = await findNodeTestFiles(testDirectory)
const result = spawnSync(
  process.execPath,
  ['--test', '--test-concurrency=1', ...process.argv.slice(2), ...testFiles],
  { cwd: backendDirectory, env: process.env, stdio: 'inherit' },
)

if (result.error) throw result.error
process.exitCode = result.status ?? 1
