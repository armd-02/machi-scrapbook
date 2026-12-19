// @vitest-environment jsdom
/**
 * (モバイル対応) 店名→座標 一括照合のモバイルレイアウトのテスト
 *
 * - 縦流れフロー（入力→照合→施設選択→候補→ミニ地図→確定/取消）
 * - #31: タブ往復（コンポーネントのhidden化）で状態が保持される
 * - 確定/取消の意味（確定=地図用CSVに座標付与、取消=解除）
 *
 * MapLibre GLはjsdomで動かない（WebGL必須）ためBatchMatchMapをモックする。
 */
import React, { useReducer, useEffect } from 'react'
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react'
import { AppContext } from '../../../context/AppContext'
import { appReducer, createInitialState } from '../../../state/appReducer'
import { BatchMatchProvider } from '../../../context/BatchMatchContext.jsx'
import { downloadFile } from '../../../utils/export'
import MobileBatchMatch from '../MobileBatchMatch'

vi.mock('../../BatchMatchMap', () => ({
  default: () => <div data-testid="mini-map" />
}))
vi.mock('../../../utils/export', () => ({ downloadFile: vi.fn() }))

const OSM_RESULTS = [
  { type: 'node', id: 101, lat: 34.7, lon: 135.5, tags: { name: '田中ラーメン', amenity: 'restaurant' } },
  { type: 'way', id: 202, lat: 34.71, lon: 135.51, tags: { name: '山本カフェ', shop: 'cafe' } },
  { type: 'node', id: 303, lat: 34.72, lon: 135.52, tags: { name: '鈴木薬局', amenity: 'pharmacy' } }
]

function Harness({ preActions = [], children }) {
  const [state, dispatch] = useReducer(appReducer, createInitialState())
  useEffect(() => {
    preActions.forEach((a) => dispatch(a))
  }, [])
  return (
    <AppContext.Provider value={{ state, dispatch }}>
      <BatchMatchProvider>{children}</BatchMatchProvider>
    </AppContext.Provider>
  )
}

// #31: プロバイダはタブ往復でもアンマウントされず（hiddenのみ）の状態保持を再現
function KeepMountedHarness({ visible, preActions = [], children }) {
  const [state, dispatch] = useReducer(appReducer, createInitialState())
  useEffect(() => {
    preActions.forEach((a) => dispatch(a))
  }, [])
  return (
    <AppContext.Provider value={{ state, dispatch }}>
      <BatchMatchProvider>
        {visible && children}
      </BatchMatchProvider>
    </AppContext.Provider>
  )
}

function renderWithResults(ui, preActions) {
  return render(
    <Harness preActions={preActions}>{ui}</Harness>
  )
}

describe('MobileBatchMatch: 地図用CSVダウンロード', () => {
  it('元のCSVが無い場合（貼り付けフロー）は、既存の9列形式のまま変えない', async () => {
    renderWithResults(<MobileBatchMatch />, [{ type: 'SET_RESULTS', payload: OSM_RESULTS }])

    // CSV取込らずに名前リストを直接貼り付ける
    fireEvent.change(screen.getByRole('textbox'), {
      target: { value: '田中ラーメン\n山本カフェ\n鈴木薬局' }
    })
    fireEvent.click(screen.getByRole('button', { name: '照合実行' }))
    await waitFor(() => {
      expect(screen.getByText('3件中:')).toBeTruthy()
    })

    // 完全一致が各1件 → 自動確定。地図用CSVをダウンロード
    fireEvent.click(screen.getByRole('button', { name: /地図用CSV/ }))
    expect(downloadFile).toHaveBeenCalledTimes(1)
    const [csv, filename] = downloadFile.mock.calls[0]
    const l = csv.replace(/^\uFEFF/, '').trimEnd().split('\n')
    // 従来の固定9列形式
    expect(l).toEqual([
      'name,lat,lon,status,matched_name,osm_type,osm_id,osm_url,source',
      '田中ラーメン,34.700000,135.500000,確認済み,,node,node/101,https://www.openstreetmap.org/node/101,© OpenStreetMap contributors (ODbL)',
      '山本カフェ,34.710000,135.510000,確認済み,,way,way/202,https://www.openstreetmap.org/way/202,© OpenStreetMap contributors (ODbL)',
      '鈴木薬局,34.720000,135.520000,確認済み,,node,node/303,https://www.openstreetmap.org/node/303,© OpenStreetMap contributors (ODbL)'
    ])
    expect(filename).toMatch(/^map-locations-\d{4}-\d{2}-\d{2}\.csv$/)
  })
})

