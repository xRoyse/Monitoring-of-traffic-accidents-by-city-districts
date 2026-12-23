import regionUrl from './region.bin?url'

export const regional = [
  { id: 4, title: 'Городская', hint: 'Улицы, здания и номера домов' },
  { id: 5, title: 'Автодороги', hint: 'Трассы, светофоры и переходы' },
  { id: 6, title: 'Ночная', hint: 'Тёмная схема с контрастной дорожной сетью' },
] as const
export type RegionalId = (typeof regional)[number]['id']
export const isRegional = (id: number): id is RegionalId =>
  regional.some((item) => item.id === id)

type Tile = { x: number; y: number; z: number }
type Feature = [kind: string, minZoom: number, title: string, paths: number[][]]
type Index = Record<string, [offset: number, size: number]>
const side = 512
let index: Promise<{ entries: Index; start: number }> | undefined
const cache = new Map<string, Promise<Feature[]>>()

/** В файле независимые gzip-блоки. Не скачиваем всю область, даже если сервер
 * не поддерживает Range. Координаты происшествий в запрос не попадают. */
async function bytes(offset: number, size: number) {
  const range = offset + '-' + (offset + size - 1)
  // После обновления файла браузер может прислать If-Range и получить весь
  // архив (200). Отменяем поток и повторяем Range по отдельному URL без кеша.
  for (const url of [regionUrl, regionUrl + '?range=' + range]) {
    const response = await fetch(url, {
      headers: { Range: 'bytes=' + range },
      cache: 'no-store',
      signal: AbortSignal.timeout(12000),
    })
    if (response.status === 206 && response.body &&
        response.headers.get('Content-Range')?.startsWith('bytes ' + range + '/')) return response
    await response.body?.cancel()
    if (response.status !== 200) break
  }
  throw Error('Нет доступа к фрагменту карты')
}

async function unpack<T>(offset: number, size: number): Promise<T> {
  const response = await bytes(offset, size)
  return new Response(
    response.body!.pipeThrough(new DecompressionStream('gzip')),
  ).json()
}

async function readIndex() {
  const header = await (await bytes(0, 4)).arrayBuffer()
  const size = new DataView(header).getUint32(0, true)
  return { entries: await unpack<Index>(4, size), start: size + 4 }
}

/** Сетка соответствует prepare-region.py. Соседние тайлы и разные стили
 * используют один запрос. Неудачный ответ можно повторить при новом показе. */
async function features({ x, y, z }: Tile) {
  const [level, highest] =
    z <= 6
      ? [2, 6]
      : z <= 9
        ? [6, 9]
        : z <= 12
          ? [9, 12]
          : z <= 14
            ? [11, 14]
            : [13, 19]
  const key = [level, x >> (z - level), y >> (z - level)].join('/')
  const { entries, start } = await (index ??= readIndex().catch((error) => {
    index = undefined
    throw error
  }))
  const entry = entries[key]
  if (!entry) return []
  let pending = cache.get(key)
  if (pending) cache.delete(key)
  else {
    pending = unpack<Feature[]>(start + entry[0], entry[1])
      .then((rows) => {
        // Распаковываем смещения один раз при загрузке ячейки.
        const unit = 2 ** (19 - highest)
        for (const [, , , rings] of rows) {
          for (const path of rings) {
            for (let i = 0; i < path.length; i++)
              path[i] = path[i] * unit + (i >= 2 ? path[i - 2] : 0)
          }
        }
        return rows
      })
      .catch((error) => {
        if (cache.get(key) === pending) cache.delete(key)
        throw error
      })
  }
  cache.set(key, pending)
  if (cache.size > 18) cache.delete(cache.keys().next().value!)
  return pending
}

