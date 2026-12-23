/**
 * GA4タグ設置の契約テスト
 *
 * 全HTMLページにGoogle tag (gtag.js) の GA4 スニペットが
 * 正しく入っていることを静的チェックする:
 * - gtag.js の読み込み（www.googletagmanager.com/gtag/js?id=...）
 * - dataLayer 初期化
 * - gtag('js', ...) と gtag('config', 'G-ZCY8H4VCKM')
 *
 * 新規HTMLページを追加した場合も、この一覧に追記して網羅を保つ。
 */
import { describe, it, expect } from 'vitest'
import { readFileSync } from 'node:fs'

const root = process.cwd()
const GA4_ID = 'G-ZCY8H4VCKM'

const htmlFiles = [
  'index.html',
  'map/index.html',
  'scrapbooks/index.html',
  'admin/index.html',
  'oauth/callback/index.html',
  'public/diag.html',
  'public/privacy/index.html',
  'public/manual/index.html',
]

describe.each(htmlFiles)('GA4タグ: %s', (file) => {
  const html = readFileSync(`${root}/${file}`, 'utf8')

  it('gtag.js を非同期で読み込んでいる（測定ID付き）', () => {
    expect(html).toContain(`async src="https://www.googletagmanager.com/gtag/js?id=${GA4_ID}"`)
  })

  it('dataLayer を初期化してから gtag を定義している', () => {
    expect(html).toContain('window.dataLayer = window.dataLayer || [];')
    expect(html).toContain('function gtag(){dataLayer.push(arguments);}')
  })

  it('gtag("js") と gtag("config", 測定ID) を呼び出している', () => {
    expect(html).toContain("gtag('js', new Date());")
    expect(html).toContain(`gtag('config', '${GA4_ID}');`)
  })
})