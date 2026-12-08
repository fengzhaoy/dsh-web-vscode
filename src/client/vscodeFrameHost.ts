/**
 * Persistent host for the code-server iframes — ported from dsh-web-ide's
 * vscodeFrameHost.ts.
 *
 * WHY: in DSH the VS Code tab's body is ordinary conditional React markup.
 * Switching to the chat tab (or to another right-sidebar tab) REMOVES the
 * <iframe> from the document, and a frame that leaves the document is
 * destroyed by the browser — so every switch back reloaded the whole
 * workbench from scratch (the user's "首次加载后又被重新加载" symptom).
 *
 * THE ONE RULE THIS FILE EXISTS TO KEEP: never move an <iframe> between
 * parents. Measured in Chromium, appendChild() re-loads the frame's document
 * even when the target is its CURRENT parent, so `remove()` + `appendChild()`
 * (and even a "move" to the same box) restarts the entire workbench.
 *
 * Therefore the frame lives in ONE container that is attached to <body> the
 * moment it is created and never re-parented afterwards. What changes as the
 * user switches views is only the container's position/size/visibility:
 *  - an anchor element rendered by React reports WHERE the workbench belongs;
 *  - the frame is laid over that anchor with position:fixed and display:block;
 *  - when no anchor shows it, it is hidden (display:none) IN PLACE — the
 *    document stays loaded, so coming back is instant, not a reload.
 *
 * Two entry points share it: the conversation tab and the right-sidebar tab.
 * The sidebar floats over the conversation column, so when both are on screen
 * the sidebar's anchor wins (see pickAnchor) and the main tab yields.
 */

/** One live workbench. */
interface FrameEntry {
  /** Body-level fixed container; the iframe is glued inside it forever. */
  container: HTMLDivElement
  frame: HTMLIFrameElement
  url: string
  /** Anchor currently showing it (null = hidden but still loaded). */
  anchor: HTMLElement | null
}

interface PoolState {
  /** Every live frame, keyed by code-server url. */
  entries: Map<string, FrameEntry>
  /** Anchors that asked to show a url (one per mounted view). */
  claims: Map<HTMLElement, string>
  /** Handle of the shared layout loop. */
  raf: number
}

declare global {
  interface Window {
    __dshVscodePool?: PoolState
  }
}

const FRAME_CLASS = 'vscode-frame'
const CONTAINER_CLASS = 'vscode-stage'
/** The right sidebar's pane, which floats over the conversation column. */
const SIDEBAR_SELECTOR = '[data-sidebar-right-panel]'
/** data-testid of the React-rendered anchor a view reports its box through. */
export const ANCHOR_TESTID = 'vscode-anchor'

function pool(): PoolState {
  const w = window as Window
  if (w.__dshVscodePool === undefined) {
    w.__dshVscodePool = { entries: new Map(), claims: new Map(), raf: 0 }
  }
  return w.__dshVscodePool
}

/** True when the anchor is really painted (connected, not hidden, on screen). */
function isAnchorVisible(a: HTMLElement): boolean {
  if (!a.isConnected || a.offsetParent === null) return false
  if (a.closest('[hidden], [inert]') !== null) return false
  const r = a.getBoundingClientRect()
  if (r.width <= 0 || r.height <= 0) return false
  const vh = window.innerHeight || document.documentElement.clientHeight
  const vw = window.innerWidth || document.documentElement.clientWidth
  if (r.bottom <= 0 || r.top >= vh || r.right <= 0 || r.left >= vw) return false
  return true
}

/** The workbench for `url`, created once and never re-parented afterwards. */
function ensureEntry(url: string): FrameEntry {
  const p = pool()
  const existing = p.entries.get(url)
  if (existing !== undefined) return existing
  const container = document.createElement('div')
  container.className = CONTAINER_CLASS
  container.setAttribute('data-hidden', 'true')
  const frame = document.createElement('iframe')
  frame.className = FRAME_CLASS
  frame.title = 'VS Code'
  frame.setAttribute('data-testid', 'vscode-frame')
  frame.setAttribute('allow', 'clipboard-read; clipboard-write')
  // The ONLY append this frame will ever get: into its own container, which is
  // then attached to <body>. Neither node moves again.
  container.appendChild(frame)
  ;(document.body ?? document.documentElement).appendChild(container)
  frame.src = url
  const entry: FrameEntry = { container, frame, url, anchor: null }
  p.entries.set(url, entry)
  return entry
}

