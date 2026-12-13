/**
 * Responsive layout breakpoints shared between JS and CSS.
 * Adapted from watched.earth (https://github.com/dev-Armaan/satellites),
 * Copyright (c) 2026 Armaan Gupta, MIT License. See THIRD_PARTY_NOTICES.md.
 */
export const STACKED_QUERY = '(max-width: 760px), (orientation: portrait) and (max-width: 1100px)'
export const isStacked = (w: number, h: number): boolean => w <= 760 || (h > w && w <= 1100)
