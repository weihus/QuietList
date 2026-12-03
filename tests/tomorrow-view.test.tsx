import { test, afterEach, after } from 'node:test'
import assert from 'node:assert/strict'
import { webcrypto } from 'node:crypto'
import { JSDOM } from 'jsdom'
import { addDays, formatShortDate, localDate, tomorrowDate } from '../src/utils/date'
import { TASKS_KEY } from '../src/store/localStore'
import type { Task } from '../src/types/task'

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
  SVGElement: dom.window.SVGElement,
  Element: dom.window.Element,
  Node: dom.window.Node,
  Event: dom.window.Event,
  getComputedStyle: dom.window.getComputedStyle,
  requestAnimationFrame: (fn: FrameRequestCallback) => setTimeout(() => fn(performance.now()), 0),
})
Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true })
Object.defineProperty(window, 'matchMedia', {
  configurable: true,
  value: (query: string) => ({
    matches: query.includes('prefers-reduced-motion'),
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
const { render, fireEvent, waitFor, cleanup } = await import('@testing-library/react')
const { default: App } = await import('../src/App')

void React

afterEach(() => {
  cleanup()
  localStorage.clear()
  sessionStorage.clear()
})

after(() => {
  dom.window.close()
})

test('addDays handles month-end and leap-year boundaries in local calendar', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01')
  assert.equal(addDays('2028-02-28', 1), '2028-02-29')
  assert.equal(addDays('2028-02-29', 1), '2028-03-01')
})

test('Tomorrow view creates tomorrow-dated tasks directly without redundant row date badge', () => {
  const today = localDate()
  const tomorrow = tomorrowDate(today)
  const dayAfter = addDays(today, 2)
  const seeded: Task[] = [
    { id: 'future-1', title: '后天开会', notes: '', list: 'today', scheduledDate: dayAfter, subtasks: [], order: 1, completedAt: null, createdAt: 1, updatedAt: 1, deletedAt: null },
  ]
  localStorage.setItem(TASKS_KEY, JSON.stringify(seeded))

  const view = render(<App />)
  fireEvent.click(view.getByRole('button', { name: '明天' }))
  assert.equal(view.getByRole('heading', { level: 1 }).textContent, '明天')
  assert.ok(view.getByText('明天还没有安排。'))

  const input = view.getByLabelText('添加任务') as HTMLInputElement
  assert.equal(input.placeholder, '提前记下明天的事…')
  fireEvent.change(input, { target: { value: '准备周会材料' } })
  fireEvent.submit(input.closest('form')!)

  assert.ok(view.getByText('准备周会材料'))
  assert.equal(view.queryByText('后天开会'), null)
  // Row in Tomorrow view should not repeat tomorrow's date next to title
  assert.equal(view.queryByText(formatShortDate(tomorrow)), null)

  const stored = JSON.parse(localStorage.getItem(TASKS_KEY) ?? '[]') as Task[]
  const created = stored.find(task => task.title === '准备周会材料')
  assert.equal(created?.list, 'today')
  assert.equal(created?.scheduledDate, tomorrow)

  // Future task beyond tomorrow stays in Anytime with its short date label
  fireEvent.click(view.getByRole('button', { name: '待办池' }))
  assert.ok(view.getByText('后天开会'))
  assert.ok(view.getByText(formatShortDate(dayAfter)))
  assert.equal(view.queryByText('准备周会材料'), null)
})

test('typing "明天 ..." in Today announces destination and jumps to Tomorrow on click', () => {
  const view = render(<App />)
  const input = view.getByLabelText('添加任务') as HTMLInputElement
  fireEvent.change(input, { target: { value: '明天 寄快递' } })
  fireEvent.submit(input.closest('form')!)

  assert.equal(view.queryByText('寄快递'), null)
  assert.ok(view.getByText('已安排到明天'))
  fireEvent.click(view.getByRole('button', { name: '查看' }))

  assert.equal(view.getByRole('heading', { level: 1 }).textContent, '明天')
  assert.ok(view.getByText('寄快递'))
})

test('keyboard 1/2/3 switches views, moving to Tomorrow supports undo, and T pulls from Tomorrow to Today', async () => {
  const view = render(<App />)
  const input = view.getByLabelText('添加任务') as HTMLInputElement
  fireEvent.change(input, { target: { value: '买咖啡' } })
  fireEvent.submit(input.closest('form')!)
  input.blur()

  // Move from Today -> Tomorrow via expanded toolbar, then undo
  fireEvent.click(view.getByText('买咖啡'))
  const toolbarTomorrow = view.getAllByRole('button', { name: '明天' }).at(-1)!
  fireEvent.click(toolbarTomorrow)
  assert.equal(view.queryByText('买咖啡'), null)
  assert.ok(view.getByText('已安排到明天'))

  fireEvent.click(view.getByRole('button', { name: '撤销 ⌘Z' }))
  assert.ok(view.getByText('买咖啡'))

  // Move to Tomorrow again, jump with key '2', focus with ArrowDown, pull back to Today with 't'
  fireEvent.click(view.getByText('买咖啡'))
  fireEvent.click(view.getAllByRole('button', { name: '明天' }).at(-1)!)
  fireEvent.keyDown(window, { key: '2' })
  assert.equal(view.getByRole('heading', { level: 1 }).textContent, '明天')
  assert.ok(view.getByText('买咖啡'))

  fireEvent.keyDown(window, { key: 'ArrowDown' })
  fireEvent.keyDown(window, { key: 't' })
  assert.ok(view.getByText('已移入今天'))
  await waitFor(() => assert.equal(view.queryByText('买咖啡'), null))

  fireEvent.keyDown(window, { key: '1' })
  assert.ok(view.getByText('买咖啡'))

  fireEvent.keyDown(window, { key: '3' })
  assert.equal(view.getByRole('heading', { level: 1 }).textContent, '待办池')
})

test('theme icon button cycles system -> light -> dark -> system', () => {
  const view = render(<App />)
  const btn = view.getByRole('button', { name: '外观主题：跟随系统（点击切换）' })
  fireEvent.click(btn)
  assert.equal(btn.getAttribute('aria-label'), '外观主题：浅色（点击切换）')
  fireEvent.click(btn)
  assert.equal(btn.getAttribute('aria-label'), '外观主题：深色（点击切换）')
  fireEvent.click(btn)
  assert.equal(btn.getAttribute('aria-label'), '外观主题：跟随系统（点击切换）')
})
