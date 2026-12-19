import React, { useState } from 'react'
import {
  facilityAliases,
  facilityName,
  formatAddress,
  formatBuildingLevels,
  formatFee,
  formatCapacity,
  formatLevel,
  formatSmoking,
  formatBrand,
  safeWebsite,
  facilityLinks,
  facilityTypeLabel,
  buildSnsLink
} from '../../utils/facilityLabels'
import { wheelchairBadge, wheelchairState } from '../../utils/accessibility'
import { keyInfoFor } from '../../utils/categoryProfiles'
import { formatOpeningHoursJa } from '../../utils/openingHours'
import { memochoKeyOf, isLocalFacility } from '../../utils/memocho'
import { useMemocho, isLastSaveOk } from '../../hooks/useMemocho'
import { useScrapbooks } from '../../hooks/useScrapbooks'
import { powerWifiStatus, isWorkspaceFacility } from '../../utils/powerWifi'
import { getFacilityIcon, facilityIconUrl } from '../../utils/facilityIcon'
import FacilityPhotoCredit from '../FacilityPhotoCredit'
import FacilityCornerIcons from '../FacilityCornerIcons'
import { useFacilityThumbnail } from '../../hooks/useFacilityThumbnail'
import { buildOsmElementUrl } from '../../utils/editLinks'
import { parseWikidataTag, wikidataUrl } from '../../utils/wikipedia'

// テスト・他コンポーネントの互換のために再エクスポート
export { facilityName, formatAddress, safeWebsite }

// 基本4項目（住所・電話・営業時間・Webサイト）。
// カテゴリプロファイル（keyInfoFor）の項目のうちこれらと重なるものは
// 基本行で表示するため、追加行から除外して二重表示を防ぐ。
const BASE_KEYS = new Set(['address', 'phone', 'opening_hours', 'website'])

// SNSリンク定義（タグキー → 表示ラベル・URL組み立て用のドメイン）。
// Webサイト欄（facilityLinks）がカバーする Instagram / X.com は除く:
// contactRow の 🌐 リンクとして既に表示されるため二重表示になる。
const SNS_SOURCES = [
  { label: 'Facebook', keys: ['contact:facebook', 'facebook'], domain: 'facebook.com' },
  { label: 'YouTube', keys: ['contact:youtube', 'youtube'], domain: 'youtube.com' },
]

// (作業スペース系 Wi-Fi) 3状態の表示（Wi-Fi 行用）:
// - あり: 緑バッジ（登録済みの事実）
// - なし: 赤バッジ（登録済みの事実・TONE_CLASSES の no トーンと同じ色）
// - 未登録: バッジなしのプレーン表示（電話・Webサイトの「-」と同じく控えめ）
// (design-fix-power-chip) 電源は右下チップ（⚡）に一本化したため、
// 施設情報内の電源行は廃止（PowerWifiValue は Wi-Fi 用に残す）。
function PowerWifiValue({ state, icon }) {
  if (state === 'yes') {
    return (
      <span className="text-[11px] font-medium bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-md px-2 py-0.5">
        {icon} あり
      </span>
    )
  }
  if (state === 'no') {
    return (
      <span className="text-[11px] font-medium bg-red-50 text-red-700 border border-red-200 rounded-md px-2 py-0.5">
        {icon} なし
      </span>
    )
  }
  return <span>未登録</span>
}

export function FacilityCardCheckbox({ label, checked, onChange }) {
  return (
    <label onClick={(event) => event.stopPropagation()}
      className="tap-44 shrink-0 w-8 h-8 grid place-items-center rounded-full bg-white/90 shadow-sm border border-slate-200 cursor-pointer">
      <input type="checkbox" checked={checked} onChange={onChange} aria-label={label}
        className="w-4 h-4 accent-primary-600" />
    </label>
  )
}

