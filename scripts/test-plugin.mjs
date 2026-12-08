/**
 * Static checks for the dsh-web-vscode plugin: host helpers, wiring,
 * manifest parity, and (when code-server is installed) a real
 * spawn/probe/stop round trip. Ported from dsh-web-ide's test-vscode-server.mjs.
 */
import { codeServerArgs, codeServerCandidates, findCodeServer, nextFreePort, workspaceUrl } from '../src/vscode-server.ts'
import { readFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'

let failed = 0
const check = (n, ok, d) => { if (!ok) failed += 1; console.log((ok ? 'ok   ' : 'FAIL ') + n + (ok || d === undefined ? '' : '  -> ' + d)) }
const src = (p) => readFileSync(new URL('../' + p, import.meta.url), 'utf8')

// --- args ---
const args = codeServerArgs({ port: 8787, userDataDir: '/u', extensionsDir: '/e' })
check('binds loopback only', args.join(' ').includes('--bind-addr 127.0.0.1:8787'))
check('authentication is off (loopback only)', args.join(' ').includes('--auth none'))
check('workspace trust disabled so extensions activate', args.includes('--disable-workspace-trust'))
check('telemetry and update checks off', args.includes('--disable-telemetry') && args.includes('--disable-update-check'))
check('uses the provided state dirs', args.includes('/u') && args.includes('/e'))

// --- url + ports ---
check('workspace url encodes the folder', workspaceUrl('http://127.0.0.1:8787', '/tmp/my proj') === 'http://127.0.0.1:8787/?folder=%2Ftmp%2Fmy%20proj')
check('url keeps origin intact', workspaceUrl('http://127.0.0.1:8787', '/a').startsWith('http://127.0.0.1:8787/'))
check('free port skips one in use', await nextFreePort(8787, [8787]) !== 8787)
{
  // Self-contained OS probe check: hold a port ourselves, then ask nextFreePort
  // for it WITHOUT listing it in inUse — it must skip the genuinely-occupied port.
  const { createServer } = await import('node:http')
  const held = await new Promise((resolve) => {
    const s = createServer()
    s.once('error', () => resolve(null))
    s.listen(0, '127.0.0.1', () => resolve(s))
  })
  if (held === null) {
    check('free port probes the OS (occupied port is skipped)', false, 'could not bind a probe port')
  } else {
    const addr = held.address()
    const picked = await nextFreePort(addr.port - 1, [])
    check('free port probes the OS (occupied port is skipped)', picked !== addr.port, 'picked ' + picked + ', held ' + addr.port)
    await new Promise((r2) => held.close(() => r2()))
  }
}
check('honours DSH_IDE_VSCODE_BIN first', codeServerCandidates({ DSH_IDE_VSCODE_BIN: '/x/cs' })[0] === '/x/cs')
check('probes several standard locations', codeServerCandidates({ HOME: '/h' }).length >= 3)
check('findCodeServer returns null for a bogus path', findCodeServer({ DSH_IDE_VSCODE_BIN: '/nonexistent/code-server', HOME: '/nonexistent-home', PATH: '' }) === null)
check('searches every PATH entry', codeServerCandidates({ HOME: '/h', PATH: '/a/bin' + delimiter + '/b bin' }).includes(join('/b bin', 'code-server')))
check('findCodeServer ignores entries that do not exist', findCodeServer({ HOME: '/nonexistent-home', PATH: '/nonexistent-a:/nonexistent-b' }) === null)

// --- wiring ---
{
  const view = src('src/client/VscodeView.tsx')
  const client = src('src/client/index.ts')
  const host = src('src/index.ts')
  check('view auto-opens the server on first mount', view.includes('await openVscode()'))
  check('view adopts an already-loaded frame instead of reloading', view.includes('hasVscodeFrame(cached)'))
  // Missing code-server: a setup state with an install guide (ported from
  // dsh-web-ide), not a bare error box.
  const locales = src('src/client/locales.ts')
  const themeSrc = src('src/client/theme.ts')
  const errorsDts = src('src/remote-errors.d.ts')
  const typesSrc = src('src/client/types.ts')
  check('missing code-server renders the install guide', view.includes('vscode-missing-guide') && view.includes("error.kind === 'missing'"))
  check('start failures keep the plain error box', view.includes("error.kind === 'start'") && view.includes('data-testid="vscode-error"'))
  check('guide lists the probed paths', view.includes('searchedPaths.slice(0, 12)') && view.includes("t('vscode.missing.searchedPaths')"))
  check('guide offers brew on macOS', view.includes("platform === 'darwin'") && view.includes('brew install code-server'))
  check('guide offers npm elsewhere', view.includes('npm install -g code-server'))
  check('guide commands are copyable', view.includes('copyText(command)') && view.includes('data-testid="vscode-copy-command"'))
  check('guide points at DSH_IDE_VSCODE_BIN', view.includes('DSH_IDE_VSCODE_BIN=/path/to/code-server'))
  check('guide has a retry button', view.includes('data-testid="vscode-missing-retry"'))
  check('guide styles shipped', themeSrc.includes('.vscode-guide-title') && themeSrc.includes('.vscode-guide-retry'))
  // Keyed as 'vscode.missing.*' (NOT bare 'missing.*') in both dictionaries.
  check('guide is localized in zh and en', ['title', 'reason', 'searchedPaths', 'install', 'recommended', 'afterInstall', 'pathHint', 'copyCommand'].every((k) => locales.split("'vscode.missing." + k + "'").length - 1 === 2))
  check('host reports searchedPaths + platform for a missing binary', host.includes("'vscode-tools/vscode-missing'") && host.includes('searchedPaths: codeServerCandidates()') && host.includes('platform: process.platform'))
  check('failure details are declared on the protocol map', errorsDts.includes('searchedPaths?: readonly string[]') && errorsDts.includes('platform?: string'))
  check('view type keeps the guide payload', typesSrc.includes("kind: 'missing'") && typesSrc.includes('searchedPaths: readonly string[]'))
  check('conversation view tab registered after chat', client.includes("'conversation.view'") && client.includes('order: 1'))
  check('sidebar tab type registered', client.includes('sidebarRightTabs') && client.includes("kind: 'vscode'") || (client.includes('sidebarRightTabs') && client.includes("const VSCODE_KIND = 'vscode'")))
  check('sidebar tab body registered under its id', client.includes("'sidebar.right.pane.tab'") && client.includes('key: VSCODE_TAB_ID'))
  check('auto-fullscreen one-shot latch present', client.includes('forcedRef') && client.includes('requestFullscreenPanel'))
  check('host exposes vscodeOpen/Status/Stop', host.includes('async vscodeOpen(') && host.includes('async vscodeStatus(') && host.includes('async vscodeStop('))
  check('host spawns the discovered binary', host.includes('argv: [bin, ...codeServerArgs('))
  check('host tears down servers on dispose', host.includes('disposeAll'))
  const extPkg = src('vscode-extension/package.json')
  const ext = src('vscode-extension/extension.js')
  check('AI commit: host method present', host.includes('async generateCommitMessage('))
  check('Config is a schemastery schema (cordis calls ~standard.validate)', host.includes('static Config = z.object({})'))
  check('extension dir resolved ESM-safely (no __dirname in ESM bundle)', host.includes('fileURLToPath(import.meta.url)') && !host.includes('join(__dirname'))
  // Regression: a null relativeLocation makes the workbench's profile scanner
  // throw "Invalid extensions content", aborting the whole user-extension scan
  // on every load — which kills the builtin git extension with it, so Source
  // Control shows neither the change badge nor the changed files. The scanner
  // validates `isString(relativeLocation) || isUri(relativeLocation)`.
  const manifestBlock = host.slice(host.indexOf('entries.push({'), host.indexOf('await writeFile(manifestPath'))
  check('extensions.json relativeLocation is a string, never null', !/relativeLocation:\s*null/.test(manifestBlock) && /relativeLocation:\s*basename\(/.test(manifestBlock))
  check('extensions.json targetPlatform is a real value', !/targetPlatform:\s*'undefined'/.test(manifestBlock) && /targetPlatform:\s*'universal'/.test(manifestBlock))
  check('AI commit: bridge env passed to code-server', host.includes('DSH_AI_BRIDGE_URL'))
  check('AI commit: bridge binds loopback only', host.includes("'127.0.0.1'"))
  check('AI commit: extension button in scm/title navigation group', extPkg.includes('"scm/title"') && extPkg.includes('navigation@-1'))
  check('AI commit: when clause matches the git scm provider context key', extPkg.includes('"when": "scmProvider == git"'))
  check('workbench opens on Source Control by default', ext.includes("workbench.view.scm") && extPkg.includes('"dsh-ai-commit.openScmOnStart"'))
  check('AI commit: extension reads bridge URL from env', ext.includes('DSH_AI_BRIDGE_URL'))
  check('AI commit: extension writes into the scm input box', ext.includes('input.value = body.message'))
  check('AI commit: second click cancels generation', ext.includes('inFlight.abort()'))
  const theme = src('src/client/theme.ts')
  check('composer seat hidden while vscode view mounted', theme.includes(`:has([data-vscode-view]) ~ [data-composer-seat]{display:none}`))
  check('width handles hidden while vscode view mounted', theme.includes(`:has([data-vscode-view]) ~ [data-width-handle]{display:none !important}`))
  check('session container stretches under vscode view', theme.includes(`:has([data-vscode-view]) > div{flex:1 1 0%`))
  check('view root carries the data-vscode-view marker', view.includes('data-vscode-view=""'))
  check('view mounts the persistent overlay for a served url', view.includes('mountFrame(res.value.url)'))
  // The node is captured while mounted: React nulls a ref before running the
  // cleanup, and passing null must never be read as "withdraw every claim"
  // (that silently dropped the right sidebar's claim and left its workbench
  // blank the next time the pane opened).
  check('view parks only its own anchor when the body unmounts',
    /const anchor = anchorRef\.current[\s\S]{0,120}parkVscodeFrame\(anchor\)/.test(view))
  check('parking a parked/unknown anchor is not read as "clear everything"',
    !/claims\.clear\(\)/.test(src('src/client/vscodeFrameHost.ts')))
  const viewCode = view.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '')
  check('view never renders the iframe in its own tree', !/<iframe[\s>]/.test(viewCode) && view.includes('shownUrl') && view.includes('showVscodeFrame'))
  check('destroy is scoped to this view\'s url, never global', !/destroyVscodeFrame\(\)/.test(view) && (view.match(/destroyVscodeFrame\(stale\)/g) ?? []).length === 2)
}

// --- manifest parity ---
{
  const grab = (file) => {
    const text = readFileSync(new URL('../' + file, import.meta.url), 'utf8')
    return [...text.matchAll(/method: '([A-Za-z]+)'/g)].map((m) => m[1]).sort()
  }
  const shared = grab('src/typert.shared.ts')
  const host = [...grab('src/typert.host.ts'), ...shared]
  const client = [...grab('src/typert.remote-client.ts'), ...shared]
  const uniq = (a) => [...new Set(a)]
  check('client manifest lists every host method', uniq(host).join(',') === uniq(client).join(','),
    'missing from client: ' + uniq(host).filter((m) => !client.includes(m)).join(',') || '(none)')
  check('vscode methods reach the browser proxy', client.includes('vscodeOpen') && client.includes('vscodeStop'))
}

// --- persistent frame stage (behavioural, needs no browser) ---
// The one rule these checks enforce: an <iframe> must never be re-parented.
// Chromium re-loads a frame's document on EVERY appendChild — even into its
// current parent — so any "move it into that box" scheme reloads the whole
// workbench and breaks the plugin's core promise (切 tab 不重载).
{
  const mk = (tag) => {
    const attrs = {}
    const children = []
    const el = {
      tag, attrs, className: '', style: {}, children, parent: null, isConnected: true, src: '',
      offsetParent: null,
      getAttribute: (k) => (k in attrs ? attrs[k] : null),
      setAttribute: (k, v) => { attrs[k] = String(v) },
      contains: (n) => { let c = n && n.parent; while (c) { if (c === el) return true; c = c.parent } return false },
      appendChild: (c) => {
        // Count real re-parents, like a browser would treat them.
        if (c.parent !== el) (globalThis.__appends = (globalThis.__appends || 0) + 1)
        if (c.parent) c.remove()
        c.parent = el; children.push(c); c.isConnected = true; return c
      },
      remove: () => {
        const kids = el.parent && el.parent.children
        if (kids) { const i = kids.indexOf(el); if (i >= 0) kids.splice(i, 1) }
        el.parent = null; el.isConnected = false
      },
      getBoundingClientRect: () => ({ top: 50, left: 10, width: 800, height: 600, right: 810, bottom: 650 }),
      closest: (sel) => {
        const attr = sel.replace(/^\[/, '').replace(/\]$/, '').split('=')[0]
        let n = el
        while (n) { if (attr in n.attrs) return n; n = n.parent }
        return null
      },
    }
    return el
  }
  const body = mk('body')
  const doc = { body, documentElement: body, createElement: (t) => mk(t), querySelector: () => null }
  const win = { innerWidth: 1600, innerHeight: 1000, document: doc }
  let rafCb = null
  const raf = (f) => { rafCb = f; return 1 }
  win.requestAnimationFrame = raf; win.cancelAnimationFrame = () => { rafCb = null }
  globalThis.window = win; globalThis.document = doc
  globalThis.requestAnimationFrame = raf; globalThis.cancelAnimationFrame = () => { rafCb = null }

  const host = await import('../src/client/vscodeFrameHost.ts')
  const URL0 = 'http://127.0.0.1:9001/?folder=%2Fw'
  const allFrames = () => {
    const found = []
    const walk = (n) => { for (const c of n.children) { if (c.tag === 'iframe') found.push(c); walk(c) } }
    walk(body)
    return found
  }

  const anchorA = mk('div')
  anchorA.offsetParent = body
  anchorA.getBoundingClientRect = () => ({ top: 41, left: 0, width: 900, height: 800, right: 900, bottom: 841 })
  body.appendChild(anchorA)

  host.showVscodeFrame(URL0, anchorA)
  rafCb?.()
  const frames = allFrames()
  const frame0 = frames[0]
  const stage = frame0.parent
  // Baseline: creating the stage and placing the frame inside it is the LAST
  // time either node's parent is set. Everything below must leave it alone.
  const appendsAtCreate = globalThis.__appends || 0
  check('one stage is created on <body>', stage !== null && stage !== undefined && body.children.includes(stage))
  check('exactly one frame exists', frames.length === 1 && frame0.tag === 'iframe' && frame0.src === URL0)
  check('a shown stage gets the anchor rect', stage.style.width === '900px' && stage.style.height === '800px' && stage.attrs['data-hidden'] === 'false')

  // Tab switch: the view unmounts and withdraws its claim. The frame must stay
  // EXACTLY where it is — same parent, same node — only hidden.
  host.parkVscodeFrame(anchorA)
  check('withdrawing a claim hides the stage', stage.attrs['data-hidden'] === 'true' && stage.style.display === 'none')
  check('withdrawing a claim does not detach the frame', allFrames().length === 1 && frame0.parent === stage)

  // Coming back: a claim again — still no re-parent.
  host.showVscodeFrame(URL0, anchorA)
  check('re-showing reuses the same stage and frame', frame0.parent === stage && allFrames().length === 1 && stage.attrs['data-hidden'] === 'false')
  check('re-showing never re-parents the iframe', (globalThis.__appends || 0) === appendsAtCreate)

  // The right-sidebar anchor mounts while the main tab still claims the url:
  // the sidebar wins (it floats over the conversation column) and the frame is
  // repositioned in place — never moved.
  const anchorB = mk('div')
  anchorB.setAttribute('data-sidebar-right-panel', 'push')
  anchorB.offsetParent = body
  anchorB.getBoundingClientRect = () => ({ top: 60, left: 1100, width: 500, height: 900, right: 1600, bottom: 960 })
  body.appendChild(anchorB)
  const appendsBefore = globalThis.__appends || 0
  host.showVscodeFrame(URL0, anchorB)
  check('a visible sidebar takes the stage over (its rect wins)',
    stage.style.left === '1100px' && stage.style.width === '500px' && allFrames().length === 1)
  check('handing over to the sidebar never re-parents the iframe', (globalThis.__appends || 0) === appendsBefore)

  // The sidebar closes: the main tab's claim is still there, so the stage
  // returns to the conversation column by itself.
  host.parkVscodeFrame(anchorB)
  check('closing the sidebar hands the stage back to the main tab',
    stage.style.left === '0px' && stage.style.width === '900px' && stage.attrs['data-hidden'] === 'false')
  check('...and the frame is still the very same node', frame0.parent === stage && allFrames().length === 1)

  // Steady state: 20 frames of the loop must not touch the DOM structure.
  const appendsSteady = globalThis.__appends || 0
  for (let i = 0; i < 20; i += 1) rafCb?.()
  check('20 steady-state frames never re-parent the iframe (no reload)', (globalThis.__appends || 0) === appendsSteady)

  // Explicit reload / stop is the only path that really destroys it.
  host.destroyVscodeFrame(URL0)
  check('destroy removes the stage and the frame for real', allFrames().length === 0 && host.hasVscodeFrame(URL0) === false)

  // A different url gets its own stage.
  host.showVscodeFrame('http://127.0.0.1:9002/', anchorA)
  rafCb?.()
  const fresh = allFrames()
  check('a different url builds a fresh stage', fresh.length === 1 && fresh[0].src === 'http://127.0.0.1:9002/')
}

// --- live round trip (only when installed) ---
const bin = findCodeServer()
if (bin === null) {
  console.log('skip live round trip: code-server not installed')
} else {
  const { spawn } = await import('node:child_process')
  const port = 8901 + Math.floor(Math.random() * 60)
  const child = spawn(bin, codeServerArgs({ port, userDataDir: '/tmp/dsh-vscode-t-u', extensionsDir: '/tmp/dsh-vscode-t-e' }), { stdio: 'ignore' })
  let up = false
  for (let i = 0; i < 80 && !up; i += 1) {
    await new Promise((r) => setTimeout(r, 200))
    try { const res = await fetch('http://127.0.0.1:' + port + '/', { signal: AbortSignal.timeout(700) }); up = res.ok || res.status === 302 } catch { /* not yet */ }
  }
  check('e2e: code-server answers on its port', up)
  child.kill()
  await new Promise((r) => setTimeout(r, 300))
}

console.log(failed === 0 ? '\nall checks passed' : '\n' + failed + ' check(s) FAILED')
process.exit(failed === 0 ? 0 : 1)