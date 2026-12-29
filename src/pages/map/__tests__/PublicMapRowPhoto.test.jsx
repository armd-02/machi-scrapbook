// @vitest-environment jsdom
/**
 * (公開マップ・写真サムネイル) 施設行 PublicMapRow の写真／地図サムネイル表示テスト
 *
 * アプリ側カード（MobileFacilityCard）と同じ優先順位
 * （wikimedia_commons / wikidata P18 / wikipedia → 地図サムネイル）で、
 * 施設情報を開いていない行にも写真または地図サムネイルを表示することを確認する。
 * fetch（Wikidata/Commons API）と mapCapture（地図合成）はモックして
 * ネットワークにはアクセスしない。
 */
import React from 'react'
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, waitFor, fireEvent, cleanup } from '@testing-library/react'
import { PublicMapRow } from '../PublicMapRow'
import { resetThumbState } from '../../../utils/resultThumbs'
import * as mapCapture from '../../../utils/mapCapture'

vi.mock('../../../utils/mapCapture', () => ({
  captureMapImage: vi.fn(async () => 'data:image/jpeg;base64,QUJD'),
}))

// 写真・地図サムネイルを伴わない最小の行（テスト本体で tags を上書きする）
const ITEM = {
  type: 'node',
  id: 3001,
  name: 'テスト寺院',
  lat: 34.5,
  lon: 135.5,
  memo: 'メモ本文',
  book: '本集',
  tags: { amenity: 'place_of_worship' },
}

const renderRow = (overrides = {}, selected = true) =>
  render(<PublicMapRow item={{ ...ITEM, ...overrides }} onSelect={vi.fn()} selected={selected} />)

// 写真 img（dataURL の地図サムネイルと区別できる）
const photoImg = (container) => container.querySelector('img[src^="https://"]')

