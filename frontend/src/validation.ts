export function normalizeDate(s: string) {
  if (!s) return ''
  if (/^\d{5}$/.test(s))
    s = new Date((+s - 25569) * 86400000).toISOString().slice(0, 10)
  const iso = s.replace(/^(\d\d)\.(\d\d)\.(\d{4})$/, '$3-$2-$1')
  if (
    !/^\d{4}-\d\d-\d\d$/.test(iso) ||
    !Number.isFinite(Date.parse(iso)) ||
    new Date(iso).toISOString().slice(0, 10) !== iso
  )
    throw Error('Некорректная дата')
  return iso
}
