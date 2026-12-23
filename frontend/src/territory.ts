import type { Polygon, MultiPolygon, Feature, Position } from 'geojson'
import { booleanPointInPolygon } from '@turf/boolean-point-in-polygon'
import { distance } from '@turf/distance'
import { area } from '@turf/area'
import { pointOnFeature } from '@turf/point-on-feature'
import { kinks } from '@turf/kinks'
import { forSearch, geometry, label, type Entry, pointText } from './model'

export type XY = [number, number]
export type Box = [number, number, number, number]
export type Shape = Polygon | MultiPolygon
export type Territory = {
  id: string
  name: string
  parent?: string
  level: Level
  geometry: Shape
  center: XY
  bbox: Box
  km: number
  circle?: { origin: XY; meters: number }
}
export type Atlas = { timestamp: string; areas: Territory[] }
export const levels = {
  region: 'Волгоградская область',
  municipal: 'Районы и округа области',
  city: 'Районы Волгограда',
  settlement: 'Городские и сельские поселения',
  locality: 'Населённые пункты',
  education: 'Учебные заведения · 100 м',
  custom: 'Свои территории',
}
export type Level = keyof typeof levels
export const indicators = {
  total: 'Количество ДТП',
  injury: 'ДТП с пострадавшими',
  dead: 'Погибло',
  hurt: 'Ранено',
  kids: 'ДТП с пострадавшими детьми',
  percent: 'Доля ДТП с пострадавшими, %',
  density: 'ДТП на км²',
  objects: 'Все точки видимых слоёв',
}
export type Indicator = keyof typeof indicators
export type AreaMap = {
  features: Feature<Shape>[]
  labels: {
    center: XY
    id: string
    name: string
    value: string
    selected: boolean
  }[]
  focus: Box | undefined
  view: (zoom: number, center: XY) => void
  pick: (id: string) => void
  sketch?: Position[]
  add?: (p: XY) => void
}
export function fits(b: Box, p: Position) {
  return p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3]
}
export function includesPoint(a: Territory, p: Position) {
  if (a.circle)
    return distance(a.circle.origin, p, { units: 'meters' }) <= a.circle.meters
  return fits(a.bbox, p) && booleanPointInPolygon(p, a.geometry)
}
export function bounds(boxes: Box[]): Box {
  const out: Box = [Infinity, Infinity, -Infinity, -Infinity]
  for (const b of boxes) {
    out[0] = Math.min(out[0], b[0])
    out[1] = Math.min(out[1], b[1])
    out[2] = Math.max(out[2], b[2])
    out[3] = Math.max(out[3], b[3])
  }
  return out
}
export function customArea(
  g: Shape,
  name: string,
  id: string,
  circle?: Territory['circle'],
): Territory {
  if (
    !g ||
    !['Polygon', 'MultiPolygon'].includes(g.type) ||
    !g.coordinates?.length
  )
    throw Error('Нужен контур Polygon или MultiPolygon.')
  const parts = g.type === 'Polygon' ? [g.coordinates] : g.coordinates
  const boxes: Box[] = []
  for (const coordinates of parts) {
    const poly = { type: 'Polygon' as const, coordinates }
    geometry(poly)
    if (coordinates.flat().length < 1500 && kinks(poly).features.length)
      throw Error('Контур пересекает сам себя.')
    for (const [x, y] of coordinates[0]) boxes.push([x, y, x, y])
  }
  const km = area(g) / 1e6
  if (!Number.isFinite(km) || km <= 0) throw Error('Проверьте площадь контура.')
  return {
    id,
    name,
    level: 'custom',
    km: circle ? (Math.PI * circle.meters ** 2) / 1e6 : km,
    circle,
    geometry: g,
    bbox: bounds(boxes),
    center: pointOnFeature(g).geometry.coordinates as XY,
  }
}
export const districtName = (a: Territory) =>
  a.name.replace(/^(городской|муниципальный) округ /, '')
export const number = (n: number) =>
  Number.isFinite(n)
    ? n.toLocaleString('ru-RU', {
        maximumFractionDigits: n > 0 && n < 0.01 ? 5 : 2,
      })
    : '—'
export const isCrash = (e: Entry) =>
  e.row.geometry.type === 'Point' &&
  !!(e.row.source || e.row.properties['Вид ДТП'])
