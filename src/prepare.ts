import { parseRequirements, readMarker } from './parse.js'
import { flatten, requirementJsonSchema, toText, withIds } from './tree.js'
import type { RequirementInput } from './tree.js'

/**
 * Prepare rough dictation for an outline editor. The caller supplies the task,
 * sends the prompt and schema to its model, and shows the notes before saving.
 *
 * ## Why the order is load-bearing
 *
 * Finding a tidy outline is secondary to keeping what the speaker asked for.
 * A pause before "then" can sound like another item. Splitting there would turn
 * a guess into a requirement. Keep the words together and leave the decision
 * in a note. Likewise, close a gap only in the labels: "fifth" can become "3."
 * while "five miles" in the same breath must survive in the prose.
 */
export function prepareRules(): string {
  return `1. KEEP EVERY REQUIREMENT AND ITS SPECIFICS. Never add, drop, merge or reorder requirements. Preserve counts, quantities, names and ALL-CAPS emphasis exactly. Capitalise the first word. This needs no note. Fix only obvious transcription errors such as "bananana" for "banana".

2. FIND THE STRUCTURE. Only explicit numbers start an item, including digits and spoken or written numbers such as "one", "two", "first", "second" and "fifth". "Then" never starts a new item on its own. Immediately before an explicit number, "then" is a connector and needs no note. Where "then" or a similar word suggests a boundary, keep the words in one item and add a note suggesting a split. Put indented or sub-numbered items in "children", using labels such as "a." and "(1)". Put the marker in "label" and the prose in "text".

3. CLOSE NUMBERING GAPS. Renumber the items in order (1, 2, 3). Note each gap you close, for example "dictated as 'fifth'".

4. FLAG GUESSES. Use a short "note" to explain each correction or uncertainty, including fixed words, closed gaps, guessed nesting and suggested splits. Leave the note empty for routine marker formatting, first-word capitalisation and unchanged items.

5. RETURN A CLEAN NUMBERED OUTLINE UNCHANGED. People edit prepared outlines and send them through again. Preserve their labels, wording and nesting, with empty notes.`
}

/** At the schema's depth limit a leaf has no children field. */
export interface PreparedNode extends Omit<RequirementInput, 'children'> {
  note: string
  children?: Array<PreparedNode>
}

interface NodeSchema {
  properties: Record<string, unknown> & { children?: { items: NodeSchema } }
  required: Array<string>
}

/** Add the preview field to each node in a fresh copy of the base schema. */
export function prepareJsonSchema(maxDepth = 3): Record<string, unknown> {
  const schema = requirementJsonSchema(maxDepth)
  const { requirements } = schema.properties as { requirements: { items: NodeSchema } }
  let node: NodeSchema | undefined = requirements.items
  while (node) {
    node.properties.note = { type: 'string', description: 'Short review note. Empty when unchanged.' }
    node.required.push('note')
    node = node.properties.children?.items
  }
  return schema
}

/** Pair this prompt with prepareJsonSchema() for structured output. */
export function prepareSystemPrompt({ task }: { task: string }): string {
  return `${task}

You are given rough, typed or dictated text. Return a requirement tree with a review note on each item. Follow these rules in priority order.

${prepareRules()}

Example input:
one, go to store then two eat a bananana and fifth, go to bed

Prepared outline (bracketed text goes in "note"; otherwise use an empty string):
1. Go to store
2. Eat a banana   [Fixed "bananana".]
3. Go to bed   [Dictated as "fifth".]`
}

interface PrepareNote {
  path: string
  label: string
  note: string
}

/** Paths are zero-based sibling indices joined by dots, e.g. "0.1". */
export function splitNotes(prepared: { requirements: Array<PreparedNode> } | Array<PreparedNode>) {
  const notes: Array<PrepareNote> = []
  function visit(nodes: Array<PreparedNode>, prefix: string): Array<RequirementInput> {
    return nodes.map(({ label, text, children, note }, index) => {
      const path = prefix + index
      if (note) notes.push({ path, label, note })
      return { label, text, children: visit(children ?? [], path + '.') }
    })
  }
  const tree = visit(Array.isArray(prepared) ? prepared : prepared.requirements, '')
  return { tree, notes }
}

const wordPattern = /[\p{L}\p{N}\p{M}]+/gu

function words(text: string): Array<string> {
  return text.toLowerCase().match(wordPattern) ?? []
}

const numberWords = new Set([
  'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty',
  'first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth twentieth',
].join(' ').split(' '))

function inputWords(input: string): Array<string> {
  return input.split(/\r?\n/).flatMap((line) => {
    const source = line.trim()
    return words(readMarker(source)?.rest ?? source)
  })
}

function isNumberToken(word: string): boolean {
  return numberWords.has(word) || /^\d+$/.test(word)
}

/** Multiset subtraction keeps repeated words and reports them in source order. */
function missingFrom(source: Array<string>, other: Array<string>): Array<string> {
  const counts = new Map<string, number>()
  for (const word of other) counts.set(word, (counts.get(word) ?? 0) + 1)
  return source.filter((word) => {
    const count = counts.get(word) ?? 0
    if (!count) return true
    counts.set(word, count - 1)
    return false
  })
}

/**
 * The check never consults the output to decide what to ignore in the input.
 * Compare word counts after stripping each input line's leading written marker.
 * Added words (including invented counts) and removed prose flag a rewrite.
 * A count dropped from mid-sentence prose shows up only in consumedNumbers,
 * alongside numbers read as markers. The app shows that list even when ok is true.
 */
export function checkPrepared(input: string, tree: Array<RequirementInput>) {
  const rows = flatten(tree)
  const parsed = flatten(parseRequirements(toText(withIds(tree))))
  const roundTrips = rows.length === parsed.length && rows.every(({ depth, requirement }, index) => {
    const row = parsed[index]
    return depth === row.depth && requirement.label === row.requirement.label &&
      requirement.text === row.requirement.text
  })
  const before = inputWords(input)
  const after = rows.flatMap(({ requirement }) => words(requirement.text))
  const addedWords = missingFrom(after, before)
  const missing = missingFrom(before, after)
  const consumedNumbers = missing.filter(isNumberToken)
  const removedWords = missing.filter(word => !isNumberToken(word))
  const ok = roundTrips && addedWords.length === 0 && removedWords.length === 0
  return { roundTrips, addedWords, removedWords, consumedNumbers, ok }
}
