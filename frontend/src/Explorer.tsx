import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { distance } from '@turf/distance'
import { Search, PanelLeftClose, X } from 'lucide-react'
import { concentration, type Entry, label, format, displayStreet, type Layer } from './model'
import Filters, {
  initial,
  useResults,
  smallScreen,
  count,
  type FiltersState,
} from './Filters'
import Card from './Card'
import MapView from './MapView'
import { useBasemap } from './basemaps'
import { usePreference } from './preferences'
import ObjectTable, { type TableSort } from './ObjectTable'
import './explorer.css'
import { useTerritories } from './Territories'

function date(e: Entry) {
  return e.row.properties.Дата || e.row.properties.date || ''
}

function summary(e: Entry) {
  const p = e.row.properties
  if (e.row.source) {
    const join = (...parts: string[]) =>
      parts.filter((part) => part && part !== 'Нет данных').join(', ')
    const location = join(
      p.Место?.replace(/^Волгоградская область,?\s*/, ''),
      p.МО,
      p['Населенный пункт'],
    )
    const street = join(displayStreet(p.Улица || ''), p.Дом)
    const road = join(p.Дорога, p.Километр && p.Километр + '\u00a0км')
    return join(location, street || road) || p.Место || e.layer.name
  }
  const addr =
    p.Адрес ||
    p.address ||
    [p.Улица, p.Дом].filter(Boolean).join(', ') ||
    p.Место ||
    p.Дорога
  return addr && addr !== label(e) ? addr : e.layer.name
}
type Zone = { radius: number; color: string }
// Храним только настройки окружности. Центр берём из текущей версии данных.
function readZone(key: string): Zone | null {
  try {
    const z = JSON.parse(localStorage.getItem(key) ?? 'null')
    if (
      Number.isFinite(z?.radius) &&
      z.radius > 0 &&
      z.radius <= 100000 &&
      /^#[a-f0-9]{6}$/i.test(z.color)
    )
      return z
  } catch {
    // The map also works when browser storage is disabled.
  }
  return null
}
function loadZones(prefix: string) {
  const zones = new Map<string, Zone>()
  try {
    for (const key of Object.keys(localStorage)) {
      if (!key.startsWith(prefix)) continue
      const zone = readZone(key)
      if (zone) zones.set(key.slice(prefix.length), zone)
    }
  } catch {
    // Без доступа к хранилищу остаётся доступен расчёт радиуса.
  }
  return zones
}
function Details({
  full,
  saved,
  saveZone,
  analyze,
  location,
  warning,
  entry,
  items,
  choose,
  radius,
  setRadius,
  color,
  setColor,
}: {
  full: boolean
  saved?: Zone
  saveZone: (zone: Zone | null) => void
  analyze: () => void
  location: React.ReactNode
  warning?: string
  entry: Entry
  items: Entry[]
  choose: (id: string) => void
  radius: number
  setRadius: (n: number) => void
  color: string
  setColor: (color: string) => void
}) {
  const center = entry.row.geometry
  const near = useMemo(() => {
    if (!radius || center.type !== 'Point') return []
    return items
      .flatMap((e) => {
        if (e === entry || e.row.geometry.type !== 'Point') return []
        const meters = distance(center, e.row.geometry, { units: 'meters' })
        return meters <= radius ? [{ e, meters }] : []
      })
      .sort((a, b) => a.meters - b.meters)
  }, [items, radius, entry, center])
  const [limit, more] = useState(15)
  const [invalid, setInvalid] = useState(false)
  const [storageError, setStorageError] = useState(false)
  const unchanged = saved?.radius === radius && saved.color === color
  function persist(zone: Zone | null) {
    try {
      saveZone(zone)
      if (!zone) {
        setRadius(0)
        setInvalid(false)
      }
      setStorageError(false)
    } catch {
      setStorageError(true)
    }
  }
  const card = useRef<HTMLElement>(null)
  useEffect(() => {
    card.current?.focus({ preventScroll: true })
  }, [])
  return (
    <article
      className="floating"
      aria-label={'Карточка объекта · ' + label(entry)}
      ref={card}
      tabIndex={-1}
    >
      <div className="line card-category">
        <span>
          <span
            className={'dot' + (center.type === 'Polygon' ? ' area' : '')}
            style={{ background: entry.layer.color }}
          />
          {entry.layer.name}
        </span>
        <button
          className="icon"
          title="Закрыть карточку"
          aria-label="Закрыть карточку"
          onClick={() => choose('')}
        >
          <X />
        </button>
      </div>
      <Card entry={entry} full={full} />
      {warning && <p>Проверьте адрес. По координатам — {warning}.</p>}
      {center.type === 'Point' && (
        <section className="radius">
          <h3>Зона влияния</h3>
          <div className="line">
            <label>
              Радиус, м
              <input
                type="number"
                min="0"
                max="100000"
                step="any"
                inputMode="decimal"
                aria-invalid={invalid}
                value={radius || ''}
                placeholder="0"
                onChange={(e) => {
                  const n = +e.target.value
                  setInvalid(n < 0 || n > 100000)
                  setRadius(Math.max(0, Math.min(100000, n)))
                }}
              />
            </label>
            <label>
              Цвет
              <input
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
              />
            </label>
          </div>
          {invalid && (
            <small role="alert">Допустимый радиус от 0 до 100 000 м.</small>
          )}
          <div className="presets">
            {[100, 500, 1000].map((n) => (
              <button
                key={n}
                aria-pressed={n === radius}
                onClick={() => {
                  setRadius(n === radius ? 0 : n)
                  setInvalid(false)
                }}
              >
                {n === 1000 ? '1 км' : n + ' м'}
              </button>
            ))}
            {radius > 0 && (
              <button
                className="icon"
                aria-label="Убрать зону"
                title="Убрать зону"
                onClick={() => {
                  setRadius(0)
                  setInvalid(false)
                }}
              >
                <X />
              </button>
            )}
          </div>
          {(radius > 0 || saved) && (
            <div className="zone-save">
              <button
                className="primary"
                disabled={!radius || invalid || unchanged}
                onClick={() => persist({ radius, color })}
              >
                {unchanged ? 'Зона сохранена' : 'Сохранить зону'}
              </button>
              {radius > 0 && (
                <button className="link" onClick={analyze}>
                  Статистика в радиусе
                </button>
              )}
              {saved && (
                <button className="link" onClick={() => persist(null)}>
                  Удалить зону
                </button>
              )}
              <small aria-live="polite">
                {storageError
                  ? 'Не удалось изменить зону. Проверьте настройки хранения данных браузера.'
                  : saved
                    ? 'Круг останется на карте в этом браузере · ' +
                      saved.radius +
                      ' м.' +
                      (unchanged ? '' : ' Изменения не сохранены.')
                    : 'Сохраните зону, чтобы круг остался после закрытия карточки.'}
              </small>
            </div>
          )}
          {!radius ? (
            <small>Задайте радиус, чтобы найти точки рядом.</small>
          ) : (
            <>
              <p role="status">Других точек в радиусе — {count(near.length)}</p>
              {near.slice(0, limit).map(({ e, meters }) => (
                <button
                  className="nearby"
                  key={e.row.id}
                  onClick={() => choose(e.row.id)}
                >
                  <span>
                    {label(e)}
                    <small>
                      {[summary(e), date(e) && format(date(e))]
                        .filter(Boolean)
                        .join(', ')}
                    </small>
                  </span>
                  <b>{count(Math.round(meters))} м</b>
                </button>
              ))}
              {near.length > limit && (
                <button className="link" onClick={() => more(limit + 15)}>
                  Показать ещё
                </button>
              )}
            </>
          )}
        </section>
      )}
      {center.type === 'Point' && location}
    </article>
  )
}

