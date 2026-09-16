import {Box, Button, Card, Flex, Stack, Text} from '@sanity/ui'
import {useCallback} from 'react'
import {useWorkspace} from 'sanity'

/** Client navbar: brand plus the signed-in account, without document controls. */
export function ClientNavbar() {
  const workspace = useWorkspace()
  const currentUser = workspace.currentUser
  const displayName = currentUser?.name || currentUser?.email || 'Account'
  const signOut = useCallback(async () => workspace.auth.logout?.(), [workspace.auth])

  return (
    <Card borderBottom padding={[2, 3]} tone="default">
      <Flex align="center" gap={3} justify="space-between">
        <Flex align="center" gap={3} style={{minWidth: 0}}>
          <Card
            aria-hidden="true"
            padding={2}
            radius={2}
            style={{background: '#0b4a32', color: '#f5f6f3', flexShrink: 0}}
          >
            <Text size={1} weight="semibold">A—R</Text>
          </Card>
          <Stack gap={1} style={{minWidth: 0}}>
            <Text size={1} weight="semibold">Alexander Ringleb</Text>
            <Text muted size={0} textOverflow="ellipsis">Create article</Text>
          </Stack>
        </Flex>
        <Box flex="none">
          <details id="client-account-menu" style={{position: 'relative'}}>
            <summary
              aria-label={`Open account menu for ${displayName}`}
              style={{cursor: 'pointer', minHeight: 40, padding: '10px 8px'}}
            >
              Account
            </summary>
            <Card
              padding={3}
              radius={2}
              shadow={2}
              style={{minWidth: 220, position: 'absolute', right: 0, top: 'calc(100% + 8px)', zIndex: 10}}
            >
              <Stack gap={3}>
                <Stack gap={2}>
                  <Text size={1} weight="semibold">{displayName}</Text>
                  {currentUser?.email ? <Text muted size={0} textOverflow="ellipsis">{currentUser.email}</Text> : null}
                </Stack>
                <Button onClick={signOut} text="Sign out" tone="critical" />
              </Stack>
            </Card>
          </details>
        </Box>
      </Flex>
    </Card>
  )
}
