// @vitest-environment jsdom
/**
 * (CMM同期、ピースC) CmmSyncResultPanel のテスト
 *
 * 検証内容:
 * - result が null のときは何もレンダリングしない
 * - 成功（errors 空）: role="status" で
 *   「同期完了: N件新規 M件更新 K件削除 I件取り込み」を表示
 * - （sync-result-after）成功時に result.targetBooks がある場合、
 *   その下に反映した冊子一覧（冊子名＋件数）を表示する
 * - エラー: role="alert" で kind 別のメッセージを表示
 *   - auth → OpenStreetMap への再ログインを促す文言
 *   - permission → 権限不足の旨
 *   - validation → リクエスト内容の問題
 *   - network（その他） → 通信エラーの旨
 * - 複数のエラーがある場合は全部表示される
 * - ✕ ボタンで onClose が呼ばれる（成功・エラー両方）
 * - （ピースF）403 project_access_denied を含む場合、
 *   プロジェクト未参加の専用案内とポータルリンクが表示される。
 *   他のエラーでは専用案内は出ない。混合時は併記。
 * - （ピースJ、2026-12-18 コンパクト化）公開地図URL: userId が有効（空でなく「@」を含まない）かつ
 *   auth/permission エラーが無いとき、バナーの中に「リンクをコピー」ボタンだけが
 *   出る（URL全文表示は廃止）。「リンクをコピー」が clipboard に URL を渡す。
 *   clipboard 未対応でもエラーにならない。
 */
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup, waitFor, within } from '@testing-library/react'
import CmmSyncResultPanel from '../CmmSyncResultPanel'

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  delete navigator.clipboard
})

/** jsdom には navigator.clipboard が無いので、テストごとにスタブする */
function stubClipboard(writeText) {
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText },
    configurable: true,
  })
}

const makeResult = (overrides = {}) => ({
  created: [],
  updated: [],
  deleted: [],
  imported: [],
  errors: [],
  lastSyncAt: null,
  ...overrides,
})

describe('表示しないケース', () => {
  it('result が null のときは何もレンダリングしない', () => {
    const { container } = render(<CmmSyncResultPanel result={null} onClose={vi.fn()} />)
    expect(container.innerHTML).toBe('')
  })
})

