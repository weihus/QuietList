import { useEffect, useRef, useState } from 'react'
import { ChevronDown, ChevronRight, Moon, Sun, SunMoon } from 'lucide-react'
import { DndContext, KeyboardSensor, MouseSensor, TouchSensor, closestCenter, useSensor, useSensors } from '@dnd-kit/core'
import { SortableContext, arrayMove, sortableKeyboardCoordinates, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion'
import { SortableTask } from './components/SortableTask'
import { useTheme } from './hooks/useTheme'
import { usePwaUpdate, type ServiceWorkerRegistrar } from './hooks/usePwaUpdate'
import { SyncPopover } from './components/SyncPopover'
import { AboutPopover } from './components/AboutPopover'
import { useSyncClient } from './sync/syncClient'
import { QuickAddInput } from './components/QuickAddInput'
import { TaskItem } from './components/TaskItem'
import { useTaskStore } from './store/useTaskStore'
import type { ListType, Task, ViewType } from './types/task'
import { formatDateSubtitle, formatShortDate, localDate, tomorrowDate } from './utils/date'

export default function App({ initialPassphrase = null, registerServiceWorker }: { initialPassphrase?: string | null; registerServiceWorker?: ServiceWorkerRegistrar }) {
  const store = useTaskStore()
  const sync = useSyncClient(store.tasks, store.getSnapshot, store.applyRemote, initialPassphrase)
  const { theme, changeTheme } = useTheme()
  const pwa = usePwaUpdate(registerServiceWorker)
  const reduced = useReducedMotion()
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 5 } }), useSensor(TouchSensor, { activationConstraint: { delay: 250, tolerance: 8 } }), useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }))
  const [view, setView] = useState<ViewType>('today')
  const [today, setToday] = useState(localDate)
  const [expanded, setExpanded] = useState<string | null>(null)
  const [focusId, setFocusId] = useState<string | null>(null)
  const [doneOpen, setDoneOpen] = useState(false)
  const [rolloverOpen, setRolloverOpen] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const refresh = () => setToday(localDate())
    const timer = window.setInterval(refresh, 30000)
    window.addEventListener('focus', refresh)
    document.addEventListener('visibilitychange', refresh)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', refresh); document.removeEventListener('visibilitychange', refresh) }
  }, [])
  const tomorrow = tomorrowDate(today)
  const todaySubtitle = formatDateSubtitle(today)
  const tomorrowSubtitle = formatDateSubtitle(tomorrow)
  const active = store.tasks.filter(task => task.deletedAt === null && task.completedAt === null)
  const overdue = active.filter(task => task.list === 'today' && task.scheduledDate !== null && task.scheduledDate < today)
  const belongs = (task: Task) => view === 'today'
    ? task.list === 'today' && task.scheduledDate === today
    : view === 'tomorrow'
      ? task.list === 'today' && task.scheduledDate === tomorrow
      : task.list === 'anytime' || (task.list === 'today' && task.scheduledDate !== null && task.scheduledDate > tomorrow)
  const visible = active.filter(belongs).sort((a, b) => a.order - b.order)
  const done = store.tasks.filter(task => task.deletedAt === null && task.completedAt !== null && belongs(task)).sort((a, b) => (b.completedAt ?? 0) - (a.completedAt ?? 0))
  const switchView = (next: ViewType) => { setView(next); setExpanded(null); setFocusId(null) }
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null
      if (event.isComposing || event.keyCode === 229 || event.defaultPrevented || target?.closest('.drag-handle, .about-wrap, .toast')) return
      const editing = !!target?.closest('input, textarea, select, [contenteditable="true"]')
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'z') {
        if (!editing && !event.shiftKey) { event.preventDefault(); store.undo() }
        return
      }
      if (editing) {
        if (event.key === 'Escape') { if (expanded) setExpanded(null); else target?.blur() }
        return
      }
      if (event.metaKey || event.ctrlKey || event.altKey) return
      const key = event.key.toLowerCase()
      if (key === 'escape') { setExpanded(null); return }
      if (key === 'n' || key === ' ') { event.preventDefault(); inputRef.current?.focus(); return }
      if (key === '1' || key === '2' || key === '3') { switchView(key === '1' ? 'today' : key === '2' ? 'tomorrow' : 'anytime'); return }
      if (key === 'arrowdown' || key === 'arrowup') {
        event.preventDefault()
        if (!visible.length) return
        const index = visible.findIndex(task => task.id === focusId)
        const next = index < 0 ? (key === 'arrowdown' ? 0 : visible.length - 1) : Math.max(0, Math.min(visible.length - 1, index + (key === 'arrowdown' ? 1 : -1)))
        setFocusId(visible[next].id)
        return
      }
      const task = visible.find(item => item.id === focusId)
      if (!task) return
      if (key === 'enter' || key === 'e') { event.preventDefault(); setExpanded(task.id) }
      if (key === 'd') { event.preventDefault(); store.toggle(task.id) }
      if (key === 't') { event.preventDefault(); store.move(task.id, view === 'today' ? 'anytime' : 'today', view === 'today' ? null : today) }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [visible, focusId, expanded, store, today, view])
  const handleAdd = (title: string, date: string | null) => {
    const targetList: ListType = date ? 'today' : view === 'anytime' ? 'anytime' : 'today'
    const targetDate = date ?? (view === 'today' ? today : view === 'tomorrow' ? tomorrow : null)
    store.add(title, targetList, targetDate)
    const targetView: ViewType = targetList === 'today' && targetDate === today
      ? 'today'
      : targetList === 'today' && targetDate === tomorrow
        ? 'tomorrow'
        : 'anytime'
    if (targetView !== view) {
      const text = targetView === 'today'
        ? '已安排到今天'
        : targetView === 'tomorrow'
          ? '已安排到明天'
          : targetDate
            ? `已安排到 ${formatShortDate(targetDate)}`
            : '已放入待办池'
      store.announce(text, targetView)
    }
  }
  const viewTitle = view === 'today' ? '今天' : view === 'tomorrow' ? '明天' : '待办池'
  const emptyText = view === 'today' ? '今天还是一片空白。' : view === 'tomorrow' ? '明天还没有安排。' : '这里暂时空着。'
  const nextTheme = theme === 'system' ? 'light' : theme === 'light' ? 'dark' : 'system'
  const themeLabel = theme === 'system' ? '跟随系统' : theme === 'light' ? '浅色' : '深色'
  const ThemeIcon = theme === 'system' ? SunMoon : theme === 'light' ? Sun : Moon
  const renderTask = (task: Task) => <TaskItem key={task.id} task={task} pending={store.pending.has(task.id)} expanded={expanded === task.id} focused={focusId === task.id} today={today} tomorrow={tomorrow} onToggle={() => store.toggle(task.id)} onExpand={() => { setExpanded(task.id); setFocusId(task.id) }} onClose={() => setExpanded(null)} onUpdate={patch => store.update(task.id, patch)} onMove={(list, date) => { store.move(task.id, list, date); setExpanded(null) }} onDelete={() => { store.remove(task.id); setExpanded(null) }} />
  return <main className="app">
    <header className="app-header"><div className="brand-group"><span className="brand">QuietList</span><AboutPopover hasUpdate={pwa.needRefresh} updating={pwa.updating} onUpdate={pwa.applyUpdate} /></div><div className="header-actions"><nav className="view-nav" aria-label="切换视图"><button type="button" className={view === 'today' ? 'active' : ''} aria-current={view === 'today' ? 'page' : undefined} onClick={() => switchView('today')}>今天</button><button type="button" className={view === 'tomorrow' ? 'active' : ''} aria-current={view === 'tomorrow' ? 'page' : undefined} onClick={() => switchView('tomorrow')}>明天</button><button type="button" className={view === 'anytime' ? 'active' : ''} aria-current={view === 'anytime' ? 'page' : undefined} onClick={() => switchView('anytime')}>待办池</button></nav><button type="button" className="theme-trigger" aria-label={`外观主题：${themeLabel}（点击切换）`} title={`外观主题：${themeLabel}`} onClick={() => changeTheme(nextTheme)}><ThemeIcon size={17} strokeWidth={1.75} /></button><SyncPopover {...sync} getSnapshot={store.getSnapshot} applyRemote={store.applyRemote} /></div></header>
    <section aria-label={viewTitle}><div className="view-heading"><h1>{viewTitle}</h1><p>{view === 'today' ? <><time dateTime={today}>{todaySubtitle}</time>{visible.length > 5 && <span className="focus-hint">慢慢来，一次做一件事。</span>}</> : view === 'tomorrow' ? <><time dateTime={tomorrow}>{tomorrowSubtitle}</time>{visible.length > 5 && <span className="focus-hint">慢慢来，一次做一件事。</span>}</> : '想做的事，先放在这里。'}</p></div>
      {view === 'today' && overdue.length > 0 && <div className="rollover"><div className="rollover-heading"><span className="rollover-dot" /><span>之前还有 {overdue.length} 件事未完成</span></div><div className="rollover-actions"><button onClick={() => overdue.forEach(task => store.move(task.id, 'today', today))}>移入今天</button><button onClick={() => overdue.forEach(task => store.move(task.id, 'anytime', null))}>放回待办池</button><button onClick={() => setRolloverOpen(!rolloverOpen)}>{rolloverOpen ? '收起' : '逐条查看'}</button></div>{rolloverOpen && overdue.map(task => <div className="rollover-item" key={task.id}><span>{task.title}</span><span><button onClick={() => store.move(task.id, 'today', today)}>今天</button>{' · '}<button onClick={() => store.move(task.id, 'anytime', null)}>待办池</button></span></div>)}</div>}
      <QuickAddInput inputRef={inputRef} onAdd={handleAdd} placeholder={view === 'tomorrow' ? '提前记下明天的事…' : '记下想做的事…'} />
      <DndContext sensors={sensors} collisionDetection={closestCenter} onDragEnd={({ active: dragged, over }) => {
        if (!over || dragged.id === over.id) return
        const from = visible.findIndex(task => task.id === dragged.id)
        const to = visible.findIndex(task => task.id === over.id)
        if (from >= 0 && to >= 0) store.reorder(arrayMove(visible, from, to).map(task => task.id))
      }}><SortableContext items={visible.map(task => task.id)} strategy={verticalListSortingStrategy}><div key={view}><AnimatePresence initial={false}>{visible.map(task => <motion.div key={task.id} layout={!reduced} initial={reduced ? false : { opacity: 0 }} animate={{ opacity: 1 }} exit={reduced ? {} : { opacity: 0, height: 0 }} transition={reduced ? { duration: 0 } : { type: 'spring', stiffness: 420, damping: 32 }}><SortableTask id={task.id} disabled={expanded === task.id || store.pending.has(task.id)} onComplete={() => store.toggle(task.id)} onMove={() => store.move(task.id, view === 'today' ? 'anytime' : 'today', view === 'today' ? null : today)}>{renderTask(task)}</SortableTask></motion.div>)}</AnimatePresence>{visible.length === 0 && <p className="empty">{emptyText}</p>}</div></SortableContext></DndContext>
      {done.length > 0 && <div className="done-section"><button className="done-toggle" onClick={() => setDoneOpen(!doneOpen)} aria-expanded={doneOpen}>{doneOpen ? <ChevronDown size={14} /> : <ChevronRight size={14} />}已完成 {done.length} 项</button>{doneOpen && <div>{done.map(renderTask)}</div>}</div>}
    </section>
    {(store.notice || pwa.showPrompt) && <div className="toast-stack">
      {store.notice && <div className="toast" role="status"><span>{store.notice.text}</span>{store.notice.undoable && <button type="button" onClick={store.undo}>撤销 ⌘Z</button>}{store.notice.targetView && <button type="button" onClick={() => { switchView(store.notice!.targetView!); store.clearNotice() }}>查看</button>}</div>}
      {pwa.showPrompt && <div className="toast toast-update" role="status" aria-live="polite"><span>发现新版本</span><div className="toast-actions"><button type="button" disabled={pwa.updating} onClick={pwa.applyUpdate}>{pwa.updating ? '更新中…' : '更新'}</button>{!pwa.updating && <button type="button" className="toast-dismiss" onClick={pwa.dismiss}>稍后</button>}</div></div>}
    </div>}
  </main>
}
