import { AsyncLocalStorage } from 'node:async_hooks'
import { addAbortListener } from 'node:events'

export const providerId = 'gemini-web'
const api = 'gemini-web-direct'
const modelIds = ['gemini-neon', 'gemini-helium', 'gemini-auto']
const thinkingLevels = { off: null, minimal: null, low: 'low', medium: null, high: 'high', xhigh: null, max: null }
const quotaCodes = new Set(['NATIVE_RATE_LIMITED', 'NATIVE_QUOTA_EXHAUSTED', 'NATIVE_QUOTA_INSUFFICIENT'])

function rejectionReason(error) {
  const code = error?.code
  if (code === 'MODEL_DOWNGRADE_REJECTED' || code === 'MODEL_NOT_SUPPORTED') return 'model'
  if (quotaCodes.has(code)) return 'quota'
  const rateCode = !code || code === 'NATIVE_HTTP_REJECTED' || code === 'RESOURCE_EXHAUSTED' || code === 429
  if (rateCode && (error?.status === 429 || error?.nativeEvidence?.upstreamHttpStatus === 429)) return 'rate'
}

function recordFailure(attempt, error) {
  const evidence = error.nativeEvidence ?? {}
  if (error.partialResult != null || evidence.streamCommitted || evidence.publishedBytes > 0 ||
      evidence.nativeTextBytes > 0 || evidence.nativeThoughtBytes > 0 || evidence.nativeThoughtsPresent ||
      evidence.nativeStructuredOutputPresent || evidence.toolCallCount > 0) {
    attempt.outputObserved = true
  }
  attempt.rejection = rejectionReason(error)
}

function cleanConnectionFailure(error) {
  const evidence = error.nativeEvidence
  return error.code === 'NATIVE_CONNECTION_FAILED' && evidence?.phase === 'open' &&
    evidence.upstreamHttpStatus == null && evidence.grpcStatus == null && evidence.observedMode == null &&
    evidence.observedThinking == null && !evidence.frameCount && !evidence.receivedBytes
}

// Account selection can wait on the shared pool lock. Let Pi finish cancellation
// immediately even if that local operation has not released the lock yet.
async function abortable(operation, signal) {
  signal.throwIfAborted()
  let listener
  try {
    const aborted = new Promise((_, reject) => {
      listener = addAbortListener(signal, () => reject(signal.reason))
    })
    return await Promise.race([aborted, operation()])
  } finally {
    listener[Symbol.dispose]()
  }
}

function failure(model, reason, errorMessage) {
  const error = {
    role: 'assistant', api: model.api, provider: providerId, model: model.id,
    timestamp: Date.now(), content: [],
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0,
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
  }
  return { type: 'error', reason, error: { ...error, stopReason: reason, errorMessage } }
}

