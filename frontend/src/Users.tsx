import { useState, type FormEvent } from "react";
import { repository, type AuditEvent, type SessionUser } from "./repository";
import { Button } from "./Button";

import { useQuery } from "@tanstack/react-query";
import {
  Database,
  UsersRound,
  ShieldCheck,
  RefreshCw,
  Search,
  Trash2,
} from "lucide-react";
import "./admin.css";

const roles = {
  developer: "Разработчик",
  admin: "Администратор",
  editor: "Редактор",
  viewer: "Наблюдатель",
};

const actions: Record<string, string> = {
  bootstrap_admin: "Создан первый администратор",
  login: "Вход",
  logout: "Выход",
  login_failed: "Неудачный вход",
  save_layers: "Сохранение данных",
  create_user: "Создание сотрудника",
  update_user: "Изменение доступа",
  delete_user: "Удаление сотрудника",
  import_preview: "Проверка импорта",
};

function historyText(event: AuditEvent) {
  const d = event.detail;
  return (
    [
      d.login,
      d.role && roles[d.role],
      d.active === undefined
        ? ""
        : d.active
          ? "доступ открыт"
          : "доступ заблокирован",
      d.credentials_changed && "пароль изменён",
      d.objects !== undefined && d.objects.toLocaleString("ru") + " объектов",
      d.revision && "версия " + d.revision,
    ]
      .filter(Boolean)
      .join(" · ") || "–"
  );
}

