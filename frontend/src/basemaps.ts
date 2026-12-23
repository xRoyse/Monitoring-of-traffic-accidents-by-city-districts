import { useEffect, useState } from 'react'
import { isRegional } from './regionalMap'

const yandex = { id: 7, name: 'yandex', title: 'Яндекс Карты', maxZoom: 20 } as const
export const providers = [yandex] as const
export const mapDemo = import.meta.env.VITE_MAP_DEMO === 'true' && import.meta.env.VITE_LOCAL_DEMO !== 'true'
export type Provider = (typeof providers)[number]
export const externalBase = (id: number) => providers.find(item => item.id === id)
export const onlineTiles = (item: Provider) =>
  window.location.origin + '/api/public/basemaps/' + item.name + '/{z}/{x}/{y}.png'

export class TileFailure extends Error {
  constructor(readonly url: string) {
    super('Фрагмент карты недоступен')
  }
}

/** Повторяем только конкретный тайл. Разносим повторы во времени, чтобы
 * после 429 соседние тайлы не создавали новую очередь в одну секунду.
 * Смена масштаба отменяет устаревшие запросы и не считается отказом карты. */
export async function loadOnlineTile(url: string, signal: AbortSignal, probe = false) {
  const delays = probe ? [0] : [0, 1100, 2200]
  for (const delay of delays) {
    if (delay) await new Promise(resolve => setTimeout(resolve, delay + Math.random() * 400))
    signal.throwIfAborted()
    try {
      const response = await fetch(url, {
        credentials: 'omit',
        signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
      })
      if (response.ok) return await createImageBitmap(await response.blob())
      if (response.status < 500 && response.status !== 429) break
    } catch {
      signal.throwIfAborted()
    }
  }
  throw new TileFailure(url)
}

/** Обрабатываем только XYZ собственной подложки, без внешних адресов. */
export const onlineProtocol: import('maplibre-gl').AddProtocolAction = async ({ url }, controller) => {
  const match = /^cit-online:\/\/yandex\/(\d+\/\d+\/\d+\.png)$/.exec(url)
  if (!match) throw Error('Некорректный адрес тайла')
  const path = '/api/public/basemaps/yandex/' + match[1]
  return { data: await loadOnlineTile(path, controller.signal) }
}

/** Пока доступ не подтверждён сервером, даже ранее выбранная внешняя карта
 * не инициирует запросы к поставщику. Хранилище раздельное для двух поддоменов. */
export function useBasemap() {
  const [sources, setAvailable] = useState<Provider[] | null>(null)
  const available = sources ?? []
  useEffect(() => {
    if (import.meta.env.VITE_LOCAL_DEMO === 'true') return
    const controller = new AbortController()
    const { signal } = controller
    let retry: number | undefined
    // Отказ запроса при запуске не означает, что Яндекс отключён в настройках.
    // Явный пустой список, напротив, является окончательным ответом сервера.
    async function discover() {
      try {
        const response = await fetch('/api/public/map-sources', {
          signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
          credentials: 'omit', cache: 'no-store',
        })
        if (!response.ok) throw Error('Список подложек недоступен')
        const names: unknown = await response.json()
        if (!Array.isArray(names)) throw Error('Не удалось прочитать список подложек')
        if (!signal.aborted) setAvailable(providers.filter(item => names.includes(item.name)))
      } catch {
        if (signal.aborted) return
        setAvailable([])
        retry = window.setTimeout(discover, 10000)
      }
    }
    void discover()
    return () => {
      controller.abort()
      window.clearTimeout(retry)
    }
  }, [])
  const [choice, changeBase] = useState(() => {
    if (mapDemo) return yandex.id
    try {
      const value = localStorage.getItem('cit:basemap')
      const id = Number(value)
      if (value !== null && (externalBase(id) || isRegional(id) || [0, 1, 2].includes(id))) return id
      if (import.meta.env.VITE_TILE_PROXY === 'true' &&
          (id === 3 || localStorage.getItem('cit:local-map') === 'true')) return 3
    } catch {
      // При недоступном хранилище начинаем с локальной карты.
    }
    return 4
  })
  function setBase(index: number) {
    changeBase(index)
    if (mapDemo) return
    try {
      localStorage.setItem('cit:basemap', String(index))
      localStorage.removeItem('cit:local-map')
    } catch {
      // Выбор подложки работает и без постоянного хранилища.
    }
  }
  // Пока проверяем доступ, не загружаем вторую подложку под Яндексом.
  const fallback = mapDemo && sources === null ? 2 : 4
  const base = externalBase(choice) && !available.some(item => item.id === choice) ? fallback : choice
  return { base, setBase, available }
}
