import type {CurrentUser} from 'sanity'

const WRITE_ROLES = new Set(['administrator', 'editor'])

export function canUseIngestion(user: Pick<CurrentUser, 'roles'> | null | undefined): boolean {
  return Boolean(user?.roles?.some((role) => WRITE_ROLES.has(role.name.toLowerCase())))
}

