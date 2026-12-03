import { useCallback, useEffect, useRef, useState } from 'react'

export interface PwaRegisterOptions {
  immediate?: boolean
  onNeedRefresh?: () => void
  onOfflineReady?: () => void
  onRegisteredSW?: (swUrl: string, registration: ServiceWorkerRegistration | undefined) => void
  onRegisterError?: (error: unknown) => void
}

export type ServiceWorkerRegistrar = (options?: PwaRegisterOptions) => (reloadPage?: boolean) => Promise<void>

export interface PwaUpdateOptions {
  pollIntervalMs?: number
  visibilityCooldownMs?: number
  reload?: () => void
}

const DEFAULT_POLL_INTERVAL = 30 * 60 * 1000
const DEFAULT_VISIBILITY_COOLDOWN = 60 * 1000

export function usePwaUpdate(registerServiceWorker?: ServiceWorkerRegistrar, options?: PwaUpdateOptions) {
  const pollIntervalMs = options?.pollIntervalMs ?? DEFAULT_POLL_INTERVAL
  const visibilityCooldownMs = options?.visibilityCooldownMs ?? DEFAULT_VISIBILITY_COOLDOWN
  const reload = options?.reload

  const [needRefresh, setNeedRefresh] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [updating, setUpdating] = useState(false)

  const registrationRef = useRef<ServiceWorkerRegistration | null>(null)
  const updateFnRef = useRef<((reloadPage?: boolean) => Promise<void>) | null>(null)
  const lastCheckedRef = useRef(0)
  const checkingRef = useRef(false)
  const updatingRef = useRef(false)
  const reloadingRef = useRef(false)
  const waitingCleanupRef = useRef<(() => void) | null>(null)
  const checkRef = useRef<(force: boolean) => Promise<void>>(async () => {})

  const safeReload = useCallback(() => {
    if (reloadingRef.current) return
    reloadingRef.current = true
    if (reload) reload()
    else window.location.reload()
  }, [reload])

  useEffect(() => {
    if (!registerServiceWorker) return
    let active = true
    registrationRef.current = null
    updateFnRef.current = null
    lastCheckedRef.current = 0
    checkingRef.current = false
    updatingRef.current = false
    reloadingRef.current = false

    const check = async (force: boolean) => {
      const registration = registrationRef.current
      if (!active || !registration || checkingRef.current || registration.installing || !navigator.onLine) return
      const now = Date.now()
      if (!force && now - lastCheckedRef.current < visibilityCooldownMs) return
      checkingRef.current = true
      lastCheckedRef.current = now
      try {
        await registration.update()
      } catch {
        // Silently ignore transient offline or network failures during background checks.
      } finally {
        checkingRef.current = false
      }
    }
    checkRef.current = check

    updateFnRef.current = registerServiceWorker({
      immediate: true,
      onNeedRefresh() {
        if (!active) return
        setNeedRefresh(true)
        setDismissed(false)
      },
      onRegisteredSW(_swUrl, registration) {
        if (!active || !registration) return
        registrationRef.current = registration
        lastCheckedRef.current = navigator.onLine ? Date.now() : 0
      },
    })

    const onVisibility = () => {
      if (document.visibilityState === 'visible') void check(false)
    }
    const onFocus = () => {
      if (document.visibilityState === 'visible') void check(false)
    }
    const onOnline = () => {
      void check(true)
    }
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void check(true)
    }, pollIntervalMs)

    document.addEventListener('visibilitychange', onVisibility)
    window.addEventListener('focus', onFocus)
    window.addEventListener('online', onOnline)

    return () => {
      active = false
      checkRef.current = async () => {}
      waitingCleanupRef.current?.()
      waitingCleanupRef.current = null
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisibility)
      window.removeEventListener('focus', onFocus)
      window.removeEventListener('online', onOnline)
    }
  }, [registerServiceWorker, pollIntervalMs, visibilityCooldownMs])

  const applyUpdate = useCallback(() => {
    if (updatingRef.current) return
    updatingRef.current = true
    setUpdating(true)

    const registration = registrationRef.current
    const waiting = registration?.waiting ?? null
    if (registration && !waiting) {
      safeReload()
      return
    }
    if (waiting && (waiting.state === 'activated' || waiting.state === 'redundant')) {
      safeReload()
      return
    }

    const onStateChange = () => {
      if (waiting && (waiting.state === 'activated' || waiting.state === 'redundant')) {
        waitingCleanupRef.current?.()
        waitingCleanupRef.current = null
        safeReload()
      }
    }
    if (waiting) {
      waiting.addEventListener('statechange', onStateChange)
      waitingCleanupRef.current = () => waiting.removeEventListener('statechange', onStateChange)
    }

    const updateFn = updateFnRef.current
    if (!updateFn) {
      waitingCleanupRef.current?.()
      waitingCleanupRef.current = null
      safeReload()
      return
    }

    void Promise.resolve(updateFn(true)).catch(() => {
      waitingCleanupRef.current?.()
      waitingCleanupRef.current = null
      updatingRef.current = false
      setUpdating(false)
    })
  }, [safeReload])

  const dismiss = useCallback(() => {
    setDismissed(true)
  }, [])

  const checkForUpdate = useCallback(() => checkRef.current(true), [])

  return {
    needRefresh,
    showPrompt: needRefresh && !dismissed,
    updating,
    applyUpdate,
    dismiss,
    checkForUpdate,
  }
}
