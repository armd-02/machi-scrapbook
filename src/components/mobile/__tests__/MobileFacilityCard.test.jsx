// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react'
import MobileFacilityCard, { facilityName, formatAddress, safeWebsite } from '../MobileFacilityCard'
import { formatBuildingLevels, formatFee, formatCapacity, formatLevel, formatSmoking, formatBrand } from '../../../utils/facilityLabels'
import { facilityTypeLabel, facilityLinks } from '../../../utils/facilityLabels'
import { MEMOCHO_STORAGE_KEY } from '../../../utils/memocho'
import * as memocho from '../../../utils/memocho'
import { resetMemochoStore } from '../../../hooks/useMemocho'
import { resetScrapbooksStore } from '../../../hooks/useScrapbooks'
import { SCRAPBOOKS_STORAGE_KEY } from '../../../utils/scrapbooks'
import * as mapCapture from '../../../utils/mapCapture'
import { resetThumbState } from '../../../utils/resultThumbs'

// captureMapImage をモック（タイル取得をネットワークに頼らない）
vi.mock('../../../utils/mapCapture', async (importOriginal) => {
  const actual = await importOriginal()
  return { ...actual, captureMapImage: vi.fn() }
})

/**
 * (#59 / #44 / 電話帳型改訂) モバイル施設カード
 * - 生活者目線UI: 施設名（大きめ・太字）を先頭に、
 *   ラベル付きの基本項目行（種別・住所・電話・営業時間・Webサイト）を並べる
 * - 電話はtel:リンク、Webサイトは外部リンクとして個別にタップ可能
 *   （カードはbuttonでなくdiv。リンクタップで詳細シートは開かない）
 * - カテゴリ別追加項目（keyInfoFor）は基本4項目と重ならないものだけ表示
 * - OSM生データ（node/way、amenity=cafe、OSM ID）はカードの主表示にしない
 * - 住所・営業時間は未登録なら行ごとに出さない（捏造しない）
 * - 電話は常時行を表示。未登録なら「-」（リンクにはしない）
 *   (official-site-chip) Webサイト行は SNS リンク用で、公式サイトのみ
 *   （または未登録）の場合は行を出さない。公式サイトは右下の「公式」チップ。
 * - 詳細シートは廃止済み（onOpen なし）。 onSelect があればカードタップで選択する
 */

afterEach(() => cleanup())

const COFFEE = {
  type: 'node', id: 1001, lat: 34.85, lon: 135.5,
  name: 'テスト珈琲店',
  tags: {
    name: 'テスト珈琲店', amenity: 'cafe', cuisine: 'coffee',
    'addr:city': '大阪市', 'addr:suburb': '梅田', 'addr:street': '1-1', 'addr:housenumber': '12',
  },
}

describe('ユーティリティ関数（facilityLabels.js 経由の再エクスポート）', () => {
  it.each([
    [{ website: 'https://www.instagram.com/cafe/', 'contact:twitter': '@cafe' }, 'Instagram', 'https://www.instagram.com/cafe/'],
    [{ website: 'https://cafe.example/', 'contact:instagram': ' ', 'contact:twitter': '@cafe' }, 'X.com', 'https://x.com/cafe'],
    [{ 'contact:website': 'https://cafe.example/', 'contact:instagram': 'https://other.example/cafe' }, '公式サイト', 'https://cafe.example/'],
  ])('連絡先タグ %o から優先順位の高い有効なリンクを選ぶ', (tags, label, url) => {
    expect(facilityLinks(tags)[0]).toMatchObject({ label, url })
  })

  it('facilityName: name:ja → name → 種別名 → フォールバックの順で解決する', () => {
    expect(facilityName(COFFEE)).toBe('テスト珈琲店')
    expect(facilityName({ name: '呉市海事歴史科学館', tags: { 'name:ja': '大和ミュージアム' } })).toBe('大和ミュージアム')
    expect(facilityName({ tags: { 'name:ja': '日本語名' } })).toBe('日本語名')
    // 名前の無い施設は種別名（辞書ラベル）を表示
    expect(facilityName({ tags: { amenity: 'toilets' } })).toBe('トイレ')
    expect(facilityName({ tags: { amenity: 'restaurant' } })).toBe('レストラン全般')
    // 種別名が導けない場合は従来どおり（名称不明）
    expect(facilityName({})).toBe('（名称不明）')
    expect(facilityName({ tags: { amenity: 'bench' } })).toBe('ベンチ')
  })

  it('facilityName: データ側のセンチネル（名称なし）は「名前がない」として扱い、種別名またはフォールバックを返す', () => {
    // スクラップブックのアイテムは名前の無い施設に name:'名称なし' を格納する（データ出力用）。
    // 表示では種別名を使う（データ出力には影響させない）。
    expect(facilityName({ name: '名称なし' })).toBe('（名称不明）')
    expect(facilityName({ name: '名称なし', tags: { amenity: 'toilets' } })).toBe('トイレ')
    expect(facilityName({ name: '名称なし', tags: { 'name:ja': '日本語名' } })).toBe('日本語名')
    expect(facilityName({ name: 'テストカフェ' })).toBe('テストカフェ')
    expect(facilityName({ name: '' })).toBe('（名称不明）')
  })

  it('formatAddress: city→suburb→street→housenumber の順に連結する', () => {
    expect(formatAddress(COFFEE.tags)).toBe('大阪市 梅田 1-1 12')
    expect(formatAddress({ 'addr:street': '番地なし' })).toBe('番地なし')
    expect(formatAddress({})).toBe('')
    expect(formatAddress(null)).toBe('')
  })

  it('safeWebsite: http(s) URL のみ返し、それ以外は空文字', () => {
    expect(safeWebsite({ website: 'https://example.com' })).toBe('https://example.com')
    expect(safeWebsite({ official_website: 'http://example.jp' })).toBe('http://example.jp')
    expect(safeWebsite({ website: 'example.com' })).toBe('')
    expect(safeWebsite({})).toBe('')
    expect(safeWebsite(null)).toBe('')
  })
})

