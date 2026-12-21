/**
 * 個別の公開マップまたはユーザーの公開冊子一覧のURLを作る。
 *
 * - userid: OSM ユーザーID（メールアドレス形式は不可）。
 * - book: ブックオブジェクト（{ name, bookKey }）を渡す。bookKey があれば
 *   `&book_key=<bookKey>` 形式で、無い場合は従来通り名前形式 `&book=<name>` に
 *   フォールバックする。book が null・undefined な場合は book パラメータを付けない。
 *
 * @returns {string|null} 作れない場合は null
 */
export function publicMapUrl(userId, book) {
  const id = typeof userId === 'string' ? userId.trim() : ''
  // 公開マップの userid にはメールアドレスを指定できない。
  if (id === '' || id.includes('@')) return null
  const bookName = book && typeof book.name === 'string' ? book.name : ''
  const bookKey = book && typeof book.bookKey === 'string' && book.bookKey !== '' ? book.bookKey : ''
  let param = ''
  if (bookKey !== '') {
    param = `&book_key=${encodeURIComponent(bookKey)}`
  } else if (bookName !== '') {
    param = `&book=${encodeURIComponent(bookName)}`
  }
  const path = param ? '/map/' : '/scrapbooks/'
  return `https://machi-scrapbook.openacrossbase.net${path}?userid=${encodeURIComponent(id)}${param}`
}