beforeEach(() => {
  cleanup()
  downloadFile.mockClear()
  vi.spyOn(window, 'alert').mockImplementation(() => {})
})

describe('MobileBatchMatch: CSV取込・テンプレートダウンロード', () => {
  it('CSV取込ボタンは文言のみで表示される（装飾絵文字は廃止・design-p3）', () => {
    render(<Harness><MobileBatchMatch /></Harness>)
    expect(screen.getByText(/CSV取込/)).toBeTruthy()
    expect(screen.queryByText(/📄/)).toBeNull()
    expect(screen.queryByText(/📁/)).toBeNull()
  })

  it('テンプレートのボタンが表示され、クリックで batch-match-template.csv（BOM付きUTF-8）をダウンロードする', () => {
    render(<Harness><MobileBatchMatch /></Harness>)
    const btn = screen.getByRole('button', { name: /テンプレートをダウンロード/ })
    expect(btn).toBeTruthy()
    fireEvent.click(btn)
    expect(downloadFile).toHaveBeenCalledTimes(1)
    const [csv, filename, mime] = downloadFile.mock.calls[0]
    expect(filename).toBe('batch-match-template.csv')
    expect(mime).toBe('text/csv;charset=utf-8')
    // BOM付きUTF-8（Excel対応）
    expect(csv.startsWith('\uFEFF')).toBe(true)
    // parseNameListの仕様に合わせた内容: ヘッダー行＋例2行（プレースホルダと同じ店名）
    expect(csv.replace(/^\uFEFF/, '').trim().split('\n')).toEqual([
      '施設名,メモ',
      'ラーメン屋 田中,',
      'カフェ 山本,'
    ])
  })
})

describe('MobileBatchMatch: 入力・照合', () => {
  it('textarea・CSV取込・照合ボタンを表示し、入力が空なら照合は無効', () => {
    render(<Harness><MobileBatchMatch /></Harness>)
    const ta = screen.getByRole('textbox', { name: /店名リスト/ })
    expect(ta).toBeTruthy()
    expect(screen.getByText(/CSV取込/)).toBeTruthy()
    expect(screen.getByRole('button', { name: /照合実行/ }).disabled).toBe(true)
  })

  it('OSM結果が未取得のまま照合すると案内が表示される', async () => {
        render(<Harness><MobileBatchMatch /></Harness>)
    fireEvent.change(screen.getByRole('textbox', { name: /店名リスト/ }), { target: { value: '田中ラーメン' } })
    fireEvent.click(screen.getByRole('button', { name: /照合実行/ }))
    expect(window.alert).toHaveBeenCalledWith(expect.stringContaining('検索'))
  })

  it('照合実行で施設リストとサマリーが表示される', async () => {
        renderWithResults(<MobileBatchMatch />, [{ type: 'SET_RESULTS', payload: OSM_RESULTS }])
    fireEvent.change(screen.getByRole('textbox', { name: /店名リスト/ }), { target: { value: '田中ラーメン\n山本カフェ' } })
    fireEvent.click(screen.getByRole('button', { name: /照合実行/ }))
    await waitFor(() => {
      expect(screen.getByText('田中ラーメン', { selector: 'span' })).toBeTruthy()
    })
    // 完全一致が各1件 → 自動確定
    expect(screen.getByText(/確認済 2/)).toBeTruthy()
    expect(screen.getByText(/要確認 0/)).toBeTruthy()
    expect(screen.getByText(/候補なし 0/)).toBeTruthy()
  })
})

