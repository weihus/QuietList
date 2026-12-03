export function localDate(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

export function addDays(dateStr: string, days: number): string {
  const [year, month, day] = dateStr.split('-').map(Number)
  return localDate(new Date(year, month - 1, day + days))
}

export function tomorrowDate(from = localDate()): string {
  return addDays(from, 1)
}

export function formatShortDate(dateStr: string): string {
  const [, month, day] = dateStr.split('-').map(Number)
  return `${month}月${day}日`
}

export function formatDateSubtitle(dateStr: string): string {
  const [year, month, day] = dateStr.split('-').map(Number)
  const weekday = new Date(year, month - 1, day).getDay()
  return `${month}月${day}日 · 周${'日一二三四五六'[weekday]}`
}
