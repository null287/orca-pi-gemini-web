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

function userText(message) {
  const content = message.content
  const value = Array.isArray(content)
    ? content.filter(part => part?.type === 'text').map(part => part.text).join('')
    : String(content ?? '')
  return value.normalize('NFKC').replace(/\p{Cf}/gu, '').trim()
}

function localOnly(text) {
  const compact = text.replace(/\s+/gu, '')
  return /不(?:外发|外传|上传)|(?:禁止|不许|不得|不要|不能|请勿|不准|严禁|不允许|别|勿)[^。！？,，;；\n]{0,48}(?:外发|外传|上传|发到云端|发给(?:云端|外部|gemini)|发送给(?:云端|外部|gemini))|(?:仅限?|只限?)(?:在)?(?:本地|本机|离线)(?:处理|使用|运行|分析|查看|$)/iu.test(compact) ||
    /\b(?:local[- ]only|offline[- ]only|(?:do\s*not|don['’]t|never|no)[\s-]*(?:send(?!\s+acknowledgements\b)|share|upload|transmit|forward)\b)/iu.test(text)
}

function followUp(text) {
  return /^(?:continue|retry|resume|yes|ok)\b/i.test(text) ||
    /^(?:继续|接着做|重试|好(?:的)?[。！!]*$|(?:按|选)?(?:方案)?[A-D1-9](?![A-Za-z0-9])|第[一二三四五六七八九\d]+[种个项])/i.test(text.replace(/\s/g,''))
}

// Never reconstruct permissions or roles from quoted transcripts. Discard
// both sides of a restricted exchange, including its tool results and images.
function prepareContext(context) {
  const messages = context.messages ?? []
  let start = 0, nextImage = false, nextTurn = false
  for (const [i, msg] of messages.entries()) {
    if (msg.role !== 'user') continue
    const text = userText(msg)
    const scope = text.replace(/\s+/g,'')
    if (localOnly(text)) {
      if (/以后|后续|今后|始终|接下来|全程|本(?:次)?(?:会话|对话)|所有(?:图|附件)|fromnowon|allfuture|alwayskeep/i.test(scope)) return null
      nextImage ||= /下(?:一|1)?(?:张|幅|个图|个附件)|next(?:image|picture|photo|attachment)/i.test(scope)
      nextTurn ||= /下(?:一|1)?(?:轮|条|次)|next(?:turn|message|request)/i.test(scope)
      start = -1
    } else if (nextImage || nextTurn) {
      if (Array.isArray(msg.content) && msg.content.some(block => block.type === 'image')) nextImage = false
      nextTurn = false
      start = -1
    } else if (start < 0 && !followUp(text)) start = i
  }
  if (start < 0) return null
  const kept = []
  const pending = new Map()
  let changed = start > 0
  for (let i = 0; i < messages.length; i++) {
    const msg = messages[i]
    if (msg.role === 'system') { kept.push(msg); continue }
    if (i < start) continue
    if (msg.role === 'assistant' && ['error','aborted'].includes(msg.stopReason)) {
      changed = true
      const next = messages[i+1]
      if (kept.at(-1)?.role === 'user' && next?.role === 'user' && !followUp(userText(next))) kept.pop()
      continue
    }
    if (msg.role === 'toolResult') pending.delete(msg.toolCallId)
    if (msg.role === 'user' || msg.role === 'assistant') {
      // A missing receipt does not prove a side effect was cancelled.
      for (const [toolCallId, toolName] of pending) {
        changed = true
        kept.push({role:'toolResult', toolCallId, toolName, isError:true,
          content:[{type:'text', text:'Outcome unknown. Verify the existing state before repeating this action.'}]})
      }
      pending.clear()
    }
    if (msg.role === 'assistant' && Array.isArray(msg.content)) {
      for (const block of msg.content) if (block.type === 'toolCall') pending.set(block.id, block.name)
    }
    kept.push(msg)
  }
  return {context: changed ? {...context, messages: kept} : context, changed}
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
      attempt.cancel()
      throw Object.assign(new Error('The selected Gemini Web account changed during the request.'), {
        code: 'ACCOUNT_CHANGED', status: 409,
      })
    }
  }

  const handler = connector.createGeminiStreamHandler({
    NativeDirectProvider: class extends connector.NativeDirectProvider {
      constructor(...args) {
        super(...args)
        // The connector can retry an expired cached blob inside runTurn,
        // without going through resolveAccessToken a second time.
        const upload = this.uploadImages
        if (upload) this.uploadImages = (...params) => {
          assertCurrent(attempts.getStore())
          return upload.apply(this, params)
        }
      }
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
      const turn = connector.openDirectTurn(token, options,
        () => assertCurrent(attempt), () => { attempt.submitted = true })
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
      if (error.code === 'NATIVE_CONNECTION_FAILED') return !attempt.submitted && cleanConnectionFailure(error) ? 'transport' : null
      const kind = connector.automaticRecoveryKind(error, ...args)
      return attempt.submitted && kind === 'transport' ? null : kind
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
    const id = options.sessionId
    const validSession = typeof id === 'string' && id.length <= 512 && !/[\s\p{C}]/u.test(id)
    const excluded = new Set()

    async function run() {
      signal.throwIfAborted()
      const prepared = prepareContext(context)
      if (!prepared) {
        output.push(failure(model, 'error', '未发送。当前请求限制外发，Gemini Web 需要联网。Request kept local.'))
        return
      }
      const requestedSession = validSession && !prepared.changed ? id : undefined
      while (true) {
        let slot
        try {
          slot = await abortable(() => pool.pick(model.id, excluded), signal)
        } catch (error) {
          if (signal.aborted) throw error
          const message = error?.code === 'NO_AVAILABLE_ACCOUNT' ? error.message :
            error?.code === 'POOL_BUSY' ? '账号池正忙，请稍后重试。Account pool busy. Try again shortly.' :
              'Gemini Web could not read the account pool.'
          output.push(failure(model, 'error', message))
          return
        }
        signal.throwIfAborted()
        if (!slot || excluded.has(slot.slot)) throw new Error('Account pool returned an invalid selection.')
        excluded.add(slot.slot)
        const attempt = { slot, outputObserved: false, cancel: () => controller.abort() }
        const stream = attempts.run(attempt, () => handler.streamSimple(model, prepared.context, {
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
