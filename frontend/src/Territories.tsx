import { useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft,
  ChartNoAxesCombined,
  Download,
  MapPin,
  Table2,
  Undo2,
  X,
  PenLine,
} from 'lucide-react'
import { circle } from '@turf/circle'
import { forSearch, label, format, uid, type Entry } from './model'
import { type FiltersState } from './Filters'
import {
  type AreaMap,
  type Atlas,
  type Level,
  type Indicator,
  type XY,
  type Box,
  type Shape,
  type Territory,
  type Result,
  customArea,
  review,
  levels,
  indicators,
  bounds,
  includesPoint,
  number,
  timeGroup,
  charts,
  distribution,
  isCrash,
  victims,
  children,
  scale,
  summarize,
  exportArea,
  districtName,
} from './territory'
import './territory.css'

type Hits = Partial<Record<Level, number>> & { campuses?: number[] }
type Loaded = {
  atlas: Atlas
  entries: Entry[]
  hits: Map<Entry, Hits>
  notes: Map<Entry, string>
}
const empty: Entry[] = []
const noAreas: Territory[] = []
const storage = 'cit:territories:v1'
function readSaved(): Territory[] {
  try {
    return JSON.parse(localStorage.getItem(storage) || '[]').map(
      (a: Territory) => customArea(a.geometry, a.name, a.id, a.circle),
    )
  } catch {
    return []
  }
}
function report(r: Result, all: number) {
  const rows = r.rows.filter(isCrash)
  const s = summarize(rows, r.a.km)
  return (
    <>
      <div className="area-facts">
        {Object.entries({
          'Всего ДТП': s.total,
          'С пострадавшими': s.injury,
          'Без пострадавших': s.total - s.injury,
          'Доля от выборки': all ? number((s.total * 100) / all) + ' %' : '—',
          Погибло: s.dead,
          Ранено: s.hurt,
          'Детей пострадало': s.kidCount,
          'ДТП на км²': s.density,
        }).map(([k, v]) => (
          <div key={k}>
            <small>{k}</small>
            <b>{typeof v === 'string' ? v : number(v)}</b>
          </div>
        ))}
      </div>
      <small>Пострадали дети в {number(s.kids)} ДТП.</small>
      <small>
        Площадь {number(r.a.km)} км² · Доля ДТП с пострадавшими{' '}
        {number(s.percent)} %
      </small>
      {rows.length > 0 &&
        charts.map(([title, read, order], i) => {
          const pairs = distribution(rows, read, order)
          const max = pairs.reduce((m, p) => Math.max(m, p[1]), 0)
          return (
            <details key={title} open={i === 0}>
              <summary>{title}</summary>
              {pairs.slice(0, 10).map(([k, n]) => (
                <div className="area-bar" key={k}>
                  <span>
                    {i === 0 && /^\d{4}-\d{2}$/.test(k)
                      ? new Intl.DateTimeFormat('ru-RU', {
                          year: 'numeric',
                          month: 'long',
                        }).format(new Date(k + '-01T12:00:00'))
                      : k}
                  </span>
                  <b>{number(n)}</b>
                  <i style={{ width: (100 * n) / max + '%' }} />
                </div>
              ))}
              {pairs.length > 10 && (
                <small>
                  Первые 10 из {pairs.length}. Все значения — в Excel.
                </small>
              )}
            </details>
          )
        })}
    </>
  )
}

