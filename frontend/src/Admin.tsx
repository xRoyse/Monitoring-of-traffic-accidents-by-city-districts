import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
} from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Eye,
  EyeOff,
  FileUp,
  Pencil,
  Plus,
  RotateCcw,
  Save,
  Search,
  Settings2,
  Trash2,
  X,
} from "lucide-react";
import {
  label,
  pointText,
  displayStreet,
  publicView,
  projectFields,
  visibleFields,
  forSearch,
  searchIndex,
  geometry,
  uid,
  format,
  type Layer,
  type Row,
} from "./model";
import { normalizeDate } from "./validation";
import { Button } from "./Button";
import Upload from "./Upload";
import Card from "./Card";
import "./admin.css";
import { publicFields } from "./public-policy";
import { demo } from "./repository";

const sections = ["Объекты", "Карточка", "Публикация", "Импорт"] as const;
type Section = (typeof sections)[number];
type Patch = (changes: Partial<Layer>) => void;
const count = (n: number) => n.toLocaleString("ru-RU");
const toggle = (items: string[], key: string) =>
  items.includes(key) ? items.filter((v) => v !== key) : [...items, key];
const digits = (s: string) => s.trim().replace(",", ".");
const day = (r: Row) => r.properties.Дата || r.properties.date || "";
const tidy = (s: string) => s.replace(/\s+/g, " ").trim();

function Visibility({ visible }: { visible: boolean }) {
  return <span className="adm-status">{visible ? "Открыт" : "Закрыт"}</span>;
}

function EditDialog({
  title,
  children,
  onCancel,
  onSubmit,
  onTouched,
  warning,
}: {
  title: string;
  children: ReactNode;
  onCancel: () => void;
  onSubmit: (data: FormData) => void;
  onTouched: (changed: boolean) => void;
  warning?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [changed, setChanged] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    dialog.querySelector<HTMLInputElement>("input[required]")?.focus();
    return () => dialog.close();
  }, []);
  function cancel() {
    if (changed && !confirm("Закрыть форму и отменить введённые изменения?"))
      return;
    onTouched(false);
    onCancel();
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    try {
      onSubmit(new FormData(e.currentTarget));
      onTouched(false);
    } catch (err) {
      setError(
        err instanceof SyntaxError
          ? "Проверьте синтаксис GeoJSON. Укажите тип Polygon и массив координат замкнутого контура."
          : (err as Error).message,
      );
    }
  }
  return (
    <dialog
      ref={ref}
      className="adm-dialog"
      aria-labelledby="adm-editor-title"
      onCancel={(e) => {
        e.preventDefault();
        cancel();
      }}
    >
      <form
        onSubmit={submit}
        onChange={() => {
          onTouched(true);
          setChanged(true);
          setError("");
        }}
      >
        <div className="adm-heading">
          <h2 id="adm-editor-title">{title}</h2>
          <button
            className="icon"
            type="button"
            onClick={cancel}
            aria-label="Закрыть форму"
          >
            <X />
          </button>
        </div>
        <div className="adm-fields">
          {warning && <p className="adm-note">{warning}</p>}
          {children}
        </div>
        <div className="adm-dialog-end">
          {error && <p role="alert">{error}</p>}
          <div className="adm-actions">
            <button type="button" onClick={cancel}>
              Отмена
            </button>
            <Button type="submit">
              <Check />
              Применить к черновику
            </Button>
          </div>
        </div>
      </form>
    </dialog>
  );
}