type Props = {
  layers: Layer[]
  zoneScope?: string
  table: boolean
  showMap: () => void
  showTable: () => void
}
export default function Explorer({ layers, table, showMap, showTable, zoneScope }: Props) {
  const prefix = zoneScope ? 'cit:staff-zone:' + zoneScope + ':' : 'cit:zone:'
  const [zones, setZones] = useState(() => loadZones(prefix))
  useEffect(() => {
    function sync(event: StorageEvent) {
      if (!event.key || event.key.startsWith(prefix)) setZones(loadZones(prefix))
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [prefix])
  const [state, setState] = useState(initial)
  const { entries, items: filtered } = useResults(layers, state)
  const [id, setId] = useState(''),
    [radius, setRadius] = useState(0),
    [color, setColor] = useState('#6846c6')
  const [limit, setLimit] = useState(40)
  const [sort, setSort] = usePreference('order', ['default', 'date', 'title'] as const, 'default')
  const [panel, setPanel] = useState(true),
    [tablePanel, setTablePanel] = useState(() => !smallScreen())
  const [page, setPage] = useState(0)
  const [tableSort, setTableSort] = useState<TableSort>({
    key: 'date',
    desc: true,
  })
  const { base, setBase, available } = useBasemap()
  const open = table ? tablePanel : panel
  const toggle = table ? setTablePanel : setPanel
  const search = useRef<HTMLInputElement>(null)
  const areas = useTerritories(
    entries,
    filtered,
    state,
    table,
    (toTable) => {
      choose('')
      setLimit(40)
      setPage(0)
      if (toTable) {
        showTable()
        if (smallScreen()) setTablePanel(false)
      } else if (table) showMap()
    },
    () => {
      setPanel(true)
      requestAnimationFrame(() =>
        document.querySelector('.browser-panel')?.scrollTo(0, 0),
      )
    },
  )
  const items = areas.pins
  // Поле поиска и список обновляются до дорогой перестройки групп маркеров.
  const mapItems = useDeferredValue(items)
  const savedZones = useMemo(() => {
    if (!zones.size) return []
    return items.flatMap((entry) => {
      const zone = zones.get(entry.row.id)
      return zone && entry.row.geometry.type === 'Point'
        ? [{ ...zone, entry, center: entry.row.geometry }]
        : []
    })
  }, [items, zones])
  function saveZone(zone: Zone | null) {
    if (zone) localStorage.setItem(prefix + id, JSON.stringify(zone))
    else localStorage.removeItem(prefix + id)
    setZones(loadZones(prefix))
  }
  const selected = useMemo(
    () => (id ? items.find((e) => e.row.id === id) : undefined),
    [items, id],
  )
  const list = useMemo(() => {
    if (sort === 'default') return items
    const cmp = new Intl.Collator('ru', { numeric: true }).compare
    return items
      .slice()
      .sort((a, b) =>
        sort === 'title' ? cmp(label(a), label(b)) : cmp(date(b), date(a)),
      )
  }, [items, sort])
  const lastResult = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    const mq = matchMedia('(max-width:760px)')
    const sync = () => {
      setTablePanel(!mq.matches)
      if (mq.matches && id) setPanel(false)
    }
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [id])
  function choose(next: string) {
    if (!next && document.activeElement?.closest('.floating')) {
      requestAnimationFrame(() => {
        const focusTarget = lastResult.current?.isConnected
          ? lastResult.current
          : document.querySelector<HTMLButtonElement>('.restore, .result')
        focusTarget?.focus({ preventScroll: true })
      })
    }
    setId(next)
    const zone = zones.get(next)
    setRadius(zone?.radius ?? 0)
    setColor(zone?.color ?? '#6846c6')
    if (next) {
      if (table) {
        if (areas.active) areas.fromTable()
        showMap()
      }
      if (smallScreen()) setPanel(false)
    }
  }
  function update(patch: Partial<FiltersState>) {
    if (patch === initial) areas.resetExtras()
    setState((current) => ({ ...current, ...patch }))
    choose('')
    setLimit(40)
    setPage(0)
  }
  function focusSearch() {
    toggle(true)
    if (smallScreen()) choose('')
    requestAnimationFrame(() => {
      search.current?.closest('.browser-panel')?.scrollTo(0, 0)
      search.current?.focus()
      search.current?.select()
    })
  }
  useEffect(() => {
    function keys(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || document.querySelector('dialog[open]')) return
      const editing = e.target instanceof Element &&
        e.target.closest('input,textarea,select,[contenteditable="true"]')
      if (((e.ctrlKey || e.metaKey) && e.code === 'KeyK') ||
          (!editing && e.key === '/' && !e.altKey && !e.ctrlKey && !e.metaKey)) {
        e.preventDefault()
        focusSearch()
      } else if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && ['1', '2'].includes(e.key)) {
        e.preventDefault()
        if (e.key === '1') showMap()
        else showTable()
      } else if (!table && !areas.onMap && !e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
        const panel = search.current?.closest('.browser-panel')
        if (!panel || !(e.target instanceof HTMLElement)) return
        const rows = [...panel.querySelectorAll<HTMLButtonElement>('.result')]
        const index = rows.findIndex(row => row === e.target)
        if (index < 0 && e.target !== search.current) return
        e.preventDefault()
        if (e.key === 'ArrowUp' && index <= 0) focusSearch()
        else rows[index + (e.key === 'ArrowDown' ? 1 : -1)]?.focus()
      } else if (e.key === 'Escape') {
        if (!table && id) {
          choose('')
        } else if (e.target === search.current && state.query) {
          e.preventDefault()
          update({ query: '' })
        } else if (table && smallScreen()) setTablePanel(false)
      }
    }
    window.addEventListener('keydown', keys)
    return () => window.removeEventListener('keydown', keys)
  }, [table, id, state.query, areas.onMap, showMap, showTable])
  const trafficOnly =
    layers.length > 0 && layers.every((l) => l.fields.includes('Вид ДТП'))
  const title = areas.onMap
    ? 'Территории'
    : table
      ? 'Таблица объектов'
      : trafficOnly
        ? 'Поиск ДТП'
        : 'Карта объектов'
  return (
    <main
      className={
        'workspace' + (table ? ' table-view' : '') + (open ? ' panel-open' : '')
      }
    >
      {!open && <h1 className="sr-only">{title}</h1>}
      <aside className="browser-panel" inert={!open} aria-label="Панель объектов">
          <div className="line panel-heading">
            <h1>{title}</h1>
            <button
              className="icon collapse-panel"
              aria-label="Скрыть панель"
              title="Скрыть панель"
              onClick={() => toggle(false)}
            >
              <PanelLeftClose />
            </button>
            <button
              className="link mobile-action"
              onClick={() => toggle(false)}
            >
              {table ? 'К таблице' : 'На карту'}
            </button>
          </div>
          {!table && areas.toolbar}
          <form
            onSubmit={(e) => {
              e.preventDefault()
              if (document.activeElement !== search.current) return
              if (table) {
                if (smallScreen()) toggle(false)
              } else if (!areas.onMap && list.length) choose(list[0].row.id)
            }}
          >
            <button hidden type="submit">
              Найти
            </button>
            <Filters
              key={String(table) + String(areas.active)}
              compact={areas.active}
              state={state}
              change={update}
              layers={layers}
              entries={entries}
              search={search}
              table={table}
            />
          </form>
          {!table && !areas.onMap && savedZones.length > 0 && (
            <details className="saved-zones">
              <summary>Сохранённые зоны · {count(savedZones.length)}</summary>
              {savedZones.map(({ entry, radius, color }) => (
                <button key={entry.row.id} onClick={() => choose(entry.row.id)}>
                  <span className="dot" style={{ background: color }} />
                  <span>{label(entry)} · {format(date(entry))}</span>
                  <b>{radius} м</b>
                </button>
              ))}
            </details>
          )}
          {areas.content}
          {areas.onMap ? null : table ? (
            <button
              className="primary show-table"
              onClick={() => toggle(false)}
            >
              К таблице · {count(items.length)}
            </button>
          ) : (
            <>
              <div className="line results-heading">
                <h2 aria-live="polite">
                  {trafficOnly ? 'Происшествия' : 'Объекты'}{' '}
                  <span>{count(items.length)}</span>
                </h2>
                <label className="sort">
                  <select
                    aria-label="Сортировка объектов"
                    value={sort}
                    onChange={(e) => {
                      const next = e.target.value
                      if (next === 'title' || next === 'date' || next === 'default') setSort(next)
                      setLimit(40)
                    }}
                  >
                    <option value="default">По слоям</option>
                    <option value="title">По названию</option>
                    <option value="date">Сначала новые</option>
                  </select>
                </label>
              </div>
              {!items.length && (
                <div className="no-results" role="status">
                  <b>
                    {entries.length ? 'Ничего не найдено' : 'Объектов пока нет'}
                  </b>
                  <p>
                    {!entries.length
                      ? 'В доступных слоях нет записей.'
                      : state.off.length === layers.length
                        ? 'Включите хотя бы один слой.'
                        : 'Измените запрос или снимите фильтры.'}
                  </p>
                </div>
              )}
              {list.slice(0, limit).map((e) => (
                <button
                  className="result"
                  key={e.row.id}
                  aria-pressed={e === selected}
                  onClick={(ev) => {
                    lastResult.current = ev.currentTarget
                    choose(e.row.id)
                  }}
                >
                  <b>{label(e)}</b>
                  {date(e) && (
                    <span className="result-date">{format(date(e))}</span>
                  )}
                  <small>{summary(e)}</small>
                  {concentration(e.row) && <small className={'risk-label ' + concentration(e.row)}>
                    {concentration(e.row) === 'current' ? 'Место концентрации ДТП' : 'Ранее было местом концентрации ДТП'}
                  </small>}
                  {areas.note(e) && (
                    <small>По координатам — {areas.note(e)}</small>
                  )}
                </button>
              ))}
              {items.length > limit && (
                <button
                  className="more-rows"
                  onClick={() => setLimit(limit + 40)}
                >
                  Показать ещё {Math.min(40, items.length - limit)}
                </button>
              )}
            </>
          )}
      </aside>
      {table ? (
        <ObjectTable
          title={areas.active ? areas.heading : undefined}
          items={items}
          choose={choose}
          openPanel={focusSearch}
          open={open}
          sort={tableSort}
          setSort={setTableSort}
          page={page}
          setPage={setPage}
        />
      ) : (
        <section className="canvas" aria-label="Карта и сведения об объектах">
          <MapView
            savedZones={savedZones}
            atlas={areas.map}
            available={available}
            base={base}
            setBase={setBase}
            items={mapItems}
            selected={selected}
            choose={choose}
            radius={radius}
            color={color}
          />
          {!open && areas.onMap && areas.map && !areas.drawing && !selected && (
            <div className="area-key">{areas.legend}</div>
          )}
          {!open && (
            <button
              className="restore"
              title="Открыть поиск и фильтры"
              onClick={() => {
                if (smallScreen()) choose('')
                toggle(true)
              }}
            >
              <Search />
              <span>
                {areas.active ? (
                  'Территории'
                ) : (
                  <>
                    Поиск<span> и фильтры</span>
                  </>
                )}
              </span>
            </button>
          )}
          {selected && (
            <Details
              key={selected.row.id}
              full={!!zoneScope}
              saved={zones.get(selected.row.id)}
              saveZone={saveZone}
              location={areas.location(selected)}
              analyze={() => areas.buffer(selected, radius)}
              warning={areas.note(selected)}
              entry={selected}
              items={items}
              choose={choose}
              radius={radius}
              setRadius={setRadius}
              color={color}
              setColor={setColor}
            />
          )}
        </section>
      )}
    </main>
  )
}
