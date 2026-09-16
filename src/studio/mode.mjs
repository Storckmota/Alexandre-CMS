export const STUDIO_MODES = Object.freeze({
  CLIENT: 'client',
  ADMIN: 'admin',
})

export function resolveStudioMode(value) {
  const normalized = String(value ?? '').trim().toLowerCase()
  if (!normalized) return STUDIO_MODES.CLIENT
  if (normalized === STUDIO_MODES.CLIENT || normalized === STUDIO_MODES.ADMIN) return normalized
  throw new Error(
    `Invalid SANITY_STUDIO_MODE "${value}". Expected "client" or "admin". ` +
      'This public variable selects Studio surfaces; it is not an authorization control.',
  )
}

export function toolNamesForMode(mode, enableVision = false) {
  if (mode === STUDIO_MODES.CLIENT) return ['ingestion']
  return ['ingestion', 'structure', ...(enableVision ? ['vision'] : [])]
}

export function toolsForMode(tools, mode, enableVision = false) {
  const names = toolNamesForMode(mode, enableVision)
  const byName = new Map(tools.map((tool) => [tool.name, tool]))
  return names.map((name) => byName.get(name)).filter(Boolean)
}
