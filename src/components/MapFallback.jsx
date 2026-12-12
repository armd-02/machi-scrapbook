import React from 'react'

class MapErrorBoundary extends React.Component {
  state = { failed: false }

  static getDerivedStateFromError() {
    return { failed: true }
  }

  render() {
    if (this.state.failed) {
      return <p role="status" className="rounded-lg bg-slate-100 p-3 text-sm text-slate-700">この環境では地図を表示できません。</p>
    }
    return this.props.children
  }
}

export function withMapFallback(MapComponent) {
  return function MapWithFallback(props) {
    return <MapErrorBoundary><MapComponent {...props} /></MapErrorBoundary>
  }
}
