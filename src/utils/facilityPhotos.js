import { parseWikidataTag, parseWikipediaTag } from './wikipedia'

const cache = new Map()

async function request(host, params) {
  const query = new URLSearchParams({ ...params, origin: '*', format: 'json', formatversion: '2' })
  const response = await fetch(`https://${host}/w/api.php?${query}`, {
    credentials: 'omit',
    signal: AbortSignal.timeout(10000)
  })
  if (!response.ok) throw new Error(String(response.status))
  const data = await response.json()
  if (data.error) throw new Error(data.error.code)
  return data
}

async function wikidataPhoto(qid) {
  const data = await request('www.wikidata.org', {
    action: 'wbgetclaims', entity: qid, property: 'P18'
  })
  const images = (data.claims?.P18 ?? []).filter(claim =>
    claim.rank !== 'deprecated' && typeof claim.mainsnak?.datavalue?.value === 'string')
  const image = images.find(claim => claim.rank === 'preferred') ?? images[0]
  if (!image) return null

  return mediaPhoto('File:' + image.mainsnak.datavalue.value)
}

async function wikipediaPhoto(article) {
  const host = article.lang + '.wikipedia.org'
  const data = await request(host, {
    action: 'query', prop: 'pageimages', piprop: 'name', pilicense: 'free',
    titles: article.title, redirects: '1'
  })
  const file = data.query?.pages?.[0]?.pageimage
  return file ? mediaPhoto('File:' + file, host) : null
}

async function mediaPhoto(titles, host = 'commons.wikimedia.org') {
  const commons = await request(host, {
    action: 'query', titles, redirects: '1', prop: 'imageinfo',
    iiprop: 'url|extmetadata', iiurlwidth: '330',
    iiextmetadatafilter: 'Artist|LicenseShortName|LicenseUrl|AttributionRequired'
  })
  const info = commons.query?.pages?.[0]?.imageinfo?.[0]
  const meta = info?.extmetadata
  if (!meta?.LicenseShortName?.value || !info.thumburl || !info.descriptionurl) return null
  const url = new URL(info.thumburl)
  const source = new URL(info.descriptionurl)
  if (!['https://upload.wikimedia.org', 'https://thumb.wikimedia.org'].includes(url.origin) ||
      !['https://commons.wikimedia.org', 'https://' + host].includes(source.origin)) return null

  // Commons の作者欄には HTML が入る。カードにはテキストのみ表示する。
  const template = document.createElement('template')
  template.innerHTML = meta.Artist?.value ?? ''
  const author = template.content.textContent.trim()
  if (!author && meta.AttributionRequired?.value !== 'false') return null
  const licenseUrl = meta.LicenseUrl?.value
  return {
    url: url.href, source: source.href, author,
    license: meta.LicenseShortName.value,
    licenseUrl: /^https?:\/\//i.test(licenseUrl) ? licenseUrl : source.href
  }
}

// 同じ施設が複数の冊子や検索結果にある場合は通信中の Promise も共有する。
function cached(key, load) {
  if (cache.has(key)) return cache.get(key)
  const pending = load().catch(() => {
    cache.delete(key)
    return null
  })
  cache.set(key, pending)
  return pending
}

function fromTag(raw, commonsOnly = false) {
  if (typeof raw !== 'string' || !raw.trim()) return null
  let title = raw.trim()
  if (/^https?:/i.test(title)) {
    try {
      const url = new URL(title)
      if (url.username || url.password) return null
      if (url.hostname !== 'commons.wikimedia.org') {
        if (url.protocol !== 'https:') return null
        if (commonsOnly && !['upload.wikimedia.org', 'thumb.wikimedia.org'].includes(url.hostname)) return null
        if (/\.html?$/i.test(url.pathname)) return null
        return async () => ({ url: url.href, source: url.href, author: '画像の出典' })
      }
      title = decodeURIComponent(url.pathname.replace(/^\/wiki\//, ''))
    } catch {
      return null
    }
  }
  if (!/^(File|Image|ファイル):/i.test(title)) return null
  const file = title.replace(/^[^:]+:/, 'File:')
  return () => cached(file, () => mediaPhoto(file))
}

export function photoSources(image, commons, wikidata, wikipedia) {
  const sources = [fromTag(image), fromTag(commons, true)].filter(Boolean)
  const qid = parseWikidataTag(wikidata)
  const article = parseWikipediaTag(wikipedia)
  if (qid) sources.push(() => cached(qid, () => wikidataPhoto(qid)))
  if (article) sources.push(() => cached('wiki:' + wikipedia, () => wikipediaPhoto(article)))
  return sources
}
