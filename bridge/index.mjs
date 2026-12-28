import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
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
  return { ...provider, ...stream, ...transcript, ...transport, ...recovery, ...native }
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
