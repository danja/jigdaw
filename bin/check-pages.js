// bin/check-pages.js
//
// The simple page and the Reel page, used as a person would in a real Chrome: every tune on the simple page opens with all its instruments,
// one plays and is heard, stops, and another opens over it; on the Reel page a piece opens and its script runs. Both pages share the studio's
// modules, and once neither could open anything while every other check passed.
//
//   npm run check:pages   exit 0 all of that holds, 1 it does not or a page failed, 3 Chrome is not available
import assert from 'node:assert/strict'
import { withChrome, waitFor } from './chrome-session.js'

const result = await withChrome(async ({ base, send, session, evaluate }) => {
  const click = selector => evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`, { gesture: true })
  const status = () => evaluate('document.querySelector("#status").textContent')
  const pressed = () => evaluate('document.querySelector("#play").getAttribute("aria-pressed") === "true"')
  // The meter's lit bars are what comes out of the speakers.
  const heard = () => evaluate('document.querySelectorAll("#meter .on, #meter .hot").length > 1')
  const lines = []
  await send('Page.bringToFront', {}, session)

  await send('Page.navigate', { url: `${base}/simple.html` }, session)
  const tunes = await waitFor('the tunes', () => evaluate('document.querySelectorAll(".tunes button").length'))
  for (let i = 0; i < tunes; i++) {
    await evaluate('document.querySelector("#status").textContent = ""')
    await evaluate(`document.querySelectorAll('.tunes button')[${i}].click()`, { gesture: true })
    const said = await waitFor(`tune ${i + 1}`, async () => { const s = await status(); return /ready|opened with|Something went wrong/.test(s) && s }, 60000)
    assert.match(said, /is ready\. Press Play\.$/)
    if (i === 0) {
      await click('#play')
      await waitFor('sound', heard, 15000)
      await click('#stop')
      await waitFor('silence', async () => !(await pressed()) && !(await heard()), 15000)
      assert.doesNotMatch(await status(), /wrong/)
    }
  }
  lines.push(`Simple page: ${tunes} tunes opened with all their instruments, and one was heard and stopped`)

  await send('Page.navigate', { url: `${base}/reel.html` }, session)
  const examples = await waitFor('the examples', () => evaluate('document.querySelectorAll("#examples-mount button").length'))
  await evaluate('[...document.querySelectorAll("#examples-mount button")].find(b => /play/i.test(b.textContent + b.getAttribute("aria-label"))).click()', { gesture: true })
  await waitFor('the script to be heard', async () => {
    assert.doesNotMatch(await status(), /wrong/)
    return heard()
  }, 60000)
  assert.match(await evaluate('document.querySelector("#piece-now").textContent'), /^Open: /)
  assert.equal(await evaluate('document.querySelectorAll(".script-problems li").length'), 0)
  await click('#stop')
  await waitFor('silence', async () => !(await heard()), 15000)
  lines.push(`Reel page: an example (of ${examples / 2}) opened its piece, ran and was heard`)
  return { code: 0, lines }
})
for (const line of result.lines) console.log(line)
process.exitCode = result.code
