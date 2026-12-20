// @vitest-environment jsdom
/**
 * (Issue #77 第1段階-2) LocalFacilityAddPanel:
 * - 位置選択: マップ中心にマーカーを置き、ドラッグ/ピンチで移動（moveイベントで中心を通知）
 *   「この位置で登録」はマップのload後に有効になる
 * - フォーム: 名称必須（空で保存すると保存せずエラー表示）、種別セレクトは
 *   barrier_free を除外し、種別は primaryTagForCategory の代表タグとして tags に書き込む
 * - 保存: createLocalFacility で type 'local' を作り、選択した冊子へ追加（addLocal）。
 *   成功時は onSaved(name, bookId) + onClose() を呼び、パネルが閉じる
 * - 「位置を直す」は位置選択ステップに戻り、マップは再作成しない
 * - 登録先冊子: defaultBookId が 'all' の場合は登録先冊子（useRegistrationBook）へフォールバック
 * - 入口ボタン: MobileListTab（結果0件でも固定領域に常表示）と MemochoSection（見出し横）
 */
import React, { useState } from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, waitFor, cleanup } from '@testing-library/react'
import LocalFacilityAddPanel from '../LocalFacilityAddPanel'
import MemochoSection from '../MemochoSection'
import MobileListTab from '../MobileListTab'
import { AppContext } from '../../../context/AppContext'
import { appReducer, createInitialState } from '../../../state/appReducer'
import { resetMemochoStore } from '../../../hooks/useMemocho'
import { resetScrapbooksStore } from '../../../hooks/useScrapbooks'
import { resetRegistrationBookStore } from '../../../hooks/useRegistrationBook'
import { MEMOCHO_STORAGE_KEY, loadMemocho, activeItems, isLocalFacility } from '../../../utils/memocho'
import { SCRAPBOOKS_STORAGE_KEY } from '../../../utils/scrapbooks'
import { REGISTRATION_BOOK_STORAGE_KEY } from '../../../hooks/useRegistrationBook'
import { getSubmissionLink } from '../../../utils/guildSubmissionStore'

// MapLibre GLはWebGLが必要でjsdomでは初期化できないためモジュール全体をモックする
const mockState = vi.hoisted(() => ({ api: null }))
vi.mock('maplibre-gl', async () => {
  const mod = await import('../../../test/maplibreMock')
  mockState.api = mod.createMapLibreMock()
  return mockState.api
})

vi.mock('../../../utils/mapCapture', () => ({
  captureMapImage: vi.fn(async () => 'data:image/jpeg;base64,QUJD'),
}))

function renderPanel(props = {}) {
  return render(
    <LocalFacilityAddPanel
      initialCenter={[135.5, 34.8]}
      onClose={vi.fn()}
      onSaved={vi.fn()}
      {...props}
    />
  )
}

// MobileListTab を AppContext で包んで描画（検索結果画面の入口ボタン検証用）
function ListTabHarness({ preActions = [] }) {
  const [state, rawDispatch] = React.useReducer(
    appReducer,
    preActions,
    (acts) => acts.reduce((s, a) => appReducer(s, a), createInitialState())
  )
  return (
    <AppContext.Provider value={{ state, dispatch: rawDispatch }}>
      <MobileListTab />
    </AppContext.Provider>
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  if (mockState.api) mockState.api.resetState()
  resetMemochoStore()
  resetScrapbooksStore()
  resetRegistrationBookStore()
})
afterEach(() => cleanup())

