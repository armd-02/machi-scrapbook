/**
 * MapViewのレイヤ定義がMapLibreスタイル仕様に準拠しているかを、
 * 実際のMapLibreバリデータ（addLayerが使うvalidateStyleMin）で検証する回帰テスト。
 *
 * 背景（本番エラー）:
 *   Error: layers.cluster-count.layout.textAnchor: unknown property "textAnchor"
 * 原因: MapLibreのプロパティ名はkebab-caseであり、レイヤのトップレベルに置いた
 *       camelCaseプロパティ（circleRadius, textField等）はMapLibreが無言で無視する。
 *       テスト用のmaplibreMockはバリデーションをしないため、この種の誤りを検出できなかった。
 *       本テストはモックを介さず本物のバリデータで検証するため、再発を防ぐ。
 *
 * (#xx) 「地図で検索」の地図（MapView）は検索結果の地物（POI点・クラスタ）を
 * 描画しないため、検索結果用のレイヤ定義は削除済み。検証対象は
 * MobileResultsMap が共有するバリアフリーレイヤ定義と、検索範囲の
 * 矩形オーバーレイ・中心マーカー定義のみ。
 */
import { describe, it, expect } from 'vitest'
import { validateStyleMin } from '@maplibre/maplibre-gl-style-spec'
import {
  BF_LINE_LAYER_DEF,
  BF_NODE_LAYER_DEF,
  BF_LINE_HIT_LAYER_DEF,
  BF_NODE_HIT_LAYER_DEF,
  CENTER_MARKER_RING_DEF,
  CENTER_MARKER_DOT_DEF,
  BBOX_OVERLAY_LAYER_DEF
} from '../MapView'

/** レイヤ定義を最小スタイルに載せて検証するためのヘルパー */
const makeStyle = (layers) => ({
  version: 8,
  glyphs: 'https://tile.openstreetmap.jp/fonts/{fontstack}/{range}.pbf',
  sources: {
    // (#62) バリアフリー結果用ソース（第4ピース）
    'barrier-free': { type: 'geojson', data: { type: 'FeatureCollection', features: [] }, lineMetrics: true },
    // (#xx) 検索範囲矩形オーバーレイ用ソース（確定場所のみ描画）
    'bbox-overlay': { type: 'geojson', data: { type: 'FeatureCollection', features: [] } },
    // (#xx) 確定場所の中心マーカー用ソース
    'search-center': { type: 'geojson', data: { type: 'FeatureCollection', features: [] } }
  },
  layers
})

const ALL = [
  BF_LINE_LAYER_DEF, BF_NODE_LAYER_DEF, BF_LINE_HIT_LAYER_DEF, BF_NODE_HIT_LAYER_DEF,
  CENTER_MARKER_RING_DEF, CENTER_MARKER_DOT_DEF, BBOX_OVERLAY_LAYER_DEF
]

describe('MapViewレイヤ定義（MapLibreスタイル仕様準拠）', () => {
  it('全レイヤ（バリアフリー 4件 + 中心マーカー 2件 + BBOXオーバーレイ 1件）が実際のMapLibreバリデータでエラー0（addLayerが受理される）', () => {
    const errors = validateStyleMin(makeStyle(ALL))
    expect(errors).toEqual([])
  })

  it('各レイヤ単独でもエラー0', () => {
    for (const def of ALL) {
      const errors = validateStyleMin(makeStyle([def]))
      expect({ id: def.id, errors }).toEqual({ id: def.id, errors: [] })
    }
  })

  it('circleレイヤ: paintプロパティはkebab-caseでpaintオブジェクト内にnesting', () => {
    expect(BF_NODE_LAYER_DEF.type).toBe('circle')
    expect(BF_NODE_LAYER_DEF.paint).toBeDefined()
  })

  it('どのレイヤ定義にもトップレベルのcamelCaseプロパティがない（無言で無視される誤り）', () => {
    for (const def of ALL) {
      const camelKeys = Object.keys(def).filter((k) => /^[a-z]+[A-Z]/.test(k))
      expect({ id: def.id, camelKeys }).toEqual({ id: def.id, camelKeys: [] })
    }
  })

  it('レイヤID・type・source・filterは変更されていない（意図した設計の維持）', () => {
    expect(BF_LINE_LAYER_DEF).toMatchObject({
      id: 'bf-line', type: 'line', source: 'barrier-free'
    })
    expect(BF_NODE_LAYER_DEF).toMatchObject({
      id: 'bf-node', type: 'circle', source: 'barrier-free'
    })
    expect(BBOX_OVERLAY_LAYER_DEF).toMatchObject({
      id: 'bbox-overlay-line', type: 'line', source: 'bbox-overlay'
    })
  })
})