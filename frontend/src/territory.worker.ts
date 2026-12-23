import url from './atlas.bin?url'
import type { Atlas, Level, XY } from './territory'
import { booleanPointInPolygon } from '@turf/boolean-point-in-polygon'
type Membership = Partial<Record<Level, number>> & { campuses?: number[] }
self.onmessage = async ({ data: points }: { data: (XY | null)[] }) => {
  try {
    const r = await fetch(url)
    if (!r.ok || !r.body) throw Error()
    const atlas: Atlas = await new Response(
      r.body.pipeThrough(new DecompressionStream('gzip')),
    ).json()
    // 0.1° cells only reduce the candidate list. Test the original rings, including holes.
    const grid = new Map<number, number[]>()
    const cell = (n: number) => Math.floor(n * 10)
    atlas.areas.forEach(({ bbox: [x, y, x2, y2] }, index) => {
      for (let i = cell(x); i <= cell(x2); i++)
        for (let j = cell(y); j <= cell(y2); j++) {
          const key = i * 2000 + j
          if (!grid.has(key)) grid.set(key, [])
          grid.get(key)!.push(index)
        }
    })
    const cache = new Map<string, Membership>()
    const hits = points.map((p) => {
      if (!p) return {}
      const key = p.join(',')
      if (cache.has(key)) return cache.get(key)
      const result: Membership = {}
      for (const i of grid.get(cell(p[0]) * 2000 + cell(p[1])) || []) {
        const a = atlas.areas[i]
        if (
          booleanPointInPolygon(p, {
            type: 'Feature',
            bbox: a.bbox,
            properties: {},
            geometry: a.geometry,
          })
        ) {
          if (a.level === 'education') (result.campuses ??= []).push(i)
          else result[a.level] = result[a.level] === undefined ? i : -1
        }
      }
      cache.set(key, result)
      return result
    })
    self.postMessage({ atlas, hits })
  } catch {
    self.postMessage(null)
  }
}
