import { test, afterEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { JSDOM } from 'jsdom'
import type { PwaRegisterOptions, ServiceWorkerRegistrar } from '../src/hooks/usePwaUpdate'

const dom = new JSDOM('<!doctype html><html><head><meta name="theme-color" content="#FAF9F6"></head><body></body></html>', {
  url: 'http://localhost/',
  pretendToBeVisual: true,
})
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  navigator: dom.window.navigator,
  localStorage: dom.window.localStorage,
  sessionStorage: dom.window.sessionStorage,
  HTMLElement: dom.window.HTMLElement,
  Event: dom.window.Event,
  getComputedStyle: dom.window.getComputedStyle,
  requestAnimationFrame: (fn: FrameRequestCallback) => setTimeout(fn, 0),
})
Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true })
Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  value: (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    dispatchEvent: () => false,
  }),
})

const React = await import('react')
const { render, renderHook, fireEvent, act, cleanup } = await import('@testing-library/react')
const { usePwaUpdate } = await import('../src/hooks/usePwaUpdate')
const { default: App } = await import('../src/App')

void React

function setOnline(online: boolean) {
  Object.defineProperty(navigator, 'onLine', { value: online, configurable: true })
}

function setVisibility(state: DocumentVisibilityState) {
  Object.defineProperty(document, 'visibilityState', { value: state, configurable: true })
}

function createFakeWorker(initialState: ServiceWorkerState = 'installed') {
  const listeners = new Set<EventListener>()
  const worker = {
    state: initialState,
    addEventListener(type: string, listener: EventListener) {
      if (type === 'statechange') listeners.add(listener)
    },
    removeEventListener(type: string, listener: EventListener) {
      if (type === 'statechange') listeners.delete(listener)
    },
    setState(next: ServiceWorkerState) {
      worker.state = next
      for (const listener of [...listeners]) listener(new Event('statechange'))
    },
  }
  return worker
}

afterEach(() => {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
  setOnline(true)
  setVisibility('visible')
})

after(() => {
  dom.window.close()
})

test('checks for SW updates on visibility, focus, online, and interval with guards', async () => {
  setOnline(true)
  setVisibility('visible')
  let captured: PwaRegisterOptions | undefined
  let pollCallback: (() => void) | undefined
  let updateChecks = 0
  let now = 1_000_000
  const registration = {
    installing: null as ServiceWorker | null,
    waiting: null as ServiceWorker | null,
    update: async () => { updateChecks++ },
  } as unknown as ServiceWorkerRegistration

  const originalInterval = window.setInterval
  const originalClear = window.clearInterval
  const originalNow = Date.now
  window.setInterval = ((cb: TimerHandler) => { pollCallback = cb as () => void; return 1 }) as typeof window.setInterval
  window.clearInterval = (() => {}) as typeof window.clearInterval
  Date.now = () => now

  const registrar: ServiceWorkerRegistrar = options => {
    captured = options
    return async () => {}
  }

  try {
    const hook = renderHook(() => usePwaUpdate(registrar, { visibilityCooldownMs: 60_000, pollIntervalMs: 30_000 }))
    assert.equal(captured?.immediate, true)
    act(() => captured?.onRegisteredSW?.('/sw.js', registration))

    // Immediate visibilitychange within cooldown should be skipped
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await Promise.resolve() })
    assert.equal(updateChecks, 0)

    // After cooldown, visibilitychange triggers a check
    now += 61_000
    await act(async () => { document.dispatchEvent(new Event('visibilitychange')); await Promise.resolve() })
    assert.equal(updateChecks, 1)

    // Focus within cooldown is skipped, after cooldown triggers a check
    await act(async () => { window.dispatchEvent(new Event('focus')); await Promise.resolve() })
    assert.equal(updateChecks, 1)
    now += 61_000
    await act(async () => { window.dispatchEvent(new Event('focus')); await Promise.resolve() })
    assert.equal(updateChecks, 2)

    // Coming back online forces a check even within cooldown
    await act(async () => { window.dispatchEvent(new Event('online')); await Promise.resolve() })
    assert.equal(updateChecks, 3)

    // Periodic poll checks when visible and online
    await act(async () => { pollCallback?.(); await Promise.resolve() })
    assert.equal(updateChecks, 4)

    // Skips when offline
    setOnline(false)
    await act(async () => { pollCallback?.(); await Promise.resolve() })
    assert.equal(updateChecks, 4)

    // Skips when an install is already in progress
    setOnline(true)
    ;(registration as { installing: unknown }).installing = {}
    await act(async () => { pollCallback?.(); await Promise.resolve() })
    assert.equal(updateChecks, 4)

    // Skips when hidden
    ;(registration as { installing: unknown }).installing = null
    setVisibility('hidden')
    await act(async () => { pollCallback?.(); await Promise.resolve() })
    assert.equal(updateChecks, 4)

    hook.unmount()
  } finally {
    window.setInterval = originalInterval
    window.clearInterval = originalClear
    Date.now = originalNow
  }
})

