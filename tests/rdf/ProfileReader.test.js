// tests/rdf/ProfileReader.test.js
import { describe, it, expect, beforeAll } from 'vitest'
import { resolve } from 'node:path'
import { parseTurtleFile as parseTurtle } from '../../src/validate/files.js'
import { readProfile, findSubject, widgetFor, resolveLocation, declaredLatencyFrames } from '../../src/rdf/ProfileReader.js'

const root = resolve(import.meta.dirname, '../..')
const at = p => resolve(root, p)

describe('readProfile', () => {
  let profile
  beforeAll(async () => {
    profile = readProfile(await parseTurtle(at('examples/reference-profile.ttl'), 'urn:test'))
  })

  it('reads identity and musical semantics', () => {
    expect(profile.iri).toBe('https://example.org/plugins/reference/')
    expect(profile.label).toBe('Reference')
    expect(profile.vendor).toBe('example')
    expect(profile.roles).toEqual(['http://purl.org/stuff/transmissions/AudioEffect'])
    expect(profile.accepts).toEqual(['http://purl.org/stuff/transmissions/Audio'])
    expect(profile.produces).toEqual(['http://purl.org/stuff/transmissions/Audio'])
    expect(profile.genres).toContain('Ambient')
    expect(profile.cautions).toHaveLength(1)
  })

  it('reads the runtime shape', () => {
    expect(profile.audioInputs).toBe(1)
    expect(profile.audioOutputs).toBe(1)
    expect(profile.outputChannels).toBe(2)
    expect(profile.renderQuantum).toBe(128)
    expect(profile.latencyFrames).toBe(0)
    expect(profile.tailFrames).toBe(441000)
  })

  it('separates what is required from what is merely preferred', () => {
    // The host refuses a plugin whose requirement it cannot meet, and passes a
    // preference through so the plugin picks its own fallback.
    expect(profile.requires).toEqual(['http://purl.org/stuff/jigdaw/Persistence'])
    expect(profile.prefers).toEqual(['http://purl.org/stuff/jigdaw/SharedMemory'])
  })

  it('resolves resource locations against the profile IRI', () => {
    // Relative locations are what make a plugin directory portable.
    expect(profile.processor.location).toBe('https://example.org/plugins/reference/reference-processor.js')
    expect(profile.module.location).toBe('https://example.org/plugins/reference/reference.wasm')
    expect(profile.processor.registeredName).toBe('reference')
    expect(profile.module.wasmFeatures).toContain('http://purl.org/stuff/jigdaw/Simd128')
    expect(profile.assets).toHaveLength(1)
  })

  it('carries an integrity digest on every resource', () => {
    for (const r of [profile.module, profile.processor, profile.ui, ...profile.assets]) {
      expect(r.integrity, `${r.iri} has no digest`).toMatch(/^sha(256|384|512)-/)
    }
  })

  it('reads ports with their ranges and units', () => {
    const size = profile.ports.find(p => p.symbol === 'size')
    expect(size.name).toBe('Size')
    expect(size.defaultValue).toBe(24)
    expect(size.minimum).toBe(2)
    expect(size.maximum).toBe(60)
    expect(size.unit).toBe('http://lv2plug.in/ns/extensions/units#ms')
  })

  it('derives the automation rate, defaulting to k-rate', () => {
    expect(profile.ports.find(p => p.symbol === 'mix').automationRate).toBe('a-rate')
    expect(profile.ports.find(p => p.symbol === 'size').automationRate).toBe('k-rate')
  })

  it('reads no controller where the profile binds none', () => {
    // Absent means no claim: a port the profile does not bind answers to no
    // controller, and the reader must not invent one.
    for (const port of profile.ports) expect(port.controller, port.symbol).toBeNull()
  })

  it('reads a bound controller number off the port\'s binding', async () => {
    const { parseText } = await import('../../src/rdf/parse.js')
    const dataset = await parseText([
      '@prefix jig: <http://purl.org/stuff/jigdaw/> .',
      '@prefix lv2: <http://lv2plug.in/ns/lv2core#> .',
      '@prefix midi: <http://lv2plug.in/ns/ext/midi#> .',
      '<> a jig:WebPlugin ; lv2:port <#mix> .',
      '<#mix> a lv2:InputPort , lv2:ControlPort ;',
      '  lv2:symbol "mix" ; lv2:name "Mix" ;',
      '  lv2:default 1 ; lv2:minimum 0 ; lv2:maximum 1 ;',
      '  jig:controlGroup "Master" ;',
      '  midi:binding <#mix-cc> .',
      '<#mix-cc> a midi:Controller ; midi:controllerNumber 79 .'
    ].join('\n'), 'urn:test')
    const bound = readProfile(dataset).ports.find(p => p.symbol === 'mix')
    expect(bound.controller).toBe(79)
    expect(bound.group).toBe('Master')
  })
})

