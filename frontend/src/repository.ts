import { publicView, type Layer } from "./model";

const url = import.meta.env.VITE_API_URL || "/api";
export const demo = import.meta.env.VITE_LOCAL_DEMO === "true";
export type SessionUser = {
  id: string;
  login: string;
  role: "admin" | "developer" | "editor" | "viewer";
  active: boolean;
};
export type Overview = {
  revision: number;
  layers: {
    name: string;
    published: boolean;
    total: number;
    visible: number;
  }[];
};
export type AuditEvent = {
  id: number;
  action: string;
  user_id: string | null;
  created: string;
  detail: {
    actor?: string;
    login?: string;
    target?: string;
    active?: boolean;
    role?: SessionUser["role"];
    objects?: number;
    revision?: number;
    credentials_changed?: boolean;
  };
};
let revision: string | null = null;
// Сопоставляем ETag только с конкретным открытым набором в памяти. После
// очистки кеша приложения новый запрос всегда должен получить полные данные.
const tags = new WeakMap<Layer[], string>();
export class ApiError extends Error {
  constructor(
    message: string,
    public status: number,
  ) {
    super(message);
  }
}

export async function apiRequest(
  path: string, method = "GET", data?: unknown,
  options: { tag?: string; signal?: AbortSignal } = {},
) {
  const multipart = data instanceof FormData;
  const headers: Record<string, string> = { "X-Requested-With": "CIT" };
  if (data !== undefined && !multipart)
    headers["Content-Type"] = "application/json";
  if (path === "/admin/layers" && method === "PUT" && revision)
    headers["If-Match"] = revision;
  if (options.tag) headers["If-None-Match"] = options.tag;
  const timeout = AbortSignal.timeout(method === "GET" ? 30000 : 120000);
  let response: Response;
  try {
    response = await fetch(url + path, {
      method,
      signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
      credentials: "include",
      headers,
      body:
        data === undefined ? undefined : multipart ? data : JSON.stringify(data),
    });
  } catch (error) {
    if (options.signal?.aborted) throw error;
    const reason = timeout.aborted
      ? "Сервер не ответил вовремя."
      : "Нет связи с сервером. Проверьте подключение.";
    throw new ApiError(reason + (method === "GET" || path.endsWith("/preview")
      ? "" : " Результат операции неизвестен. Проверьте его перед повтором."), 0);
  }
  if (response.status === 304 && options.tag) return response;
  if (!response.ok) {
    const error = await response.json().catch(() => null);
    const detail =
      typeof error?.detail === "string"
        ? error.detail
        : response.status >= 500
          ? "Сервер временно недоступен. Повторите попытку позже."
          : "Запрос отклонён. Код ошибки " + response.status + ".";
    const fields = Array.isArray(error?.errors) && error.errors
      .slice(0, 3)
      .filter((e: unknown) => e && typeof e === "object")
      .map((e: { path: string; message: string }) => e.path + ": " + e.message)
      .join("; ");
    throw new ApiError(
      fields ? detail + ". " + fields : detail,
      response.status,
    );
  }
  return response;
}

function validLayer(layer: Layer) {
  return typeof layer?.id === "string" && Array.isArray(layer.fields) &&
    Array.isArray(layer.body) && Array.isArray(layer.hidden) && Array.isArray(layer.rows) &&
    layer.rows.every(row => typeof row?.id === "string" && row.properties &&
      Array.isArray(row.geometry?.coordinates));
}

export async function request(path: string, method = "GET", data?: unknown, signal?: AbortSignal, previous?: Layer[]) {
  const tag = previous && tags.get(previous);
  const response = await apiRequest(path, method, data, { signal, tag });
  if (response.status === 304) return previous;
  if (response.status === 204 && method === "DELETE") return null;
  const preview = path === "/admin/imports/preview";
  let result;
  try {
    result = await response.json();
    if (path.endsWith("/layers") && !(Array.isArray(result) && result.every(validLayer)))
      throw new Error("Invalid layers");
    if (preview && !(Array.isArray(result?.errors) && validLayer(result.layer)))
      throw new Error("Invalid preview");
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError(method === "GET" || preview
      ? "Не удалось прочитать ответ сервера. Повторите загрузку."
      : "Ответ сервера не получен полностью. Проверьте результат перед повтором.", 0);
  }
  // Версия редактора обновляется только после успешного чтения всего ответа.
  const etag = response.headers.get("ETag");
  if (path === "/admin/layers") revision = etag;
  if (path === "/public/layers" && etag) tags.set(result, etag);
  return result;
}

async function local(write?: Layer[]) {
  if (import.meta.env.VITE_LOCAL_DEMO === "true")
    return (await import("./local-repository")).local(write);
  throw Error("Локальный режим не включён");
}

export const repository = {
  async current(): Promise<SessionUser | null> {
    if (demo) return null;
    try {
      return await request("/session");
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) return null;
      throw e;
    }
  },
  async login(login: string, password: string): Promise<SessionUser> {
    if (!demo) return request("/session", "POST", { login, password });
    if (login !== "demo" || password !== "training")
      throw Error("Неверный логин или пароль");
    return { id: "demo", login, role: "admin", active: true };
  },
  async logout() {
    if (!demo) await request("/session", "DELETE");
    revision = null;
  },
  async list(admin: boolean, signal?: AbortSignal, previous?: Layer[]): Promise<Layer[]> {
    if (!demo) return request(admin ? "/admin/layers" : "/public/layers", "GET",
      undefined, signal, admin ? undefined : previous);
    const layers = await local();
    return admin ? layers : publicView(layers);
  },
  async save(layers: Layer[]): Promise<Layer[]> {
    return demo ? local(layers) : request("/admin/layers", "PUT", layers);
  },
  overview(): Promise<Overview> {
    return request("/admin/overview");
  },
  audit(before?: number): Promise<AuditEvent[]> {
    return request(
      "/admin/audit?limit=50" + (before ? "&before=" + before : ""),
    );
  },
  removeUser(id: string): Promise<void> {
    return request("/admin/users/" + encodeURIComponent(id), "DELETE");
  },
  users(): Promise<SessionUser[]> {
    return request("/admin/users");
  },
  createUser(
    login: string,
    password: string,
    role: SessionUser["role"],
  ): Promise<SessionUser> {
    return request("/admin/users", "POST", { login, password, role });
  },
  updateUser(
    id: string,
    patch: Partial<Pick<SessionUser, "role" | "active">> & {
      password?: string;
    },
  ): Promise<SessionUser> {
    return request("/admin/users/" + id, "PATCH", patch);
  },
};
