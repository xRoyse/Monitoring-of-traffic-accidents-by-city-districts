import { useEffect, useMemo, useRef, useState } from 'react'
import { circle } from '@turf/circle'
import { ChevronRight, Layers, Minus, Plus, Scan, X } from 'lucide-react'
import Supercluster, { type PointFeature } from 'supercluster'
import { concentration, format, label, type Entry, type Concentration } from './model'
import type { BBox, FeatureCollection, Point, Polygon } from 'geojson'
import 'maplibre-gl/dist/maplibre-gl.css'
import 'leaflet/dist/leaflet.css'
import './map-controls.css'
import yandexLogo from './yandex-ru.png?url'
import { externalBase, loadOnlineTile, mapDemo, onlineProtocol, onlineTiles, TileFailure, type Provider } from './basemaps'
import {
  isRegional, regional, regionProtocol, regionTiles, renderRegion, type RegionalId,
} from './regionalMap'

const hasOverview = import.meta.env.VITE_TILE_PROXY === 'true'
const showOverview = (base: number) => base < 2 || base === 3
const overviewUrl = window.location.origin + '/overview/{z}/{x}/{y}.webp'
// Leaflet считает масштаб по тайлам 256 px, MapLibre – по 512 px.
// Ниже последнего обзорного уровня в локальном режиме нет подложки.
const overviewMin = 4
const extent: [number, number, number, number] = [41.1, 47.4, 47.5, 51.3]
// В Docker оба движка используют один кеш. MapLibre нужен абсолютный URL.
const tileOrigin = import.meta.env.VITE_TILE_PROXY === 'true'
  ? window.location.origin + '/tiles'
  : 'https://tile.openstreetmap.org'
const osm = tileOrigin + '/{z}/{x}/{y}.png'
const credit =
  '© <a href="https://www.openstreetmap.org/copyright">участники OpenStreetMap</a>'
import type { AreaMap, Shape } from './territory'
type Props = {
  savedZones: { entry: Entry; center: Point; radius: number; color: string }[]
  atlas?: AreaMap
  available: Provider[]
  base: number
  setBase: (n: number) => void
  items: Entry[]
  selected?: Entry
  choose: (id: string) => void
  radius: number
  color: string
}
type XY = [number, number]
type Risk = { current: number; former: number }
type Pin = {
  risk?: Concentration
  id: string
  color: string
  title: string
  category: string
  detail: string
  cluster?: false
}
type Spot = PointFeature<Pin>
type Areas = FeatureCollection<Shape>
type Insets = { left: number; top: number; right: number; bottom: number }
type Controller = {
  project: (xy: XY) => XY
  draw: (data: Areas) => void
  focus: (points: number[][], padding: Insets) => void
  zoom: (change: number, position?: XY, anchor?: XY) => void
  viewport: () => { zoom: number; bounds: BBox }
  mark: (p: XY, button: HTMLButtonElement, active: boolean) => () => void
  watch: (fn: () => void) => () => void
  setBase: (index: number) => void
  resize: () => void
  dispose: () => void
}
const xy = (p: number[]): XY => [p[0], p[1]]
const reduced = () =>
  window.matchMedia('(prefers-reduced-motion: reduce)').matches
const points = (e: Entry) =>
  e.row.geometry.type === 'Point'
    ? [e.row.geometry.coordinates]
    : e.row.geometry.coordinates[0]

// Keep the area of interest inside the visible part of the map, including on small screens.
function insets(host: HTMLElement, active: boolean): Insets {
  const w = host.clientWidth,
    h = host.clientHeight
  const card = active
    ? host.parentElement?.querySelector<HTMLElement>('.floating')
    : null
  const gap = Math.min(48, Math.floor(w / 9), Math.floor(h / 9))
  const padding = {
    left: gap,
    top: Math.min(88, Math.floor(h / 3)),
    right: Math.min(68, Math.floor(w / 5)),
    bottom: Math.min(48, Math.floor(h / 4)),
  }
  if (card) {
    if (h < 210) padding.top = 4
    if (w < 740)
      padding.bottom = Math.min(h * 0.55, card.offsetHeight + 36 + gap)
    else padding.right = Math.min(w * 0.55, card.offsetWidth + 22 + gap)
  }
  return padding
}

