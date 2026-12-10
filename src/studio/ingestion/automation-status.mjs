export const AUTOMATION_CHECK_STALE_MS = 10 * 60 * 1000

export function isAutomationCheckStale(value, now = Date.now()) {
  const date = value?.checkedAt || value?._updatedAt
  const checkedAt = Date.parse(date)
  return !Number.isFinite(checkedAt) || now - checkedAt > AUTOMATION_CHECK_STALE_MS
}

export function automationMessage(processing, publishing, now = Date.now()) {
  if (
    !processing ||
    processing.processingServiceActive === false ||
    (processing.status === 'queued' && isAutomationCheckStale(processing, now))
  ) {
    return {tone: 'critical', text: 'Processing service is not active'}
  }
  if (!processing.articleGenerationConfigured) {
    return {tone: 'caution', text: 'Article generation needs configuration'}
  }
  if (processing.status !== 'connected') {
    return {tone: 'caution', text: 'Instagram needs connection'}
  }
  if (!processing.autoPublishEnabled || !publishing?.publishingConfigured) {
    return {tone: 'caution', text: 'Publishing connection needs configuration'}
  }
  return {tone: 'positive', text: 'Automation ready'}
}
