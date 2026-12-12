# requirement-tree

Parse numbered requirement outlines into a tree, and operate on that tree.

Requirements arrive as pasted text — a merit badge, a syllabus, a checklist —
numbered the way people number things:

```
3. Fire as a Management Tool. Discuss with your counselor how prescribed fire is used to accomplish the following:
Resource: Misconceptions and Benefits of Fire (video)
(a) Fuel reduction
(b) Fish and wildlife habitat enhancement
```

`parseRequirements` recovers the structure without touching a word of the prose:

```ts
import { parseRequirements, toText } from 'requirement-tree'

const tree = parseRequirements(pasted)

toText(tree)
// 3. Fire as a Management Tool. Discuss with your counselor how prescribed fire is used to accomplish the following:
//   (a) Fuel reduction
//   (b) Fish and wildlife habitat enhancement
```

## What the parser handles

- **Marker styles** — `1.` `1)` `a.` `a)` `(a)` `(1)` `i.` `(5)(a)`, plus
  `Option A—` word markers. A number can run straight into a word after its
  punctuation (`1.eat`, `1)eat`). The same goes for a lettered sub-item such
  as `2a. Grow` or `2a.Grow`. The next character must be a letter when the
  space is missing, so `2.5 miles` keeps its decimal point.
- **Depth comes from sequence, not from a fixed table of styles.** Real
  outlines reuse their alphabet rather than inventing a style per level, so
  every line asks *does this continue a list that is already open?* — `(b)`
  after `(a)` is a sibling, while `(a)` arriving after `(2)` is starting a new
  sub-list. That reads an outline whose markers cycle:

  ```
  1.                depth 0
    (a)             depth 1
      (1)           depth 2
        (a)         depth 3   <- the alphabet starts over
          (1)       depth 4
  ```

  A parser that pinned `(a)` to depth 1 would have nowhere to put the fourth
  level, and would silently re-parent everything below it.
- **`i.` is disambiguated by context**, and falls out of the same rule. It is
  both roman one and the ninth letter; a list that just passed `h.` is still
  counting letters, and anything else reaching `i.` is starting a roman
  sub-list. Same for `v.` after `u.` and `x.` after `w.`
- **`Option A—` is a marker.** Sources use it where a branch group would
  otherwise collide with the lettered items inside each branch. The separator
  is required, so `Option A is cheaper…` stays prose.
- **Wrapped lines in a marked outline** rejoin the requirement above them, so
  text that broke across lines in the source comes back as one requirement.
- **Wholly unmarked text** stays one item with an empty label by default, so a
  caller can flag a missing marker in an official requirement. For a checklist,
  use `parseRequirements(text, { numberUnmarked: true })` to number each
  top-level line. Indent a line to make it a child of the closest item above
  with less indentation. Children count `a.`, `b.`, `c.`, and deeper levels
  alternate parenthesized numbers and letters. Each parent's count starts fresh.
- **Annotation lines are dropped.** Pasted handbook text carries `Resource: …`
  links under many items; they are reading material, not requirements. A line
  needs both the keyword and a colon, and markers are read first — so
  `(a) Resources: name three` is kept, and `Resources are limited…` is kept.
  Available separately as `stripAnnotations` if you want the cleaned text.
- **Indentation in a marked outline is a tiebreaker** — unindented text parses
  from markers alone. It only settles what markers genuinely cannot: a list
  that restarts at `(a)` where a level already exists, and which of two lists
  open at the same letter an incoming `(c)` belongs to.

## Tree operations

`flatten` · `mapTree` · `updateNode` · `removeNode` · `moveRequirement`
(indent/outdent) · `countNodes` · `isLeaf` · `canIndent` / `canOutdent` ·
`toText` (round-trips back to parseable text) · `withIds`

Also `requirementSchema` / `requirementListSchema` (Zod) and
`requirementJsonSchema()` for handing the shape to a language model as
structured output.

The read-only walks — `countNodes`, `isLeaf`, `flatten` — ask only for
`HasChildren`, so they work on a tree that has not been through `withIds` yet:
scraped JSON, parser output, a fixture. Only the operations that actually
rewrite nodes need the full `RequirementBase`.