function ObjectEditor({
  layer,
  row,
  close,
  patch,
  onTouched,
}: {
  layer: Layer;
  row: Row | null;
  close: () => void;
  patch: Patch;
  onTouched: (changed: boolean) => void;
}) {
  const [point, setPoint] = useState(row?.geometry.type !== "Polygon");
  const coords =
    row?.geometry.type === "Point" ? row.geometry.coordinates : [44.52, 48.71];
  const polygon =
    row?.geometry.type === "Polygon" ? JSON.stringify(row.geometry) : "";
  const keys = [layer.title, ...layer.fields.filter((k) => k !== layer.title)];
  function field(key: string) {
    const idx = layer.fields.indexOf(key);
    const required = key === layer.title;
    return (
      <label key={key}>
        {key}
        {required && <span className="adm-required"> · обязательно</span>}
        <input
          name={"k" + idx}
          required={required}
          defaultValue={row?.properties[key]}
          type={["Дата", "date"].includes(key) ? "date" : "text"}
        />
      </label>
    );
  }
  function submit(data: FormData) {
    const get = (k: string) => String(data.get(k) ?? "").trim();
    const properties = Object.fromEntries(
      layer.fields.map((k, i) => {
        const s = get("k" + i);
        if (!s && k === layer.title) throw Error("Заполните поле «" + k + "».");
        return [k, ["Дата", "date"].includes(k) ? normalizeDate(s) : s];
      }),
    );
    function coordinate(key: string) {
      const value = digits(get(key));
      if (!value || !Number.isFinite(Number(value)))
        throw Error("Введите координаты в градусах, например 44,52.");
      return Number(value);
    }
    const dataGeometry = point
      ? {
          type: "Point",
          coordinates: [
            coordinate("lng"),
            coordinate("lat"),
            ...coords.slice(2),
          ],
        }
      : JSON.parse(get("geo"));
    if (!point && dataGeometry?.type !== "Polygon")
      throw Error("Для контура укажите геометрию Polygon.");
    const result: Row = {
      type: "Feature",
      id: row?.id ?? uid(),
      source: row?.source,
      published: row?.published ?? false,
      properties,
      geometry: geometry(dataGeometry),
    };
    patch({
      rows: row
        ? layer.rows.map((r) => (r.id === row.id ? result : r))
        : [result, ...layer.rows],
    });
    close();
  }
  return (
    <EditDialog
      title={row ? "Изменить объект" : "Новый объект"}
      onCancel={close}
      onTouched={onTouched}
      onSubmit={submit}
      warning={
        row?.published && layer.published
          ? "После сохранения изменения открытых полей появятся на публичной карте."
          : !row
            ? "Новый объект будет доступен только сотрудникам. Открыть его можно в разделе «Публикация»."
            : undefined
      }
    >
      <div className="adm-grid">{keys.slice(0, 8).map(field)}</div>
      {keys.length > 8 && (
        <details>
          <summary>Остальные поля · {keys.length - 8}</summary>
          <div className="adm-grid">{keys.slice(8).map(field)}</div>
        </details>
      )}
      <h3>Расположение на карте</h3>
      <label>
        Тип объекта
        <select
          value={point ? "Point" : "Polygon"}
          onChange={(e) => setPoint(e.target.value === "Point")}
        >
          <option value="Point">Точка</option>
          <option value="Polygon">Полигон</option>
        </select>
      </label>
      <div hidden={!point}>
        <div className="adm-grid">
          <label>
            Долгота
            <input
              name="lng"
              type="text"
              inputMode="decimal"
              required={point}
              defaultValue={
                row?.geometry.type === "Point" ? pointText(row, 0) : coords[0]
              }
            />
          </label>
          <label>
            Широта
            <input
              name="lat"
              type="text"
              inputMode="decimal"
              required={point}
              defaultValue={
                row?.geometry.type === "Point" ? pointText(row, 1) : coords[1]
              }
            />
          </label>
        </div>
        <small>
          {row?.geometry.type !== "Point"
            ? "По умолчанию указан центр Волгограда. "
            : ""}
          Введите координаты в десятичных градусах.
        </small>
      </div>
      <div hidden={point}>
        <label>
          Контур GeoJSON
          <textarea
            name="geo"
            rows={5}
            spellCheck={false}
            required={!point}
            defaultValue={polygon}
            placeholder='{"type":"Polygon","coordinates":[[[44,48],[44,49],[45,48],[44,48]]]}'
          />
        </label>
        <small>
          Для каждой вершины укажите долготу и широту. Последняя вершина должна
          совпадать с первой.
        </small>
      </div>
    </EditDialog>
  );
}