describe('a port\'s display priority', () => {
  const read = async priority => {
    const { parseText } = await import('../../src/rdf/parse.js')
    const dataset = await parseText([
      '@prefix jig: <http://purl.org/stuff/jigdaw/> .',
      '@prefix lv2: <http://lv2plug.in/ns/lv2core#> .',
      '@prefix pprops: <http://lv2plug.in/ns/ext/port-props#> .',
      '<> a jig:WebPlugin ; lv2:port <#mix> .',
      '<#mix> a lv2:InputPort , lv2:ControlPort ;',
      '  lv2:symbol "mix" ; lv2:name "Mix" ;',
      `  lv2:default 1 ; lv2:minimum 0 ; lv2:maximum 1${priority === undefined ? '' : ` ; pprops:displayPriority ${priority}`} .`
    ].join('\n'), 'urn:test')
    return readProfile(dataset).ports[0]
  }

  it('is read as the integer the profile gives, zero included', async () => {
    expect((await read('90')).displayPriority).toBe(90)
    expect((await read('0')).displayPriority).toBe(0)
  })

  it('is null where the profile says nothing, and not zero', async () => {
    expect((await read(undefined)).displayPriority).toBeNull()
  })

  it('is refused when it is not a nonnegative integer, naming the port, rather than guessed at', async () => {
    await expect(read('-1')).rejects.toThrow(/port .*#mix: pprops:displayPriority must be a nonnegative integer, not -1/)
    await expect(read('2.5')).rejects.toThrow(/nonnegative integer, not 2.5/)
    await expect(read('"high"')).rejects.toThrow(/not a number: high/)
  })

  it('is on every port of the reference profile as null, since it asks for no ordering', async () => {
    const profile = readProfile(await parseTurtle(at('examples/reference-profile.ttl'), 'urn:test'))
    for (const port of profile.ports) expect(port.displayPriority, port.symbol).toBeNull()
  })
})

describe('a port\'s help', () => {
  const read = async lines => {
    const { parseText } = await import('../../src/rdf/parse.js')
    const dataset = await parseText([
      '@prefix jig: <http://purl.org/stuff/jigdaw/> .',
      '@prefix lv2: <http://lv2plug.in/ns/lv2core#> .',
      '@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .',
      '<> a jig:WebPlugin ; lv2:port <#mix> .',
      '<#mix> a lv2:InputPort , lv2:ControlPort ;',
      '  lv2:symbol "mix" ; lv2:name "Mix" ;',
      `  ${lines}lv2:default 1 ; lv2:minimum 0 ; lv2:maximum 1 .`
    ].join('\n'), 'urn:test')
    return readProfile(dataset).ports[0]
  }

  it('is the port\'s own rdfs:comment', async () => {
    expect((await read('rdfs:comment "How much of the wet signal is heard." ; ')).comment).toBe('How much of the wet signal is heard.')
  })

  it('is null where the profile says nothing, not an empty string', async () => {
    expect((await read('')).comment).toBeNull()
  })

  it('is the port\'s own and not the plugin\'s, which says something else', async () => {
    const profile = readProfile(await parseTurtle(at('examples/reference-profile.ttl'), 'urn:test'))
    for (const port of profile.ports) expect(port.comment, port.symbol).not.toBe(profile.comment)
  })
})

describe('a plugin\'s pads', () => {
  const read = async (pad, extraPorts = '') => {
    const { parseText } = await import('../../src/rdf/parse.js')
    const dataset = await parseText([
      '@prefix jig: <http://purl.org/stuff/jigdaw/> .',
      '@prefix lv2: <http://lv2plug.in/ns/lv2core#> .',
      '@prefix rdfs: <http://www.w3.org/2000/01/rdf-schema#> .',
      '<> a jig:WebPlugin ; lv2:port <#density> , <#variation> , <#mode> ; jig:pad <#feel> .',
      '<#density> a lv2:InputPort , lv2:ControlPort ; lv2:symbol "density" ; lv2:name "Density" ; lv2:default 0.5 ; lv2:minimum 0 ; lv2:maximum 1 .',
      '<#variation> a lv2:InputPort , lv2:ControlPort ; lv2:symbol "variation" ; lv2:name "Variation" ; lv2:default 0.3 ; lv2:minimum 0 ; lv2:maximum 1 .',
      '<#mode> a lv2:InputPort , lv2:ControlPort ; lv2:symbol "mode" ; lv2:name "Mode" ; lv2:default 0 ; lv2:minimum 0 ; lv2:maximum 2 ;',
      '  lv2:portProperty lv2:enumeration ; lv2:scalePoint <#m0> , <#m1> , <#m2> .',
      '<#m0> rdfs:label "A" ; lv2:default 0 .', '<#m1> rdfs:label "B" ; lv2:default 1 .', '<#m2> rdfs:label "C" ; lv2:default 2 .',
      pad, extraPorts
    ].join('\n'), 'urn:test')
    return readProfile(dataset)
  }
  // Each part can be replaced, or left out with null, so a pad missing something is written as Turtle that parses.
  const padLines = (parts = {}) => {
    const part = (key, text) => (key in parts ? parts[key] : text)
    const properties = [part('label', 'rdfs:label "Feel"'), part('x', 'jig:padX <#density>'), part('y', 'jig:padY <#variation>'), parts.extra].filter(Boolean)
    return `<#feel> a jig:ControlPad ; ${properties.join(' ; ')} .`
  }

  it('are read with each axis as the port\'s symbol', async () => {
    const profile = await read(padLines())
    expect(profile.pads).toEqual([{ iri: 'urn:test#feel'.replace('urn:test', profile.iri), label: 'Feel', x: 'density', y: 'variation', choice: null, xLow: null, xHigh: null, yLow: null, yHigh: null }])
  })

  it('are an empty list, not absent, for a profile with none', async () => {
    const profile = readProfile(await parseTurtle(at('examples/reference-profile.ttl'), 'urn:test'))
    expect(profile.pads).toEqual([])
  })

  it('are refused, naming the pad, when they have no name', async () => {
    await expect(read(padLines({ label: null }))).rejects.toThrow(/needs an rdfs:label/)
  })

  it('are refused when an axis is missing', async () => {
    await expect(read(padLines({ y: null }))).rejects.toThrow(/missing padY/)
  })

  it('are refused when an axis names something that is not a port of the profile', async () => {
    await expect(read(padLines({ y: 'jig:padY <#nowhere>' }))).rejects.toThrow(/padY names .*#nowhere, which is not a port of this profile/)
  })

  it('are refused when an axis is a selector or a switch, which has no continuous range to drag across', async () => {
    await expect(read(padLines({ y: 'jig:padY <#mode>' }))).rejects.toThrow(/padY names mode, which is a selector, and a pad needs a continuous control/)
  })

  it('carry their end labels and their choice, each null where the profile gives none', async () => {
    const plain = (await read(padLines())).pads[0]
    expect([plain.choice, plain.xLow, plain.xHigh, plain.yLow, plain.yHigh]).toEqual([null, null, null, null, null])
    const full = (await read(padLines({ extra: 'jig:padChoice <#mode> ; jig:padXLow "simple" ; jig:padXHigh "busy" ; jig:padYLow "steady" ; jig:padYHigh "varied"' }))).pads[0]
    expect([full.choice, full.xLow, full.xHigh, full.yLow, full.yHigh]).toEqual(['mode', 'simple', 'busy', 'steady', 'varied'])
  })

  it('are refused when the choice is a port that is not a selector, is not a port, or is also an axis', async () => {
    await expect(read(padLines({ extra: 'jig:padChoice <#variation>' }))).rejects.toThrow(/padChoice names variation, which is a dial, and a pad's choice must be a selector/)
    await expect(read(padLines({ extra: 'jig:padChoice <#nowhere>' }))).rejects.toThrow(/padChoice names .*#nowhere, which is not a port of this profile/)
  })

  it('are refused when both axes are the same port', async () => {
    await expect(read(padLines({ y: 'jig:padY <#density>' }))).rejects.toThrow(/both axes are density/)
  })
})

describe('widgetFor', () => {
  // Contract section 5.3. The shape of the declaration decides, never a name.
  const port = over => ({ toggled: false, enumeration: false, scalePoints: [], ...over })
  const points = n => Array.from({ length: n }, (_, i) => ({ label: `p${i}`, value: i }))

  it('makes a toggled port a switch', () => {
    expect(widgetFor(port({ toggled: true }))).toBe('switch')
  })

  it('makes a two-point enumeration a switch', () => {
    expect(widgetFor(port({ enumeration: true, scalePoints: points(2) }))).toBe('switch')
  })

  it('makes a larger enumeration a selector', () => {
    expect(widgetFor(port({ enumeration: true, scalePoints: points(3) }))).toBe('selector')
  })

  it('makes everything else a dial', () => {
    expect(widgetFor(port({}))).toBe('dial')
    // Scale points without lv2:enumeration are labels, not a closed choice.
    expect(widgetFor(port({ scalePoints: points(4) }))).toBe('dial')
  })
})

describe('findSubject', () => {
  it('refuses a document with no jig:WebPlugin', async () => {
    const ds = await parseTurtle(at('examples/counterexample-project.ttl'), 'urn:test')
    expect(() => findSubject(ds)).toThrow(/no jig:WebPlugin/)
  })
})

describe('resolveLocation', () => {
  it('resolves relative, absolute and cross-origin locations', () => {
    const base = 'https://example.org/plugins/reference/'
    expect(resolveLocation('p.js', base)).toBe('https://example.org/plugins/reference/p.js')
    expect(resolveLocation('ui/index.html', base)).toBe('https://example.org/plugins/reference/ui/index.html')
    expect(resolveLocation('/p.js', base)).toBe('https://example.org/p.js')
    expect(resolveLocation('https://cdn.example/p.js', base)).toBe('https://cdn.example/p.js')
  })
})

describe('rebaseLocation', () => {
  const canonical = 'https://jigdaw.example/plugins/cascade/'
  const mirror = 'http://127.0.0.1:8748/plugins/cascade/'

  it('follows the profile to where it was actually fetched from', async () => {
    const { rebaseLocation } = await import('../../src/rdf/ProfileReader.js')
    // Identity stays canonical; retrieval follows retrieval. Without this, only
    // the original origin could ever serve a plugin, and a local checkout, a
    // mirror or a staging host would all fetch from production.
    expect(rebaseLocation(`${canonical}cascade.wasm`, canonical, mirror))
      .toBe(`${mirror}cascade.wasm`)
  })

  it('leaves a location on another origin exactly as written', async () => {
    const { rebaseLocation } = await import('../../src/rdf/ProfileReader.js')
    // Not a relative reference. Its author meant that host.
    const cdn = 'https://cdn.example/shared/dsp.wasm'
    expect(rebaseLocation(cdn, canonical, mirror)).toBe(cdn)
  })

  it('does nothing when the profile is served from its own IRI', async () => {
    const { rebaseLocation } = await import('../../src/rdf/ProfileReader.js')
    expect(rebaseLocation(`${canonical}a.wasm`, canonical, canonical)).toBe(`${canonical}a.wasm`)
  })
})

describe('a sidechain input', () => {
  it('is read from the Dynamix profile as its second input, and absent from a plugin with none', async () => {
    const dynamix = readProfile(await parseTurtle(at('plugins/dynamix/profile.ttl'), 'urn:test'))
    expect(dynamix.audioInputs).toBe(2)
    expect(dynamix.sidechainInput).toBe(1)
    const reference = readProfile(await parseTurtle(at('examples/reference-profile.ttl'), 'urn:test'))
    expect(reference.sidechainInput).toBeNull()
  })

  it('is refused when it names an input the plugin does not have', async () => {
    const { parseText } = await import('../../src/rdf/parse.js')
    const text = value => `@prefix jig: <http://purl.org/stuff/jigdaw/> .
<https://example.org/p/> a jig:WebPlugin ; jig:audioInputs 1 ; jig:sidechainInput ${value} .`
    for (const bad of ['1', '-1', '0.5']) {
      const dataset = await parseText(text(bad), 'urn:test')
      expect(() => readProfile(dataset), bad).toThrow(/names no audio input/)
    }
    expect(readProfile(await parseText(text('0'), 'urn:test')).sidechainInput).toBe(0)
  })
})

describe('a plugin that keeps no state', () => {
  it('is read from the profiles that declare it, and Dice and Ferrite, which answer state requests, do not', async () => {
    const pulse = readProfile(await parseTurtle(at('plugins/pulse/profile.ttl'), 'urn:test'))
    expect(pulse.stateless).toBe(true)
    for (const name of ['dice', 'ferrite']) {
      expect(readProfile(await parseTurtle(at(`plugins/${name}/profile.ttl`), 'urn:test')).stateless, name).toBe(false)
    }
    expect(readProfile(await parseTurtle(at('examples/reference-profile.ttl'), 'urn:test')).stateless).toBe(false)
  })

  it('refuses a value that is not true or false', async () => {
    const { parseText } = await import('../../src/rdf/parse.js')
    const dataset = await parseText('@prefix jig: <http://purl.org/stuff/jigdaw/> .\n<https://example.org/p/> a jig:WebPlugin ; jig:stateless "mostly" .', 'urn:test')
    expect(() => readProfile(dataset)).toThrow(/not a boolean/)
  })
})

describe('a composite plugin is not read as one plugin', () => {
  it('says what it is, in place of saying there is no jig:WebPlugin', async () => {
    const { parseTurtleFile } = await import('../../src/validate/files.js')
    const { resolve } = await import('node:path')
    const composite = await parseTurtleFile(resolve(import.meta.dirname, '../../examples/reference-composite.ttl'))
    expect(() => readProfile(composite)).toThrow(/composite plugin.*readComposite/s)
  })
})

describe('port order', () => {
  it('follows the author\'s paramIndex when every port has one, so form_2 comes before form_10', async () => {
    const profile = readProfile(await parseTurtle(at('plugins/conductor/profile.ttl'), 'urn:test'))
    const symbols = profile.ports.map(p => p.symbol)
    expect(symbols.slice(0, 3)).toEqual(['mode', 'min_bars', 'max_bars'])
    expect(symbols.indexOf('form_2')).toBeLessThan(symbols.indexOf('form_10'))
    expect(profile.ports.map(p => p.paramIndex)).toEqual(profile.ports.map((_, i) => i))
  })

  it('sorts by symbol when a profile gives no order', async () => {
    const profile = readProfile(await parseTurtle(at('examples/reference-profile.ttl'), 'urn:test'))
    expect(profile.ports.every(p => p.paramIndex == null)).toBe(true)
    const symbols = profile.ports.map(p => p.symbol)
    expect(symbols).toEqual([...symbols].sort((a, b) => a.localeCompare(b)))
  })
})

describe('a declared latency', () => {
  const read = async line => {
    const { parseText } = await import('../../src/rdf/parse.js')
    const dataset = await parseText([
      '@prefix jig: <http://purl.org/stuff/jigdaw/> .',
      `<> a jig:WebPlugin ${line} .`
    ].join('\n'), 'urn:test')
    return readProfile(dataset)
  }

  it('in seconds is a length of time, so it is a different number of frames at each sample rate', async () => {
    const profile = await read('; jig:latencySeconds 0.002')
    expect(profile.latencySeconds).toBe(0.002)
    expect(declaredLatencyFrames(profile, 48000)).toBe(96)
    expect(declaredLatencyFrames(profile, 44100)).toBe(88)
  })

  it('in frames is the same count at every rate, and none at all is no latency', async () => {
    const fft = await read('; jig:latencyFrames 1024')
    expect(fft.latencySeconds).toBe(null)
    expect(declaredLatencyFrames(fft, 48000)).toBe(1024)
    expect(declaredLatencyFrames(fft, 44100)).toBe(1024)
    expect(declaredLatencyFrames(await read(''), 96000)).toBe(0)
  })
})

describe('a trigger port', () => {
  const read = async (trigger = true) => {
    const { parseText } = await import('../../src/rdf/parse.js')
    const dataset = await parseText([
      '@prefix jig: <http://purl.org/stuff/jigdaw/> .',
      '@prefix lv2: <http://lv2plug.in/ns/lv2core#> .',
      '@prefix pprops: <http://lv2plug.in/ns/ext/port-props#> .',
      '<> a jig:WebPlugin ; lv2:port <#reset> .',
      '<#reset> a lv2:InputPort , lv2:ControlPort ;',
      '  lv2:symbol "reset" ; lv2:name "Reset" ;',
      `  lv2:default 0 ; lv2:minimum 0 ; lv2:maximum 1 ; lv2:portProperty lv2:toggled${trigger ? ' , pprops:trigger' : ''} .`
    ].join('\n'), 'urn:test')
    return readProfile(dataset).ports[0]
  }

  it('is read as a trigger and drawn as a button, even where it is also toggled', async () => {
    expect(await read()).toMatchObject({ trigger: true, widget: 'button' })
    expect(await read(false)).toMatchObject({ trigger: false, widget: 'switch' })
  })
})

describe('a logarithmic port', () => {
  const read = async (minimum, logarithmic = true) => {
    const { parseText } = await import('../../src/rdf/parse.js')
    const dataset = await parseText([
      '@prefix jig: <http://purl.org/stuff/jigdaw/> .',
      '@prefix lv2: <http://lv2plug.in/ns/lv2core#> .',
      '@prefix pprops: <http://lv2plug.in/ns/ext/port-props#> .',
      '<> a jig:WebPlugin ; lv2:port <#freq> .',
      '<#freq> a lv2:InputPort , lv2:ControlPort ;',
      '  lv2:symbol "freq" ; lv2:name "Frequency" ;',
      `  lv2:default 1000 ; lv2:minimum ${minimum} ; lv2:maximum 20000${logarithmic ? ' ; lv2:portProperty pprops:logarithmic' : ''} .`
    ].join('\n'), 'urn:test')
    return readProfile(dataset).ports[0]
  }

  it('is read as logarithmic, and is not where the profile does not say so', async () => {
    expect((await read(20)).logarithmic).toBe(true)
    expect((await read(20, false)).logarithmic).toBe(false)
  })

  it('is refused with a minimum of zero, which has no logarithm, naming the port', async () => {
    await expect(read(0)).rejects.toThrow(/port .*#freq: pprops:logarithmic needs an lv2:minimum above zero, not 0/)
  })
})