describe('MobileFacilityCard（#44 生活者目線デザイン）', () => {
  it('formatBuildingLevels: 地上・地下を整形し、未登録や不正値は空文字', () => {
    expect(formatBuildingLevels({ 'building:levels': '5' })).toBe('5階')
    expect(formatBuildingLevels({ 'building:levels': '5', 'building:levels:underground': '1' })).toBe('地上5階・地下1階')
    expect(formatBuildingLevels({ 'building:levels:underground': '2' })).toBe('地下2階')
    expect(formatBuildingLevels({})).toBe('')
    expect(formatBuildingLevels({ 'building:levels': 'abc' })).toBe('')
    expect(formatBuildingLevels(null)).toBe('')
  })

  it('建物の階数が登録されていれば階数行を表示し、なければ出ない', () => {
    const tower = {
      type: 'way', id: 55, lat: 34.8, lon: 135.5, name: 'テストタワー',
      tags: { name: 'テストタワー', building: 'office', 'building:levels': '12', 'building:levels:underground': '2' },
    }
    render(<MobileFacilityCard result={tower} />)
    expect(screen.getByText('階数')).toBeTruthy()
    expect(screen.getByText('地上12階・地下2階')).toBeTruthy()
    cleanup()
    render(<MobileFacilityCard result={COFFEE} />)
    expect(screen.queryByText('階数')).toBeNull()
  })

  it('formatFee/formatCapacity/formatLevel/formatSmoking/formatBrand の整形', () => {
    expect(formatFee({ fee: 'no' })).toBe('無料')
    expect(formatFee({ fee: 'yes' })).toBe('有料')
    expect(formatFee({ fee: 'yes', charge: '200円/30分' })).toBe('200円/30分')
    expect(formatFee({})).toBe('')
    expect(formatCapacity({ amenity: 'parking', capacity: '50' })).toEqual({ label: '駐車台数', text: '50台' })
    expect(formatCapacity({ amenity: 'parking', capacity: '50', 'capacity:disabled': '2' })).toEqual({ label: '駐車台数', text: '50台（車椅子用2台）' })
    expect(formatCapacity({ amenity: 'bicycle_parking', capacity: '30' })).toEqual({ label: '駐輪台数', text: '30台' })
    expect(formatCapacity({ amenity: 'restaurant', capacity: '40' })).toBeNull()
    expect(formatLevel({ level: '0' })).toBe('')
    expect(formatLevel({ level: 0 })).toBe('')
    expect(formatLevel({ level: '2' })).toBe('3階')
    expect(formatLevel({ level: '-1' })).toBe('地下1階')
    expect(formatLevel({})).toBe('')
    expect(formatSmoking({ smoking: 'no' })).toBe('禁煙')
    expect(formatSmoking({ smoking: 'separated' })).toBe('分煙')
    expect(formatSmoking({ smoking: 'unknown_value' })).toBe('')
    expect(formatBrand({ name: '店舗A', tags: { name: '店舗A', brand: 'チェーンB' } })).toBe('チェーンB')
    expect(formatBrand({ name: 'チェーンB', tags: { name: 'チェーンB', brand: 'チェーンB' } })).toBe('')
    expect(formatBrand({ name: '店舗A', tags: { name: '店舗A' } })).toBe('')
  })

  it('料金・所在階・喫煙・ブランドが登録されていれば行を表示する', () => {
    const shop = {
      type: 'node', id: 88, lat: 34.8, lon: 135.5, name: '駅ビル店',
      tags: { name: '駅ビル店', shop: 'clothes', level: '2', fee: 'yes', smoking: 'no', brand: 'テストチェーン' },
    }
    render(<MobileFacilityCard result={shop} />)
    expect(screen.getByRole('heading').textContent).toBe('駅ビル店（3階）')
    expect(screen.queryByText('所在階')).toBeNull()
    expect(screen.getByText('料金')).toBeTruthy()
    expect(screen.getByText('有料')).toBeTruthy()
    expect(screen.getByText('喫煙')).toBeTruthy()
    expect(screen.getByText('禁煙')).toBeTruthy()
    expect(screen.getByText('ブランド')).toBeTruthy()
    expect(screen.getByText('テストチェーン')).toBeTruthy()
  })

  it('名称・日本語の施設タイプ・住所を表示する', () => {
    render(<MobileFacilityCard result={COFFEE} />)
    // 施設名は大きめ・太字のh3（電話帳型カード）
    const heading = screen.getByRole('heading', { name: 'テスト珈琲店' })
    expect(heading).toBeTruthy()
    // 施設タイプは日本語ラベル（amenity=cafe → 喫茶店）
    expect(screen.getByText('喫茶店')).toBeTruthy()
    expect(screen.getByText(/大阪市 梅田 1-1 12/)).toBeTruthy()
  })

  it('(icon-whitespace-3) 施設名左のアイコンは余白切り取り用の scale クラスを持つ（枠いっぱいに見える）', () => {
    render(<MobileFacilityCard result={COFFEE} />)
    const icon = document.querySelector('img[alt=""][aria-hidden="true"]')
    expect(icon).toBeTruthy()
    expect(icon.className).toContain('scale-[1.0667]') // 64/60: 2px 余白分を拡大してトリミング
    // (facility-card-icon-smaller) 施設名の文字サイズ（text-base = 16px）に合わせて縮小
    expect(icon.className).toContain('h-4 w-4') // レイアウトボックスは 16px
    expect(icon.className).not.toContain('h-6') // 旧 24px 枠への変更戻し防止
  })

  it('OSMの生タグ値はカードに出さない（OSM IDは詳細情報にリンクとして表示する）', () => {
    render(<MobileFacilityCard result={COFFEE} />)
    expect(screen.queryByText(/^cafe$/)).toBeNull()
    expect(screen.queryByText(/^coffee$/)).toBeNull()
    const osmLink = screen.getByRole('link', { name: 'node/1001' })
    expect(osmLink.getAttribute('href')).toBe('https://www.openstreetmap.org/node/1001')
    expect(osmLink.getAttribute('target')).toBe('_blank')
    // (design-p2) カード内リンクは下線で通常テキストと区別可能にする
    expect(osmLink.className).toContain('underline')
  })

  it('施設情報は初期閉じ（design-fix-info-closed）で OSM ID は隠れ、開くと表示され、リンクでカードは選択されない', () => {
    const onSelect = vi.fn()
    render(<MobileFacilityCard result={{ ...COFFEE, type: 'way' }} onSelect={onSelect} showMapThumb compact />)
    // (design-fix-info-closed) compact でも初期閉じ（開閉はユーザー操作のみ）
    const toggle = screen.getByRole('button', { name: '施設情報' })
    expect(toggle.getAttribute('aria-expanded')).toBe('false')
    // (design-p1) 開閉記号はシェブロン1系統: 閉 ▸ / 開 ▾
    expect(toggle.textContent).toContain('▸')
    expect(screen.queryByRole('link', { name: 'way/1001' })).toBeNull()
    // 開くと出る
    fireEvent.click(toggle)
    expect(toggle.getAttribute('aria-expanded')).toBe('true')
    expect(toggle.textContent).toContain('▾')
    const osmLink = screen.getByRole('link', { name: 'way/1001' })
    expect(osmLink.getAttribute('href')).toBe('https://www.openstreetmap.org/way/1001')
    // 閉じてからは見えなくなる
    fireEvent.click(toggle)
    expect(screen.queryByRole('link', { name: 'way/1001' })).toBeNull()
    expect(toggle.textContent).toContain('▸')
    fireEvent.click(toggle)
    expect(toggle.textContent).toContain('▾')
    fireEvent.click(screen.getByRole('link', { name: 'way/1001' }))
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('電話・公式サイト・営業時間が登録されていれば表示される', () => {
    const full = {
      type: 'way', id: 77, lat: 34.8, lon: 135.5,
      // parseOverpassResponse は tags.name をトップレベルの name にも置く
      name: 'みらい公園',
      tags: {
        name: 'みらい公園', leisure: 'park',
        phone: '06-1234-5678',
        website: 'https://park.example.jp',
        opening_hours: '09:00-17:00',
        'addr:city': '高槻市',
      },
    }
    render(<MobileFacilityCard result={full} />)
    expect(screen.getByText('公園')).toBeTruthy()
    expect(screen.getByText(/06-1234-5678/)).toBeTruthy()
    // (official-site-chip) 公式サイトのリンク行は廃止済みで、
    // 右下のチップ列の 🌐＋「公式」チップが公式サイトへの導線になる
    const siteChip = screen.getByRole('link', { name: /公式サイトを開く/ })
    expect(siteChip.getAttribute('href')).toBe('https://park.example.jp')
    expect(screen.queryByText(/公式サイト/)).toBeNull()
    expect(screen.getByText(/9:00〜17:00/)).toBeTruthy()
  })

  it.each([
    [undefined, '公衆電話'],
    ['名称なし', '公衆電話'],
    ['駅前電話ボックス', '駅前電話ボックス'],
  ])('公衆電話の名前が %s のときは「%s」と表示する', (name, heading) => {
    const result = { type: 'node', id: 9, name, tags: { amenity: 'telephone' } }
    render(<MobileFacilityCard result={result} />)
    expect(screen.getByRole('heading', { name: heading })).toBeTruthy()
  })

  it('住所・営業時間が未登録なら行ごとに出ない（捏造しない）', () => {
    const bare = { type: 'node', id: 9, lat: 34.8, lon: 135.5, tags: { amenity: 'unknown_value' } }
    render(<MobileFacilityCard result={bare} />)
    expect(screen.getByRole('heading', { name: '（名称無し）' })).toBeTruthy()
    expect(screen.queryByText(/大阪市/)).toBeNull()
    expect(screen.queryByText(/公式サイト/)).toBeNull()
    expect(screen.queryByText(/📞/)).toBeNull()
    // 住所・営業時間は未登録なので行自体が存在しない
    expect(screen.queryByText('住所')).toBeNull()
    expect(screen.queryByText('営業時間')).toBeNull()
  })

  it('電話・Webサイトは未登録でも常時行を表示し「-」と表記する（モバイル）', () => {
    // 電話・Webサイトともに未登録のCOFFEE
    render(<MobileFacilityCard result={COFFEE} />)
    expect(screen.getByText('電話')).toBeTruthy()
    expect(screen.getByText('Webサイト')).toBeTruthy()
    // 「-」が電話行・Webサイト行のそれぞれ1つずつ（合計2つ）
    expect(screen.getAllByText('-')).toHaveLength(2)
    // 未登録なのでtel:リンク・外部リンクは出ない
    expect(screen.queryByRole('link', { name: /電話/ })).toBeNull()
    expect(screen.queryByRole('link', { name: /公式サイト/ })).toBeNull()
  })

  it('見出し行には種別チップ・「🔎詳細」ボタンが無く、種別は情報行（ラベル「種別」＋値）として表示される', () => {
    render(<MobileFacilityCard result={COFFEE} />)
    // 「🔎詳細」ボタンは存在しない
    expect(screen.queryByText('🔎詳細')).toBeNull()
    // 種別は情報行の書式（グレーラベル「種別」＋値「喫茶店」）で表示
    expect(screen.getByText('種別')).toBeTruthy()
    const typeRow = screen.getByText('喫茶店').closest('p')
    expect(typeRow).toBeTruthy()
  })

  it('カードはbutton要素ではなくdiv（リンクを内包する電話帳型カード）', () => {
    // overpass.js が tags.name を上位に正規化した形（result.name 付き）を模す
    const full = {
      type: 'way', id: 77, lat: 34.8, lon: 135.5,
      name: 'みらい公園',
      tags: {
        name: 'みらい公園', leisure: 'park',
        phone: '06-1234-5678',
        website: 'https://park.example.jp',
      },
    }
    render(<MobileFacilityCard result={full} />)
    const card = screen.getByRole('heading', { name: 'みらい公園' }).closest('div[class*="border"]')
    expect(card.tagName).toBe('DIV')
    expect(card.getAttribute('role')).not.toBe('button')
  })

  it('基本項目行は住所・電話・営業時間・Webサイトの順にラベル付きで表示される', () => {
    const full = {
      type: 'way', id: 78, lat: 34.8, lon: 135.5,
      tags: {
        name: 'みらい公園', leisure: 'park',
        phone: '06-1234-5678',
        website: 'https://park.example.jp',
        'contact:instagram': '@park',
        opening_hours: '09:00-17:00',
        'addr:city': '高槻市',
      },
    }
    render(<MobileFacilityCard result={full} />)
    // ラベル表示（現行ルール: 登録済みのみ。この結果は4項目すべて登録済み）
    expect(screen.getByText('住所')).toBeTruthy()
    expect(screen.getByText('電話')).toBeTruthy()
    expect(screen.getByText('営業時間')).toBeTruthy()
    // (official-site-chip) Webサイト行には SNS リンクだけが載る
    // （公式サイトは右下の「公式」チップが担うため行には出ない）
    expect(screen.getByText('Webサイト')).toBeTruthy()
    expect(screen.getByRole('link', { name: /Instagram/ })).toBeTruthy()
    expect(screen.queryByText(/公式サイト/)).toBeNull()
    // 行の順序: 住所 < 電話 < 営業時間 < Webサイト
    const rows = ['住所', '電話', '営業時間', 'Webサイト'].map((label) => screen.getByText(label))
    expect(rows[0].compareDocumentPosition(rows[1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(rows[1].compareDocumentPosition(rows[2]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    expect(rows[2].compareDocumentPosition(rows[3]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
  })

  it('(official-site-chip) 公式サイトのみで SNS が無ければ Webサイト行は出ない（行全体が「公式」チップに置換）', () => {
    const full = {
      type: 'way', id: 80, lat: 34.8, lon: 135.5,
      tags: { name: 'みらい公園', leisure: 'park', website: 'https://park.example.jp' },
    }
    render(<MobileFacilityCard result={full} />)
    expect(screen.queryByText('Webサイト')).toBeNull()
    expect(screen.getByRole('link', { name: /公式サイトを開く/ })).toBeTruthy()
  })

  it('電話はtel:リンク、公式サイトは右下の「公式」チップ（target=_blank）として個別にタップできる', () => {
    const full = {
      type: 'way', id: 79, lat: 34.8, lon: 135.5,
      tags: {
        name: 'みらい公園', leisure: 'park',
        phone: '06-1234-5678',
        website: 'https://park.example.jp',
      },
    }
    render(<MobileFacilityCard result={full} />)
    const phoneLink = screen.getByRole('link', { name: /06-1234-5678/ })
    expect(phoneLink.getAttribute('href')).toBe('tel:06-1234-5678')
    // (official-site-chip) 公式サイトは「公式」チップのリンクになる
    const webLink = screen.getByRole('link', { name: /公式サイト/ })
    expect(webLink.getAttribute('href')).toBe('https://park.example.jp')
    expect(webLink.getAttribute('target')).toBe('_blank')
    expect(webLink.getAttribute('rel')).toContain('noopener')
  })

  it('(#61) wheelchairが登録されていれば車椅子バッジを表示する', () => {
    const r = {
      type: 'node', id: 1, lat: 34.8, lon: 135.5,
      tags: { name: 'テスト店舗', amenity: 'cafe', wheelchair: 'yes' }
    }
    render(<MobileFacilityCard result={r} />)
    expect(screen.getByRole('img', { name: '車椅子対応' })).toBeTruthy()
  })

  it('(#61) wheelchair=limited / no でもそれぞれのラベルでバッジが出る', () => {
    render(<MobileFacilityCard result={{ type: 'node', id: 2, tags: { amenity: 'cafe', wheelchair: 'limited' } }} />)
    expect(screen.getByRole('img', { name: '車椅子一部対応（条件付き）' })).toBeTruthy()
    cleanup()
    render(<MobileFacilityCard result={{ type: 'node', id: 3, tags: { amenity: 'cafe', wheelchair: 'no' } }} />)
    expect(screen.getByText('♿ 車椅子非対応')).toBeTruthy()
  })

  it('(#61) wheelchair未登録ならバッジは出ない', () => {
    render(<MobileFacilityCard result={COFFEE} />)
    expect(screen.queryByText(/♿/)).toBeNull()
  })
})

describe('MobileFacilityCard: カテゴリ別追加項目 (A3)', () => {
  it('飲食店にはカテゴリに意味のあるcuisine属性を追加項目として表示する', () => {
    const r = { type: 'node', id: 30, name: '梅田ラーメン', tags: { amenity: 'restaurant', name: '梅田ラーメン', cuisine: 'ramen', opening_hours: '11:00-23:00' } }
    render(<MobileFacilityCard result={r} />)
    expect(screen.getByText(/🍴 ramen/)).toBeTruthy()
    // 営業時間は基本項目としてラベル付き行で表示される
    expect(screen.getByText('営業時間')).toBeTruthy()
    expect(screen.getByText(/11:00〜23:00/)).toBeTruthy()
  })

  it('トイレでも登録済みの基本項目は表示され、車椅子バッジも出る', () => {
    // 電話帳型カードでは基本4項目（住所・電話・営業時間・Webサイト）は
    // カテゴリに関わらず登録済みなら表示される（A3の項目抑制は追加項目に限定）
    const r = { type: 'node', id: 31, tags: { amenity: 'toilets', phone: '06-2222-2222', website: 'https://toilet.example', opening_hours: '24/7', 'addr:city': '北区', wheelchair: 'yes' } }
    render(<MobileFacilityCard result={r} />)
    expect(screen.getByText(/北区/)).toBeTruthy()
    const phoneLink = screen.getByRole('link', { name: /06-2222-2222/ })
    expect(phoneLink.getAttribute('href')).toBe('tel:06-2222-2222')
    expect(screen.getByRole('link', { name: /公式サイト/ })).toBeTruthy()
    expect(screen.getByText(/24時間営業/)).toBeTruthy()
    // wheelchairはバッジとして引き続き表示
    expect(screen.getByRole('img', { name: '車椅子対応' })).toBeTruthy()
  })

  describe('#78 extraBadges（バリアフリーカードのバッジ群の置き場）', () => {
    const extraBadges = (
      <div className="flex flex-wrap gap-1.5">
        <span className="text-[11px] border rounded-md px-2 py-0.5 inline-block">点字ブロック 有</span>
        <span className="text-[11px] border rounded-md px-2 py-0.5 inline-block">80 m</span>
      </div>
    )

    it('extraBadges が渡された場合は施設名行の直下に常時表示される（compact / 非compact 両方）', () => {
      render(<MobileFacilityCard result={COFFEE} extraBadges={extraBadges} />)
      expect(screen.getByText('点字ブロック 有')).toBeTruthy()
      expect(screen.getByText('80 m')).toBeTruthy()
      cleanup()
      render(<MobileFacilityCard result={COFFEE} onSelect={vi.fn()} extraBadges={extraBadges} />)
      expect(screen.getByText('点字ブロック 有')).toBeTruthy()
      expect(screen.getByText('80 m')).toBeTruthy()
    })

    it('extraBadges が渡された場合は内蔵の車椅子バッジ（wcBadge）は出ない', () => {
      const r = { type: 'node', id: 40, lat: 34.8, lon: 135.5, tags: { name: 'テスト店舗', amenity: 'cafe', wheelchair: 'yes' } }
      render(<MobileFacilityCard result={r} extraBadges={extraBadges} />)
      expect(screen.queryByText('♿ 車椅子対応')).toBeNull()
      expect(screen.getByText('点字ブロック 有')).toBeTruthy()
    })

    it('extraBadges がなければ車椅子は右下だけに出る', () => {
      const r = { type: 'node', id: 41, lat: 34.8, lon: 135.5, tags: { name: 'テスト店舗', amenity: 'cafe', wheelchair: 'yes' } }
      render(<MobileFacilityCard result={r} />)
      expect(screen.getByRole('img', { name: '車椅子対応' })).toBeTruthy()
    })

    it('compact（onSelect）でも「🔎 詳細」ボタンは出ない（詳細シート廃止）', () => {
      render(<MobileFacilityCard result={COFFEE} extraBadges={extraBadges} />)
      expect(screen.queryByText('🔎 詳細')).toBeNull()
      cleanup()
      render(<MobileFacilityCard result={COFFEE} onSelect={vi.fn()} extraBadges={extraBadges} />)
      expect(screen.queryByText('🔎 詳細')).toBeNull()
    })
  })

  it('駅でも登録済みの営業時間は基本項目として表示される', () => {
    const r = { type: 'node', id: 32, name: 'テスト駅', tags: { railway: 'station', name: 'テスト駅', opening_hours: '05:00-24:00', 'addr:city': '吹田市' } }
    render(<MobileFacilityCard result={r} />)
    expect(screen.getByText(/吹田市/)).toBeTruthy()
    expect(screen.getByText(/5:00〜24:00/)).toBeTruthy()
  })

  it('カテゴリ追加項目は基本4項目と重ならないものだけ表示する（二重表示しない）', () => {
    // cafeプロファイルのattrs: address, phone, opening_hours, cuisine, website
    // → 基本4項目（address/phone/opening_hours/website）は基本行で済み、
    //   追加行に出るのは cuisine のみ
    const r = {
      type: 'node', id: 33, name: 'テストカフェ',
      tags: {
        amenity: 'cafe', name: 'テストカフェ', cuisine: 'coffee',
        phone: '06-1111-2222', website: 'https://cafe.example',
        opening_hours: '08:00-20:00', 'addr:city': '大阪市',
      },
    }
    render(<MobileFacilityCard result={r} />)
    // cuisine は追加項目として1回だけ表示
    expect(screen.getAllByText(/🍴 coffee/)).toHaveLength(1)
    // 基本項目の値もそれぞれ1回だけ表示（追加行で二重表示されていない）
    expect(screen.getAllByText(/06-1111-2222/)).toHaveLength(1)
    expect(screen.getAllByText(/8:00〜20:00/)).toHaveLength(1)
    // (official-site-chip) 公式サイトは「公式」チップが1つだけ（本文のリンク行は廃止）
    expect(screen.getAllByRole('link', { name: /公式サイト/ })).toHaveLength(1)
    expect(screen.getAllByText(/大阪市/)).toHaveLength(1)
  })
})

describe('MobileFacilityCard: 連絡先・関連リンク（メール/FAX/SNS/Wikipedia/Wikidata）', () => {
  const WITH_CONTACT = {
    type: 'node', id: 2001, lat: 34.85, lon: 135.5,
    name: 'テスト資料館',
    tags: {
      name: 'テスト資料館', amenity: 'museum',
      'contact:email': 'info@example.jp',
      'contact:fax': '06-9999-8888',
      'contact:facebook': 'https://www.facebook.com/testmuseum',
      'contact:youtube': 'https://www.youtube.com/@testmuseum',
      wikipedia: 'ja:测试',
      wikidata: 'Q42',
    },
  }

  it('メール/FAX/SNSが登録されていれば施設情報行を表示し、Wikipediaは右下チップ列の「Wiki」チップになる（非compact）', () => {
    render(<MobileFacilityCard result={WITH_CONTACT} />)
    const mail = screen.getByRole('link', { name: /info@example.jp/ })
    expect(mail.getAttribute('href')).toBe('mailto:info@example.jp')
    expect(screen.getByText(/FAX/)).toBeTruthy()
    expect(screen.getByText(/06-9999-8888/)).toBeTruthy()
    const fb = screen.getByRole('link', { name: /Facebook/ })
    expect(fb.getAttribute('href')).toBe('https://www.facebook.com/testmuseum')
    expect(fb.getAttribute('target')).toBe('_blank')
    const yt = screen.getByRole('link', { name: /YouTube/ })
    expect(yt.getAttribute('href')).toBe('https://www.youtube.com/@testmuseum')
    // (design-fix-wiki-chip-row) Wikipediaは右下の設備チップ列に並ぶ
    // 「Wiki」文字チップ（aria-labelで目的を表現）。旧Wアイコンは削除済み。
    // (design-fix-wikidata-info) Qチップは廃止。
    const wiki = screen.getByRole('link', { name: /Wikipediaで読む/ })
    expect(wiki.getAttribute('href')).toBe('https://ja.wikipedia.org/wiki/%E6%B5%8B%E8%AF%95')
    expect(wiki.getAttribute('target')).toBe('_blank')
    expect(wiki.textContent).toBe('Wiki')
    // Wikiチップは設備チップ列（corner-icons）の中に横並びで含まれる
    expect(screen.getByTestId('corner-icons').contains(wiki)).toBe(true)
    expect(screen.queryByRole('link', { name: /Wikidataで見る/ })).toBeNull()
    expect(screen.queryByText('Q')).toBeNull()
    // (design-fix-wikidata-info) Wikidataは施設情報内のリンク行（非compactは常時表示）
    const wd = screen.getByRole('link', { name: 'Q42' })
    expect(wd.getAttribute('href')).toBe('https://www.wikidata.org/wiki/Q42')
    expect(wd.getAttribute('target')).toBe('_blank')
    expect(screen.getByText('Wikidata')).toBeTruthy()
    expect(screen.queryByText('Wikipediaで読む')).toBeNull()
    expect(screen.queryByText('Wikidataで見る')).toBeNull()
  })

  it('compact では施設情報は初期閉じ（design-fix-info-closed）、開くと連絡先リンクが見える', () => {
    render(<MobileFacilityCard result={WITH_CONTACT} onSelect={() => {}} />)
    // (design-fix-info-closed) 初期閉じ: メール・FAX・SNS は隠れている
    expect(screen.getByRole('button', { name: '施設情報' }).getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByRole('link', { name: /info@example.jp/ })).toBeNull()
    expect(screen.queryByRole('link', { name: /Facebook/ })).toBeNull()
    expect(screen.queryByRole('link', { name: /YouTube/ })).toBeNull()
    // (design-fix-wiki-chip-row) Wikipedia は右下の設備チップ列の「Wiki」
    // チップ（施設情報の開閉領域の外）なので最初から見える
    expect(screen.getByRole('link', { name: /Wikipediaで読む/ })).toBeTruthy()
    expect(screen.getByTestId('corner-icons').contains(screen.getByRole('link', { name: /Wikipediaで読む/ }))).toBe(true)
    // (design-fix-wikidata-info) Qチップは廃止。Wikidataリンク行は
    // 施設情報展開内（初期閉じでは隠れている）
    expect(screen.queryByRole('link', { name: /Wikidataで見る/ })).toBeNull()
    expect(screen.queryByRole('link', { name: 'Q42' })).toBeNull()
    // 開くとメール・FAX・SNS が出る。Wikiアイコンは常時残る
    fireEvent.click(screen.getByRole('button', { name: '施設情報' }))
    expect(screen.getByRole('link', { name: /info@example.jp/ })).toBeTruthy()
    expect(screen.getByRole('link', { name: /Facebook/ })).toBeTruthy()
    expect(screen.getByRole('link', { name: /YouTube/ })).toBeTruthy()
    expect(screen.getByRole('link', { name: /Wikipediaで読む/ })).toBeTruthy()
    // 開くと Wikidata リンク行が出る（OpenStreetMap ID の上）
    expect(screen.getByRole('link', { name: 'Q42' })).toBeTruthy()
    // 閉じるとメール・FAX・SNSは隠れる（閉じたときに無駄なく）。Wikiアイコンは残る
    fireEvent.click(screen.getByRole('button', { name: '施設情報' }))
    expect(screen.queryByRole('link', { name: /info@example.jp/ })).toBeNull()
    expect(screen.queryByText(/06-9999-8888/)).toBeNull()
    expect(screen.getByRole('link', { name: /Wikipediaで読む/ })).toBeTruthy()
    expect(screen.queryByRole('link', { name: 'Q42' })).toBeNull()
    // 開き直すと出る
    fireEvent.click(screen.getByRole('button', { name: '施設情報' }))
    expect(screen.getByRole('link', { name: /Facebook/ })).toBeTruthy()
  })

  it('未登録なら該当行は出ない（捏造しない・ラベルも行ごとに出ない）', () => {
    render(<MobileFacilityCard result={COFFEE} />)
    expect(screen.queryByText('メール')).toBeNull()
    expect(screen.queryByText('FAX')).toBeNull()
    expect(screen.queryByText('Facebook')).toBeNull()
    expect(screen.queryByText('YouTube')).toBeNull()
    expect(screen.queryByRole('link', { name: /Wikipediaで読む/ })).toBeNull()
    expect(screen.queryByRole('link', { name: /Wikidataで見る/ })).toBeNull()
    // (design-fix-wikidata-info) wikidata タグ无しの施設には Wikidata 行も出ない
    expect(screen.queryByText('Wikidata')).toBeNull()
  })

  it('SNSリンクはタグキーの生表記（contact:* 等）を出さない', () => {
    render(<MobileFacilityCard result={WITH_CONTACT} />)
    expect(screen.queryByText(/contact:/)).toBeNull()
    expect(screen.queryByText(/wikipedia/)).toBeNull()
  })

  it('email/fax の contact: 接頭辞なしタグも拾う', () => {
    const r = {
      type: 'node', id: 2002, lat: 34.85, lon: 135.5,
      name: 'テスト商店',
      tags: { name: 'テスト商店', shop: 'convenience', email: 'shop@example.jp', fax: '06-0000-1111' },
    }
    render(<MobileFacilityCard result={r} />)
    expect(screen.getByRole('link', { name: /shop@example.jp/ }).getAttribute('href')).toBe('mailto:shop@example.jp')
    expect(screen.getByText(/06-0000-1111/)).toBeTruthy()
  })

  it('Wikipedia/Wikidataタグが無い・不正な値ならリンクを出さない', () => {
    const r = {
      type: 'node', id: 2003, lat: 34.85, lon: 135.5,
      name: 'テスト橋',
      tags: { name: 'テスト橋', waterway: 'bridge', wikipedia: '   ', wikidata: 'brand:wikidata;invalid' },
    }
    render(<MobileFacilityCard result={r} />)
    expect(screen.queryByRole('link', { name: /Wikipediaで読む/ })).toBeNull()
    expect(screen.queryByRole('link', { name: /Wikidataで見る/ })).toBeNull()
    // (design-fix-wikidata-info) 不正な wikidata タグでは施設情報内の行も出ない
    expect(screen.queryByText('Wikidata')).toBeNull()
  })

  it('Facebook/YouTubeのアカウント名（URLでない値）もリンク組み立てできる', () => {
    const r = {
      type: 'node', id: 2004, lat: 34.85, lon: 135.5,
      name: 'テスト食堂',
      tags: { name: 'テスト食堂', amenity: 'restaurant', 'contact:facebook': '@testdining' },
    }
    render(<MobileFacilityCard result={r} />)
    const fb = screen.getByRole('link', { name: /Facebook/ })
    expect(fb.getAttribute('href')).toBe('https://facebook.com/testdining')
    expect(fb.getAttribute('target')).toBe('_blank')
  })
})

describe('MobileFacilityCard: Wikipedia「Wiki」チップとWikidataリンク行（design-fix-wiki-chip-row / design-fix-wikidata-info）', () => {
  // サムネイル帯の右下配置を確認するためのフィクスチャ（車椅子チップも出す）
  const WITH_WIKI = {
    type: 'node', id: 2101, lat: 34.85, lon: 135.5,
    name: 'テストカフェ',
    tags: { name: 'テストカフェ', amenity: 'cafe', wheelchair: 'yes', wikipedia: 'ja:テスト', wikidata: 'Q42' },
  }

  beforeEach(() => {
    resetThumbState()
    vi.clearAllMocks()
  })

  it('(design-fix-wiki-chip-row) Qチップは廃止。Wiki文字チップが右下の設備チップ列に入る（施設情報の開閉領域の外）', async () => {
    // wikipedia/wikidata タグは写真ソースにもなるため fetch を無効化しておく
    const request = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false })
    try {
      const { container } = render(
        <MobileFacilityCard result={WITH_WIKI} compact showMapThumb mapImage="data:image/jpeg;base64,THUMB" />
      )
      // 施設 info 内の旧テキストリンクは出ない
      expect(screen.queryByText('Wikipediaで読む')).toBeNull()
      expect(screen.queryByText('Wikidataで見る')).toBeNull()
      // (design-fix-wiki-chip-row) 旧: 縦積みアイコンスタック（wiki-icons）は削除済み
      expect(container.querySelector('[data-testid="wiki-icons"]')).toBeNull()
      // Wiki と車椅子は右寄せの同じ列に並ぶ。
      const chips = screen.getByTestId('facility-badges')
      expect(chips).toBeTruthy()
      const links = within(chips).getAllByRole('link')
      // (design-fix-wikidata-info) wikidata タグがあっても Qチップは出ない
      expect(links.map((l) => l.getAttribute('aria-label'))).toEqual(['Wikipediaで読む'])
      expect(links.map((l) => l.getAttribute('href'))).toEqual([
        'https://ja.wikipedia.org/wiki/%E3%83%86%E3%82%B9%E3%83%88',
      ])
      expect(links.every((l) => l.getAttribute('target') === '_blank')).toBe(true)
      // W アイコンではなく「Wiki」文字チップ
      expect(links.map((l) => l.textContent)).toEqual(['Wiki'])
      expect(screen.getByRole('button', { name: '施設情報' }).getAttribute('aria-expanded')).toBe('false')
      expect(chips.lastElementChild).toBe(links[0])
      expect(within(chips).getByRole('img', { name: '車椅子対応' })).toBeTruthy()
      expect(chips.className).toContain('ml-auto')
      expect(links.every((l) => l.className.includes('ring-1'))).toBe(true)
    } finally {
      request.mockRestore()
    }
  })

  it('(design-fix-wikidata-info) 施設情報展開内に「Wikidata Q〜」リンク行が OSM ID の上に出る', async () => {
    const request = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false })
    try {
      render(
        <MobileFacilityCard result={WITH_WIKI} compact showMapThumb mapImage="data:image/jpeg;base64,THUMB" />
      )
      // 初期閉じでは行が出ない
      expect(screen.queryByText('Wikidata')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: '施設情報' }))
      const wd = screen.getByRole('link', { name: 'Q42' })
      expect(wd.getAttribute('href')).toBe('https://www.wikidata.org/wiki/Q42')
      expect(wd.getAttribute('target')).toBe('_blank')
      // OpenStreetMap ID 行より上にある（DOM 順で Wikidata が先）
      const osm = screen.getByRole('link', { name: 'node/2101' })
      const pos = wd.compareDocumentPosition(osm)
      expect(pos & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
      expect(screen.getByText('Wikidata')).toBeTruthy()
      expect(screen.getByText('OpenStreetMap ID')).toBeTruthy()
    } finally {
      request.mockRestore()
    }
  })

  it('(design-fix-wikidata-info) wikidata タグが無い施設には行が出ない', async () => {
    const request = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false })
    try {
      render(
        <MobileFacilityCard
          result={{ ...WITH_WIKI, tags: { name: 'テストカフェ', amenity: 'cafe', wikipedia: 'ja:テスト' } }}
          compact showMapThumb mapImage="data:image/jpeg;base64,THUMB"
        />
      )
      fireEvent.click(screen.getByRole('button', { name: '施設情報' }))
      expect(screen.queryByText('Wikidata')).toBeNull()
      expect(screen.getByRole('link', { name: 'node/2101' })).toBeTruthy()
    } finally {
      request.mockRestore()
    }
  })

  it('(design-fix-wiki-chip-row / design-fix-plus-corner) ＋ボタンは左の操作列、Wikiは右の設備チップ列に並ぶ', async () => {
    const request = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false })
    try {
      render(
        <MobileFacilityCard result={WITH_WIKI} compact showMapThumb onSelect={vi.fn()} mapImage="data:image/jpeg;base64,THUMB" />
      )
      const addBtn = screen.getByRole('button', { name: 'スクラップブックに追加' })
      const chips = screen.getByTestId('corner-icons')
      expect(chips.className).toContain('flex-wrap')
      expect(addBtn.parentElement).toBe(chips)
      expect(addBtn.className).not.toContain('absolute')
      const wiki = within(screen.getByTestId('facility-badges')).getByRole('link', { name: /Wikipediaで読む/ })
      expect(wiki.textContent).toBe('Wiki')
      expect(screen.getByRole('img', { name: '車椅子対応' })).toBeTruthy()
    } finally {
      request.mockRestore()
    }
  })

  it('＋ボタンが無いとき（hideMemoToggle）も Wiki チップは設備チップ列のまま', async () => {
    const request = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false })
    try {
      render(
        <MobileFacilityCard result={WITH_WIKI} compact showMapThumb hideMemoToggle mapImage="data:image/jpeg;base64,THUMB" />
      )
      expect(screen.queryByRole('button', { name: 'スクラップブックに追加' })).toBeNull()
      const chips = screen.getByTestId('facility-badges')
      expect(within(chips).getByRole('link', { name: /Wikipediaで読む/ })).toBeTruthy()
    } finally {
      request.mockRestore()
    }
  })

  it('Wiki チップをタップしてもカードの選択（onSelect）を発火しない', async () => {
    const request = vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: false })
    try {
      const onSelect = vi.fn()
      render(
        <MobileFacilityCard result={WITH_WIKI} compact showMapThumb onSelect={onSelect} mapImage="data:image/jpeg;base64,THUMB" />
      )
      const chips = screen.getByTestId('facility-badges')
      fireEvent.click(within(chips).getByRole('link', { name: /Wikipediaで読む/ }))
      expect(onSelect).not.toHaveBeenCalled()
      // カード本体（施設名）のタップは従来どおり選択される（spy が機能することの確認）
      fireEvent.click(screen.getByRole('heading', { name: /テストカフェ/ }))
      expect(onSelect).toHaveBeenCalledTimes(1)
    } finally {
      request.mockRestore()
    }
  })

  it('タグが無い・不正な値なら Wiki チップを出さない', () => {
    const { container: c1 } = render(
      <MobileFacilityCard result={{ ...WITH_WIKI, tags: { name: 'テストカフェ', amenity: 'cafe' } }} compact />
    )
    expect(screen.queryByRole('link', { name: /Wikipediaで読む/ })).toBeNull()
    expect(screen.queryByText('Wikidata')).toBeNull()
    const { container: c2 } = render(
      <MobileFacilityCard
        result={{ ...WITH_WIKI, tags: { ...WITH_WIKI.tags, wikipedia: '   ', wikidata: 'brand:wikidata' } }}
        compact
      />
    )
    expect(c2.querySelector('[data-testid="wiki-icons"]')).toBeNull()
    expect(screen.queryByRole('link', { name: /Wikipediaで読む/ })).toBeNull()
    expect(screen.queryByRole('link', { name: /Wikidataで見る/ })).toBeNull()
  })
})

