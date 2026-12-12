#!/usr/bin/env node
/**
 * iDエディタのプリセット（@openstreetmap/id-tagging-schema）から
 * 日本語ラベル対応表 src/data/presetLabels.js を生成するスクリプト。
 *
 * 使い方: npm run gen:preset-labels
 * （手作業で実行する想定。ビルド時自動生成はしない）
 *
 * 出どころ:
 *   - @openstreetmap/id-tagging-schema / presets.json（プリセットのタグ定義）
 *   - @openstreetmap/id-tagging-schema / translations/ja.json（日本語訳）
 *   - ISCライセンス（パッケージの package.json に準拠）
 *
 * 対象の絞り込み（バンドルサイズ抑制のため）:
 *   - プリセットのタグに、アプリが扱う主要キー（amenity / shop / tourism /
 *     leisure / healthcare / office / craft / sport / railway / aeroway /
 *     highway / emergency）のいずれかを1つ以上含むもの
 *   - 日本語名（translations の name）があるもの
 *   - ワイルドカード値（'*'）を含むタグのもの以外（汎用プリセットや
 *     補助キーの unrestricted 定義を除外）
 *   - タグの組み合わせ・ラベルが完全に重複するものは先頭（id 辞書順）のみ残す
 *
 * 正規化:
 *   - iD がジオメトリ上の注記として付ける「（代表点または敷地）」サフィックスを
 *     取り除く（例: amenity=university の「大学（代表点または敷地）」→「大学」）。
 *     これは表示名ではない機械的な注記のため。
 */
import { createRequire } from 'node:module'
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const require = createRequire(import.meta.url)
const pkgJson = require('@openstreetmap/id-tagging-schema/package.json')
const presets = require('@openstreetmap/id-tagging-schema/dist/presets.json')
const jaJson = require('@openstreetmap/id-tagging-schema/dist/translations/ja.json')

const PRESETS = presets
const JA_NAMES = jaJson.ja.presets.presets

// 主要キー（facilityLabels.js の従来対応と同じ範囲 + highway + emergency / emergency）。
const PRIMARY_KEYS = [
  'amenity', 'shop', 'tourism', 'leisure', 'healthcare', 'office',
  'craft', 'sport', 'railway', 'aeroway', 'highway', 'emergency'
]

// iD が付ける機械的な注記（表示名の一部ではない）
const MECHANICAL_SUFFIX = '（代表点または敷地）'

function normalizeName(name) {
  let n = String(name).trim()
  if (n.endsWith(MECHANICAL_SUFFIX)) {
    n = n.slice(0, -MECHANICAL_SUFFIX.length).trim()
  }
  return n
}

const entries = []
const seen = new Map() // タグの組み合わせシグネチャ → 残した id

for (const id of Object.keys(PRESETS).sort()) {
  if (id.startsWith('@templates')) continue
  const preset = PRESETS[id]
  if (!preset || !preset.tags || typeof preset.tags !== 'object') continue
  const tagKeys = Object.keys(preset.tags)
  if (!tagKeys.length) continue
  // 主要キーを1つ以上含む
  if (!tagKeys.some((k) => PRIMARY_KEYS.includes(k.split(':')[0]))) continue
  // ワイルドカード値を含むものは除外
  if (tagKeys.some((k) => preset.tags[k] === '*')) continue
  // 日本語名があるものだけ
  const ja = JA_NAMES[id]
  if (!ja || typeof ja.name !== 'string' || !ja.name.trim()) continue
  const label = normalizeName(ja.name)
  if (!label) continue
  // タグ重複は先頭のみ
  const sig = JSON.stringify(preset.tags)
  if (seen.has(sig)) continue
  seen.set(sig, id)
  entries.push({ tags: preset.tags, label })
}

const outPath = fileURLToPath(
  new URL('../src/data/presetLabels.js', import.meta.url)
)

const lines = []
lines.push('/**')
lines.push(' * 日本語の施設タイプラベル辞書 — iDエディタのプリセット由来（自動生成ファイル・手編集禁止）')
lines.push(' *')
lines.push(` * 出どころ: @openstreetmap/id-tagging-schema v${pkgJson.version}（${pkgJson.license}ライセンス）`)
lines.push(' *   - dist/presets.json（プリセットのタグ定義）')
lines.push(' *   - dist/translations/ja.json（日本語訳 presets の name）')
lines.push(' *')
lines.push(' * 再生成: npm run gen:preset-labels（scripts/generate-preset-labels.mjs）')
lines.push(' *   対象・絞り込み・正規化のルールは同スクリプトのコメントを参照。')
lines.push(' *   照合規則（プリセットタグが施設のタグすべてに含まれる候補から')
lines.push(' *   最もタグ数の多いものを採用）は src/utils/facilityLabels.js を参照。')
lines.push(' */')
lines.push('')
lines.push('/** @type {{ tags: Record<string, string>, label: string }[]} */')
lines.push('export const PRESET_LABELS = [')
for (const e of entries) {
  lines.push(`  { tags: ${JSON.stringify(e.tags)}, label: ${JSON.stringify(e.label)} },`)
}
lines.push(']')
lines.push('')

writeFileSync(outPath, lines.join('\n'), 'utf8')
console.log(`Generated ${outPath}`)
console.log(`  presets: ${entries.length} entries (from @openstreetmap/id-tagging-schema v${pkgJson.version})`)
const multi = entries.filter((e) => Object.keys(e.tags).length > 1).length
console.log(`  multi-tag presets: ${multi}`)