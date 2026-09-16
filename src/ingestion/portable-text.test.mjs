import assert from 'node:assert/strict'
import test from 'node:test'

import {
  portableTextToPlainText,
  sanitizeHref,
  sectionsToPortableText,
} from './portable-text.mjs'

const SECTIONS = [
  {type: 'paragraph', text: 'The maintenance is the product.'},
  {type: 'h2', text: 'What owners buy'},
  {type: 'h3', text: 'A note on reserves'},
  {type: 'blockquote', text: 'Nobody cares about the marble.'},
  {type: 'bulletList', items: ['Elevators', 'Water']},
  {type: 'numberedList', items: ['Read the study', 'Read it again']},
]

test('every section kind maps to the blocks the article schema allows', () => {
  const blocks = sectionsToPortableText(SECTIONS)

  assert.deepEqual(
    blocks.map((block) => [block.style, block.listItem ?? null]),
    [
      ['normal', null],
      ['h2', null],
      ['h3', null],
      ['blockquote', null],
      ['normal', 'bullet'],
      ['normal', 'bullet'],
      ['normal', 'number'],
      ['normal', 'number'],
    ],
  )
})

test('the output is valid Portable Text', () => {
  for (const block of sectionsToPortableText(SECTIONS)) {
    assert.equal(block._type, 'block')
    assert.equal(typeof block._key, 'string')
    assert.notEqual(block._key, '')
    assert.deepEqual(block.markDefs, [])
    assert.equal(block.children.length, 1)
    assert.equal(block.children[0]._type, 'span')
    assert.deepEqual(block.children[0].marks, [])
    assert.equal(typeof block.children[0].text, 'string')
  }
})

test('every key is unique, including across a list that became several blocks', () => {
  const blocks = sectionsToPortableText(SECTIONS)
  const keys = blocks.flatMap((block) => [block._key, ...block.children.map((c) => c._key)])
  assert.equal(new Set(keys).size, keys.length)
})

test('the same sections always produce the same blocks', () => {
  // Deterministic keys are what let a rerun recognise an unchanged draft. A
  // random key generator here would make every run look like a change.
  assert.deepEqual(sectionsToPortableText(SECTIONS), sectionsToPortableText(SECTIONS))
})

test('a generated article carries no mark definitions to sanitise', () => {
  // The model is never asked for links, so there is no annotation surface at
  // all on a generated body. Links only exist where a human added one.
  const blocks = sectionsToPortableText(SECTIONS)
  assert.ok(blocks.every((block) => block.markDefs.length === 0))
})

test('empty sections and empty list items are dropped, not written as blanks', () => {
  const blocks = sectionsToPortableText([
    {type: 'paragraph', text: '   '},
    {type: 'paragraph', text: 'Real.'},
    {type: 'bulletList', items: ['', '  ', 'Also real']},
    {type: 'bulletList', items: []},
  ])
  assert.deepEqual(
    blocks.map((block) => block.children[0].text),
    ['Real.', 'Also real'],
  )
})

test('spoken whitespace is collapsed', () => {
  const [block] = sectionsToPortableText([{type: 'paragraph', text: '  two\n\nlines   here  '}])
  assert.equal(block.children[0].text, 'two lines here')
})

test('an unknown section type is refused rather than silently dropped', () => {
  assert.throws(() => sectionsToPortableText([{type: 'table', text: 'x'}]), /unknown section type/)
  assert.throws(() => sectionsToPortableText('nope'), TypeError)
})

test('only http, https, mailto and tel survive link sanitisation', () => {
  assert.equal(sanitizeHref('https://example.com/a'), 'https://example.com/a')
  assert.equal(sanitizeHref(' mailto:alex@aringleb.com '), 'mailto:alex@aringleb.com')
  assert.equal(sanitizeHref('tel:+13055550100'), 'tel:+13055550100')

  for (const hostile of [
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'data:text/html;base64,PHNjcmlwdD4=',
    'vbscript:msgbox(1)',
    'file:///etc/passwd',
    'not a url',
    '',
    null,
  ]) {
    assert.equal(sanitizeHref(hostile), null, String(hostile))
  }
})

test('plain text can be recovered for length checks', () => {
  const text = portableTextToPlainText(sectionsToPortableText(SECTIONS))
  assert.match(text, /The maintenance is the product\./)
  assert.equal(portableTextToPlainText(null), '')
})
