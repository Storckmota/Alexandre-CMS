import assert from 'node:assert/strict'
import test from 'node:test'

import {emptyForm, submitIngestion} from './submit.ts'

test('submitting the same valid form creates exactly one job', async () => {
  const documents = new Map()
  let creates = 0
  const client = {
    getDocument: async (id) => documents.get(id),
    createIfNotExists: async (document) => {
      creates += 1
      if (!documents.has(document._id)) documents.set(document._id, document)
      return documents.get(document._id)
    },
    assets: {upload: async () => assert.fail('this fixture has no uploads')},
  }
  const form = emptyForm('stable-submission-key')
  form.suppliedTranscript = 'A sufficiently detailed source transcript. '.repeat(4)

  assert.equal((await submitIngestion(client, form)).created, true)
  assert.equal((await submitIngestion(client, form)).created, false)
  assert.equal(creates, 1)
  assert.equal(documents.size, 1)
})