describe('facilityTypeLabel（日本語施設タイプ）', () => {
  it('主要タグ値を辞書で日本語化する', () => {
    expect(facilityTypeLabel({ tags: { amenity: 'cafe' } })).toBe('喫茶店')
    expect(facilityTypeLabel({ tags: { shop: 'convenience' } })).toBe('コンビニエンスストア')
    expect(facilityTypeLabel({ tags: { leisure: 'park' } })).toBe('公園')
    expect(facilityTypeLabel({ tags: { railway: 'station' } })).toBe('鉄道の停車場/駅')
    // healthcare= は iD 7.x で廃止キー（amenity= へ統合済み）のためamenityで検証
    expect(facilityTypeLabel({ tags: { amenity: 'dentist' } })).toBe('歯医者')
  })

  it('辞書未登録値はカテゴリ照合でラベルを取得する', () => {
    // amenity=sushi は辞書なし → food_drink カテゴリに一致 → 「飲食店（すべて）」
    expect(facilityTypeLabel({ tags: { amenity: 'sushi' } })).toBe('飲食店（すべて）')
    // amenity=plaza は辞書なし → park カテゴリに一致 → 「公園・広場」
    expect(facilityTypeLabel({ tags: { amenity: 'plaza' } })).toBe('公園・広場')
  })

  it('何も一致しなければ「施設」となる', () => {
    expect(facilityTypeLabel({ tags: {} })).toBe('施設')
    expect(facilityTypeLabel({})).toBe('施設')
  })
})

