import React from 'react'
import ReactDOM from 'react-dom/client'
import AdminPage from './AdminPage'
import '../../styles/index.css'

// システム管理画面（/admin/）エントリ。map/ と同じ作りで、
// 共通スタイル（primary パレット）のみを使う。地図は使わない。
ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <AdminPage />
  </React.StrictMode>
)