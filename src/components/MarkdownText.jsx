import { useMemo } from 'react'
import { marked } from 'marked'
import DOMPurify from 'dompurify'

/**
 * 冊子説明文の Markdown 表示（画像は不可）。
 * 説明文は他人の画面にも出るため、必ず DOMPurify で無害化する。
 * リンクは新規タブ＋noopener で開く。
 */
export default function MarkdownText({ text, className = '' }) {
  const html = useMemo(() => {
    if (typeof text !== 'string' || text === '') return ''
    const raw = marked.parse(text, { breaks: true })
    const clean = DOMPurify.sanitize(raw, {
      FORBID_TAGS: ['img', 'picture', 'video', 'audio', 'iframe', 'form', 'input', 'button'],
      FORBID_ATTR: ['style', 'onerror', 'onclick'],
    })
    // リンクを新規タブで開く（sanitize 後の文字列への付与）
    return clean.replace(/<a href=/g, '<a target="_blank" rel="noopener noreferrer" href=')
  }, [text])
  if (!html) return null
  return (
    <div
      className={`markdown-text break-words [&_p]:my-1 [&_ul]:my-1 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:my-1 [&_ol]:list-decimal [&_ol]:pl-5 [&_h1]:text-base [&_h1]:font-bold [&_h2]:text-sm [&_h2]:font-bold [&_h3]:text-sm [&_h3]:font-semibold [&_a]:text-primary-600 [&_a]:underline [&_code]:rounded [&_code]:bg-slate-100 [&_code]:px-1 [&_blockquote]:border-l-2 [&_blockquote]:border-slate-300 [&_blockquote]:pl-3 [&_blockquote]:text-slate-600 ${className}`}
      dangerouslySetInnerHTML={{ __html: html }}
    />
  )
}