describe('スクラップブックボタン（第2ピース）', () => {
  // このブロックだけ localStorage・ストアをリセットして隔離する
  beforeEach(() => {
    localStorage.clear()
    resetMemochoStore()
    resetScrapbooksStore()
  })
  afterEach(() => {
    localStorage.clear()
    resetMemochoStore()
    resetScrapbooksStore()
  })

  it('ボタンで追加でき、表示が「スクラップブックから削除」に変わる（aria-pressed も更新）', () => {
    render(<MobileFacilityCard result={COFFEE} />)
    const btn = screen.getByRole('button', { name: /スクラップブックに追加/ })
    expect(btn.getAttribute('aria-pressed')).toBe('false')
    // 未登録: 緑背景の円形「＋」ボタン（共通クラス card-action-btn、index.css に定義）
    expect(btn.className).toContain('card-action-btn')
    expect(btn.className).toContain('card-action-btn--add')
    expect(btn.textContent).toBe('＋')

    fireEvent.click(btn)

    expect(screen.getByRole('button', { name: /スクラップブックから削除/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /スクラップブックに追加/ })).toBeNull()
    expect(btn.getAttribute('aria-pressed')).toBe('true')
    // 登録済み: スクラップブックカードの✕と同一の円形ボタン（共通クラス card-action-btn--delete）
    expect(btn.className).toContain('card-action-btn')
    expect(btn.className).toContain('card-action-btn--delete')
    expect(btn.textContent).toBe('✕')
    // localStorage にスナップショットが保存される
    const stored = JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))
    expect(stored).toHaveLength(1)
    expect(stored[0]).toMatchObject({ type: 'node', id: 1001, name: 'テスト珈琲店' })
  })

  it('もう一度押すとごみ箱へ移動され、表示が「スクラップブックに追加」に戻る（toggle・論理削除）', () => {
    render(<MobileFacilityCard result={COFFEE} />)
    // 1回目: 追加
    fireEvent.click(screen.getByRole('button', { name: /スクラップブックに追加/ }))
    // (#73 U2) 2回目: 保存済みボタンは確認帯を出す（即削除しない）
    fireEvent.click(screen.getByRole('button', { name: /スクラップブックから削除/ }))
    expect(screen.getByText('スクラップブックから削除しますか？')).toBeTruthy()
    // 確認帯の「削除する」で初めてごみ箱へ移動
    fireEvent.click(screen.getByRole('button', { name: '削除する' }))
    // 論理削除: has() が false になり表示は「スクラップブックに追加」に戻る
    expect(screen.getByRole('button', { name: /スクラップブックに追加/ })).toBeTruthy()
    expect(screen.queryByText('スクラップブックから削除しますか？')).toBeNull()
    // アイテムはごみ箱としてストアに残る（deletedAt が付く）
    const stored = JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))
    expect(stored).toHaveLength(1)
    expect(stored[0].deletedAt).toBeTruthy()
  })

  it('localStorage に保存済みの施設では初回表示が「スクラップブックから削除」ボタン', () => {
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      { type: 'node', id: 1001, name: 'テスト珈琲店', lat: 34.85, lon: 135.5, tags: null, memo: '', addedAt: null },
    ]))
    render(<MobileFacilityCard result={COFFEE} />)
    const btn = screen.getByRole('button', { name: /スクラップブックから削除/ })
    expect(btn.getAttribute('aria-pressed')).toBe('true')
  })

  it('保存済みボタンの1回タップでは確認帯が出る（削除されない）', () => {
    render(<MobileFacilityCard result={COFFEE} />)
    // 追加
    fireEvent.click(screen.getByRole('button', { name: /スクラップブックに追加/ }))
    // (#73 U2) 保存済みボタンのタップで確認帯が出る
    fireEvent.click(screen.getByRole('button', { name: /スクラップブックから削除/ }))
    expect(screen.getByText('スクラップブックから削除しますか？')).toBeTruthy()
    // まだ削除されていない（ボタンは削除表示のまま、localStorage に残る）
    expect(screen.getByRole('button', { name: /スクラップブックから削除/ })).toBeTruthy()
    const stored = JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))
    expect(stored).toHaveLength(1)
    expect(stored[0].deletedAt).toBeUndefined()
  })

  it('確認帯のキャンセルで削除されない（確認帯が消える）', () => {
    render(<MobileFacilityCard result={COFFEE} />)
    fireEvent.click(screen.getByRole('button', { name: /スクラップブックに追加/ }))
    fireEvent.click(screen.getByRole('button', { name: /スクラップブックから削除/ }))
    expect(screen.getByText('スクラップブックから削除しますか？')).toBeTruthy()
    // キャンセルで確認帯が消え、削除されない
    fireEvent.click(screen.getByRole('button', { name: 'キャンセル' }))
    expect(screen.queryByText('スクラップブックから削除しますか？')).toBeNull()
    expect(screen.getByRole('button', { name: /スクラップブックから削除/ })).toBeTruthy()
    const stored = JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))
    expect(stored).toHaveLength(1)
    expect(stored[0].deletedAt).toBeUndefined()
  })

  it('onMemoAdded が保存時に呼ばれる（冊子名を含む）', () => {
    localStorage.setItem(SCRAPBOOKS_STORAGE_KEY, JSON.stringify([
      { id: 'default', name: 'デフォルト', createdAt: null, public: false },
      { id: 'sb_travel', name: '旅行', createdAt: null, public: false },
    ]))
    resetScrapbooksStore()
    const onMemoAdded = vi.fn()
    render(<MobileFacilityCard result={COFFEE} registrationBookId="sb_travel" onMemoAdded={onMemoAdded} />)
    fireEvent.click(screen.getByRole('button', { name: /スクラップブックに追加/ }))
    expect(onMemoAdded).toHaveBeenCalledTimes(1)
    expect(onMemoAdded).toHaveBeenCalledWith('旅行')
  })

  it('他冊子に同じ施設があるとき、登録先冊子の保存状態が異なる（#76 V3）', () => {
    localStorage.setItem(SCRAPBOOKS_STORAGE_KEY, JSON.stringify([
      { id: 'default', name: 'デフォルト', createdAt: null, public: false },
      { id: 'sb_travel', name: '旅行', createdAt: null, public: false },
    ]))
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      { type: 'node', id: COFFEE.id, name: COFFEE.name, lat: 34.85, lon: 135.5, tags: null, memo: '', addedAt: null, bookId: 'sb_travel' },
    ]))
    resetScrapbooksStore()
    resetMemochoStore()

    // 登録先 = sb_travel: 同じ施設が sb_travel に登録済みなので保存済み表示
    render(<MobileFacilityCard result={COFFEE} registrationBookId="sb_travel" />)
    expect(screen.getByRole('button', { name: /スクラップブックから削除/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /スクラップブックに追加/ })).toBeNull()

    cleanup()

    // 登録先 = default: sb_travel に登録済みだが default には未登録なので「スクラップブックに追加」
    render(<MobileFacilityCard result={COFFEE} registrationBookId="default" />)
    expect(screen.getByRole('button', { name: /スクラップブックに追加/ })).toBeTruthy()
    expect(screen.queryByRole('button', { name: /スクラップブックから削除/ })).toBeNull()
  })

  it('登録先に登録がある場合は削除確認が出て、削除しても他冊子の登録は残る（#76 V3）', () => {
    localStorage.setItem(SCRAPBOOKS_STORAGE_KEY, JSON.stringify([
      { id: 'default', name: 'デフォルト', createdAt: null, public: false },
      { id: 'sb_travel', name: '旅行', createdAt: null, public: false },
    ]))
    // 施設は sb_travel と default の両方に登録済み
    localStorage.setItem(MEMOCHO_STORAGE_KEY, JSON.stringify([
      { type: 'node', id: COFFEE.id, name: COFFEE.name, lat: 34.85, lon: 135.5, tags: null, memo: '', addedAt: null, bookId: 'sb_travel' },
      { type: 'node', id: COFFEE.id, name: COFFEE.name, lat: 34.85, lon: 135.5, tags: null, memo: '', addedAt: null, bookId: 'default' },
    ]))
    resetScrapbooksStore()
    resetMemochoStore()

    // 登録先 = sb_travel: 登録済みなので削除確認帯が出る
    render(<MobileFacilityCard result={COFFEE} registrationBookId="sb_travel" />)
    fireEvent.click(screen.getByRole('button', { name: /スクラップブックから削除/ }))
    expect(screen.getByText('スクラップブックから削除しますか？')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: '削除する' }))

    const stored = JSON.parse(localStorage.getItem(MEMOCHO_STORAGE_KEY))
    const travel = stored.find((i) => i.type === 'node' && i.id === COFFEE.id && i.bookId === 'sb_travel')
    const def = stored.find((i) => i.type === 'node' && i.id === COFFEE.id && i.bookId === 'default')
    // sb_travel の登録はごみ箱へ。default の登録は残る
    expect(travel.deletedAt).toBeTruthy()
    expect(def.deletedAt).toBeUndefined()
  })

  it('onMemoFailed が保存失敗時に呼ばれる', () => {
    // jsdom の localStorage.setItem は vi.spyOn でモックできないため、
    // saveMemocho そのものをモックして保存失敗を再現する
    const spy = vi.spyOn(memocho, 'saveMemocho').mockImplementation(() => {
      throw new Error('quota exceeded')
    })
    try {
      const onMemoFailed = vi.fn()
      render(<MobileFacilityCard result={COFFEE} onMemoFailed={onMemoFailed} />)
      fireEvent.click(screen.getByRole('button', { name: /スクラップブックに追加/ }))
      expect(onMemoFailed).toHaveBeenCalledTimes(1)
    } finally {
      spy.mockRestore()
      localStorage.clear()
      resetMemochoStore()
    }
  })
})

