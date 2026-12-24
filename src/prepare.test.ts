/** Preparation checks. All model responses here are hand-written. */
import assert from 'node:assert/strict'
import {
  checkPrepared, prepareJsonSchema, prepareRules, prepareSystemPrompt, splitNotes,
} from './prepare.js'
import type { PreparedNode } from './prepare.js'
import { parseRequirements } from './parse.js'
import { requirementJsonSchema, requirementListSchema } from './tree.js'

let passed = 0
const failures: Array<string> = []

function check(name: string, fn: () => void) {
  try {
    fn()
    passed += 1
  } catch (e) {
    failures.push(`${name}\n    ${e instanceof Error ? e.message.split('\n')[0] : e}`)
  }
}

const dictated = 'one, go to store then two eat a bananana and fifth, go to bed'

check('dictation becomes three items with notes for the spelling fix and numbering gap', () => {
  const requirements = [
    { label: '1.', text: 'Go to store', children: [], note: '' },
    { label: '2.', text: 'Eat a banana', children: [], note: 'Fixed "bananana".' },
    { label: '3.', text: 'Go to bed', children: [], note: 'Dictated as "fifth".' },
  ]
  const { tree, notes } = splitNotes({ requirements })
  assert.deepEqual(tree, [
    { label: '1.', text: 'Go to store', children: [] },
    { label: '2.', text: 'Eat a banana', children: [] },
    { label: '3.', text: 'Go to bed', children: [] },
  ])
  assert.deepEqual(notes, [
    { path: '1', label: '2.', note: 'Fixed "bananana".' },
    { path: '2', label: '3.', note: 'Dictated as "fifth".' },
  ])
  assert.deepEqual(checkPrepared(dictated, tree), {
    removedWords: ['then', 'bananana', 'and'],
    addedWords: ['banana'],
    consumedNumbers: ['one', 'two', 'fifth'],
    roundTrips: true,
    ok: false,
  })
})

check('nested notes locate the item even when two parents use the same label', () => {
  const prepared: Array<PreparedNode> = ['Pack', 'Wash'].map((text, index) => ({
    label: `${index + 1}.`, text, note: '',
    children: [{ label: 'a.', text: 'Clothes', note: index ? 'Guessed nesting.' : '' }],
  }))
  const { tree, notes } = splitNotes(prepared)
  assert.deepEqual(notes, [{ path: '1.0', label: 'a.', note: 'Guessed nesting.' }])
  assert.deepEqual(tree[1].children, [{ label: 'a.', text: 'Clothes', children: [] }])
  assert.deepEqual(requirementListSchema.parse(tree), tree)
})

check('dropping a requirement reports every missing occurrence', () => {
  const report = checkPrepared('1. Pack socks\n2. Pack two maps', parseRequirements('1. Pack socks'))
  assert.deepEqual(report, {
    removedWords: ['pack', 'maps'], consumedNumbers: ['two'], addedWords: [], roundTrips: true, ok: false,
  })
})

check('inventing a requirement reports the added words, including quantities', () => {
  const report = checkPrepared('1. Pack socks', parseRequirements('1. Pack socks\n2. Pack 3 maps'))
  assert.deepEqual(report, {
    addedWords: ['pack', '3', 'maps'], removedWords: [], consumedNumbers: [], roundTrips: true, ok: false,
  })
})

check('an unreadable label or changed nesting fails the round trip', () => {
  const tree = parseRequirements('1. Pack\na. Clothes')
  tree[0].children[0].label = 'next!'
  assert.equal(checkPrepared('Pack clothes', tree).roundTrips, false)
  tree[0].children[0].label = '2.'
  assert.deepEqual(checkPrepared('Pack clothes', tree), {
    addedWords: [], removedWords: [], consumedNumbers: [], roundTrips: false, ok: false,
  })
})

check('clean outlines round-trip with quantities, connectors and marked children intact', () => {
  const source = '1.Pack two bags and 3 maps\n2a. Bring the first bag, then leave\n(1) Walk 2.5 miles'
  const tree = parseRequirements(source)
  assert.deepEqual(checkPrepared(source, tree), {
    addedWords: [], removedWords: [], consumedNumbers: [], roundTrips: true, ok: true,
  })
  const report = checkPrepared(source.replace('two bags and 3 maps', 'twenty bags or 4 maps'), tree)
  assert.deepEqual(report.addedWords, ['two', 'and', '3'])
  assert.deepEqual(report.removedWords, ['or'])
  assert.deepEqual(report.consumedNumbers, ['twenty', '4'])
})

check('an invented count is added and the original count is consumed', () => {
  const input = 'Go to bed with two snacks'
  const tree = parseRequirements('1. Go to bed with three snacks')
  assert.deepEqual(checkPrepared(input, tree), {
    addedWords: ['three'], removedWords: [], consumedNumbers: ['two'], roundTrips: true, ok: false,
  })
})

check('a dropped prose count appears only in consumedNumbers and preserves ok', () => {
  const input = '1. Pack 2 bags and two maps and 2 hats'
  const tree = parseRequirements('1. Pack 2 bags and maps and hats')
  assert.deepEqual(checkPrepared(input, tree), {
    addedWords: [], removedWords: [], consumedNumbers: ['two', '2'], roundTrips: true, ok: true,
  })
})

check('the prepared schema differs only by one required note at each node depth', () => {
  interface NodeSchema {
    properties: { note?: { type: string }; children?: { items: NodeSchema } }
    required: Array<string>
  }
  for (const depth of [1, 2, 3, 5]) {
    const schema = depth === 3 ? prepareJsonSchema() : prepareJsonSchema(depth)
    const { requirements } = schema.properties as { requirements: { items: NodeSchema } }
    let node: NodeSchema | undefined = requirements.items
    let levels = 0
    while (node) {
      assert.equal(node.properties.note?.type, 'string')
      assert.equal(node.required.filter(key => key === 'note').length, 1)
      delete node.properties.note
      node.required = node.required.filter(key => key !== 'note')
      levels += 1
      node = node.properties.children?.items
    }
    assert.equal(levels, depth)
    assert.deepEqual(schema, requirementJsonSchema(depth))
  }
})

check('rules put fidelity first and keep then-only boundaries together for review', () => {
  const rules = prepareRules()
  assert.deepEqual(rules.match(/^\d\. [A-Z ]+\./gm), [
    '1. KEEP EVERY REQUIREMENT AND ITS SPECIFICS.', '2. FIND THE STRUCTURE.',
    '3. CLOSE NUMBERING GAPS.', '4. FLAG GUESSES.', '5. RETURN A CLEAN NUMBERED OUTLINE UNCHANGED.',
  ])
  assert.match(rules, /"Then" never starts a new item on its own/)
  assert.match(rules, /one item and add a note suggesting a split/)
})

check('the system prompt includes the caller task, ordered rules and worked example', () => {
  const task = 'Prepare a checklist for the trip.'
  const prompt = prepareSystemPrompt({ task })
  assert.ok(prompt.startsWith(task))
  assert.ok(prompt.includes(prepareRules()))
  assert.ok(prompt.includes(dictated))
  assert.ok(prompt.includes([
    '1. Go to store',
    '2. Eat a banana   [Fixed "bananana".]',
    '3. Go to bed   [Dictated as "fifth".]',
  ].join('\n')))
})

for (const f of failures) console.error(`  ✗ ${f}`)
console.log(`${passed} passed, ${failures.length} failed`)
if (failures.length) process.exit(1)
