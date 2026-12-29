import React from 'react'
import {
  formatAddress,
  formatBuildingLevels,
  formatFee,
  formatCapacity,
  formatLevel,
  formatSmoking,
  formatBrand,
  facilityLinks,
  facilityTypeLabel,
  buildSnsLink
} from '../utils/facilityLabels'
import { wheelchairBadge, wheelchairState } from '../utils/accessibility'
import { keyInfoFor } from '../utils/categoryProfiles'
import { formatOpeningHoursJa } from '../utils/openingHours'
import { memochoKeyOf } from '../utils/memocho'
import { powerWifiStatus, isWorkspaceFacility } from '../utils/powerWifi'
import { buildOsmElementUrl } from '../utils/editLinks'
import { parseWikidataTag, wikidataUrl } from '../utils/wikipedia'
import FacilityPhotoCredit from './FacilityPhotoCredit'
import { FacilityCorrectionReport } from './FacilityCorrectionReport'

/**
 * 施設情報の共通表示ブロック（facility-info-unify）
 *
 * アプリ側の施設カード（MobileFacilityCard）と公開マップの施設行
 * （PublicMapRow）で、施設情報の表示要素とコードを統一するための共通部品。
 * 表示行の定義はここ一份で、両者は同じ並び順・同じ書式になる。
 *
 * 行の並び（上から）:
 *   種別 → 住所 → 電話 → 営業時間 → Webサイト
 *   → 階数・料金・収容・喫煙・ブランド（登録があるものだけ）
 *   → 設備の状態 → カテゴリ追加項目（keyInfoFor）
 *   → メール・FAX → SNS（Facebook/YouTube）→ 車椅子バッジ
 *   → Wikidata → OpenStreetMap ID → 写真の出典
 *   → 情報の間違いを報告（FacilityCorrectionReport・ギルド匿名受付）
 *
 * 電話・Webサイト行の扱い（phoneWebsite）:
 *   - 'hidden'（既定）: 行を出さない。カード表面の連絡先行
 *     （FacilityContactRows）や公開マップの施設行と重複するため。
 *   - 'always': 常時行を表示する。登録があればリンク（電話は tel:、
 *     Webサイトは外部リンク）、未登録ならリンクにせず「-」と表記する。
 *     Webサイト行のラベルは webLabel（既定「Webサイト」）。
 *     ただし (official-site-chip) 公式サイトのリンクはカード右下の
 *     「公式」チップ（FacilityCornerIcons の site prop）に移ったため、
 *     Webサイト行には載せない。SNSリンクがなく公式サイトのみ
 *     （または未登録）の場合は行を隠す（「-」は公式サイトが無いときだけ）。
 *
 * カテゴリプロファイル（keyInfoFor）の項目のうち、基本4項目
 * （address/phone/opening_hours/website）と車椅子は上記の固定行で
 * 表示するため、追加項目から除外して二重表示を防ぐ。
 */

// 基本4項目（住所・電話・営業時間・Webサイト）。
// カテゴリプロファイル（keyInfoFor）の項目のうちこれらと重なるものは
// 基本行で表示するため、追加行から除外して二重表示を防ぐ。
const BASE_KEYS = new Set(['address', 'phone', 'opening_hours', 'website'])

// SNSリンク定義（タグキー → 表示ラベル・URL組み立て用のドメイン）。
// Webサイト欄（facilityLinks）がカバーする Instagram / X.com は除く:
// 連絡先行（FacilityContactRows）の 🌐 リンクとして既に表示されるため
// 二重表示になる。
const SNS_SOURCES = [
  { label: 'Facebook', keys: ['contact:facebook', 'facebook'], domain: 'facebook.com' },
  { label: 'YouTube', keys: ['contact:youtube', 'youtube'], domain: 'youtube.com' },
]

// (作業スペース系 Wi-Fi) 3状態の表示（Wi-Fi 行用）:
// - あり: 緑バッジ（登録済みの事実）
// - なし: 赤バッジ（登録済みの事実・TONE_CLASSES の no トーンと同じ色）
// - 未登録: バッジなしのプレーン表示（電話・Webサイトの「-」と同じく控えめ）
const WHEELCHAIR_STATUS_LABELS = {
  yes: '対応',
  limited: '一部対応',
  no: '非対応',
  unknown: '未登録',
}

