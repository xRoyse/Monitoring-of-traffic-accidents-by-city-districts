import emblem from "./mvd.svg";
import { mapDemo } from "./basemaps";
import { usePreference } from "./preferences";
import "./style.css";
import { Button } from "./Button";
import { createRoot } from "react-dom/client";
import { useEffect, useLayoutEffect, useRef, useState, lazy, Suspense } from "react";
import {
  QueryClient,
  QueryClientProvider,
  useQuery,
} from "@tanstack/react-query";
import {
  CircleHelp,
  LogIn,
  LogOut,
  Eye,
  EyeOff,
  X,
  Map as MapIcon,
  Table2,
  SlidersHorizontal,
  UsersRound,
  Info,
  Moon,
  Sun,
  WifiOff,
  RefreshCw,
} from "lucide-react";
import { create } from "zustand";
import { ApiError, demo, repository, type SessionUser } from "./repository";
import Explorer from "./Explorer";

// Публичная страница не запрашивает сессию. Разделение API дублирует nginx.
const staffSite =
  !demo &&
  location.hostname === (import.meta.env.VITE_STAFF_HOST || "admin.localhost");
const publicUrl =
  location.hostname === "admin.localhost"
    ? location.protocol + "//127.0.0.1:" + location.port + "/"
    : location.origin.replace("://admin.", "://") + "/";
const Admin = lazy(() => import("./Admin"));
const Users = lazy(() => import("./Users"));
const client = new QueryClient({
  defaultOptions: {
    queries: { retry: false, refetchOnWindowFocus: false, staleTime: Infinity },
  },
});
const useSession = create(() => ({
  admin: false,
  dirty: false,
  user: null as SessionUser | null,
}));
const titles = {
  map: "Карта объектов",
  table: "Таблица объектов",
  admin: "Управление данными",
  login: "Вход для сотрудников",
  users: "Администрирование",
};
type Page = keyof typeof titles;

