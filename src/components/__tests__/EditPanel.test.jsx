// @vitest-environment jsdom
import React from 'react'
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, fireEvent, cleanup } from '@testing-library/react'
import { AppContext } from '../../context/AppContext'
import EditPanel from '../EditPanel'
import { initialState } from '../../state/appReducer'

/**
 * (A4) 検索0件時の「この地域ではまだ登録がありません」導線
 * - 0件＝失敗ではなく、追加の好機として伝える
 * - Noteへのリンクは展開前から利用できる
 * - 結果がある場合はパネル自体を表示しない
 */

afterEach(() => cleanup())

function makeState(overrides = {}) {
  return { ...initialState, ...overrides }
}

function Harness({ state }) {
  return (
    <AppContext.Provider value={{ state, dispatch: vi.fn() }}>
      <EditPanel />
    </AppContext.Provider>
  )
}

describe('EditPanel (A4): 0件時の導線', () => {
  it('展開するとOSM地図とNoteへのリンクが表示される', () => {
    render(<Harness state={makeState({ results: [], status: 'success' })} />)
    fireEvent.click(screen.getByRole('button', { name: '展開' }))
    expect(screen.getByText(/周辺を確認する/)).toBeTruthy()
    expect(screen.getByRole('link', { name: /Note作成画面を開く/ })).toBeTruthy()
    expect(screen.getAllByRole('link')).toHaveLength(2)
  })
})