test('handles prompt dismiss, re-prompt on newer build, and activation reload fallback', async () => {
  let captured: PwaRegisterOptions | undefined
  let skipWaitingCalls = 0
  let reloadCalls = 0
  const waiting = createFakeWorker('installed')
  const registration = {
    installing: null,
    waiting: waiting as unknown as ServiceWorker,
    update: async () => {},
  } as unknown as ServiceWorkerRegistration

  const registrar: ServiceWorkerRegistrar = options => {
    captured = options
    return async () => { skipWaitingCalls++ }
  }

  const hook = renderHook(() => usePwaUpdate(registrar, { reload: () => { reloadCalls++ } }))
  act(() => captured?.onRegisteredSW?.('/sw.js', registration))
  assert.equal(hook.result.current.needRefresh, false)
  assert.equal(hook.result.current.showPrompt, false)

  act(() => captured?.onNeedRefresh?.())
  assert.equal(hook.result.current.needRefresh, true)
  assert.equal(hook.result.current.showPrompt, true)

  act(() => hook.result.current.dismiss())
  assert.equal(hook.result.current.needRefresh, true)
  assert.equal(hook.result.current.showPrompt, false)

  // A newer update arriving later re-shows the prompt
  act(() => captured?.onNeedRefresh?.())
  assert.equal(hook.result.current.showPrompt, true)

  // Applying update sends SKIP_WAITING and reloads once activated
  act(() => hook.result.current.applyUpdate())
  assert.equal(hook.result.current.updating, true)
  assert.equal(skipWaitingCalls, 1)
  assert.equal(reloadCalls, 0)

  act(() => waiting.setState('activated'))
  assert.equal(reloadCalls, 1)

  // Duplicate state transitions never reload twice
  act(() => waiting.setState('redundant'))
  assert.equal(reloadCalls, 1)
  hook.unmount()
})

test('falls back to reload when waiting worker already disappeared, and recovers on rejection', async () => {
  let captured: PwaRegisterOptions | undefined
  let reloadCalls = 0
  const registration = {
    installing: null,
    waiting: null,
    update: async () => {},
  } as unknown as ServiceWorkerRegistration

  const hook1 = renderHook(() => usePwaUpdate(options => {
    captured = options
    return async () => {}
  }, { reload: () => { reloadCalls++ } }))
  act(() => captured?.onRegisteredSW?.('/sw.js', registration))
  act(() => hook1.result.current.applyUpdate())
  assert.equal(reloadCalls, 1)
  hook1.unmount()

  let captured2: PwaRegisterOptions | undefined
  const waiting = createFakeWorker('installed')
  const reg2 = { installing: null, waiting: waiting as unknown as ServiceWorker, update: async () => {} } as unknown as ServiceWorkerRegistration
  const hook2 = renderHook(() => usePwaUpdate(options => {
    captured2 = options
    return async () => { throw new Error('failed') }
  }, { reload: () => { reloadCalls++ } }))
  act(() => captured2?.onRegisteredSW?.('/sw.js', reg2))
  act(() => captured2?.onNeedRefresh?.())
  await act(async () => { hook2.result.current.applyUpdate(); await Promise.resolve() })
  assert.equal(hook2.result.current.updating, false)
  hook2.unmount()
})

test('App shows quiet update toast and keeps update action available in AboutPopover after dismiss', () => {
  let captured: PwaRegisterOptions | undefined
  let skipWaitingCalls = 0
  const waiting = createFakeWorker('installed')
  const registration = {
    installing: null,
    waiting: waiting as unknown as ServiceWorker,
    update: async () => {},
  } as unknown as ServiceWorkerRegistration

  const registrar: ServiceWorkerRegistrar = options => {
    captured = options
    return async () => { skipWaitingCalls++ }
  }

  const view = render(<App registerServiceWorker={registrar} />)
  assert.equal(view.queryByText('发现新版本'), null)

  act(() => {
    captured?.onRegisteredSW?.('/sw.js', registration)
    captured?.onNeedRefresh?.()
  })

  assert.ok(view.getByText('发现新版本'))
  const updateBtn = view.getByRole('button', { name: '更新' })
  const dismissBtn = view.getByRole('button', { name: '稍后' })
  assert.ok(updateBtn)
  assert.ok(dismissBtn)

  // Dismiss toast; update option remains reachable inside AboutPopover
  fireEvent.click(dismissBtn)
  assert.equal(view.queryByRole('button', { name: '更新' }), null)

  fireEvent.click(view.getByRole('button', { name: '关于 QuietList' }))
  const aboutUpdateBtn = view.getByRole('button', { name: '立即更新' }) as HTMLButtonElement
  fireEvent.click(aboutUpdateBtn)
  assert.equal(skipWaitingCalls, 1)
  assert.equal(aboutUpdateBtn.disabled, true)
  assert.equal(aboutUpdateBtn.textContent, '更新中…')
})