function ThemeButton() {
  const [theme, setTheme] = usePreference("theme", ["light", "dark"] as const, "light");
  const dark = theme === "dark";
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  const action = dark ? "Включить светлую тему" : "Включить тёмную тему";
  return (
    <button className="theme-toggle icon" title={action} aria-label={action}
      onClick={() => setTheme(dark ? "light" : "dark")}>
      {dark ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
    </button>
  );
}

function NetworkStatus() {
  const [offline, setOffline] = useState(!navigator.onLine);
  useEffect(() => {
    const sync = () => setOffline(!navigator.onLine);
    window.addEventListener("offline", sync);
    window.addEventListener("online", sync);
    return () => {
      window.removeEventListener("offline", sync);
      window.removeEventListener("online", sync);
    };
  }, []);
  return offline && !demo ? (
    <div className="service-message" role="status">
      <WifiOff size={17} /> Нет подключения к сети. Обновление данных может быть недоступно.
    </div>
  ) : null;
}

function Help({ admin }: { admin: boolean }) {
  const ref = useRef<HTMLDialogElement>(null);
  return (
    <div className="help">
      <button
        className="link"
        aria-label="Справка"
        title="Справка"
        aria-haspopup="dialog"
        onClick={() => ref.current?.showModal()}
      >
        <CircleHelp aria-hidden="true" />
        <span>Справка</span>
      </button>
      <dialog
        aria-labelledby="help-title"
        ref={ref}
        onClick={(e) => {
          if (e.target === ref.current) ref.current.close();
        }}
      >
        <div>
          <div className="line">
            <h2 id="help-title">Как пользоваться сервисом</h2>
            <button
              className="icon"
              aria-label="Закрыть справку"
              onClick={() => ref.current?.close()}
            >
              <X />
            </button>
          </div>
          <h3>Поиск объектов</h3>
          <p>
            Введите часть названия или значение доступного поля. Можно указать
            несколько слов в любом порядке. На карте нажмите Enter, чтобы открыть первый
            результат. Стрелками вверх и вниз можно выбрать другую запись.
          </p>
          <h3>Слои и фильтры</h3>
          <p>
            Слой – это группа объектов, например дорожные происшествия. Оставьте
            нужные слои и задайте период или выберите значения полей. Поиск и
            фильтры действуют на карту и таблицу.
          </p>
          <h3>Подложки карты</h3>
          <p>
            В правом верхнем углу выберите «Городская» для улиц и домов,
            «Автодороги» для трасс, светофоров и переходов или «Ночная»
            для работы в темноте. Эти схемы области хранятся на сервере.
            Подписи и знаки появляются при приближении, если они есть в
            данных OpenStreetMap. {mapDemo
              ? "При открытии карты автоматически выбираются «Яндекс Карты». Если они недоступны, включается «Городская»."
              : "Выбор сохраняется в браузере."}
          </p>
          <h3>На карте</h3>
          <p>
            Метки ДТП показывают координаты из ведомостей. Число на круге
            показывает, сколько точек рядом. Нажмите на круг, чтобы приблизить
            карту или открыть список. Выберите объект на карте или в списке. В
            карточке точки задайте радиус в метрах, чтобы найти другие точки
            поблизости. Нажмите «Сохранить зону», чтобы круг остался на карте
            после закрытия карточки и перезагрузки. Список сохранённых зон
            находится под фильтрами. Зоны видны, пока объект подходит под
            фильтры.
          </p>
          <p>
            Знак «!» отмечает места концентрации ДТП по ведомости. Красный
            означает действующее место, серый – бывшее. На группе знак сообщает,
            что внутри есть такие записи. Выберите категорию под фильтрами,
            чтобы оставить только эти ДТП.
          </p>
          <h3>Статистика по территориям</h3>
          <p>
            На карте выберите «Территории», затем границы и показатель. Нажмите
            на контур или название в списке, чтобы посмотреть сводку, перейти к
            ДТП или выгрузить Excel. Для смены уровня при приближении включите
            «Автоматически по масштабу».
          </p>
          <p>
            В разделе «Свои территории» можно нарисовать контур или добавить
            GeoJSON. Для анализа вокруг точки задайте радиус в карточке и
            нажмите «Статистика в радиусе». В итог входит и сама точка, если она
            подходит под фильтры.
          </p>
          <p>
            Границы OpenStreetMap справочные. Раздел «Проверить адреса»
            показывает различия между ведомостью и расчётом по координатам.
            Фильтры и цветовая шкала применяются к текущей выборке.
          </p>
          <h3>В таблице</h3>
          <p>
            Для сортировки выберите заголовок столбца или поле над списком.
            Выберите объект, чтобы открыть его на карте. Тема, сортировка списка и число
            строк на странице сохраняются в этом браузере.
          </p>
          {admin && (
            <>
              <h3>Для сотрудников</h3>
              <p>
                В разделе «Управление» можно загрузить файлы и настроить
                карточки. Чтобы скрыть одно ДТП, откройте «Публикация», найдите
                запись, снимите отметку в её строке и нажмите «Сохранить».
                Режим «Как у посетителя» показывает результат на карте и в таблице.
              </p>
            </>
          )}
          <div className="key-list">
            <span>
              <kbd>Ctrl</kbd> + <kbd>K</kbd> или <kbd>/</kbd> Перейти к поиску
            </span>
            <span><kbd>Alt</kbd> + <kbd>1</kbd> Карта · <kbd>Alt</kbd> + <kbd>2</kbd> Таблица</span>
            <span>
              <kbd>Esc</kbd> Закрыть карточку, справку или очистить строку поиска
            </span>
          </div>
        </div>
      </dialog>
    </div>
  );
}

function App() {
  const { admin, dirty, user } = useSession();
  const canManage = user?.role === "admin" || user?.role === "developer";
  const [ready, setReady] = useState(!staffSite);
  const [page, setPage] = useState<Page>("map"),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [reveal, setReveal] = useState(false);
  const [visitorView, setVisitorView] = useState(false);
  const exploring = page === "map" || page === "table";
  // При смене режима заменяем весь набор данных, включая поиск и фильтры.
  const privateData = admin && !(exploring && visitorView);
  const key = ["layers", privateData];
  const data = useQuery({
    queryKey: key,
    queryFn: ({ signal }) => repository.list(privateData, signal, client.getQueryData(key)),
    // У неизменившейся версии остаётся тот же массив, сравнивать десятки тысяч строк не нужно.
    structuralSharing: false,
    networkMode: "always",
    staleTime: privateData ? Infinity : 0,
    refetchOnWindowFocus: !privateData,
    refetchOnReconnect: !privateData && !demo,
    enabled: ready && (!staffSite || admin),
  });
  const refreshFailed = data.isRefetchError && !privateData && data.error instanceof ApiError &&
    (data.error.status === 0 || data.error.status >= 500);
  useEffect(() => {
    // Загружаем движок параллельно с первым запросом данных. При ошибке
    // MapView сам повторит загрузку и при необходимости перейдёт на Leaflet.
    if (page === "map" && data.isLoading)
      void import("maplibre-gl").catch(() => {});
  }, [page, data.isLoading]);
  useEffect(() => {
    if (!staffSite) return;
    let alive = true;
    repository
      .current()
      .then((user) => {
        if (alive) {
          useSession.setState({ admin: !!user, user });
          if (!user) setPage("login");
        }
      })
      .catch((e) => {
        if (alive) {
          setPage("login");
          setError(e.message);
        }
      })
      .finally(() => {
        if (alive) setReady(true);
      });
    return () => {
      alive = false;
    };
  }, []);
  useEffect(() => {
    if (data.error instanceof ApiError && data.error.status === 401) {
      client.clear();
      useSession.setState({ admin: false, user: null, dirty: false });
      setPage("login");
      setError("Сессия завершена. Войдите заново.");
    }
  }, [data.error]);
  useEffect(() => {
    if (demo || !admin) return;
    let timer: ReturnType<typeof setTimeout>;
    let alive = true;
    let lastHeartbeat = Date.now();
    // Отзыв доступа проверяем при возвращении во вкладку и во время работы.
    function verifyAccess() {
      if (document.hidden || Date.now() - lastHeartbeat < 30000) return;
      lastHeartbeat = Date.now();
      void repository
        .current()
        .then((current) => {
          if (
            alive &&
            (!current || current.id !== user?.id || current.role !== user.role)
          ) {
            client.clear();
            useSession.setState({ admin: false, user: null, dirty: false });
            setPage("login");
            setError("Сеанс завершён или права изменены. Войдите заново.");
          }
        })
        .catch(() => {
          // При потере связи повторим проверку после восстановления сети.
          lastHeartbeat = 0;
        });
    }
    function activity() {
      clearTimeout(timer);
      timer = setTimeout(
        () => {
          client.clear();
          useSession.setState({ admin: false, user: null, dirty: false });
          setPage("login");
          setError("Сессия завершена после 30 минут бездействия.");
          void repository.logout().catch(() => {});
        },
        30 * 60 * 1000,
      );
      verifyAccess();
    }
    document.addEventListener("visibilitychange", verifyAccess);
    window.addEventListener("online", verifyAccess);
    activity();
    window.addEventListener("pointerdown", activity);
    window.addEventListener("keydown", activity);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", verifyAccess);
      window.removeEventListener("online", verifyAccess);
      clearTimeout(timer);
      window.removeEventListener("pointerdown", activity);
      window.removeEventListener("keydown", activity);
    };
  }, [admin, user]);
  useEffect(() => {
    document.title = titles[page] + " · Волгоградская область";
    window.scrollTo(0, 0);
  }, [page]);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  function navigate(next: Page) {
    if (staffSite && !admin) {
      if (next === "map") window.location.assign(publicUrl);
      return;
    }
    if (busy || next === page) return;
    if (dirty && !confirm("Выйти без сохранения черновика?")) return;
    useSession.setState({ dirty: false });
    setError("");
    setReveal(false);
    setPage(next);
  }
  async function session(form?: FormData) {
    if (busy || (dirty && !confirm("Выйти без сохранения черновика?"))) return;
    setBusy(true);
    setError("");
    try {
      setVisitorView(false);
      let authenticated: SessionUser | null = null;
      if (form)
        authenticated = await repository.login(
          String(form.get("login")).trim(),
          String(form.get("password")),
        );
      else await repository.logout();
      client.clear();
      useSession.setState({
        admin: !!authenticated,
        dirty: false,
        user: authenticated,
      });
      setPage(
        staffSite
          ? authenticated
            ? "map"
            : "login"
          : authenticated && authenticated.role !== "viewer"
            ? "admin"
            : "map",
      );
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <header className={staffSite ? "site-bar staff-bar" : "site-bar"}>
        <div className="identity">
          <div className="region">
            <img src={emblem} alt="Эмблема МВД России" width="76" height="44" />
            <div className="region-title">
              {staffSite ? "Управление картой ДТП" : (
                <>
                  <span className="public-title">Дорожно-транспортные происшествия</span>
                  <span className="public-title-short">Сведения о ДТП</span>
                </>
              )}
              <span className="region-name">Волгоградская область</span>
            </div>
          </div>
          {demo && (
            <span
              className="training"
              title="Данные и изменения хранятся в этом браузере"
            >
              <span>Локальные данные</span>
              <span>Локально</span>
            </span>
          )}
          <ThemeButton />
          <Help admin={admin} />
          {(demo || admin) && page !== "login" && (
            <button
              className="account"
              title={admin ? "Выйти" : "Вход для сотрудников"}
              disabled={busy}
              onClick={() => (admin ? session() : navigate("login"))}
            >
              {admin ? (
                <LogOut aria-hidden="true" />
              ) : (
                <LogIn aria-hidden="true" />
              )}
              {admin ? (
                "Выйти"
              ) : (
                <span>
                  Вход<span> для сотрудников</span>
                </span>
              )}
            </button>
          )}
        </div>
        {(!staffSite || admin) && (
          <div className="section-bar">
            <nav aria-label="Разделы сайта">
              <button
                aria-pressed={page === "map"}
                onClick={() => navigate("map")}
              >
                <MapIcon aria-hidden="true" />
                Карта
              </button>
              <button
                aria-pressed={page === "table"}
                onClick={() => navigate("table")}
              >
                <Table2 aria-hidden="true" />
                Таблица
              </button>
              {admin && user?.role !== "viewer" && (
                <button
                  aria-pressed={page === "admin"}
                  onClick={() => navigate("admin")}
                >
                  <SlidersHorizontal aria-hidden="true" />
                  Управление
                </button>
              )}
              {!demo && canManage && (
                <button
                  title="Администрирование"
                  aria-pressed={page === "users"}
                  onClick={() => navigate("users")}
                >
                  <UsersRound aria-hidden="true" />
                  <span className="nav-full">Администрирование</span>
                  <span className="nav-short">Доступ</span>
                </button>
              )}
            </nav>
            {admin && exploring && (
              <div className="view-mode">
                <span role="status">
                  {visitorView ? "Только открытые данные" : "Все данные"}
                </span>
                <label className="check">
                  <input
                    type="checkbox"
                    checked={visitorView}
                    onChange={(e) => setVisitorView(e.target.checked)}
                  />
                  Как у посетителя
                </label>
              </div>
            )}
            {!demo && !staffSite && (
              <p className="public-notice">
                <Info aria-hidden="true" />
                {page === "table"
                  ? "Выберите запись, чтобы открыть её на карте"
                  : "Нажмите на круг с числом, чтобы увидеть ДТП в группе"}
              </p>
            )}
          </div>
        )}
      </header>
      <NetworkStatus />
      {error && page !== "login" && <p role="alert">{error}</p>}
      {refreshFailed && exploring && (
        <div className="service-message" role="status">
          Не удалось обновить сведения. Показаны данные на {new Date(data.dataUpdatedAt).toLocaleTimeString("ru-RU")}.
          <button className="link" disabled={data.isFetching} onClick={() => data.refetch()}>
            <RefreshCw /> {data.isFetching ? "Обновляем…" : "Повторить"}
          </button>
        </div>
      )}
      {!ready ? (
        <main className="loading" role="status">
          Проверяем доступ…
        </main>
      ) : page === "login" || (staffSite && !admin) ? (
        <main className="auth">
          <form
            className="box"
            onKeyDown={(e) => {
              if (e.key === "Escape") navigate("map");
            }}
            onSubmit={(e) => {
              e.preventDefault();
              session(new FormData(e.currentTarget));
            }}
          >
            <h1>Вход для сотрудников</h1>
            {demo && (
              <div className="demo-hint">
                <div>
                  Учебный вход – <b>demo</b> / <b>training</b>.
                  <small>Изменения сохраняются в этом браузере.</small>
                </div>
              </div>
            )}
            <label htmlFor="login">Логин</label>
            <input
              id="login"
              name="login"
              aria-label="Логин"
              autoFocus
              autoComplete="username"
              autoCapitalize="none"
              spellCheck={false}
              required
            />
            <label htmlFor="password">Пароль</label>
            <div className="password-field">
              <input
                id="password"
                aria-label="Пароль"
                type={reveal ? "text" : "password"}
                name="password"
                autoComplete="current-password"
                required
              />
              <button
                type="button"
                className="icon"
                aria-label={reveal ? "Скрыть пароль" : "Показать пароль"}
                title={reveal ? "Скрыть пароль" : "Показать пароль"}
                onClick={() => setReveal(!reveal)}
              >
                {reveal ? <EyeOff /> : <Eye />}
              </button>
            </div>
            {error && <div role="alert">{error}</div>}
            <details className="auth-help">
              <summary>Не получается войти?</summary>
              <p>
                Используйте логин сотрудника. Если вы забыли пароль или ещё не
                получили доступ, обратитесь к администратору организации.
              </p>
            </details>
            <Button disabled={busy}>{busy ? "Входим…" : "Войти"}</Button>
            <button
              type="button"
              className="link"
              onClick={() => navigate("map")}
            >
              Вернуться на карту
            </button>
          </form>
        </main>
      ) : page === "users" && user && canManage ? (
        <Suspense fallback={<p role="status">Загружаем сотрудников…</p>}>
          <Users current={user} />
        </Suspense>
      ) : data.isError && !refreshFailed ? (
        <main className="box data-problem">
          <h1>Не удалось загрузить данные</h1>
          <p role="alert">{data.error.message}</p>
          <button className="primary" onClick={() => data.refetch()}><RefreshCw /> Повторить</button>
        </main>
      ) : !data.data ? (
        <main className="loading" role="status">
          Загружаем данные о происшествиях…
        </main>
      ) : admin && page === "admin" ? (
        <Suspense
          fallback={
            <p className="loading" role="status">
              Загружаем панель…
            </p>
          }
        >
          <Admin
            layers={data.data}
            dirty={(dirty) => useSession.setState({ dirty })}
            save={async (layers) => {
              const saved = await repository.save(layers);
              client.setQueryData(key, saved);
              client.removeQueries({ queryKey: ["layers", false] });
            }}
          />
        </Suspense>
      ) : (
        <Explorer
          key={privateData ? user?.id : "public"}
          zoneScope={privateData ? user?.id : undefined}
          layers={data.data}
          table={page === "table"}
          showMap={() => navigate("map")}
          showTable={() => navigate("table")}
        />
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={client}>
    <App />
  </QueryClientProvider>,
);
