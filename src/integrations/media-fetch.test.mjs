import assert from 'node:assert/strict'
import test from 'node:test'

import {
  MAX_TRANSCRIBE_BYTES,
  MEDIA_ALLOWED_HOSTS,
  downloadForTranscription,
  downloadMedia,
} from './media-fetch.mjs'

function serving({body = 'x', contentType = 'audio/mpeg', status = 200, headers = {}} = {}) {
  const calls = []
  const impl = async (url) => {
    calls.push(url)
    return new Response(body, {
      status,
      headers: {'content-type': contentType, ...headers},
    })
  }
  impl.calls = calls
  return impl
}

test('files may only come from the two places files actually come from', () => {
  assert.deepEqual([...MEDIA_ALLOWED_HOSTS].sort(), [
    'cdninstagram.com',
    'fbcdn.net',
    'cdn.sanity.io',
    'sanity.io',
  ].sort())
})

test('a download from an allowed host succeeds and reports its type', async () => {
  const impl = serving({body: 'audio-bytes', contentType: 'audio/mpeg'})
  const result = await downloadMedia({
    url: 'https://scontent.cdninstagram.com/v/audio.mp3?signed=1',
    expect: 'audio',
    fetchImpl: impl,
  })

  assert.equal(new TextDecoder().decode(result.bytes), 'audio-bytes')
  assert.equal(result.contentType, 'audio/mpeg')
  assert.equal(result.filename, 'source.mp3', 'the name is derived from the type, not the URL')
})

test('a URL from anywhere else is refused, and no request is made', async () => {
  for (const url of [
    'https://evil.example/audio.mp3',
    'https://169.254.169.254/latest/meta-data/',
    'http://cdninstagram.com/audio.mp3',
    'https://cdninstagram.com.evil.example/audio.mp3',
    'file:///etc/passwd',
  ]) {
    const impl = serving()
    await assert.rejects(
      () => downloadMedia({url, fetchImpl: impl}),
      (error) => {
        assert.equal(error.code, 'media_unsupported', url)
        assert.equal(error.retryable, false, 'a refused host is not a transient condition')
        return true
      },
      url,
    )
    assert.equal(impl.calls.length, 0, `a request was made for ${url}`)
  }
})

test('the filename never carries anything from the URL', async () => {
  const result = await downloadMedia({
    url: 'https://scontent.cdninstagram.com/v/t1/secret-signature-abc123.mp4?oh=deadbeef',
    fetchImpl: serving({contentType: 'video/mp4'}),
  })
  assert.equal(result.filename, 'source.mp4')
  assert.doesNotMatch(result.filename, /secret|deadbeef/)
})

test('a response of the wrong kind is refused', async () => {
  await assert.rejects(
    () =>
      downloadMedia({
        url: 'https://cdn.sanity.io/files/x/y.pdf',
        expect: 'audio',
        fetchImpl: serving({contentType: 'application/pdf'}),
      }),
    (error) => error.code === 'media_unsupported',
  )

  await assert.rejects(
    () =>
      downloadMedia({
        url: 'https://scontent.cdninstagram.com/v/thumb.mp4',
        expect: 'image',
        fetchImpl: serving({contentType: 'video/mp4'}),
      }),
    (error) => error.code === 'media_unsupported',
  )
})

test('a file over the transcription limit is refused as too large', async () => {
  const impl = serving({
    contentType: 'audio/mpeg',
    headers: {'content-length': String(MAX_TRANSCRIBE_BYTES + 1)},
  })

  await assert.rejects(
    () =>
      downloadForTranscription({
        url: 'https://scontent.cdninstagram.com/v/long.mp3',
        fetchImpl: impl,
      }),
    (error) => {
      assert.equal(error.code, 'media_too_large')
      assert.match(error.message, /transcript/i)
      return true
    },
  )
})

test('an upstream failure is retryable', async () => {
  await assert.rejects(
    () =>
      downloadMedia({
        url: 'https://scontent.cdninstagram.com/v/gone.mp3',
        fetchImpl: serving({status: 503}),
      }),
    (error) => {
      assert.equal(error.code, 'media_download_failed')
      assert.equal(error.retryable, true)
      assert.doesNotMatch(error.message, /503/)
      return true
    },
  )
})