async function webGLMap(
  el: HTMLDivElement,
  choose: (id: string, p?: XY) => void,
  fail: (id: number, error?: unknown) => void,
  initialBase: number,
  describe: (title: string) => void,
): Promise<Controller> {
  const { Map, Marker, LngLatBounds, ScaleControl, addProtocol } =
    await import('maplibre-gl')
  addProtocol('cit-region', regionProtocol)
  addProtocol('cit-online', onlineProtocol)
  const map = new Map({
    container: el,
    attributionControl: mapDemo ? false : { compact: false },
    trackResize: false,
    center: [44.52, 48.71],
    zoom: 6,
    maxZoom: 19,
    pitch: 0,
    maxPitch: 0,
    bearing: 0,
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
    locale: {
      'Map.Title': 'Интерактивная карта',
      'AttributionControl.ToggleAttribution': 'Источники карты',
      'ScaleControl.Meters': 'м',
      'ScaleControl.Kilometers': 'км',
    },
    style: {
      version: 8,
      sources: {
        ...(hasOverview ? {
          overview: {
            type: 'raster' as const, tiles: [overviewUrl], tileSize: 256,
            bounds: extent, minzoom: overviewMin, maxzoom: 12, attribution: credit,
          },
        } : {}),
        region: {
          type: 'raster',
          tiles: [regionTiles(isRegional(initialBase) ? initialBase : 4)],
          bounds: extent,
          tileSize: 512,
          minzoom: 3,
          maxzoom: 19,
          attribution: credit,
        },
        base: {
          type: 'raster',
          tiles: [osm],
          tileSize: 256,
          maxzoom: 19,
          attribution: credit,
        },
      },
      // Локальные тайлы остаются под уличной картой при медленной сети.
      layers: [
        ...(hasOverview ? [{
          id: 'overview', type: 'raster' as const, source: 'overview',
          paint: { 'raster-fade-duration': 0 },
          layout: { visibility: showOverview(initialBase) ? 'visible' as const : 'none' as const },
        }] : []),
        { id: 'region', type: 'raster', source: 'region',
          paint: { 'raster-fade-duration': 120 },
          layout: { visibility: isRegional(initialBase) ? 'visible' : 'none' } },
        { id: 'base', type: 'raster', source: 'base',
          layout: { visibility: initialBase >= 2 ? 'none' : 'visible' } },
      ],
    },
  })
  map.keyboard.disableRotation()
  map.touchZoomRotate.disableRotation()
  map.addControl(
    new ScaleControl({ maxWidth: 92, unit: 'metric' }),
    'bottom-left',
  )
  map.on('error', event => {
    // Ошибка тайла предыдущей карты не должна выключать только что выбранную.
    const source = 'sourceId' in event ? event.sourceId : undefined
    const active = externalBase(baseIndex)?.name ?? (isRegional(baseIndex) ? 'region' : 'base')
    if (source === active && event.error.name !== 'AbortError') fail(baseIndex, event.error)
  })
  let data: Areas = { type: 'FeatureCollection', features: [] }
  let ready = false
  let baseIndex = initialBase
  let regionalId = isRegional(initialBase) ? initialBase : 4
  let online: Provider | undefined
  function applyBase() {
    map.setMinZoom(baseIndex >= 3 ? overviewMin - 1 : 0)
    if (isRegional(baseIndex) && baseIndex !== regionalId) {
      map.getSource<import('maplibre-gl').RasterTileSource>('region')?.setTiles([regionTiles(baseIndex)])
      regionalId = baseIndex
    }
    map.setLayoutProperty('region', 'visibility', isRegional(baseIndex) ? 'visible' : 'none')
    if (hasOverview) map.setLayoutProperty('overview', 'visibility', showOverview(baseIndex) ? 'visible' : 'none')
    map.setLayoutProperty('base', 'visibility', baseIndex >= 2 ? 'none' : 'visible')
    map.setPaintProperty('base', 'raster-saturation', baseIndex ? -0.7 : -0.15)
    map.setPaintProperty('base', 'raster-brightness-min', baseIndex ? 0.26 : 0)

    // Удаляем источник при смене поставщика. Объекты и зоны остаются поверх тайлов.
    const next = externalBase(baseIndex)
    if (next === online) return
    if (online) {
      map.removeLayer(online.name)
      map.removeSource(online.name)
    }
    online = next
    if (online) {
      map.addSource(online.name, {
        type: 'raster', tiles: ['cit-online://' + online.name + '/{z}/{x}/{y}.png'], tileSize: 256,
        minzoom: overviewMin, maxzoom: online.maxZoom,
      })
      map.addLayer({
        id: online.name, type: 'raster', source: online.name,
        paint: { 'raster-fade-duration': 0 },
      }, map.getLayer('areas') ? 'areas' : undefined)
    }
  }
  map.on('style.load', () => {
    ready = true
    applyBase()
    map.addSource('objects', { type: 'geojson', data })
    map.addLayer({
      id: 'areas',
      type: 'fill',
      source: 'objects',
      paint: {
        'fill-color': ['get', 'color'],
        'fill-opacity': [
          'case',
          ['has', 'territory'],
          ['case', ['==', ['get', 'active'], true], 0.74, 0.54],
          ['==', ['get', 'active'], true],
          0.25,
          0.13,
        ],
      },
    })
    map.addLayer({
      id: 'lines',
      type: 'line',
      source: 'objects',
      paint: {
        'line-color': ['coalesce', ['get', 'stroke'], ['get', 'color']],
        'line-width': [
          'case',
          ['==', ['get', 'active'], true],
          3,
          ['has', 'territory'],
          1.2,
          2,
        ],
      },
    })
  })
  function hit(pt: Parameters<typeof map.queryRenderedFeatures>[0]) {
    if (map.getLayer('areas'))
      return map
        .queryRenderedFeatures(pt, { layers: ['areas'] })
        .find((f) => f.properties.id)?.properties
  }
  map.on('mousemove', (e) => {
    if (
      (e.originalEvent.target as Element)?.closest('.geo-point, .geo-cluster')
    )
      return
    const p = hit(e.point)
    map.getCanvas().style.cursor = p ? 'pointer' : ''
    describe(p?.title || '')
  })
  map.on('mouseout', () => describe(''))
  map.on('click', (e) => {
    describe('')
    choose(hit(e.point)?.id || '', [e.lngLat.lng, e.lngLat.lat])
  })
  return {
    project: (p) => {
      const q = map.project(p)
      return [q.x, q.y]
    },
    draw: (d) => {
      data = d
      map.getSource<import('maplibre-gl').GeoJSONSource>('objects')?.setData(d)
      describe('')
    },
    focus: (pts, padding) => {
      if (pts.length)
        map.fitBounds(
          pts.reduce((b, p) => b.extend(xy(p)), new LngLatBounds()),
          {
            padding,
            maxZoom: 16,
            duration: reduced() ? 0 : 350,
            pitch: 0,
            bearing: 0,
          },
        )
    },
    zoom: (delta, center, anchor) =>
      map.easeTo({
        ...(anchor
          ? { around: anchor }
          : { center: center ?? map.getCenter() }),
        zoom: map.getZoom() + delta,
        duration: reduced() ? 0 : 260,
      }),
    mark(p, button) {
      const marker = new Marker({ element: button }).setLngLat(p).addTo(map)
      return () => marker.remove()
    },
    watch(fn) {
      map.on('moveend', fn)
      return () => map.off('moveend', fn)
    },
    viewport() {
      const b = map.getBounds()
      return {
        zoom: map.getZoom(),
        bounds: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()],
      }
    },
    setBase(index) {
      baseIndex = index
      if (ready) applyBase()
    },
    resize: () => map.resize(),
    dispose: () => map.remove(),
  }
}

