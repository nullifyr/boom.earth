/**
 * CornerReadout container positioned at tl / tr / bl / br inside the bezel.
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
import type { ReactNode } from 'react'
import { cx } from './primitives'
import s from './CornerReadout.module.css'

export function CornerReadout({
  corner,
  children,
  className,
}: {
  corner: 'tl' | 'tr' | 'bl' | 'br'
  children: ReactNode
  className?: string
}) {
  return <div className={cx(s.corner, s[corner], className)}>{children}</div>
}