describe('MobileFacilityCard: 作業スペース系 電源・Wi-Fi', () => {
  it('開いた施設情報に3設備の未登録状態とレストランの料理ジャンルを表示する', () => {
    const restaurant = { ...COFFEE, tags: { name: 'テストレストラン', amenity: 'restaurant', cuisine: 'italian' } }
    render(<MobileFacilityCard result={restaurant} compact showMapThumb mapImage={null} />)
    expect(screen.queryByText('未登録')).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: '施設情報' }))
    for (const label of ['Wi-Fi', '電源', '車椅子']) {
      expect(within(screen.getByText(label).closest('p')).getByText('未登録')).toBeTruthy()
    }
    expect(screen.getByText('🍴 italian')).toBeTruthy()
  })

  it('対象4種（cafe/library/internet_cafe/coworking）には Wi-Fi 行が出る。電源行は出さない（design-fix-power-chip: 右下チップに一本化）', () => {
    const targets = [
      { amenity: 'cafe' },
      { amenity: 'library' },
      { amenity: 'internet_cafe' },
      { office: 'coworking' },
    ]
    for (const tags of targets) {
      cleanup()
      render(<MobileFacilityCard result={{ type: 'node', id: 40, tags: { ...tags, name: 'テスト施設' } }} />)
      expect(screen.queryByText('電源')).toBeNull()
      expect(screen.getByText('Wi-Fi')).toBeTruthy()
    }
  })

  it('対象外の施設には行ごとに出さない（何も表示されない）', () => {
    const outOfScope = [
      { amenity: 'restaurant' },
      { shop: 'convenience' },
      { amenity: 'bench' },
      { amenity: 'community_centre' },
      { office: 'company' },
    ]
    for (const tags of outOfScope) {
      cleanup()
      render(<MobileFacilityCard result={{ type: 'node', id: 41, tags: { ...tags, name: 'テスト施設' } }} />)
      expect(screen.queryByText('電源')).toBeNull()
      expect(screen.queryByText('Wi-Fi')).toBeNull()
    }
  })

  it('電源: socket 系キーが no 以外なら右下チップに「電源あり」が出る（施設情報内の電源行はない）', () => {
    const { container } = render(<MobileFacilityCard result={{ type: 'node', id: 46, tags: { amenity: 'library', name: 'E', 'socket:count': '2' } }} compact />)
    expect(screen.queryByText('電源')).toBeNull()
    const chip = screen.getByRole('img', { name: '電源あり' })
    expect(chip.className).toContain('bg-emerald-50')
    expect(container.querySelector('[data-testid="corner-icons"]').contains(chip)).toBe(true)
  })

  it('両方未登録でも「未登録」は Wi-Fi だけ（電源行は廃止・design-fix-power-chip）', () => {
    render(<MobileFacilityCard result={COFFEE} />)
    expect(screen.getAllByText('未登録')).toHaveLength(1)
    expect(screen.getByText('Wi-Fi')).toBeTruthy()
  })

  it('電源・Wi-Fi は独立に判定される（片方だけ登録されたケース）', () => {
    // wifi あり・power 未登録: Wi-Fi 行は「あり」（施設情報内にあり・初期閉じなので開いて確認）、電源の詳細行は「未登録」で、右下チップは出ない
    const { container: c1 } = render(<MobileFacilityCard result={{ type: 'node', id: 49, tags: { amenity: 'cafe', name: 'H', internet_access: 'wired' } }} compact />)
    fireEvent.click(screen.getByRole('button', { name: '施設情報' }))
    expect(screen.getByText('📶 あり')).toBeTruthy()
    expect(within(screen.getByText('電源').closest('p')).getByText('未登録')).toBeTruthy()
    expect(screen.queryByRole('img', { name: '電源あり' })).toBeNull()
    expect(c1.querySelector('[data-testid="corner-icons"]')).toBeTruthy()
    cleanup()
    // wifi なし・power あり: Wi-Fi 行は「なし」、電源は詳細行と右下チップに出る
    render(<MobileFacilityCard result={{ type: 'node', id: 50, tags: { amenity: 'cafe', name: 'I', internet_access: 'no', power_supply: 'yes' } }} compact />)
    fireEvent.click(screen.getByRole('button', { name: '施設情報' }))
    expect(screen.getByText('📶 なし')).toBeTruthy()
    expect(screen.getByRole('img', { name: '電源あり' })).toBeTruthy()
    expect(within(screen.getByText('電源').closest('p')).getByText('⚡ あり')).toBeTruthy()
  })

  it('既存の表示（基本項目・- の表記）は壊れない（COFFEE: 電話・Webサイト未登録で「-」2つ）', () => {
    render(<MobileFacilityCard result={COFFEE} />)
    expect(screen.getAllByText('-')).toHaveLength(2)
    expect(screen.getByText('電話')).toBeTruthy()
    expect(screen.getByText('Webサイト')).toBeTruthy()
  })

})