export function registerProvider(pi, connector, pool) {
  const attempts = new AsyncLocalStorage()
  const active = new Set()
  const models = modelIds.map(id => {
    const upstream = connector.MODELS.find(item => item.id === id)
    if (!upstream) throw new Error(`Gemini Web connector is missing ${id}.`)
    const { name, contextWindow, maxTokens, input, cost } = upstream
    const reasoning = id !== 'gemini-auto'
    return { id, name, contextWindow, maxTokens, input, cost, reasoning,
      ...(reasoning ? { thinkingLevelMap: { ...thinkingLevels } } : {}) }
  })

  function assertCurrent(attempt) {
    if (attempt.credential?.isCurrent?.() === false) {
      throw Object.assign(new Error('The selected Gemini Web account changed during the request.'), {
        code: 'ACCOUNT_CHANGED', status: 409,
      })
    }
  }

  const handler = connector.createGeminiStreamHandler({
    NativeDirectProvider: class extends connector.NativeDirectProvider {
      async runTurn(...args) {
        try {
          return await super.runTurn(...args)
        } catch (error) {
          recordFailure(attempts.getStore(), error)
          throw error
        }
      }
    },
    prefixCache: true,
    streamThoughts: false,
    autoDeleteConversations: false,
    async resolveAccessToken({ signal }) {
      const attempt = attempts.getStore()
      const credential = await pool.credential(attempt.slot, signal)
      // The stream handler also pins the identity for its own continuation retries.
      attempt.credential = credential
      assertCurrent(attempt)
      return credential
    },
    openTurn(token, options) {
      const attempt = attempts.getStore()
      assertCurrent(attempt)
      const turn = connector.openDirectTurn(token, options)
      return {
        ...turn,
        events: (async function* () {
          try {
            for await (const event of turn.events) {
              assertCurrent(attempt)
              yield event
            }
          } finally {
            turn.cancel()
          }
        })(),
      }
    },
    automaticRecoveryKind(error, ...args) {
      const attempt = attempts.getStore()
      recordFailure(attempt, error)
      if (attempt.outputObserved || attempt.rejection) return null
      if (error.code === 'NATIVE_CONNECTION_FAILED') return cleanConnectionFailure(error) ? 'transport' : null
      return connector.automaticRecoveryKind(error, ...args)
    },
  })

  function streamSimple(model, context, options = {}) {
    if (model.provider !== providerId || !modelIds.includes(model.id)) {
      throw new Error('Unknown Gemini Web model.')
    }
    const controller = new AbortController()
    active.add(controller)
    const signal = options.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal
    const output = connector.defaultCreateAssistantMessageEventStream()
    const requestedSession = typeof options.sessionId === 'string' ? options.sessionId.trim() : ''
    const excluded = new Set()

    async function run() {
      while (true) {
        let slot
        try {
          slot = await abortable(() => pool.pick(model.id, excluded), signal)
        } catch (error) {
          if (signal.aborted) throw error
          const message = error?.code === 'NO_AVAILABLE_ACCOUNT' ? error.message : 'Gemini Web could not read the account pool.'
          output.push(failure(model, 'error', message))
          return
        }
        signal.throwIfAborted()
        if (!slot || excluded.has(slot.slot)) throw new Error('Account pool returned an invalid selection.')
        excluded.add(slot.slot)
        const attempt = { slot, outputObserved: false }
        const stream = attempts.run(attempt, () => handler.streamSimple(model, context, {
          ...options,
          signal,
          apiKey: undefined,
          reasoning: model.id === 'gemini-auto' ? undefined : options.reasoning === 'low' ? 'low' : 'high',
          sessionId: requestedSession || undefined,
          cacheRetention: requestedSession ? options.cacheRetention : 'none',
          async onProviderStreamEvent(event, ...args) {
            if (event?.content || event?.call || event?.reasoning_content) attempt.outputObserved = true
            try {
              if (options.onProviderStreamEvent) {
                // Never expose transport headers, failure details or account identifiers.
                const safe = {}
                for (const key of ['content', 'reasoning_content', 'call', 'reset'])
                  if (event && Object.hasOwn(event, key)) safe[key] = event[key]
                await options.onProviderStreamEvent(safe, ...args)
              }
            } catch (error) {
              attempt.outputObserved = true
              throw error
            }
          },
        }))

        let start
        let committed = false
        let retry = false
        for await (const event of stream) {
          signal.throwIfAborted()
          if (event.type === 'start') {
            start = event
            continue
          }
          if (event.type === 'error') {
            if (attempt.rejection && event.reason !== 'aborted') {
              await abortable(() => pool.cool(slot, model.id, attempt.rejection).catch(() => {}), signal)
              if (!committed && !attempt.outputObserved && !event.error?.content?.length) {
                retry = true
                break
              }
            }
            // Remote diagnostics can contain user or authentication details.
            const aborted = event.reason === 'aborted'
            output.push(failure(model, aborted ? 'aborted' : 'error',
              aborted ? 'Request was aborted.' : 'Gemini Web connection or request failed. Check the account and model.'))
            return
          }
          if (start) {
            output.push(start)
            start = undefined
          }
          if (!committed) pool.spent(slot.slot)
          committed = true
          output.push(event)
          if (event.type === 'done') return
        }
        if (!retry) throw new Error('Gemini Web stream ended without a result.')
      }
    }

    void run().catch(() => {
      output.push(signal.aborted
        ? failure(model, 'aborted', 'Request was aborted.')
        : failure(model, 'error', 'The Gemini Web request could not be completed.'))
    }).finally(() => {
      active.delete(controller)
      output.end()
    })
    return output
  }

  pi.registerProvider(providerId, {
    name: 'Gemini Web', api, baseUrl: connector.MODELS[0].baseUrl,
    // Pi requires a provider marker. Credentials are resolved by the account pool.
    apiKey: 'managed-by-gemini-web-account-pool',
    models,
    streamSimple,
  })
  pi.on('session_shutdown', () => {
    for (const controller of active) controller.abort()
    handler.clearPiPrefixCache()
    pool.dispose()
  })
}