// One shared zoom convention for both engines. Leaflet tiles are 256px vs 512px in MapLibre.
async function leafletMap(
  el: HTMLDivElement,
  choose: (id: string, p?: XY) => void,
  fail: (id: number, error?: unknown) => void,
  initialBase: number,
  describe: (title: string) => void,
): Promise<Controller> {
  const L = await import('leaflet')
  const map = L.map(el, {
    trackResize: false,
    preferCanvas: true,
    zoomControl: false,
    attributionControl: !mapDemo,
    zoomAnimation: !reduced(),
    fadeAnimation: !reduced(),
    maxZoom: 20,
  }).setView([48.71, 44.52], 7)
  L.control.scale({ imperial: false, maxWidth: 92 }).addTo(map)
  if (!mapDemo) map.attributionControl.setPrefix(false)
  const overview = hasOverview ? L.tileLayer(overviewUrl, {
    bounds: [[extent[1], extent[0]], [extent[3], extent[2]]],
    minZoom: overviewMin, maxNativeZoom: 12, maxZoom: 20, zIndex: 1, attribution: credit,
  }) : null
  let activeBase = initialBase
  const background = L.tileLayer(osm, {
    zIndex: 2,
    attribution: credit,
    referrerPolicy: 'strict-origin-when-cross-origin',
    maxNativeZoom: 19,
    maxZoom: 20,
  })
    .on('tileerror', () => { if (activeBase < 2) fail(activeBase) })
  // У тайла 512 px номер уровня на единицу меньше, чем у карты Leaflet (256 px).
  class RegionLayer extends L.GridLayer {
    constructor(private readonly styleId: RegionalId) {
      super({
        tileSize: 512, minZoom: 4, maxZoom: 20, zIndex: 2, attribution: credit,
        bounds: [[extent[1], extent[0]], [extent[3], extent[2]]],
      })
    }
    protected createTile({ x, y, z }: import('leaflet').Coords, done: import('leaflet').DoneCallback) {
      const canvas = document.createElement('canvas')
      renderRegion(canvas, { x, y, z: z - 1 }, this.styleId).then(
        () => done(undefined, canvas),
        error => done(error, canvas),
      )
      return canvas
    }
  }
  let region: RegionLayer | undefined
  // Отменяем запросы при выгрузке ячеек так же, как в протоколе MapLibre.
  class OnlineLayer extends L.GridLayer {
    private requests = new WeakMap<HTMLElement, AbortController>()

    constructor(private readonly provider: Provider) {
      super({
        minZoom: overviewMin, maxNativeZoom: provider.maxZoom, maxZoom: 20,
        zIndex: 2, updateWhenIdle: true, keepBuffer: 0,
      })
      this.on('tileunload', event => this.requests.get(event.tile)?.abort())
    }

    protected createTile({ x, y, z }: import('leaflet').Coords, done: import('leaflet').DoneCallback) {
      const canvas = document.createElement('canvas')
      canvas.width = canvas.height = 256
      const request = new AbortController()
      this.requests.set(canvas, request)
      const url = L.Util.template(onlineTiles(this.provider), { x, y, z })
      loadOnlineTile(url, request.signal).then(bitmap => {
        if (!request.signal.aborted) canvas.getContext('2d')?.drawImage(bitmap, 0, 0)
        bitmap.close()
        if (!request.signal.aborted) done(undefined, canvas)
      }, error => {
        if (!request.signal.aborted) done(error, canvas)
      })
      return canvas
    }
  }
  let online: OnlineLayer | undefined
  function showBase(index: number) {
    activeBase = index
    map.setMinZoom(index >= 3 ? overviewMin : 1)
    region?.remove()
    online?.remove()
    const provider = externalBase(index)
    if (provider) {
      online = new OnlineLayer(provider).on('tileerror', event => fail(index, event.error)).addTo(map)
    } else if (isRegional(index)) {
      region = new RegionLayer(index).on('tileerror', () => fail(index)).addTo(map)
    }
    if (!showOverview(index)) overview?.remove()
    else overview?.addTo(map)
    if (index >= 2) background.remove()
    else background.addTo(map)
    el.classList.toggle('geo-muted', index === 1)
  }
  showBase(initialBase)
  map.on('click', (e) => choose('', [e.latlng.lng, e.latlng.lat]))
  const group = L.layerGroup().addTo(map)
  return {
    project: (p) => {
      const q = map.latLngToContainerPoint([p[1], p[0]])
      return [q.x, q.y]
    },
    draw: (d) => {
      describe('')
      group.clearLayers()
      L.geoJSON(d, {
        style: (f) => ({
          color: f?.properties?.stroke ?? f?.properties?.color,
          fillColor: f?.properties?.color,
          weight: f?.properties?.active
            ? 3
            : f?.properties?.territory
              ? 1.2
              : 2,
          fillOpacity: f?.properties?.territory
            ? f.properties.active
              ? 0.74
              : 0.54
            : f?.properties?.active
              ? 0.25
              : 0.13,
          interactive: !!f?.properties?.id,
          bubblingMouseEvents: false,
        }),
        onEachFeature: (f, l) => {
          if (!f.properties.id) return
          l.on('mouseover', () => describe(f.properties.title))
            .on('mouseout', () => describe(''))
            .on('click', (e) =>
              choose(f.properties.id, [e.latlng.lng, e.latlng.lat]),
            )
        },
      }).addTo(group)
    },
    focus: (pts, pad) => {
      if (pts.length)
        map.fitBounds(
          pts.map((p) => [p[1], p[0]] as [number, number]),
          {
            paddingTopLeft: [pad.left, pad.top],
            paddingBottomRight: [pad.right, pad.bottom],
            maxZoom: 17,
            animate: false,
          },
        )
    },
    zoom: (delta, center, anchor) => {
      if (anchor) {
        map.setZoomAround(
          L.latLng(anchor[1], anchor[0]),
          map.getZoom() + delta,
          { animate: !reduced() },
        )
      } else
        map.setView(
          center ? [center[1], center[0]] : map.getCenter(),
          map.getZoom() + delta,
          { animate: !reduced() },
        )
    },
    mark(p, button, active) {
      const size = button.classList.contains('geo-point') ? 30 : 42
      const icon = L.divIcon({
        html: button,
        className: 'geo-leaflet',
        iconSize: [size, size],
      })
      const marker = L.marker([p[1], p[0]], {
        icon,
        keyboard: false,
        zIndexOffset: active ? 5000 : 0,
      }).addTo(map)
      return () => marker.remove()
    },
    watch(fn) {
      map.on('moveend', fn)
      return () => map.off('moveend', fn)
    },
    viewport() {
      const b = map.getBounds()
      return {
        zoom: map.getZoom() - 1,
        bounds: [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()],
      }
    },
    setBase: showBase,
    resize: () => map.invalidateSize({ animate: false }),
    dispose: () => map.remove(),
  }
}

