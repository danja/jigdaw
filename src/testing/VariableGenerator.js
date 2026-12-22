// src/testing/VariableGenerator.js
// A test-only Jig. Each instance starts at a different phase, including offline reloads.
import { createServer } from 'node:http'
import { once } from 'node:events'
import { digestOf } from '../host/Integrity.js'
import { JIG, TRN, RDFS, FOAF, DOAP } from '../rdf/Vocabulary.js'

const processor = `
class VariableTone extends AudioWorkletProcessor {
  constructor () {
    super()
    this.phase = Math.random() * 2 * Math.PI
    this.ready = false
    this.port.onmessage = ({ data }) => {
      if (data.type !== 'init') return
      this.ready = true
      this.port.postMessage({ type: 'ready', latencyFrames: 0, tailFrames: null })
    }
  }

  process (inputs, outputs) {
    if (!this.ready) return true
    const left = outputs[0][0]
    const right = outputs[0][1]
    for (let frame = 0; frame < left.length; frame++) {
      left[frame] = right[frame] = 0.05 * Math.sin(this.phase)
      this.phase += 2 * Math.PI * 330 / sampleRate
    }
    return true
  }
}
registerProcessor('variable-tone', VariableTone)
`

export async function serveVariableGenerator () {
  const digest = await digestOf(new TextEncoder().encode(processor))
  const profile = `@prefix jig: <${JIG}> .
@prefix trn: <${TRN}> .
@prefix rdfs: <${RDFS}> .
@prefix foaf: <${FOAF}> .
@prefix doap: <${DOAP}> .
<> a jig:WebPlugin, trn:PluginProfile ;
  rdfs:label "Variable tone" ; rdfs:comment "An oscillator with a random starting phase." ;
  foaf:homepage <> ; doap:revision "1.0.0" ; doap:developer <> ;
  trn:role trn:AudioInstrument ; trn:format trn:Jig ; trn:produces trn:Audio ;
  jig:audioInputs 0 ; jig:audioOutputs 1 ; jig:outputChannels 2 ;
  jig:renderQuantum 128 ; jig:latencyFrames 0 ; jig:stateless true ;
  jig:processor <#processor> .
<#processor> a jig:Processor ; jig:location <tone.js> ; jig:mediaType "text/javascript" ;
  jig:registeredName "variable-tone" ; jig:integrity "${digest}" .`
  const server = createServer((request, response) => {
    response.setHeader('Access-Control-Allow-Origin', '*')
    if (request.url === '/') response.writeHead(200, { 'Content-Type': 'text/turtle' }).end(profile)
    else if (request.url === '/tone.js') response.writeHead(200, { 'Content-Type': 'text/javascript' }).end(processor)
    else response.writeHead(404).end()
  })
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  return { iri: `http://127.0.0.1:${server.address().port}/`, close: () => server.close() }
}