function CardBuilder({
  layer,
  patch,
  openAccess,
}: {
  layer: Layer;
  patch: Patch;
  openAccess: () => void;
}) {
  const { rows, title, body, fields } = layer;
  const [visitor, setVisitor] = useState(true);
  const openFields = visibleFields(layer, !demo);
  const [position, setPosition] = useState(() =>
    Math.max(
      0,
      rows.findIndex((r) => r.published),
    ),
  );
  const [query, setQuery] = useState("");
  const row = rows[position];
  // Compute both previews from one record, even when it is hidden.
  const projected = row
    ? publicView([{ ...layer, rows: [row] }], !demo)[0]
    : undefined;
  const ordered = body.filter((k) => k !== title && openFields.includes(k));
  function move(i: number, by: number) {
    const next = body.slice();
    const first = body.indexOf(ordered[i]);
    const second = body.indexOf(ordered[i + by]);
    [next[first], next[second]] = [next[second], next[first]];
    patch({ body: next });
  }
  // hidden задаёт доступ ко всем публичным представлениям, body – порядок строк.
  function accessMode(key: string) {
    if (!openFields.includes(key)) return "closed";
    return body.includes(key) || key === title ? "card" : "data";
  }
  function setAccess(key: string, value: string) {
    const hidden = layer.hidden.filter((k) => k !== key);
    if (value === "closed") hidden.push(key);
    const next = body.filter((k) => k !== key);
    if (value === "card" && key !== title) next.push(key);
    patch({ hidden, body: next });
  }
  const permitted = fields.filter((k) => demo || publicFields.has(k));
  const options = [
    ...ordered,
    ...permitted.filter((k) => k !== title && !ordered.includes(k)),
    ...fields.filter((k) => k !== title && !permitted.includes(k)),
  ];
  const displayed = options.filter((k) =>
    forSearch(k).includes(forSearch(query)),
  );
  return (
    <div className="adm-columns">
      <section className="box adm-panel">
        <h2>Показатели открытой карты</h2>
        <p className="adm-note">
          В служебной карточке всегда видны все поля. Для посетителей выберите,
          какие значения попадут в карточку, а какие останутся только в открытых
          данных, поиске и выгрузке.
        </p>
        <div className="access-total">
          <span>
            Открыто{" "}
            <b>
              {openFields.length} из {fields.length}
            </b>
          </span>
          <span>
            В карточке{" "}
            <b>{openFields.filter((k) => accessMode(k) === "card").length}</b>
          </span>
        </div>
        <label className="adm-title-field">
          Поле заголовка
          <select
            value={title}
            onChange={(e) => {
              const key = e.target.value;
              const next = body.filter((k) => k !== key);
              if (title && title !== key && !next.includes(title))
                next.unshift(title);
              patch({ title: key, body: next });
            }}
          >
            {fields.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
        </label>
        {permitted.includes(title) && (
          <label className="check">
            <input
              type="checkbox"
              checked={openFields.includes(title)}
              onChange={(e) =>
                setAccess(title, e.target.checked ? "card" : "closed")
              }
            />
            Открыть заголовок для посетителей
          </label>
        )}
        {!openFields.includes(title) && (
          <small>
            Посетитель увидит название слоя вместо закрытого заголовка.
          </small>
        )}
        <h3>Доступ и порядок полей</h3>
        <p className="adm-note">
          «Закрыто» убирает поле из всех публичных представлений. Стрелки меняют
          порядок строк. Поля с замком закрыты сервером.
        </p>
        <div className="adm-actions access-tools">
          <button
            type="button"
            className="link"
            disabled={!openFields.length}
            onClick={() => patch({ hidden: [...fields] })}
          >
            Закрыть все поля
          </button>
          <button
            type="button"
            className="link"
            disabled={!openFields.some((k) => k !== title && !body.includes(k))}
            onClick={() =>
              patch({
                body: [
                  ...body,
                  ...openFields.filter((k) => k !== title && !body.includes(k)),
                ],
              })
            }
          >
            Добавить открытые в карточку
          </button>
        </div>
        {options.length > 10 && (
          <label className="adm-search">
            <Search />
            <input
              type="search"
              aria-label="Поиск поля"
              placeholder="Найти поле"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        )}
        {!displayed.length && (
          <p>
            {options.length
              ? "Таких полей нет. Измените запрос."
              : "У этого слоя есть только заголовок."}
          </p>
        )}
        {displayed.map((k) => {
          const i = ordered.indexOf(k);
          return (
            <div className="adm-order" key={k}>
              <span className="access-name">{k}</span>
              {!permitted.includes(k) ? (
                <span className="adm-lock">
                  <EyeOff size={16} /> Только сотрудникам
                </span>
              ) : (
                <select
                  aria-label={"Доступ к полю " + k}
                  value={accessMode(k)}
                  onChange={(e) => setAccess(k, e.target.value)}
                >
                  <option value="closed">Закрыто</option>
                  <option value="data">Только данные</option>
                  <option value="card">В карточке</option>
                </select>
              )}
              {i !== -1 && accessMode(k) === "card" && (
                <>
                  <button
                    className="icon"
                    title="Переместить выше"
                    aria-label={"Выше " + k}
                    disabled={!i}
                    onClick={() => move(i, -1)}
                  >
                    <ArrowUp />
                  </button>
                  <button
                    className="icon"
                    title="Переместить ниже"
                    aria-label={"Ниже " + k}
                    disabled={i === ordered.length - 1}
                    onClick={() => move(i, 1)}
                  >
                    <ArrowDown />
                  </button>
                </>
              )}
            </div>
          );
        })}
      </section>
      <section className="box adm-panel adm-preview">
        <div className="adm-heading">
          <h2>Предпросмотр</h2>
          {rows.length > 1 && (
            <div className="adm-actions">
              <button
                className="icon"
                aria-label="Предыдущий объект"
                disabled={!position}
                onClick={() => setPosition(position - 1)}
              >
                <ChevronLeft />
              </button>
              <span>
                {count(position + 1)} из {count(rows.length)}
              </span>
              <button
                className="icon"
                aria-label="Следующий объект"
                disabled={position === rows.length - 1}
                onClick={() => setPosition(position + 1)}
              >
                <ChevronRight />
              </button>
            </div>
          )}
        </div>
        {row ? (
          <>
            <p className="adm-guide">
              Сравните открытую и полную карточки. Стрелки ‹ › листают объекты.
              Нажмите «Сохранить», чтобы применить настройки ко всему слою.
            </p>
            <div
              className="preview-switch"
              role="group"
              aria-label="Вид карточки"
            >
              <button aria-pressed={visitor} onClick={() => setVisitor(true)}>
                Посетитель
              </button>
              <button aria-pressed={!visitor} onClick={() => setVisitor(false)}>
                Сотрудник
              </button>
            </div>
            <div className="adm-sample" key={row.id + String(visitor)}>
              {!visitor ? (
                <Card entry={{ layer, row }} full />
              ) : projected?.rows[0] ? (
                <>
                  <Card entry={{ layer: projected, row: projected.rows[0] }} />
                  {!projected.body.length && (
                    <small>Для посетителей открыт только заголовок.</small>
                  )}
                </>
              ) : (
                <p>
                  {!layer.published ? "Слой закрыт." : "Объект скрыт."}{" "}
                  Посетители не увидят его на карте и в таблице.
                </p>
              )}
            </div>
            <button className="link" onClick={openAccess}>
              Настроить публикацию
              <ChevronRight />
            </button>
          </>
        ) : (
          <p>Добавьте объект, чтобы проверить вид карточки.</p>
        )}
      </section>
    </div>
  );
}

function Publication({
  layer,
  patch,
  layers,
  update,
}: {
  layer: Layer;
  patch: Patch;
  layers: Layer[];
  update: (next: Layer[]) => void;
}) {
  const openCount = layer.rows.filter((r) => r.published).length;
  const openFields = visibleFields(layer, !demo);
  const available = openFields.length;
  // Переносим только запреты. Поля, ранее закрытые в других слоях, не открываем.
  const restrictions = layers.map((other) =>
    visibleFields(other, !demo).filter((k) => layer.hidden.includes(k)),
  );
  const affected = restrictions.filter((names) => names.length).length;
  return (
    <section className="box adm-panel">
      <div className="adm-heading adm-toggle">
        <h2>Доступ на публичной карте</h2>
        <label className="check">
          <input
            type="checkbox"
            checked={layer.published}
            onChange={() => patch({ published: !layer.published })}
          />
          Опубликовать слой
        </label>
      </div>
      <p className="adm-note">
        {!demo &&
          "Координаты опубликованных ДТП видны без округления. Заблокированные поля нельзя открыть. "}
        {layer.published
          ? "После сохранения на карте будут видны отмеченные объекты, их расположение и разрешённые поля. Объектов выбрано " +
            count(openCount) +
            " из " +
            count(layer.rows.length) +
            "."
          : "Слой виден только сотрудникам. Выберите объекты и поля, затем отметьте «Опубликовать слой» и сохраните изменения."}
      </p>
      <details open={layer.fields.length <= 10}>
        <summary>
          Открытые поля · {available} из {layer.fields.length}
        </summary>
        <p>
          Снятая отметка скрывает поле во всех публичных карточках, таблицах,
          поиске и выгрузках слоя.
        </p>
        <div className="adm-permissions">
          {layer.fields.map((k) => (
            <label key={k} className="check">
              <input
                type="checkbox"
                checked={openFields.includes(k)}
                disabled={!demo && !publicFields.has(k)}
                onChange={() => patch({ hidden: toggle(layer.hidden, k) })}
              />
              {k}
              {!demo && !publicFields.has(k) && (
                <EyeOff size={16} aria-label="Закрыто сервером" />
              )}
            </label>
          ))}
        </div>
        <div className="adm-actions">
          <button
            className="link"
            disabled={!available}
            onClick={() => patch({ hidden: layer.fields })}
          >
            Снять выделение
          </button>
          {!openFields.includes(layer.title) && (
            <small>Вместо скрытого заголовка будет видно название слоя.</small>
          )}
        </div>
        {layers.length > 1 && (
          <div className="adm-guide">
            <button
              className="link"
              disabled={!affected}
              onClick={() =>
                update(
                  layers.map((other, i) =>
                    restrictions[i].length
                      ? {
                          ...other,
                          hidden: [...other.hidden, ...restrictions[i]],
                        }
                      : other,
                  ),
                )
              }
            >
              Скрыть эти поля во всех слоях
            </button>
            <small role="status">
              {affected
                ? "Изменится слоёв: " +
                  affected +
                  ". Скрываются только поля с такими же названиями. Затем нажмите «Сохранить»."
                : "Во всех слоях эти ограничения уже учтены."}
            </small>
          </div>
        )}
      </details>
    </section>
  );
}

const pageSize = 30;
function Records({
  layer: original,
  patch,
  access,
  onTouched,
}: {
  layer: Layer;
  patch: Patch;
  access: boolean;
  onTouched: (changed: boolean) => void;
}) {
  // Выбор публикации меняет лишь флаг в исходной строке. Проекцию не сохраняем.
  const layer = useMemo(
    () => (access ? projectFields(original, !demo) : original),
    [original, access],
  );
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState("all");
  const [page, setPage] = useState(0);
  const [edit, setEdit] = useState<Row | null>();
  const [sort, setSort] = useState("original");
  // Индекс относится только к текущей проекции. В «Публикации» нет скрытых полей.
  const hasQuery = !!query.trim();
  const index = useMemo(
    () => hasQuery ? layer.rows.map((row) => searchIndex(layer, row)) : [],
    [layer, hasQuery],
  );
  const matches = useMemo(() => {
    const words = forSearch(query).split(" ").filter(Boolean);
    const result = layer.rows.filter((r, i) => {
      const visible = access ? r.published : r.published && layer.published;
      if (scope !== "all" && visible !== (scope === "open")) return false;
      if (!words.length) return true;
      return words.every((word) => index[i].includes(word));
    });
    if (sort === "date") result.sort((a, b) => day(b).localeCompare(day(a)));
    if (sort === "name") {
      const compare = new Intl.Collator("ru", { numeric: true }).compare;
      result.sort((a, b) =>
        compare(label({ layer, row: a }), label({ layer, row: b })),
      );
    }
    return result;
  }, [layer, query, scope, sort, access, index]);
  const pages = Math.max(1, Math.ceil(matches.length / pageSize));
  const current = Math.min(page, pages - 1);
  const start = current * pageSize;
  const visibleRows = matches.slice(start, start + pageSize);
  const hasDate = layer.fields.some((k) => k === "Дата" || k === "date");
  function reset() {
    setPage(0);
    setQuery("");
    setScope("all");
  }
  function apply(flag: boolean) {
    const changed = new Set(
      matches.filter((r) => r.published !== flag).map((r) => r.id),
    );
    if (
      changed.size > 1 &&
      !confirm(
        "Изменить выбор для " +
          count(changed.size) +
          " объектов на всех страницах результатов? Изменения вступят в силу после сохранения.",
      )
    )
      return;
    patch({
      rows: original.rows.map((r) =>
        changed.has(r.id) ? { ...r, published: flag } : r,
      ),
    });
  }
  const heading = useRef<HTMLHeadingElement>(null);
  function changePage(next: number) {
    setPage(next);
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: "start" });
  }
  return (
    <section className="box adm-panel adm-records">
      <div className="adm-heading">
        <h2 tabIndex={-1} ref={heading}>
          {access ? "Объекты для публикации" : "Объекты слоя"}{" "}
          <span className="adm-count" aria-live="polite">
            ({count(matches.length)})
          </span>
        </h2>
        {!access && (
          <Button onClick={() => setEdit(null)}>
            <Plus />
            Добавить объект
          </Button>
        )}
      </div>
      <div className="adm-toolbar">
        <label className="adm-search">
          <Search aria-hidden="true" />
          <input
            type="search"
            aria-label="Поиск по слою"
            placeholder="Поиск по слою"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setPage(0);
            }}
          />
        </label>
        <select
          aria-label="Фильтр по доступу"
          value={scope}
          onChange={(e) => {
            setScope(e.target.value);
            setPage(0);
          }}
        >
          <option value="all">Все объекты</option>
          <option value="open">{access ? "Отмеченные" : "Открытые"}</option>
          <option value="closed">{access ? "Не отмечены" : "Закрытые"}</option>
        </select>
        <select
          aria-label="Сортировка"
          value={sort}
          onChange={(e) => {
            setSort(e.target.value);
            setPage(0);
          }}
        >
          <option value="original">По порядку</option>
          <option value="name">По названию</option>
          {hasDate && <option value="date">Сначала новые</option>}
        </select>
      </div>
      {access && !!matches.length && (
        <div className="adm-actions adm-bulk">
          <small>Все страницы результатов</small>
          <button
            className="link"
            disabled={!matches.some((r) => !r.published)}
            onClick={() => apply(true)}
          >
            <Eye />
            Отметить все
          </button>
          <button
            className="link"
            disabled={!matches.some((r) => r.published)}
            onClick={() => apply(false)}
          >
            <EyeOff />
            Снять отметки
          </button>
        </div>
      )}
      {!matches.length ? (
        <div className="adm-empty">
          {layer.rows.length ? (
            <>
              <Search />
              <h3>Нет подходящих объектов</h3>
              <button className="link" onClick={reset}>
                Сбросить поиск и фильтр
              </button>
            </>
          ) : (
            <>
              <h3>В слое нет объектов</h3>
              <p>Добавьте объект в разделе «Объекты».</p>
            </>
          )}
        </div>
      ) : (
        <>
          <table
            className="adm-table"
            aria-label={
              access ? "Выбор объектов для публикации" : "Объекты слоя"
            }
          >
            <thead>
              <tr>
                <th scope="col">Объект</th>
                {hasDate && <th scope="col">Дата</th>}
                <th scope="col">Геометрия</th>
                <th scope="col">{access ? "Показывать" : "Доступ"}</th>
                {!access && (
                  <th scope="col" className="adm-end">
                    Действия
                  </th>
                )}
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row) => {
                const title = tidy(label({ layer, row }));
                const place = tidy(
                  row.properties.Адрес ||
                    (row.source && row.properties.Улица
                      ? [
                          displayStreet(row.properties.Улица),
                          row.properties.Дом,
                        ]
                          .filter(Boolean)
                          .join(", ")
                      : row.properties.Улица) ||
                    row.properties.Место ||
                    row.properties["Населенный пункт"] ||
                    row.properties.МО ||
                    "",
                );
                const point = row.geometry.type === "Point";
                return (
                  <tr key={row.id}>
                    <td className="adm-name">
                      <strong>{title}</strong>
                      {place && place !== title && <small>{place}</small>}
                    </td>
                    {hasDate && (
                      <td className="adm-date">{format(day(row))}</td>
                    )}
                    <td className="adm-geo">
                      <span>
                        {point ? "Точка" : "Полигон"}{" "}
                        <small lang="en">({row.geometry.type})</small>
                      </span>
                    </td>
                    <td className="adm-visibility">
                      {access ? (
                        <label className="check">
                          <input
                            type="checkbox"
                            checked={row.published}
                            aria-label={"Показывать «" + title + "»"}
                            onChange={() =>
                              patch({
                                rows: original.rows.map((r) =>
                                  r.id === row.id
                                    ? { ...r, published: !r.published }
                                    : r,
                                ),
                              })
                            }
                          />
                          {row.published ? "Да" : "Нет"}
                        </label>
                      ) : (
                        <Visibility
                          visible={row.published && layer.published}
                        />
                      )}
                    </td>
                    {!access && (
                      <td className="adm-end">
                        <div className="adm-actions">
                          <button
                            className="icon"
                            title="Изменить"
                            aria-label={"Изменить «" + title + "»"}
                            onClick={() => setEdit(row)}
                          >
                            <Pencil />
                          </button>
                          <button
                            className="icon danger"
                            title="Удалить"
                            aria-label={"Удалить «" + title + "»"}
                            onClick={() => {
                              if (
                                confirm("Удалить «" + title + "» из черновика?")
                              )
                                patch({
                                  rows: layer.rows.filter((r) => r !== row),
                                });
                            }}
                          >
                            <Trash2 />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                );
              })}
            </tbody>
          </table>
          {pages > 1 && (
            <div className="adm-heading adm-pages">
              <small aria-live="polite">
                {count(start + 1)}–{count(start + visibleRows.length)} из{" "}
                {count(matches.length)}
              </small>
              <div className="adm-actions">
                <button
                  aria-label="Предыдущая страница"
                  disabled={!current}
                  onClick={() => changePage(current - 1)}
                  className="icon"
                >
                  <ChevronLeft />
                </button>
                <select
                  aria-label="Страница"
                  value={current}
                  onChange={(e) => changePage(+e.target.value)}
                >
                  {Array.from({ length: pages }, (_, i) => (
                    <option value={i} key={i}>
                      {i + 1} из {pages}
                    </option>
                  ))}
                </select>
                <button
                  aria-label="Следующая страница"
                  disabled={current === pages - 1}
                  onClick={() => changePage(current + 1)}
                  className="icon"
                >
                  <ChevronRight />
                </button>
              </div>
            </div>
          )}
        </>
      )}
      {edit !== undefined && (
        <ObjectEditor
          row={edit}
          layer={layer}
          close={() => setEdit(undefined)}
          onTouched={onTouched}
          patch={(p) => {
            patch(p);
            if (!edit) {
              reset();
              setSort("original");
            }
          }}
        />
      )}
    </section>
  );
}

