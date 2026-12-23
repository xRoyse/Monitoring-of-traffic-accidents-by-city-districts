import { readdir, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import Excel from 'exceljs'

// Keep the decimal text as supplied, including trailing zeros. Never derive
// coordinates from the separate (less precise) degrees/minutes/seconds columns.
const input = fileURLToPath(
  new URL('../../Исходники/Исходные данные по ДТП/', import.meta.url),
)
const files = (await readdir(input, { recursive: true }))
  .filter((name) =>
    /^Список ДТП \(0[1-6] (желез|пострад)\.?\)\.xlsx$/i.test(basename(name)),
  )
  .sort()
if (files.length !== 12)
  throw Error('Для первого полугодия 2026 года нужны 12 ведомостей ДТП')
const sheets = []
const seen = new Set()
let count = 0
let duplicates = 0
for (const path of files) {
  const file = basename(path)
  const book = new Excel.Workbook()
  await book.xlsx.readFile(join(input, path))
  for (const sheet of book.worksheets) {
    let columns
    const rows = []
    sheet.eachRow((row, line) => {
      if (!columns) {
        const headers = []
        row.eachCell((cell, index) => {
          if (cell.value != null && cell.text.trim())
            headers.push([index, cell.text.trim()])
        })
        if (
          ['Долгота', 'Широта', 'Дата', 'Вид ДТП'].every((name) =>
            headers.some(([, key]) => key === name),
          )
        )
          columns = headers
        return
      }
      const values = columns.map(([i]) => {
        const cell = row.getCell(i)
        const value = cell.value
        if (value == null) return ''
        if (value instanceof Date) return value.toISOString().slice(0, 10)
        return cell.text.trim()
      })
      if (!values.some(Boolean)) return
      const get = (key) => values[columns.findIndex(([, name]) => name === key)]
      const fail = () => {
        throw Error(`${file}, ${sheet.name}, строка ${line}: проверьте данные`)
      }
      for (const [key, limit] of [
        ['Долгота', 180],
        ['Широта', 85.051129],
      ]) {
        const value = get(key)
        if (!/^-?\d+(?:\.\d+)?$/.test(value) || Math.abs(Number(value)) > limit)
          fail()
        // Check a decimal round trip without specifying any number of digits.
        if (
          String(Number(value)) !==
          value.replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')
        )
          fail()
      }
      if (!get('Дата') || !get('Вид ДТП')) fail()
      if (!/^(?:2026-0[1-6]-\d\d|\d\d\.0[1-6]\.2026)$/.test(get('Дата'))) fail()
      // Include every source column, but not the worksheet row number.
      const key = JSON.stringify(
        columns.map(([, field], i) => [field, values[i]]),
      )
      if (seen.has(key)) {
        duplicates++
        return
      }
      seen.add(key)
      rows.push([line, ...values])
    })
    if (!rows.length)
      throw Error(`Не найдены записи в ${file}, лист ${sheet.name}`)
    const fields = columns.map(([, name]) => name)
    if (new Set(fields).size !== fields.length)
      throw Error(`Повторяются столбцы в ${file}`)
    sheets.push({ file, sheet: sheet.name, fields, rows })
    count += rows.length
    console.log(file, sheet.name, rows.length)
  }
}
if (!count) throw Error('Нет данных ДТП')
const compressed = gzipSync(JSON.stringify(sheets), { level: 9 })
await writeFile(new URL('../src/dtp.bin', import.meta.url), compressed)
console.log(
  'Файлов',
  files.length,
  'строк',
  count,
  'полных повторов',
  duplicates,
  'байт',
  compressed.length,
)
