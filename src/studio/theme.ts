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
  background: {light: ARINGLEB_COLORS.surface, dark: ARINGLEB_COLORS.pineDeep},
  contrast: 95,
})