export default function Admin({
  layers,
  save,
  dirty,
}: {
  layers: Layer[];
  save: (layers: Layer[]) => Promise<void>;
  dirty: (value: boolean) => void;
}) {
  const [draft, setDraft] = useState<Layer[] | null>(null);
  const [id, setId] = useState(layers[0]?.id);
  const [mode, setMode] = useState<Section>(
    layers.length ? "Объекты" : "Импорт",
  );
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(false);
  const [editing, setEditing] = useState(false);
  const [settings, setSettings] = useState(false);
  const data = draft ?? layers;
  const current = data.find((l) => l.id === id) ?? data[0];
  const hasChanges = !!draft || pending || editing;
  const dirtyRef = useRef(dirty);
  dirtyRef.current = dirty;
  useEffect(() => {
    dirtyRef.current(hasChanges);
  }, [hasChanges]);

  function navigate(next: Section) {
    if (mode === next) return;
    if (
      pending &&
      !confirm(
        "Выйти из импорта? Файлы, которые ещё не добавлены в черновик, придётся выбрать заново.",
      )
    )
      return;
    setPending(false);
    setMode(next);
  }
  function update(next: Layer[]) {
    setDraft(next);
    setSaved(false);
    setError("");
  }
  function patch(changes: Partial<Layer>) {
    update(data.map((l) => (l === current ? { ...l, ...changes } : l)));
  }
  async function commit() {
    if (!draft || busy) return;
    setBusy(true);
    setError("");
    try {
      await save(draft);
      setDraft(null);
      setSaved(true);
    } catch (e) {
      setError(
        (e as Error).message || "Не удалось сохранить. Попробуйте ещё раз.",
      );
    } finally {
      setBusy(false);
    }
  }
  function discard() {
    if (!confirm("Сбросить все несохранённые изменения во всех слоях?")) return;
    setDraft(null);
    setError("");
    if (!layers.length) setMode("Импорт");
  }
  return (
    <main className="admin">
      <div className="wrap">
        <h1>Управление данными</h1>
        <fieldset
          disabled={busy}
          className="adm-frame"
          aria-label="Настройка слоёв"
        >
          <div className="tabs" role="group" aria-label="Разделы управления">
            {sections.map((key) => (
              <button
                key={key}
                aria-pressed={mode === key}
                onClick={() => navigate(key)}
              >
                {key}
              </button>
            ))}
          </div>
          {mode === "Импорт" ? (
            <Upload
              onPending={setPending}
              add={(incoming) => {
                if (!incoming.length) return;
                update([...incoming, ...data]);
                setId(incoming[0].id);
                setPending(false);
                setMode("Объекты");
              }}
            />
          ) : current ? (
            <>
              <div className="adm-layer">
                <label htmlFor="active-layer">Рабочий слой</label>
                <div className="adm-selector" title={current.name}>
                  <div className="adm-selected-name" aria-hidden="true">
                    {current.name} ({count(current.rows.length)})
                    <ChevronDown size={16} />
                  </div>
                  <span
                    style={{ background: current.color }}
                    aria-hidden="true"
                  />
                  <select
                    aria-label="Рабочий слой"
                    id="active-layer"
                    value={current.id}
                    onChange={(e) => setId(e.target.value)}
                  >
                    {data.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name} ({count(l.rows.length)})
                      </option>
                    ))}
                  </select>
                </div>
                <Visibility visible={current.published} />
                <button
                  type="button"
                  className="adm-setup"
                  title="Настройки слоя"
                  aria-label="Настройки слоя"
                  onClick={() => setSettings(true)}
                >
                  <Settings2 />
                  <span>Настройки слоя</span>
                </button>
              </div>
              {mode === "Карточка" ? (
                <CardBuilder
                  key={current.id}
                  layer={current}
                  patch={patch}
                  openAccess={() => navigate("Публикация")}
                />
              ) : (
                <>
                  {mode === "Публикация" && (
                    <Publication
                      layers={data}
                      update={update}
                      key={current.id}
                      layer={current}
                      patch={patch}
                    />
                  )}
                  <Records
                    key={current.id + mode}
                    layer={current}
                    patch={patch}
                    access={mode === "Публикация"}
                    onTouched={setEditing}
                  />
                </>
              )}
              {settings && (
                <EditDialog
                  title="Настройки слоя"
                  onTouched={setEditing}
                  onCancel={() => setSettings(false)}
                  onSubmit={(form) => {
                    const name = String(form.get("name")).trim();
                    if (!name) throw Error("Введите название слоя.");
                    patch({ name, color: String(form.get("color")) });
                    setSettings(false);
                  }}
                >
                  <label>
                    Название слоя
                    <input name="name" required defaultValue={current.name} />
                  </label>
                  <label>
                    Цвет на карте
                    <input
                      name="color"
                      type="color"
                      defaultValue={current.color}
                    />
                  </label>
                  <button
                    type="button"
                    className="danger link"
                    onClick={() => {
                      if (
                        !confirm(
                          "Удалить слой «" +
                            current.name +
                            "» и все его объекты из черновика?",
                        )
                      )
                        return;
                      update(data.filter((l) => l !== current));
                      setSettings(false);
                      setEditing(false);
                    }}
                  >
                    <Trash2 />
                    Удалить слой
                  </button>
                </EditDialog>
              )}
            </>
          ) : (
            <div className="adm-empty box">
              <h2>Пока нет слоёв</h2>
              <p>Импортируйте файл Excel, JSON или GeoJSON.</p>
              <Button onClick={() => navigate("Импорт")}>
                <FileUp />
                Загрузить данные
              </Button>
            </div>
          )}
          {(draft || saved) && (
            <div className="adm-save">
              {error ? (
                <span role="alert">
                  <CircleAlert />
                  {error}
                </span>
              ) : (
                <span role="status">
                  {saved
                    ? "Изменения сохранены"
                    : busy
                      ? "Сохраняем изменения…"
                      : "Есть несохранённые изменения"}
                </span>
              )}
              {draft ? (
                <div className="adm-actions">
                  <button className="link" onClick={discard}>
                    <RotateCcw />
                    Сбросить черновик
                  </button>
                  <Button onClick={commit}>
                    <Save />
                    Сохранить
                  </Button>
                </div>
              ) : (
                <button
                  aria-label="Закрыть уведомление"
                  className="icon"
                  onClick={() => setSaved(false)}
                >
                  <X />
                </button>
              )}
            </div>
          )}
        </fieldset>
      </div>
    </main>
  );
}