describe('LocalFacilityAddPanel: 位置選択ステップ', () => {
  it('追加モードでは地図の上に注意事項を表示する', () => {
    renderPanel()
    const notice = screen.getByText('検索しても見つからない場合は手動登録します')
    const map = screen.getByRole('img', { name: '位置選択マップ' })
    expect(map).toBeTruthy()
    expect(notice.compareDocumentPosition(map) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('編集モードでは位置選択に戻っても注意事項を表示しない', () => {
    renderPanel({ facility: { type: 'local', id: 'test-local', name: '手動登録施設', lat: 34.8, lon: 135.5, tags: {} } })
    expect(screen.getByRole('dialog', { name: '施設情報を編集' })).toBeTruthy()
    expect(screen.queryByText('検索しても見つからない場合は手動登録します')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '位置を直す' }))
    expect(screen.queryByText('検索しても見つからない場合は手動登録します')).toBeNull()
  })

  it('マップは initialCenter を中心に生成され、load後に「この位置で登録」が有効になる', async () => {
    renderPanel()
    const map = mockState.api._state.maps[0]
    expect(map).toBeTruthy()
    expect(map._options.center).toEqual([135.5, 34.8])
    expect(map._options.zoom).toBe(15)
    // マーカーは中心に置かれる
    const marker = mockState.api._state.markers[0]
    expect(marker._lngLat).toEqual([135.5, 34.8])
    // load（モックはマイクロタスクで自動発火）を待つとボタンが有効になる
    const btn = screen.getByRole('button', { name: 'この位置で登録' })
    await waitFor(() => expect(btn.disabled).toBe(false))
  })

  it('現在地ボタンは追従しない（trackUserLocation: false。位置ピッカーなので変更しない）', () => {
    renderPanel()
    // 閲覧地図（MapView / MobileResultsMap）は 2026-12-20 に追従方式へ変更したが、
    // 位置選択ピッカーは選ぶ位置がユーザー操作で決まるため追従にしない（意図的な除外）。
    const geo = mockState.api._state.controls.find((c) => 'trackUserLocation' in (c._options || {}))
    expect(geo).toBeTruthy()
    expect(geo._options.trackUserLocation).toBe(false)
  })

  it('initialZoom を地図のズームとして引き継ぐ（未指定なら既定 15）', async () => {
    renderPanel({ initialZoom: 11 })
    expect(mockState.api._state.maps[0]._options.zoom).toBe(11)
    cleanup()
    renderPanel({ initialZoom: '不正な値' })
    expect(mockState.api._state.maps.at(-1)._options.zoom).toBe(15)
  })

  it('initialCenter が無ければ日本全体（[138, 36] zoom 4）で開く（大阪フォールバック廃止）', async () => {
    // テスト環境（jsdom）には navigator.permissions が無く、現在地は試みない
    renderPanel({ initialCenter: null })
    const map = mockState.api._state.maps[0]
    expect(map._options.center).toEqual([138, 36])
    expect(map._options.zoom).toBe(4)
  })

  it('initialCenter が無く現在地許可が既に与え済みなら現在地へ寄せる（許可ダイアログを強制しない）', async () => {
    const permsDesc = Object.getOwnPropertyDescriptor(navigator, 'permissions')
    const geoDesc = Object.getOwnPropertyDescriptor(navigator, 'geolocation')
    const permsQuery = vi.fn(async () => ({ state: 'granted' }))
    const getCurrentPosition = vi.fn((success) => success({ coords: { latitude: 35.681, longitude: 139.767 } }))
    Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: permsQuery } })
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition } })
    try {
      renderPanel({ initialCenter: null })
      const map = mockState.api._state.maps[0]
      // 許可状態を確認してから現在地を取得する（permissions は非同期）
      await waitFor(() => {
        expect(permsQuery).toHaveBeenCalledWith({ name: 'geolocation' })
        expect(getCurrentPosition).toHaveBeenCalledTimes(1)
      })
      await waitFor(() => expect(map._calls.some((c) => c.name === 'jumpTo')).toBe(true))
      const jump = map._calls.find((c) => c.name === 'jumpTo')
      expect(jump.args[0]).toEqual({ center: [139.767, 35.681] })
      // マーカーも現在地へ追従する
      expect(mockState.api._state.markers.at(-1)._lngLat).toEqual([139.767, 35.681])
    } finally {
      if (permsDesc) Object.defineProperty(navigator, permsDesc)
      else delete navigator.permissions
      if (geoDesc) Object.defineProperty(navigator, geoDesc)
      else delete navigator.geolocation
    }
  })

  it('現在地許可が無ければ現在地を取得せず日本全体のまま', async () => {
    const permsDesc = Object.getOwnPropertyDescriptor(navigator, 'permissions')
    const geoDesc = Object.getOwnPropertyDescriptor(navigator, 'geolocation')
    const getCurrentPosition = vi.fn()
    Object.defineProperty(navigator, 'permissions', { configurable: true, value: { query: vi.fn(async () => ({ state: 'denied' })) } })
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition } })
    try {
      renderPanel({ initialCenter: null })
      await waitFor(() => expect(mockState.api._state.maps[0]).toBeTruthy())
      const map = mockState.api._state.maps[0]
      // 非同期の許可判定が経過するのを待っても取得・移動しない
      await new Promise((r) => setTimeout(r, 0))
      expect(getCurrentPosition).not.toHaveBeenCalled()
      expect(map._calls.some((c) => c.name === 'jumpTo')).toBe(false)
      expect(map._options.center).toEqual([138, 36])
    } finally {
      if (permsDesc) Object.defineProperty(navigator, permsDesc)
      else delete navigator.permissions
      if (geoDesc) Object.defineProperty(navigator, geoDesc)
      else delete navigator.geolocation
    }
  })

  it('PC（sm以上）ではパネル幅が広く、マップ高さもモバイルより大きい', () => {
    renderPanel()
    const dialog = screen.getByRole('dialog', { name: '施設を追加' })
    // 従来 sm:max-w-md → PCで幅を広げた
    expect(dialog.className).toContain('sm:max-w-2xl')
    const map = screen.getByRole('img', { name: '位置選択マップ' })
    expect(map.className).toContain('h-[360px]')
    expect(map.className).toContain('sm:h-[480px]')
  })

  it('move イベントで中心が更新され、マーカーが追従する', async () => {
    renderPanel()
    const map = mockState.api._state.maps[0]
    const marker = mockState.api._state.markers[0]
    map.fire('move')
    expect(marker._lngLat).toEqual([map.getCenter().lng, map.getCenter().lat])
    // 中心が通知されたのでボタンが有効になる
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'この位置で登録' }).disabled).toBe(false)
    )
  })
})

