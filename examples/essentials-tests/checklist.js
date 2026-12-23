// examples/essentials-tests/checklist.js
//
// Writes checklist.md from the setups and from what the last run of each found (findings.json).
import { readFile, writeFile } from 'node:fs/promises'
import { SETUPS } from './setups.js'

const here = name => new URL(name, import.meta.url)
export const readFindings = async () => JSON.parse(await readFile(here('findings.json'), 'utf8'))

const settingsOf = settings => Object.entries(settings).map(([symbol, value]) => `${symbol} ${value}`).join(', ') || 'defaults'
const ownSettings = ({ name, tracks, master = [] }) => settingsOf([...tracks.flatMap(t => t.chain), ...master].find(([plugin]) => plugin === name)[1])
const cell = text => text.replaceAll('|', '\\|')

export async function writeChecklist () {
  const findings = await readFindings()
  const state = name => findings[name]?.result ?? 'not run'
  const count = result => SETUPS.filter(s => state(s.name) === result).length
  const rows = SETUPS.map(setup => {
    const found = findings[setup.name]
    const measured = found ? [...(found.measured ?? []), ...(found.note ? [`**${found.note}**`] : [])].join('. ') : ''
    return `| [${state(setup.name) === 'pass' ? 'x' : ' '}] | ${setup.name} | ${setup.kind} | ${cell(setup.plays)} | ${cell(ownSettings(setup))} | ${cell(setup.expect)} | ${state(setup.name)} | ${cell(measured)} |`
  })
  await writeFile(here('checklist.md'), `# Jig Essentials checklist

Written by \`run.js\` from [setups.js](setups.js) and \`findings.json\`. Do not edit it. [What this is and how to run it](README.md).

${SETUPS.length} plugins: ${count('pass')} pass, ${count('fail')} fail, ${count('not run')} not run.

| | Plugin | Kind | What plays | Settings | What should be heard | Result | Measured |
|---|---|---|---|---|---|---|---|
${rows.join('\n')}
`)
}
