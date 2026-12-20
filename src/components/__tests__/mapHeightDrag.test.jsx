// @vitest-environment jsdom
/**
 * 地図高さドラッグハンドル（useDraggableHeight）の統合テスト
 *
 * 旧PC専用レイアウト（SearchTabContent）は廃止され、PCはモバイルと同じシェル
 * （MobileShell / MobileSearchTab）を中央寄せmax-widthコンテナ内で表示する。
 * 地図の描画・高さドラッグはモバイル・PC共通の MobileSearchTab 内の実装になる。
 *
 * - PC幅（matchMedia matches=false）とモバイル幅（matches=true）の両方で
 *   MobileSearchTab（地図モード）を描画し、共通の挙動を検証する:
 *   - ハンドル（role=separator）は地図コンテナの直後に描画され、
 *     地図コンテナは既定の高さクラス（h-[240px]）のまま
 *   - (map-height-bar-remove) 「地図の高さ」バーは廃止済み: ハンドルは
 *     グリップのみの最小ハンドル（map-height-handle）。可见テキスト「地図の高さ」
 *     は無く、高さ調整はハンドルのドラッグで従来どおり可能
 *     （drag-handle-cmm-height: 見た目はCMM風の12pxの薄い帯＋吊り下がりtabs。
 *     タップ領域は疑似要素で確保）
 *   - ハンドルをドラッグすると、地図コンテナの高さがインラインstyleで
 *     上書きされる（既定クラスは維持）
 *   - 初期状態からコンテナのインラインstyleに明示的なpx（既定高さ240px）が入る
 *     （既定クラス h-[240px] とdefaultHeightが一致しているため初期表示は不変）
 * - 地図の表示/非表示は view で制御される（トップ表示では非表示、フォームでは表示）:
 *   (#xx) フォームは常に地図モード（ソース切替タブは撤去済み）のため、
 *   searchSource が municipality のままでもフォームでは地図は表示される
 *   （いずれもマウントは維持され、hidden 属性で切替）
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, fireEvent, act, cleanup } from '@testing-library/react'
import { AppContext } from '../../context/AppContext'
import { createInitialState } from '../../state/appReducer'
import MobileSearchTab from '../mobile/MobileSearchTab'

const mockState = vi.hoisted(() => ({ api: null }))
vi.mock('maplibre-gl', async () => {
  const mod = await import('../../test/maplibreMock')
  mockState.api = mod.createMapLibreMock({ autoLoad: false })
  return mockState.api
})

class MockResizeObserver { observe() {} unobserve() {} disconnect() {} }

// このファイルは地図高さドラッグのテストなので、searchSource を 'map' に固定する
const mapState = () => ({ ...createInitialState(), searchSource: 'map' })

// matchMediaスタブ（幅の切替を制御）
function setMatchMedia(matches) {
  window.matchMedia = () => ({
    matches,
    media: '(max-width: 1023.98px)',
    addEventListener: () => {},
    removeEventListener: () => {},
  })
}

beforeEach(() => {
  global.ResizeObserver = global.ResizeObserver || MockResizeObserver
  setMatchMedia(false)
  if (mockState.api) mockState.api.resetState()
  // 自治体モードの再レンダでMunicipalitySearchがmunicipalities.jsonをfetchする。
  // 空配列の妥当なpayloadを返すことで、data.municipalities未定義によるクラッシュを避ける。
  global.fetch = vi.fn(async (url) => {
    if (String(url).includes('municipalities.json')) {
      return { ok: true, json: async () => ({ count: 0, source: 'test-fixture', municipalities: [] }) }
    }
    return { ok: true, json: async () => ({}) }
  })
  // ドラッグで高さの保存（localStorage）が起きるため、テスト間で隔離する
  localStorage.clear()
})

afterEach(() => {
  cleanup()
  vi.clearAllMocks()
  localStorage.clear()
})

const renderInContext = (view, state) =>
  render(
    <AppContext.Provider value={{ state, dispatch: vi.fn() }}>
      {view}
    </AppContext.Provider>
  )

// 地図コンテナを特定する（MapViewのabsolute容器の親div＝高さクラスを持つコンテナ）
const mapContainerOf = (view) => {
  const mapRoot = view.container.querySelector('.absolute.inset-0')
  return mapRoot ? mapRoot.parentElement : null
}

describe('PC幅（>=1024px・matches=false）: 共通コンポーネントの地図高さドラッグ', () => {
  it('地図コンテナの直後にドラッグハンドルが描画され、既定の高さクラスは維持される', () => {
    const view = renderInContext(
      <MobileSearchTab view="form" onViewResults={vi.fn()} />,
      mapState()
    )
    const mapContainer = mapContainerOf(view)
    expect(mapContainer).toBeTruthy()
    expect(mapContainer.className).toMatch(/h-\[240px\]/)

    const handle = view.container.querySelector('[role="separator"][aria-orientation="horizontal"]')
    expect(handle).toBeTruthy()
    // 地図コンテナの直後の兄弟要素
    expect(handle.previousElementSibling).toBe(mapContainer)
  })

  it('「地図の高さ」バーは廃止され、ハンドルはグリップのみの最小ハンドル（ドラッグ調整は維持）', () => {
    const view = renderInContext(
      <MobileSearchTab view="form" onViewResults={vi.fn()} />,
      mapState()
    )
    // 可见テキスト「地図の高さ」は無い（バー削除。aria-label はアクセシビリティのため残る）
    expect(view.container.textContent).not.toContain('地図の高さ')
    const handle = view.container.querySelector('[role="separator"][aria-orientation="horizontal"]')
    expect(handle).toBeTruthy()
    expect(handle.getAttribute('aria-label')).toBe('地図の高さ')
    expect(handle.className).toMatch(/map-height-handle/)
  })

  it('上下の矢印キーで地図の高さを変更できる', () => {
    const view = renderInContext(
      <MobileSearchTab view="form" onViewResults={vi.fn()} />,
      mapState()
    )
    const handle = view.getByRole('separator', { hidden: true })
    expect(handle.tabIndex).toBe(0)
    fireEvent.keyDown(handle, { key: 'ArrowDown' })
    expect(mapContainerOf(view).style.height).toBe('272px')
    fireEvent.keyDown(handle, { key: 'ArrowUp' })
    expect(mapContainerOf(view).style.height).toBe('240px')
  })

  it('ハンドルをドラッグすると地図コンテナの高さがインラインstyleで上書きされる', () => {
    const view = renderInContext(
      <MobileSearchTab view="form" onViewResults={vi.fn()} />,
      mapState()
    )
    const mapContainer = mapContainerOf(view)
    const handle = view.container.querySelector('[role="separator"][aria-orientation="horizontal"]')
    // 初期状態から明示的なpx（既定240px）が入る
    expect(mapContainer.style.height).toBe('240px')

    act(() => {
      fireEvent.pointerDown(handle, { isPrimary: true, clientY: 300 })
      fireEvent.pointerMove(handle, { clientY: 400 }) // 100px下（ハンドル＝地図下端なので増大）
      fireEvent.pointerUp(handle)
    })
    expect(mapContainer.style.height).toBe('340px')
    // 既定クラスは維持（上書きはstyleのみ）
    expect(mapContainer.className).toMatch(/h-\[240px\]/)
    // MapLibreの描画が追随（map.resize() が呼ばれる）
    const map = mockState.api._state.maps[0]
    expect(map).toBeTruthy()
    expect(map._calls.some((c) => c.name === 'resize')).toBe(true)
  })

  it('クランプ: ドラッグで高さは範囲外へ行かず境界で止まる', () => {
    const view = renderInContext(
      <MobileSearchTab view="form" onViewResults={vi.fn()} />,
      mapState()
    )
    const mapContainer = mapContainerOf(view)
    const handle = view.container.querySelector('[role="separator"][aria-orientation="horizontal"]')
    const heightPx = () => parseFloat(mapContainer.style.height)
    const initialHeight = heightPx()

    // 上限方向: 大きく下方向ドラッグ。全移動では上限を越えるはずだが、境界で止まる
    // （高さの増加量がドラッグ量より小さいことで、固定値なしにクランプを確認）
    const downDelta = 500 - 259
    act(() => {
      fireEvent.pointerDown(handle, { isPrimary: true, clientY: 259 })
      fireEvent.pointerMove(handle, { clientY: 500 })
      fireEvent.pointerUp(handle)
    })
    const afterDown = heightPx()
    expect(afterDown).toBeGreaterThanOrEqual(initialHeight) // ドラッグで増える（上限で止まる）
    expect(afterDown).toBeLessThan(initialHeight + downDelta) // ドラッグ量より小さい増加＝クランプ

    // 下限方向: 大きく上方向ドラッグ。全移動では下限を下回るはずだが、境界で止まる
    const upDelta = 421 - 100
    act(() => {
      fireEvent.pointerDown(handle, { isPrimary: true, clientY: 421 })
      fireEvent.pointerMove(handle, { clientY: 100 })
      fireEvent.pointerUp(handle)
    })
    const afterUp = heightPx()
    expect(afterUp).toBeLessThanOrEqual(afterDown) // ドラッグで減る（下限で止まる）
    expect(afterUp).toBeGreaterThan(afterDown - upDelta) // ドラッグ量より小さい減少＝クランプ
  })
})

describe('モバイル幅（<1024px・matches=true）: MobileSearchTab・地図モード', () => {
  beforeEach(() => {
    setMatchMedia(true)
  })

  it('地図コンテナの直後にドラッグハンドルが描画され、既定の高さクラスは維持される', () => {
    const view = renderInContext(
      <MobileSearchTab view="form" onViewResults={vi.fn()} />,
      mapState() // searchSource: 'map'（地図モード）
    )
    const mapContainer = mapContainerOf(view)
    expect(mapContainer).toBeTruthy()
    expect(mapContainer.className).toMatch(/h-\[240px\]/)

    const handle = view.container.querySelector('[role="separator"][aria-orientation="horizontal"]')
    expect(handle).toBeTruthy()
    expect(handle.previousElementSibling).toBe(mapContainer)
  })

  it('ハンドルをドラッグすると地図コンテナの高さがインラインstyleで上書きされる', () => {
    const view = renderInContext(
      <MobileSearchTab view="form" onViewResults={vi.fn()} />,
      mapState()
    )
    const mapContainer = mapContainerOf(view)
    const handle = view.container.querySelector('[role="separator"][aria-orientation="horizontal"]')
    // 初期状態から明示的なpx（既定240px）が入る
    expect(mapContainer.style.height).toBe('240px')

    act(() => {
      fireEvent.pointerDown(handle, { isPrimary: true, clientY: 200 })
      fireEvent.pointerMove(handle, { clientY: 300 }) // 100px下（ハンドル＝地図下端なので増大）
      fireEvent.pointerUp(handle)
    })
    expect(mapContainer.style.height).toBe('340px')
    expect(mapContainer.className).toMatch(/h-\[240px\]/)
    // MapLibreの描画が追随（map.resize() が呼ばれる）
    const map = mockState.api._state.maps[0]
    expect(map).toBeTruthy()
    expect(map._calls.some((c) => c.name === 'resize')).toBe(true)
  })

  it('モバイル: ドラッグで高さは範囲外へ行かず境界で止まる', () => {
    const view = renderInContext(
      <MobileSearchTab view="form" onViewResults={vi.fn()} />,
      mapState()
    )
    const mapContainer = mapContainerOf(view)
    const handle = view.container.querySelector('[role="separator"][aria-orientation="horizontal"]')
    const heightPx = () => parseFloat(mapContainer.style.height)
    const initialHeight = heightPx()

    // 上限方向: 大きく下方向ドラッグ。全移動では上限を越えるはずだが、境界で止まる
    // （高さの増加量がドラッグ量より小さいことで、固定値なしにクランプを確認）
    const downDelta = 500 - 259
    act(() => {
      fireEvent.pointerDown(handle, { isPrimary: true, clientY: 259 })
      fireEvent.pointerMove(handle, { clientY: 500 })
      fireEvent.pointerUp(handle)
    })
    const afterDown = heightPx()
    expect(afterDown).toBeGreaterThanOrEqual(initialHeight) // ドラッグで増える（上限で止まる）
    expect(afterDown).toBeLessThan(initialHeight + downDelta) // ドラッグ量より小さい増加＝クランプ

    // 下限方向: 大きく上方向ドラッグ。全移動では下限を下回るはずだが、境界で止まる
    const upDelta = 421 - 100
    act(() => {
      fireEvent.pointerDown(handle, { isPrimary: true, clientY: 421 })
      fireEvent.pointerMove(handle, { clientY: 100 })
      fireEvent.pointerUp(handle)
    })
    const afterUp = heightPx()
    expect(afterUp).toBeLessThanOrEqual(afterDown) // ドラッグで減る（下限で止まる）
    expect(afterUp).toBeGreaterThan(afterDown - upDelta) // ドラッグ量より小さい減少＝クランプ
  })
})