const paint = {
  4: {
    paper: '#f7f5ed',
    blocks: '#ebeae5',
    industrial: '#e7e4eb',
    park: '#c5e1be',
    water: '#a0d4ed',
    building: '#d3cec6',
    edge: '#b7b2ac',
    rail: '#a19c98',
    minor: '#ffffff',
    street: '#ffffff',
    tertiary: '#fff9df',
    secondary: '#ffeaac',
    primary: '#ffd08a',
    trunk: '#ffaf79',
    casing: '#c8c2b5',
    walk: '#c99f8b',
    text: '#25354a',
    halo: '#ffffff',
    house: '#514d4b',
    stream: '#20688e',
  },
  5: {
    paper: '#f5f6f7',
    blocks: '#e6ebef',
    industrial: '#e0e5e9',
    park: '#dce9df',
    water: '#b4d7e9',
    building: '#d7dee5',
    edge: '#cbd3dc',
    rail: '#969da5',
    minor: '#ffffff',
    street: '#ffffff',
    tertiary: '#fff2bf',
    secondary: '#ffdb71',
    primary: '#ffae49',
    trunk: '#f88056',
    casing: '#9fa9b6',
    walk: '#9e9ea6',
    text: '#172d46',
    halo: '#ffffff',
    house: '#45546a',
    stream: '#236e94',
  },
  6: {
    paper: '#172332',
    blocks: '#202f40',
    industrial: '#2d3749',
    park: '#1b3d3c',
    water: '#0e4866',
    building: '#35465b',
    edge: '#465669',
    rail: '#68778b',
    minor: '#43556b',
    street: '#596c84',
    tertiary: '#77879c',
    secondary: '#a2906b',
    primary: '#c8a05f',
    trunk: '#e4af67',
    casing: '#142132',
    walk: '#758194',
    text: '#f2f6ff',
    halo: '#152435',
    house: '#c5d3e2',
    stream: '#88c9ed',
  },
}
const roadKinds = [
  'track',
  'drive',
  'street',
  'tertiary',
  'secondary',
  'primary',
  'trunk',
]
const towns = ['city', 'town', 'village', 'hamlet', 'suburb', 'neighbourhood']
const labelOffset = (kind: string) => (kind === 'city' ? 34 : 24)
const order = [
  'blocks',
  'industrial',
  'park',
  'water',
  'river',
  'municipal',
  'region',
  'rail',
  'building',
  'walk',
  ...roadKinds,
]
type Caption = {
  x: number
  y: number
  angle: number
  text: string
  size: number
  priority: number
  kind: string
  shield?: boolean
}
type Box = { x: number; y: number; w: number; h: number }

/** Ищем достаточно прямой участок под подпись. Ориентация текста не зависит
 * от направления оцифровки улицы. Якоря считаются до отсечения краем тайла. */
function streetLabels(
  points: number[],
  name: string,
  kind: string,
  priority: number,
  font: number,
  labels: Caption[],
  route: boolean,
) {
  const step = route ? 300 : 410
  const width = Math.min(196, name.length * font * 0.54)
  let start = 0
  for (let i = 2; i < points.length; i += 2) {
    const dx = points[i] - points[start],
      dy = points[i + 1] - points[start + 1]
    const len = Math.hypot(dx, dy)
    if (len < width + 10 && i + 2 < points.length) continue
    if (len < Math.min(width * 0.75, 110)) break
    let angle = Math.atan2(dy, dx)
    if (angle > Math.PI / 2) angle -= Math.PI
    if (angle < -Math.PI / 2) angle += Math.PI
    const steps = Math.max(1, Math.floor(len / step))
    for (let n = 0; n < steps; n++) {
      const t = (n + 0.5) / steps
      labels.push({
        x: points[start] + dx * t,
        y: points[start + 1] + dy * t,
        angle: route ? 0 : angle,
        text: name,
        kind,
        size: font,
        priority,
        shield: route,
      })
    }
    start = i
  }
}

/** Отрисовываем надписи на русском после геометрии, начиная с городов и трасс.
 * Запас вокруг тайла нужен для шрифтов и одинаковых решений на соседних тайлах. */
function lettering(
  ctx: CanvasRenderingContext2D,
  labels: Caption[],
  id: RegionalId,
) {
  const colors = paint[id]
  const used: Box[] = []
  const repeats = new Map<string, Box[]>()
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (const { x, y, angle, text, size, priority, kind, shield } of labels.sort(
    (a, b) => b.priority - a.priority,
  )) {
    if (x < -140 || y < -140 || x > side + 140 || y > side + 140) continue
    ctx.font =
      (priority >= 10 ? '620 ' : '470 ') +
      size +
      'px "Golos Text Variable", sans-serif'
    const width = ctx.measureText(text).width
    if (width > 205) continue
    const cos = Math.abs(Math.cos(angle)),
      sin = Math.abs(Math.sin(angle))
    const w = (width * cos + size * sin) / 2 + (shield ? 8 : 3)
    const h = (width * sin + size * cos) / 2 + (shield ? 5 : 2)
    if (
      used.some(
        (a) => Math.abs(a.x - x) < a.w + w && Math.abs(a.y - y) < a.h + h,
      )
    )
      continue
    const nearby = repeats.get(text) ?? []
    if (
      kind !== 'building' &&
      nearby.some((a) => Math.hypot(x - a.x, y - a.y) < 225)
    )
      continue
    const box = { x, y, w, h }
    used.push(box)
    nearby.push(box)
    repeats.set(text, nearby)
    ctx.save()
    ctx.translate(x, y)
    ctx.rotate(angle)
    if (shield) {
      ctx.fillStyle = '#30644b'
      ctx.fillRect(-w + 3, -h + 2, 2 * w - 6, 2 * h - 4)
      ctx.fillStyle = 'white'
    } else {
      ctx.strokeStyle = kind === 'building' ? colors.building : colors.halo
      ctx.lineWidth = kind === 'building' ? 2 : 3
      ctx.strokeText(text, 0, 0)
      ctx.fillStyle =
        kind === 'building'
          ? colors.house
          : kind === 'river'
            ? colors.stream
            : colors.text
    }
    ctx.fillText(text, 0, 0)
    ctx.restore()
  }
}

