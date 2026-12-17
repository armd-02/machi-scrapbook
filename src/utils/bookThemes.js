export const BOOK_THEMES = {
  natural: 'ナチュラル',
  sakura: '桜',
  green: '新緑',
  sky: '青空',
  kraft: 'クラフト',
  mono: 'モノクロ',
}

export function bookTheme(value) {
  return typeof value === 'string' && Object.hasOwn(BOOK_THEMES, value) ? value : 'natural'
}

// テーマごとのアクセント色（--book-accent、styles/index.css の
// [data-book-theme="…"] と同じ値）。冊子カードの左上一番の帯と同じ色で、
// 公開マップの冊子ポリゴンの塗り/輪郭色にも使う（bookletPolygons.js）。
export const BOOK_THEME_ACCENTS = {
  natural: '#a76821',
  sakura: '#be5372',
  green: '#44865a',
  sky: '#397cb3',
  kraft: '#86532f',
  mono: '#555963',
}

export function bookThemeAccent(theme) {
  return BOOK_THEME_ACCENTS[bookTheme(theme)] ?? BOOK_THEME_ACCENTS.natural
}

// 初回の取り込みと、前回同期した後のローカル編集を区別する。
export function mergeBookTheme(local, remote) {
  if (remote?.theme == null) return {}
  const cmmTheme = bookTheme(remote.theme)
  const edited = local?.theme != null && local.theme !== local.cmmTheme
  return { theme: edited ? bookTheme(local.theme) : cmmTheme, cmmTheme }
}
