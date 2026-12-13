/**
 * Single source of truth for boom verdict vocabulary, glyph shapes, and colour tokens.
 */
import type { CatalogVerdict } from '@/data/types'
import type { GlyphName } from './Glyph'
import { palette } from './palette'

export interface VerdictMeta {
  verdict: CatalogVerdict
  title: string
  shortLabel: string
  glyph: GlyphName
  colorVar: string
  hex: string
  description: string
}

export const VERDICT_META: Record<CatalogVerdict, VerdictMeta> = {
  sonic_boom: {
    verdict: 'sonic_boom',
    title: 'Sonic boom',
    shortLabel: 'BOOM',
    glyph: 'sonic_boom',
    colorVar: 'var(--signal)',
    hex: palette.signal,
    description: 'Supersonic track fits multi-station acoustic moveout with high confidence.',
  },
  likely_boom: {
    verdict: 'likely_boom',
    title: 'Likely boom',
    shortLabel: 'LIKELY',
    glyph: 'likely_boom',
    colorVar: 'var(--signal)',
    hex: palette.signal,
    description: 'Consistent with a supersonic shock cone, with fewer stations or wider uncertainty fan.',
  },
  earthquake: {
    verdict: 'earthquake',
    title: 'Seismic event',
    shortLabel: 'QUAKE',
    glyph: 'earthquake',
    colorVar: 'var(--ice)',
    hex: palette.ice,
    description: 'Seismic wave speed (> 3 km/s) or USGS catalog match; not an airborne shock.',
  },
  unresolved: {
    verdict: 'unresolved',
    title: 'Unresolved signal',
    shortLabel: 'UNRESOLVED',
    glyph: 'not_a_boom',
    colorVar: 'var(--bone-2)',
    hex: palette.bone,
    description: 'The observations support more than one explanation. Inspect the experimental fit to see why it falls short.',
  },
  not_a_boom: {
    verdict: 'not_a_boom',
    title: 'Point acoustic',
    shortLabel: 'OTHER',
    glyph: 'not_a_boom',
    colorVar: 'var(--bone-2)',
    hex: palette.bone,
    description: 'Localized point source (surface blast, quarry shot, or thunder) moving near sound speed.',
  },
}
