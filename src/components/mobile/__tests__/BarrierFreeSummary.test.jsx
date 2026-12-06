// @vitest-environment jsdom
/**
 * バリアフリー検索 — データの充実度（BarrierFreeSummary）の表示テスト
 *
 * - 歩道（way）が0件のときは非表示（null）
 * - 割合（登録あり%）と内訳（あり/なし/未記録の件数と%）が表示される
 * - 延長行は lengthM が数値の歩道があるときだけ表示される
 */
import React from 'react'
import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import { render, screen, cleanup, fireEvent } from '@testing-library/react'
import BarrierFreeSummary from '../BarrierFreeSummary'

// toStandardResults（barrierFreeResults.js）の出力形状を模した標準結果の生成ヘルパ
// 既定の way は歩道（highway=footway）として扱う（#70 で歩道集計の対象は歩道・歩行者用通路のみ）
const way = (id, { tactile = null, lengthM = null, tags = { highway: 'footway' } } = {}) => ({
  id,
  type: 'way',
  tags,
  lat: 34.67,
  lon: 135.48,
  name: tags.name || null,
  osmId: `way/${id}`,
  bf: { kind: 'way', tactile, lengthM, kerb: null, hasSound: false, hasVibration: false, geometry: [] }
})

const node = (id, { tags = {}, hasSound = false, hasVibration = false } = {}) => ({
  id,
  type: 'node',
  tags,
  lat: 34.67,
  lon: 135.48,
  name: tags.name || null,
  osmId: `node/${id}`,
  bf: { kind: 'node', tactile: null, lengthM: null, kerb: null, hasSound, hasVibration, geometry: [135.48, 34.67] }
})

afterEach(() => cleanup())

// 初期は折り畳まれているため、本文を検証するテストでは見出しボタンで展開してから返す
const renderExpanded = (results) => {
  const utils = render(<BarrierFreeSummary results={results} />)
  fireEvent.click(screen.getByRole('button', { name: /データの充実度（参考）/ }))
  return utils
}

describe('BarrierFreeSummary: 非表示条件', () => {
  it('歩道（way）が0件（ノードのみ）のときは表示しない', () => {
    const { container } = render(<BarrierFreeSummary results={[
      node(1, { tags: { barrier: 'kerb' } }),
      node(2, { hasSound: true })
    ]} />)
    expect(container.firstChild).toBeNull()
  })

  it('空配列・null・undefined でも表示しない', () => {
    expect(render(<BarrierFreeSummary results={[]} />).container.firstChild).toBeNull()
    expect(render(<BarrierFreeSummary results={null} />).container.firstChild).toBeNull()
    expect(render(<BarrierFreeSummary results={undefined} />).container.firstChild).toBeNull()
  })
})

describe('BarrierFreeSummary: 割合と内訳の表示', () => {
  it('歩道があるときは見出し・登録率・内訳（件数と%）が表示される', () => {
    // yes 2 / no 1 / unknown 1 → 登録あり 3 件（60%）
    const results = [
      way(1, { tactile: 'yes' }),
      way(2, { tactile: 'yes' }),
      way(3, { tactile: 'no' }),
      way(4, { tactile: null }),
      node(5, { hasSound: true }),
      node(6, { tags: { barrier: 'kerb' } })
    ]
    renderExpanded(results)

    expect(screen.getByText('データの充実度（参考）')).toBeTruthy()
    expect(screen.getByText('歩道・歩行者用通路 4 件のうち点字ブロック登録あり 3 件（75%）')).toBeTruthy()
    // 内訳: あり 2 件（50%）・なし 1 件（25%）・未記録 1 件（25%）
    expect(screen.getByText('あり 2 件（50%）・なし 1 件（25%）・未記録 1 件（25%）')).toBeTruthy()
    // 信号・縁石行: signal 1 件・縁石 1 件
    expect(screen.getByText('音声・振動案内信号 1 件・縁石 1 件')).toBeTruthy()
    // 注記
    expect(screen.getByText(/この範囲で取得したデータだけの集計です/)).toBeTruthy()
  })

  it('割合は整数%に丸める（端数は切り捨て・四捨五入の流儀で丸め）', () => {
    // yes 1 / unknown 2 → 登録あり 1 件（1/3 = 33.3% → 33%）
    const results = [way(1, { tactile: 'yes' }), way(2, { tactile: null }), way(3, { tactile: null })]
    renderExpanded(results)
    expect(screen.getByText('歩道・歩行者用通路 3 件のうち点字ブロック登録あり 1 件（33%）')).toBeTruthy()
  })
})

