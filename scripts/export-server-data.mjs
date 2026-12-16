/**
 * サーバー用データ書き出し — 種別・ラベル定義の JSON 化
 *
 * PHP サーバー側（検索 API と MCP）の土台として、フロント側（JS）の定義データを
 * JSON に書き出す。定義の正は引き続きフロント側（src/data/*.js）にあり、
 * この JSON（server/data/ 配下）は生成物。手編集しないこと。
 *
 * 入力:
 *   - src/data/categories.js の CATEGORIES / CATEGORY_GROUPS
 *   - src/data/presetLabels.js の PRESET_LABELS（自動生成ファイル。読み取りのみ）
 * 出力:
 *   - server/data/taxonomy.json
 *     { categories: [ { id, label, tags: [ { key, values, exclude?, require? } ], logic, description? } ],
 *       groups: [ { label, icon, ids } ] }
 *     ※ groups は JS 側が id をもたないため id は出さず、表示名の name を
 *        サーバー契約の label として書き出す。description は無いカテゴリでは省略。
 *        （id / label / tags / logic は全カテゴリで必須）
 *   - server/data/labels.json
 *     [ { tags: { key: value, ... }, label: "..." } ]（PRESET_LABELS と同じ並び・同じ内容）
 *   - server/data/prefbboxes.json
 *     { source, municipalities: [ { name, prefecture, bbox: [south, west, north, east] } ] }
 *     管理画面の統計（server/api/admin.php）がメモ座標から都道府県を判定する
 *     ための自治体 bbox データ。public/data/municipalities.json
 *     （osm-japan-changes の自治体 GeoJSON 由来）から抽出した生成物。
 *
 * 実行: npm run export:server-data
 * 整合性テスト: scripts/__tests__/export-server-data.test.js
 *   （テスト実行時に再生成した内容とリポジトリ内の JSON の一致を検査する）
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { CATEGORIES, CATEGORY_GROUPS } from '../src/data/categories.js'
import { PRESET_LABELS } from '../src/data/presetLabels.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OUT_DIR = join(ROOT, 'server', 'data')

/**
 * カテゴリ定義をサーバー契約の taxonomy オブジェクトにする。
 * @param {Array} categories CATEGORIES
 * @param {Array} groups CATEGORY_GROUPS
 * @returns {{ categories: Array, groups: Array }}
 */
export function buildTaxonomy(categories = CATEGORIES, groups = CATEGORY_GROUPS) {
  return {
    categories: categories.map((c) => {
      const entry = {
        id: c.id,
        label: c.label,
        tags: c.tags.map((t) => {
          const entry = { key: t.key, values: [...t.values] }
          // AND追加条件（and）があればそのまま出力する（parking-split の
          // amenity=parking かつ access=yes 等。SearchService::buildQuery の
          // and 処理が読む）
          if (Array.isArray(t.and)) {
            entry.and = t.and.map((a) => ({ key: a.key, values: [...a.values] }))
          }
          // 除外条件（exclude）があればそのまま出力する（避難場所の shelter_type 除外等。
          // { key, values } の配列（parking-split）もそのまま出力する。
          // SearchService::buildQuery の exclude 処理が読む）
          if (t.exclude) {
            entry.exclude = Array.isArray(t.exclude)
              ? t.exclude.map((e) => ({ key: e.key, values: [...e.values] }))
              : { key: t.exclude.key, values: [...t.exclude.values] }
          }
          // 要求条件（require）があればそのまま出力する（entrance-gate-category の
          // 入口・門は name 必須、parking-split の月極・専用は absent: true で
          // 「name が存在しないこと」を要求。SearchService::buildQuery の
          // require 処理が読む）
          if (t.require) {
            entry.require = t.require.absent
              ? { key: t.require.key, absent: true }
              : { key: t.require.key }
          }
          return entry
        }),
        logic: c.logic,
      }
      // description は任意項目。無いカテゴリでは出さない
      if (c.description !== undefined) entry.description = c.description
      return entry
    }),
    groups: groups.map((g) => ({ label: g.name, icon: g.icon, ids: [...g.ids] })),
  }
}

/**
 * プリセットラベルをサーバー契約の labels 配列にする。
 * PRESET_LABELS と同じ並び・同じ内容（ディープコピーで切り離す）。
 * @param {Array} presetLabels PRESET_LABELS
 * @returns {Array<{ tags: Object, label: string }>}
 */
export function buildLabels(presetLabels = PRESET_LABELS) {
  return presetLabels.map((p) => ({ tags: { ...p.tags }, label: p.label }))
}

/** 生成物の JSON 文字列（末尾改行付き・2スペースインデント）を作る */
export function serialize(value) {
  return `${JSON.stringify(value, null, 2)}\n`
}

/**
 * 自治体 bbox データをサーバー契約の形式にする（管理画面の都道府県判定用）。
 * public/data/municipalities.json の municipalities 配列から
 * { name, prefecture, bbox: [south, west, north, east] } だけを抜き出す。
 * @param {Array} municipalities municipalities 配列
 * @returns {{ source: string, municipalities: Array }}
 */
export function buildPrefBboxes(municipalities) {
  return {
    source: 'public/data/municipalities.json（osm-japan-changes/municipalities.min.geojson）',
    municipalities: municipalities.map((m) => ({
      name: m.name,
      prefecture: m.prefecture,
      bbox: [m.bbox.south, m.bbox.west, m.bbox.north, m.bbox.east],
    })),
  }
}

/**
 * server/data/prefbboxes.json を生成する。
 * @param {string} municipalitiesPath public/data/municipalities.json のパス
 */
export async function loadPrefBboxes(municipalitiesPath) {
  const raw = JSON.parse(await readFile(municipalitiesPath, 'utf8'))
  return buildPrefBboxes(Array.isArray(raw.municipalities) ? raw.municipalities : [])
}

/** server/data/ に3ファイルを書き出す（スクリプト実行時に使う） */
export async function writeServerData(outDir = OUT_DIR) {
  await mkdir(outDir, { recursive: true })
  await writeFile(join(outDir, 'taxonomy.json'), serialize(buildTaxonomy()), 'utf8')
  await writeFile(join(outDir, 'labels.json'), serialize(buildLabels()), 'utf8')
  const municipalitiesPath = join(ROOT, 'public', 'data', 'municipalities.json')
  await writeFile(join(outDir, 'prefbboxes.json'), serialize(await loadPrefBboxes(municipalitiesPath)), 'utf8')
}

// 直接実行されたときだけ書き出す（テストからの import では書かない）
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  await writeServerData()
  console.log('server/data/taxonomy.json・labels.json・prefbboxes.json を書き出しました')
}