/**
 * Which anchor paints `url`, when several mounted views claim it.
 *
 * The two entry points are not peers: the right-sidebar pane floats OVER the
 * conversation column, so while it shows the workbench the main tab's copy
 * would sit hidden underneath it. The sidebar therefore wins whenever it is on
 * screen; the conversation tab paints again the moment the sidebar is closed,
 * hidden, or switched to another tab.
 */
function pickAnchor(url: string): HTMLElement | undefined {
  let sidebar: HTMLElement | undefined
  let main: HTMLElement | undefined
  for (const [anchor, claimed] of pool().claims) {
    if (claimed !== url) continue
    if (!isAnchorVisible(anchor)) continue
    if (anchor.closest(SIDEBAR_SELECTOR) !== null) sidebar = anchor
    else main = anchor
  }
  return sidebar ?? main
}

/** Place the container over `anchor` (or hide it) — style writes only. */
function layout(url: string): void {
  const entry = pool().entries.get(url)
  if (entry === undefined) return
  const c = entry.container
  const anchor = pickAnchor(url)
  entry.anchor = anchor ?? null
  if (anchor === undefined) {
    if (c.getAttribute('data-hidden') !== 'true') {
      c.setAttribute('data-hidden', 'true')
      c.style.display = 'none'
      c.style.width = '0px'
      c.style.height = '0px'
    }
    return
  }
  const r = anchor.getBoundingClientRect()
  // display:none while hidden is on the box itself, so it must be restored
  // explicitly (an inline style outranks the stylesheet rule either way).
  if (c.style.display !== 'block') c.style.display = 'block'
  c.style.top = r.top + 'px'
  c.style.left = r.left + 'px'
  c.style.width = r.width + 'px'
  c.style.height = r.height + 'px'
  if (c.getAttribute('data-hidden') !== 'false') c.setAttribute('data-hidden', 'false')
}

function startLoop(): void {
  const p = pool()
  if (p.raf !== 0) return
  const tick = (): void => {
    const state = (window as Window).__dshVscodePool
    if (state === undefined) return
    for (const url of state.entries.keys()) layout(url)
    state.raf = requestAnimationFrame(tick)
  }
  p.raf = requestAnimationFrame(tick)
}

/**
 * Declare that `anchor` wants to show `url`. Callable any number of times
 * (every render); it never touches the frame's DOM position, only the claim.
 */
export function showVscodeFrame(url: string, anchor: HTMLElement): void {
  const p = pool()
  ensureEntry(url)
  p.claims.set(anchor, url)
  layout(url)
  startLoop()
}

/**
 * Withdraw `anchor`'s claim. The frame is NOT detached and NOT moved: it is
 * hidden in place, so the loaded workbench survives a tab switch.
 */
export function parkVscodeFrame(anchor?: HTMLElement | null): void {
  const p = (window as Window).__dshVscodePool
  if (p === undefined) return
  // Withdraw ONLY this view's claim. There is deliberately no "withdraw every
  // claim" mode: a component unmounting must never take the other entry point
  // down with it. (React clears a ref before the cleanup of a component that
  // unmounts in the same commit, so an unmounting VscodeView could pass null
  // here — a null-tolerant "clear all" silently dropped the right sidebar's
  // claim, and the next time the sidebar opened nothing wanted the frame.)
  if (anchor === null || anchor === undefined) return
  const had = p.claims.delete(anchor)
  if (!had) return
  for (const url of p.entries.keys()) layout(url)
}

/** Tear a frame down for real (Reload / Stop Server). */
export function destroyVscodeFrame(url?: string): void {
  const p = (window as Window).__dshVscodePool
  if (p === undefined) return
  for (const [key, entry] of [...p.entries]) {
    if (url !== undefined && key !== url) continue
    entry.container.remove()
    p.entries.delete(key)
    for (const [anchor, claimed] of [...p.claims]) {
      if (claimed === key) p.claims.delete(anchor)
    }
  }
}

/** True when a live frame already holds this URL (skip the loading pill). */
export function hasVscodeFrame(url: string): boolean {
  const p = (window as Window).__dshVscodePool
  return p !== undefined && p.entries.has(url)
}