/**
 * モバイル施設カード（電話帳型）
 *
 * 構成: 施設名（大きめ・太字）を先頭に、その下に
 * ラベル付きの情報行を並べる。
 *   - 基本項目: 種別・住所・電話・営業時間・Webサイト
 *     - 種別は情報行として表示（facilityTypeLabel は常に値を返す）。
 *       書式は電話等の情報行と同じ（グレーのラベル＋値）。
 *       compact では「施設情報」の展開内に表示する（カード表面の
 *       種別バッジは削除済み・design-fix-type-badge-info）。
 *     - 電話・Webサイトは常時行を表示。登録があれば従来どおりリンク
 *       （電話は tel:、Webサイトは外部リンク target=_blank）、
 *       未登録ならリンクにせず「-」と表記する。
 *     - 住所・営業時間は従来どおり登録がある場合だけ行を表示する。
 *     - 個別にタップできるようにカードは button ではなく div。
 *       施設名行（role=button）と地図サムネイルを個別に操作できる。
 *   - カテゴリ別の追加情報（keyInfoFor のプロファイル項目）のうち、
 *     基本4項目と重ならないものは基本項目の下に続けて表示。
 *   - 連絡先: メール・FAX・SNS（Facebook/YouTube）はタグが登録されている
 *     場合のみ表示。SNSはWebサイト欄（facilityLinks）と重複させない。
 *   - (design-fix-wiki-chip-row) Wikipedia リンクは右下の設備チップ列の
 *     「Wiki」文字チップ（FacilityCornerIcons wiki prop）で、施設情報の内には
 *     表示しない。（旧: 縦積みアイコンボタン FacilityWikiIcons・削除済み）
 *   - (design-fix-wikidata-info) Wikidata は施設情報展開内の
 *     「Wikidata Q〜」行（OpenStreetMap ID の上・リンク）で表示する。
 *   - 車椅子バッジ・欠落フィルタ時の「未登録」表示は従来どおり。
 *
 * onSelect があればカード全体で施設を選択する。
 * OSM ID は施設情報の末尾に表示し、OpenStreetMap の地物ページへリンクする。
 *
 * showMapThumb: 固定サイズの地図サムネイルを右上に表示。
 *   mapImage が渡された場合は保存済み画像を使い、それ以外は遅延生成する。
 * distanceKm: 検索範囲の中心からの距離（km）。渡された場合だけ、
 *   施設名の行の右端に小さく「X.X km」と表示する（検索結果カード用）。
 */
