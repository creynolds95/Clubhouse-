// Run: npm test  (Node's built-in runner with type stripping; no extra deps)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkCard, cleanRead } from '../shared/scorecard.ts'

// Caleb's example card (Dec 3 2026): roman-numeral tees I-IV, row IV printed at the bottom below HANDICAP.
const example = {
  par: [5, 4, 3, 4, 4, 3, 4, 5, 4, 4, 4, 4, 5, 4, 3, 4, 3, 5], parOut: 36, parIn: 36, parTotal: 72,
  hcp: [11, 5, 17, 9, 1, 15, 3, 13, 7, 14, 8, 6, 2, 12, 18, 4, 10, 16],
  tees: [
    { label: 'I', yards: [533, 376, 176, 366, 479, 163, 468, 520, 441, 361, 439, 441, 594, 333, 159, 455, 194, 519], out: 3522, in: 3495, total: 7017 },
    { label: 'II', yards: [510, 347, 148, 352, 469, 140, 441, 492, 390, 333, 401, 418, 555, 327, 140, 425, 176, 499], out: 3289, in: 3274, total: 6563 },
    { label: 'III', yards: [495, 326, 135, 336, 415, 131, 414, 481, 372, 316, 368, 408, 518, 313, 135, 413, 117, 489], out: 3105, in: 3077, total: 6182 },
    { label: 'IV', yards: [401, 254, 95, 211, 292, 108, 367, 386, 262, 255, 291, 296, 391, 165, 98, 328, 91, 411], out: 2376, in: 2326, total: 4702 },
  ],
}

test('example card reads clean and every total matches', () => {
  const c = cleanRead(example)
  assert.equal(c.tees.length, 4)
  assert.deepEqual(c.tees.map((t) => t.label), ['I', 'II', 'III', 'IV'])
  // Row IV is a forward tee (165-yard par 4); it must not be flagged.
  assert.deepEqual(checkCard(c), [])
})

test('a misread yardage is caught by the printed OUT', () => {
  const bad = structuredClone(example); bad.tees[0].yards[2] = 716 // 176 misread as 716
  const msgs = checkCard(cleanRead(bad)).map((i) => i.msg)
  assert.ok(msgs.some((m) => m.includes('I yards') && m.includes('OUT 3,522')), msgs.join('\n'))
  assert.ok(msgs.some((m) => m.includes('look wrong') && m.includes('hole 3')))
})

test('duplicate handicap is flagged on both holes', () => {
  const bad = structuredClone(example); bad.hcp[0] = 1
  const i = checkCard(cleanRead(bad)).find((x) => x.row === 'hcp')!
  assert.deepEqual(i.holes, [1, 5])
})

test('par total mismatch is flagged', () => {
  const bad = structuredClone(example); bad.par[0] = 4
  assert.ok(checkCard(cleanRead(bad)).some((i) => i.row === 'par' && i.msg.includes('OUT 36')))
})

test('missing fields pass through as null; nothing is required or invented', () => {
  const c = cleanRead({ tees: [{ label: 'Blue', yards: [400, null, 'abc', 150, 520, 300, 410, 180, 505] }] })
  assert.equal(c.par.length, 9)
  assert.deepEqual(c.tees[0].yards.slice(0, 3), [400, null, null])
  assert.equal(c.courseName, undefined); assert.equal(c.parW, undefined); assert.equal(c.localRules, undefined)
  assert.equal(c.tees[0].rating, undefined)
})

test('women\'s rows, notes, rules and ratings pass through when present', () => {
  const c = cleanRead({ ...example, courseName: 'Test GC', parW: example.par.map((p, i) => (i === 0 ? 4 : p)), hcpW: example.hcp,
    notes: [null, 'OB left'], localRules: 'Cart path only on 7.', tees: [{ ...example.tees[0], rating: '74.1', slope: 135, ratingW: 79.3, slopeW: 140 }] })
  assert.equal(c.courseName, 'Test GC'); assert.equal(c.parW![0], 4); assert.equal(c.notes![1], 'OB left'); assert.equal(c.notes!.length, 18)
  assert.equal(c.localRules, 'Cart path only on 7.'); assert.equal(c.tees[0].rating, 74.1); assert.equal(c.tees[0].slopeW, 140)
})

test('repeated tee labels are numbered so they do not collide on save', () => {
  const c = cleanRead({ tees: [{ label: 'White', yards: [300] }, { label: 'white', yards: [280] }] })
  assert.deepEqual(c.tees.map((t) => t.label), ['White', 'white 2'])
})

test('garbage input gives an empty card, not a crash', () => {
  assert.equal(cleanRead(null).tees.length, 0); assert.equal(cleanRead('x').par.length, 9)
})
