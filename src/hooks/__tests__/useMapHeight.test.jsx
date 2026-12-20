// @vitest-environment jsdom
/**
 * useMapHeight: 地図高さ調整の共通フックの単体テスト
 * （検索タブ・検索結果・メモ帳・公開マップの地図高さハンドルで共用）
 *
 * 汎用フック useDraggableHeight 之上の地図向け配線が統一されていることを検証する:
 * - 調整範囲が全画面共通の 160〜480px（汎用フックの既定 max 800 を上書き）
 * - handleProps にハンドル見た目の共通className（map-height-handle）と
 *   role/aria が含まれる（<MapDragHandle {...handleProps} /> でそのまま共通化）
 * - 高さ変更時に mapRef.current.resize() が呼ばれる（MapLibre 描画の追随）
 * - 保存（localStorage）と読み戻し。範囲外保存値は既定高さにフォールバック
 * - measureRendered 時は containerRef の実際の高さ（clientHeight）を起点にする
 *
 * 描画込みの統合検証は mapHeightDrag.test.jsx（検索タブ）と
 * MobileResultsMapDrag.test.jsx（検索結果・メモ帳マップ）が担当。
 */
import { describe, it, expect, beforeEach, vi } from 'vitest'
import { renderHook, act } from '@testing-library/react'
import { useMapHeight, MAP_HEIGHT_MIN, MAP_HEIGHT_MAX, MAP_HEIGHT_HANDLE_CLASS } from '../useMapHeight'

const STORAGE_KEY = 'mapHeight.useMapHeightTest'

const arrowKey = (key) => ({ key, preventDefault: () => {} })

describe('useMapHeight', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('保存値が無いときは defaultHeight を初期高さとして使う', () => {
    const { result } = renderHook(() => useMapHeight({ defaultHeight: 240 }))
    expect(result.current.height).toBe(240)
    expect(result.current.containerStyle).toEqual({ height: '240px' })
  })

  it('調整範囲は全画面共通の160〜480px（汎用フックの既定max800を上書き）', () => {
    const { result } = renderHook(() => useMapHeight({ defaultHeight: 240 }))
    const { handleProps } = result.current
    expect(handleProps['aria-valuemin']).toBe(MAP_HEIGHT_MIN)
    expect(MAP_HEIGHT_MIN).toBe(160)
    expect(handleProps['aria-valuemax']).toBe(MAP_HEIGHT_MAX)
    expect(MAP_HEIGHT_MAX).toBe(480)
    // 上限: ArrowDown を連打すると 480px で頭打ち（汎用フック既定なら800まで）
    // handleProps は再レンダーごとに新しいクロージャなので都度取得する
    for (let i = 0; i < 20; i++) {
      act(() => { result.current.handleProps.onKeyDown(arrowKey('ArrowDown')) })
    }
    expect(result.current.height).toBe(480)
    // 下限: ArrowUp を連打すると 160px で頭打ち
    for (let i = 0; i < 30; i++) {
      act(() => { result.current.handleProps.onKeyDown(arrowKey('ArrowUp')) })
    }
    expect(result.current.height).toBe(160)
  })

  it('handleProps にハンドルの共通classNameとrole/ariaが含まれる', () => {
    const { result } = renderHook(() => useMapHeight({ defaultHeight: 200 }))
    const { handleProps } = result.current
    // className は handleProps 経由で配る（呼び出し側の重複排除・見た目の統一）
    expect(handleProps.className).toBe(MAP_HEIGHT_HANDLE_CLASS)
    expect(MAP_HEIGHT_HANDLE_CLASS).toBe('map-height-handle')
    expect(handleProps.role).toBe('separator')
    expect(handleProps['aria-orientation']).toBe('horizontal')
    expect(handleProps['aria-label']).toBe('地図の高さ')
    expect(typeof handleProps.onPointerDown).toBe('function')
    expect(typeof handleProps.onPointerMove).toBe('function')
    expect(typeof handleProps.onPointerUp).toBe('function')
    expect(typeof handleProps.onKeyDown).toBe('function')
  })

  it('高さ変更すると mapRef.current.resize() が呼ばれる（描画の追随）', () => {
    const resize = vi.fn()
    const mapRef = { current: { resize } }
    const { result } = renderHook(() => useMapHeight({ defaultHeight: 240, mapRef }))
    act(() => { result.current.handleProps.onKeyDown(arrowKey('ArrowDown')) })
    expect(resize).toHaveBeenCalledTimes(1)
    expect(result.current.height).toBe(272) // 240 + 32
  })

  it('マップ未生成（mapRef.current が null）でも例外にならず高さだけ変わる', () => {
    const { result } = renderHook(() => useMapHeight({ defaultHeight: 240, mapRef: { current: null } }))
    expect(() => act(() => { result.current.handleProps.onKeyDown(arrowKey('ArrowDown')) })).not.toThrow()
    expect(result.current.height).toBe(272)
  })

  it('mapRef 未指定でも例外にならない', () => {
    const { result } = renderHook(() => useMapHeight({ defaultHeight: 240 }))
    expect(() => act(() => { result.current.handleProps.onKeyDown(arrowKey('ArrowDown')) })).not.toThrow()
  })

  it('高さ変更を localStorage に保存し、再マウントで読み戻す（保存の統一）', () => {
    const { result } = renderHook(() => useMapHeight({ defaultHeight: 240, storageKey: STORAGE_KEY }))
    act(() => { result.current.handleProps.onKeyDown(arrowKey('ArrowDown')) })
    expect(localStorage.getItem(STORAGE_KEY)).toBe('272')
    // 再マウント（画面を閉じて開き直ぐれ）では保存値が初期高さになる
    const remount = renderHook(() => useMapHeight({ defaultHeight: 240, storageKey: STORAGE_KEY }))
    expect(remount.result.current.height).toBe(272)
  })

  it('保存値が共通範囲（160〜480px）外なら defaultHeight にフォールバック', () => {
    localStorage.setItem(STORAGE_KEY, '9999') // MAP_HEIGHT_MAX（480）を超える
    const { result } = renderHook(() => useMapHeight({ defaultHeight: 240, storageKey: STORAGE_KEY }))
    expect(result.current.height).toBe(240)
  })

  it('measureRendered 指定時は containerRef の実際の高さをドラッグの起点にする', () => {
    const { result } = renderHook(() => useMapHeight({ defaultHeight: 200, measureRendered: true }))
    expect(result.current.containerRef.current).toBe(null)
    // CSS で高さ制限され実際に 300px で描画されている状況を模す
    result.current.containerRef.current = { clientHeight: 300 }
    act(() => { result.current.handleProps.onKeyDown(arrowKey('ArrowDown')) })
    expect(result.current.height).toBe(332) // 300 + 32（state の200ではない）
  })

  it('measureRendered 未指定でも containerRef は返る（未使用でも破損しない）', () => {
    const { result } = renderHook(() => useMapHeight({ defaultHeight: 240 }))
    expect(result.current.containerRef).toBeDefined()
    expect(result.current.containerRef.current).toBe(null)
  })

  it('handleMapResize を直接呼んでも map.resize() に追随する', () => {
    const resize = vi.fn()
    const { result } = renderHook(() => useMapHeight({ defaultHeight: 240, mapRef: { current: { resize } } }))
    act(() => { result.current.handleMapResize() })
    expect(resize).toHaveBeenCalledTimes(1)
  })
})