/**
 * (Issue #76 第2段階) メモ帳画面（?view=memo）への URL を返す。
 *
 * 公開マップ（/map/）は独立のエントリのため、メインアプリのメモ帳ビューへ
 * フールページ遷移する。ベースパスは Vite の BASE_URL を使う（GitHub Pages の
 * base path を踏む）。
 */
export function memoViewUrl() {
  return `${import.meta.env.BASE_URL}?view=memo`
}