/** Совместная отрисовка для MapLibre и Leaflet. z соответствует тайлам 512 px.
 * Вначале отбрасываем объекты за пределами кадра, затем рисуем улицы
 * по классу, чтобы проезды не перекрывали магистрали. */
export async function renderRegion(
  canvas: HTMLCanvasElement,
  tile: Tile,
  id: RegionalId,
  signal?: AbortSignal,
) {
  const { x, y, z } = tile
  const rows = await features(tile)
  signal?.throwIfAborted()
  const ratio = Math.min(2, Math.max(1.5, window.devicePixelRatio))
  canvas.width = canvas.height = side * ratio
  const ctx = canvas.getContext('2d')
  if (!ctx) throw Error('Невозможно нарисовать карту')
  ctx.scale(ratio, ratio)
  ctx.lineCap = ctx.lineJoin = 'round'
  const color = paint[id]
  ctx.fillStyle = color.paper
  ctx.fillRect(0, 0, side, side)
  const scale = 2 ** (20 - z)
  const ox = x * side,
    oy = y * side
  const lines = new Map<string, Path2D>()
  const labels: Caption[] = []
  const signs: [number, number, boolean][] = []
  for (const [kind, min, title, paths] of rows) {
    if (z < min) continue
    const path = paths[0]
    let left = Infinity,
      top = Infinity,
      right = -Infinity,
      bottom = -Infinity
    for (let i = 0; i < path.length; i += 2) {
      left = Math.min(left, path[i])
      right = Math.max(right, path[i])
      top = Math.min(top, path[i + 1])
      bottom = Math.max(bottom, path[i + 1])
    }
    if (
      right < (ox - 150) * scale ||
      left > (ox + side + 150) * scale ||
      bottom < (oy - 150) * scale ||
      top > (oy + side + 150) * scale
    )
      continue
    const cx = (left + right) / (2 * scale) - ox,
      cy = (top + bottom) / (2 * scale) - oy
    if (path.length === 2) {
      if (kind === 'signal' || kind === 'crossing') {
        if (id === 5 && (kind === 'signal' || z >= 16))
          signs.push([cx, cy, kind === 'signal'])
      } else {
        labels.push({
          x: cx,
          // На обзорных масштабах центры городов обычно заняты группами ДТП.
          y: cy - (z <= 9 ? labelOffset(kind) : 0),
          angle: 0,
          text: title,
          size: kind === 'city' ? 16 : kind === 'town' ? 14 : 12,
          priority: 25 - towns.indexOf(kind),
          kind,
        })
      }
      continue
    }
    if (id === 5 && (kind === 'walk' || (kind === 'building' && z < 16)))
      continue
    const shape = lines.get(kind) ?? new Path2D()
    lines.set(kind, shape)
    for (const ring of paths) {
      shape.moveTo(ring[0] / scale - ox, ring[1] / scale - oy)
      for (let i = 2; i < ring.length; i += 2)
        shape.lineTo(ring[i] / scale - ox, ring[i + 1] / scale - oy)
    }
    if (!title) continue
    if (kind === 'building') {
      if (
        z >= 16 &&
        id !== 5 &&
        Math.max(right - left, bottom - top) / scale >= 15
      ) {
        labels.push({
          x: cx,
          y: cy,
          angle: 0,
          text: title,
          size: z >= 18 ? 12 : 10,
          priority: 0,
          kind,
        })
      }
      continue
    }
    const [name, ref] = title.split('|')
    const rank = roadKinds.indexOf(kind)
    const route = ref && z >= (id === 5 ? 6 : 8) && (id === 5 || z <= 11)
    const text = route ? ref : name || ref
    if (!text || (!route && z < (kind === 'river' ? 9 : rank >= 3 ? 11 : 13)))
      continue
    const points = path.map((n, i) => n / scale - (i % 2 ? oy : ox))
    streetLabels(
      points,
      text,
      kind,
      route ? 16 : rank + 3,
      z >= 15 ? 13 : 11,
      labels,
      !!route,
    )
  }

  for (const kind of order) {
    const shape = lines.get(kind)
    if (!shape) continue
    const stroke = (ink: string, width: number) => {
      ctx.lineWidth = width
      ctx.strokeStyle = ink
      ctx.stroke(shape)
    }
    if (
      kind === 'building' ||
      kind === 'park' ||
      kind === 'water' ||
      kind === 'blocks' ||
      kind === 'industrial'
    ) {
      ctx.fillStyle = color[kind]
      ctx.fill(shape)
      if (kind === 'building' && z >= 16) stroke(color.edge, 0.8)
    } else if (kind === 'region' || kind === 'municipal') {
      const border = kind === 'region'
      ctx.setLineDash(border ? [] : [3, 3])
      stroke(
        id === 6 ? '#77889d' : border ? '#758192' : '#b5bcc1',
        border ? 1.6 : 0.85,
      )
      ctx.setLineDash([])
    } else if (kind === 'river') {
      stroke(color.water, z < 11 ? 1.6 : 2.8)
    } else if (kind === 'rail' || kind === 'walk' || kind === 'track') {
      ctx.setLineDash(kind === 'rail' ? [7, 4] : [2, 3])
      stroke(
        kind === 'rail' ? color.rail : color.walk,
        kind === 'rail' ? 1.6 : 1,
      )
      ctx.setLineDash([])
    } else {
      const rank = roadKinds.indexOf(kind)
      const width = Math.max(
        1,
        (rank + 1) * 0.45 + Math.max(0, z - 10) * 0.42,
        Math.min(96, [0, 3.8, 6, 7, 9, 10, 12][rank] * 2 ** (z - 16) * 1.25),
      )
      const weight =
        (width + (id === 5 && rank >= 3 ? 1.7 : 0)) * (z <= 6 ? 0.62 : 1)
      stroke(color.casing, weight + (z < 10 ? 0.6 : 1.55))
      stroke(
        kind === 'drive'
          ? color.minor
          : color[
              kind as 'street' | 'tertiary' | 'secondary' | 'primary' | 'trunk'
            ],
        weight,
      )
    }
  }
  if (z <= 9) {
    ctx.fillStyle = color.text
    for (const { x, y, kind } of labels) {
      if (!towns.includes(kind)) continue
      ctx.beginPath()
      ctx.arc(x, y + labelOffset(kind), kind === 'city' ? 3 : 2, 0, Math.PI * 2)
      ctx.fill()
    }
  }
  lettering(ctx, labels, id)
  for (const [px, py, signal] of signs) {
    ctx.fillStyle = 'white'
    ctx.fillRect(px - 6, py - 6, 12, 12)
    if (signal) {
      ctx.fillStyle = '#192e43'
      ctx.fillRect(px - 4, py - 8, 8, 16)
      for (const [i, c] of ['#ff4a42', '#ffdf61', '#61ec8a'].entries()) {
        ctx.fillStyle = c
        ctx.beginPath()
        ctx.arc(px, py - 5 + i * 5, 1.9, 0, Math.PI * 2)
        ctx.fill()
      }
    } else {
      ctx.fillStyle = '#365c91'
      ctx.fillRect(px - 5, py - 5, 10, 10)
      ctx.fillStyle = 'white'
      for (let i = -3; i < 5; i += 3) ctx.fillRect(px + i - 1, py - 3, 1.7, 6)
    }
  }
}

export const regionTiles = (id: RegionalId) =>
  'cit-region://' + id + '/{z}/{x}/{y}'

/** Обработчик принимает только собственную схему без произвольных сетевых адресов. */
export const regionProtocol: import('maplibre-gl').AddProtocolAction = async (
  { url },
  controller,
) => {
  const match = /^cit-region:\/\/([456])\/(\d+)\/(\d+)\/(\d+)$/.exec(url)
  if (!match) throw Error('Некорректный адрес подложки')
  const [, id, z, x, y] = match.map(Number)
  if (!isRegional(id)) throw Error('Неизвестный стиль карты')
  const canvas = document.createElement('canvas')
  await renderRegion(canvas, { x, y, z }, id, controller.signal)
  return { data: await createImageBitmap(canvas) }
}