describe('成功', () => {
  it('作成・更新・削除・取り込みの件数が role="status" で表示される', () => {
    render(
      <CmmSyncResultPanel
        result={makeResult({ created: [1, 2], updated: [1], deleted: ['a'], imported: [1, 2, 3] })}
        onClose={vi.fn()}
      />
    )
    const status = screen.getByRole('status')
    expect(status.textContent).toContain('公開地図に2件追加 · 1件更新 · 1件削除 · 3件取り込み')
  })

  it('✕ で onClose が呼ばれる', () => {
    const onClose = vi.fn()
    render(<CmmSyncResultPanel result={makeResult()} onClose={onClose} />)
    fireEvent.click(screen.getByRole('button', { name: '同期結果を閉じる' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('同期後の冊子一覧（sync-result-after）', () => {
  it('targetBooks があるとき、件数サマリーの下に冊子名＋件数を列挙する', () => {
    render(
      <CmmSyncResultPanel
        result={makeResult({
          targetBooks: [
            { name: 'デフォルト', count: 2 },
            { name: '公園 & 散歩', count: 5 },
          ],
        })}
        onClose={vi.fn()}
      />
    )
    const status = screen.getByRole('status')
    const summary = within(status).getByText('同期対象の件数（スクラップブック別）')
    expect(summary.parentElement.open).toBe(false)
    fireEvent.click(summary)
    expect(summary.parentElement.open).toBe(true)
    expect(within(status).getByText('デフォルト')).toBeTruthy()
    expect(within(status).getByText('2件')).toBeTruthy()
    expect(within(status).getByText('公園 & 散歩')).toBeTruthy()
    expect(within(status).getByText('5件')).toBeTruthy()
  })

  it('targetBooks が無い・空のときは一覧を出さない', () => {
    for (const targetBooks of [undefined, []]) {
      cleanup()
      render(<CmmSyncResultPanel result={makeResult({ targetBooks })} onClose={vi.fn()} />)
      expect(screen.queryByRole('list')).toBeNull()
    }
  })

  it('エラーのときは一覧を出さない', () => {
    render(
      <CmmSyncResultPanel
        result={makeResult({
          targetBooks: [{ name: 'デフォルト', count: 1 }],
          errors: [{ kind: 'network', message: 'timeout' }],
        })}
        onClose={vi.fn()}
      />
    )
    expect(screen.queryByRole('list')).toBeNull()
  })
})

describe('OpenStreetMap ID への切り替え表示（local-facilities-public）', () => {
  it('migrated が1件以上なら「N件をOpenStreetMap IDに切替」を表示する', () => {
    const { container } = render(
      <CmmSyncResultPanel
        result={makeResult({ created: [1], migrated: [{ type: 'migrate-local', key: 'node/1' }] })}
        onClose={vi.fn()}
      />
    )
    const status = screen.getByRole('status')
    expect(status.textContent).toContain('公開地図に1件追加 · 1件をOpenStreetMap IDに切替')
    expect(container.textContent).not.toContain('OpenStreetMap未登録')
  })

  it('migrated が0件・未定義のときは切替の表示を出さない', () => {
    const { container } = render(<CmmSyncResultPanel result={makeResult()} onClose={vi.fn()} />)
    expect(screen.getByRole('status').textContent).not.toContain('OpenStreetMap IDに切替')
    const { container: c2 } = render(
      <CmmSyncResultPanel result={makeResult({ migrated: undefined })} onClose={vi.fn()} />
    )
    expect(c2.textContent).not.toContain('OpenStreetMap IDに切替')
  })
})

describe('エラー', () => {
  it('auth → 認証失敗の案内が role="alert" で表示される', () => {
    render(
      <CmmSyncResultPanel
        result={makeResult({ errors: [{ kind: 'auth', message: '401' }] })}
        onClose={vi.fn()}
      />
    )
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('同期に失敗しました')
    expect(alert.textContent).toContain('再度ログインしてください')
  })

  it('permission → 権限不足の案内が表示される', () => {
    render(
      <CmmSyncResultPanel
        result={makeResult({ errors: [{ kind: 'permission', message: '403' }] })}
        onClose={vi.fn()}
      />
    )
    expect(screen.getByRole('alert').textContent).toContain('権限がありません')
  })

  it('validation → リクエスト内容の問題の案内が表示される', () => {
    render(
      <CmmSyncResultPanel
        result={makeResult({ errors: [{ kind: 'validation', message: '422' }] })}
        onClose={vi.fn()}
      />
    )
    expect(screen.getByRole('alert').textContent).toContain('リクエストの内容に問題があります')
  })

  it('network（kind なし・その他） → 通信エラーの案内が表示される', () => {
    render(
      <CmmSyncResultPanel
        result={makeResult({ errors: [{ kind: 'network', message: 'timeout' }] })}
        onClose={vi.fn()}
      />
    )
    expect(screen.getByRole('alert').textContent).toContain('通信エラーが発生しました')
  })

  it('複数のエラーがある場合は全部表示される', () => {
    render(
      <CmmSyncResultPanel
        result={makeResult({
          errors: [
            { kind: 'auth', message: '401' },
            { kind: 'network', message: 'timeout' },
          ],
        })}
        onClose={vi.fn()}
      />
    )
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('再度ログインしてください')
    expect(alert.textContent).toContain('通信エラーが発生しました')
  })

  it('部分成功（created あり＋errors あり）でもエラー表示になる', () => {
    render(
      <CmmSyncResultPanel
        result={makeResult({ created: [1], errors: [{ kind: 'validation', message: '422' }] })}
        onClose={vi.fn()}
      />
    )
    expect(screen.getByRole('alert').textContent).toContain('リクエストの内容に問題があります')
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('✕ で onClose が呼ばれる（エラー表示の場合）', () => {
    const onClose = vi.fn()
    render(
      <CmmSyncResultPanel
        result={makeResult({ errors: [{ kind: 'network', message: 'x' }] })}
        onClose={onClose}
      />
    )
    fireEvent.click(screen.getByRole('button', { name: 'エラーメッセージを閉じる' }))
    expect(onClose).toHaveBeenCalledTimes(1)
  })
})

describe('プロジェクト未参加（403 project_access_denied、ピースF）', () => {
  const DENIED = {
    kind: 'permission',
    status: 403,
    code: 'project_access_denied',
    message: 'project access denied',
  }

  it('専用案内とポータルの参加リンクが表示される', () => {
    render(<CmmSyncResultPanel result={makeResult({ errors: [DENIED] })} onClose={vi.fn()} />)
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('このプロジェクトに参加していないため、同期できませんでした')
    expect(alert.textContent).toContain('プロジェクト「まちのスクラップブック」に参加してから、もう一度同期してください')
    const link = screen.getByRole('link', { name: 'コミュニティマップメーカーのポータル' })
    expect(link.href).toBe('https://cmapmaker.openacrossbase.net/#projects')
    expect(link.target).toBe('_blank')
    expect(link.rel).toBe('noopener')
  })

  it('他の種類のエラーでは専用案内が出ない', () => {
    const cases = [
      { kind: 'auth', status: 401, message: 'unauthorized' },
      { kind: 'validation', status: 422, message: 'invalid' },
      { kind: 'network', message: 'timeout' },
      { kind: 'permission', status: 403, code: 'other_code', message: 'forbidden' },
      { kind: 'permission', message: '403' }, // status/code 無し（従来形式）
    ]
    for (const error of cases) {
      cleanup()
      render(<CmmSyncResultPanel result={makeResult({ errors: [error] })} onClose={vi.fn()} />)
      expect(screen.queryByRole('link')).toBeNull()
      expect(screen.getByRole('alert').textContent).not.toContain('このプロジェクトに参加していないため')
    }
  })

  it('403 project_access_denied と他のエラーが混在する場合、案内と他のエラーメッセージが併記される', () => {
    render(
      <CmmSyncResultPanel
        result={makeResult({
          errors: [DENIED, { kind: 'validation', status: 422, message: 'invalid' }],
        })}
        onClose={vi.fn()}
      />
    )
    const alert = screen.getByRole('alert')
    expect(alert.textContent).toContain('このプロジェクトに参加していないため、同期できませんでした')
    expect(alert.textContent).toContain('リクエストの内容に問題があります')
  })
})

describe('公開地図URL（ピースJ、2026-12-18 コンパクト化）', () => {
  // URL全文表示は廃止。バナーの中に「リンクをコピー」ボタンだけを置く。
  // コピーされるURLは従来どおり（publicMapUrl）。
  const urlOf = (userId) =>
    `https://machi-scrapbook.openacrossbase.net/scrapbooks/?userid=${encodeURIComponent(userId)}`
  const copyBtn = () => screen.queryByRole('button', { name: /リンクをコピー$/ })

  it('userId が結果にあると、バナーの中に「リンクをコピー」ボタンが出、URL全文は表示しない', () => {
    render(<CmmSyncResultPanel result={makeResult({ userId: 'user1' })} onClose={vi.fn()} />)
    // URLの全文（リンク）はもしまれない
    expect(screen.queryByRole('link')).toBeNull()
    expect(screen.queryByText(urlOf('user1'))).toBeNull()
    // コピーボタンはバナー（role="status"）の中にある
    const status = screen.getByRole('status')
    expect(within(status).getByRole('button', { name: /リンクをコピー$/ })).toBeTruthy()
  })

  it('userId の特殊文字はURLエンコードされてコピーされる', async () => {
    const writeText = vi.fn(async () => {})
    stubClipboard(writeText)
    render(<CmmSyncResultPanel result={makeResult({ userId: 'user 1/jp' })} onClose={vi.fn()} />)
    fireEvent.click(copyBtn())
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(urlOf('user 1/jp')))
  })

  it('非公開の冊子を選択したときはボタンが出ない', () => {
    render(
      <CmmSyncResultPanel
        result={makeResult({ userId: 'user1' })}
        book={{ name: 'ひみつの冊子', public: false, bookKey: 'key-private' }}
        onClose={vi.fn()}
      />
    )
    expect(copyBtn()).toBeNull()
  })

  it('公開の冊子を選択したときは冊子のURL（book_key付き）がコピーされる', async () => {
    const writeText = vi.fn(async () => {})
    stubClipboard(writeText)
    render(
      <CmmSyncResultPanel
        result={makeResult({ userId: 'user1' })}
        book={{ name: '公開冊子', public: true, bookKey: 'key-public' }}
        onClose={vi.fn()}
      />
    )
    fireEvent.click(copyBtn())
    await waitFor(() =>
      expect(writeText).toHaveBeenCalledWith('https://machi-scrapbook.openacrossbase.net/map/?userid=user1&book_key=key-public'))
  })

  it('userId が無い・空の場合はボタンが出ない', () => {
    for (const userId of [undefined, null, '']) {
      cleanup()
      render(<CmmSyncResultPanel result={makeResult({ userId })} onClose={vi.fn()} />)
      expect(copyBtn()).toBeNull()
    }
  })

  it('userId が「@」を含む（メールアドレス形式）場合はボタンが出ない', () => {
    render(<CmmSyncResultPanel result={makeResult({ userId: 'user@example.com' })} onClose={vi.fn()} />)
    expect(copyBtn()).toBeNull()
  })

  it('auth エラーがあるときはボタンが出ない', () => {
    render(
      <CmmSyncResultPanel
        result={makeResult({ userId: 'user1', errors: [{ kind: 'auth', message: '401' }] })}
        onClose={vi.fn()}
      />
    )
    expect(copyBtn()).toBeNull()
  })

  it('permission エラーがあるときはボタンが出ない', () => {
    render(
      <CmmSyncResultPanel
        result={makeResult({ userId: 'user1', errors: [{ kind: 'permission', message: '403' }] })}
        onClose={vi.fn()}
      />
    )
    expect(copyBtn()).toBeNull()
  })

  it('validation / network のみのエラーでも、エラーバナーの中にボタンが出る', () => {
    for (const error of [{ kind: 'validation', message: '422' }, { kind: 'network', message: 'x' }]) {
      cleanup()
      render(
        <CmmSyncResultPanel result={makeResult({ userId: 'user1', errors: [error] })} onClose={vi.fn()} />
      )
      expect(within(screen.getByRole('alert')).getByRole('button', { name: /リンクをコピー$/ })).toBeTruthy()
    }
  })

  it('「リンクをコピー」で clipboard にURLが渡され、「コピーしました」になる', async () => {
    const writeText = vi.fn(async () => {})
    stubClipboard(writeText)
    render(<CmmSyncResultPanel result={makeResult({ userId: 'user1' })} onClose={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /リンクをコピー$/ }))
    await waitFor(() => expect(writeText).toHaveBeenCalledWith(urlOf('user1')))
    expect(await screen.findByText('公開マップのURLをコピーしました')).toBeTruthy()
  })

  it('clipboard が使えない環境では閉じるまで失敗を表示し、ボタンも残る', async () => {
    delete navigator.clipboard
    render(<CmmSyncResultPanel result={makeResult({ userId: 'user1' })} onClose={vi.fn()} />)
    fireEvent.click(screen.getByRole('button', { name: /リンクをコピー$/ }))
    expect((await screen.findByRole('alert')).textContent).toBe('公開マップのURLをコピーできませんでした')
    fireEvent.click(screen.getByRole('button', { name: 'メッセージを閉じる' }))
    expect(screen.queryByRole('alert')).toBeNull()
    // コピーボタンはバナーの中に残っている
    expect(screen.getByRole('button', { name: /リンクをコピー$/ })).toBeTruthy()
  })
})
