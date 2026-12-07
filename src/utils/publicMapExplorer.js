/**
 * (Issue #74) 公開マップの探索モード（userid 未指定）のための集計・絞り込み
 *
 * CMM の全公開 Activity を (updated_by_userid, book_key) で集計し、探索画面の
 * 「冊子カード」を生成する。
 *
 * - book_key が無い Activity は「名前単位の集計」にフォールバックする
 *   （book_key を導入する前の古い投稿）。
 * - book（名前）が無い Activity は「冊子なし」(null) として扱う。
 * - 同じ book_key（または名前）でも updated_by_userid が異なれば別冊子として扱う。
 * - Activity の応答には作成者フィールドが無く、帰属に使えるのは updated_by_userid
 *   （最終更新者）と book（冊子名）だけ。最終更新者を作成者と断定する表示は
 *   しない（表示側で「更新者」と表記）。
 *
 * 取得は既存の fetchActivities（userid なし）のみを前提とする（CMM API は変更しない）。
 */
import { activityToMapItem } from './publicMapItems'
import { facilityTypeLabel } from './facilityLabels'

/**
 * 全公開 Activity を (updated_by_userid, book_key) で集計する。
 *
 * - book_key が無い Activity は「名前単位の集計」にフォールバックする
 *   （book_key を導入する前の古い投稿）。同一 book_key の投稿は同一冊子として集計し、
 *   表示名には投稿の book（現在の名前）を使う。
 * - 同じ book_key（または名前）でも updated_by_userid が異なれば別冊子として扱う。
 * - Activity の応答には作成者フィールドが無く、帰属に使えるのは updated_by_userid
 *   （最終更新者）と book（冊子名）だけ。最終更新者を作成者と断定する表示は
 *   しない（表示側で「更新者」と表記）。
 *
 * @param {Array} activities - CMM Activity の配列（null・undefined・非配列は空）
 * @returns {Array<{key:string, book:string|null, userid:string|null, count:number, lastUpdatedAt:string|null, items:object[]}>}
 */
export function groupActivitiesByBook(activities) {
  const map = new Map()
  for (const activity of (Array.isArray(activities) ? activities : [])) {
    const item = activityToMapItem(activity)
    if (!item) continue
    const book = item.book
    const userid =
      typeof activity?.updated_by_userid === 'string' && activity.updated_by_userid !== ''
        ? activity.updated_by_userid
        : null
    // book_key を基本に集計。book_key が無い古い投稿は名前単位の集計にフォールバックする。
    const bookKey =
      typeof activity?.book_key === 'string' && activity.book_key !== ''
        ? activity.book_key
        : null
    const key = `${userid ?? ''}::${bookKey ?? book ?? ''}`
    let group = map.get(key)
    if (!group) {
      group = { key, book, userid, count: 0, lastUpdatedAt: null, items: [] }
      map.set(key, group)
    }
    group.count += 1
    group.items.push(item)
    const updated = activity?.updated_at
    if (
      typeof updated === 'string' &&
      updated !== '' &&
      (group.lastUpdatedAt == null || updated > group.lastUpdatedAt)
    ) {
      group.lastUpdatedAt = updated
    }
  }
  return Array.from(map.values())
}

/**
 * 取得データに存在する施設種別名（facilityTypeLabel）を昇順で返す。
 * 取得データに存在しない種別は提供しない（捏造しない）。
 * @param {Array} items - 表示アイテムの配列
 * @returns {string[]}
 */
export function exploreTypeOptions(items) {
  const set = new Set()
  for (const item of (Array.isArray(items) ? items : [])) {
    set.add(facilityTypeLabel(item))
  }
  return [...set].sort()
}

/**
 * 探索画面の冊子グループを絞り込む。
 * キーワード: 冊子名・施設名・メモの文字列に部分一致（大小文字無視）。
 * 種別: 選択された施設種別を持つ施設を 1 件以上持つグループのみ。
 * @param {Array} groups - groupActivitiesByBook の結果
 * @param {{keyword?: string, type?: string}} opts
 * @returns {Array}
 */
export function filterBookGroups(groups, { keyword, type } = {}) {
  const kw = (keyword ?? '').trim().toLowerCase()
  return (Array.isArray(groups) ? groups : []).filter((group) => {
    if (kw) {
      const nameMatch = (group.book ?? '').toLowerCase().includes(kw)
      const itemMatch = group.items.some(
        (i) => (i.name ?? '').toLowerCase().includes(kw) || (i.memo ?? '').toLowerCase().includes(kw)
      )
      if (!nameMatch && !itemMatch) return false
    }
    if (type && type !== 'all') {
      if (!group.items.some((i) => facilityTypeLabel(i) === type)) return false
    }
    return true
  })
}

/** 全グループの施設合計件数。 */
export function totalExplorationItems(groups) {
  return (Array.isArray(groups) ? groups : []).reduce((n, g) => n + g.count, 0)
}
