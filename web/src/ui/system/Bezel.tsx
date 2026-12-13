/**
 * Instrument bezel frame.
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
import { cx } from './primitives'
import s from './Bezel.module.css'

export function Bezel({ className, ruler = true }: { className?: string; ruler?: boolean }) {
  return (
    <div className={cx(s.bezel, className)} aria-hidden="true">
      {ruler ? (
        <>
          <span className={cx(s.ruler, s.rulerL)} />
          <span className={cx(s.ruler, s.rulerR)} />
        </>
      ) : null}
      <span className={cx(s.corner, s.tl)} />
      <span className={cx(s.corner, s.tr)} />
      <span className={cx(s.corner, s.bl)} />
      <span className={cx(s.corner, s.br)} />
    </div>
  )
}
