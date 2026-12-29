import assert from 'node:assert/strict'
import test from 'node:test'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { loadConnector, withHandshake } from '../bridge/index.mjs'
import { EventEmitter, once } from 'node:events'
import { connect, createServer } from 'node:http2'
import { providerId, registerProvider } from '../bridge/provider-stream.mjs'
import { connectorRoot } from '../lib/paths.mjs'

const connector = await loadConnector()
const { lengthDelimited, varintField } = await import(pathToFileURL(
  join(connectorRoot, 'native-wire', 'protobuf.mjs'),
).href)
const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const end = { type: 'end', httpStatus: 200, grpcStatus: 0 }
const text = value => ({ type: 'text', text: value })

function nativeAnswer(answer, { id = 'conversation-1', name = 'neon', category = 3, level = 2 } = {}) {
  const conversation = lengthDelimited(1, Buffer.from(id))
  const message = Buffer.concat([
    lengthDelimited(1, lengthDelimited(2, lengthDelimited(1, Buffer.from(answer)))),
    lengthDelimited(2, conversation),
    lengthDelimited(30, Buffer.from(name)),
    varintField(41, category), varintField(42, level), varintField(9, 1),
  ])
  return [
    { type: 'frame', bytes: lengthDelimited(1014, lengthDelimited(1, conversation)) },
    { type: 'frame', bytes: lengthDelimited(1003, lengthDelimited(1, message)) },
    end,
  ]
}

function fixture({ slots = [1], pick, transport, current = () => true, beforeWrite, afterToken } = {}) {
  let config
  let disposeCount = 0
  const handlers = new Map()
  const requests = []
  const responses = []
  const spent = []
  const cooled = []
  const uploads = []
  const uploadSlots = []
  const pool = {
    async pick(model, excluded) {
      if (pick) return pick(model, excluded)
      const slot = slots.find(number => !excluded.has(number))
      if (!slot) throw new Error('No eligible offline account')
      return { slot }
    },
    async credential({ slot }, signal) {
      signal.throwIfAborted()
      return { accessToken: `offline-${slot}`, accountId: `fixture-${slot}`, isCurrent: current }
    },
    spent: slot => spent.push(slot),
    async cool(slot, model, reason) { cooled.push([slot.slot, model, reason]) },
    dispose() { disposeCount++ },
  }
  const pi = {
    registerProvider(id, value) {
      assert.equal(id, providerId)
      config = value
    },
    on(name, fn) { handlers.set(name, fn) },
  }
  registerProvider(pi, {
    ...connector,
    NativeDirectProvider: class extends connector.NativeDirectProvider {
      constructor(auth, options) {
        super(afterToken ? {...auth, async getValidAccessToken(...args) {
          const token = await auth.getValidAccessToken(...args)
          afterToken()
          return token
        }} : auth, {
          ...options,
          async uploadImages(_token, images) {
            uploadSlots.push(_token)
            uploads.push(...images)
            return images.map(({ mimeType }, index) => ({ mimeType, blobId: `offline-image-${index}` }))
          },
          async downloadImages() { throw new Error('Unexpected image download') },
        })
      }
    },
    openDirectTurn(token, options, ...guards) {
      requests.push({ token, options })
      if (transport) return transport(token,options,...guards)
      if (beforeWrite) return beforeWrite(requests.length,guards[0])
      assert.ok(responses.length, 'Only scripted offline turns are available')
      const response = responses.shift()
      return { cancel() {}, getSafeStatus: () => ({}), events: response }
    },
  }, pool)

  function stream(id, context, options) {
    const model = { ...config.models.find(item => item.id === id), provider: providerId, api: config.api }
    return config.streamSimple(model, context, options)
  }
  return { config, handlers, requests, responses, spent, cooled, uploads, uploadSlots, stream, disposed: () => disposeCount }
}

const prompt = { messages: [{ role: 'user', content: [text('What color is the tile?')] }] }

