// @vitest-environment jsdom
/**
 * (design-p4) タップ領域と配置統一のテスト
 *
 * - 44px 未満の操作の底上げ: 確認帯のボタン（min-h-11）、「施設情報」開閉
 *   （min-h-11・tap-target-info）、カード内リンク行、選択チェックボックス
 *   （tap-44 で命中領域44×44）、
 *   ヘッダーボタン（メニュー w-11 h-11・タイトル min-h-11）、
 *   カード右上の＋/✕ボタン（card-action-btn: 見た目は32pxの円・
 *   疑似要素で命中領域44×44。design-fix-plus-mobile）
 * - 確認ダイアログの左右統一: キャンセル左・実行右（DOM 順で検証）
 * - 操作列の並びを画面間で固定: 同期（反映）ボタンは常に操作行の最後（右端）
 * - 冊子一覧の編集ボタンは行末（選択ボタンより後ろ）
 */
import React from 'react'
import { readFileSync } from 'node:fs'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, within } from '@testing-library/react'
import MobileFacilityCard, { FacilityCardCheckbox } from '../MobileFacilityCard'
import MemochoSection from '../MemochoSection'
import MobileListTab from '../MobileListTab'
import HeaderMenu from '../../HeaderMenu'
import AppHeader from '../../AppHeader'
import { AppContext } from '../../../context/AppContext'
import { appReducer, createInitialState } from '../../../state/appReducer'
import { resetMemochoStore } from '../../../hooks/useMemocho'
import { resetScrapbooksStore } from '../../../hooks/useScrapbooks'
import { resetRegistrationBookStore } from '../../../hooks/useRegistrationBook'
import { MEMOCHO_STORAGE_KEY } from '../../../utils/memocho'
import { SCRAPBOOKS_STORAGE_KEY } from '../../../utils/scrapbooks'
import { resetUnsyncedState } from '../../../utils/unsyncedFlag'

// MapLibre GLはWebGLが必要でjsdomでは初期化できないためモジュール全体をモックする。
const mockState = vi.hoisted(() => ({ api: null }))
vi.mock('maplibre-gl', async () => {
  const mod = await import('../../../test/maplibreMock')
  mockState.api = mod.createMapLibreMock()
  return mockState.api
})
vi.mock('../../../utils/mapCapture', () => ({
  captureMapImage: vi.fn(async () => 'data:image/jpeg;base64,QUJD'),
}))

const COFFEE = { type: 'node', id: 1001, name: 'テスト珈琲店', lat: 34.85, lon: 135.5, tags: { name: 'テスト珈琲店', amenity: 'cafe', website: 'https://cafe.example.jp' } }
const cafeWithWeb = { type: 'node', id: 1, name: 'カフェA', tags: { amenity: 'cafe', website: 'https://cafe.example.jp', name: 'カフェA' } }
const park = { type: 'node', id: 2, name: '中央公園', tags: { leisure: 'park', name: '中央公園' } }

function makeItem(overrides = {}) {
  return {
    type: 'node',
    id: 1001,
    name: 'テスト珈琲店',
    lat: 34.85,
    lon: 135.5,
    tags: { name: 'テスト珈琲店', amenity: 'cafe' },
    memo: '',
    addedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  }
}

function SectionHarness(props) {
  const [state, dispatch] = React.useReducer(appReducer, createInitialState())
  return (
    <AppContext.Provider value={{ state, dispatch }}>
      <MemochoSection {...props} />
    </AppContext.Provider>
  )
}
const renderSection = (overrides = {}) => render(<SectionHarness {...overrides} />)

function ListHarness({ preActions = [] }) {
  const [state, dispatch] = React.useReducer(
    appReducer,
    preActions,
    (acts) => acts.reduce((s, a) => appReducer(s, a), createInitialState())
  )
  return (
    <AppContext.Provider value={{ state, dispatch }}>
      <MobileListTab />
    </AppContext.Provider>
  )
}

function MenuHarness({ children }) {
  const [state] = React.useReducer(appReducer, createInitialState())
  return (
    <AppContext.Provider value={{ state, dispatch: vi.fn() }}>
      {children}
    </AppContext.Provider>
  )
}

