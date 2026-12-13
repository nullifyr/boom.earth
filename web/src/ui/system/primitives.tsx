/**
 * Core instrument primitives: Label, Readout, Rule, Button, Tag, LiveDot, cx.
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from 'react'
import s from './primitives.module.css'

export const cx = (...c: (string | false | undefined | null)[]): string => c.filter(Boolean).join(' ')

export function Label({
  children,
  className,
  as: As = 'span',
}: {
  children: ReactNode
  className?: string
  as?: 'span' | 'div' | 'h2' | 'h3' | 'dt'
}) {
  return <As className={cx(s.label, className)}>{children}</As>
}

export function Readout({
  label,
  value,
  unit,
  sub,
  size = 'md',
  className,
  valueClassName,
}: {
  label: ReactNode
  value: ReactNode
  unit?: ReactNode
  sub?: ReactNode
  size?: 'md' | 'lg'
  className?: string
  valueClassName?: string
}) {
  return (
    <div className={cx(s.readout, size === 'lg' && s.readoutLg, className)}>
      <span className={s.label}>{label}</span>
      <span className={cx(s.readoutValue, valueClassName)}>
        {value ?? '—'}
        {unit ? (
          <span className={s.readoutUnit} data-unit>
            {unit}
          </span>
        ) : null}
      </span>
      {sub ? <span className={s.readoutSub}>{sub}</span> : null}
    </div>
  )
}

export function Rule({ index, children, className }: { index?: string; children?: ReactNode; className?: string }) {
  return (
    <div className={cx(s.rule, s.label, className)} role="separator">
      {index ? <span className={s.ruleIndex}>{index}</span> : null}
      {index && children ? <span>/</span> : null}
      {children}
    </div>
  )
}

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'ghost'
  size?: 'md' | 'sm'
}

export const Button = forwardRef<HTMLButtonElement, BtnProps>(function Button(
  { variant = 'secondary', size = 'md', className, type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cx(
        s.btn,
        variant === 'primary' && s.btnPrimary,
        variant === 'ghost' && s.btnGhost,
        size === 'sm' && s.btnSm,
        className,
      )}
      {...rest}
    />
  )
})

export function Tag({
  children,
  tone = 'default',
  className,
}: {
  children: ReactNode
  tone?: 'default' | 'signal' | 'ice' | 'warn'
  className?: string
}) {
  return (
    <span
      className={cx(
        s.tag,
        tone === 'signal' && s.tagSignal,
        tone === 'ice' && s.tagIce,
        tone === 'warn' && s.tagWarn,
        className,
      )}
    >
      {children}
    </span>
  )
}

export function LiveDot({ className }: { className?: string }) {
  return <span className={cx(s.live, className)} aria-hidden="true" />
}