describe('BarrierFreeSummary: 延長行の有無', () => {
  it('lengthM が数値の歩道があるときは延長行を表示する（m 表示）', () => {
    // yesLengthM = 150（way1 150 + way2 0? いや way2 は yes だが lengthM あり 50 → 合計 200）
    const results = [
      way(1, { tactile: 'yes', lengthM: 150 }),
      way(2, { tactile: 'yes', lengthM: 50 }),
      way(3, { tactile: 'no', lengthM: 200 })
    ]
    renderExpanded(results)
    // totalLengthM = 400, yesLengthM = 200 → 200/400 = 50%
    expect(screen.getByText('点字ブロックありの延長: 約200 m（歩道・歩行者用通路全体の 50%）')).toBeTruthy()
  })

  it('延長が 1000 m 以上なら km 換算で表示する', () => {
    const results = [
      way(1, { tactile: 'yes', lengthM: 1500 }),
      way(2, { tactile: 'yes', lengthM: 1000 })
    ]
    renderExpanded(results)
    // yesLengthM = 2500 → 約2.5 km（totalLengthM = 2500 → 100%）
    expect(screen.getByText('点字ブロックありの延長: 約2.5 km（歩道・歩行者用通路全体の 100%）')).toBeTruthy()
  })

  it('lengthM が数値の歩道が無ければ延長行を表示しない', () => {
    const results = [
      way(1, { tactile: 'yes', lengthM: null }),
      way(2, { tactile: 'no', lengthM: null })
    ]
    renderExpanded(results)
    expect(screen.queryByText(/点字ブロックありの延長/)).toBeNull()
  })
})

describe('BarrierFreeSummary: 積み上げ横バー', () => {
  it('該当が0件の区画は描画しない', () => {
    const results = [way(1, { tactile: 'yes' }), way(2, { tactile: 'yes' })]
    renderExpanded(results)
    const bar = screen.getByRole('img', { name: /点字ブロックの内訳/ })
    // yes のみなので区画は1つ
    expect(bar.querySelectorAll('div')).toHaveLength(1)
  })
})

describe('BarrierFreeSummary: 対応施設（車椅子）のデータ登録状況 (#70)', () => {
  // 対応施設グループ（トイレ系）のノード生成（bf を持つ）
  const facility = (id, wheelchair) =>
    node(id, { tags: wheelchair != null ? { amenity: 'toilets', wheelchair } : { amenity: 'toilets' } })

  it('対応施設があるときは見出しと件数で登録状況を表示する', () => {
    // 対応 2 / 条件付き 1 / 非対応 1 / 未登録 1 → 対応施設 5 件
    const results = [
      facility(1, 'yes'),
      facility(2, 'yes'),
      facility(3, 'limited'),
      facility(4, 'no'),
      facility(5)
    ]
    renderExpanded(results)
    expect(screen.getByText('施設（車椅子）のデータ登録状況')).toBeTruthy()
    expect(screen.getByText('施設 5 件のうち、対応 2 件・条件付き 1 件・非対応 1 件・未登録 1 件')).toBeTruthy()
    // 「地域の全施設を意味しません」の注記
    expect(screen.getByText(/地域の全施設を意味しません/)).toBeTruthy()
  })

  it('歩道が0件でも対応施設があれば表示する（歩道行は出ない）', () => {
    const results = [facility(1, 'yes'), facility(2, 'no')]
    renderExpanded(results)
    expect(screen.getByText('施設（車椅子）のデータ登録状況')).toBeTruthy()
    expect(screen.getByText('施設 2 件のうち、対応 1 件・条件付き 0 件・非対応 1 件・未登録 0 件')).toBeTruthy()
    expect(screen.queryByText(/歩道 .* 件のうち点字ブロック登録あり/)).toBeNull()
  })

  it('対応施設が0件（歩道のみ）のときは登録状況セクションを表示しない', () => {
    const results = [way(1, { tactile: 'yes', tags: { highway: 'footway' } }), way(2, { tactile: 'no', tags: { highway: 'footway' } })]
    renderExpanded(results)
    expect(screen.queryByText('施設（車椅子）のデータ登録状況')).toBeNull()
  })

  it('歩道と対応施設がともにあるときは両方を表示する', () => {
    const results = [
      way(1, { tactile: 'yes', tags: { highway: 'footway' } }),
      facility(1, 'yes')
    ]
    renderExpanded(results)
    expect(screen.getByText('施設（車椅子）のデータ登録状況')).toBeTruthy()
    expect(screen.getByText('施設 1 件のうち、対応 1 件・条件付き 0 件・非対応 0 件・未登録 0 件')).toBeTruthy()
    expect(screen.getByText('歩道・歩行者用通路 1 件のうち点字ブロック登録あり 1 件（100%）')).toBeTruthy()
  })

  it('#70: 歩道以外の way（トイレ・階段等）は歩道の集計に入らない（歩道行は出ない）', () => {
    const results = [
      way(1, { tactile: 'yes', lengthM: 100, tags: { amenity: 'toilets' } }),
      way(2, { tactile: 'no', lengthM: 50, tags: { highway: 'steps' } })
    ]
    renderExpanded(results)
    // 歩道・歩行者用通路は 0 件 → 歩道行・延長行は出ない
    expect(screen.queryByText(/歩道 .* 件のうち点字ブロック登録あり/)).toBeNull()
    expect(screen.queryByText(/点字ブロックありの延長/)).toBeNull()
  })
})

describe('BarrierFreeSummary: 折り畳み', () => {
  it('初期は折り畳まれていて、見出しボタンで開閉できる', () => {
    render(<BarrierFreeSummary results={[way(1, { tactile: 'yes' })]} />)
    const toggle = screen.getByRole('button', { name: /データの充実度（参考）/ })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText(/点字ブロック登録あり/)).toBeNull()
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByText(/点字ブロック登録あり/)).toBeTruthy()
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText(/点字ブロック登録あり/)).toBeNull()
  })
})
