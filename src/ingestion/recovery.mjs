import {IN_FLIGHT_STATUSES, STATUS, canRequeue} from './states.mjs'
// Worker hard limit: 900 seconds. Recovery waits twice that lifetime.
// Stop manual CLI workers first. Subsequent writes are fenced by revision.
export const STALE_LOCK_MS = 30 * 60 * 1000
export function canRecover(job, now = Date.now()) {
  const time = Date.parse(job?.lockedAt)
  return IN_FLIGHT_STATUSES.includes(job?.status) && Number.isFinite(time) && now-time > STALE_LOCK_MS
}
export function requeuePatch(job, {now = Date.now(), recover = false} = {}) {
  if (!job?._rev || !(recover ? canRecover(job,now) : canRequeue(job))) throw new Error('This job cannot safely be queued now.')
  return {id:job._id,ifRevisionId:job._rev,set:{status:STATUS.QUEUED},unset:['lockedAt','lastError']}
}