export function useTerritories(
  entries: Entry[],
  filtered: Entry[],
  state: FiltersState,
  table: boolean,
  reset: (table?: boolean) => void,
  openPanel: () => void,
) {
  const [initialLevel] = useState(() => {
    const requested = new URLSearchParams(location.search).get('territories')
    return requested && Object.hasOwn(levels, requested)
      ? (requested as Level)
      : undefined
  })
  const [active, enable] = useState(!!initialLevel)
  const [started, start] = useState(!!initialLevel)
  const [loaded, setLoaded] = useState<Loaded>()
  const [error, setError] = useState('')
  const [retry, setRetry] = useState(0)
  const [level, setLevel] = useState<Level>(initialLevel ?? 'municipal')
  const [auto, setAuto] = useState(false)
  const [zoomPoints, setZoomPoints] = useState(false)
  const [metric, setMetric] = useState<Indicator>('total')
  const [focus, setFocus] = useState<Box>()
  const [selected, select] = useState('')
  const [points, showPoints] = useState(false)
  const [search, find] = useState('')
  const [limit, more] = useState(40)
  const [time, setTime] = useState('')
  const [severity, setSeverity] = useState('')
  const [saved, setSaved] = useState(readSaved)
  const [draft, draw] = useState<XY[] | null>(null)
  const [name, rename] = useState('')
  const [busy, working] = useState(false)
  const [status, message] = useState('')
  const [overlay, toggleOverlay] = useState(false)
  const [showNames, toggleNames] = useState(true)
  const [special, setSpecial] = useState('')
  const data = loaded?.entries === entries ? loaded : undefined
  useEffect(() => {
    if (!started || data) return
    const worker = new Worker(
      new URL('./territory.worker.ts', import.meta.url),
      { type: 'module' },
    )
    let disposed = false
    const fail = () => {
      if (!disposed) setError('Не удалось загрузить границы.')
    }
    worker.onerror = fail
    worker.onmessage = ({
      data: d,
    }: {
      data: { atlas: Atlas; hits: Hits[] }
    }) => {
      if (disposed) return
      if (!d) {
        fail()
        return
      }
      const hits = new Map<Entry, Hits>(),
        notes = new Map<Entry, string>()
      entries.forEach((e, i) => {
        const hit = d.hits[i]
        hits.set(e, hit)
        const warning = review(
          e,
          d.atlas.areas[hit.municipal ?? -1],
          d.atlas.areas[hit.city ?? -1],
        )
        if (warning) notes.set(e, warning)
      })
      setLoaded({ entries, hits, atlas: d.atlas, notes })
      worker.terminate()
    }
    worker.postMessage(
      entries.map((e) =>
        e.row.geometry.type === 'Point' ? e.row.geometry.coordinates : null,
      ),
    )
    return () => {
      disposed = true
      worker.terminate()
    }
  }, [started, entries, data, retry])
  const all = data?.atlas.areas ?? noAreas
  const region = all[0]
  const municip = all.find((a) => a.id === 'r1099982')
  const custom = useMemo(() => {
    if (!active || level !== 'custom') return noAreas
    const imported: Territory[] = []
    for (const e of entries)
      if (
        e.row.geometry.type === 'Polygon' &&
        !state.off.includes(e.layer.id)
      ) {
        try {
          imported.push(
            customArea(e.row.geometry, label(e), 'layer:' + e.row.id),
          )
        } catch {
          continue
        }
      }
    return [...saved, ...imported]
  }, [entries, state.off, saved, active, level])
  const areas = useMemo(
    () => (level === 'custom' ? custom : all.filter((a) => a.level === level)),
    [custom, all, level],
  )
  const pool = useMemo(
    () =>
      active
        ? filtered.filter(
            (e) =>
              e.row.geometry.type === 'Point' &&
              (metric === 'objects' || isCrash(e)) &&
              (!time || timeGroup(e) === time) &&
              (!severity ||
                (severity === 'yes'
                  ? victims(e) > 0
                  : severity === 'no'
                    ? victims(e) === 0
                    : children(e) > 0)),
          )
        : empty,
    [active, filtered, time, severity, metric],
  )
  const grouped = useMemo(() => {
    const records = new Map<string, Entry[]>()
    const excluded: Entry[] = [],
      ambiguous: Entry[] = [],
      mismatch: Entry[] = []
    for (const a of areas) records.set(a.id, [])
    if (data)
      for (const e of pool) {
        const h = data.hits.get(e)?.[level]
        if (level === 'education') {
          const campuses = data.hits.get(e)?.campuses
          if (!campuses) excluded.push(e)
          else for (const i of campuses) records.get(all[i].id)!.push(e)
        } else if (level === 'custom') {
          let found = false
          if (e.row.geometry.type === 'Point')
            for (const a of areas)
              if (includesPoint(a, e.row.geometry.coordinates)) {
                records.get(a.id)!.push(e)
                found = true
              }
          if (!found) excluded.push(e)
        } else if (h === undefined) excluded.push(e)
        else if (h === -1) ambiguous.push(e)
        else records.get(all[h].id)!.push(e)
        if (
          data.notes.has(e) &&
          (level === 'municipal' ||
            level === 'region' ||
            (h !== undefined && level === 'city'))
        )
          mismatch.push(e)
      }
    const results = areas.map((a) => {
      const rows = records.get(a.id)!
      return { a, rows, value: summarize(rows, a.km)[metric], color: '' }
    })
    const { ramp, paint } = scale(results.map((r) => r.value))
    results.forEach((r) => (r.color = paint(r.value)))
    results.sort(
      (a, b) =>
        (Number.isFinite(b.value) ? b.value : -1) -
          (Number.isFinite(a.value) ? a.value : -1) ||
        a.a.name.localeCompare(b.a.name, 'ru'),
    )
    return { results, excluded, ambiguous, mismatch, ramp }
  }, [data, level, areas, pool, all, metric])
  const { results, excluded, ambiguous, mismatch, ramp } = grouped
  const current = results.find((r) => r.a.id === selected)
  const covered = useMemo(() => {
    if (!active || !data) return empty
    const outside = new Set([...excluded, ...ambiguous])
    return pool.filter((e) => !outside.has(e))
  }, [active, data, pool, excluded, ambiguous])
  const scope =
    current?.rows ??
    (special === 'outside'
      ? excluded
      : special === 'overlap'
        ? ambiguous
        : special === 'review'
          ? mismatch
          : covered)
  const heading =
    current?.a.name ??
    (special === 'outside'
      ? 'Вне контуров'
      : special === 'overlap'
        ? 'На пересечении границ'
        : special === 'review'
          ? 'Проверить адреса'
          : levels[level])
  const visible = (points || overlay || zoomPoints || table) && !draft
  const pins = active
    ? visible
      ? zoomPoints && !current && !table
        ? pool
        : scope
      : empty
    : filtered
  const onMap = active && !points && !table
  const baseFocus = useMemo(
    () =>
      level === 'city'
        ? municip?.bbox
        : level === 'custom' && custom.length
          ? bounds(custom.map((t) => t.bbox))
          : region?.bbox,
    [level, municip, custom, region],
  )
  function clear() {
    select('')
    find('')
    more(40)
    showPoints(false)
    setSpecial('')
    message('')
    draw(null)
    rename('')
    reset()
    openPanel()
  }
  function changeLevel(l: Level, automatic = false) {
    clear()
    setLevel(l)
    setAuto(automatic)
    setZoomPoints(false)
    setFocus(
      l === 'city'
        ? municip?.bbox
        : l === 'custom' && saved.length
          ? bounds(saved.map((t) => t.bbox))
          : region?.bbox,
    )
  }
  function enter() {
    start(true)
    enable(true)
    clear()
    setFocus(baseFocus)
  }
  function exit() {
    enable(false)
    clear()
    setSeverity('')
    setTime('')
    setZoomPoints(false)
    setAuto(false)
  }
  function pick(id: string) {
    const target = areas.find((a) => a.id === id)
    if (!target) return
    clear()
    select(id)
    setFocus([...target.bbox])
    setZoomPoints(false)
    requestAnimationFrame(() =>
      document
        .querySelector('.area-content')
        ?.scrollIntoView({ block: 'start' }),
    )
  }
  function jump(toTable: boolean) {
    showPoints(true)
    setZoomPoints(false)
    reset(toTable)
  }
  function inspect(type: string) {
    setSpecial(type)
    showPoints(true)
    select('')
    setZoomPoints(false)
    reset()
  }
  function store(next: Territory[], first?: Territory) {
    try {
      localStorage.setItem(
        storage,
        JSON.stringify(
          next.map(({ name, id, geometry, circle }) => ({
            id,
            name,
            geometry,
            circle,
          })),
        ),
      )
    } catch {
      message(
        'Не удалось сохранить территории. Проверьте свободное место в браузере.',
      )
      return
    }
    setSaved(next)
    changeLevel('custom')
    if (first) {
      select(first.id)
      setFocus(first.bbox)
    }
  }
  function addArea(geometry: Shape, name: string, disk?: Territory['circle']) {
    try {
      const a = customArea(geometry, name, uid(), disk)
      start(true)
      enable(true)
      store([a, ...saved], a)
    } catch (e) {
      message((e as Error).message)
    }
  }
  async function upload(file: File) {
    try {
      if (file.size > 15 * 1024 * 1024)
        throw Error('Размер файла превышает 15 МБ.')
      const json = JSON.parse(await file.text())
      const features =
        json.type === 'FeatureCollection' ? json.features : [json]
      if (!features?.length) throw Error('В файле нет контуров.')
      const next = features.map((f: any, i: number) =>
        customArea(
          f.geometry ?? f,
          String(
            f.properties?.Название ||
              f.properties?.name ||
              file.name + ' · ' + (i + 1),
          ),
          uid(),
        ),
      )
      store([...next, ...saved], next.length === 1 ? next[0] : undefined)
      if (next.length > 1) setFocus(bounds(next.map((a: Territory) => a.bbox)))
    } catch (e) {
      message('Не удалось загрузить GeoJSON. ' + (e as Error).message)
    }
  }
  const metricsName = indicators[metric]
  const stamp = data
    ? '© OpenStreetMap contributors · ' +
      format(data.atlas.timestamp.slice(0, 10)) +
      ' · ODbL 1.0'
    : ''
  const period = useMemo(() => {
    let from = '',
      to = ''
    for (const e of scope) {
      const d = e.row.properties.Дата
      if (d) {
        if (!from || d < from) from = d
        if (d > to) to = d
      }
    }
    return from ? [...new Set([format(from), format(to)])].join(' — ') : ''
  }, [scope])
  function assigned(e: Entry) {
    const hit = data?.hits.get(e)
    return (['municipal', 'city', 'settlement', 'locality'] as Level[]).map(
      (k) => {
        const index = hit?.[k]
        if (index === undefined) return ''
        return index === -1 ? 'На пересечении границ' : all[index].name
      },
    )
  }
  const description = [
    period,
    state.query,
    state.from && 'с ' + format(state.from),
    state.to && 'по ' + format(state.to),
    ...state.conditions.map((c) => c.key + ' — ' + c.value),
    time,
    severity &&
      (
        {
          yes: 'С пострадавшими',
          no: 'Без пострадавших',
          kids: 'Пострадали дети',
        } as Record<string, string>
      )[severity],
    ...new Set(
      entries
        .filter((e) => state.off.includes(e.layer.id))
        .map((e) => 'Скрыт слой ' + e.layer.name),
    ),
  ]
    .filter(Boolean)
    .join(' · ')
  function downloadBoundaries() {
    const geojson = {
      type: 'FeatureCollection',
      attribution:
        level === 'custom'
          ? 'Пользовательские контуры'
          : stamp + ' · https://www.openstreetmap.org/copyright',
      features: areas.map((a) => ({
        type: 'Feature',
        id: a.id,
        geometry: a.geometry,
        properties: {
          name: a.name,
          parent: a.parent ?? '',
          area_km2: a.km,
          source:
            level === 'custom'
              ? 'Пользовательские контуры'
              : level === 'education'
                ? stamp + ' · буфер 100 м'
                : stamp,
        },
      })),
    }
    const link = document.createElement('a')
    link.href = URL.createObjectURL(
      new Blob([JSON.stringify(geojson)], { type: 'application/geo+json' }),
    )
    link.download = levels[level] + '.geojson'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
  }
  async function download() {
    try {
      working(true)
      message('')
      await exportArea(
        heading,
        scope,
        current ? [current] : special ? [] : results,
        metric,
        level === 'custom'
          ? 'Пользовательские контуры'
          : level === 'education'
            ? stamp + ' · зона 100 м от границы учреждения'
            : stamp,
        data!.notes,
        assigned,
        description || 'Все доступные записи',
      )
    } catch {
      message('Не удалось сформировать Excel.')
    } finally {
      working(false)
    }
  }
  const features = useMemo<AreaMap['features']>(() => {
    if (!onMap) return []
    if (draft)
      return draft.length < 3
        ? []
        : [
            {
              type: 'Feature',
              geometry: {
                type: 'Polygon',
                coordinates: [[...draft, draft[0]]],
              },
              properties: { color: '#005cb7', active: true },
            },
          ]
    const list = current
      ? [...results.filter((r) => r !== current), current]
      : results
    return list.map(({ a, color, value }) => ({
      type: 'Feature',
      geometry: a.geometry,
      properties: {
        id: 'area:' + a.id,
        title: a.name + ' · ' + metricsName + ' — ' + number(value),
        color,
        territory: true,
        stroke: a.id === selected ? '#073b7c' : '#516276',
        active: a.id === selected,
      },
    }))
  }, [results, current, selected, onMap, metricsName, draft])
  const labels = useMemo(
    () =>
      !onMap || draft || !showNames || zoomPoints
        ? []
        : [
            ...(current ? [current] : []),
            ...results.filter((r) => r !== current),
          ].map(({ a, value }) => ({
            center: a.center,
            name: districtName(a).replace(/ район$/, ''),
            id: a.id,
            value: number(value),
            selected: a.id === selected,
          })),
    [results, current, selected, onMap, showNames, zoomPoints, draft],
  )
  const map: AreaMap | undefined =
    onMap && data
      ? {
          features,
          labels,
          pick,
          focus: focus ?? baseFocus,
          sketch: draft ?? undefined,
          add: draft ? (p) => draw((d) => (d ? [...d, p] : d)) : undefined,
          view: (z, p) => {
            if (!auto || current || draft || !municip) return
            const city = includesPoint(municip, p)
            setZoomPoints(z >= 11)
            setLevel(
              z < 4
                ? 'region'
                : z < 7
                  ? 'municipal'
                  : city
                    ? 'city'
                    : z >= 9
                      ? 'locality'
                      : 'settlement',
            )
          },
        }
      : undefined
  const matches = results.filter(({ a }) =>
    forSearch(a.name + ' ' + (a.parent || '')).includes(forSearch(search)),
  )
  const toolbar = (
    <div className="area-switch">
      <button aria-pressed={!active} onClick={exit}>
        <MapPin />
        Объекты
      </button>
      <button
        aria-pressed={active}
        onClick={() => (active ? changeLevel(level, auto) : enter())}
      >
        <ChartNoAxesCombined />
        Территории
      </button>
    </div>
  )
  const back = (
    <button
      className="link"
      onClick={() => {
        if (table || points) {
          setSpecial('')
          showPoints(false)
          reset()
          openPanel()
        } else changeLevel(level, auto)
      }}
    >
      <ArrowLeft />
      {table || points ? 'К статистике' : 'Все территории'}
    </button>
  )
  const excel = (
    <button className="link" onClick={download} disabled={busy}>
      <Download />
      {busy ? 'Подготовка…' : 'Выгрузить Excel'}
    </button>
  )
  const legend = (
    <div className="area-legend">
      <small>
        {metricsName} · {levels[level]}
      </small>
      <div>
        {ramp.length > 0 && (
          <span>
            <i style={{ background: '#e3ebf2' }} />0
          </span>
        )}
        {ramp.map(({ max, color }) => (
          <span key={max}>
            <i style={{ background: color }} />≤ {number(max)}
          </span>
        ))}
        {!ramp.length && 'Нет положительных значений'}
      </div>
    </div>
  )
  const controls = (
    <details className="area-criteria" open={!!(time || severity)}>
      <summary>Время и последствия</summary>
      <div className="area-grid">
        <label>
          Время суток
          <select
            aria-label="Время суток"
            value={time}
            onChange={(e) => {
              setTime(e.target.value)
              reset(table)
            }}
          >
            <option value="">Весь день</option>
            {['00–06', '06–12', '12–18', '18–24'].map((v, i) => (
              <option key={v} value={v}>
                {['Ночь', 'Утро', 'День', 'Вечер'][i]} · {v}
              </option>
            ))}
          </select>
        </label>
        <label>
          Последствия
          <select
            aria-label="Последствия"
            value={severity}
            onChange={(e) => {
              setSeverity(e.target.value)
              reset(table)
            }}
          >
            <option value="">Любые</option>
            <option value="yes">С пострадавшими</option>
            <option value="no">Без пострадавших</option>
            <option value="kids">Пострадали дети</option>
          </select>
        </label>
      </div>
      {(severity || time) && (
        <button
          className="link"
          onClick={() => {
            setTime('')
            setSeverity('')
            reset(table)
          }}
        >
          Сбросить время и последствия
        </button>
      )}
    </details>
  )
  const content = !active ? null : (
    <section className="area-content" aria-label="Статистика по территориям">
      {error ? (
        <p role="alert">
          {error}
          <button
            onClick={() => {
              setError('')
              setRetry((x) => x + 1)
            }}
          >
            Повторить
          </button>
        </p>
      ) : !data ? (
        <p role="status">Определяем территории по координатам…</p>
      ) : (
        <>
          {status && <p role="alert">{status}</p>}
          {points || table ? (
            <>
              {back}
              <h2>{heading}</h2>
              <small>
                {number(scope.length)} записей · {period || metricsName}
              </small>
              {controls}
              {excel}
            </>
          ) : draft ? (
            <div className="area-draw">
              <h2>Новая территория</h2>
              <p>
                Нажмите на карту, чтобы поставить вершины контура. Нужно минимум
                три точки.
              </p>
              <label>
                Название территории
                <input
                  value={name}
                  onChange={(e) => rename(e.target.value)}
                  maxLength={120}
                />
              </label>
              <div className="area-actions">
                <button
                  className="link"
                  onClick={() => draw(draft.slice(0, -1))}
                  disabled={!draft.length}
                >
                  <Undo2 />
                  Убрать точку
                </button>
                <button className="link" onClick={clear}>
                  <X />
                  Отмена
                </button>
              </div>
              <button
                className="primary"
                disabled={!name.trim() || draft.length < 3}
                onClick={() =>
                  addArea(
                    { type: 'Polygon', coordinates: [[...draft, draft[0]]] },
                    name.trim(),
                  )
                }
              >
                Сохранить контур · {draft.length}
              </button>
            </div>
          ) : (
            <>
              {current ? (
                <>
                  {back}
                  <h2>{current.a.name}</h2>
                  {level === 'education' && (
                    <small>Территория учреждения и зона 100 м от границы</small>
                  )}
                  <small>{current.a.parent}</small>
                  <p className="area-period">
                    {description || 'Все доступные записи'}
                  </p>
                  <div className="area-actions">
                    <button
                      className="primary"
                      disabled={!scope.length}
                      onClick={() => jump(false)}
                    >
                      <MapPin />
                      {metric === 'objects'
                        ? 'Показать точки'
                        : 'Показать ДТП'}{' '}
                      · {number(scope.length)}
                    </button>
                    <button onClick={() => jump(true)}>
                      <Table2 />
                      Таблица
                    </button>
                  </div>
                  <div className="area-actions">
                    {excel}
                    {current.a.id === 'r1099982' && (
                      <button
                        className="link"
                        onClick={() => changeLevel('city')}
                      >
                        Районы города
                      </button>
                    )}
                    {saved.includes(current.a) && (
                      <button
                        className="link danger"
                        onClick={() => {
                          if (
                            confirm(
                              'Удалить территорию «' +
                                current.a.name +
                                '» из этого браузера?',
                            )
                          )
                            store(saved.filter((a) => a !== current.a))
                        }}
                      >
                        Удалить контур
                      </button>
                    )}
                  </div>
                  {controls}
                  {report(current, covered.filter(isCrash).length)}
                  {current.a.level !== 'custom' && (
                    <a
                      target="_blank"
                      rel="noreferrer"
                      href={
                        'https://www.openstreetmap.org/' +
                        (current.a.id[0] === 'r' ? 'relation' : 'way') +
                        '/' +
                        current.a.id.slice(1)
                      }
                    >
                      Контур в OpenStreetMap
                    </a>
                  )}
                </>
              ) : (
                <>
                  <label>
                    Границы
                    <select
                      aria-label="Границы"
                      value={auto ? 'auto' : level}
                      onChange={(e) =>
                        e.target.value === 'auto'
                          ? changeLevel('municipal', true)
                          : changeLevel(e.target.value as Level)
                      }
                    >
                      <option value="auto">Автоматически по масштабу</option>
                      {Object.entries(levels).map(([v, n]) => (
                        <option key={v} value={v}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Показатель
                    <select
                      aria-label="Показатель"
                      value={metric}
                      onChange={(e) => {
                        setMetric(e.target.value as Indicator)
                        reset()
                      }}
                    >
                      {Object.entries(indicators).map(([v, n]) => (
                        <option key={v} value={v}>
                          {n}
                        </option>
                      ))}
                    </select>
                  </label>
                  {controls}
                  {level === 'custom' && (
                    <>
                      <button
                        className="area-pen"
                        onClick={() => {
                          draw([])
                          message('')
                        }}
                      >
                        <PenLine />
                        Нарисовать контур
                      </button>
                      <label>
                        Добавить GeoJSON · до 15 МБ
                        <input
                          type="file"
                          accept=".json,.geojson"
                          onChange={(e) => {
                            const f = e.target.files?.[0]
                            if (f) void upload(f)
                            e.target.value = ''
                          }}
                        />
                      </label>
                      <small>
                        Контуры сохраняются в этом браузере. В пересекающихся
                        зонах одна точка может учитываться в каждой.
                      </small>
                    </>
                  )}
                  <div className="area-options">
                    <label>
                      <input
                        type="checkbox"
                        checked={showNames}
                        onChange={(e) => toggleNames(e.target.checked)}
                      />
                      Подписи
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        checked={overlay || zoomPoints}
                        disabled={zoomPoints}
                        onChange={(e) => toggleOverlay(e.target.checked)}
                      />
                      Точки на карте
                    </label>
                  </div>
                  {legend}
                  {period && <small className="area-period">{period}</small>}
                  <div className="area-actions">
                    <b>
                      В границах · {number(scope.length)}{' '}
                      {metric === 'objects' ? 'точек' : 'ДТП'}
                    </b>
                    {excel}
                  </div>
                  <details className="area-meta">
                    <summary>Границы и проверка данных</summary>
                    <small>
                      {stamp}. Границы справочные, без сверки с ЕГРН. Населённые
                      пункты представлены частично. Каждая точка учитывается по
                      координатам. Для административных границ спорные случаи
                      показаны отдельно. Доля от выборки рассчитана среди ДТП в
                      границах выбранного уровня. Серый цвет или прочерк
                      означает недостаток данных.
                    </small>
                    <a
                      href="https://download.openstreetmap.fr/extracts/russia/southern_federal_district/"
                      target="_blank"
                      rel="noreferrer"
                    >
                      Источник границ
                    </a>{' '}
                    ·{' '}
                    <a
                      href="https://www.openstreetmap.org/copyright"
                      target="_blank"
                      rel="noreferrer"
                    >
                      Лицензия
                    </a>
                    {areas.length > 0 && (
                      <button className="link" onClick={downloadBoundaries}>
                        <Download />
                        Скачать границы GeoJSON
                      </button>
                    )}
                  </details>
                  {mismatch.length > 0 && (
                    <button className="link" onClick={() => inspect('review')}>
                      Проверить адреса · {number(mismatch.length)}
                    </button>
                  )}
                  {ambiguous.length > 0 && (
                    <button className="link" onClick={() => inspect('overlap')}>
                      На пересечении границ · {number(ambiguous.length)}
                    </button>
                  )}
                  {excluded.length > 0 && (
                    <button className="link" onClick={() => inspect('outside')}>
                      Вне контуров · {number(excluded.length)}
                    </button>
                  )}
                  {level === 'education' && (
                    <small>
                      Территории школ, детских садов, колледжей и вузов плюс 100
                      м от их границ. Только доступные контуры OpenStreetMap.
                      Общий итог считает каждое ДТП один раз, даже при
                      пересечении зон.
                    </small>
                  )}
                  {level === 'locality' && (
                    <small>
                      Только населённые пункты с доступным контуром в
                      OpenStreetMap.
                    </small>
                  )}
                  {results.length > 1 && (
                    <input
                      type="search"
                      aria-label="Найти территорию"
                      placeholder="Найти территорию"
                      value={search}
                      onChange={(e) => {
                        find(e.target.value)
                        more(40)
                      }}
                    />
                  )}
                  <h2 className="area-list-heading">
                    {levels[level]} · {matches.length}
                  </h2>
                  {matches.slice(0, limit).map(({ a, value, color }) => (
                    <button
                      key={a.id}
                      className="area-row"
                      onClick={() => pick(a.id)}
                    >
                      <i style={{ background: color }} />
                      <span>
                        {districtName(a)}
                        {a.parent && <small>{a.parent}</small>}
                      </span>
                      <b>{number(value)}</b>
                    </button>
                  ))}
                  {matches.length > limit && (
                    <button className="link" onClick={() => more(limit + 40)}>
                      Показать ещё
                    </button>
                  )}
                </>
              )}
            </>
          )}
        </>
      )}
    </section>
  )
  function buffer(e: Entry, meters: number) {
    if (e.row.geometry.type === 'Point' && meters > 0)
      addArea(
        circle(e.row.geometry, meters, { steps: 128, units: 'meters' })
          .geometry,
        'Радиус ' + meters + ' м · ' + number(saved.length + 1),
        { origin: e.row.geometry.coordinates as XY, meters },
      )
  }
  return {
    toolbar,
    content,
    active,
    onMap,
    map,
    pins,
    legend,
    heading,
    buffer,
    fromTable: () => showPoints(true),
    resetExtras: () => {
      setTime('')
      setSeverity('')
    },
    note: (e: Entry) => (active ? data?.notes.get(e) : undefined),
    location: (e: Entry) => (
      <details
        className="record-location"
        onToggle={(ev) => {
          if (ev.currentTarget.open) start(true)
        }}
      >
        <summary>Территория по координатам</summary>
        {data ? (
          <>
            <small>
              {assigned(e).filter(Boolean).join(' · ') ||
                'Вне доступных контуров'}
            </small>
            {data.notes.has(e) && (
              <small>
                Адрес в ведомости отличается. Проверьте исходную строку.
              </small>
            )}
            <small>{stamp}</small>
          </>
        ) : (
          <small>{error || 'Определяем территорию…'}</small>
        )}
      </details>
    ),
    drawing: !!draft,
  }
}
