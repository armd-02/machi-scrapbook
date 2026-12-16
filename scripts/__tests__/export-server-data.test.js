// @vitest-environment node
/**
 * サーバー用データ書き出しの整合性テスト。
 *
 * server/data/ 配下の JSON（生成物）が、フロント側の定義（src/data/*.js）と
 * 一致していることを検査する。定義だけ変えて JSON の再生成
 * （npm run export:server-data）を忘れると、このテストが落ちる。
 *
 * 書き出しロジック（scripts/export-server-data.mjs）は import して再利用し、
 * テスト内では再生成した文字列とリポジトリ内のファイル本文を比較する。
 */

import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it, expect } from 'vitest'

import { CATEGORIES, CATEGORY_GROUPS } from '../../src/data/categories.js'
import { PRESET_LABELS } from '../../src/data/presetLabels.js'
import { buildTaxonomy, buildLabels, buildPrefBboxes, serialize } from '../../scripts/export-server-data.mjs'

const SERVER_DATA_DIR = join(process.cwd(), 'server', 'data')

function readServerFile(name) {
  return readFileSync(join(SERVER_DATA_DIR, name), 'utf8')
}

describe('export-server-data: server/data/ の JSON は定義と一致している', () => {
  it('taxonomy.json が CATEGORIES / CATEGORY_GROUPS の再生成内容と一致する', () => {
    const expected = serialize(buildTaxonomy(CATEGORIES, CATEGORY_GROUPS))
    expect(readServerFile('taxonomy.json')).toBe(expected)
  })

  it('labels.json が PRESET_LABELS と同じ並び・同じ内容の再生成内容と一致する', () => {
    const expected = serialize(buildLabels(PRESET_LABELS))
    expect(readServerFile('labels.json')).toBe(expected)
  })

  it('taxonomy.json の契約: 全カテゴリに id / label / tags / logic があり、tags は { key, values }', () => {
    const taxonomy = JSON.parse(readServerFile('taxonomy.json'))
    expect(taxonomy.categories.length).toBe(CATEGORIES.length)
    for (const c of taxonomy.categories) {
      expect(typeof c.id).toBe('string')
      expect(typeof c.label).toBe('string')
      expect(['or', 'and']).toContain(c.logic)
      // barrier_free のように tags が空配列のカテゴリもある（空でも必須キーとして出力される）
      expect(Array.isArray(c.tags)).toBe(true)
      for (const t of c.tags) {
        expect(typeof t.key).toBe('string')
        expect(Array.isArray(t.values)).toBe(true)
        if (t.values.length === 0) expect(['craft:craft', 'historic_site:heritage', 'entrance_gate:entrance']).toContain(`${c.id}:${t.key}`)
      }
    }
    // グループは表示名（label）と所属 ID をもつ
    expect(taxonomy.groups.length).toBe(CATEGORY_GROUPS.length)
    for (const g of taxonomy.groups) {
      expect(typeof g.label).toBe('string')
      expect(Array.isArray(g.ids)).toBe(true)
    }
  })

  it('labels.json の契約: 各要素が { tags: 文字列のレコード, label: 文字列 }', () => {
    const labels = JSON.parse(readServerFile('labels.json'))
    expect(labels.length).toBe(PRESET_LABELS.length)
    for (const p of labels) {
      expect(typeof p.label).toBe('string')
      const keys = Object.keys(p.tags)
      expect(keys.length).toBeGreaterThan(0)
      for (const k of keys) {
        expect(typeof p.tags[k]).toBe('string')
      }
    }
    // PRESET_LABELS と同じ並び（先頭・末尾の label が一致する）
    expect(labels[0].label).toBe(PRESET_LABELS[0].label)
    expect(labels[labels.length - 1].label).toBe(PRESET_LABELS[PRESET_LABELS.length - 1].label)
  })

  it('prefbboxes.json が public/data/municipalities.json の再生成内容と一致する', () => {
    const municipalities = JSON.parse(
      readFileSync(join(process.cwd(), 'public', 'data', 'municipalities.json'), 'utf8')
    )
    const expected = serialize(buildPrefBboxes(municipalities.municipalities))
    expect(readServerFile('prefbboxes.json')).toBe(expected)
  })

  it('prefbboxes.json の契約: 各要素が { name, prefecture, bbox: [south, west, north, east] }', () => {
    const data = JSON.parse(readServerFile('prefbboxes.json'))
    expect(typeof data.source).toBe('string')
    expect(Array.isArray(data.municipalities)).toBe(true)
    expect(data.municipalities.length).toBeGreaterThan(0)
    for (const m of data.municipalities) {
      expect(typeof m.name).toBe('string')
      expect(typeof m.prefecture).toBe('string')
      expect(m.prefecture).not.toBe('')
      expect(Array.isArray(m.bbox)).toBe(true)
      expect(m.bbox.length).toBe(4)
      const [south, west, north, east] = m.bbox
      for (const v of m.bbox) expect(typeof v).toBe('number')
      expect(south).toBeLessThanOrEqual(north)
      expect(west).toBeLessThanOrEqual(east)
    }
  })
})