function markerButton(
  title: string,
  action: () => void,
  count?: number,
  color?: string,
  active = false,
  risk?: Risk,
) {
  const button = document.createElement('button')
  button.type = 'button'
  button.className = count ? 'geo-cluster' : 'geo-point'
  if (risk?.current || risk?.former) {
    button.dataset.risk = risk.current && risk.former ? 'both' : risk.current ? 'current' : 'former'
    if (risk.current) title += ' · Места концентрации ДТП: ' + risk.current
    if (risk.former) title += ' · Бывшие места концентрации: ' + risk.former
  }
  button.setAttribute('aria-label', title)
  if (count) {
    button.textContent = count.toLocaleString('ru-RU')
    button.dataset.count =
      count > 999 ? 'large' : count > 99 ? 'medium' : 'small'
  } else {
    button.classList.toggle('is-selected', active)
    button.style.setProperty('--pin', color || '#155bb8')
  }
  button.onmousedown = (e) => e.stopPropagation()
  button.ondblclick = (e) => e.stopPropagation()
  button.onclick = (e) => {
    e.stopPropagation()
    action()
  }
  return button
}

/** Локальную схему можно подписать на пять секунд с повторным открытием.
 * Для стандартных онлайн-тайлов OSM ссылка должна оставаться видимой. */
function MapCredit({ local }: { local: boolean }) {
  const [expanded, setExpanded] = useState(true)
  const timer = useRef<number | undefined>(undefined)
  useEffect(() => {
    if (!local) return
    timer.current = window.setTimeout(() => setExpanded(false), 5000)
    return () => window.clearTimeout(timer.current)
  }, [local])
  return (
    <div className="map-credit" onFocus={() => window.clearTimeout(timer.current)}>
      {(!local || expanded) && (
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">© OpenStreetMap</a>
      )}
      {local && (
        <button type="button" aria-label="Источник карты" aria-expanded={expanded}
          onClick={() => {
            window.clearTimeout(timer.current)
            setExpanded(value => !value)
          }}>ⓘ</button>
      )}
    </div>
  )
}