test('registers only the three aliases and uses the pinned native model and thinking values', async () => {
  const f = fixture()
  assert.deepEqual(f.config.models.map(model => model.id), ['gemini-neon', 'gemini-helium', 'gemini-auto'])
  assert.deepEqual(Object.entries(f.config.models[0].thinkingLevelMap).filter(([, value]) => value)
    .map(([level]) => level), ['low', 'high'])
  assert.equal(f.config.models[2].reasoning, false)
  assert.equal(f.config.oauth, undefined)
  assert.equal(f.config.apiKey, 'managed-by-gemini-web-account-pool')

  const models = [
    ['gemini-neon', { reasoning: 'low' }, { level: 1 }, 3, 1],
    ['gemini-helium', { reasoning: 'high' }, { name: 'helium', category: 1 }, 1, 2],
    ['gemini-auto', { reasoning: 'high' }, {}, null, null],
  ]
  for (const [id, options, answer, category, level] of models) {
    f.responses.push(nativeAnswer('The tile is blue.', answer))
    const result = await f.stream(id, prompt, options).result()
    assert.equal(result.stopReason, 'stop', result.errorMessage)
    assert.equal(result.content[0].text, 'The tile is blue.')
    assert.equal(f.requests.at(-1).options.modeCategory, category)
    assert.equal(f.requests.at(-1).options.thinkingLevel, level)
  }
  assert.equal(f.requests[2].options.smartModelSelection, true)
  f.handlers.get('session_shutdown')()
  assert.equal(f.disposed(), 1)
})

test('reuses a session prefix for a tool turn and isolates other sessions', async () => {
  const f = fixture()
  const tool = { name: 'get_color', description: 'Read the tile color', parameters: { type: 'object' } }
  const context = { messages: [
    { role: 'system', content: 'Answer about tiles.', toolsAdded: [tool] },
    { role: 'user', content: [text('Look at this tile.'), { type: 'image', mimeType: 'image/png', data: png }] },
  ] }
  const observed = []
  f.responses.push(nativeAnswer('```tool_call\n{"name":"get_color","arguments":{}}\n```'))
  const first = await f.stream('gemini-neon', context, {
    sessionId: 'session-a',
    onPayload(payload) {
      observed.push('payload')
      assert.equal(payload.tools[0].function.name, 'get_color')
      assert.match(payload.messages[0].content, /tiles/)
      return { ...payload, messages: [{ ...payload.messages[0], content: 'Use facts about tiles.' }, ...payload.messages.slice(1)] }
    },
    onResponse(response) { observed.push(response.status) },
  }).result()
  assert.deepEqual(observed, ['payload', 200])
  assert.equal(first.stopReason, 'toolUse', first.errorMessage)
  const [call] = first.content.filter(block => block.type === 'toolCall')
  assert.equal(call.name, 'get_color')
  assert.match(f.requests[0].options.messages[0].content, /Use facts about tiles/)
  assert.equal(f.uploads.length, 1)
  assert.equal(f.requests[0].options.images[0].mimeType, 'image/png')

  const next = { messages: [
    { ...context.messages[0], content: 'Use facts about tiles.' },
    context.messages[1], first,
    { role: 'toolResult', toolCallId: call.id, toolName: call.name, content: [text('cobalt')] },
  ] }
  for (const sessionId of ['session-a', 'session-b', undefined, ' session-a ', 'session-a\n']) {
    f.responses.push(nativeAnswer('The tile is cobalt.'))
    const result = await f.stream('gemini-neon', next, { sessionId }).result()
    assert.equal(result.stopReason, 'stop', result.errorMessage)
    assert.match(f.requests.at(-1).options.messages[0].content, /cobalt/)
  }
  assert.ok(f.requests[1].options.continuation)
  assert.equal(f.requests[2].options.continuation, undefined)
  assert.equal(f.requests[3].options.continuation, undefined)
  for (const request of f.requests.slice(4)) assert.equal(request.options.continuation, undefined)
})