## Condensing — `requirement-tree/condense`

A separate entry point, so the main one stays a parser. It exports the **rules**
for shortening a requirement to one printed line without changing what it
requires — as text, for you to pass as a system prompt. No SDK, no API call: the
model, the key and the auth gate stay yours.

```ts
import { condenseSystemPrompt } from 'requirement-tree/condense'
import { requirementJsonSchema } from 'requirement-tree'

const system = condenseSystemPrompt({
  task: 'You reformat merit badge requirements so they fit on a one-page counselor sign-off sheet.',
  maxChars: 110, // the default; narrower forms want less
})
```

Pair it with `requirementJsonSchema()` as the structured-output schema — the two
belong together, since the rules describe that schema's `label`/`text` split in
prose. For a different protocol (a worksheet answered by line number, say),
compose your own prompt around `condenseRules({ unit: 'line' })`.

Rules 1 and 2 (keep every specific; keep every requirement, in place) come
before rule 3 (shorten) on purpose — a model reads instruction order as
priority, and putting the length target first makes it shed counts and
cross-references to hit the target. The source comments record what each rule is
holding back and at what measured rate.

## Preparing rough text — `requirement-tree/prepare`

Give your model the prompt, the rough text, and the structured-output schema.
For “one, go to store then two eat a bananana and fifth, go to bed”, the
prepared outline has three items. The second carries a spelling note and the
third records that the speaker called it “fifth”. A standalone “then” stays
in the prose, with a note if it suggests a split.

```ts
import {
  prepareSystemPrompt, prepareJsonSchema, splitNotes, checkPrepared,
  type PreparedNode,
} from 'requirement-tree/prepare'

const system = prepareSystemPrompt({ task: 'Prepare a grocery checklist for review.' })
const schema = prepareJsonSchema() // defaults to three levels

// Once your model returns its structured output:
function preview(input: string, prepared: { requirements: PreparedNode[] }) {
  const { tree, notes } = splitNotes(prepared)
  return { tree, notes, report: checkPrepared(input, tree) }
}
```

Each node has a required string `note`. Use an empty string when only the
first word was capitalised or the item came back unchanged. `splitNotes` also
accepts the requirements array directly. It returns a tree ready for
`requirementListSchema` and the nonempty notes in outline order. Each note has a
label and a zero-based path such as `0.1` for the first item's second child.

Show `addedWords`, `removedWords` and `consumedNumbers` beside the notes before
saving. The check strips the leading written marker from each input line and
compares case-insensitive word counts against the tree's texts. An invented
count appears in `addedWords`. A number missing from the output appears in
`consumedNumbers`, whether the model treated it as a marker or dropped a count
from the middle of a sentence. Review that list even when `ok` is true.

`ok` requires empty `addedWords` and `removedWords` and a successful
`roundTrips` check, which prints and reparses the tree to verify its labels,
text and nesting. Call `prepareRules()` for the ordered rules on their own.

## Extending the node type

Every operation is generic over your node type, so fields you add survive:

```ts
import type { RequirementBase } from 'requirement-tree'

interface SheetRequirement extends RequirementBase<SheetRequirement> {
  signable?: boolean // e.g. "this row prints a signature rule"
}

const rows = updateNode(mine, id, { signable: true }) // still SheetRequirement[]
```

`parseRequirements` returns the plain `Requirement[]` — it has no way to invent
your fields. Adopt it with an annotation (or by passing it into a typed
parameter, which most call sites do anyway):

```ts
const rows: Array<SheetRequirement> = parseRequirements(pasted)
```

Without that, TypeScript infers the base type and rejects your own fields on
the next `updateNode`.

## Install

```bash
pnpm add github:Quincy-Friends-of-Scouting/requirement-tree
```

## Development

```bash
pnpm install
pnpm test        # parser checks — synthetic fixtures, no framework
pnpm typecheck
pnpm build       # dist/ with .d.ts; `prepare` runs the same tsc on install, no pnpm needed
```

Fixtures are invented rather than copied from real requirement text, so the
suite carries nothing that is not ours to relicense.

## License

MIT — see [LICENSE](LICENSE).
