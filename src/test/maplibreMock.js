/**
 * maplibre-gl 共通テストモック
 *
 * MapLibre GLはWebGLが必要でjsdomでは初期化できないため、テストでは
 * maplibre-glモジュール全体をこのモックで置き換える。
 *
 * 使用例（テストファイル内）:
 *   const mockState = vi.hoisted(() => ({ api: null }))
 *   vi.mock('maplibre-gl', async () => {
 *     const mod = await import('../../test/maplibreMock')
 *     mockState.api = mod.createMapLibreMock()
 *     return mockState.api
 *   })
 *
 * 注: maplibre-gl v6 は ESM のみ・default エクスポートが無い（名前エクスポートだけ）。
 * 本アプリの地図コンポーネントは `import * as maplibregl from 'maplibre-gl'`
 * （ネームスペースインポート）で使うため、ファクトリは api オブジェクト自体を
 * 返す（{ default: ... } ではなくなる）。
 *   // テスト内:
 *   const map = mockState.api._state.maps[0]
 *   map.fire('load')            // style loadイベントを擬似発火
 *   map._calls                  // [{name:'fitBounds', args:[...]} ...]
 *   map._lastGeoJSON            // 最終setData {id, data}
 *   mockState.api._state.markers / .popups
 *
 * API対応（MapView/BatchMatchMapが使用するもの）:
 * - Map: on/off/fire, addSource/getSource/addLayer/removeLayer/removeSource,
 *   querySourceFeatures, fitBounds/panTo/easeTo/jumpTo,
 *   getBounds/getZoom/getCenter, getCanvas, addControl, resize, remove
 * - Map: loadImage/addImage/getImage/removeImage（施設アイコンの読み込み・登録）
 *   - loadImage(url) は Promise 専用API（実物 maplibre-gl v6 と同じ形）。
 *     マイクロタスクで { data } を解決する。
 *     setImageLoadFailures([url, ...]) で読込失敗（reject）を擬装できる。
 *   - addImage(name, image) は map._images（name → image）に登録される。
 * - touchZoomRotate: enable/disable/enableRotation/disableRotation
 *   （disableRotation の呼び出し・状態を検証するため _rotationDisabled を保持）
 * - GeoJSONSource（addSourceで生成・getSourceで取得）: setData(data)
 *
 * 注: 実maplibre-glのMapにはsetGeoJSON()メソッドが存在しない（mapbox-gl由来のAPI）。
 * 本モックも実APIに合わせsetGeoJSONを実装しておらず、アプリ側が誤って
 * map.setGeoJSON()を呼んだ場合は本番と同様のTypeErrorでテストが失敗する
 * （Task 11: 検索時の「map.setGeoJSON is not a function」回帰防止）。
 * 同様に実maplibre-glのMapにはsetView()メソッドが存在しない（Leaflet由来の名残）。
 * 本モックも実APIに合わせsetViewを実装しておらず、アプリ側が誤って
 * map.setView()を呼んだ場合は本番と同様のTypeErrorでテストが失敗する
 * （地名移動の「map.setView is not a function」回帰防止）。
 * - Marker: setLngLat/addTo/remove/setPopup/getPopup
 * - Popup: setLngLat/setDOMElement/setText/addTo/open/close/remove
 * - NavigationControl: addTo/remove
 * - AttributionControl: コンストラクタで _state.controls に登録される
 *   （MobileResultsMap / LocalLocationPicker の compact attribution 検証用）
 *
 * 注: vi.mockファクトリはファイル先頭にホイスされるため、共通モックへの
 * 参照はファクトリ内での動的import（await import(...)）で行うこと。
 */

