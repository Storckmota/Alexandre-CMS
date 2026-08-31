/**
 * Field ownership for socialPost documents.
 *
 * This module is the single source of truth for which fields belong to the
 * sync and which belong to a human. Everything that writes to a socialPost
 * goes through the helpers here, so "the sync cannot touch editorial fields"
 * is a property of the code rather than a rule someone has to remember.
 */

/** Written by the sync. Shown read-only in the Studio. */
export const MACHINE_FIELDS = Object.freeze([
  'platform',
  'externalId',
  'mediaType',
  'caption',
  'permalink',
  'publishedAt',
  'cover',
])

/** Written by a human. The sync never sets, clears or reads these to decide anything. */
export const EDITORIAL_FIELDS = Object.freeze(['title', 'subtitle', 'featured', 'archived'])

/** Applied once, when the document is first created. Never re-applied. */
export const EDITORIAL_DEFAULTS = Object.freeze({
  title: '',
  subtitle: '',
  featured: false,
  archived: false,
})

/** Machine fields that identify the document. Set at creation, never updated. */
export const IMMUTABLE_FIELDS = Object.freeze(['platform', 'externalId'])

/**
 * Machine fields set at creation and never updated afterwards.
 *
 * `cover` is here because platform media is immutable — the cover of a
 * published post does not change — and re-uploading the same image on every
 * run would burn asset storage and create a new document revision every few
 * hours for no gain.
 */
export const WRITE_ONCE_FIELDS = Object.freeze(['cover'])

/** The only fields a patch may ever contain. */
export const PATCHABLE_FIELDS = Object.freeze(
  MACHINE_FIELDS.filter(
    (field) => !IMMUTABLE_FIELDS.includes(field) && !WRITE_ONCE_FIELDS.includes(field),
  ),
)

// Structural guarantee, checked when the module loads: a field cannot be owned
// by both sides. If someone adds a name to the wrong list, nothing that imports
// this module will start.
const overlap = MACHINE_FIELDS.filter((field) => EDITORIAL_FIELDS.includes(field))
if (overlap.length > 0) {
  throw new Error(
    `field-ownership: fields claimed by both machine and editorial: ${overlap.join(', ')}`,
  )
}

/** True when `field` belongs to a human. */
function isEditorialField(field) {
  return EDITORIAL_FIELDS.includes(field)
}

/**
 * Keep only the machine fields of `source`, dropping everything else.
 *
 * Anything unknown is dropped rather than passed through, so a new field
 * appearing in an API payload can never reach the document unreviewed.
 */
export function pickMachineFields(source) {
  const out = {}
  for (const field of MACHINE_FIELDS) {
    if (source != null && Object.prototype.hasOwnProperty.call(source, field)) {
      out[field] = source[field]
    }
  }
  return out
}

/**
 * Keep only the fields a patch is allowed to contain.
 * Drops editorial fields, identity fields and write-once fields alike.
 */
export function pickPatchableFields(source) {
  const out = {}
  for (const field of PATCHABLE_FIELDS) {
    if (source != null && Object.prototype.hasOwnProperty.call(source, field)) {
      out[field] = source[field]
    }
  }
  return out
}

/**
 * Belt and braces. `pickPatchableFields` already makes an editorial field
 * impossible to include; this throws loudly if one ever appears anyway, so a
 * future refactor that builds a patch some other way fails fast and visibly.
 */
export function assertNoEditorialFields(payload, context = 'payload') {
  const offenders = Object.keys(payload || {}).filter((field) => isEditorialField(field))
  if (offenders.length > 0) {
    throw new Error(
      `${context}: refusing to write editorial field(s) owned by a human: ${offenders.join(', ')}`,
    )
  }
  return payload
}