describe('LocalFacilityAddPanel: 情報入力ステップ', () => {
  it('「この位置で登録」でフォームになり、位置が表示される', async () => {
    renderPanel()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'この位置で登録' }).disabled).toBe(false)
    )
    fireEvent.click(screen.getByRole('button', { name: 'この位置で登録' }))
    expect(screen.getByLabelText(/名称/)).toBeTruthy()
    expect(screen.getByRole('combobox', { name: '種別' })).toBeTruthy()
    expect(screen.getByRole('combobox', { name: '登録先冊子' })).toBeTruthy()
    // 緯度・経度の表示（小数5桁）
    expect(screen.getByTestId('local-facility-location').textContent).toBe(
      '緯度 34.80000, 経度 135.50000'
    )
  })

  it('名称が空のときは保存せずエラー表示する', async () => {
    renderPanel()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'この位置で登録' }).disabled).toBe(false)
    )
    fireEvent.click(screen.getByRole('button', { name: 'この位置で登録' }))
    fireEvent.click(screen.getByRole('button', { name: 'スクラップブックに追加' }))
    expect(screen.getByRole('alert').textContent).toBe('名称を入力してください。')
    expect(activeItems(loadMemocho())).toHaveLength(0)
  })

  it('名称・種別を入力して保存すると type=local のアイテムが選択した冊子に入る', async () => {
    renderPanel({ defaultBookId: 'default' })
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'この位置で登録' }).disabled).toBe(false)
    )
    fireEvent.click(screen.getByRole('button', { name: 'この位置で登録' }))

    fireEvent.change(screen.getByLabelText(/名称/), { target: { value: 'テスト喫茶店' } })
    fireEvent.change(
      screen.getByRole('combobox', { name: '種別' }),
      { target: { value: 'cafe' } },
    )
    fireEvent.click(screen.getByRole('button', { name: 'スクラップブックに追加' }))

    const items = activeItems(loadMemocho())
    expect(items).toHaveLength(1)
    const item = items[0]
    expect(isLocalFacility(item)).toBe(true)
    expect(item.type).toBe('local')
    expect(typeof item.id).toBe('string')
    expect(item.id.length).toBeGreaterThan(0)
    expect(item.lat).toBe(34.8)
    expect(item.lon).toBe(135.5)
    expect(item.tags).toMatchObject({ name: 'テスト喫茶店', amenity: 'cafe' })
    expect(item.bookId).toBe('default')
  })

  it('種別未選択のときは保存せずエラー表示する', async () => {
    renderPanel({ defaultBookId: 'default' })
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'この位置で登録' }).disabled).toBe(false)
    )
    fireEvent.click(screen.getByRole('button', { name: 'この位置で登録' }))
    fireEvent.change(screen.getByLabelText(/名称/), { target: { value: '街角の喫茶店' } })
    fireEvent.click(screen.getByRole('button', { name: 'スクラップブックに追加' }))
    expect(screen.getByRole('alert').textContent).toBe('種別を選んでください。')
    expect(activeItems(loadMemocho())).toHaveLength(0)
  })

  it('種別セレクトは barrier_free を含まない', async () => {
    renderPanel()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'この位置で登録' }).disabled).toBe(false)
    )
    fireEvent.click(screen.getByRole('button', { name: 'この位置で登録' }))
    const select = screen.getByRole('combobox', { name: '種別' })
    const labels = Array.from(select.options).map((o) => o.textContent)
    expect(labels).not.toContain('バリアフリー')
    expect(labels).toContain('カフェ')
  })

  it('「位置を直す」で位置選択ステップに戻り、マップは再作成されない', async () => {
    renderPanel()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'この位置で登録' }).disabled).toBe(false)
    )
    fireEvent.click(screen.getByRole('button', { name: 'この位置で登録' }))
    fireEvent.click(screen.getByRole('button', { name: '位置を直す' }))
    expect(screen.getByRole('button', { name: 'この位置で登録' })).toBeTruthy()
    // 位置選択ステップに戻る際にマップが再マウントされる（旧マップは破棄済み）
    expect(mockState.api._state.maps.filter((m) => !m._removed)).toHaveLength(1)
  })

  it('保存成功時は onSaved(name, bookId) と onClose() を呼び、パネルが閉じる', async () => {
    // onClose がパネルのクローズを実行する親を模して描画する
    const onSaved = vi.fn()
    function ClosablePanel() {
      const [open, setOpen] = useState(true)
      return open
        ? <LocalFacilityAddPanel
            initialCenter={[135.5, 34.8]}
            defaultBookId="default"
            onClose={() => setOpen(false)}
            onSaved={onSaved}
          />
        : null
    }
    render(<ClosablePanel />)
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'この位置で登録' }).disabled).toBe(false)
    )
    fireEvent.click(screen.getByRole('button', { name: 'この位置で登録' }))
    fireEvent.change(screen.getByLabelText(/名称/), { target: { value: '保存テスト' } })
    fireEvent.change(screen.getByRole('combobox', { name: '種別' }), { target: { value: 'cafe' } })
    fireEvent.click(screen.getByRole('button', { name: 'スクラップブックに追加' }))
    expect(onSaved).toHaveBeenCalledWith('保存テスト', 'default')
    expect(screen.queryByRole('dialog', { name: '施設を追加' })).toBeNull()
  })

  it('保存成功後にギルドへ匿名送信する（intake を呼び、送信記録を保存）', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: true, status: 201, headers: new Headers(), json: async () => ({ submission_id: 42 }),
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPanel({ defaultBookId: 'default' })
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'この位置で登録' }).disabled).toBe(false)
    )
    fireEvent.click(screen.getByRole('button', { name: 'この位置で登録' }))
    fireEvent.change(screen.getByLabelText(/名称/), { target: { value: '送信テスト' } })
    fireEvent.change(screen.getByRole('combobox', { name: '種別' }), { target: { value: 'cafe' } })
    fireEvent.click(screen.getByRole('button', { name: 'スクラップブックに追加' }))

    const items = activeItems(loadMemocho())
    expect(items).toHaveLength(1)
    const item = items[0]
    // 送信呼び出し（intake エンドポイント、external_id = UUID、匿名）
    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        expect.stringContaining('/submissions/intake?'),
        expect.objectContaining({ method: 'GET', credentials: 'omit', cache: 'no-store' }),
      )
    })
    expect(fetchMock.mock.calls[0][0]).toContain(`external_id=${item.id}`)
    // 送信記録（submission_id）
    expect(getSubmissionLink(item.id)?.submissionId).toBe(42)
    vi.unstubAllGlobals()
  })

  it('保存成功後にギルド送信が失敗してもパネルは閉じる（未送信のまま）', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce({
      ok: false, status: 400, headers: new Headers(), json: async () => ({ error: 'bad' }),
    })
    vi.stubGlobal('fetch', fetchMock)
    renderPanel({ defaultBookId: 'default' })
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'この位置で登録' }).disabled).toBe(false)
    )
    fireEvent.click(screen.getByRole('button', { name: 'この位置で登録' }))
    fireEvent.change(screen.getByLabelText(/名称/), { target: { value: '送信失敗' } })
    fireEvent.change(screen.getByRole('combobox', { name: '種別' }), { target: { value: 'cafe' } })
    fireEvent.click(screen.getByRole('button', { name: 'スクラップブックに追加' }))

    const items = activeItems(loadMemocho())
    expect(items).toHaveLength(1)
    const item = items[0]
    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    // 失敗 → 記録なし（次回の起動時スイープで再試行）
    expect(getSubmissionLink(item.id)).toBeNull()
    vi.unstubAllGlobals()
  })

  it('defaultBookId が "all" のときは登録先冊子へフォールバックする', async () => {
    // 2冊のブック＋登録先冊子='book-2' を事前設定
    localStorage.setItem(SCRAPBOOKS_STORAGE_KEY, JSON.stringify([
      { id: 'default', name: 'デフォルト', createdAt: '2026-01-01T00:00:00.000Z', public: false },
      { id: 'book-2', name: '本B', createdAt: '2026-01-02T00:00:00.000Z', public: false },
    ]))
    resetScrapbooksStore()
    localStorage.setItem(REGISTRATION_BOOK_STORAGE_KEY, 'book-2')
    resetRegistrationBookStore()

    renderPanel({ defaultBookId: 'all' })
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'この位置で登録' }).disabled).toBe(false)
    )
    fireEvent.click(screen.getByRole('button', { name: 'この位置で登録' }))
    const select = screen.getByRole('combobox', { name: '登録先冊子' })
    expect(select.value).toBe('book-2')
  })
})