export default function Users({ current }: { current: SessionUser }) {
  const [tab, select] = useState("Сотрудники");
  const [cursors, setCursors] = useState<number[]>([]);
  const before = cursors.at(-1);
  const staff = useQuery({
    queryKey: ["staff"],
    queryFn: repository.users,
    staleTime: 0,
  });
  const summary = useQuery({
    queryKey: ["overview"],
    queryFn: repository.overview,
    staleTime: 0,
  });
  const audit = useQuery({
    queryKey: ["history", before],
    queryFn: () => repository.audit(before),
    enabled: tab === "Журнал",
    staleTime: 0,
  });
  const users = staff.data ?? [];
  const [query, setQuery] = useState("");
  const terms = query.toLowerCase().trim().split(/\s+/);
  const matches = query.trim() ? users.filter((user) => {
    const text = (user.login + " " + roles[user.role]).toLowerCase();
    return terms.every((term) => text.includes(term));
  }) : users;
  const layers = summary.data?.layers ?? [];
  const total = layers.reduce((n, l) => n + l.total, 0);
  const visible = layers.reduce((n, l) => n + l.visible, 0);
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const refreshing = staff.isFetching || summary.isFetching || audit.isFetching;
  const [reset, setReset] = useState<SessionUser>();
  const privileged = current.role === "admin";
  const choices = Object.entries(roles).filter(
    ([role]) => privileged || role === "editor" || role === "viewer",
  );
  const editable = (u: SessionUser) =>
    u.id !== current.id &&
    (privileged || u.role === "editor" || u.role === "viewer");

  function refresh() {
    void staff.refetch();
    void summary.refetch();
    if (tab === "Журнал") {
      if (before) setCursors([]);
      else void audit.refetch();
    }
  }

  async function perform(action: () => Promise<unknown>, success: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    setMessage("");
    try {
      await action();
      const updated = await staff.refetch();
      setMessage(updated.isError ? success + ". Обновите список сотрудников." : success);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function create(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const data = new FormData(form);
    void perform(async () => {
      await repository.createUser(
        String(data.get("login")),
        String(data.get("password")),
        data.get("role") as SessionUser["role"],
      );
      form.reset();
      setQuery("");
    }, "Учётная запись создана");
  }

  return (
    <main className="admin console">
      <div className="wrap">
        <div className="adm-heading">
          <h1>Администрирование</h1>
          <button onClick={refresh} disabled={busy || refreshing} aria-busy={refreshing}>
            <RefreshCw size={17} /> {refreshing ? "Обновляем…" : "Обновить"}
          </button>
        </div>
        <div className="metrics">
          <div>
            <Database />
            <span>Всего объектов</span>
            <strong>{summary.data ? total.toLocaleString("ru") : "…"}</strong>
          </div>
          <div>
            <ShieldCheck />
            <span>На открытой карте</span>
            <strong>{summary.data ? visible.toLocaleString("ru") : "…"}</strong>
          </div>
          <div>
            <UsersRound />
            <span>Активных сотрудников</span>
            <strong>
              {staff.data ? users.filter((u) => u.active).length : "…"}
            </strong>
          </div>
        </div>
        <div className="tabs">
          {["Сотрудники", "Данные", "Журнал"].map((t) => (
            <button
              key={t}
              aria-pressed={tab === t}
              onClick={() => {
                select(t);
                setMessage("");
                setError("");
                setReset(undefined);
                setCursors([]);
              }}
            >
              {t}
            </button>
          ))}
        </div>
        {(staff.error ||
          summary.error ||
          (tab === "Журнал" && audit.error)) && (
          <p role="alert">
            Не удалось обновить данные. Проверьте подключение и права доступа.
          </p>
        )}
        {staff.isLoading && tab === "Сотрудники" && <p role="status">Загружаем сотрудников…</p>}
        {summary.isLoading && tab === "Данные" && <p role="status">Загружаем сведения о слоях…</p>}
        {error && <p role="alert">{error}</p>}
        {message && <p role="status">{message}</p>}
        {tab === "Данные" && (
          <section className="box adm-panel">
            <h2>
              Слои карты {summary.data && "· Версия " + summary.data.revision}
            </h2>
            <div className="scroll">
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>Слой</th>
                    <th>Доступ</th>
                    <th>Всего</th>
                    <th>Открыто</th>
                    <th>Скрыто</th>
                  </tr>
                </thead>
                <tbody>
                  {layers.map((l, i) => (
                    <tr key={i}>
                      <td data-label="Слой">{l.name}</td>
                      <td data-label="Доступ">{l.published ? "Опубликован" : "Закрыт"}</td>
                      <td data-label="Всего">{l.total.toLocaleString("ru")}</td>
                      <td data-label="Открыто">{l.visible.toLocaleString("ru")}</td>
                      <td data-label="Скрыто">{(l.total - l.visible).toLocaleString("ru")}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="adm-note">
              Все записи и точные координаты доступны на служебной карте и в
              таблице.
            </p>
          </section>
        )}
        {tab === "Журнал" && (
          <section className="box adm-panel">
            <h2>Журнал действий</h2>
            {audit.isLoading && <p role="status">Загружаем события…</p>}
            {audit.data?.length === 0 && <p>Других событий нет.</p>}
            <div className="scroll">
              <table className="adm-table">
                <thead>
                  <tr>
                    <th>Дата и время</th>
                    <th>Сотрудник</th>
                    <th>Событие</th>
                    <th>Подробности</th>
                  </tr>
                </thead>
                <tbody>
                  {audit.data?.map((e) => (
                    <tr key={e.id}>
                      <td data-label="Дата и время">{new Date(e.created).toLocaleString("ru-RU")}</td>
                      <td data-label="Сотрудник">
                        {e.detail.actor ||
                          users.find((u) => u.id === e.user_id)?.login ||
                          (e.user_id
                            ? "Удалённый аккаунт"
                            : e.action === "login_failed"
                              ? "Без авторизации"
                              : "Система")}
                      </td>
                      <td data-label="Событие">{actions[e.action] || e.action}</td>
                      <td data-label="Подробности">{historyText(e)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="adm-actions">
              <button
                disabled={!before}
                onClick={() => setCursors(cursors.slice(0, -1))}
              >
                Новее
              </button>
              <button
                disabled={audit.data?.length !== 50}
                onClick={() => {
                  const last = audit.data?.at(-1);
                  if (last) setCursors([...cursors, last.id]);
                }}
              >
                Ранее
              </button>
            </div>
          </section>
        )}
        {tab === "Сотрудники" && (
          <>
            <p className="adm-note">
              Наблюдатель видит все ДТП. Редактор может изменять данные.
              Разработчик также управляет обычными сотрудниками и читает журнал.
              Привилегированные роли назначает администратор.
            </p>
            <section className="box adm-panel">
              <h2>Новая учётная запись</h2>
              <form onSubmit={create}>
                <fieldset disabled={busy} className="adm-grid">
                  <label>
                    Логин
                    <input
                      name="login"
                      required
                      pattern="[a-zA-Z0-9_.\-]{3,64}"
                      minLength={3}
                      maxLength={64}
                      autoComplete="off"
                    />
                  </label>
                  <label>
                    Временный пароль
                    <input
                      name="password"
                      type="password"
                      required
                      minLength={12}
                      maxLength={256}
                      autoComplete="new-password"
                    />
                  </label>
                  <label>
                    Роль
                    <select name="role" aria-label="Роль" defaultValue="editor">
                      {choices.map(([key, title]) => (
                        <option key={key} value={key}>
                          {title}
                        </option>
                      ))}
                    </select>
                  </label>
                  <Button disabled={busy}>Создать сотрудника</Button>
                </fieldset>
              </form>
            </section>
            <section className="box adm-panel">
              <h2>Учётные записи</h2>
              <label className="adm-search">
                <Search aria-hidden="true" />
                <input type="search" aria-label="Поиск сотрудников" placeholder="Логин или роль"
                  value={query} onChange={(e) => setQuery(e.target.value)} />
              </label>
              {query.trim() && staff.data && (
                <p role="status" className="adm-note">
                  {matches.length ? `Найдено сотрудников – ${matches.length} из ${users.length}` : "Сотрудники не найдены"}
                  {" "}<button className="link" onClick={() => setQuery("")}>Сбросить поиск</button>
                </p>
              )}
              <div style={{ overflowX: "auto" }}>
                <table className="adm-table">
                  <thead>
                    <tr>
                      <th>Логин</th>
                      <th>Роль</th>
                      <th>Доступ</th>
                      <th>Действия</th>
                    </tr>
                  </thead>
                  <tbody>
                    {matches.map((user) => (
                      <tr key={user.id}>
                        <td data-label="Логин">
                          {user.login}
                          {user.id === current.id && " (вы)"}
                        </td>
                        <td data-label="Роль">
                          <select
                            aria-label={"Роль " + user.login}
                            value={user.role}
                            disabled={busy || !editable(user)}
                            onChange={(e) =>
                              void perform(
                                () =>
                                  repository.updateUser(user.id, {
                                    role: e.target.value as SessionUser["role"],
                                  }),
                                "Роль изменена; прежние сессии завершены",
                              )
                            }
                          >
                            {(editable(user)
                              ? choices
                              : Object.entries(roles)
                            ).map(([key, title]) => (
                              <option key={key} value={key}>
                                {title}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td data-label="Доступ">{user.active ? "Активен" : "Заблокирован"}</td>
                        <td data-label="Действия">
                          {editable(user) && (
                            <div className="adm-actions">
                              <button
                                disabled={busy}
                                onClick={() => {
                                  if (
                                    !confirm(
                                      (user.active
                                        ? "Заблокировать"
                                        : "Разблокировать") +
                                        " учётную запись " +
                                        user.login +
                                        "?",
                                    )
                                  )
                                    return;
                                  void perform(
                                    () =>
                                      repository.updateUser(user.id, {
                                        active: !user.active,
                                      }),
                                    "Доступ изменён",
                                  );
                                }}
                              >
                                {user.active
                                  ? "Заблокировать"
                                  : "Разблокировать"}
                              </button>
                              <button
                                disabled={busy}
                                onClick={() => setReset(user)}
                              >
                                Сменить пароль
                              </button>
                              {user.login !== "demo" && (
                                <button
                                  className="danger"
                                  disabled={busy}
                                  aria-label={"Удалить " + user.login}
                                  title="Удалить сотрудника"
                                  onClick={() => {
                                    if (
                                      confirm(
                                        "Удалить учётную запись «" +
                                          user.login +
                                          "»? Все сессии завершатся. История действий сохранится.",
                                      )
                                    )
                                      void perform(
                                        () => repository.removeUser(user.id),
                                        "Учётная запись удалена",
                                      );
                                  }}
                                >
                                  <Trash2 size={17} />
                                </button>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
            {reset && (
              <section className="box adm-panel">
                <h2>Новый пароль для {reset.login}</h2>
                <form
                  className="adm-actions"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const password = String(
                      new FormData(e.currentTarget).get("password"),
                    );
                    void perform(async () => {
                      await repository.updateUser(reset.id, { password });
                      setReset(undefined);
                    }, "Пароль изменён. Прежние сессии завершены.");
                  }}
                >
                  <input
                    autoFocus
                    aria-label="Новый пароль"
                    type="password"
                    autoComplete="new-password"
                    name="password"
                    required
                    minLength={12}
                    maxLength={256}
                    placeholder="Не менее 12 символов"
                  />
                  <Button disabled={busy}>Сохранить пароль</Button>
                  <button type="button" onClick={() => setReset(undefined)}>
                    Отмена
                  </button>
                </form>
              </section>
            )}
          </>
        )}
      </div>
    </main>
  );
}