test('rotates only after quota rejection and accounts for the completed slot', async () => {
  const f = fixture({ slots: [1, 2] })
  f.responses.push([{ type: 'end', httpStatus: 429, grpcStatus: 8 }], nativeAnswer('Blue.'))
  const stream = f.stream('gemini-neon', prompt)
  const events = []
  for await (const event of stream) events.push(event.type)
  const result = await stream.result()
  assert.equal(result.stopReason, 'stop', result.errorMessage)
  assert.deepEqual(f.requests.map(turn => turn.token), ['offline-1', 'offline-2'])
  assert.deepEqual(f.cooled, [[1, 'gemini-neon', 'quota']])
  assert.deepEqual(f.spent, [2])
  assert.equal(events.filter(type => type === 'start').length, 1)
  assert.equal(events.filter(type => type === 'error').length, 0)

  f.responses.push([{ type: 'end', httpStatus: 401, grpcStatus: 16 }])
  assert.equal((await f.stream('gemini-neon', prompt).result()).stopReason, 'error')
  assert.deepEqual(f.requests.map(turn => turn.token), ['offline-1', 'offline-2', 'offline-1'])
})

test('cancellation during pool selection and session shutdown prevents dispatch', { timeout: 4000 }, async () => {
  const controller = new AbortController()
  let release
  const f = fixture({ pick: () => new Promise(resolve => { release = resolve }) })
  const stream = f.stream('gemini-neon', prompt, { signal: controller.signal })
  controller.abort()
  assert.equal((await stream.result()).stopReason, 'aborted')
  release({ slot: 1 })
  assert.equal(f.requests.length, 0)

  const pending = f.stream('gemini-neon', prompt)
  f.handlers.get('session_shutdown')()
  assert.equal((await pending.result()).stopReason, 'aborted')
  release({ slot: 1 })
  assert.equal(f.requests.length, 0)
})

test('a different account in the same session starts over with its own image upload', async () => {
  let slot = 1
  const f = fixture({ pick: async () => ({slot}) })
  const user = {role:'user',content:[text('Describe this tile.'),{type:'image',mimeType:'image/png',data:png}]}
  const opts = {sessionId:'shared-local-session'}
  f.responses.push(nativeAnswer('A tile.'), nativeAnswer('It is blue.'))
  const a = await f.stream('gemini-neon',{messages:[user]},opts).result()
  assert.equal(a.stopReason,'stop')
  slot = 2
  const b = await f.stream('gemini-neon',{messages:[user,a,...prompt.messages]},opts).result()
  assert.equal(b.stopReason,'stop')
  assert.equal(f.requests[1].options.continuation,undefined)
  assert.equal(f.uploadSlots.length,2)
  assert.notDeepEqual(f.uploadSlots[0],f.uploadSlots[1])
})

test('transport diagnostics do not reach Pi messages or its stream callback',async()=>{
  const f=fixture()
  const probe='artificial-diagnostic-value'
  f.responses.push((async function* () { throw Error(probe) })())
  const seen=[]
  const result=await f.stream('gemini-neon',prompt,{onProviderStreamEvent:ev=>seen.push(ev)}).result()
  assert.equal(result.stopReason,'error')
  assert.ok(!JSON.stringify([seen,result]).includes(probe))
})

test('local-only requests stop before account selection, image upload or payload callbacks',async()=>{
  let picks=0, payloads=0
  const f=fixture({pick:async()=>{picks++;return {slot:1}}})
  const image={type:'image',mimeType:'image/png',data:png}
  for (const content of ['这段测试禁止外发','请勿上传这张图','仅本机处理','Do NOT upload','NEVER-SEND',
    [text('禁 '),image,text('止外\u200b发')],[text('Do not'),text('send to a server')]]){
    const messages=[{role:'user',content}]
    for (const followup of ['','继续','选 B','按方案 B 来','第二个，谢谢','retry']){
      const next=followup?[...messages,{role:'assistant',stopReason:'error',content:[]},{role:'user',content:followup}]:messages
      const r=await f.stream('gemini-auto',{messages:next},{onPayload(){payloads++}}).result()
      assert.equal(r.stopReason,'error')
      assert.match(r.errorMessage,/kept local/)
    }
  }
  assert.deepEqual([picks,payloads,f.uploads.length,f.requests.length],[0,0,0,0])
})

