/**
 * The VS Code glyph for the right-sidebar guide entry.
 *
 * WHY a local glyph: DSH draws `guide[].icon` as `<icon.size ... />` and the
 * built-in types ship their own PluginArtwork* marks (PluginArtworkTerminal,
 * PluginArtworkSearch, ...). None of those reads as VS Code, so the mark is
 * drawn here instead of borrowing one that would say the wrong thing.
 *
 * Shape: the official mark's structure — four lobes around an open centre with
 * clear notches on the diagonals. Each lobe is an outer arc (r 9.4) closed by
 * an inner arc that bulges OUTWARD (r 3.0), which is what leaves the centre
 * hollow; a gap of 24 degrees between neighbouring lobes keeps them from
 * merging into a ring at 16px.
 *
 * Filled with currentColor, not the brand blue: the guide paints these
 * capsules on a dark surface, where #0098FF sits too low in contrast, and a
 * fill keeps the lobes distinct where a stroke would fuse them.
 */
import React from 'react'
import type { IconProps } from './types.js'

/** One lobe, drawn pointing up; the other three are rotations of it. */
const LOBE = 'M6.88 4.12 A9.4 9.4 0 0 1 17.12 4.12 L13.63 9.48 A3 3 0 0 1 10.37 9.48 Z'

export function IconVscode({ size = 16, className }: IconProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="currentColor"
      className={className}
      aria-hidden="true"
      data-testid="vscode-guide-icon"
    >
      {[0, 90, 180, 270].map((deg) => (
        <path key={deg} d={LOBE} transform={`rotate(${deg} 12 12)`} />
      ))}
    </svg>
  )
}