const field = (e: Entry, k: string) => {
  const s = e.row.properties[k]
  return s?.trim() && Number.isFinite(+s) ? +s : NaN
}
export const victims = (e: Entry) => field(e, 'Погибло') + field(e, 'Ранено')
export const children = (e: Entry) =>
  field(e, 'Погибло детей') + field(e, 'Ранено детей')
export function timeGroup(e: Entry) {
  const s = e.row.properties.Время
  if (!/^\d{1,2}:\d\d/.test(s)) return 'Время не указано'
  const h = Number(s.split(':')[0])
  return h < 6 ? '00–06' : h < 12 ? '06–12' : h < 18 ? '12–18' : '18–24'
}
export function review(e: Entry, municipal?: Territory, city?: Territory) {
  const place = e.row.properties.Место
  if (!place || !isCrash(e)) return ''
  const [region, mo, district] = forSearch(place).split(/,\s*/)
  if (region !== 'волгоградская область' || !mo) return ''
  if (!municipal) return 'Вне муниципальных границ или на стыке'
  const name = forSearch(districtName(municipal))
  const alias: Record<string, string> = {
    михайловка: 'михайловский район',
    урюпинск: 'урюпинский район',
    камышин: 'камышинский район',
    фролово: 'фроловский район',
  }
  if (mo !== name && mo !== alias[name]) return municipal.name
  if (
    district &&
    city &&
    district.replace(/ район$/, '') !==
      forSearch(city.name).replace(/ район$/, '')
  )
    return city.name
  return ''
}
export function summarize(rows: Entry[], km: number) {
  let total = 0,
    dead = 0,
    hurt = 0,
    kids = 0,
    injury = 0,
    kidCount = 0
  for (const e of rows) {
    if (!isCrash(e)) continue
    total++
    dead += field(e, 'Погибло')
    hurt += field(e, 'Ранено')
    const v = victims(e),
      c = children(e)
    injury += Number.isFinite(v) ? Number(v > 0) : NaN
    kids += Number.isFinite(c) ? Number(c > 0) : NaN
    kidCount += c
  }
  return {
    total,
    dead,
    hurt,
    kids,
    injury,
    kidCount,
    percent: total ? (injury * 100) / total : NaN,
    density: total / km,
    objects: rows.length,
  }
}
export type Result = {
  a: Territory
  rows: Entry[]
  value: number
  color: string
}
export function scale(values: number[]) {
  const good = values
    .filter((x) => x > 0 && Number.isFinite(x))
    .sort((a, b) => a - b)
  const cuts = [
    ...new Set(
      [1, 2, 3, 4, 5]
        .map((i) => good[Math.ceil((good.length * i) / 5) - 1])
        .filter((x) => x !== undefined),
    ),
  ]
  const colors = ['#a2d9bf', '#ebdd89', '#efac5e', '#db6756', '#92344f']
  const ramp = cuts.map((max, i) => ({
    max,
    color:
      colors[cuts.length === 1 ? 2 : Math.round((4 * i) / (cuts.length - 1))],
  }))
  return {
    ramp,
    paint: (x: number) =>
      !Number.isFinite(x)
        ? '#b4b8c5'
        : ramp.find((s) => x > 0 && x <= s.max)?.color || '#e3ebf2',
  }
}
export const street = (e: Entry) => {
  const p = e.row.properties
  if (p.Улица)
    return [p.Место?.replace(/^Волгоградская область,?\s*/, ''), p.Улица]
      .filter(Boolean)
      .join(', ')
  if (p.Дорога)
    return [p.Дорога, p.Километр && p.Километр + ' км']
      .filter(Boolean)
      .join(' · ')
  return ''
}
export function distribution(
  rows: Entry[],
  read: (e: Entry) => string,
  chronological = false,
) {
  const m = new Map<string, number>()
  for (const e of rows) {
    const key = read(e) || 'Нет данных'
    m.set(key, (m.get(key) ?? 0) + 1)
  }
  return Array.from(m).sort((a, b) =>
    chronological ? a[0].localeCompare(b[0], 'ru') : b[1] - a[1],
  )
}
export const charts: [string, (e: Entry) => string, boolean?][] = [
  ['По месяцам', (e) => e.row.properties.Дата?.slice(0, 7), true],
  ['Время суток, ч', timeGroup, true],
  ['Виды ДТП', (e) => e.row.properties['Вид ДТП']],
  ['Погода', (e) => e.row.properties['Состояние погоды']],
  ['Состояние покрытия', (e) => e.row.properties['Состояние проезжей части']],
  ['Улицы и участки дорог', street],
]
export async function exportArea(
  name: string,
  rows: Entry[],
  scope: Result[],
  metric: Indicator,
  stamp: string,
  notes: Map<Entry, string>,
  assigned: (e: Entry) => string[],
  description: string,
) {
  const { default: Excel } = await import('exceljs')
  const book = new Excel.Workbook()
  function sheet(name: string, headers: string[], data: (string | number)[][]) {
    const s = book.addWorksheet(name, {
      views: [{ state: 'frozen', ySplit: 1 }],
    })
    s.columns = headers.map((header, i) => ({
      header,
      width: i === 0 ? 36 : 24,
    }))
    s.addRows(data)
    s.getRow(1).font = { bold: true, color: { argb: 'FFFFFFFF' } }
    s.getRow(1).eachCell(
      (c) =>
        (c.fill = {
          type: 'pattern',
          pattern: 'solid',
          fgColor: { argb: 'FF215EA6' },
        }),
    )
    s.autoFilter = {
      from: { row: 1, column: 1 },
      to: { row: 1, column: headers.length },
    }
  }
  sheet(
    'Параметры',
    ['Выборка', 'Значение'],
    [
      ['Территория', name],
      ['Показатель', indicators[metric]],
      ['Фильтры', description],
      ['Границы', stamp],
      [
        'Распределение',
        scope.some((r) => ['education', 'custom'].includes(r.a.level))
          ? 'По исходным координатам. Для пересекающихся зон точка учтена в каждой, в списке объектов — один раз.'
          : 'По исходным координатам, неоднозначные точки выделены отдельно',
      ],
    ],
  )
  const clean = (n: number) => (Number.isFinite(n) ? n : '—')
  sheet(
    'Территории',
    [
      'Название',
      'Район или округ',
      'Площадь, км²',
      ...Object.values(indicators),
      'Детей погибло и ранено',
    ],
    scope.map(({ a, rows }) => {
      const stats = summarize(rows, a.km)
      return [
        a.name,
        a.parent || '',
        a.km,
        ...(Object.keys(indicators) as Indicator[]).map((k) => clean(stats[k])),
        clean(stats.kidCount),
      ]
    }),
  )
  const traffic = rows.filter(isCrash)
  sheet(
    'Распределение',
    ['Раздел', 'Значение', 'ДТП'],
    charts.flatMap(([n, fn, sort]) =>
      distribution(traffic, fn, sort).map(([v, c]) => [n, v, c]),
    ),
  )
  const fields = [
    ...new Set(
      rows.flatMap((e) =>
        e.layer.fields.filter((k) => !e.layer.hidden.includes(k)),
      ),
    ),
  ]
  const areas = new Map<Entry, string[]>()
  for (const { a, rows } of scope)
    for (const e of rows) {
      const names = areas.get(e) ?? []
      names.push(a.name)
      areas.set(e, names)
    }
  sheet(
    'Объекты',
    [
      'Объект',
      'Слой',
      'Долгота',
      'Широта',
      'Проверить',
      'Территория выборки',
      'Район или округ области',
      'Район Волгограда',
      'Поселение',
      'Населённый пункт по координатам',
      ...fields,
    ],
    rows.map((e) => [
      label(e),
      e.layer.name,
      pointText(e.row, 0),
      pointText(e.row, 1),
      notes.get(e) || '',
      areas.get(e)?.join(' · ') || name,
      ...assigned(e),
      ...fields.map((k) =>
        e.layer.hidden.includes(k) ? '' : (e.row.properties[k] ?? ''),
      ),
    ]),
  )
  const a = document.createElement('a')
  a.href = URL.createObjectURL(
    new Blob([(await book.xlsx.writeBuffer()) as BlobPart], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    }),
  )
  a.download = name.replace(/[^\p{L}\p{N} ._-]/gu, '_').slice(0, 96) + '.xlsx'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 30000)
}