export default function MapView({
  savedZones,
  atlas,
  available,
  base,
  setBase,
  items,
  selected,
  choose,
  radius,
  color,
}: Props) {
  const node = useRef<HTMLDivElement>(null)
  const initialBase = useRef(base)

  const [ctrl, setCtrl] = useState<Controller>()
  const [delayed, setDelayed] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [outage, setOutage] = useState('')
  const failures = useRef(new Map<string, number>())
  const confirmation = useRef<AbortController | null>(null)
  const [hint, setHint] = useState('')
  const [overlap, setOverlap] = useState<Spot[]>([])
  const positions = useMemo(() => new Set(
    overlap.map(spot => spot.geometry.coordinates.join(','))
  ).size, [overlap])
  const [limit, setLimit] = useState(10)
  const [zoom, setZoom] = useState(12)
  const analytics = useRef(atlas)
  analytics.current = atlas
  const ref = useRef(choose)
  ref.current = choose
  const lastArea = useRef<AreaMap['focus']>(undefined)
  const lastFit = useRef<{ ctrl: Controller; items: Entry[] } | null>(null)
  const anchor =
    selected?.row.geometry.type === 'Point'
      ? xy(selected.row.geometry.coordinates)
      : undefined
  const zone = useMemo(
    () =>
      selected?.row.geometry.type === 'Point' && radius
        ? circle(selected.row.geometry, radius, { units: 'meters' })
        : null,
    [selected, radius],
  )
  const layer = useMemo(() => {
    const pins: Spot[] = []
    const polygons: Areas['features'] = []
    let active: Spot | undefined
    for (const e of items) {
      const geometry = e.row.geometry
      const props = { id: e.row.id, title: label(e), color: e.layer.color }
      if (geometry.type === 'Polygon') {
        polygons.push({
          type: 'Feature',
          geometry,
          properties: { ...props, active: e.row.id === selected?.row.id },
        })
      } else {
        const p: Spot = {
          type: 'Feature',
          geometry,
          properties: {
            ...props,
            risk: concentration(e.row),
            category: e.layer.name,
            detail: [
              (e.row.properties.Дата || e.row.properties.date) &&
                format(e.row.properties.Дата || e.row.properties.date),
              e.row.properties.Время,
              e.row.source && 'строка ' + e.row.source.line,
            ]
              .filter(Boolean)
              .join(' · '),
          },
        }
        if (e.row.id === selected?.row.id) active = p
        else pins.push(p)
      }
    }
    const index = new Supercluster<Pin, Risk>({
      // Сводим только отметки из ведомостей, не выводим опасность из плотности точек.
      map: ({ risk }) => ({ current: Number(risk === 'current'), former: Number(risk === 'former') }),
      reduce: (all, next) => {
        all.current += next.current
        all.former += next.former
      },
      radius: pins.length >= 20 ? 46 : 20,
      maxZoom: 19,
    }).load(pins)
    return { index, polygons, active }
  }, [items, selected])

  useEffect(() => {
    let closed = false
    let engine: Controller | undefined
    const host = node.current!
    let errors = 0
    function fail(id: number, error?: unknown) {
      if (closed || id !== currentBase.current) return
      const provider = externalBase(id)
      if (provider) {
        if (!(error instanceof TileFailure)) return
        // Считаем разные тайлы только после всех повторов, в пределах одного сбоя.
        const now = Date.now()
        const recent = failures.current
        for (const [url, time] of recent) if (now - time > 5000) recent.delete(url)
        recent.set(error.url, now)
        if (recent.size < 3 || confirmation.current) return
        // Даже серия 429 может завершиться до переключения. Проверяем один
        // фрагмент ещё раз и не выключаем рабочую карту при коротком сбое.
        const probe = new AbortController()
        confirmation.current = probe
        loadOnlineTile(error.url, probe.signal, true).then(bitmap => {
          bitmap.close()
        }, () => {
          if (closed || probe.signal.aborted || currentBase.current !== id) return
          setNotice('«' + provider.title + '» временно недоступны. Показываем локальную карту.')
          setOutage(error.url)
        }).finally(() => {
          if (confirmation.current === probe) {
            confirmation.current = null
            recent.clear()
          }
        })
      } else if (isRegional(id)) {
        setError(hasOverview
          ? 'Не удалось загрузить подробную схему. Показан обзор области.'
          : 'Не удалось загрузить схему области. Выберите другую подложку.')
      } else if (currentBase.current < 2 && ++errors >= 3)
        setError(hasOverview
          ? 'Улицы не загрузились. Доступен «Обзор области».'
          : 'Не удаётся загрузить фон карты. Проверьте подключение.')
    }
    function mount() {
      const el = document.createElement('div')
      el.className = 'surface'
      host.replaceChildren(el)
      return el
    }
    const click = (id: string, p?: XY) => {
      const a = analytics.current
      if (a?.add && p) {
        a.add(p)
        return
      }
      if (a && id.startsWith('area:')) {
        a.pick(id.slice(5))
        return
      }
      ref.current(id)
    }
    async function connect() {
      try {
        engine = await webGLMap(mount(), click, fail, initialBase.current, setHint)
      } catch {
        if (closed) return
        engine = await leafletMap(mount(), click, fail, initialBase.current, setHint)
      }
      if (closed) engine.dispose()
      else setCtrl(engine)
    }
    const timer = window.setTimeout(() => setDelayed(true), 600)
    connect().catch(() => {
      if (!closed)
        setError(
          'Карта недоступна. Выберите объект в списке или обновите страницу.',
        )
    }).finally(() => window.clearTimeout(timer))
    return () => {
      window.clearTimeout(timer)
      closed = true
      confirmation.current?.abort()
      engine?.dispose()
      host.replaceChildren()
    }
  }, [])

  const currentBase = useRef(initialBase.current)
  // Локальная подложка временна. Проверяем один недоступный тайл, не меняя
  // сохранённый выбор и не перезагружая все тайлы, пока связь не восстановится.
  useEffect(() => {
    if (!outage) return
    const controller = new AbortController()
    let timer: number
    const check = async () => {
      try {
        const bitmap = await loadOnlineTile(outage, controller.signal, true)
        bitmap.close()
        if (controller.signal.aborted) return
        setOutage('')
        setError('')
        setNotice('')
      } catch {
        if (!controller.signal.aborted) timer = window.setTimeout(check, 30000)
      }
    }
    timer = window.setTimeout(check, 12000)
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [outage])
  const activeBase = outage ? 4 : base
  const displayedBase = hasOverview && error && isRegional(activeBase) ? 3 : activeBase
  const provider = externalBase(displayedBase)
  useEffect(() => {
    if (!ctrl || currentBase.current === displayedBase) return
    confirmation.current?.abort()
    confirmation.current = null
    failures.current.clear()
    if (provider) setError('')
    currentBase.current = displayedBase
    ctrl.setBase(displayedBase)
  }, [ctrl, displayedBase, provider])
  useEffect(() => {
    // Активный круг рисуется отдельно, чтобы менять его без двойной заливки.
    const features: Areas['features'] = [...(atlas?.features ?? []), ...layer.polygons]
    for (const saved of savedZones) {
      if (saved.entry.row.id === selected?.row.id) continue
      features.push(circle(saved.center, saved.radius, {
        units: 'meters', properties: { color: saved.color },
      }))
    }
    if (zone) features.unshift({ ...zone, properties: { color } })
    ctrl?.draw({ type: 'FeatureCollection', features })
  }, [ctrl, layer, zone, color, atlas?.features, savedZones, selected])

  useEffect(() => {
    if (!ctrl || !atlas) return
    const map = ctrl
    let clean: (() => void)[] = []
    function drawLabels() {
      clean.forEach((remove) => remove())
      clean = []
      const {
        zoom,
        bounds: [w, s, e, n],
      } = map.viewport()
      analytics.current?.view(zoom, [(w + e) / 2, (s + n) / 2])
      const occupied: number[][] = []
      for (const pin of atlas!.labels) {
        const [lng, lat] = pin.center
        if (lng < w || lng > e || lat < s || lat > n) continue
        const [originX, originY] = map.project(pin.center)
        let x = originX,
          y = originY
        let wide =
          (zoom >= 7 && node.current!.clientWidth > 550) ||
          atlas!.labels.length === 1 ||
          pin.selected
        const narrow = Math.max(33, pin.value.length * 9 + 10)
        let width = wide
          ? Math.min(
              168,
              Math.max(pin.name.length * 7.4, pin.value.length * 9) + 16,
            )
          : narrow
        let height = wide ? 41 : 26
        const overlaps = () =>
          occupied.some(
            ([cx, cy, a, b]) =>
              Math.abs(cx - x) < (a + width) / 2 + 2 &&
              Math.abs(cy - y) < (b + height) / 2 + 1,
          )
        // In the city overview short leader lines keep the eight districts readable.
        if (atlas!.labels.length === 8 && overlaps()) {
          const host = node.current!
          const offsets = wide
            ? [
                [0, 45],
                [0, -45],
                [56, 36],
                [-56, -36],
                [90, 25],
                [-90, 25],
                [116, 0],
                [-116, 0],
              ]
            : [
                [0, 30],
                [0, -30],
                [46, 0],
                [-46, 0],
                [44, 23],
                [-44, 23],
                [44, -30],
                [-44, -30],
                [0, 60],
                [0, -60],
                [75, 12],
                [-75, 12],
                [70, -35],
                [-70, -35],
              ]
          for (const [dx, dy] of offsets) {
            x = originX + dx
            y = originY + dy
            if (
              x > width / 2 &&
              y > height / 2 &&
              x < host.clientWidth - width / 2 &&
              y < host.clientHeight - height / 2 &&
              !overlaps()
            )
              break
            x = originX
            y = originY
          }
        }
        if (wide && overlaps()) {
          wide = false
          width = narrow
          height = 26
        }
        if (overlaps()) continue
        occupied.push([x, y, width, height])
        const btn = markerButton(pin.name + ' · ' + pin.value, () =>
          analytics.current?.pick(pin.id),
        )
        btn.className = 'area-label' + (pin.selected ? ' current' : '')
        btn.title = pin.name + ' · ' + pin.value
        btn.tabIndex = -1
        if (x !== originX || y !== originY) {
          btn.style.translate = x - originX + 'px ' + (y - originY) + 'px'
          const leader = document.createElement('i')
          leader.className = 'area-leader'
          leader.style.width = Math.hypot(originX - x, originY - y) + 'px'
          leader.style.transform =
            'rotate(' + Math.atan2(originY - y, originX - x) + 'rad)'
          btn.append(leader)
        }
        if (wide) {
          const text = document.createElement('span')
          text.textContent = pin.name
          btn.appendChild(text)
        }
        const num = document.createElement('b')
        num.textContent = pin.value
        btn.appendChild(num)
        clean.push(map.mark(pin.center, btn, pin.selected))
      }
      atlas!.sketch?.forEach((p, i) => {
        const btn = document.createElement('button')
        btn.className = 'sketch-node'
        btn.textContent = String(i + 1)
        btn.tabIndex = -1
        clean.push(map.mark(xy(p), btn, true))
      })
    }
    const stop = map.watch(drawLabels)
    drawLabels()
    return () => {
      stop()
      clean.forEach((remove) => remove())
    }
  }, [ctrl, !!atlas, atlas?.labels, atlas?.sketch])

  useEffect(() => {
    if (!ctrl) return
    const { index, active } = layer
    const pins = new Map<string, () => void>()
    setOverlap([])
    function render(map: Controller) {
      setHint('')
      const { zoom, bounds } = map.viewport()
      setZoom(zoom)
      const visible = new Set<string>()
      const level = Math.floor(zoom)
      const show = (spot: Spot) => {
        const { id, title, color, risk } = spot.properties
        const key = 'p' + id
        visible.add(key)
        if (pins.has(key)) return
        const button = markerButton(
          title,
          () => ref.current(id),
          undefined,
          color,
          spot === active,
          risk && { current: Number(risk === 'current'), former: Number(risk === 'former') },
        )
        pins.set(
          key,
          map.mark(xy(spot.geometry.coordinates), button, spot === active),
        )
      }
      for (const feature of index.getClusters(bounds, level)) {
        const p = feature.properties
        if (!p.cluster) {
          show(feature as Spot)
          continue
        }
        const key = 'c' + p.cluster_id + ':' + level
        visible.add(key)
        if (pins.has(key)) continue
        const center = xy(feature.geometry.coordinates)
        // Даже если разделение возможно лишь за пределом масштаба,
        // приближаем разные позиции до доступного предела перед показом списка.
        const expansion = index.getClusterExpansionZoom(p.cluster_id)
        const leaves = expansion > 19 ? index.getLeaves(p.cluster_id, Infinity) : []
        const distinct = leaves.some(spot =>
          spot.geometry.coordinates[0] !== leaves[0].geometry.coordinates[0] ||
          spot.geometry.coordinates[1] !== leaves[0].geometry.coordinates[1])
        const target = Math.min(19, expansion)
        const expand = level < target && (expansion <= 19 || distinct)
        const title =
          (expand ? 'Приблизить группу' : 'Выбрать объект') +
          ' · ' +
          p.point_count.toLocaleString('ru-RU')
        const button = markerButton(
          title,
          () => {
            if (expand) {
              if (selected) ref.current('')
              map.zoom(target - map.viewport().zoom, center)
            } else {
              setLimit(10)
              setOverlap(leaves.length ? leaves : index.getLeaves(p.cluster_id, Infinity))
            }
          },
          p.point_count, undefined, false, p,
        )
        pins.set(key, map.mark(center, button, false))
      }
      if (active) show(active)
      for (const [key, remove] of pins) {
        if (!visible.has(key)) {
          remove()
          pins.delete(key)
        }
      }
      // One tab stop for all visible markers, even on a map with hundreds of clusters.
      const buttons = node.current?.querySelectorAll<HTMLButtonElement>(
        '.geo-point,.geo-cluster',
      )
      if (buttons?.length) {
        const current =
          Array.from(buttons).find((b) => b === document.activeElement) ??
          node.current?.querySelector('.geo-point.is-selected') ??
          buttons[0]
        buttons.forEach((b) => (b.tabIndex = b === current ? 0 : -1))
      }
    }
    const stop = ctrl.watch(() => render(ctrl))
    render(ctrl)
    return () => {
      stop()
      for (const remove of pins.values()) remove()
    }
  }, [ctrl, layer, selected])

  useEffect(() => {
    if (!ctrl) return
    const host = node.current!
    // The mobile results pane closes in the same commit as the selection.
    // Sync the renderer first so its camera uses the new viewport.
    ctrl.resize()
    const fit = () =>
      ctrl.focus(
        zone?.geometry.coordinates[0] ??
          (selected
            ? points(selected)
            : atlas?.focus
              ? [atlas.focus.slice(0, 2), atlas.focus.slice(2)]
              : items.flatMap(points)),
        insets(host, !!selected),
      )
    if (
      selected ||
      lastFit.current?.ctrl !== ctrl ||
      (atlas
        ? atlas.focus !== lastArea.current
        : lastFit.current.items !== items || !!lastArea.current)
    )
      fit()
    lastFit.current = { ctrl, items }
    lastArea.current = atlas?.focus
    let width = host.clientWidth,
      height = host.clientHeight
    const adapt = () => {
      host.classList.toggle('shallow', height < 380)
      host.classList.toggle('compact-controls', height < 236)
    }
    adapt()
    // При сворачивании панели не запускаем новый перелёт на каждом кадре.
    let pendingFit: number | undefined
    const observer = new ResizeObserver(() => {
      if (width === host.clientWidth && height === host.clientHeight) return
      width = host.clientWidth
      height = host.clientHeight
      adapt()
      ctrl.resize()
      window.clearTimeout(pendingFit)
      if (width && height) pendingFit = window.setTimeout(fit, 90)
    })
    observer.observe(host)
    return () => {
      window.clearTimeout(pendingFit)
      observer.disconnect()
    }
  }, [ctrl, selected, items, zone, atlas?.focus])

  return (
    <>
      <div
        className={'map geo-holder' + (atlas?.add ? ' drawing' : '')}
        data-base={displayedBase}
        ref={node}
        role="group"
        aria-label="Интерактивная карта. При фокусе на маркере используйте стрелки для перехода между объектами."
        onMouseOver={(e) => {
          const button = (e.target as Element).closest(
            '.geo-point, .geo-cluster',
          )
          if (button) setHint(button.getAttribute('aria-label') || '')
        }}
        onMouseOut={(e) => {
          if ((e.target as Element).closest('.geo-point, .geo-cluster'))
            setHint('')
        }}
        onFocusCapture={(e) => {
          if (e.target.matches('.geo-point, .geo-cluster'))
            setHint(e.target.getAttribute('aria-label') || '')
        }}
        onBlurCapture={() => setHint('')}
        onKeyDownCapture={(e) => {
          const button = e.target as HTMLElement
          if (!button.matches('.geo-point,.geo-cluster')) return
          const next = ['ArrowRight', 'ArrowDown'].includes(e.key)
          if (!next && !['ArrowLeft', 'ArrowUp'].includes(e.key)) return
          e.preventDefault()
          e.stopPropagation()
          const buttons = Array.from(
            e.currentTarget.querySelectorAll<HTMLButtonElement>(
              '.geo-point,.geo-cluster',
            ),
          )
          const index = buttons.findIndex((b) => b === button)
          const target =
            buttons[(index + (next ? 1 : -1) + buttons.length) % buttons.length]
          button.tabIndex = -1
          target.tabIndex = 0
          target.focus({ preventScroll: true })
        }}
      />
      {delayed && !ctrl && !error && (
        <div className="geo-loading" role="status">Загружаем карту…</div>
      )}
      {hint && !error && (
        <div className="geo-readout" aria-hidden="true">
          {hint}
        </div>
      )}
      {mapDemo && !provider && displayedBase !== 2 && (
        <MapCredit key={displayedBase} local={displayedBase >= 3} />
      )}
      {provider && (
        <div className="geo-provider">
          <a href="https://yandex.ru/maps/" target="_blank" rel="noreferrer" title="Открыть в Яндекс Картах">
            <img src={yandexLogo} width="88" height="48" alt="Яндекс" />
          </a>
          <a href="https://yandex.ru/legal/maps_termsofuse/" target="_blank" rel="noreferrer">Условия</a>
        </div>
      )}
      <label className="geo-base" title={regional.find(item => item.id === displayedBase)?.hint}>
        <Layers size={17} aria-hidden="true" />
        <select
          aria-label="Подложка карты"
          value={displayedBase}
          onChange={(e) => {
            setError('')
            setNotice('')
            setOutage('')
            setBase(+e.target.value)
          }}
        >
          <optgroup label="Онлайн-карты">
            {available.map(item => (
              <option key={item.id} value={item.id}>{item.title}</option>
            ))}
            <option value="0" title="OpenStreetMap">Улицы</option>
            <option value="1" title="OpenStreetMap">Светлая</option>
          </optgroup>
          <optgroup label="Локальные карты">
            {regional.map(item => (
              <option key={item.id} value={item.id} title={item.hint}>{item.title}</option>
            ))}
            {hasOverview && <option value="3">Обзор области</option>}
          </optgroup>
          <option value="2">Без подложки</option>
        </select>
      </label>
      <div
        className={'geo-navigation' + (selected ? ' has-card' : '')}
        role="group"
        aria-label="Масштаб карты"
      >
        <button
          title="Приблизить"
          aria-label="Приблизить"
          disabled={!ctrl || zoom >= 19}
          onClick={() => ctrl?.zoom(1, undefined, anchor)}
        >
          <Plus />
        </button>
        <button
          title="Отдалить"
          aria-label="Отдалить"
          disabled={!ctrl || zoom <= (base >= 3 ? overviewMin - 1 : 0)}
          onClick={() => ctrl?.zoom(-1, undefined, anchor)}
        >
          <Minus />
        </button>
        <button
          title="Показать все объекты"
          aria-label="Показать все объекты"
          disabled={!ctrl || (!items.length && !atlas?.focus)}
          onClick={() => {
            choose('')
            setOverlap([])
            ctrl?.focus(
              atlas?.focus
                ? [atlas.focus.slice(0, 2), atlas.focus.slice(2)]
                : items.flatMap(points),
              insets(node.current!, false),
            )
          }}
        >
          <Scan />
        </button>
      </div>
      {overlap.length > 0 && (
        <div
          className="geo-overlap"
          role="region"
          aria-label="Объекты группы"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.stopPropagation()
              setOverlap([])
            }
          }}
        >
          <div className="overlap-heading">
            <strong>Объекты группы</strong>
            <span>{overlap.length.toLocaleString('ru-RU')}</span>
            <button autoFocus className="geo-close" aria-label="Закрыть список"
              onClick={() => setOverlap([])}>
              <X />
            </button>
          </div>
          <p className="overlap-note">
            {positions === 1
              ? 'У этих записей совпадают координаты на карте. Выберите событие из списка.'
              : 'Разных координат: ' + positions + '. Метки расположены слишком близко, чтобы показать их отдельно.'}
          </p>
          <div className="overlap-items">
            {overlap.slice(0, limit).map(({ properties: p }) => (
              <button
                key={p.id}
                onClick={() => {
                  setOverlap([])
                  choose(p.id)
                }}
              >
                <span className="overlap-dot" style={{ backgroundColor: p.color }} />
                <span className="overlap-content">
                  <strong>{p.title}</strong>
                  {p.risk && <span className={'risk-label ' + p.risk}>
                    {p.risk === 'current' ? 'Место концентрации ДТП' : 'Ранее являлось'}
                  </span>}
                  {p.category !== p.title && <small>{p.category}</small>}
                  {p.detail && <span className="overlap-date">{p.detail}</span>}
                </span>
                <ChevronRight aria-hidden="true" />
              </button>
            ))}
            {overlap.length > limit && (
              <button className="link" onClick={() => setLimit((n) => n + 10)}>Ещё объекты</button>
            )}
          </div>
        </div>
      )}
      {(error || notice) && (base !== 2 || !ctrl) && (
        <div className="geo-warning" role="status">
          {error || notice}
          {notice && !error && (
            <button type="button" aria-label="Закрыть сообщение" onClick={() => setNotice('')}><X size={16} /></button>
          )}
        </div>
      )}
    </>
  )
}