test('a new topic after a restriction omits earlier images, text and tool results',async()=>{
  const f=fixture()
  const messages=[
    {role:'system',content:'Use short answers.'},
    {role:'user',content:[text('test-marker'),{type:'image',mimeType:'image/png',data:png}]},
    {role:'assistant',content:[text('old-answer')]},
    {role:'user',content:'此前所有对话禁止外发'},
    {role:'toolResult',toolCallId:'example',toolName:'paint',content:[text('old-result')]},
    {role:'user',content:'用一句话介绍瓷砖'}
  ]
  f.responses.push(nativeAnswer('Tile.'))
  const result=await f.stream('gemini-neon',{messages},{sessionId:'fresh'}).result()
  assert.equal(result.stopReason,'stop',result.errorMessage)
  assert.equal(f.uploads.length,0)
  const wire=f.requests[0].options
  assert.equal(wire.continuation,undefined)
  assert.match(wire.messages[0].content,/用一句话介绍瓷砖/)
  assert.doesNotMatch(wire.messages[0].content,/test-marker|old-answer|old-result|禁止外发/)
})

test('restrictions on upcoming images survive intervening messages and follow-ups',async()=>{
  let picks=0
  const f=fixture({pick:async()=>{picks++;return {slot:1}}})
  const photo={type:'image',mimeType:'image/png',data:png}
  for(const rule of ['下一张图禁止外发','接下来不要上传图片','后续图片不外发','Do not upload the next photo']){
    const messages=[{role:'user',content:rule},{role:'assistant',stopReason:'error',content:[]},
      {role:'user',content:'Please wait'},{role:'user',content:[text('Here it is'),photo]}]
    const r=await f.stream('gemini-auto',{messages}).result()
    assert.match(r.errorMessage,/kept local/)
  }
  const r=await f.stream('gemini-auto',{messages:[{role:'user',content:[text('样图不外发'),photo]}]}).result()
  assert.match(r.errorMessage,/kept local/)
  assert.deepEqual([picks,f.uploads.length,f.requests.length],[0,0,0])
})

test('a login change immediately before the initial image upload prevents it',async()=>{
  let live=true
  const f=fixture({current:()=>live,afterToken(){live=false}})
  const image={type:'image',mimeType:'image/png',data:png}
  const messages=[{role:'user',content:[text('Describe'),image]}]
  const result=await f.stream('gemini-neon',{messages}).result()
  assert.equal(live,false)
  assert.equal(result.stopReason,'aborted')
  assert.equal(f.uploads.length,0)
  assert.equal(f.requests.length,0)
})

test('changing account during connection stops cached image recovery before another upload',async()=>{
  let live=true
  const f=fixture({slots:[1,2],current:()=>live,beforeWrite(n,check){
    return {cancel(){},events:(async function*(){
      if(n===1){yield* nativeAnswer('Blue.');return}
      live=false
      check()
      throw Error('Unexpected submission')
    })()}
  }})
  const messages=[{role:'user',content:[text('Describe'),{type:'image',mimeType:'image/png',data:png}]}]
  assert.equal((await f.stream('gemini-neon',{messages}).result()).stopReason,'stop')
  assert.equal(f.uploads.length,1)
  assert.notEqual((await f.stream('gemini-neon',{messages}).result()).stopReason,'stop')
  assert.equal(f.requests.length,2)
  assert.equal(f.uploads.length,1)
})

test('resume keeps the goal and actual receipts, without inventing a successful or failed action',async()=>{
  const f=fixture()
  const messages=[
    ...prompt.messages,
    {role:'assistant',content:['one','two'].map(id=>({type:'toolCall',id,name:'paint',arguments:{}}))},
    {role:'toolResult',toolName:'paint',toolCallId:'one',content:[text('first finished')]},
    {role:'assistant',stopReason:'aborted',content:[text('partial-fragment')]},
    {role:'user',content:'Continue'}
  ]
  f.responses.push(nativeAnswer('Checking.'))
  const result=await f.stream('gemini-neon',{messages}).result()
  assert.equal(result.stopReason,'stop',result.errorMessage)
  const body=f.requests[0].options.messages[0].content
  assert.match(body,/What color/)
  assert.match(body,/first finished/)
  assert.match(body,/Outcome unknown/)
  assert.doesNotMatch(body,/partial-fragment|Tool execution aborted/)
  assert.equal(messages.length,5)
})

