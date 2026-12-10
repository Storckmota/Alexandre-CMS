import {ThemeProvider} from '@sanity/ui'
import type {LayoutProps} from 'sanity'

import {aringlebTheme} from './theme'

/** Client mode is light by policy, independent of OS or persisted preference. */
export function ClientLayout(props: LayoutProps) {
  return (
    <ThemeProvider scheme="light" theme={aringlebTheme}>
      {props.renderDefault(props)}
    </ThemeProvider>
  )
}
