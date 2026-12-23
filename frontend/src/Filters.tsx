import { useEffect, useMemo, useState, type RefObject } from 'react'
import { Search, X } from 'lucide-react'
import {
  type Entry,
  type Layer,
  concentration,
  concentrationField,
  format,
  forSearch as fold,
  searchIndex,
} from './model'

type Condition = { key: string; value: string }
export type FiltersState = {
  query: string
  from: string
  to: string
  off: string[]
  conditions: Condition[]
}
export const initial: FiltersState = {
  query: '',
  from: '',
  to: '',
  off: [],
  conditions: [],
}
export const count = (n: number) => n.toLocaleString('ru-RU')
export const smallScreen = () => matchMedia('(max-width:760px)').matches
export function useResults(layers: Layer[], state: FiltersState) {
  const { query, from, to, off, conditions } = state
  const entries = useMemo(
    () => layers.flatMap((layer) => layer.rows.map((row) => ({ layer, row }))),
    [layers],
  )
  const words = useMemo(() => fold(query).split(/\s+/).filter(Boolean), [query])
  // Начальную отрисовку не задерживаем нормализацией всех строк ведомости.
  const hasQuery = words.length > 0
  const index = useMemo(
    () => hasQuery ? entries.map(({ layer, row }) => searchIndex(layer, row)) : [],
    [entries, hasQuery],
  )
  const items = useMemo(() => {
    const hidden = new Set(off)
    return entries.filter(({ layer, row }, i) => {
      if (hidden.has(layer.id)) return false
      const p = row.properties,
        d = p.Дата || p.date
      if ((from || to) && (!d || d < from || (to && d > to))) return false
      return (
        conditions.every((c) => c.value === '' || p[c.key] === c.value) &&
        words.every((w) => index[i].includes(w))
      )
    })
  }, [entries, index, off, words, from, to, conditions])
  return { entries, items }
}

function Values({
  entries,
  field,
  value,
  onChange,
}: {
  entries: Entry[]
  field: string
  value: string
  onChange: (s: string) => void
}) {
  const options = useMemo(
    () =>
      [
        ...new Set(entries.map((e) => e.row.properties[field]).filter(Boolean)),
      ].sort(new Intl.Collator('ru', { numeric: true }).compare),
    [entries, field],
  )
  const [text, setText] = useState(value)
  if (options.length > 200) {
    const needle = fold(text)
    const suggestions = options
      .filter((s) => fold(s).includes(needle))
      .slice(0, 60)
    return (
      <label>
        Значение поля
        <input
          list="field-options"
          placeholder="Начните вводить значение"
          value={text}
          onChange={(e) => {
            const s = e.target.value
            setText(s)
            onChange(options.includes(s) ? s : '')
          }}
        />
        <datalist id="field-options">
          {suggestions.map((v) => (
            <option key={v} value={v} />
          ))}
        </datalist>
        {text && !value && (
          <small>
            {suggestions.length
              ? 'Выберите точное значение из списка.'
              : 'Такого значения нет. Уточните запрос.'}
          </small>
        )}
      </label>
    )
  }
  return (
    <label>
      Значение поля
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Все значения</option>
        {options.map((v) => (
          <option key={v} value={v}>
            {format(v)}
          </option>
        ))}
      </select>
    </label>
  )
}

