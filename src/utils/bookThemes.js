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

// 初回の取り込みと、前回同期した後のローカル編集を区別する。
export function mergeBookTheme(local, remote) {
  if (remote?.theme == null) return {}
  const cmmTheme = bookTheme(remote.theme)
  const edited = local?.theme != null && local.theme !== local.cmmTheme
  return { theme: edited ? bookTheme(local.theme) : cmmTheme, cmmTheme }
}