/** a が DOM 順で b より前にあることを検証する（キャンセル左・実行右） */
function expectBefore(a, b) {
  expect(a).toBeTruthy()
  expect(b).toBeTruthy()
  expect(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
}

beforeEach(() => {
  vi.clearAllMocks()
  localStorage.clear()
  resetMemochoStore()
  resetScrapbooksStore()
  resetRegistrationBookStore()
  resetUnsyncedState()
  if (mockState.api) mockState.api.resetState()
  globalThis.ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})

afterEach(() => {
  cleanup()
  localStorage.clear()
  resetMemochoStore()
  resetScrapbooksStore()
  resetRegistrationBookStore()
  resetUnsyncedState()
  vi.restoreAllMocks()
})

describe('(design-p4) 確認ダイアログは「キャンセル左・実行右」に統一', () => {
  it('施設カードの削除確認帯: キャンセルが左、削除するが右（両方44px）', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem()]))
    render(<MobileFacilityCard result={COFFEE} />)
    fireEvent.click(screen.getByRole('button', { name: /スクラップブックから削除/ }))
    expect(screen.getByText('スクラップブックから削除しますか？')).toBeTruthy()

    const cancel = screen.getByRole('button', { name: 'キャンセル' })
    const confirm = screen.getByRole('button', { name: '削除する' })
    expectBefore(cancel, confirm)
    expect(cancel.className).toContain('min-h-11')
    expect(confirm.className).toContain('min-h-11')
  })

  it('スクラップブックのメモ行削除確認帯: キャンセルが左、削除が右（両方44px）', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem()]))
    renderSection()
    fireEvent.click(screen.getByRole('button', { name: 'テスト珈琲店をスクラップブックから削除' }))
    expect(screen.getByText(/ごみ箱へ移動します/)).toBeTruthy()

    const cancel = screen.getByRole('button', { name: 'キャンセル' })
    const confirm = screen.getByRole('button', { name: '削除' })
    expectBefore(cancel, confirm)
    expect(cancel.className).toContain('min-h-11')
    expect(confirm.className).toContain('min-h-11')
  })

  it('ごみ箱の完全削除確認: キャンセルが左、削除が右', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem({ deletedAt: '2026-06-15T10:30:00.000Z' })]))
    renderSection({ view: 'trash' })
    fireEvent.click(screen.getByRole('button', { name: '完全に削除' }))
    expect(screen.getByText(/完全に削除しますか？/)).toBeTruthy()

    const cancel = screen.getByRole('button', { name: 'キャンセル' })
    const confirm = screen.getByRole('button', { name: '削除' })
    expectBefore(cancel, confirm)
  })

  it('一覧タブの一括削除確認: キャンセルが左、削除するが右', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      { ...cafeWithWeb, bookId: 'outing', memo: '' },
    ]))
    localStorage.setItem(SCRAPBOOKS_STORAGE_KEY, JSON.stringify([{ id: 'outing', name: '遊ぶ・巡る' }]))
    render(<ListHarness preActions={[
      { type: 'SET_RESULTS', payload: [cafeWithWeb, park] },
      { type: 'SET_STATUS', payload: 'success' },
    ]} />)
    fireEvent.click(screen.getByRole('button', { name: '選択' }))
    // 登録冊子を選ぶ
    fireEvent.click(screen.getByRole('button', { name: /^登録冊子：/ }))
    fireEvent.click(within(screen.getByRole('group', { name: '冊子一覧' })).getByRole('button', { name: '遊ぶ・巡る' }))
    fireEvent.click(within(document.getElementById('facility-card-node/1')).getByRole('checkbox'))
    fireEvent.click(screen.getByRole('button', { name: '選択を冊子から削除' }))
    expect(screen.getByText(/から削除しますか？/)).toBeTruthy()

    const cancel = screen.getByRole('button', { name: 'キャンセル' })
    const confirm = screen.getByRole('button', { name: '削除する' })
    expectBefore(cancel, confirm)
    expect(cancel.className).toContain('min-h-11')
    expect(confirm.className).toContain('min-h-11')
  })
})