export default function Filters({
  compact,
  state,
  change,
  layers,
  entries,
  search,
  table,
}: {
  compact?: boolean
  state: FiltersState
  change: (patch: Partial<FiltersState>) => void
  layers: Layer[]
  entries: Entry[]
  search: RefObject<HTMLInputElement | null>
  table: boolean
}) {
  const [section, setSection] = useState(() =>
    compact
      ? ''
      : table
        ? 'filters'
        : !smallScreen() && layers.length <= 6
          ? 'layers'
          : '',
  )
  useEffect(() => {
    const mq = matchMedia('(max-width:760px)')
    const sync = () => {
      if (mq.matches) setSection('')
    }
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [])
  const [find, setFind] = useState('')
  const { query, conditions, from, to, off } = state
  const fields = useMemo(
    () => [...new Set(layers.flatMap((l) => l.fields))],
    [layers],
  )
  const hasAddress = fields.some((key) =>
    ['Улица', 'Адрес', 'Место', 'Дорога', 'address', 'place'].includes(key),
  )
  const hasDate = fields.includes('Дата') || fields.includes('date')
  const visible = layers.filter((l) => fold(l.name).includes(fold(find)))
  const names = visible.map((l) => l.id)
  const marked = useMemo(() => {
    const totals = { current: 0, former: 0 }
    for (const { row, layer } of entries) {
      const kind = concentration(row)
      if (kind && !off.includes(layer.id)) totals[kind]++
    }
    return totals
  }, [entries, off])
  const allOff = names.every((id) => off.includes(id))
  const active = conditions.filter((c) => c.value)
  const pending = conditions.find((c) => !c.value)
  const filterCount = active.length + Number(!!from || !!to)
  const canReset = !!(
    conditions.length ||
    from ||
    to ||
    query ||
    off.length ||
    find
  )
  const invalid = !!(from && to && from > to)
  function remove(key: string) {
    change({ conditions: conditions.filter((c) => c.key !== key) })
  }
  return (
    <>
      <div className="search-box">
        <Search size={18} />
        <input
          type="search"
          aria-label="Поиск"
          aria-keyshortcuts="Control+k Meta+k /"
          aria-describedby="search-tips"
          ref={search}
          value={query}
          placeholder={
            hasAddress
              ? hasDate ? 'Название, адрес или дата' : 'Название или адрес'
              : hasDate ? 'Название или дата' : 'Поиск по объектам'
          }
          onChange={(e) => change({ query: e.target.value })}
        />
        <span className="sr-only" id="search-tips">
          Введите несколько слов в любом порядке. {table ? 'Результаты появятся в таблице.' : 'Enter открывает первую запись.'}
        </span>
        {!query && <kbd aria-hidden="true">Ctrl K</kbd>}
        {query && (
          <button
            type="button"
            className="icon"
            aria-label="Очистить поиск"
            onClick={() => {
              change({ query: '' })
              search.current?.focus()
            }}
          >
            <X />
          </button>
        )}
      </div>
      <div className="toggles">
        <button
          type="button"
          aria-expanded={section === 'layers'}
          aria-controls="layer-list"
          onClick={() => setSection(section === 'layers' ? '' : 'layers')}
        >
          Слои
          {off.length > 0 &&
            ' (' + (layers.length - off.length) + ' из ' + layers.length + ')'}
        </button>
        <button
          type="button"
          aria-expanded={section === 'filters'}
          aria-controls="criteria"
          onClick={() => setSection(section === 'filters' ? '' : 'filters')}
        >
          Фильтры{filterCount > 0 && ' (' + filterCount + ')'}
        </button>
      </div>
      <div className="filter-fold" inert={section !== 'layers'}>
        <div id="layer-list">
        {layers.length > 6 && (
          <input
            type="search"
            aria-label="Поиск слоя"
            placeholder="Найти слой"
            value={find}
            onChange={(e) => setFind(e.target.value)}
          />
        )}
        {!visible.length && (
          <p>{find ? 'Такого слоя нет.' : 'Нет доступных слоёв.'}</p>
        )}
        {visible.length > 4 && (
          <button
            type="button"
            className="link"
            onClick={() =>
              change({
                off: allOff
                  ? off.filter((id) => !names.includes(id))
                  : [...new Set([...off, ...names])],
              })
            }
          >
            {allOff ? 'Показать все' : 'Скрыть все'}
            {find ? ' найденные' : ''}
          </button>
        )}
        <div className="layer-list">
          {visible.map((l) => {
            const checked = !off.includes(l.id)
            const area = l.rows[0]?.geometry.type === 'Polygon'
            return (
              <label className="layer-option" key={l.id}>
                <input
                  type="checkbox"
                  aria-label={l.name}
                  checked={checked}
                  onChange={() =>
                    change({
                      off: checked
                        ? [...off, l.id]
                        : off.filter((id) => id !== l.id),
                    })
                  }
                />
                <span>{l.name}</span>
                <small aria-hidden="true">{count(l.rows.length)}</small>
                <span
                  className={'dot' + (area ? ' area' : '')}
                  aria-hidden="true"
                  style={{ background: l.color }}
                />
              </label>
            )
          })}
        </div>
      </div>
      </div>
      <div className="filter-fold" inert={section !== 'filters'}>
        <div id="criteria">
        {(fields.includes('Дата') || fields.includes('date')) && (
          <>
            <div className="date-range">
              <label>
                Дата с
                <input
                  type="date"
                  value={from}
                  aria-invalid={invalid}
                  onChange={(e) => change({ from: e.target.value })}
                />
              </label>
              <label>
                Дата по
                <input
                  type="date"
                  value={to}
                  aria-invalid={invalid}
                  onChange={(e) => change({ to: e.target.value })}
                />
              </label>
            </div>
            {invalid && (
              <p role="alert">Конечная дата должна быть не раньше начальной.</p>
            )}
          </>
        )}
        {fields.length > active.length && (
          <label>
            Фильтр по полю
            <select
              aria-label="Поле фильтра"
              value={pending?.key || ''}
              onChange={(e) =>
                change({
                  conditions: e.target.value
                    ? [...active, { key: e.target.value, value: '' }]
                    : active,
                })
              }
            >
              <option value="">
                {active.length ? 'Добавить условие' : 'Выберите поле'}
              </option>
              {fields
                .filter((f) => !active.some((c) => c.key === f))
                .map((f) => (
                  <option key={f}>{f}</option>
                ))}
            </select>
          </label>
        )}
        {pending && (
          <Values
            key={pending.key}
            entries={entries}
            field={pending.key}
            value={pending.value}
            onChange={(value) =>
              change({ conditions: [...active, { key: pending.key, value }] })
            }
          />
        )}
      </div>
      </div>
      {(marked.current > 0 || marked.former > 0) && (
        <div className="risk-filter">
          <strong>Места концентрации ДТП</strong>
          <div>
            {(['current', 'former'] as const).map(kind => {
              const value = kind === 'current' ? 'Да' : 'Ранее являлось'
              const pressed = active.some(c => c.key === concentrationField && c.value === value)
              return (
                <button key={kind} type="button" className={kind} aria-pressed={pressed}
                  disabled={!marked[kind] && !pressed}
                  onClick={() => {
                    const rest = conditions.filter(c => c.key !== concentrationField)
                    change({ conditions: pressed ? rest : [...rest, { key: concentrationField, value }] })
                  }}>
                  <span aria-hidden="true">!</span>
                  {kind === 'current' ? 'Действующие' : 'Бывшие'} · {marked[kind]}
                </button>
              )
            })}
          </div>
        </div>
      )}
      {canReset && (
        <div className="active-filters">
          {(from || to) && (
            <button type="button" onClick={() => change({ from: '', to: '' })}>
              {[from && 'С ' + format(from), to && 'по ' + format(to)]
                .filter(Boolean)
                .join(' ')}
              <X />
            </button>
          )}
          {active.filter(c => c.key !== concentrationField || !(marked.current || marked.former)).map((c) => (
            <button type="button" key={c.key} onClick={() => remove(c.key)}>
              {c.key} — {format(c.value)}
              <X />
            </button>
          ))}
          {off.length > 0 && (
            <button type="button" onClick={() => change({ off: [] })}>
              Скрыто слоёв — {off.length}
              <X />
            </button>
          )}
          <button
            type="button"
            className="link"
            onClick={() => {
              change(initial)
              setFind('')
            }}
          >
            Сбросить
          </button>
        </div>
      )}
    </>
  )
}
