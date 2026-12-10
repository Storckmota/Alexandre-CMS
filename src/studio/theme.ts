import {buildTheme} from '@sanity/themer'

export const ARINGLEB_COLORS = Object.freeze({
  paper: '#eceeeb',
  paperDeep: '#dfe3df',
  surface: '#f5f6f3',
  surfaceMuted: '#e6e9e5',
  text: '#191d1a',
  textMuted: '#4d5851',
  pine: '#0b4a32',
  pineDeep: '#10291f',
  gold: '#7a6135',
})

export const aringlebTheme = buildTheme({
  accent: ARINGLEB_COLORS.pine,
  text: ARINGLEB_COLORS.text,
  // The client layout forces light. Keeping the fallback dark palette light as
  // well prevents the login shell flashing black before that layout mounts.
  background: {light: ARINGLEB_COLORS.surface, dark: ARINGLEB_COLORS.surface},
  contrast: 95,
})