describe('入口ボタン', () => {
  it('MobileListTab: 結果0件でも入口ボタンが表示され、押下でパネルが開く', () => {
    render(
      <ListTabHarness preActions={[
        { type: 'SET_STATUS', payload: 'success' },
        { type: 'SET_RESULTS', payload: [] },
      ]} />,
    )
    const btn = screen.getByRole('button', { name: '施設を追加' })
    expect(btn.title).toBe('施設を追加')
    expect(btn.textContent).toBe('＋')
    expect(btn.className).toContain('rounded-full')
    expect(btn.className).toContain('absolute')
    // (目立たせる 2026-12-18) 暖色primaryの背景＋縁取り＋影（共通FAB）
    expect(btn.className).toContain('bg-primary-600')
    expect(btn.className).toContain('border-2')
    expect(btn.className).toContain('shadow-lg')
    expect(screen.queryByText('＋ 施設を追加')).toBeNull()
    fireEvent.click(btn)
    expect(screen.getByRole('dialog', { name: '施設を追加' })).toBeTruthy()
  })

  it('MobileListTab: 結果ありの場合も入口ボタンが表示される', () => {
    render(
      <ListTabHarness preActions={[
        { type: 'SET_STATUS', payload: 'success' },
        { type: 'SET_RESULTS', payload: [{ type: 'node', id: 1, name: 'カフェA', lat: 34.8, lon: 135.5, tags: { name: 'カフェA', amenity: 'cafe' } }] },
      ]} />,
    )
    const btn = screen.getByRole('button', { name: '施設を追加' })
    expect(btn.title).toBe('施設を追加')
    expect(btn.textContent).toBe('＋')
    expect(btn.className).toContain('rounded-full')
    expect(btn.className).toContain('absolute')
    // (目立たせる 2026-12-18) 暖色primaryの背景＋縁取り＋影（共通FAB）
    expect(btn.className).toContain('bg-primary-600')
    expect(btn.className).toContain('border-2')
    expect(btn.className).toContain('shadow-lg')
    expect(screen.queryByText('＋ 施設を追加')).toBeNull()
    fireEvent.click(btn)
    expect(screen.getByRole('dialog', { name: '施設を追加' })).toBeTruthy()
  })

  it('MemochoSection: 丸い入口ボタンがあり、押下→「手動で追加」でパネルが開く', () => {
    render(
      <AppContext.Provider value={{ state: createInitialState(), dispatch: () => {} }}>
        <MemochoSection />
      </AppContext.Provider>,
    )
    const btn = screen.getByRole('button', { name: '施設を追加' })
    expect(btn.title).toBe('施設を追加')
    expect(btn.textContent).toBe('＋')
    expect(btn.className).toContain('rounded-full')
    expect(btn.className).toContain('absolute')
    // (目立たせる 2026-12-18) 暖色primaryの背景＋縁取り＋影（共通FAB）
    expect(btn.className).toContain('bg-primary-600')
    expect(btn.className).toContain('border-2')
    expect(btn.className).toContain('shadow-lg')
    expect(screen.queryByText('＋ 施設を追加')).toBeNull()
    // (追加2択 2026-12-18) ＋は一度「検索して追加」/「手動で追加」のメニューを開く
    fireEvent.click(btn)
    expect(screen.queryByRole('dialog', { name: '施設を追加' })).toBeNull()
    fireEvent.click(screen.getByRole('menuitem', { name: /手動で追加/ }))
    expect(screen.getByRole('dialog', { name: '施設を追加' })).toBeTruthy()
  })
})
