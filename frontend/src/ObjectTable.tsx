import {
  useMemo,
  useRef,
  useEffect,
  type Dispatch,
  type SetStateAction,
  type KeyboardEvent,
} from 'react'
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronLeft,
  ChevronRight,
} from 'lucide-react'
import { concentration, format, displayStreet, type Entry } from './model'
import { usePreference } from './preferences'
import './object-table.css'

export type TableSort = { key: Column; desc: boolean }
type Props = {
  title?: string
  sort: TableSort
  setSort: Dispatch<SetStateAction<TableSort>>
  items: Entry[]
  choose: (id: string) => void
  openPanel: () => void
  open: boolean
  page: number
  setPage: (n: number) => void
}
const columns = {
  object: 'Объект',
  place: 'Место',
  layer: 'Слой',
  date: 'Дата',
}
type Column = keyof typeof columns
const keys = Object.keys(columns) as Column[]
const defaultSort: TableSort = { key: 'object', desc: false }
const sizes = ['25', '50', '100'] as const
const collator = new Intl.Collator('ru', { numeric: true, sensitivity: 'base' })
const count = new Intl.NumberFormat('ru')

function describe({ row, layer }: Entry) {
  // Адрес собираем только из доступных полей места, без подстановки иных показателей.
  const read = (key: string) =>
    layer.fields.includes(key)
      ? row.properties[key]?.trim() || ''
      : ''
  const value = (...names: string[]) => {
    for (const key of names) {
      const text = read(key)
      if (text && text !== '—' && text !== '-' && text !== 'Нет данных')
        return text
    }
    return ''
  }
  const object = value(layer.title) || layer.name
  const name = value('Улица')
  const street = [row.source ? displayStreet(name) : name, value('Дом')]
    .filter(Boolean)
    .join(', ')
  const road = value('Дорога')
  const km = value('Километр')
  const location = value(
    'Место',
    'Населённый пункт',
    'Населенный пункт',
    'Район/Город',
    'МО',
    'place',
  )
  const place = row.source
    ? location.replace(/^Волгоградская область,\s*/, '')
    : location
  const address =
    value('Адрес', 'address') ||
    [place, street || [road, km && km + '\u00a0км'].filter(Boolean).join(', ')]
      .filter(Boolean)
      .join(', ')
  const date = value('Дата', 'date')
  const time = value('Время', 'time')
  return {
    id: row.id,
    risk: concentration(row),
    object,
    place: address,
    layer: layer.name,
    date,
    time,
  }
}

