import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  ChevronDown,
  Download,
  LoaderCircle,
  TriangleAlert,
  UploadCloud,
  X,
} from "lucide-react";
import { Button } from "./Button";
import type { Layer } from "./model";
import type { parseFile } from "./files";
import "./import.css";

type Result = Awaited<ReturnType<typeof parseFile>>;
type Job = { id: string; name: string; result?: Result; error?: string };
type Source = File | FileSystemEntry;
type QueuedFile = { name: string; file?: File };
type Props = {
  add: (layers: Layer[]) => void;
  onPending?: (pending: boolean) => void;
};

// Some browsers split a dropped folder into multiple batches of entries.
async function* expand(source: Source): AsyncGenerator<QueuedFile> {
  const name =
    source instanceof File ? source.name : source.fullPath.replace(/^\//, "");
  try {
    if (source instanceof File) {
      yield { name, file: source };
    } else if (source.isFile) {
      const file = await new Promise<File>((ok, fail) =>
        (source as FileSystemFileEntry).file(ok, fail),
      );
      yield { name, file };
    } else {
      const reader = (source as FileSystemDirectoryEntry).createReader();
      while (true) {
        const list = await new Promise<FileSystemEntry[]>((ok, fail) =>
          reader.readEntries(ok, fail),
        );
        if (!list.length) break;
        for (const child of list) yield* expand(child);
      }
    }
  } catch {
    yield { name };
  }
}

function fileError(error: unknown) {
  if (error instanceof SyntaxError)
    return "Проверьте синтаксис JSON и загрузите исправленный файл.";
  if (error instanceof Error && /^[А-ЯЁ]/.test(error.message))
    return error.message;
  return "Проверьте формат файла. Для Excel сохраните книгу в формате XLSX без пароля.";
}

function FileReview({
  job,
  rename,
  remove,
}: {
  job: Job;
  rename: (s: string) => void;
  remove: () => void;
}) {
  const [preview, setPreview] = useState(false);
  const [errorLimit, more] = useState(5);
  const { name, result, error } = job;
  const layer = result?.layer;
  const errors = result?.errors ?? [];
  const invalid = !!layer?.rows.length && !layer.name.trim();
  const state =
    error || (layer && !layer.rows.length)
      ? "bad"
      : errors.length
        ? "warn"
        : layer
          ? "ready"
          : "reading";
  return (
    <li className="import-file" data-state={state}>
      <div className="import-file-main">
        <div>
          <strong>{name}</strong>
          <div className="import-status">
            {state === "bad" && <AlertCircle aria-hidden="true" size={16} />}
            {state === "warn" && <TriangleAlert aria-hidden="true" size={16} />}
            {error ? (
              <span role="alert">Файл не прочитан. {error}</span>
            ) : !layer ? (
              "Проверяем файл…"
            ) : (
              <span>
                Принято записей · {layer.rows.length} / Ошибок · {errors.length}
              </span>
            )}
          </div>
        </div>
        {layer && layer.rows.length > 0 && (
          <label>
            Название слоя
            <input
              aria-label={"Название слоя для " + name}
              value={layer.name}
              aria-invalid={invalid}
              onChange={(e) => rename(e.target.value)}
            />
            {invalid && (
              <span className="import-invalid">Укажите название слоя</span>
            )}
          </label>
        )}
        <button
          type="button"
          className="icon import-remove"
          title={"Убрать " + name}
          aria-label={"Убрать " + name}
          onClick={remove}
        >
          <X aria-hidden="true" />
        </button>
      </div>
      {errors.length > 0 && (
        <details className="import-errors">
          <summary>
            <ChevronDown aria-hidden="true" />
            Проверить ошибки ({errors.length})
          </summary>
          <ul>
            {errors.slice(0, errorLimit).map((s) => (
              <li key={s}>{s}</li>
            ))}
          </ul>
          {errors.length > errorLimit && (
            <button
              type="button"
              className="link"
              onClick={() => more(errorLimit + 20)}
            >
              Показать ещё
            </button>
          )}
        </details>
      )}
      {layer && layer.rows.length > 0 && (
        <details onToggle={(e) => setPreview(e.currentTarget.open)}>
          <summary>
            <ChevronDown aria-hidden="true" />
            Предпросмотр записей
          </summary>
          {preview && (
            <div
              className="scroll import-preview"
              tabIndex={0}
              role="region"
              aria-label={"Первые записи файла " + name}
            >
              <table>
                <thead>
                  <tr>
                    {layer.fields.map((k) => (
                      <th key={k} scope="col">
                        {k}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {layer.rows.slice(0, 3).map((r) => (
                    <tr key={r.id}>
                      {layer.fields.map((k) => (
                        <td key={k}>{r.properties[k] || "—"}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </details>
      )}
    </li>
  );
}

export default function Upload({ add, onPending }: Props) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, message] = useState("");
  const [problemsOnly, filter] = useState(false);
  const [template, setTemplate] = useState<"xlsx" | "json">();
  const queue = useRef(Promise.resolve());
  const pending = useRef(0);
  const alive = useRef(true);
  const seen = useRef(new Set<string>());
  const fileInput = useRef<HTMLInputElement>(null);
  const submitArea = useRef<HTMLDivElement>(null);
  const pendingChanges = busy || jobs.length > 0;
  useEffect(() => {
    onPending?.(pendingChanges);
  }, [pendingChanges, onPending]);

  function enqueue(sources: Source[]) {
    if (!sources.length) return;
    setBusy(true);
    filter(false);
    message("");
    pending.current++;
    queue.current = queue.current
      .then(async () => {
        let duplicates = 0;
        const batch: { id: string; name: string; file?: File }[] = [];
        for (const source of sources)
          for await (const { file, name } of expand(source)) {
            if (!alive.current) return;
            const id = JSON.stringify([name, file?.size, file?.lastModified]);
            if (seen.current.has(id)) {
              duplicates++;
              continue;
            }
            seen.current.add(id);
            batch.push({ id, name, file });
          }
        if (duplicates)
          message(
            "Уже в списке · " + duplicates + ". Повторные файлы пропущены.",
          );
        else if (!batch.length)
          message(
            "В папке нет файлов. Выберите другую папку или отдельные файлы.",
          );
        setJobs((old) => [
          ...old,
          ...batch.map(({ id, name }) => ({ id, name })),
        ]);
        // Read one workbook at a time and allow the browser to paint between files.
        for (const { id, file } of batch) {
          await new Promise((resolve) => setTimeout(resolve, 0));
          if (!alive.current) return;
          if (!seen.current.has(id)) continue;
          let update: Partial<Job>;
          try {
            if (!file)
              throw Error(
                "Проверьте доступ к файлу или папке и повторите выбор.",
              );
            update = {
              result: await (await import("./files")).parseFile(file),
            };
          } catch (e) {
            update = { error: fileError(e) };
          }
          if (!alive.current) return;
          setJobs((old) =>
            old.map((j) => (j.id === id ? { ...j, ...update } : j)),
          );
        }
      })
      .catch(() =>
        message("Не удалось завершить проверку. Выберите файлы ещё раз."),
      )
      .finally(() => {
        if (--pending.current === 0 && alive.current) setBusy(false);
      });
  }
  useEffect(() => {
    alive.current = true;
    function over(e: DragEvent) {
      if (!e.dataTransfer?.types.includes("Files")) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "copy";
      setDrag(true);
    }
    function leave(e: DragEvent) {
      if (!e.relatedTarget) setDrag(false);
    }
    function drop(e: DragEvent) {
      setDrag(false);
      const data = e.dataTransfer;
      if (!data?.types.includes("Files")) return;
      e.preventDefault();
      // Capture handles synchronously while the browser grants access.
      const sources = Array.from(data.items)
        .filter((i) => i.kind === "file")
        .map((i) => i.webkitGetAsEntry?.() ?? i.getAsFile())
        .filter((v): v is Source => !!v);
      enqueue(sources.length ? sources : Array.from(data.files));
    }
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      alive.current = false;
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, []);
  async function download(ext: "xlsx" | "json") {
    setTemplate(ext);
    try {
      await (await import("./files")).template(ext === "xlsx");
    } catch {
      message("Не удалось скачать шаблон. Повторите попытку.");
    } finally {
      setTemplate(undefined);
    }
  }

  const layers = jobs.flatMap((j) =>
    j.result?.layer.rows.length ? [j.result.layer] : [],
  );
  const rows = layers.reduce((n, l) => n + l.rows.length, 0);
  const problems = jobs.filter((j) => j.error || j.result?.errors.length);
  const complete = jobs.filter((j) => j.result || j.error).length;
  const skipped = jobs.reduce((n, j) => n + (j.result?.errors.length ?? 0), 0);
  const hasSelection = jobs.length > 0;
  const invalid = layers.some((l) => !l.name.trim());
  return (
    <section className="box import-panel" aria-labelledby="import-title">
      <div className="import-head">
        <div>
          <h2 id="import-title">Импорт слоёв</h2>
          <p>Каждый файл создаст отдельный закрытый слой.</p>
        </div>
        <div className="import-buttons">
          {(["xlsx", "json"] as const).map((ext) => {
            const Icon = template === ext ? LoaderCircle : Download;
            return (
              <button
                key={ext}
                type="button"
                onClick={() => download(ext)}
                disabled={!!template}
              >
                <Icon aria-hidden="true" />
                Шаблон {ext === "xlsx" ? "Excel" : "JSON"}
              </button>
            );
          })}
        </div>
      </div>
      <label className="import-drop" data-compact={hasSelection}>
        <span className="import-prompt">
          <strong>Перетащите файлы или папку сюда</strong>
          <span id="import-formats">
            XLSX, JSON, GeoJSON · до 15 МБ и 20 000 записей на файл
          </span>
        </span>
        <span className="import-picker">
          {hasSelection ? "Добавить файлы" : "Выбрать файлы"}
        </span>
        <input
          ref={fileInput}
          type="file"
          aria-label={hasSelection ? "Добавить файлы" : "Выбрать файлы"}
          multiple
          accept=".xlsx,.json,.geojson"
          aria-describedby="import-formats"
          onChange={(e) => {
            enqueue(Array.from(e.target.files ?? []));
            e.target.value = "";
          }}
        />
      </label>
      {drag &&
        createPortal(
          <div className="drag-overlay" role="status">
            <UploadCloud aria-hidden="true" size={40} />
            Отпустите файлы для проверки
          </div>,
          document.body,
        )}
      <details className="import-help">
        <summary>
          <ChevronDown aria-hidden="true" />
          Как подготовить данные
        </summary>
        <ul>
          <li>
            Не загружайте персональные данные и сведения ограниченного доступа.
          </li>
          <li>
            Для точек заполните поля «Долгота» и «Широта» в десятичных градусах.
            Для ДТП обязательны «Дата» и «Вид ДТП». Для других объектов добавьте
            название.
          </li>
          <li>
            В Excel укажите данные на первом листе. В JSON используйте массив
            объектов. Для полигонов сохраните GeoJSON с замкнутыми контурами в
            FeatureCollection.
          </li>
          <li>
            В поле «Дата» указывайте число, месяц и год, например 05.05.2026.
          </li>
        </ul>
      </details>
      {msg && (
        <p role="status" className="import-message">
          {msg}
        </p>
      )}
      {busy && !hasSelection && <p role="status">Составляем список файлов…</p>}
      {hasSelection && (
        <>
          <div className="import-queue">
            <h3 aria-live="polite" aria-atomic="true">
              Файлов · {jobs.length} / Слоёв · {layers.length} / Записей ·{" "}
              {rows}
            </h3>
            <button
              type="button"
              className="link"
              disabled={busy}
              onClick={() => {
                if (
                  jobs.length > 1 &&
                  !confirm("Убрать все файлы из списка импорта?")
                )
                  return;
                seen.current.clear();
                setJobs([]);
                message("");
                filter(false);
                fileInput.current?.focus();
              }}
            >
              Очистить список
            </button>
          </div>
          {jobs.length > 3 && !busy && layers.length > 0 && (
            <button
              type="button"
              className="link"
              onClick={() => {
                submitArea.current?.scrollIntoView({ block: "center" });
                submitArea.current?.focus({ preventScroll: true });
              }}
            >
              Перейти к добавлению слоёв
              <ChevronDown aria-hidden="true" size={16} />
            </button>
          )}
          {busy && (
            <label className="import-progress">
              Проверено файлов · {complete} из {jobs.length}
              <progress value={complete} max={jobs.length} />
            </label>
          )}
          {problems.length > 0 && (
            <div className="import-warning">
              <TriangleAlert aria-hidden="true" size={19} />
              <span>
                Файлов с ошибками · {problems.length}. Строки с ошибками и файлы
                без данных не попадут в черновик.
              </span>
              <button
                type="button"
                aria-pressed={problemsOnly}
                onClick={() => filter(!problemsOnly)}
              >
                {problemsOnly ? "Все файлы" : "Только с ошибками"}
              </button>
            </div>
          )}
          <ul className="import-list">
            {(problemsOnly && problems.length ? problems : jobs).map((job) => (
              <FileReview
                key={job.id}
                job={job}
                remove={() => {
                  seen.current.delete(job.id);
                  setJobs((old) => old.filter((j) => j.id !== job.id));
                  message("");
                  if (problems.length === 1) filter(false);
                  if (jobs.length === 1) fileInput.current?.focus();
                }}
                rename={(name) =>
                  setJobs((old) =>
                    old.map((j) =>
                      j.id === job.id && j.result
                        ? {
                            ...j,
                            result: {
                              ...j.result,
                              layer: { ...j.result.layer, name },
                            },
                          }
                        : j,
                    ),
                  )
                }
              />
            ))}
          </ul>
          <div className="import-submit" ref={submitArea} tabIndex={-1}>
            <div>
              <span>
                {invalid ? (
                  "Заполните названия всех слоёв."
                ) : busy ? (
                  "Дождитесь окончания проверки."
                ) : !layers.length ? (
                  "Добавьте файл с корректными записями."
                ) : (
                  <>
                    Сначала добавьте слои в черновик, затем нажмите «Сохранить».
                    {skipped > 0 && " Пропущено строк · " + skipped + "."}
                  </>
                )}
              </span>
            </div>
            <Button
              type="button"
              disabled={busy || !layers.length || invalid}
              onClick={() =>
                add(layers.map((l) => ({ ...l, name: l.name.trim() })))
              }
            >
              Добавить в черновик
            </Button>
          </div>
        </>
      )}
    </section>
  );
}
