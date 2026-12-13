// Global serial queue for local model generations.
//
// CPU-only Ollama throughput collapses when two generations run at once, so
// every Stage-B provider call is funneled through this FIFO queue: exactly one
// generation executes at a time and all others wait their turn.
//
// The per-request timeout is applied inside the task (when the provider call
// actually starts), so time spent waiting in the queue never consumes the
// request timeout budget.

let tail = Promise.resolve()
let pendingCount = 0

/**
 * Enqueue an async task to run after all previously queued tasks finish.
 * Returns the task's promise; task failures do not break the queue.
 */
export const enqueueAiGeneration = (task) => {
  pendingCount += 1
  const result = tail.then(() => task())
  tail = result.then(
    () => {
      pendingCount -= 1
    },
    () => {
      pendingCount -= 1
    },
  )
  return result
}

/** Number of tasks waiting or running — useful for tests and status reporting. */
export const getAiQueueDepth = () => pendingCount

export const resetAiQueueForTests = () => {
  tail = Promise.resolve()
  pendingCount = 0
}

export default {
  enqueueAiGeneration,
  getAiQueueDepth,
  resetAiQueueForTests,
}
