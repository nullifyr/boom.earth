/**
 * Custom 1px-stroke SVG glyphs — the ONLY icon set used in boom. (DESIGN.md §1–2).
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
import type { ReactNode } from 'react'

export type GlyphName =
  | 'sonic_boom' // ◆ filled diamond
  | 'likely_boom' // ◇ outline diamond
  | 'not_a_boom' // ○ outline circle
  | 'earthquake' // ◎ ring with center dot
  | 'station' // · dot
  | 'quiet' // ○ small outline circle
  | 'reticle'
  | 'arrow-right'
  | 'arrow-left'
  | 'close'
  | 'play'
  | 'pause'
  | 'replay'
  | 'audio'
  | 'stop'
  | 'search'

interface Props {
  name: GlyphName
  size?: number
  color?: string
  className?: string
  title?: string
}

export function Glyph({ name, size = 14, color = 'currentColor', className, title }: Props) {
  const s = { stroke: color, strokeWidth: 1, fill: 'none', vectorEffect: 'non-scaling-stroke' as const }
  const f = { fill: color }
  let body: ReactNode

  switch (name) {
    case 'sonic_boom':
      body = <path d="M8 2.5 13.5 8 8 13.5 2.5 8Z" {...f} />
      break
    case 'likely_boom':
      body = <path d="M8 2.5 13.5 8 8 13.5 2.5 8Z" {...s} />
      break
    case 'not_a_boom':
      body = <circle cx="8" cy="8" r="4.5" {...s} />
      break
    case 'earthquake':
      body = (
        <>
          <circle cx="8" cy="8" r="5" {...s} />
          <circle cx="8" cy="8" r="1.6" {...f} />
        </>
      )
      break
    case 'station':
      body = <circle cx="8" cy="8" r="1.6" {...f} />
      break
    case 'quiet':
      body = <circle cx="8" cy="8" r="3.4" {...s} />
      break
    case 'reticle':
      body = (
        <>
          <circle cx="8" cy="8" r="4.5" {...s} />
          <path d="M8 0.5v3M8 12.5v3M0.5 8h3M12.5 8h3" {...s} />
          <circle cx="8" cy="8" r="1" {...f} />
        </>
      )
      break
    case 'arrow-right':
      body = <path d="M2.5 8h11M9.5 4l4 4-4 4" {...s} />
      break
    case 'arrow-left':
      body = <path d="M13.5 8h-11M6.5 4l-4 4 4 4" {...s} />
      break
    case 'close':
      body = <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" {...s} />
      break
    case 'play':
      body = <path d="M4.5 3v10l8.5-5z" {...f} />
      break
    case 'pause':
      body = (
        <>
          <rect x="4" y="3" width="2.5" height="10" {...f} />
          <rect x="9.5" y="3" width="2.5" height="10" {...f} />
        </>
      )
      break
    case 'replay':
      body = (
        <>
          <path d="M4 5.5A4.8 4.8 0 1 1 3.5 9.5" {...s} />
          <path d="M4 2.5v3.5h3.5" {...s} />
        </>
      )
      break
    case 'audio':
      body = (
        <>
          <path d="M2.5 6h2.8l3.2-2.8v9.6L5.3 10H2.5z" {...s} />
          <path d="M11 5.5c1.1 1.3 1.1 3.7 0 5M13 3.5c2 2.4 2 6.6 0 9" {...s} />
        </>
      )
      break
    case 'stop':
      body = <rect x="4" y="4" width="8" height="8" {...f} />
      break
    case 'search':
      body = (
        <>
          <circle cx="7" cy="7" r="4.5" {...s} />
          <path d="M10.5 10.5l3.5 3.5" {...s} />
        </>
      )
      break
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      className={className}
      aria-hidden={title ? undefined : true}
      role={title ? 'img' : undefined}
      shapeRendering="geometricPrecision"
    >
      {title ? <title>{title}</title> : null}
      {body}
    </svg>
  )
}