export default function MobileFacilityCard({ result, onSelect, compact = Boolean(onSelect), bare = false, hideMemoToggle = false, cardId = null, selected = false, showMapThumb = false, mapImage, registrationBookId, onMemoAdded, onMemoFailed, distanceKm = null, extraBadges = null, cornerAction = null, selectionOnly = false, footer = null, bookName }) {
  const tags = result.tags || {}
  const name = facilityName(result, '（名称無し）')
  const aliases = facilityAliases(result)
  const typeLabel = facilityTypeLabel(result)
  const address = formatAddress(tags)
  const phone = tags.phone || tags['contact:phone']
  const contactLinks = facilityLinks(tags)
  const openingHours = formatOpeningHoursJa(tags.opening_hours, { multiline: true }) || ''
  // 建物の階数（building:levels 等が登録されている場合だけ行を表示する）
  const levelsLabel = formatBuildingLevels(tags)
  // 追加の施設情報（登録されているタグから整形し、ある項目だけ行を表示する）
  const levelLabel = formatLevel(tags)
  const feeLabel = formatFee(tags)
  const capacityInfo = formatCapacity(tags)
  const smokingLabel = formatSmoking(tags)
  const brandLabel = formatBrand(result)
  // (A3) カテゴリプロファイルの追加項目（基本4項目・wheelchair は除外）
  const extraItems = keyInfoFor(result).items.filter(
    (it) => !BASE_KEYS.has(it.key) && it.key !== 'wheelchair'
  )
  const wcBadge = ['yes', 'limited'].includes(wheelchairState(tags)) ? null : wheelchairBadge(tags)

  // 連絡先・関連リンク（登録がある場合のみ表示する）
  const email = tags['contact:email'] || tags.email || ''
  const fax = tags['contact:fax'] || tags.fax || ''
  // SNS（Facebook / YouTube）。Webサイト欄（contactLinks）に同じサービスが
  // 含まれる場合は重複を避けて出さない。
  const shownServices = new Set(contactLinks.map((l) => (l.label === 'X.com' ? 'X' : l.label)))
  const snsLinks = SNS_SOURCES.filter((s) => !shownServices.has(s.label)).flatMap((source) => {
    for (const key of source.keys) {
      const value = tags[key]
      if (typeof value !== 'string') continue
      const link = buildSnsLink(source, value)
      if (link && !contactLinks.some((l) => l.url === link.url)) return [link]
    }
    return []
  })

  // (#77 P1-3) ローカル施設（手動追加）の区別表示。OSM 地物には出さない
  const isLocal = isLocalFacility(result)

  // 施設アイコン（コミュニティマップメーカー由来の対応表で判定。詳細は facilityIcon.js）
  // タグが無い・対応表に無い場合は fallback アイコン（表示は常に保証）
  const iconUrl = facilityIconUrl(getFacilityIcon(tags))

  // (作業スペース系 Wi-Fi) 対象施設（cafe/library/internet_cafe/coworking）のみ
  // Wi-Fi の3状態を表示する。対象外は行ごとに出さない。
  // (design-fix-power-chip) 電源は右下チップ（⚡・ありのみ）で表示するため
  // ここには出さない（重複表示の削除）。
  const pwStatus = isWorkspaceFacility(tags) ? powerWifiStatus(tags) : null

  // スクラップブック（第2ピース）: この施設が登録済みかどうか
  const { has, toggle } = useMemocho()
  const { books } = useScrapbooks()
  const osmId = memochoKeyOf(result)
  // (#76 V3) 保存判定は登録先冊子単位。registrationBookId が未指定（例: 公開地図）なら既定冊子。
  const regBook = registrationBookId ?? 'default'
  const registered = has(osmId, regBook)
  // 登録先（registrationBookId）の冊子名。保存成功フィードバックの文言に使う
  const targetBookName = books.find((b) => b.id === registrationBookId)?.name

  // (#73 U2) 保存済みボタンの誤削除防止: 確認帯を出しているか
  const [confirmDelete, setConfirmDelete] = useState(false)

  // リンクはカードの選択と独立して動作する。
  const stopOpen = (e) => e.stopPropagation()

  // (#73 U2) 保存済みボタンのタップ: 誤削除防止のため即削除せず確認帯を出す。
  // 未保存のときは追加（確認不要）し、保存成功時はフィードバックを呼ぶ。
  const onToggleMemo = (e) => {
    e.stopPropagation()
    if (registered) {
      setConfirmDelete(true)
      return
    }
    const action = toggle(result, regBook)
    if (action === 'added') {
      if (isLastSaveOk()) {
        if (onMemoAdded) onMemoAdded(targetBookName)
      } else if (onMemoFailed) {
        onMemoFailed()
      }
    }
  }

  // (#73 U2) 確認帯の操作: 「削除する」で初めて toggle（ごみ箱へ移動）、
  // 「キャンセル」または帯本体クリックで確認帯を消す。
  // (#76 V3) 削除も登録先冊子単位（他冊子の登録には影響しない）。
  const confirmRemoveMemo = () => {
    toggle(result, regBook)
    setConfirmDelete(false)
  }
  const cancelDeleteMemo = () => setConfirmDelete(false)

  // (地図サムネイル) 検索結果カード用: カード右側に地図サムネイルを表示する
  // 240×240 の画像を固定サイズの枠に表示する。
  // 読み込みロジック（遅延生成＋逐次キュー＋写真優先→地図サムネイル）は
  // 公開マップの施設行（PublicMapRow）と同じ useFacilityThumbnail で共有する。
  // - サムネイルはメモリキャッシュのみ（localStorage には保存しない）
  // - 生成失敗はセッション内でリトライせず、画像なしの通常表示に落とす
  const [detailsOpen, setDetailsOpen] = useState(false) // (design-fix-info-closed) 施設情報は初期閉じ（開閉はユーザー操作のみ）
  const { rootRef, activePhoto, thumbnail, hasThumbnail } = useFacilityThumbnail(result, {
    enabled: showMapThumb,
    mapImage,
  })
  // (design-fix-wiki-chip-row) Wikipedia の「Wiki」文字チップは設備チップ列
  // （FacilityCornerIcons）の末尾・車椅子チップの隣に横並びで置く
  // （写真幅以内に収まり、収まらないときは折り返す）。旧: 縦積みの W
  // アイコンボタン（FacilityWikiIcons・削除済み）。

  const activateFacility = () => {
    // (#73 U2) 別の操作（施設選択）で確認帯は消える（開いているときだけ更新）
    if (confirmDelete) {
      setConfirmDelete(false)
    }
    (onSelect)?.(result)
  }
  const selectFromCard = (event) => {
    if (!event.target.closest('a, button, [role="button"]')) activateFacility()
  }
  // (card-badge-plus-position) 操作ボタン（cornerAction）の配置先:
  // サムネイル帯の右上に絶対配置する。
  const cornerPosition = 'absolute right-1 top-1 z-20'
  // (design-fix-plus-corner) ＋/✕ボタンはカード右上角（サムネイルの上）に
  // 絶対配置する（ユーザー指示 2026-12-20: タイトル行右端だとサムネイル帯の
  // 左に来てカード中央寄りに見える）。大きさは従来どおり 32px
  // （card-action-btn = w-8 h-8）。距離表示はタイトル行に残す。
  const memoToggle = !hideMemoToggle && (
    <button
      type="button"
      onClick={onToggleMemo}
      aria-label={registered ? 'スクラップブックから削除' : 'スクラップブックに追加'}
      aria-pressed={registered}
      className={`absolute right-1 top-1 z-30 shrink-0 card-action-btn ${registered ? 'card-action-btn--delete' : 'card-action-btn--add'}`}
    >
      {registered ? '✕' : '＋'}
    </button>
  )
  // (#73 U2) 保存済みボタンの確認帯: 「スクラップブックから削除しますか？」＋2ボタン。
  // 帯本体クリックでも確認をキャンセルする（カード選択に渡さない）。
  const memoConfirmBand = confirmDelete && (
    <div
      className="mt-1.5 flex items-center justify-between gap-2 px-2 py-1.5 bg-red-50 border border-red-200 rounded-lg"
      onClick={(e) => { e.stopPropagation(); cancelDeleteMemo() }}
    >
      <span className="text-xs text-red-800">スクラップブックから削除しますか？</span>
      <div className="flex shrink-0 gap-1.5">
        {/* (design-p4) 確認ボタンは「キャンセル左・実行右」の統一順。
            タップ領域は44px（min-h-11）に底上げ */}
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); cancelDeleteMemo() }}
          className="min-h-11 px-2.5 text-xs font-medium text-slate-600 hover:text-slate-800 hover:bg-slate-100 rounded"
        >
          キャンセル
        </button>
        <button
          type="button"
          onClick={(e) => { e.stopPropagation(); confirmRemoveMemo() }}
          className="min-h-11 px-2.5 text-xs font-medium text-red-700 hover:text-red-900 hover:bg-red-100 rounded"
        >
          削除する
        </button>
      </div>
    </div>
  )
  const titleRow = (
    <div className="flex items-start justify-between gap-1">
      <div
        className={`flex min-w-0 items-center gap-1.5 rounded focus:outline-none focus:ring-2 focus:ring-primary-500 ${onSelect ? 'cursor-pointer' : ''}`}
      >
        <img
          src={iconUrl}
          alt=""
          aria-hidden="true"
          className="h-6 w-6 shrink-0"
          loading="lazy"
        />
        <h3 className="min-w-0 break-words text-base font-bold text-slate-800">
          {name}
          {levelLabel && <span className="inline-block text-sm font-medium text-slate-600">（{levelLabel}）</span>}
          {bookName && <span className="text-sm font-normal text-slate-600">（{bookName}）</span>}
          {aliases.length > 0 && <span className="block text-xs font-normal text-slate-600">{aliases.join(" / ")}</span>}
        </h3>
        {isLocal && (
          <span className="shrink-0 text-[11px] text-slate-600 bg-slate-100 border border-slate-300 rounded-md px-1.5 py-0.5">
            手動追加
          </span>
        )}
      </div>
      <div className="flex shrink-0 items-start gap-1.5">
        {/* (design-fix-plus-corner) 距離表示はタイトル行に残す。
            ＋/✕ボタンはカード右上角への絶対配置へ移動済み。 */}
        {typeof distanceKm === 'number' && Number.isFinite(distanceKm) && (
          <span className="text-[11px] leading-6 text-slate-500">{distanceKm.toFixed(1)} km</span>
        )}
      </div>
    </div>
  )
  // (card-badge-plus-position) 写真・サムネイルが無いときは、cornerAction を
  // カード右上に絶対配置のクラスタとして重ねる（ある場合はサムネイル帯内で
  // 同じ cornerPosition＝右上に配置される）。上端固定なのでカードの高さに
  // 関係なくカード内に収まり、次のカードに被らない。タップサイズは従来どおり 32px。
  // （design-fix-plus-corner）＋/✕ボタンはカード右上角への絶対配置へ移った
  // ため、ここにはcornerAction だけが残る。
  const centeredActions = !hasThumbnail && !selectionOnly && cornerAction ? (
    <div className="absolute right-1 top-1 z-20 flex flex-col items-center gap-1">
      {cornerAction}
    </div>
  ) : null
  // (design-fix-type-badge-info) 種別行: compact では施設情報の展開内
  // （locationRows の描画位置）に表示する。カード表面の種別バッジは
  // サムネイルや距離と被るため廃止した（非 compact は従来どおり常時表示）。
  const locationRows = (
    <>
      <p className="text-xs text-slate-600 break-words">
        <span className="text-slate-500">種別</span>
        <span className="ml-1">{typeLabel}</span>
      </p>
      {address && (
        <p className="text-xs text-slate-600 break-words">
          <span className="text-slate-500">住所</span>
          <span className="ml-1">📍 {address}</span>
        </p>
      )}
    </>
  )
  const phoneRow = phone ? (
    <p className="text-xs text-slate-600">
      <span className="text-slate-500">電話</span>{' '}
      <a
        href={`tel:${phone}`}
        onClick={stopOpen}
        /* (card-compact) 行間は詰める: タップ領域44pxは疑似要素で確保し見た目は行の高さのまま */
        className="tap-44 inline text-primary-600 underline"
      >
        📞 {phone}
      </a>
    </p>
  ) : (
    <p className="text-xs text-slate-600">
      <span className="text-slate-500">電話</span>
      <span className="ml-1">-</span>
    </p>
  )
  const openingHoursRow = openingHours && (
    <p className="flex items-start gap-1 text-xs text-slate-600">
      <span className="shrink-0 text-slate-500">営業時間</span>
      <span className="min-w-0 whitespace-pre-line break-words">🕐 {openingHours}</span>
    </p>
  )
  const contactRow = contactLinks.length > 0 ? (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      {!compact && <span className="text-slate-500">Webサイト</span>}
      {contactLinks.map(link => (
        <a
          key={link.label}
          href={link.url}
          target="_blank"
          rel="noopener noreferrer"
          onClick={stopOpen}
          /* (card-compact) 行間は詰める: タップ領域44pxは疑似要素で確保 */
          className="tap-44 inline text-primary-600 underline whitespace-nowrap"
        >
          🌐 {link.label}
        </a>
      ))}
    </div>
  ) : (
    <p className="text-xs text-slate-600">
      <span className="text-slate-500">{compact ? 'Web' : 'Webサイト'}</span>{' '}
      <span>-</span>
    </p>
  )
  const photoCredit = <FacilityPhotoCredit photo={activePhoto} onLinkClick={stopOpen} />
  const osmIdRow = /^(node|way|relation)\/[1-9]\d*$/.test(osmId) ? (
    <p className="text-xs text-slate-600">
      <span className="text-slate-500">OpenStreetMap ID</span>
      <a
        href={buildOsmElementUrl(result)}
        target="_blank"
        rel="noopener noreferrer"
        onClick={stopOpen}
        className="ml-1 text-primary-600 break-all underline"
      >
        {osmId}
      </a>
    </p>
  ) : null
  /* (design-fix-wikidata-info) Wikidata Q番号のリンク行。
     施設情報展開内で OpenStreetMap ID の上に表示する。 */
  const wikidataQid = parseWikidataTag(tags.wikidata)
  const wikidataRow = wikidataQid ? (
    <p className="text-xs text-slate-600">
      <span className="text-slate-500">Wikidata</span>
      <a
        href={wikidataUrl(wikidataQid)}
        target="_blank"
        rel="noopener noreferrer"
        onClick={stopOpen}
        className="ml-1 text-primary-600 underline"
      >
        {wikidataQid}
      </a>
    </p>
  ) : null
  const additionalRows = (
    <>
      {levelsLabel && (
        <p className="text-xs text-slate-600">
          <span className="text-slate-500">階数</span>
          <span className="ml-1">{levelsLabel}</span>
        </p>
      )}
      {feeLabel && (
        <p className="text-xs text-slate-600">
          <span className="text-slate-500">料金</span>
          <span className="ml-1">{feeLabel}</span>
        </p>
      )}
      {capacityInfo && (
        <p className="text-xs text-slate-600">
          <span className="text-slate-500">{capacityInfo.label}</span>
          <span className="ml-1">{capacityInfo.text}</span>
        </p>
      )}
      {smokingLabel && (
        <p className="text-xs text-slate-600">
          <span className="text-slate-500">喫煙</span>
          <span className="ml-1">{smokingLabel}</span>
        </p>
      )}
      {brandLabel && (
        <p className="text-xs text-slate-600">
          <span className="text-slate-500">ブランド</span>
          <span className="ml-1">{brandLabel}</span>
        </p>
      )}
      {/* (作業スペース系) Wi-Fi の状態。基本4項目のあと・カテゴリ追加項目の前。
          対象施設のみ表示。あり/なしはバッジ（登録済みの事実）、
          未登録は控えめなプレーン表示（電話・Webサイトの「-」と同様）。
          (design-fix-power-chip) 電源行は廃止: 右下チップ（⚡）に一本化した */}
      {pwStatus && (
        <p className="text-xs text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1">
            <span className="text-slate-500">Wi-Fi</span>
            <PowerWifiValue state={pwStatus.wifi} icon="📶" />
          </span>
        </p>
      )}
      {/* (A3) カテゴリ別の追加項目（基本4項目と重ならないもの） */}
      {extraItems.length > 0 && (
        <ul className="space-y-1">
          {extraItems.map((it) => (
            <li key={it.key} className="text-xs text-slate-600 break-words">
              {it.text}
            </li>
          ))}
        </ul>
      )}

      {/* メール・FAX（登録がある場合のみ） */}
      {email && (
        <p className="text-xs text-slate-600 break-all">
          <span className="text-slate-500">メール</span>
          <a
            href={`mailto:${email}`}
            onClick={stopOpen}
            /* (card-compact) 行間は詰める: タップ領域44pxは疑似要素で確保 */
            className="ml-1 tap-44 inline text-primary-600 underline"
          >
            ✉️ {email}
          </a>
        </p>
      )}
      {fax && (
        <p className="text-xs text-slate-600 break-all">
          <span className="text-slate-500">FAX</span>
          <span className="ml-1">📠 {fax}</span>
        </p>
      )}
      {/* SNSリンク（タグがある場合のみ。Webサイト欄と重複しないもの） */}
      {snsLinks.length > 0 && (
        <ul className="space-y-1">
          {snsLinks.map((s) => (
            <li key={s.label} className="text-xs break-words">
              <a
                href={s.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={stopOpen}
                /* (card-compact) 行間は詰める: タップ領域44pxは疑似要素で確保 */
                className="tap-44 inline text-primary-600 underline"
              >
                <span className="text-slate-500">{s.label}</span>
                <span>{s.display}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
      {/* Wikipedia リンクは (design-fix-wiki-chip-row) 右下の設備チップ列の
          「Wiki」文字チップ（FacilityCornerIcons wiki prop）。Wikidata は
          (design-fix-wikidata-info) OpenStreetMap ID の上のリンク行
          （wikidataRow）で表示する。 */}

      {/* extraBadges が渡されている場合（バリアフリーカードなど）、内蔵の車椅子バッジは
          出さない（車椅子の表示は右下の設備チップ FacilityCornerIcons に統一・
          2026-12-19） */}
      {wcBadge && !extraBadges && (
        <p className={`text-[11px] border rounded-md px-2 py-0.5 inline-block ${wcBadge.cls}`}>
          ♿ {wcBadge.text}
        </p>
      )}

    </>
  )
  const content = compact ? (
    <>
      {titleRow}
      {extraBadges}
      {memoConfirmBand}
      {contactLinks.length > 0 && contactRow}
      {phone && <div>{phoneRow}</div>}
      <button
        type="button"
        aria-expanded={detailsOpen}
        onClick={() => setDetailsOpen((open) => !open)}
        /* (card-compact) 行間は詰める: タップ領域44pxは疑似要素で確保 */
        className="tap-44 flex items-center gap-1 text-xs font-medium text-slate-600"
      >
        <span aria-hidden="true">{detailsOpen ? '▾' : '▸'}</span>
        施設情報
      </button>
      {detailsOpen && (
        <div className="space-y-1">
          {locationRows}
          {openingHoursRow}
          {additionalRows}
          {wikidataRow}
          {osmIdRow}
          {photoCredit}
        </div>
      )}
    </>
  ) : (
    <>
      {titleRow}
      {extraBadges}
      {memoConfirmBand}
      {locationRows}
      {phoneRow}
      {openingHoursRow}
      {contactRow}
      {additionalRows}
      {wikidataRow}
      {osmIdRow}
      {photoCredit}
    </>
  )

  // 地図はカードの高さや施設情報の開閉にかかわらず、右上に固定サイズで表示する。
  if (showMapThumb) {
    const frameClass = bare ? '' : `scrap-card facility-card overflow-visible transition-transform ${
      selected ? 'facility-card--selected' : ''
    }`
    return (
      <div
        ref={rootRef}
        id={cardId || undefined}
        onClick={onSelect ? selectFromCard : undefined}
        className={`relative w-full flex items-stretch ${frameClass}${onSelect ? ' cursor-pointer' : ''}`}
      >
        {onSelect && !selectionOnly && (
          <button
            type="button"
            aria-label={`${name}を地図で選択`}
            onClick={activateFacility}
            className="pointer-events-none absolute inset-0 z-10 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-primary-500"
          />
        )}
        <div inert={selectionOnly ? '' : undefined} className="flex-1 min-w-0 p-3 space-y-1">
          {content}
          {footer}
        </div>
        {centeredActions}
        {/* (design-fix-plus-corner) ＋/✕ボタン: カード右上角に絶対配置
            （サムネイルの上。z-30 で選択オーバーレイより手前） */}
        {memoToggle}
        {selectionOnly && !hasThumbnail && <div className="flex shrink-0 items-center p-1">{cornerAction}</div>}
        {hasThumbnail && (
          <div className={`relative w-[118px] shrink-0 self-stretch${bare ? ' memo-thumbnail' : ''}`}>
            {/* 画像を帯の高さいっぱいに広げる。percent 高さ（h-full）に依存させない:
                img は置換要素なので height:100% が解決できない環境（Mobile Safari の
                flex 伸縮後の高さ決定など）では本来の縦横比の高さに落ち込み、横長の写真で
                帯内に上下余白が出る（正方形の地図サムネイルだけ余白が見えない）。親を
                flex にし img を self-stretch にすると Flexbox の使われる高さがそのまま
                反映され、どのブラウザでも枠いっぱいになる（object-cover でトリミング）。 */}
            <div className={`absolute inset-0 flex w-full ${onSelect ? 'cursor-pointer' : ''}`}>
              <img key={thumbnail} src={thumbnail} alt={activePhoto ? name + 'の写真' : ''}
                referrerPolicy="no-referrer"
                onError={activePhoto?.nextPhoto}
                className="w-full min-w-0 self-stretch object-cover" />
            </div>
            {cornerAction && <div className={cornerPosition}>{cornerAction}</div>}
          </div>
        )}
        {/* (card-compact / design-fix-power-chip) 右下の設備アイコン: compact は
            電源 ⚡・Wi-Fi マーク（design-fix-wifi-icon: SVG・design-fix-chip-labels:
            有りが「有」／無りが「無」）・車椅子 ♿ を同じデザインのチップで並べる。
            施設情報の開閉に関係なく常時表示される。
            施設情報内の電源の重複表示は削除済み。
            (design-fix-wiki-chip-row) wiki prop で「Wiki」文字チップを
            車椅子チップの隣（列末尾）に横並びで追加する */}
        <FacilityCornerIcons tags={tags} compact wiki />
      </div>
    )
  }

  return (
    <div
      id={cardId || undefined}
      className={`relative ${bare
        ? "w-full text-left p-3 space-y-1"
        : `w-full text-left bg-white border rounded-xl p-3 shadow-sm space-y-1 ${
            selected
              ? 'border-primary-400 ring-2 ring-primary-500'
              : 'border-slate-200'}`}`}
    >
      {content}
      {centeredActions}
      {/* (design-fix-plus-corner) ＋/✕ボタン: カード右上角に絶対配置 */}
      {memoToggle}
      {/* (card-compact / design-fix-power-chip) 右下の設備アイコン: compact は
          電源 ⚡・Wi-Fi マーク（design-fix-wifi-icon: SVG・design-fix-chip-labels:
          有りが「有」／無りが「無」）・車椅子 ♿ を並べる。
          施設情報の開閉関係なく常時表示。
          (design-fix-wiki-chip-row) wiki prop で「Wiki」文字チップを
          車椅子チップの隣（列末尾）に横並びで追加する */}
      <FacilityCornerIcons tags={tags} compact wiki />
    </div>
  )
}