export default function ObjectTable({
  title = 'Объекты',
  items,
  choose,
  openPanel,
  open,
  page,
  setPage,
  sort: requestedSort,
  setSort,
}: Props) {
  const list = useRef<HTMLDivElement>(null)
  const [size, setSize] = usePreference('rows', sizes, '25')
  const pageSize = Number(size)
  const pages = Math.max(1, Math.ceil(items.length / pageSize))
  const current = Math.max(0, Math.min(page, pages - 1))
  const start = current * pageSize
  const rows = useMemo(() => items.map(describe), [items])
  // При смене слоя или прав исходная сортировка может стать недоступной.
  const available = useMemo(
    () => keys.filter((key) =>
      key === 'object' || key === 'layer' || rows.some((row) => row[key]),
    ),
    [rows],
  )
  const sort = available.includes(requestedSort.key) ? requestedSort : defaultSort
  const sorted = useMemo(
    () =>
      [...rows].sort((a, b) => {
        const x = a[sort.key],
          y = b[sort.key]
        if (!x || !y) return Number(!!y) - Number(!!x)
        const result =
          collator.compare(x, y) ||
          (sort.key === 'date' ? collator.compare(a.time, b.time) : 0)
        return sort.desc ? -result : result
      }),
    [rows, sort],
  )
  const visible = sorted.slice(start, start + pageSize)
  useEffect(() => {
    if (list.current) list.current.scrollTop = 0
  }, [current, sort, items, pageSize])

  function changeSort(key: Column) {
    setSort({
      key,
      desc: sort.key === key ? !sort.desc : key === 'date',
    })
    setPage(0)
  }
  function moveFocus(e: KeyboardEvent<HTMLButtonElement>, i: number) {
    const targets: Record<string, number> = {
      ArrowDown: i + 1,
      ArrowUp: i - 1,
      Home: 0,
      End: visible.length - 1,
    }
    const target = targets[e.key]
    if (target === undefined || e.altKey || e.ctrlKey || e.metaKey) return
    e.preventDefault()
    list.current?.querySelectorAll<HTMLButtonElement>('.ot-go')[target]?.focus()
  }

  return (
    <section className="object-table" aria-label="Таблица объектов">
      <div className="ot-body">
        <div className="ot-top">
          <h2>
            {title} <span>({count.format(items.length)})</span>
          </h2>
          {!open && (
            <button type="button" className="ot-panel" onClick={openPanel}>
              Поиск и фильтры
            </button>
          )}
        </div>
        {!items.length ? (
          <div className="ot-empty" role="status">
            <h3>Объекты не найдены</h3>
            <p>Проверьте выбранные слои, период и условия поиска.</p>
            <button type="button" onClick={openPanel}>Изменить поиск</button>
          </div>
        ) : (
          <>
            <div className="ot-compact-sort">
              <select
                aria-label="Сортировать по столбцу"
                value={sort.key}
                onChange={(e) => changeSort(e.target.value as Column)}
              >
                {available.map((k) => (
                  <option key={k} value={k}>
                    {columns[k]}
                  </option>
                ))}
              </select>
              <button type="button" onClick={() => changeSort(sort.key)}>
                {sort.desc ? (
                  <ArrowDown aria-hidden="true" />
                ) : (
                  <ArrowUp aria-hidden="true" />
                )}
                {sort.key === 'date'
                  ? sort.desc
                    ? 'Сначала новые'
                    : 'Сначала старые'
                  : sort.desc
                    ? 'От Я до А'
                    : 'От А до Я'}
              </button>
            </div>
            <div className="ot-scroll" ref={list}>
              <table aria-label="Объекты на карте">
                <thead>
                  <tr>
                    {available.map((k) => {
                      const active = k === sort.key
                      const Icon = active
                        ? sort.desc
                          ? ArrowDown
                          : ArrowUp
                        : ArrowUpDown
                      return (
                        <th
                          scope="col"
                          key={k}
                          className={`ot-${k}-heading`}
                          aria-sort={
                            active
                              ? sort.desc
                                ? 'descending'
                                : 'ascending'
                              : undefined
                          }
                        >
                          <button type="button" onClick={() => changeSort(k)}>
                            {columns[k]}
                            <Icon aria-hidden="true" />
                          </button>
                        </th>
                      )
                    })}
                  </tr>
                </thead>
                <tbody>
                  {visible.map((row, i) => (
                    <tr
                      key={row.id}
                      onClick={(e) => {
                        if (
                          !(e.target as HTMLElement).closest('button') &&
                          !window.getSelection()?.toString()
                        )
                          choose(row.id)
                      }}
                    >
                      <td>
                        <button
                          className="ot-go"
                          type="button"
                          onKeyDown={(e) => moveFocus(e, i)}
                          onClick={() => choose(row.id)}
                          aria-label={[
                            'Показать на карте',
                            row.object,
                            row.place,
                            row.date && format(row.date),
                          ]
                            .filter(Boolean)
                            .join(', ')}
                        >
                          <span>{row.object}
                            {row.risk && <small className={'risk-label ' + row.risk}>
                              {row.risk === 'current' ? 'Место концентрации ДТП' : 'Ранее являлось'}
                            </small>}
                          </span>
                        </button>
                      </td>
                      {available.includes('place') && (
                        <td className="ot-place">{row.place || '–'}</td>
                      )}
                      <td className="ot-layer">{row.layer}</td>
                      {available.includes('date') && (
                        <td className="ot-date">
                          {format(row.date)}
                          {row.time && <small>{row.time}</small>}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="ot-bottom">
              <span role="status">
                {count.format(start + 1)}–{count.format(start + visible.length)}{' '}
                из {count.format(items.length)}
              </span>
              <label className="ot-size">
                Строк
                <select aria-label="Строк на странице" value={size} onChange={event => {
                  const next = sizes.find(value => value === event.target.value)
                  if (!next) return
                  setPage(Math.floor(start / Number(next)))
                  setSize(next)
                }}>
                  {sizes.map(value => <option key={value}>{value}</option>)}
                </select>
              </label>
              {pages > 1 && (
                <div className="ot-pager">
                  <button
                    type="button"
                    title="Предыдущая страница"
                    aria-label="Предыдущая страница"
                    disabled={current === 0}
                    onClick={() => setPage(current - 1)}
                  >
                    <ChevronLeft aria-hidden="true" />
                  </button>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      const n = Number(
                        new FormData(e.currentTarget).get('page'),
                      )
                      if (Number.isInteger(n) && n >= 1 && n <= pages)
                        setPage(n - 1)
                    }}
                  >
                    <input
                      key={current}
                      type="number"
                      aria-label="Номер страницы"
                      name="page"
                      title="Введите номер и нажмите Enter"
                      min={1}
                      max={pages}
                      defaultValue={current + 1}
                      required
                      onBlur={(e) => {
                        e.target.value = String(current + 1)
                      }}
                    />
                    <span>из {pages}</span>
                  </form>
                  <button
                    type="button"
                    title="Следующая страница"
                    aria-label="Следующая страница"
                    disabled={current === pages - 1}
                    onClick={() => setPage(current + 1)}
                  >
                    <ChevronRight aria-hidden="true" />
                  </button>
                </div>
              )}
              {pages === 1 && (
                <span className="ot-tip">
                  Выберите объект, чтобы открыть его на карте
                </span>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  )
}