test('cold connection retries before submission only and uses the connected socket',async()=>{
  const attempts=[]
  let sent=0
  const transport={NATIVE_ORIGIN:'https://example.invalid',openDirectTurn(token,options,{connect}){
    sent++
    assert.equal(connect(),attempts.at(-1))
    return {events:[end],cancel(){}}
  }}
  const open=withHandshake(transport,()=>{
    const client=Object.assign(new EventEmitter(),{destroy(){this.destroyed=true}})
    attempts.push(client)
    queueMicrotask(()=>attempts.length<4?client.emit('error',Object.assign(Error(),{code:'ECONNREFUSED'})):client.emit('connect'))
    return client
  })
  const turn=open('fake',{signal:new AbortController().signal},()=>{},()=>{})
  assert.deepEqual(await Array.fromAsync(turn.events),[end])
  assert.equal(attempts.length,4)
  assert.equal(sent,1)
  assert.ok(attempts.slice(0,-1).every(client=>client.destroyed))
  turn.cancel()
})

test('resume preserves a failed question only for a follow-up, without replaying the failed answer',async()=>{
  for(const next of ['Continue please','继续','Describe a pyramid']){
    const f=fixture()
    f.responses.push(nativeAnswer('OK'))
    const messages=[...prompt.messages,{role:'assistant',stopReason:'error',content:[text('stale answer')]},
      {role:'user',content:next}]
    const result=await f.stream('gemini-neon',{messages}).result()
    assert.equal(result.stopReason,'stop')
    const body=f.requests[0].options.messages[0].content
    assert.equal(body.includes('What color'),next!=='Describe a pyramid')
    assert.ok(!body.includes('stale answer'))
  }
})

test('cancel, account changes and certificate errors prevent submission',async()=>{
  for (const mode of ['cancel','change','certificate']){
    let sent=0,live=true,calls=0
    const controller=new AbortController()
    const open=withHandshake({openDirectTurn(){sent++}},()=>{
      calls++
      const client=Object.assign(new EventEmitter(),{destroy(){}})
      queueMicrotask(()=>{
        if(mode==='cancel')controller.abort()
        if(mode==='change'){live=false;client.emit('connect')}
        if(mode==='certificate')client.emit('error',Object.assign(Error(),{code:'CERT_HAS_EXPIRED'}))
      })
      return client
    })
    const turn=open('fake',{signal:controller.signal},()=>{if(!live)throw Error('changed')},()=>{})
    await assert.rejects(Array.fromAsync(turn.events))
    assert.deepEqual([calls,sent],[1,0])
  }
})

test('pinned HTTP/2 transport sends one POST even if the peer closes after receiving it',async t=>{
  const native=await import(pathToFileURL(join(connectorRoot,'src','gateway','native-transport.mjs')).href)
  const server=createServer()
  const sessions=new Set()
  t.after(()=>{
    for(const session of sessions)session.destroy()
    server.close()
  })
  let posts=0
  server.on('session',session=>{
    sessions.add(session)
    session.on('close',()=>sessions.delete(session))
  })
  server.on('stream',(stream,headers)=>{
    assert.equal(headers[':method'],'POST')
    posts++
    stream.resume()
    stream.on('end',()=>stream.session.destroy())
  })
  server.listen(0,'127.0.0.1')
  await once(server,'listening')
  const transport=withHandshake(native,()=>connect('http://127.0.0.1:'+server.address().port))
  const f=fixture({slots:[1,2],transport})
  const result=await f.stream('gemini-neon',prompt).result()
  assert.equal(result.stopReason,'error')
  assert.equal(posts,1)
  assert.equal(f.requests.length,1)
})
