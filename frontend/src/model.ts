import type { Point, Polygon, Feature } from "geojson";
import { publicFields } from "./public-policy";
export type Row = Feature<Point | Polygon, Record<string, string>> & {
  id: string;
  source?: {
    file: string;
    sheet: string;
    line: number;
    longitude: string;
    latitude: string;
  };
  published: boolean;
};
export type Layer = {
  id: string;
  name: string;
  color: string;
  published: boolean;
  fields: string[];
  hidden: string[];
  title: string;
  body: string[];
  rows: Row[];
};
export type Entry = { layer: Layer; row: Row };
export const uid = () => crypto.randomUUID();
export function makeLayer(name: string, rows: Row[], color = "#165dc0"): Layer {
  const fields = [...new Set(rows.flatMap((r) => Object.keys(r.properties)))];
  const title =
    ["Название", "Вид ДТП", "name", "title"].find((k) => fields.includes(k)) ||
    fields[0];
  return {
    id: uid(),
    name,
    color,
    fields,
    title,
    body: fields.filter((k) => k !== title).slice(0, 6),
    hidden: [],
    published: false,
    rows,
  };
}
// Keep any decimal places explicitly supplied in the original cells.
export function pointText(row: Row, index: 0 | 1) {
  if (row.geometry.type !== "Point") return "";
  const value = row.geometry.coordinates[index];
  const original = index === 0 ? row.source?.longitude : row.source?.latitude;
  return original && Number(original) === value ? original : String(value);
}
export const label = ({ layer, row }: Entry) =>
  row.properties[layer.title] || layer.name;
export const format = (s: string) =>
  /^\d{4}-\d\d-\d\d$/.test(s) ? s.split("-").reverse().join(".") : s || "—";
const streetTypes: Record<string, string> = {
  ул: "ул.",
  пер: "пер.",
  "пр-кт": "пр-т",
  "б-р": "б-р",
  ш: "ш.",
  пл: "пл.",
};
export function displayStreet(value: string) {
  return value.replace(
    /^(.+) (ул|пер|пр-кт|б-р|ш|пл)\.?$/i,
    (_, name, kind) => streetTypes[kind.toLowerCase()] + " " + name,
  );
}
export function forSearch(s: string) {
  return s.trim().toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ");
}
export function searchIndex(layer: Layer, row: Row) {
  const p = row.properties;
  return forSearch(
    [
      layer.name,
      row.source && p.Улица ? displayStreet(p.Улица) : "",
      ...(row.source ? [pointText(row, 1), pointText(row, 0)] : []),
      ...Object.values(p),
      p.Дата || p.date ? format(p.Дата || p.date) : "",
    ].join(" "),
  );
}
/** Общий фильтр для предпросмотра, таблицы публикации и счётчиков полей. */
export function visibleFields(layer: Layer, restricted: boolean) {
  return layer.fields.filter(
    (f) => !layer.hidden.includes(f) && (!restricted || publicFields.has(f)),
  );
}

/** В редакторе публикации оставляем все строки для выбора, но только открытые значения. */
export function projectFields(layer: Layer, restricted: boolean): Layer {
  const fields = visibleFields(layer, restricted);
  return {
    ...layer,
    fields,
    title: fields.includes(layer.title) ? layer.title : "",
    body: layer.body.filter((f) => fields.includes(f)),
    hidden: [],
    rows: layer.rows.map((row) => ({
      ...row,
      ...(restricted ? { source: undefined } : {}),
      properties: Object.fromEntries(
        fields.map((f) => [f, row.properties[f] ?? ""]),
      ),
    })),
  };
}

export function publicView(layers: Layer[], restricted = false) {
  return layers
    .filter((layer) => layer.published)
    .map((layer) => projectFields(
      { ...layer, rows: layer.rows.filter((row) => row.published) },
      restricted,
    ));
}
export function geometry(value: unknown): Row["geometry"] {
  const g = value as Row["geometry"];
  function valid(p: number[]) {
    return (
      Array.isArray(p) &&
      p.length >= 2 &&
      Number.isFinite(p[0]) &&
      Number.isFinite(p[1]) &&
      Math.abs(p[0]) <= 180 &&
      Math.abs(p[1]) <= 85.051129
    );
  }
  if (g?.type === "Point" && valid(g.coordinates)) return g;
  if (
    g?.type === "Polygon" &&
    Array.isArray(g.coordinates) &&
    g.coordinates.length &&
    g.coordinates.every(
      (r) =>
        Array.isArray(r) &&
        r.length >= 4 &&
        r.every(valid) &&
        r[0][0] === r.at(-1)![0] &&
        r[0][1] === r.at(-1)![1],
    )
  )
    return g;
  throw Error("Проверьте долготу, широту или замыкание контура Polygon.");
}

export const concentrationField = "Является местом концентрации ДТП";
export type Concentration = "current" | "former";

/** Метка зависит только от доступного значения в ведомости, а не от числа соседних ДТП. */
export function concentration(row: Row): Concentration | undefined {
  const value = forSearch(row.properties[concentrationField] || "");
  if (value === "да") return "current";
  if (value === "ранее являлось") return "former";
}
