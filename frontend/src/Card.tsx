import { type Entry, label, format, displayStreet, pointText, concentration, concentrationField } from './model'
export default function Card({ entry, full = false }: { entry: Entry; full?: boolean }) {
  const { row } = entry
  const source = row.source
  const site = full || entry.layer.body.includes(concentrationField) || entry.layer.title === concentrationField
    ? concentration(row) : undefined
  const fields = full ? entry.layer.fields : entry.layer.body
  return (
    <>
      <h2>{label(entry)}</h2>
      {full && <span className="record-access">{entry.layer.published && row.published
        ? 'Объект опубликован' : 'Только для сотрудников'}</span>}
      {site && <div className={'risk-label ' + site}>
        {site === 'current' ? 'Место концентрации ДТП' : 'Ранее было местом концентрации ДТП'}
      </div>}
      <dl className={source ? 'traffic-facts' : undefined}>
        {fields
          .filter((k) => full || k !== entry.layer.title)
          .map((k) => {
            const text = row.properties[k] ?? ''
            if (!full && source && (!text || text === 'Нет данных')) return null
            const value = (
              !full && source && k === 'Улица' ? displayStreet(text) : format(text)
            )
              .trim()
              .replace(/\s+/g, ' ')
            const wide = source
              ? ![
                  'Дата',
                  'Время',
                  'Улица',
                  'Дом',
                  'Погибло',
                  'Ранено',
                  'Километр',
                  'Метр',
                ].includes(k) || value.length > 24
              : k.length > 9 || value.length > 30
            return (
              <div key={k} className={wide ? 'wide-field' : undefined}>
                <dt>{k}</dt>
                <dd>{value || '—'}</dd>
              </div>
            )
          })}
      </dl>
      {source && row.geometry.type === 'Point' && (
        <details className="record-source">
          <summary>Координаты и источник</summary>
          <dl>
            <div>
              <dt>Широта</dt>
              <dd>{pointText(row, 1)}</dd>
            </div>
            <div>
              <dt>Долгота</dt>
              <dd>{pointText(row, 0)}</dd>
            </div>
            <div className="wide-field">
              <dt>Файл</dt>
              <dd>{source.file}</dd>
            </div>
            <div>
              <dt>Лист</dt>
              <dd>{source.sheet}</dd>
            </div>
            <div>
              <dt>Строка</dt>
              <dd>{source.line}</dd>
            </div>
          </dl>
          {(Number(source.longitude) !== row.geometry.coordinates[0] ||
            Number(source.latitude) !== row.geometry.coordinates[1]) && (
            <small>
              Координаты изменены. В файле указаны {source.latitude},{' '}
              {source.longitude}.
            </small>
          )}
        </details>
      )}
    </>
  )
}