describe('(design-p4) 44px 未満の操作を底上げ', () => {
  it('選択チェックボックスは tap-44 で命中領域を44×44に広げる（見た目は32pxのまま）', () => {
    render(<FacilityCardCheckbox label="テスト珈琲店を選択" checked={false} onChange={() => {}} />)
    // tap-44 は見た目の円（32px）を外側ラベルに当てて命中領域だけ44×44に広げる
    expect(document.querySelector('label').className).toContain('tap-44')
  })

  it('「施設情報」開閉ボタンは44px（tap-target-info: 実高さ min-h-11 で確保）', () => {
    render(<MobileFacilityCard result={COFFEE} compact />)
    const toggle = screen.getByRole('button', { name: /施設情報/ })
    // ユーザー指摘 2026-12-20: 疑似要素（.tap-44::before・中央44×44のみ）では
    // タップしづらかったため、上下余白で稼ぐ実高さ44pxに変更。見た目は
    // 従来どおり（text-xs・枠/背景なし）でカードデザインに馴染ませる
    expect(toggle.className).toContain('min-h-11')
  })

  it('カード内の外部リンク行は44px（card-compact: 疑似要素 .tap-44::before で確保）', () => {
    // (official-site-chip) 公式サイトのリンクはカード右下の「公式」チップ
    // （Wiki チップと同じく写真上の小さなチップ・tap-44 なし）に移ったため、
    // tap-44 の対象は連絡先行行（SNSリンクなど）で検証する。
    const withSns = {
      type: 'node', id: 1001, lat: 34.85, lon: 135.5,
      name: 'テスト珈琲店',
      tags: { amenity: 'cafe', website: 'https://cafe.example.jp', 'contact:instagram': '@cafe' },
    }
    render(<MobileFacilityCard result={withSns} />)
    const link = document.querySelector('a[href*="instagram.com"]')
    expect(link).toBeTruthy()
    expect(link.className).toContain('tap-44')
    expect(link.className).not.toContain('min-h-11')
  })

  it('カード右上の＋/✕ボタンは見た目は32pxの円のまま・タップ領域44×44（card-action-btn の疑似要素）', () => {
    render(<MobileFacilityCard result={COFFEE} compact />)
    const btn = screen.getByRole('button', { name: 'スクラップブックに追加' })
    // 見た目は小さい円（card-action-btn: 32px）。命中領域は CSS の
    // .card-action-btn::before（44×44）で広げる（レイアウトには影響しない）
    expect(btn.className).toContain('card-action-btn')
    expect(btn.className).not.toContain('min-h-11') // 見た目のサイズは底上げしない
    const css = readFileSync('src/styles/index.css', 'utf-8')
    // .card-action-btn の見た目は 2rem（32px）の正方形
    expect(css).toMatch(/\.card-action-btn\s*\{[^}]*width:\s*2rem/)
    expect(css).toMatch(/\.card-action-btn\s*\{[^}]*height:\s*2rem/)
    // 疑似要素で命中領域を 44×44 に広げる（.tap-44 と共通のルール）
    expect(css).toMatch(/\.card-action-btn::before[^{]*\{[^}]*width:\s*44px/)
    expect(css).toMatch(/\.card-action-btn::before[^{]*\{[^}]*height:\s*44px/)
  })

  it('(design-fix-plus-absolute) ＋/✕ボタンの absolute は @layer components の relative に负けない（position 宣言はレイヤ内）', () => {
    const css = readFileSync('src/styles/index.css', 'utf-8')
    // レイヤ外の .card-action-btn 本体ルールは position を設定しない
    // （設定していると Tailwind の `absolute right-1 top-1` ユーティリティを
    //   後勝ちで上書きし、ボタンがフロー配置でサムネイル左に来る）
    const baseRule = css.match(/(^|\n)\.card-action-btn\s*\{([^}]*)\}/)
    expect(baseRule).toBeTruthy()
    expect(baseRule[2]).not.toMatch(/position\s*:/)
    // position: relative は @layer components 内に宣言する（ユーティリティが勝つ）
    expect(css).toMatch(/@layer components\s*\{\s*\.card-action-btn\s*\{\s*position:\s*relative/)
  })

  it('ヘッダーのメニュー（ハンバーガー）ボタンは44px（w-11 h-11）', () => {
    render(<MenuHarness><HeaderMenu mode="search" /></MenuHarness>)
    const btn = screen.getByRole('button', { name: 'メニュー' })
    expect(btn.className).toContain('w-11')
    expect(btn.className).toContain('h-11')
  })

  it('ヘッダーのタイトル（トップへ戻る）ボタンは44px（min-h-11）', () => {
    render(<MenuHarness><AppHeader onGoTop={() => {}} /></MenuHarness>)
    const btn = screen.getByRole('button', { name: 'トップ画面に戻る' })
    expect(btn.className).toContain('min-h-11')
  })
})

describe('(design-p4) 操作列の並びは画面間で固定（同期＝操作行の最後）', () => {
  it('スクラップブック画面: 操作行の最後のボタンが同期（反映）', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([makeItem()]))
    renderSection()

    const sync = screen.getByRole('button', { name: /反映/ })
    const row = sync.parentElement
    const buttons = Array.from(row.querySelectorAll('button'))
    expect(buttons[buttons.length - 1]).toBe(sync)
    // 並びは [冊子選択][追加][共有][反映]
    expect(buttons.map((b) => b.getAttribute('aria-label') || b.textContent)).toEqual([
      expect.stringMatching(/^スクラップブック：/),
      '冊子を追加',
      '共有',
      expect.stringMatching(/反映/),
    ])
  })

  it('一覧タブ: 操作行の最後のボタンが同期（反映）', () => {
    render(<ListHarness preActions={[
      { type: 'SET_RESULTS', payload: [cafeWithWeb, park] },
      { type: 'SET_STATUS', payload: 'success' },
    ]} />)

    const sync = screen.getByRole('button', { name: /反映/ })
    const row = sync.parentElement
    const buttons = Array.from(row.querySelectorAll('button'))
    expect(buttons[buttons.length - 1]).toBe(sync)
    // 並びは [冊子選択][追加][反映]
    expect(buttons.length).toBeGreaterThanOrEqual(3)
  })
})

describe('(design-p4) 冊子一覧の編集ボタンは行末', () => {
  it('編集ボタンは選択ボタンより後ろ（行の右端）にある', () => {
    localStorage.setItem(SCRAPBOOKS_STORAGE_KEY, JSON.stringify([{ id: 'default', name: 'デフォルト' }]))
    renderSection()

    // 冊子選択を開く
    fireEvent.click(screen.getByRole('button', { name: /^スクラップブック：/ }))
    const list = screen.getByRole('group', { name: '冊子一覧' })
    const select = Array.from(list.querySelectorAll('button')).find((b) => b.value === 'default')
    const row = select.parentElement
    const edit = within(row).getByRole('button', { name: '「デフォルト」を編集' })
    expectBefore(select, edit)
    // 編集ボタンが行の最後のボタン
    const buttons = Array.from(row.querySelectorAll('button'))
    expect(buttons[buttons.length - 1]).toBe(edit)
  })
})