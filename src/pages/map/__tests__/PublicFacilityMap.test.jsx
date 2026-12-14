// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { useEffect } from 'react'
import { afterEach, expect, it, vi } from 'vitest'
import PublicFacilityMap from '../PublicFacilityMap'
import { fetchPublicBooks, fetchPublicBookMemos } from '../../../utils/scrapbookApi'

const cameraMap = vi.hoisted(() => ({
  getZoom: vi.fn(() => 12),
  getBearing: vi.fn(() => 0),
  on: vi.fn(),
  off: vi.fn(),
  zoomIn: vi.fn(),
  zoomOut: vi.fn(),
  resetNorth: vi.fn(),
}))

vi.mock('../../../utils/scrapbookApi', () => ({
  fetchPublicBooks: vi.fn(),
  fetchPublicBookMemos: vi.fn(),
}))

vi.mock('../../../components/mobile/MobileResultsMap', () => ({
  default: ({ results, onMarkerClick, onMapReady }) => {
    useEffect(() => { onMapReady(cameraMap) }, [onMapReady])
    return results.map((item) => (
      <button key={item.id} onClick={() => onMarkerClick(item)}>{item.name}</button>
    ))
  },
}))

afterEach(() => {
  cleanup()
  window.history.replaceState(null, '', '/')
  vi.clearAllMocks()
})

it('地図の移動でズームと回転角度を更新し、拡大・縮小・方角リセットを操作できる', async () => {
  fetchPublicBooks.mockResolvedValue([])
  render(<PublicFacilityMap />)
  const controls = await screen.findByRole('group', { name: '地図コントロール' })
  expect(within(controls).getByText('ズーム 12.0')).toBeTruthy()
  cameraMap.getZoom.mockReturnValueOnce(14.5)
  cameraMap.getBearing.mockReturnValueOnce(30)
  const move = cameraMap.on.mock.calls.find(([event]) => event === 'move')[1]
  act(() => move())
  expect(within(controls).getByText('ズーム 14.5')).toBeTruthy()
  fireEvent.click(within(controls).getByRole('button', { name: '拡大' }))
  fireEvent.click(within(controls).getByRole('button', { name: '縮小' }))
  fireEvent.click(within(controls).getByRole('button', { name: /回転角度 30度/ }))
  expect(cameraMap.zoomIn).toHaveBeenCalledOnce()
  expect(cameraMap.zoomOut).toHaveBeenCalledOnce()
  expect(cameraMap.resetNorth).toHaveBeenCalledOnce()
})

it('複数の公開冊子にある同じ施設は一つのピンで表示し、掲載冊子へリンクする', async () => {
  window.history.replaceState(null, '', '/map/')
  fetchPublicBooks.mockResolvedValue([
    { book_key: 'one', owner_display_name: '作者A', name: '喫茶店' },
    { book_key: 'two', owner_display_name: '作者B', name: 'お気に入り' },
  ])
  fetchPublicBookMemos.mockResolvedValue([
    { osmid: 'node/1', name: 'テストカフェ', latitude: 34.7, longitude: 135.5 },
  ])
  render(<PublicFacilityMap />)

  fireEvent.click(screen.getByRole('button', { name: 'メニュー' }))
  expect(screen.getByRole('menuitem', { name: /使い方マニュアル/ }).getAttribute('href')).toBe('/manual/')
  fireEvent.click(screen.getByRole('button', { name: 'メニュー' }))
  fireEvent.click(await screen.findByRole('button', { name: 'テストカフェ' }))
  const info = screen.getByRole('region', { name: '施設情報' })
  expect(within(info).getAllByRole('link', { name: /作者[AB]/ }).map((link) => link.getAttribute('href')).sort()).toEqual([
    '/scrapbooks/?userid=%E4%BD%9C%E8%80%85A&book_key=one',
    '/scrapbooks/?userid=%E4%BD%9C%E8%80%85B&book_key=two',
  ])

  fireEvent.click(screen.getByRole('button', { name: '検索' }))
  fireEvent.change(screen.getByRole('textbox', { name: '施設名・キーワード' }), {
    target: { value: '該当なし' },
  })
  fireEvent.click(screen.getByRole('button', { name: '施設を検索' }))
  expect(screen.queryByRole('region', { name: '施設情報' })).toBeNull()
  expect(screen.getByText('該当する施設がありません')).toBeTruthy()
})
