import { bookTheme } from './bookThemes.js'
/**
 * 公開マップの探索モード（userid 未指定）のための集計・絞り込み
 *
 * 専用 SQLite サーバー（machi-scrapbook-server）の公開冊子一覧
 * （books.php・fetchPublicBooks）を探索画面の「冊子カード」へ変換する。
 *
 * - 冊子の key は book_key（端末間で安定する冊子識別子）。
 * - 所有者は owner_display_name（OSM 表示名）。「最終更新者」ではなく
 *   所有者として表示する（サーバーの応答に更新者のみの字段は無いため）。
 * - items（施設一覧）は持たない。一覧画面は冊子メタ情報のみで描画し、
 *   詳細選択時に memos.php?user&book_key で遅延取得する
 *   （PublicMapPage 側の detail ステート）。
 */
// 種別絞り込み（type 指定）用。一覧のグループには items が無いため通常は使われない。
import { facilityTypeLabel } from './facilityLabels'

/**
 * 公開冊子一覧（books.php の応答）を探索画面のグループ形へ変換する。
 * book_key が無い・不正なエントリはスキップする。
 *
 * @param {Array} books - 冊子表示（bookView）の配列（null・undefined・非配列は空）
 * @returns {Array<{key:string, book:string|null, description:string, userid:string|null, count:number, lastUpdatedAt:string|null, items:[]}>}
 */
export function booksToGroups(books) {
  return (Array.isArray(books) ? books : [])
    .filter((b) => b != null && typeof b === 'object' && typeof b.book_key === 'string' && b.book_key !== '')
    .map((b) => ({
      key: b.book_key,
      ...(b.theme != null && { theme: bookTheme(b.theme) }),
      book: typeof b.name === 'string' && b.name !== '' ? b.name : null,
      description: typeof b.description === 'string' ? b.description : '',
      userid:
        typeof b.owner_display_name === 'string' && b.owner_display_name !== ''
          ? b.owner_display_name
          : null,
      count: Number.isInteger(b.memo_count) && b.memo_count >= 0 ? b.memo_count : 0,
      lastUpdatedAt: typeof b.updated_at === 'string' && b.updated_at !== '' ? b.updated_at : null,
      items: [],
    }))
}

/**
 * 探索画面の冊子グループを絞り込む。
 * キーワード: 冊子名・説明文・所有者表示名の文字列に部分一致（大小文字無視）。
 * 種別: 選択された施設種別を持つ施設を 1 件以上持つグループのみ
 * （items を持つグループでだけ意味を持つ。一覧のグループは items が空なので
 * 種別条件を指定すると一致しない）。
 * @param {Array} groups - booksToGroups の結果
 * @param {{keyword?: string, type?: string}} opts
 * @returns {Array}
 */
export function filterBookGroups(groups, { keyword, type } = {}) {
  const kw = (keyword ?? '').trim().toLowerCase()
  return (Array.isArray(groups) ? groups : []).filter((group) => {
    if (kw) {
      const textMatch = [group.book, group.description, group.userid]
        .filter((v) => typeof v === 'string' && v !== '')
        .some((v) => v.toLowerCase().includes(kw))
      const itemMatch = (group.items ?? []).some(
        (i) => (i.name ?? '').toLowerCase().includes(kw) || (i.memo ?? '').toLowerCase().includes(kw)
      )
      if (!textMatch && !itemMatch) return false
    }
    if (type && type !== 'all') {
      if (!(group.items ?? []).some((i) => facilityTypeLabel(i) === type)) return false
    }
    return true
  })
}

/** 全グループの施設合計件数（memo_count の合計）。 */
export function totalExplorationItems(groups) {
  return (Array.isArray(groups) ? groups : []).reduce((n, g) => n + (g.count ?? 0), 0)
}