export function createMapLibreMock(options = {}) {
  const state = {
    maps: [],     // 生成されたMapインスタンス（生成順）
    markers: [],  // 生成されたMarkerインスタンス（生成順）
    popups: [],   // 生成されたPopupインスタンス（生成順）
    controls: [], // 生成されたAttributionControlインスタンス（生成順）
    _imageFailures: new Set(), // loadImage で失敗させるURLの集合（setImageLoadFailures）
  }

  const bbox = options.bbox || { south: 34.8, west: 135.4, north: 34.9, east: 135.6 }
  // 実MapLibreのmap.getBounds()と同じLngLatBounds形式
  // （{_southWest: {lat, lng}, _northEast: {lat, lng}}）
  const bounds = {
    pad: () => bounds,
    _southWest: { lat: bbox.south, lng: bbox.west },
    _northEast: { lat: bbox.north, lng: bbox.east },
  }

  function makeMap(mapOptions) {
    // MapLibreの map.on(type, target?, listener) に対応:
    // レイヤー別の登録は、テストからレイヤーを指定して発火できるようにする。
    const handlerKeys = (type, target, listener) => {
      if (listener === undefined) return [type]
      const layers = Array.isArray(target) ? target : [target]
      return layers.map((layer) => `${type}:${layer}`)
    }

    const map = {
      _options: mapOptions || {},
      _handlers: {},
      _sources: new Map(),
      _layers: [],
      _images: new Map(), // addImage で登録されたイメージ（name → image）
      _markers: [],
      _calls: [],
      _lastGeoJSON: null,
      _removed: false,
      _queryFeaturesFn: options.querySourceFeatures || null,
      _container: { querySelector: () => null },

      on(type, target, listener) {
        const cb = listener !== undefined ? listener : target
        if (typeof cb !== 'function') return this
        for (const key of handlerKeys(type, target, listener)) {
          if (!this._handlers[key]) this._handlers[key] = []
          this._handlers[key].push(cb)
        }
        return this
      },
      off(type, target, listener) {
        const cb = listener !== undefined ? listener : target
        if (!type) {
          this._handlers = {}
          return this
        }
        for (const key of handlerKeys(type, target, listener)) {
          if (typeof cb === 'function') {
            this._handlers[key] = (this._handlers[key] || []).filter((f) => f !== cb)
          } else {
            delete this._handlers[key]
          }
        }
        return this
      },
      // テストからイベントを擬似発火する（onと同様の引数形式）
      // 例: fire('load') / fire('click', 'point-circle', eventObj)
      // レイヤーを持たない MapLibre イベント（movestart/zoomstart 等）は
      // fire(type, eventObj) で発火する（例: fire('movestart', { originalEvent: {...} })）。
      // targetが通常オブジェクトの場合は第1payload引数として扱う。
      fire(type, target, ...args) {
        let key = type
        let payloadArgs = args
        if (typeof target === 'string') {
          key = `${type}:${target}`
        } else if (typeof target !== 'function' && target !== undefined) {
          payloadArgs = [target, ...args]
        }
        ;(this._handlers[key] || []).slice().forEach((cb) => cb(...payloadArgs))
        return this
      },

      _record(name, args = []) {
        this._calls.push({ name, args })
        return this
      },
      // 実maplibre-glと同様、GeoJSONソースはsetData()でデータ更新する。
      // defのフィールド（type/cluster/clusterRadius等）はそのまま保持し、
      // setData(data)はmap._lastGeoJSONに記録する。
      addSource(id, def) {
        const source = {
          ...def,
          // ソース毎に最新データを保持（bboxオーバーレイ等のソース固有
          // データ検証用。_lastGeoJSONは最終setDataの共有スロットのまま）
          setData(data) { this._data = data; this._ownerMap._lastGeoJSON = { id, data }; return this },
        }
        source._ownerMap = this
        this._sources.set(id, source)
        return this
      },
      getSource(id) { return this._sources.has(id) ? this._sources.get(id) : null },
      removeSource(id) { this._sources.delete(id); return this },
      addLayer(layer) { this._layers.push(layer); return this },
      removeLayer(id) { this._layers = this._layers.filter((l) => l.id !== id); return this },
      setFilter(id, filter) {
        this._layers = this._layers.map((layer) => layer.id === id
          ? { ...layer, filter }
          : layer)
        return this
      },
      querySourceFeatures(id, query) {
        const fn = state._querySourceFeatures || this._queryFeaturesFn
        return fn ? fn(id, query) : []
      },

      // 注: このオブジェクトのメソッドはthisを参照するため、
      // 矢印関数ではなく通常のメソッド定義を使うこと（new時の戻り値がオブジェクトのため）
      fitBounds(...a) { return this._record('fitBounds', a) },
      panTo(...a) { return this._record('panTo', a) },
      zoomTo(...a) { return this._record('zoomTo', a) },
      easeTo(...a) { return this._record('easeTo', a) },
      jumpTo(...a) { return this._record('jumpTo', a) },
      getBounds() { return bounds },
      getZoom() {
        // 実MapLibreと同様「現在の」ズームを返す: Mapコンストラクタのzoom
        // （テストから _options.zoom を書き換えて動かした状態を模せる）を優先し、
        // 無ければファクトリオプションの既定値を使う
        if (this._options && this._options.zoom !== undefined) return this._options.zoom
        return options.zoom ?? 12
      },
      // 実MapLibreのgetCenter()はLngLatオブジェクト（.lat/.lngプロパティ付き）を返す
      // Mapコンストラクタに[経度, 緯度]配列でcenterを渡した場合は、それをLngLatに変換する。
      // 現在の中心は _options.center を参照する（move/panTo などで更新された値を反映）
      getCenter() {
        const c = this._options && this._options.center
        if (c) {
          if (Array.isArray(c)) return { lng: c[0], lat: c[1] }
          return c
        }
        return { lat: (bbox.south + bbox.north) / 2, lng: (bbox.west + bbox.east) / 2 }
      },
      getCanvas() { return { style: {} } },
      // 実MapLibreの map.getContainer() は地図のDOMコンテナを返す。
      // コーン表示（attachHeadingCone）はここから現在地ボタンを引くため、
      // テストでは querySelector を差し替えてボタンを擬装する。
      getContainer() { return this._container },
      addControl() { return this },
      removeControl() { return this },
      addMarker(m) { this._markers.push(m); return this },
      removeMarker(m) { this._markers = this._markers.filter((x) => x !== m); return this },
      resize() { return this._record('resize') },
      remove() { this._removed = true },

      // (修正) 実MapLibre（v6）の map.loadImage(url) は Promise 専用API。
      // 非同期（マイクロタスク）で { data } を解決し、URL が失敗リスト
      // （setImageLoadFailures）に含まれる場合は reject する。
      loadImage(url) {
        this._record('loadImage', url)
        const fail = state._imageFailures.has(url)
        return new Promise((resolve, reject) => {
          queueMicrotask(() => (
            fail ? reject(new Error(`イメージ読込失敗: ${url}`))
                 : resolve({ data: { _image: true, _url: url, width: 64, height: 64 } })
          ))
        })
      },
      addImage(name, image) { this._images.set(name, image); return this },
      getImage(name) { return this._images.has(name) ? this._images.get(name) : null },
      removeImage(name) { this._images.delete(name); return this },

      // 実MapLibreの TwoFingersTouchZoomRotateHandler を模す。
      // disableRotation() はピンチズームを残して捻り回転のみ無効化する。
      touchZoomRotate: {
        _rotationDisabled: false,
        enable() { return this },
        disable() { return this },
        enableRotation() { this._rotationDisabled = false; return this },
        disableRotation() { this._rotationDisabled = true; return this },
      },
    }
    state.maps.push(map)

    // style loadの擬似再現: 実際のMapLibreは非同期で'load'を発火する
    // （デフォルトでマイクロタスクとして自動発火。制御したい場合は
    //   createMapLibreMock({ autoLoad: false }) で無効化し、テストが
    //   map.fire('load') で明示的に発火する）
    if (options.autoLoad !== false) {
      queueMicrotask(() => {
        if (!map._removed) map.fire('load')
      })
    }
    return map
  }

  // `new maplibregl.Map(opts)` → オブジェクトを返す関数（new時の戻り値）
  // 注: 関数名をMapにするとモジュール内でグローバルMapをシャドウし、
  // makeMap内の `new Map()`（_sources）が再帰するためMapMockとする
  function MapMock(mapOptions) {
    return makeMap(mapOptions)
  }

  function Marker(markerOptions = {}) {
    const marker = {
      _options: markerOptions,
      _element: markerOptions.element || null,
      _lngLat: null,
      _popup: null,
      _map: null,
      _removed: false,
      setLngLat(ll) { this._lngLat = ll; return this },
      addTo(m) { this._map = m; if (m && m.addMarker) m.addMarker(this); return this },
      remove() { this._removed = true; if (this._map && this._map.removeMarker) this._map.removeMarker(this); return this },
      setPopup(p) { this._popup = p; return this },
      getPopup() { return this._popup },
    }
    state.markers.push(marker)
    return marker
  }

  function Popup(popupOptions = {}) {
    const popup = {
      _options: popupOptions,
      _lngLat: null,
      _element: null,
      _text: null,
      _map: null,
      _opened: false,
      _removed: false,
      setLngLat(ll) { this._lngLat = ll; return this },
      setDOMElement(el) { this._element = el; return this },
      setText(t) { this._text = t; return this },
      addTo(m) { this._map = m; this._opened = true; return this },
      open() { this._opened = true; return this },
      close() { this._opened = false; return this },
      remove() { this._removed = true; this._opened = false; return this },
    }
    state.popups.push(popup)
    return popup
  }

  function NavigationControl(controlOptions) {
    const control = {
      _options: controlOptions || {},
      addTo: () => control,
      remove: () => control,
    }
    return control
  }

  function GeolocateControl(controlOptions) {
    // 実MapLibreのControl（EventEmitter）として 'geolocate' イベントを
    // テストから発火できるようにする（attachHeadingCone が購読する）。
    const handlers = {}
    const control = {
      _options: controlOptions || {},
      addTo: () => control,
      remove: () => control,
      on(type, listener) {
        if (typeof listener !== 'function') return control
        if (!handlers[type]) handlers[type] = []
        handlers[type].push(listener)
        return control
      },
      off(type, listener) {
        handlers[type] = (handlers[type] || []).filter((fn) => fn !== listener)
        return control
      },
      fire(type, ...args) {
        ;(handlers[type] || []).slice().forEach((fn) => fn(...args))
        return control
      },
    }
    state.controls.push(control)
    return control
  }

  function AttributionControl(controlOptions) {
    const control = {
      _options: controlOptions || {},
      addTo: () => control,
      remove: () => control,
    }
    state.controls.push(control)
    return control
  }

  function LngLatBounds() {
    return bounds
  }

  return {
    Map: MapMock,
    Marker,
    Popup,
    NavigationControl,
    GeolocateControl,
    AttributionControl,
    LngLatBounds,
    // テストから querySourceFeatures の戻り値を動的に設定できる
    setQuerySourceFeatures(fn) {
      state._querySourceFeatures = fn
    },
    // テスト間でモック状態をリセットする（beforeEachで呼ぶ）
    resetState() {
      state.maps.length = 0
      state.markers.length = 0
      state.popups.length = 0
      state.controls.length = 0
      state._querySourceFeatures = null
      state._imageFailures = new Set()
    },
    // loadImage で失敗させるURLを設定する（結果マップのアイコン読込失敗テスト用）
    setImageLoadFailures(urls) {
      state._imageFailures = new Set(urls || [])
    },
    _state: state,
  }
}