// ===== 施設名の左のアイコン（コミュニティマップメーカー由来の対応表） =====
describe('MobileFacilityCard: 施設名の左のアイコン', () => {
  const iconImg = (container) => container.querySelector('img')

  it('OSMタグから対応表で決まったアイコン画像が名前の左に表示される（cafe → cafe.png）', () => {
    const { container } = render(<MobileFacilityCard result={COFFEE} />)
    const img = iconImg(container)
    expect(img).toBeTruthy()
    expect(img.alt).toBe('')
    expect(img.getAttribute('src')).toBe(`${import.meta.env.BASE_URL}icons/cafe.png`)
    // 名前の左側（h3 の前に DOM 上にある）
    const h3 = container.querySelector('h3')
    expect(img.compareDocumentPosition(h3) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    // 高さ 16px（h-4・施設名の文字サイズ）
    expect(img.className).toContain('h-4')
  })

  it('subtag 判定が効く（寺院+religion=buddhist → buddhist.png）', () => {
    const { container } = render(
      <MobileFacilityCard result={{ type: 'node', id: 60, tags: { name: '某寺', amenity: 'place_of_worship', religion: 'buddhist' } }} />
    )
    expect(iconImg(container).getAttribute('src')).toBe(`${import.meta.env.BASE_URL}icons/buddhist.png`)
  })

  it('タグが無い・対応表に無い場合は fallback アイコン（marker-stroked.png）を表示する', () => {
    const { container } = render(
      <MobileFacilityCard result={{ type: 'node', id: 61, tags: { name: '謎の施設', foo: 'bar' } }} />
    )
    expect(iconImg(container).getAttribute('src')).toBe(`${import.meta.env.BASE_URL}icons/marker-stroked.png`)
  })
})

// ===== 地図サムネイル（showMapThumb・検索結果カード用） =====
describe('MobileFacilityCard: 地図サムネイル（showMapThumb）', () => {
  // サムネイル画像（dataURL）を特定する（施設アイコンは path 形式なので区別できる）
  const thumbImg = (container) => container.querySelector('img[src^="data:image/jpeg"]')

  beforeEach(() => {
    resetThumbState()
    vi.clearAllMocks()
  })

  it('imageタグとCommonsカテゴリを飛ばし、Wikipediaの写真を表示する', async () => {
    const tags = {
      ...COFFEE.tags, image: 'https://example.org/broken.jpg',
      wikimedia_commons: 'Category:Cafes', wikipedia: 'ja:喫茶店'
    }
    const thumburl = 'https://upload.wikimedia.org/cafe.jpg'
    const request = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({ ok: true, json: async () => ({
        query: { pages: [{ pageimage: 'Cafe.jpg' }] }
      }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({
        query: { pages: [{ imageinfo: [{
          thumburl, descriptionurl: 'https://commons.wikimedia.org/wiki/File:Cafe.jpg',
          extmetadata: { Artist: { value: '写真家' }, LicenseShortName: { value: 'CC BY 4.0' } }
        }] }] }
      }) })
    try {
      render(<MobileFacilityCard result={{ ...COFFEE, tags }} showMapThumb mapImage={null} />)
      const photo = await screen.findByAltText('テスト珈琲店の写真')
      expect(photo.src).toBe(thumburl)
      expect(request.mock.calls[0][0]).toContain('ja.wikipedia.org')
      expect(request).toHaveBeenCalledTimes(2)
    } finally {
      request.mockRestore()
    }
  })

  it('Wikidataの写真と出典を表示し、画像エラー時に保存済み地図に戻す', async () => {
    const result = { ...COFFEE, tags: { ...COFFEE.tags, wikidata: 'Q11602154' } }
    const thumburl = 'https://thumb.wikimedia.org/photo.jpg'
    const descriptionurl = 'https://commons.wikimedia.org/wiki/File:Photo.jpg'
    const request = vi.spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce({ ok: true, json: async () => ({
        claims: { P18: [{ mainsnak: { datavalue: { value: 'Photo.jpg' } } }] }
      }) })
      .mockResolvedValueOnce({ ok: true, json: async () => ({
        query: { pages: [{ imageinfo: [{
          thumburl, descriptionurl, extmetadata: {
            Artist: { value: '<a>作者</a>' }, LicenseShortName: { value: 'CC BY-SA 4.0' },
            LicenseUrl: { value: 'https://creativecommons.org/licenses/by-sa/4.0/' }
          }
        }] }] }
      }) })
    try {
      const { container } = render(<MobileFacilityCard result={result} showMapThumb
        onSelect={vi.fn()} mapImage="data:image/jpeg;base64,AAAA" />)
      const photo = await screen.findByAltText('テスト珈琲店の写真')
      expect(photo.src).toBe(thumburl)
      // (design-fix-info-closed) compact かつ施設情報は初期閉じ: 出典は隠れている
      expect(screen.queryByText('作者')).toBeNull()
      expect(screen.queryByText('CC BY-SA 4.0')).toBeNull()
      // 開くと出典が出る（design-p1: 閉 ▸ / 開 ▾）
      fireEvent.click(screen.getByRole('button', { name: '施設情報' }))
      expect(screen.getByRole('link', { name: '作者' }).href).toBe(descriptionurl)
      expect(screen.getByRole('link', { name: 'CC BY-SA 4.0' }).href)
        .toBe('https://creativecommons.org/licenses/by-sa/4.0/')
      // 閉じると出典も隠れる
      fireEvent.click(screen.getByRole('button', { name: '施設情報' }))
      expect(screen.queryByText('作者')).toBeNull()
      expect(screen.queryByText('CC BY-SA 4.0')).toBeNull()
      fireEvent.click(screen.getByRole('button', { name: '施設情報' }))
      expect(screen.getByRole('link', { name: '作者' })).toBeTruthy()
      fireEvent.error(photo)
      expect(thumbImg(container)).toBeTruthy()
      expect(screen.queryByText(/作者/)).toBeNull()
    } finally {
      request.mockRestore()
    }
  })

  it('検索結果カードは電話と公式サイトを別々の行に出し、残りの連絡先を施設情報に表示する', async () => {
    mapCapture.captureMapImage.mockResolvedValue(null)
    const onSelect = vi.fn()
    const result = {
      ...COFFEE,
      tags: {
        ...COFFEE.tags,
        'contact:instagram': '@coffee_shop',
        'contact:twitter': 'coffee_news',
        website: 'https://coffee.example/',
        phone: '06-1234-5678',
        wheelchair: 'yes',
        internet_access: 'wlan',
        opening_hours: 'Mo-Fr 09:00-17:00',
      },
    }
    render(<MobileFacilityCard result={result} onSelect={onSelect} showMapThumb compact />)
    await waitFor(() => expect(mapCapture.captureMapImage).toHaveBeenCalled())
    const phone = screen.getByRole('link', { name: /06-1234-5678/ })
    const site = screen.getByRole('link', { name: /公式サイト/ })
    expect(site.getAttribute('href')).toBe('https://coffee.example/')
    expect(phone.closest('p').nextElementSibling).toBe(site.closest('p'))
    expect(screen.getAllByRole('link')).toHaveLength(2)
    expect(screen.queryByRole('link', { name: /Instagram|X\.com/ })).toBeNull()
    // (design-fix-info-closed) compact でも施設情報は初期閉じ（開閉はユーザー操作のみ）
    const details = screen.getByRole('button', { name: '施設情報' })
    expect(details.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('営業時間')).toBeNull()
    expect(screen.queryByText('Wi-Fi')).toBeNull()
    // 右下の設備アイコン（♿/📶 チップ）も常時表示
    expect(screen.getByRole('img', { name: '車椅子対応' })).toBeTruthy()

    // 開くと主要情報も出る（行間の折りたたみは従来どおり動作）
    fireEvent.click(details)
    expect(details.getAttribute('aria-expanded')).toBe('true')
    expect(screen.getByRole('link', { name: /Instagram/ }).getAttribute('href'))
      .toBe('https://instagram.com/coffee_shop')
    expect(screen.getByRole('link', { name: /X\.com/ }).getAttribute('href'))
      .toBe('https://x.com/coffee_news')
    expect(screen.getByText('営業時間')).toBeTruthy()
    expect(screen.getByText('Wi-Fi')).toBeTruthy()
    expect(screen.getByRole('img', { name: '車椅子対応' })).toBeTruthy()
    expect(onSelect).not.toHaveBeenCalled()
    // 閉じれば隠れる
    fireEvent.click(details)
    expect(details.getAttribute('aria-expanded')).toBe('false')
    expect(screen.queryByText('営業時間')).toBeNull()
    expect(screen.getByRole('img', { name: '車椅子対応' })).toBeTruthy()
    // 開き直せば出る
    fireEvent.click(details)
    expect(screen.getByText('営業時間')).toBeTruthy()
    // compact の電話行（リンク）が正しい href を持つ
    expect(document.querySelector('a[href="tel:06-1234-5678"]')).toBeTruthy()
  })

  it('スクラップブック追加ボタンをクリックすると登録でき、施設選択（onSelect）は呼ばれない', async () => {
    mapCapture.captureMapImage.mockResolvedValue('data:image/jpeg;base64,THUMB')
    const onSelect = vi.fn()
    const result = { ...COFFEE, id: 10011 }
    render(<MobileFacilityCard result={result} onSelect={onSelect} showMapThumb />)
    const button = screen.getByRole('button', { name: /スクラップブックに追加/ })

    // クリックでスクラップブック登録（aria-pressed が true に）
    fireEvent.click(button)
    expect(button.getAttribute('aria-pressed')).toBe('true')
    // 店舗を選択せず登録できる（onSelect は呼ばれない）
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('座標があるカードは生成完了後にサムネイル（dataURL）が表示される', async () => {
    mapCapture.captureMapImage.mockResolvedValue('data:image/jpeg;base64,THUMB')
    const { container } = render(<MobileFacilityCard result={COFFEE} showMapThumb />)
    await waitFor(() => expect(mapCapture.captureMapImage).toHaveBeenCalledWith(34.85, 135.5, 17))
    await waitFor(() => expect(thumbImg(container)).toBeTruthy())
    const img = thumbImg(container)
    expect(img.getAttribute('src')).toBe('data:image/jpeg;base64,THUMB')
    // サムネイルには©表示オーバーレイが無い（ユーザー決定で廃止）
    expect(screen.queryByText('© OpenStreetMap contributors')).toBeNull()
    // 施設名など既存表示は維持される
    expect(screen.getByRole('heading', { name: 'テスト珈琲店' })).toBeTruthy()
  })

  it('サムネイルは percent 高さでなく flex の伸縮で帯を埋める（横長写真でも上下余白にならない）', async () => {
    // 回帰防止: img（置換要素）を height:100%（h-full）で広げると、解決できない環境で
    // 本来の縦横比の高さに落ち込み横長写真で帯内に余白が出る。親を flex・img を
    // self-stretch にして Flexbox の使われる高さで広げる方式を確認する。
    mapCapture.captureMapImage.mockResolvedValue('data:image/jpeg;base64,THUMB')
    const { container } = render(<MobileFacilityCard result={COFFEE} showMapThumb />)
    await waitFor(() => expect(thumbImg(container)).toBeTruthy())
    const img = thumbImg(container)
    // img 自身は self-stretch ＋ object-cover（Flexbox の伸縮で全高・トリミング）
    expect(img.className).toContain('self-stretch')
    expect(img.className).toContain('object-cover')
    // percent 高さ（h-full）や絶対配置（absolute）に依存しない
    expect(img.className).not.toContain('h-full')
    expect(img.className).not.toContain('absolute')
    // 親が flex コンテナでなければ self-stretch が効かない
    expect(img.parentElement.className).toContain('flex')
  })

  it('座標が無いカードはサムネイルが出ない（captureMapImage も呼ばれない）', async () => {
    mapCapture.captureMapImage.mockResolvedValue('data:image/jpeg;base64,THUMB')
    const noCoords = { type: 'node', id: 200, name: '座標なし施設', tags: { name: '座標なし施設', amenity: 'cafe' } }
    const { container } = render(<MobileFacilityCard result={noCoords} showMapThumb />)
    await new Promise((r) => setTimeout(r, 0))
    expect(mapCapture.captureMapImage).not.toHaveBeenCalled()
    expect(thumbImg(container)).toBeNull()
    // カードは通常どおり表示される
    expect(screen.getByRole('heading', { name: '座標なし施設' })).toBeTruthy()
  })

  it('同一施設は生成が1回だけ（メモリキャッシュ・再表示で再生成しない）', async () => {
    mapCapture.captureMapImage.mockResolvedValue('data:image/jpeg;base64,THUMB')
    const { unmount } = render(<MobileFacilityCard result={COFFEE} showMapThumb />)
    await waitFor(() => expect(mapCapture.captureMapImage).toHaveBeenCalledTimes(1))
    unmount()
    // 同一施設を再表示
    const { container: c2 } = render(<MobileFacilityCard result={COFFEE} showMapThumb />)
    // キャッシュ命中でサムネイルが表示され、captureMapImage は再呼び出しされない
    await waitFor(() => expect(thumbImg(c2)).toBeTruthy())
    expect(mapCapture.captureMapImage).toHaveBeenCalledTimes(1)
  })

  it('生成失敗時は画像なしで通常どおり表示される（セッション内でリトライしない）', async () => {
    mapCapture.captureMapImage.mockResolvedValue(null)
    const { container } = render(<MobileFacilityCard result={COFFEE} showMapThumb />)
    await waitFor(() => expect(mapCapture.captureMapImage).toHaveBeenCalledTimes(1))
    // 失敗後もサムネイルは出ず、カードは通常どおり
    await waitFor(() => expect(thumbImg(container)).toBeNull())
    expect(screen.getByRole('heading', { name: 'テスト珈琲店' })).toBeTruthy()
    // リトライしない（生成は1回のみ）
    await new Promise((r) => setTimeout(r, 0))
    expect(mapCapture.captureMapImage).toHaveBeenCalledTimes(1)
  })

  it('IntersectionObserver がある環境では、カードが画面に入ってから生成する（遅延生成）', async () => {
    mapCapture.captureMapImage.mockResolvedValue('data:image/jpeg;base64,THUMB')
    // IntersectionObserver をモック（observe された実例とトリガを保持）
    let instance = null
    class MockIO {
      constructor(cb) { this.cb = cb; instance = this }
      observe() {}
      disconnect() {}
    }
    const OriginalIO = global.IntersectionObserver
    global.IntersectionObserver = MockIO
    try {
      const { container } = render(<MobileFacilityCard result={COFFEE} showMapThumb />)
      // エフェクトが IO を作成するまで待つ
      await vi.waitFor(() => expect(instance).toBeTruthy())
      // まだ生成されていない（画面に入っていない）
      expect(mapCapture.captureMapImage).not.toHaveBeenCalled()
      // カードが画面に入る（isIntersecting: true）
      instance.cb([{ isIntersecting: true, target: null }])
      await waitFor(() => expect(mapCapture.captureMapImage).toHaveBeenCalledTimes(1))
      await waitFor(() => expect(thumbImg(container)).toBeTruthy())
    } finally {
      global.IntersectionObserver = OriginalIO
    }
  })
})

describe('MobileFacilityCard: ローカル施設（#77 P1-3）', () => {
  const LOCAL = {
    type: 'local',
    id: '9f8e7d6c5b4a3210',
    name: '街角の喫茶店',
    lat: 34.85,
    lon: 135.5,
    tags: { name: '街角の喫茶店', amenity: 'cafe' },
  }

  it('ローカル施設のカードに「OSM未連携」ラベルが出て、OSM 地物には出ない', () => {
    render(<MobileFacilityCard result={LOCAL} />)
    expect(screen.getByText('OSM未連携')).toBeTruthy()
    // 種別ラベルは従来どおり tags から表示される
    expect(screen.getByText('喫茶店')).toBeTruthy()
    // OSM ID 行は出ない（local/uuid は node/way/relation ではないため）
    expect(screen.queryByText('local/9f8e7d6c5b4a3210')).toBeNull()

    cleanup()
    render(<MobileFacilityCard result={COFFEE} />)
    expect(screen.queryByText('OSM未連携')).toBeNull()
    // OSM 地物は従来どおり OSM ID 行が表示される
    expect(screen.getByText('node/1001')).toBeTruthy()
  })
})

// ===== (design-fix-type-badge-info) 種別を施設情報の展開内へ（ユーザー指示 2026-12-19） =====
describe('MobileFacilityCard: カード表面に種別バッジを出さず、種別を施設情報の展開内に表示する（design-fix-type-badge-info）', () => {
  // 旧: カード右上（写真の上）の絶対配置だった琥珀色の種別バッジ。廃止済み
  const typeBadgeEl = (container) => container.querySelector('span.bg-amber-100')

  beforeEach(() => {
    resetThumbState()
    vi.clearAllMocks()
  })

  it('サムネイル付きカードでは種別バッジが出ず、種別は施設情報の展開内（ラベル「種別」＋値）に表示される', async () => {
    mapCapture.captureMapImage.mockResolvedValue('data:image/jpeg;base64,THUMB')
    const { container } = render(
      <MobileFacilityCard result={COFFEE} showMapThumb onSelect={vi.fn()} />
    )
    await waitFor(() => expect(container.querySelector('img[src^="data:image/jpeg"]')).toBeTruthy())
    // カード表面: 琥珀バッジは廃止（サムネイルや距離と被るため）
    expect(typeBadgeEl(container)).toBeNull()
    // 詳細を開く前も本文から種別を確認できる
    expect(screen.getByText('喫茶店')).toBeTruthy()
    // 施設情報を開くと種別が情報行（グレーラベル＋値）として出る
    fireEvent.click(screen.getByRole('button', { name: '施設情報' }))
    expect(screen.getByText('種別')).toBeTruthy()
    const typeRow = screen.getByText('喫茶店').closest('p')
    expect(typeRow).toBeTruthy()
    expect(typeRow.className).toContain('text-xs')
    const addBtn = screen.getByRole('button', { name: 'スクラップブックに追加' })
    expect(addBtn.textContent).toContain('保存')
    expect(addBtn.previousElementSibling).toBe(screen.getByRole('button', { name: '施設情報' }))
  })

  it('サムネイルがなくても保存ボタンは操作行に並ぶ', () => {
    mapCapture.captureMapImage.mockResolvedValue(null)
    const { container } = render(
      <MobileFacilityCard result={{ ...COFFEE, lat: undefined, lon: undefined }} showMapThumb onSelect={vi.fn()} />
    )
    expect(typeBadgeEl(container)).toBeNull()
    expect(screen.getByText('喫茶店')).toBeTruthy()
    const addBtn = screen.getByRole('button', { name: 'スクラップブックに追加' })
    expect(addBtn.parentElement).toBe(screen.getByTestId('corner-icons'))
    expect(addBtn.className).toContain('h-8')
    // 施設情報を開くと種別行が出る
    fireEvent.click(screen.getByRole('button', { name: '施設情報' }))
    expect(screen.getByText('喫茶店')).toBeTruthy()
    // カードの直下（titleRow の中ではない）に絶対配置される
    expect(addBtn.closest('.justify-between')).toBeNull()
  })

  it('非 compact カードでは琥珀バッジを出さず、種別情報行は従来どおり常時表示', () => {
    const { container } = render(<MobileFacilityCard result={COFFEE} />)
    expect(typeBadgeEl(container)).toBeNull()
    expect(screen.getByText('種別')).toBeTruthy()
    expect(screen.getByText('喫茶店')).toBeTruthy()
  })
})

describe('カード右下の設備アイコン（card-corner-icons）', () => {
  const withTags = (extra) => ({ type: 'node', id: 1001, name: 'テスト珈琲店', tags: { ...COFFEE.tags, ...extra } })

  it('サムネイル付きカードの操作列右側には登録されている設備の状態だけを表示する', () => {
    const { rerender } = render(<MobileFacilityCard result={COFFEE} compact showMapThumb mapImage={null} />)
    expect(screen.queryByTestId('facility-badges')).toBeNull()

    rerender(<MobileFacilityCard result={withTags({ internet_access: 'wlan' })} compact showMapThumb mapImage={null} />)
    const badges = screen.getByTestId('facility-badges')
    expect(badges.className).toContain('ml-auto')
    expect(badges.previousElementSibling).toBe(screen.getByTestId('corner-icons'))
    expect(within(badges).getByRole('img', { name: 'Wi-Fi対応' }).querySelector('svg')).toBeTruthy()
    expect(within(badges).queryByRole('img', { name: /車椅子/ })).toBeNull()

    rerender(<MobileFacilityCard result={withTags({ wheelchair: 'no' })} compact showMapThumb mapImage={null} />)
    expect(within(badges).getByRole('img', { name: '車椅子非対応' })).toBeTruthy()
    expect(within(badges).queryByRole('img', { name: /Wi-Fi/ })).toBeNull()
  })

  it('wheelchair=yes と internet_access=wlan が登録されていれば右下にアイコンが並ぶ', () => {
    const { container } = render(<MobileFacilityCard result={withTags({ wheelchair: 'yes', internet_access: 'wlan' })} compact />)
    expect(screen.queryAllByText(/♿/).length).toBeLessThanOrEqual(1)
    fireEvent.click(screen.getByRole('button', { name: '施設情報' }))
    const corner = container.querySelector('[data-testid="corner-icons"]')
    expect(corner).toBeTruthy()
    // 右下の絶対配置（＋ボタンは右上なのでタップ領域に影響しない）
    expect(corner.className).toContain('absolute')
    expect(corner.className).toContain('bottom-1')
    expect(corner.className).toContain('right-1')
    expect(screen.getByRole('img', { name: '車椅子対応' })).toBeTruthy()
    // (card-compact) 右下の車椅子アイコンの左隣に Wi-Fi チップ（車椅子と同じ
    // デザイン）。施設情報を開かなくても常時表示される。
    // (design-fix-wifi-icon) 📶（電波強度に見える）ではなく Wi-Fi の定番
    // マークの SVG（弧3本＋点）を描画する。
    // (design-fix-chip-labels) ありのときはアイコン＋「有」。
    const wifi = screen.getByRole('img', { name: 'Wi-Fi対応' })
    expect(wifi.querySelector('svg')).toBeTruthy()
    expect(wifi.textContent).toContain('有')
    // (design-p3) 色だけに頼らない: 車椅子はアイコシの他に意味の文字バッジを表示する
    expect(screen.getByRole('img', { name: '車椅子対応' }).textContent).toContain('対応')
    // 並び順: Wi-Fi（左隣）→ 車椅子
    // (facility-info-button-smaller) 列末尾には「施設情報」開閉ボタンも並ぶため、
    // チップ（BUTTON 以外）だけを見て順序を検証する
    expect([...corner.children].filter((el) => el.tagName !== 'BUTTON').map((el) => el.getAttribute('title')))
      .toEqual(['Wi-Fi対応', '車椅子対応'])
  })

  it('(design-fix-wifi-icon) Wi-Fi チップは定番マークの SVG（弧3本＋点）を描画する', () => {
    render(<MobileFacilityCard result={withTags({ internet_access: 'wlan' })} compact />)
    const wifi = screen.getByRole('img', { name: 'Wi-Fi対応' })
    const svg = wifi.querySelector('svg')
    expect(svg).toBeTruthy()
    // 弧3本＋点（下に点・上に広がる3本の弧）。📶 絵文字は使わない
    expect(svg.querySelectorAll('path')).toHaveLength(3)
    expect(svg.querySelectorAll('circle')).toHaveLength(1)
    expect(wifi.textContent).not.toContain('📶')
  })

  it('(design-fix-chip-labels) internet_access=no なら Wi-Fi チップはアイコン＋「無」（グレー系）で出る', () => {
    const { container } = render(<MobileFacilityCard result={withTags({ internet_access: 'no' })} compact />)
    const wifi = screen.getByRole('img', { name: 'Wi-Fiなし' })
    expect(wifi.querySelector('svg')).toBeTruthy()
    expect(wifi.textContent).toContain('無')
    // 色だけに頼らない: グレー系のトーン（「有」との区別は文字でも分かる）
    expect(wifi.className).toContain('bg-slate-100')
    expect(container.querySelector('[data-testid="corner-icons"]').contains(wifi)).toBe(true)
  })

  it('(design-fix-chip-labels) Wi-Fi が未記録ならチップは出ない（「無」と区別する）', () => {
    const { container } = render(<MobileFacilityCard result={withTags({ wheelchair: 'yes' })} compact />)
    expect(screen.queryByRole('img', { name: 'Wi-Fiなし' })).toBeNull()
    expect(screen.queryByRole('img', { name: 'Wi-Fi対応' })).toBeNull()
    const corner = container.querySelector('[data-testid="corner-icons"]')
    // (facility-info-button-smaller) 列末尾の「施設情報」ボタン（BUTTON）を除く
    expect([...corner.children].filter((el) => el.tagName !== 'BUTTON').map((el) => el.getAttribute('title'))).toEqual(['車椅子対応'])
  })

  it('車椅子が無い場合は Wi-Fi マークが設備チップの右端に表示する', () => {
    const { container } = render(<MobileFacilityCard result={withTags({ internet_access: 'wlan' })} compact />)
    expect(screen.queryAllByText(/♿/).length).toBeLessThanOrEqual(1)
    fireEvent.click(screen.getByRole('button', { name: '施設情報' }))
    const corner = container.querySelector('[data-testid="corner-icons"]')
    expect(corner).toBeTruthy()
    // (facility-info-button-smaller) 列末尾は「施設情報」開閉ボタン（BUTTON）。
    // 設備チップはそれより左に並ぶ
    const chips = [...corner.children].filter((el) => el.tagName !== 'BUTTON')
    expect(chips.map((el) => el.getAttribute('title'))).toEqual(['Wi-Fi対応'])
    expect(chips[chips.length - 1].querySelector('svg')).toBeTruthy()
  })

  it('Wi-Fi 未登録なら Wi-Fi チップは出ず、車椅子チップだけになる', () => {
    const { container } = render(<MobileFacilityCard result={withTags({ wheelchair: 'yes' })} />)
    const corner = container.querySelector('[data-testid="corner-icons"]')
    expect([...corner.children].map((el) => el.getAttribute('title'))).toEqual(['車椅子対応'])
  })

  it('wheelchair=limited は区別できる表示（条件付きの aria-label・文字「一部」）になる', () => {
    render(<MobileFacilityCard result={withTags({ wheelchair: 'limited' })} />)
    const chip = screen.getByRole('img', { name: '車椅子一部対応（条件付き）' })
    expect(chip.textContent).toContain('一部')
  })

  it('wheelchair=no はチップを出さない（design-p3: 「あり」だけを出す方針に統一）', () => {
    const { container } = render(<MobileFacilityCard result={withTags({ wheelchair: 'no' })} />)
    expect(container.querySelector('[data-testid="corner-icons"]')).toBeNull()
  })

  it('power_supply=yes なら電源アイコンも同じ並びで出る（右下・施設情報の開閉に関係なく）', () => {
    const { container } = render(<MobileFacilityCard result={withTags({ power_supply: 'yes', internet_access: 'wlan', wheelchair: 'yes' })} compact />)
    // (design-fix-power-chip) 右下チップに ⚡・Wi-Fiマーク・♿ が同じデザインのピルで並ぶ（左から）
    // (facility-info-button-smaller) 列末尾の「施設情報」ボタン（BUTTON）を除く
    const corner = container.querySelector('[data-testid="corner-icons"]')
    expect([...corner.children].filter((el) => el.tagName !== 'BUTTON').map((el) => el.getAttribute('title')))
      .toEqual(['電源あり', 'Wi-Fi対応', '車椅子対応'])
    expect(screen.getByRole('img', { name: '電源あり' })).toBeTruthy()
    // 施設情報を閉じても常時表示（車椅子行と同じ右下位置）
    fireEvent.click(screen.getByRole('button', { name: '施設情報' }))
    expect(container.querySelector('[data-testid="corner-icons"]')).toBeTruthy()
    expect(screen.getByRole('img', { name: '電源あり' })).toBeTruthy()
  })

  it('電源がなし・未登録なら ⚡ チップは出ない', () => {
    const { container: c1 } = render(<MobileFacilityCard result={withTags({ power_supply: 'no' })} compact />)
    // (facility-info-button-smaller) compact では「施設情報」開閉ボタンが
    // チップ列に常時並ぶため列自体はあるが、⚡ チップは出ない
    expect(c1.querySelector('[data-testid="corner-icons"]')).toBeTruthy()
    expect(screen.queryByRole('img', { name: '電源あり' })).toBeNull()
    cleanup()
    const { container: c2 } = render(<MobileFacilityCard result={withTags({ wheelchair: 'yes' })} compact />)
    expect([...c2.querySelector('[data-testid="corner-icons"]').children].filter((el) => el.tagName !== 'BUTTON').map((el) => el.getAttribute('title')))
      .toEqual(['車椅子対応'])
  })

  it('未登録（タグなし）なら右下のアイコンは出ない', () => {
    const { container } = render(<MobileFacilityCard result={COFFEE} />)
    expect(container.querySelector('[data-testid="corner-icons"]')).toBeNull()
  })

  it('compact カードでも＋ボタン（スクラップブックに追加）は従来どおり表示・動作する', () => {
    resetMemochoStore()
    localStorage.removeItem(SCRAPBOOKS_STORAGE_KEY)
    resetScrapbooksStore()
    const { container } = render(
      <MobileFacilityCard result={withTags({ wheelchair: 'yes' })} onSelect={vi.fn()} />
    )
    const addBtn = screen.getByRole('button', { name: 'スクラップブックに追加' })
    expect(addBtn.className).toContain('card-action-btn')
    // アイコン群はタップを横取りしない（pointer-events-none）
    expect(container.querySelector('[data-testid="corner-icons"]').className).toContain('pointer-events-none')
  })
})

describe("距離表示（distanceKm）", () => {
  it("distanceKm を渡すと小数第1位までの km 表示が出る", () => {
    render(<MobileFacilityCard result={COFFEE} distanceKm={0.54} />)
    expect(screen.getByText("0.5 km")).toBeTruthy()
  })
  it("distanceKm が無ければ距離は表示しない", () => {
    render(<MobileFacilityCard result={COFFEE} />)
    expect(screen.queryByText(/ km$/)).toBeNull()
  })
})

describe('MobileFacilityCard: 保存ボタンの配置', () => {
  const addBtn = () => screen.getByRole('button', { name: 'スクラップブックに追加' })

  beforeEach(() => {
    localStorage.clear()
    resetThumbState()
    resetMemochoStore()
    resetScrapbooksStore()
    vi.clearAllMocks()
  })

  it('サムネイル付きカードの保存ボタンは施設情報の右に並ぶ', async () => {
    mapCapture.captureMapImage.mockResolvedValue('data:image/jpeg;base64,THUMB')
    const { container } = render(
      <MobileFacilityCard result={COFFEE} compact showMapThumb onSelect={vi.fn()} distanceKm={1.2} />
    )
    await waitFor(() => expect(container.querySelector('img[src^="data:image/jpeg"]')).toBeTruthy())
    const btn = addBtn()
    expect(btn.className).not.toContain('absolute')
    expect(btn.className).toContain('h-8')
    expect(btn.previousElementSibling).toBe(screen.getByRole('button', { name: '施設情報' }))
    // タイトル行（距離表示の行）の中には属さない
    expect(btn.closest('.justify-between')).toBeNull()
  })

  it('距離表示はタイトル行に残る', async () => {
    const { container } = render(
      <MobileFacilityCard result={COFFEE} compact showMapThumb onSelect={vi.fn()} distanceKm={1.2} />
    )
    const distance = screen.getByText('1.2 km')
    // タイトル行（justify-between）の右側グループにいる
    expect(distance.parentElement.className).toContain('shrink-0')
    expect(distance.closest('.justify-between')).toBeTruthy()
  })

  it('保存済みでも操作行の同じ位置に残る', async () => {
    const { container } = render(
      <MobileFacilityCard result={COFFEE} compact showMapThumb onSelect={vi.fn()} distanceKm={0.3} />
    )
    fireEvent.click(addBtn())
    const removeBtn = screen.getByRole('button', { name: 'スクラップブックから削除' })
    expect(removeBtn.textContent).toContain('保存済み')
    expect(removeBtn.previousElementSibling).toBe(screen.getByRole('button', { name: '施設情報' }))
    expect(removeBtn.closest('.justify-between')).toBeNull()
  })

  it('非 compact カードでも＋ボタンはカード右上角の絶対配置', () => {
    const { container } = render(<MobileFacilityCard result={COFFEE} distanceKm={2.0} />)
    const btn = addBtn()
    expect(btn.className).toContain('absolute')
    expect(btn.className).toContain('right-1')
    expect(btn.className).toContain('top-1')
    // 距離表示はタイトル行に残る
    expect(within(container).getByText('2.0 km')).toBeTruthy()
    expect(screen.getByText('2.0 km').closest('.justify-between')).toBeTruthy()
  })

  it('hideMemoToggle のとき＋ボタンは出ない（距離表示だけ残る）', () => {
    render(<MobileFacilityCard result={COFFEE} compact showMapThumb hideMemoToggle onSelect={vi.fn()} distanceKm={0.9} />)
    expect(screen.queryByRole('button', { name: 'スクラップブックに追加' })).toBeNull()
    expect(screen.getByText('0.9 km')).toBeTruthy()
  })
})