describe('PublicMapRow: 写真／地図サムネイル（公開マップ施設行）', () => {
  it('(card-tape-clipped) カード本体は overflow-hidden を持たない: 上端からはみ出すテープ装飾（scrap-card::before）を切らない', () => {
    // 回帰防止: カード本体の overflow-hidden は scrap-card::before のテープ
    // （top: -8px で上端からはみ出す）を切り取っていたため廃止済み。
    const { container } = renderRow({}, false)
    const row = container.querySelector('.pm-row')
    expect(row.className).toContain('scrap-card')
    expect(row.className).not.toContain('overflow-hidden')
  })

  it('(card-tape-clipped) サムネイル帯の角丸クリップは帯自身の overflow-hidden＋rounded-r で担保する', async () => {
    // カード本体の overflow-hidden を廃止しても、右側のサムネイル帯が
    // カードの角丸（facility-card: 6px）からはみ出さないことを帯側で保証する。
    const { container } = renderRow()
    const thumb = await waitFor(() => {
      const img = container.querySelector('img[src^="data:image/jpeg"]')
      if (!img) throw new Error('地図サムネイルがまだ表示されていない')
      return img
    })
    const strip = thumb.parentElement
    expect(strip.className).toContain('overflow-hidden')
    expect(strip.className).toContain('rounded-r')
  })
  it('アプリ側カード（MobileFacilityCard）と同じ枠・配置: facility-card 枠＋右側の固定幅サムネイル帯', async () => {
    // 後続テストの qid キャッシュ（facilityPhotos のモジュールキャッシュ）と
    // 混ざらないよう別の QID を使う
    const tags = { ...ITEM.tags, wikidata: 'Q99999999' }
    const request = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({ ok: true, json: async () => ({
        claims: { P18: [{ mainsnak: { datavalue: { value: 'Photo.jpg' } } }] }
      }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({
        query: { pages: [{ imageinfo: [{
          thumburl: 'https://thumb.wikimedia.org/photo.jpg',
          descriptionurl: 'https://commons.wikimedia.org/wiki/File:Photo.jpg',
          extmetadata: {
            Artist: { value: '<a>作者</a>' },
            LicenseShortName: { value: 'CC BY-SA 4.0' },
          },
        }] }] }
      }) })
    const { container } = renderRow({ tags })
    // カード枠はアプリ側と同じ facility-card（＋選択時の facility-card--selected）
    const row = container.querySelector('.pm-row')
    expect(row.className).toContain('facility-card')
    expect(row.className).toContain('facility-card--selected')
    // サムネイルはアプリ側の showMapThumb と同じ右側の固定幅（118px・全高）の帯
    const photo = await screen.findByAltText('テスト寺院の写真')
    const strip = photo.parentElement
    expect(strip.className).toContain('w-[118px]')
    expect(strip.className).toContain('self-stretch')
    expect(strip.parentElement).toBe(row)
    expect(photo.className).toContain('object-cover')
    // タイトルはアプリ側と同じ text-base の太字（h3）
    const title = screen.getByText('テスト寺院', { selector: 'h3' })
    expect(title.className).toContain('text-base')
    expect(title.className).toContain('font-bold')
    request.mockRestore()
  })

  it('サムネイルは percent 高さでなく flex の伸縮で帯を埋める（横長写真でも上下余白にならない）', async () => {
    // 回帰防止: img（置換要素）を height:100%（h-full）で広げると、解決できない環境で
    // 本来の縦横比の高さに落ち込み横長写真で帯内に余白が出る。親を flex・img を
    // self-stretch にして Flexbox の使われる高さで広げる方式を確認する。
    // （写真・地図サムネイルとも同じ img 要素・同じクラスなので地図サムネイルで検証する）
    const { container } = renderRow()
    const thumb = await waitFor(() => {
      const img = container.querySelector('img[src^="data:image/jpeg"]')
      if (!img) throw new Error('地図サムネイルがまだ表示されていない')
      return img
    })
    // img 自身は self-stretch ＋ object-cover（Flexbox の伸縮で全高・トリミング）
    expect(thumb.className).toContain('self-stretch')
    expect(thumb.className).toContain('object-cover')
    // percent 高さ（h-full）や絶対配置（absolute）に依存しない
    expect(thumb.className).not.toContain('h-full')
    expect(thumb.className).not.toContain('absolute')
    // 親（帯）が flex コンテナでなければ self-stretch が効かない
    const strip = thumb.parentElement
    expect(strip.className).toContain('flex')
    expect(strip.className).toContain('self-stretch')
  })

  beforeEach(() => {
    resetThumbState()
    vi.clearAllMocks()
  })

  afterEach(cleanup)

  it('wikidata タグ付きの施設は選択すると写真取得（P18 → Commons）が試みられ、出典も表示する', async () => {
    const tags = { ...ITEM.tags, wikidata: 'Q11602154' }
    const request = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({ ok: true, json: async () => ({
        claims: { P18: [{ mainsnak: { datavalue: { value: 'Photo.jpg' } } }] }
      }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({
        query: { pages: [{ imageinfo: [{
          thumburl: 'https://thumb.wikimedia.org/photo.jpg',
          descriptionurl: 'https://commons.wikimedia.org/wiki/File:Photo.jpg',
          extmetadata: {
            Artist: { value: '<a>作者</a>' }, LicenseShortName: { value: 'CC BY-SA 4.0' },
            LicenseUrl: { value: 'https://creativecommons.org/licenses/by-sa/4.0/' },
          },
        }] }] }
      }) })
    try {
      const { container } = renderRow({ tags })
      const photo = await screen.findByAltText('テスト寺院の写真')
      expect(photo.src).toBe('https://thumb.wikimedia.org/photo.jpg')
      // 出典・ライセンスは「施設情報」展開内に表示する（アプリ側カードと同じ）
      fireEvent.click(screen.getByRole('button', { name: /施設情報/ }))
      const author = screen.getByRole('link', { name: '作者' })
      expect(author.href).toBe('https://commons.wikimedia.org/wiki/File:Photo.jpg')
      expect(screen.getByRole('link', { name: 'CC BY-SA 4.0' }).href)
        .toBe('https://creativecommons.org/licenses/by-sa/4.0/')
      // Wikidata（P18）の取得が試みられたこと
      expect(String(request.mock.calls[0][0])).toContain('wikidata.org')
    } finally {
      request.mockRestore()
    }
  })

  it('写真の取得に失敗した施設は地図サムネイルに落ちる', async () => {
    const tags = { ...ITEM.tags, wikidata: 'Q999999999' }
    const request = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValue({ ok: true, json: async () => ({ claims: {} }) })
    try {
      const { container } = renderRow({ tags })
      const thumb = await waitFor(() => {
        const img = container.querySelector('img[src^="data:image/jpeg"]')
        if (!img) throw new Error('地図サムネイルがまだ表示されていない')
        return img
      })
      expect(thumb.src).toBe('data:image/jpeg;base64,QUJD')
      expect(mapCapture.captureMapImage).toHaveBeenCalled()
      expect(photoImg(container)).toBeNull()
      // 出典表示のない地図サムネイル（alt 無し・開閉内でも出典行は出ない）
      fireEvent.click(screen.getByRole('button', { name: /施設情報/ }))
      expect(screen.queryByText('写真')).toBeNull()
    } finally {
      request.mockRestore()
    }
  })

  it('写真も地図サムネイルも出られない場合（座標なし・写真なし）は画像を出さない', async () => {
    const { container } = renderRow({ lat: null, lon: null })
    await waitFor(() => expect(mapCapture.captureMapImage).not.toHaveBeenCalled())
    expect(photoImg(container)).toBeNull()
    expect(container.querySelector('img[src^="data:image/jpeg"]')).toBeNull()
  })

  it('施設情報を開いていない行にも写真を表示する', async () => {
    const tags = { ...ITEM.tags, wikimedia_commons: 'https://upload.wikimedia.org/facility.jpg' }
    renderRow({ tags }, false)
    const photo = await screen.findByAltText('テスト寺院の写真')
    expect(photo.getAttribute('src')).toBe(tags.wikimedia_commons)
  })

  it('写真がない施設は、施設情報を開いていなくても地図サムネイルを表示する', async () => {
    const { container } = renderRow({}, false)
    await waitFor(() => {
      expect(container.querySelector('img[src^="data:image/jpeg"]')).not.toBeNull()
    })
  })

  it('写真の読み込みエラー時は次の出典へ進む（Commons → Wikipedia）', async () => {
    const tags = {
      ...ITEM.tags,
      wikimedia_commons: 'https://upload.wikimedia.org/broken.jpg',
      wikipedia: 'ja:Test',
    }
    const request = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({ ok: true, json: async () => ({
        query: { pages: [{ pageimage: 'Test.jpg' }] }
      }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({
        query: { pages: [{ imageinfo: [{
          thumburl: 'https://upload.wikimedia.org/test.jpg',
          descriptionurl: 'https://commons.wikimedia.org/wiki/File:Test.jpg',
          extmetadata: {
            LicenseShortName: { value: 'CC BY 4.0' },
            AttributionRequired: { value: 'false' },
          },
        }] }] }
      }) })
    try {
      const { container } = renderRow({ tags })
      const photo = await screen.findByAltText('テスト寺院の写真')
      expect(photo.src).toBe('https://upload.wikimedia.org/broken.jpg')
      fireEvent.error(photo)
      await waitFor(() =>
        expect(screen.getByAltText('テスト寺院の写真').src).toBe('https://upload.wikimedia.org/test.jpg'))
      // Wikipedia の pageimages を確認したのち、画像情報は ja.wikipedia 側で imageinfo 取得している
      // （wikipediaPhoto は当該 wikipedia ホストで imageinfo を引く。 Commons へはフォールバックしない）
      expect(String(request.mock.calls[0][0])).toContain('ja.wikipedia.org')
      expect(String(request.mock.calls[0][0])).toContain('pageimages')
      expect(String(request.mock.calls[1][0])).toContain('imageinfo')
    } finally {
      request.mockRestore()
    }
  })
})

describe('PublicMapRow: 右下の設備アイコン（card-corner-icons）', () => {
  afterEach(cleanup)
  it('wheelchair / internet_access / power_supply の登録アイコンが並ぶ（アプリ側カードと同じ）', () => {
    renderRow({
      tags: { ...ITEM.tags, wheelchair: 'yes', internet_access: 'wlan', power_supply: 'yes' },
    }, false)
    expect(screen.getByRole('img', { name: '車椅子対応' })).toBeTruthy()
    expect(screen.getByRole('img', { name: 'Wi-Fi対応' })).toBeTruthy()
    expect(screen.getByRole('img', { name: '電源あり' })).toBeTruthy()
    const corner = document.querySelector('[data-testid="corner-icons"]')
    expect(corner.className).toContain('bottom-1')
    expect(corner.className).toContain('right-1')
  })

  it('タグが登録されていなければ右下のアイコンは出ない', () => {
    renderRow({}, false)
    expect(document.querySelector('[data-testid="corner-icons"]')).toBeNull()
  })
})