export function PowerWifiValue({ state, icon }) {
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

// (facility-info-button-smaller)「施設情報」開閉ボタン（ユーザー指摘 2026-12-21:
// 大きすぎる → 右下の設備チップ（公式/Wiki）と同じサイズ・余白にする）。
// 見た目は FacilityCornerIcons の「Wiki」「公式」チップと同一（h-5・px-1.5・
// text-[10px]・font-semibold・rounded-md・shadow-sm・ring-1・bg-white/95）。
// 開いているときは primary-600 の塗り＋白文字で開閉状態を区別する
// （ResultFilterBar の CHIP_SELECTED と同じ流儀）。
// 配置は右下のチップ列（FacilityCornerIcons の action prop）内。
// タップ領域は疑似要素 .tap-44（44x44 の中央绝对配置）で確保し、
// 見た目はチップサイズのまま維持する。
const TOGGLE_CHIP_BASE =
  'tap-44 pointer-events-auto inline-flex items-center gap-0.5 font-semibold leading-none shadow-sm ring-1 transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-500'
const TOGGLE_CHIP_CLOSED = 'bg-white/95 text-slate-800 ring-slate-300 hover:bg-white'
const TOGGLE_CHIP_OPEN = 'bg-primary-600 text-white ring-primary-600'

/**
 * 「施設情報」開閉ボタン（アプリ側カード・公開マップの施設行で共通）。
 * 右下の設備チップ列（FacilityCornerIcons の action prop）に並べる想定で、
 * チップ列の pointer-events-none を打ち消す pointer-events-auto を持つ。
 * タップ領域は 44px 相当（疑似要素 .tap-44::before）で維持する。
 */
export function FacilityInfoToggle({ open, onToggle, large = false }) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={(e) => {
        // 右下チップ列はサムネイル帯の上に重なるため、カード選択
        // （onSelect）に伝播しないよう伝播を止める
        e.stopPropagation()
        onToggle()
      }}
      className={`${TOGGLE_CHIP_BASE} ${large ? 'h-8 rounded-md px-2 text-xs' : 'h-5 rounded-md px-1.5 text-[10px]'} ${open ? TOGGLE_CHIP_OPEN : TOGGLE_CHIP_CLOSED}`}
    >
      <span aria-hidden="true">{open ? '▾' : '▸'}</span>
      施設情報
    </button>
  )
}

/** 電話、公式サイト、Instagram、X の順で、先頭2件をカード表面に表示する。 */
export function FacilityContactRows({ result, onLinkClick, overflow = false }) {
  const tags = result.tags || {}
  const phone = tags.phone || tags['contact:phone']
  const links = facilityLinks(tags)
  const ordered = ['公式サイト', 'Instagram', 'X.com']
    .map((label) => links.find((link) => link.label === label))
    .filter(Boolean)
  if (phone) ordered.unshift({ label: '電話', url: `tel:${phone}`, phone })

  return (overflow ? ordered.slice(2) : ordered.slice(0, 2)).map((link) => (
    <p key={link.label} className="text-xs text-slate-600">
      {link.phone && <span className="mr-1 text-slate-500">電話</span>}
      <a
        href={link.url}
        target={link.phone ? undefined : '_blank'}
        rel={link.phone ? undefined : 'noopener noreferrer'}
        onClick={onLinkClick}
        className="tap-44 inline text-primary-600 underline break-words"
      >
        {link.phone ? `📞 ${link.phone}` : `🌐 ${link.label}`}
      </a>
    </p>
  ))
}

/**
 * 施設情報の共通ブロック（全行の定義はここ一份）。
 *
 * @param {object} result 施設（{ type, id, tags, ... }）
 * @param {(e: React.MouseEvent) => void} [onLinkClick] リンククリックの伝播止め
 * @param {'hidden'|'always'} [phoneWebsite] 電話・Webサイト行の扱い（上記参照）
 * @param {string} [webLabel] phoneWebsite='always' 時の Webサイト行ラベル
 * @param {boolean} [hideWheelchairBadge] 内蔵の車椅子バッジを出さない
 *   （extraBadges を渡す側＝車椅子の表示を右下の設備チップに統一する場合）
 * @param {boolean} [showEquipmentDetails] 開閉式の施設情報に設備の登録状況を表示する
 * @param {object|null} [photo] 写真の出典（FacilityPhotoCredit）。未指定なら出典行なし
 */