describe('MobileBatchMatch: 施設選択・候補・確定/取消', () => {
  async function matchAndSelect() {
        renderWithResults(<MobileBatchMatch />, [{ type: 'SET_RESULTS', payload: OSM_RESULTS }])
    fireEvent.change(screen.getByRole('textbox', { name: /店名リスト/ }), { target: { value: '田中ラーメン' } })
    fireEvent.click(screen.getByRole('button', { name: /照合実行/ }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /田中ラーメン/ })).toBeTruthy()
    })
    fireEvent.click(screen.getByRole('button', { name: /田中ラーメン/ }))
  }

  it('施設を選択するとOSM候補（完全一致）が表示され、自動確定済みの取り消しボタンが出る', async () => {
    await matchAndSelect()
    expect(screen.getByText('完全一致')).toBeTruthy()
    // 完全一致が1件 → 照合時に自動確定済み（「取消」ボタンが代替表示）
    expect(screen.getByRole('button', { name: '✓ 取消' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: '確定' })).toBeNull()
    expect(screen.getByRole('button', { name: /地図で確認/ })).toBeTruthy()
    // ミニ地図も表示される
    expect(screen.getByTestId('mini-map')).toBeTruthy()
  })

  it('自動確定済みの行は✓確認済表示、取消で要確認に戻れる', async () => {
    await matchAndSelect()
    // 完全一致が1件 → 照合時に自動確定済み
    expect(screen.getByText('✓ 確認済')).toBeTruthy()
    // サマリー
    expect(screen.getByText(/確認済 1/)).toBeTruthy()
    // 地図用CSVボタンの件数
    expect(screen.getByRole('button', { name: /地図用CSV（確定 1 件）/ })).toBeTruthy()

    // 取消 → 要確認に戻る
    fireEvent.click(screen.getByRole('button', { name: '✓ 取消' }))
    expect(await screen.findByText('… 要確認')).toBeTruthy()
    expect(screen.getByText(/確認済 0/)).toBeTruthy()
    expect(screen.getByText(/要確認 1/)).toBeTruthy()
  })

  it('候補なしの施設には説明が表示される（確定ボタンなし）', async () => {
        renderWithResults(<MobileBatchMatch />, [{ type: 'SET_RESULTS', payload: OSM_RESULTS }])
    fireEvent.change(screen.getByRole('textbox', { name: /店名リスト/ }), { target: { value: '存在しない店' } })
    fireEvent.click(screen.getByRole('button', { name: /照合実行/ }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /存在しない店/ })).toBeTruthy()
    })
    fireEvent.click(screen.getByRole('button', { name: /存在しない店/ }))
    expect(screen.getByText(/一致する候補が見つかりませんでした/)).toBeTruthy()
    expect(screen.queryByRole('button', { name: '確定' })).toBeNull()
  })
})

describe('MobileBatchMatch: 状態保持 (#31)', () => {
  it('タブ往復（hidden化）しても入力・照合結果・確定状態は保持される', async () => {
        const { rerender } = render(
      <KeepMountedHarness visible={true} preActions={[{ type: 'SET_RESULTS', payload: OSM_RESULTS }]}>
        <MobileBatchMatch />
      </KeepMountedHarness>
    )
    // 入力→照合（完全一致1件 → 自動確定）
    fireEvent.change(screen.getByRole('textbox', { name: /店名リスト/ }), { target: { value: '田中ラーメン' } })
    fireEvent.click(screen.getByRole('button', { name: /照合実行/ }))
    await waitFor(() => {
      expect(screen.getByRole('button', { name: /田中ラーメン/ })).toBeTruthy()
    })
    fireEvent.click(screen.getByRole('button', { name: /田中ラーメン/ }))
    // 完全一致が1件 → 自動確定済み
    expect(screen.getByText('✓ 確認済')).toBeTruthy()

    // 別タブへ（コンポーネントはhidden化＝アンマウントされない）
    rerender(
      <KeepMountedHarness visible={false} preActions={[{ type: 'SET_RESULTS', payload: OSM_RESULTS }]}>
        <MobileBatchMatch />
      </KeepMountedHarness>
    )
    // 戻って状態が維持されている
    rerender(
      <KeepMountedHarness visible={true} preActions={[{ type: 'SET_RESULTS', payload: OSM_RESULTS }]}>
        <MobileBatchMatch />
      </KeepMountedHarness>
    )
    expect(screen.getByRole('textbox', { name: /店名リスト/ }).value).toBe('田中ラーメン')
    expect(screen.getByText('✓ 確認済')).toBeTruthy()
    expect(screen.getByText(/確認済 1/)).toBeTruthy()
  })
})
