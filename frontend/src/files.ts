import { geometry, makeLayer, uid, type Row, type Layer } from "./model";
import { demo, apiRequest, request } from "./repository";
const example = [
  {
    Название: "Учебный объект",
    Дата: "2026-06-01",
    Адрес: "Волгоград",
    Долгота: 44.506,
    Широта: 48.708,
  },
];
async function localTemplate(excel: boolean) {
  if (!excel) return new Blob([JSON.stringify(example, null, 2)], { type: "application/json" });
  const { default: Excel } = await import("exceljs");
  const book = new Excel.Workbook(),
    sheet = book.addWorksheet("Объекты");
  sheet.columns = Object.keys(example[0]).map((header) => ({
    header,
    key: header,
    width: 26,
  }));
  sheet.addRows(example);
  sheet.getRow(1).font = { bold: true };
  return new Blob([await book.xlsx.writeBuffer()] as BlobPart[]);
}
export async function template(excel: boolean) {
  const format = excel ? "xlsx" : "json";
  const blob = demo ? await localTemplate(excel)
    : await (await apiRequest("/templates/" + format)).blob();
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = "objects." + format;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
import { normalizeDate } from "./validation";
type RecordData = Record<string, unknown>;
function record(raw: RecordData): Row {
  if (!raw || typeof raw !== "object" || Array.isArray(raw))
    throw Error("Ожидается объект JSON");
  const feature = raw.type === "Feature";
  const fields = feature ? (raw.properties as RecordData) : raw;
  if (!fields || typeof fields !== "object" || Array.isArray(fields))
    throw Error("Нет атрибутов");
  const number = (v: unknown) =>
    String(v ?? "").trim() ? Number(String(v).trim().replace(",", ".")) : NaN;
  const g = geometry(
    raw.geometry ?? {
      type: "Point",
      coordinates: [
        number(fields.Долгота ?? fields.longitude),
        number(fields.Широта ?? fields.latitude),
      ],
    },
  );
  const pairs = Object.entries(fields).filter(
    ([k]) =>
      ![
        "Долгота",
        "Широта",
        "longitude",
        "latitude",
        "geometry",
        "__proto__",
        "constructor",
        "prototype",
      ].includes(k),
  );
  const properties = Object.fromEntries(
    pairs.map(([k, v]) => {
      if (v != null && typeof v === "object")
        throw Error("Поле «" + k + "» должно содержать простое значение");
      const s = String(v ?? "").trim();
      return [k, ["Дата", "date"].includes(k) ? normalizeDate(s) : s];
    }),
  );
  if (!Object.values(properties).some(Boolean))
    throw Error("Заполните хотя бы один атрибут");
  return {
    type: "Feature",
    id: uid(),
    geometry: g,
    properties,
    published: false,
  };
}
export async function parseFile(file: File) {
  if (file.size > 15 * 1024 * 1024) throw Error("Размер файла превышает 15 МБ");
  if (!demo) {
    const body = new FormData();
    body.append("file", file);
    return (await request("/admin/imports/preview", "POST", body)) as {
      layer: Layer;
      errors: string[];
      duplicates?: number;
    };
  }
  const input: [number, RecordData][] = [];
  if (/\.json$|\.geojson$/i.test(file.name)) {
    const data = JSON.parse(await file.text());
    const records = data?.type === "FeatureCollection" ? data.features : data;
    if (!Array.isArray(records))
      throw Error("Используйте массив JSON или FeatureCollection");
    records.forEach((v, i) => input.push([i + 1, v]));
  } else if (/\.xlsx$/i.test(file.name)) {
    const { default: Excel } = await import("exceljs");
    const book = new Excel.Workbook();
    await book.xlsx.load(await file.arrayBuffer());
    const sheet = book.worksheets[0];
    if (!sheet) throw Error("Нет листов");
    let headers: [number, string][] = [];
    sheet.eachRow((row, n) => {
      if (!headers.length) {
        const keys: [number, string][] = [];
        row.eachCell((c, i) => {
          if (c.value != null && c.text.trim()) keys.push([i, c.text.trim()]);
        });
        if (
          keys.some(([, k]) => k === "Долгота") &&
          keys.some(([, k]) => k === "Широта")
        ) {
          headers = keys;
          if (new Set(keys.map((k) => k[1])).size !== keys.length)
            throw Error("Повторяются заголовки таблицы");
        }
        return;
      }
      const data = Object.fromEntries(
        headers.map(([i, key]) => {
          const cell = row.getCell(i),
            v = cell.value;
          return [
            key,
            v == null
              ? ""
              : v instanceof Date
                ? v.toISOString().slice(0, 10)
                : cell.text.trim(),
          ];
        }),
      );
      if (Object.values(data).some(Boolean)) input.push([n, data]);
    });
    if (!headers.length) throw Error("Не найдены столбцы «Долгота» и «Широта»");
  } else throw Error("Выберите XLSX, JSON или GeoJSON");
  if (!input.length || input.length > 20000)
    throw Error("В файле должно быть от 1 до 20 000 записей");
  const rows: Row[] = [],
    errors: string[] = [];
  for (const [n, v] of input) {
    try {
      rows.push(record(v));
    } catch (e) {
      errors.push("Строка " + n + " — " + (e as Error).message);
    }
  }
  return { layer: makeLayer(file.name.replace(/\.[^.]+$/, ""), rows), errors };
}
