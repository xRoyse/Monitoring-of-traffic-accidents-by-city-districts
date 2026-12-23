import { useEffect, useState } from 'react'

/** В браузере сохраняем только настройки интерфейса из разрешённого списка.
 * Поиск и данные объектов сюда не попадают. Без хранилища выбор живёт до перезагрузки. */
export function usePreference<T extends string>(key: string, values: readonly T[], fallback: T) {
  const name = 'cit:ui:' + key
  const [value, setValue] = useState<T>(() => {
    try {
      const saved = localStorage.getItem(name)
      return values.find(item => item === saved) ?? fallback
    } catch {
      return fallback
    }
  })
  useEffect(() => {
    try {
      localStorage.setItem(name, value)
    } catch {
      // Приватный режим может запрещать запись даже при доступном чтении.
    }
  }, [name, value])
  return [value, setValue] as const
}
