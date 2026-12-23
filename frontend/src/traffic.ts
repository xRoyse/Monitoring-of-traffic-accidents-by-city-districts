import archive from './dtp.bin?url'
import { geometry, makeLayer, type Layer, type Row } from './model'
import { normalizeDate } from './validation'

type Sheet = {
  file: string
  sheet: string
  fields: string[]
  rows: [number, ...string[]][]
}

function toFeature(sheet: Sheet, [line, ...cells]: Sheet['rows'][number]): Row {
  const values = Object.fromEntries(
    sheet.fields.map((name, i) => [name, cells[i]]),
  )
  const { Долгота: longitude, Широта: latitude, ...properties } = values
  properties.Дата = normalizeDate(properties.Дата)
  return {
    type: 'Feature',
    id: ['dtp', sheet.file, sheet.sheet, line].join(':'),
    published: true,
    geometry: geometry({
      type: 'Point',
      coordinates: [Number(longitude), Number(latitude)],
    }),
    source: { file: sheet.file, sheet: sheet.sheet, line, longitude, latitude },
    properties,
  }
}

function sameRecord(a: Row, b: Row) {
  return (
    a.geometry.type === 'Point' &&
    b.geometry.type === 'Point' &&
    a.geometry.coordinates.length === b.geometry.coordinates.length &&
    a.geometry.coordinates.every((v, i) => v === b.geometry.coordinates[i]) &&
    Object.keys(a.properties).length === Object.keys(b.properties).length &&
    Object.keys(b.properties).every(
      (key) => a.properties[key] === b.properties[key],
    )
  )
}

// Old example IDs were random. Use both the example marker and its original
// geometry so that custom cameras and polygons are not deleted by layer name.
const examplePoints = new Set([
  '2026-06-18|44.536,48.723',
  '2026-06-12|44.512,48.708',
  '2026-05-21|44.525,48.712',
  '2026-04-04|44.497,48.719',
  '2026-03-26|44.492,48.695',
  '2026-06-12|44.5125,48.7083',
  '2026-06-18|44.537,48.7232',
])
const examplePolygon = [
  [
    [44.503, 48.71],
    [44.52, 48.716],
    [44.531, 48.71],
    [44.515, 48.702],
    [44.503, 48.71],
  ],
]

function isExample({ properties, geometry, source }: Row) {
  if (source?.file === 'ДТП предобраб. 2025 пример.xlsx') return true
  if (properties.Примечание !== 'Учебный пример') return false
  if (geometry.type === 'Point')
    return examplePoints.has(
      properties.Дата + '|' + geometry.coordinates.join(','),
    )
  return (
    properties.Название === 'Зона наблюдения' &&
    JSON.stringify(geometry.coordinates) === JSON.stringify(examplePolygon)
  )
}

export function cleanTraffic(layers: Layer[]): Layer[] {
  const candidates = new Map<string, Row[]>()
  return layers.flatMap((layer) => {
    const rows = layer.rows.filter((row) => {
      if (isExample(row)) return false
      if (row.geometry.type !== 'Point' || !row.properties['Вид ДТП'])
        return true
      // Only use coordinates to locate candidates. Compare all fields, including
      // the original decimal strings, before keeping the first identical row.
      const key = row.geometry.coordinates.join(',')
      const bucket = candidates.get(key)
      if (!bucket) {
        candidates.set(key, [row])
        return true
      }
      if (
        bucket.some(
          (other) =>
            other.source?.longitude === row.source?.longitude &&
            other.source?.latitude === row.source?.latitude &&
            sameRecord(other, row),
        )
      )
        return false
      bucket.push(row)
      return true
    })
    if (rows.length === layer.rows.length) return [layer]
    return rows.length ? [{ ...layer, rows }] : []
  })
}

function trafficLayer(name: string, rows: Row[], color: string) {
  const date = (r: Row) => r.properties.Дата + ' ' + r.properties.Время
  rows.sort((a, b) => date(b).localeCompare(date(a)))
  const layer = makeLayer(name, rows, color)
  const body = [
    'Дата',
    'Время',
    'Место',
    'МО',
    'Населенный пункт',
    'Улица',
    'Дом',
    'Дорога',
    'Километр',
    'Метр',
    'Погибло',
    'Ранено',
  ]
  return {
    ...layer,
    published: true,
    body: body.filter((name) => layer.fields.includes(name)),
  }
}

export async function prepareTraffic() {
  const response = await fetch(archive)
  if (!response.ok || !response.body)
    throw Error('Не удалось загрузить исходные данные ДТП.')
  const stream = response.body.pipeThrough(new DecompressionStream('gzip'))
  const sheets: Sheet[] = await new Response(stream).json()
  const sources = sheets.map((sheet) =>
    sheet.rows.map((row) => toFeature(sheet, row)),
  )
  if (!sources.length || sources.some((rows) => !rows.length))
    throw Error('В источнике нет записей ДТП.')
  return (saved: Layer[]) => {
    const existing = cleanTraffic(saved)
    const injured: Row[] = [],
      material: Row[] = []
    for (const rows of sources) {
      // Reuse a complete, already visible import even if the user renamed it.
      const copy = existing.find(
        (layer) =>
          layer.published &&
          layer.rows.length === rows.length &&
          layer.rows.every(
            (row, i) => row.published && sameRecord(row, rows[i]),
          ),
      )
      if (copy) {
        copy.rows = copy.rows.map((row, i) => ({
          ...row,
          source: rows[i].source,
        }))
        continue
      }
      for (const row of rows) {
        const p = row.properties
        if (Number(p.Погибло) + Number(p.Ранено) > 0) injured.push(row)
        else material.push(row)
      }
    }
    const result: Layer[] = []
    if (material.length)
      result.push(trafficLayer('ДТП без пострадавших', material, '#1b59a3'))
    if (injured.length)
      result.push(trafficLayer('ДТП с пострадавшими', injured, '#c0362c'))
    return [...result, ...existing]
  }
}
