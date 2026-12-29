import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { setTimeout as delay } from 'node:timers/promises'
import { retryBeforeSend } from './pool.mjs'
import { connectorRoot } from '../lib/paths.mjs'
import { openPool } from './quota.mjs'
import { registerProvider } from './provider-stream.mjs'

export async function loadConnector() {
  const metadata = JSON.parse(await readFile(join(connectorRoot, 'package.json'), 'utf8'))
  if (metadata.name !== 'mcp-gemini-app' || metadata.version !== '0.2.0') {
    throw new Error('Gemini Web requires mcp-gemini-app 0.2.0.')
  }
  const load = path => import(pathToFileURL(join(connectorRoot, path)).href)
  const [provider, stream, transcript, transport, recovery, native] = await Promise.all([
    load('extensions/pi/provider.js'),
    load('extensions/pi/stream.js'),
    load('extensions/pi/transcript.js'),
    load('src/gateway/native-transport.mjs'),
    load('src/gateway/automatic-recovery.mjs'),
    load('src/native-provider.mjs'),
  ])
  const { connectHttp2 } = await load('src/gateway/outbound-proxy.mjs')
  return { ...provider, ...stream, ...transcript, ...transport, ...recovery, ...native,
    openDirectTurn: withHandshake(transport, connectHttp2) }
}

// Wait for an authenticated HTTP/2 connection before handing the request to
// the pinned transport. The successful socket is used for the actual turn.
function ready(client, signal) {
  return new Promise((resolve, reject) => {
    const finish = error => {
      clearTimeout(timer)
      client.off('connect', connected)
      client.off('close', closed)
      signal.removeEventListener('abort', aborted)
      if (error) reject(error)
      else resolve()
    }
    const connected = () => finish()
    const closed = () => finish(new Error('Connection closed'))
    const aborted = () => finish(signal.reason)
    const timer = setTimeout(() => finish(Object.assign(new Error('Connect timeout'), {code:'ETIMEDOUT'})), 8000)
    client.once('error', finish)
    client.once('close', closed)
    client.once('connect', connected)
    signal.addEventListener('abort', aborted, {once:true})
    if (signal.aborted) aborted()
  })
}

export function withHandshake(transport, connect) {
  return (token, options, checkAccount, onSubmit) => {
    const controller = new AbortController()
    const signal = AbortSignal.any([controller.signal, options.signal])
    let turn
    async function* events() {
      for (const pause of [0, 500, 1000, 2000]) {
        if (pause) await delay(pause, undefined, {signal})
        signal.throwIfAborted()
        checkAccount()
        let client
        try {
          client = connect(transport.NATIVE_ORIGIN)
          await ready(client, signal)
        } catch (error) {
          client?.destroy()
          if (signal.aborted || pause === 2000 || !retryBeforeSend(error)) throw error
          continue
        }
        try {
          signal.throwIfAborted()
          checkAccount()
          if (client.closed || client.destroyed) throw Error('Connection unavailable')
          onSubmit()
          turn = transport.openDirectTurn(token, {...options, signal}, {connect: () => client})
          yield* turn.events
          return
        } finally {
          if (!turn) client.destroy()
        }
      }
    }
    return {
      events: events(),
      getSafeStatus: () => turn?.getSafeStatus?.() ?? {},
      cancel() { controller.abort(); turn?.cancel() },
    }
  }
}

export default async function activate(pi) {
  const connector = await loadConnector()
  const pool = await openPool()
  try {
    registerProvider(pi, connector, pool)
  } catch (error) {
    pool.dispose()
    throw error
  }
}