export function FacilityInfoRows({ result, onLinkClick, phoneWebsite = 'hidden', webLabel = 'Webサイト', hideWheelchairBadge = false, showEquipmentDetails = false, photo }) {
  const tags = result.tags || {}
  const typeLabel = facilityTypeLabel(result)
  const address = formatAddress(tags)
  const phone = tags.phone || tags['contact:phone']
  const contactLinks = facilityLinks(tags)
  // (official-site-chip) 公式サイトのリンクは右下の「公式」チップ
  // （FacilityCornerIcons の site prop）が担うため、Webサイト行には載せない。
  const siteLink = contactLinks.find((l) => l.label === '公式サイト') ?? null
  const webLinks = contactLinks.filter((l) => l.label !== '公式サイト')
  const openingHours = formatOpeningHoursJa(tags.opening_hours, { multiline: true }) || ''
  // 建物の階数（building:levels 等が登録されている場合だけ行を表示する）
  const levelsLabel = formatBuildingLevels(tags)
  // 追加の施設情報（登録されているタグから整形し、ある項目だけ行を表示する）
  const feeLabel = formatFee(tags)
  const capacityInfo = formatCapacity(tags)
  const smokingLabel = formatSmoking(tags)
  const brandLabel = formatBrand(result)
  // カテゴリプロファイルの追加項目（基本4項目・wheelchair は除外）
  const extraItems = keyInfoFor(result).items.filter(
    (it) => !BASE_KEYS.has(it.key) && it.key !== 'wheelchair'
  )
  // 連絡先（登録がある場合のみ表示する）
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
  const pwStatus = showEquipmentDetails || isWorkspaceFacility(tags) ? powerWifiStatus(tags) : null
  const wcState = wheelchairState(tags)
  // 車椅子バッジ（yes/limited は右下の設備チップに出るため内蔵バッジは出さない）
  const wcBadge = !showEquipmentDetails && !['yes', 'limited'].includes(wcState) ? wheelchairBadge(tags) : null
  // Wikidata Q番号のリンク行（OpenStreetMap ID の上に表示する）
  const wikidataQid = parseWikidataTag(tags.wikidata)
  const osmId = memochoKeyOf(result)

  return (
    <div className="space-y-1">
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
      {phoneWebsite === 'always' && (
        phone ? (
          <p className="text-xs text-slate-600">
            <span className="text-slate-500">電話</span>{' '}
            <a
              href={`tel:${phone}`}
              onClick={onLinkClick}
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
      )}
      {openingHours && (
        <p className="flex items-start gap-1 text-xs text-slate-600">
          <span className="shrink-0 text-slate-500">営業時間</span>
          <span className="min-w-0 whitespace-pre-line break-words">🕐 {openingHours}</span>
        </p>
      )}
      {phoneWebsite === 'always' && (webLinks.length > 0 || !siteLink) && (
        webLinks.length > 0 ? (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
            <span className="text-slate-500">{webLabel}</span>
            {webLinks.map(link => (
              <a
                key={link.label}
                href={link.url}
                target="_blank"
                rel="noopener noreferrer"
                onClick={onLinkClick}
                className="tap-44 inline text-primary-600 underline whitespace-nowrap"
              >
                🌐 {link.label}
              </a>
            ))}
          </div>
        ) : (
          <p className="text-xs text-slate-600">
            <span className="text-slate-500">{webLabel}</span>{' '}
            <span>-</span>
          </p>
        )
      )}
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
          未登録は控えめなプレーン表示（電話・Webサイトの「-」と同様）。 */}
      {pwStatus && (
        <p className="text-xs text-slate-600 flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="inline-flex items-center gap-1">
            <span className="text-slate-500">Wi-Fi</span>
            <PowerWifiValue state={pwStatus.wifi} icon="📶" />
          </span>
        </p>
      )}
      {showEquipmentDetails && (
        <>
          <p className="flex items-center gap-1 text-xs text-slate-600">
            <span className="text-slate-500">電源</span>
            <PowerWifiValue state={pwStatus.power} icon="⚡" />
          </p>
          <p className="flex items-center gap-1 text-xs text-slate-600">
            <span className="text-slate-500">車椅子</span>
            <span>{WHEELCHAIR_STATUS_LABELS[wcState]}</span>
          </p>
        </>
      )}
      {/* カテゴリ別の追加項目（基本4項目と重ならないもの） */}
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
            onClick={onLinkClick}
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
                onClick={onLinkClick}
                className="tap-44 inline text-primary-600 underline"
              >
                <span className="text-slate-500">{s.label}</span>
                <span>{s.display}</span>
              </a>
            </li>
          ))}
        </ul>
      )}
      {/* Wikipedia リンクは右下の設備チップ列の「Wiki」文字チップ
          （FacilityCornerIcons wiki prop）で表示する（design-fix-wiki-chip-row）。 */}
      {/* extraBadges が渡されている場合（バリアフリーカードなど）、内蔵の車椅子
          バッジは出さない（車椅子の表示は右下の設備チップに統一・2026-12-19） */}
      {wcBadge && !hideWheelchairBadge && (
        <p className={`text-[11px] border rounded-md px-2 py-0.5 inline-block ${wcBadge.cls}`}>
          ♿ {wcBadge.text}
        </p>
      )}
      {wikidataQid && (
        <p className="text-xs text-slate-600">
          <span className="text-slate-500">Wikidata</span>
          <a
            href={wikidataUrl(wikidataQid)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onLinkClick}
            className="ml-1 text-primary-600 underline"
          >
            {wikidataQid}
          </a>
        </p>
      )}
      {/^(node|way|relation)\/[1-9]\d*$/.test(osmId) && (
        <p className="text-xs text-slate-600">
          <span className="text-slate-500">OpenStreetMap ID</span>
          <a
            href={buildOsmElementUrl(result)}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onLinkClick}
            className="ml-1 text-primary-600 break-all underline"
          >
            {osmId}
          </a>
        </p>
      )}
      {/* 写真の出典（photo が未指定なら出さない。null なら FacilityPhotoCredit が何も出さない） */}
      {photo !== undefined && <FacilityPhotoCredit photo={photo} onLinkClick={onLinkClick} />}
      {/* 情報の間違いを報告（ギルド匿名受付。カード・公開マップ行の両方から使える） */}
      <FacilityCorrectionReport result={result} />
    </div>
  )
}
