/**
 * 日本語カテゴリ → OSMタグマッピング
 * 
 * 構造:
 * - id: 一意なID
 * - label: 日本語表示名
 * - tags: タグ条件の配列
 *   - 各タグは { key, values } 
 *   - values は同一キーの複数値を OR。空配列はキーの存在のみを条件とする
 *   - require は任意（entrance-gate-category）: { key } で「そのキーが
 *     存在すること」を同じ要素条件として要求する（例: 入口・門は name 必須）。
 *     absent: true を付けると反転して「キーが存在しないこと」を要求する
 *     （parking-split: 駐車場（月極・専用）は name 無し）
 *   - exclude は任意: 除外値（同じキーまたは別のキー）を否定条件として連結する。
 *     { key, values } の配列も可（parking-split: 月極・専用は fee と access を両方除外）
 *   - and は任意（parking-split）: { key, values } の配列で、同じ角括弧内に
 *     AND 結合する追加の正条件（例: amenity=parking かつ access=yes）。
 *     values の空配列は「キーの存在」を意味する
 * - logic: 複数tags間をどう組み合わせるか
 *   - 'or'  : いずれかのtagsが一致すればOK（デフォルト）
 *   - 'and' : 全てのtagsが一致する場合のみ
 * - description: 対象の説明（任意）
 * 
 * 新規カテゴリを追加する場合:
 * (1) CATEGORIES 配列に新しいエントリを追加
 * (2) CATEGORY_GROUPS の適切なグループの ids にIDを追加（セレクト表示用）
 */

export const CATEGORIES = [
  {
    id: 'cafe',
    label: 'カフェ',
    tags: [{ key: 'amenity', values: ['cafe'] }],
    logic: 'or',
    description: 'コーヒーショップ・カフェ'
  },
  {
    id: 'restaurant',
    label: 'レストラン',
    tags: [{ key: 'amenity', values: ['restaurant'] }],
    logic: 'or',
    description: 'レストラン・食堂'
  },
  {
    id: 'food_drink',
    label: '飲食店（すべて）',
    tags: [{ key: 'amenity', values: ['cafe', 'restaurant', 'fast_food', 'bar', 'pub', 'izakaya', 'sushi', 'food_court'] }],
    logic: 'or',
    description: 'カフェ・レストラン・ファストフード・バー・居酒屋など（以下4種の合集合）'
  },
  {
    id: 'fast_food',
    label: 'ファストフード',
    tags: [{ key: 'amenity', values: ['fast_food'] }],
    logic: 'or',
    description: 'ファストフード・バーガーショップ等'
  },
  {
    id: 'bar_izakaya',
    label: 'バー・居酒屋',
    tags: [{ key: 'amenity', values: ['bar', 'pub', 'izakaya'] }],
    logic: 'or',
    description: 'バー・パブ・居酒屋'
  },
  {
    id: 'convenience',
    label: 'コンビニ・スーパー',
    tags: [
      { key: 'shop', values: ['convenience', 'supermarket'] },
      { key: 'amenity', values: ['convenience'] }
    ],
    logic: 'or',
    description: 'コンビニエンスストア・スーパーマーケット'
  },
  {
    id: 'retail',
    label: '小売店',
    tags: [
      { key: 'shop', values: ['clothes', 'shoes', 'department_store', 'gift', 'stationery', 'convenience', 'supermarket', 'bakery', 'confectionery', 'butcher', 'greengrocer', 'florist', 'jewelry', 'car', 'motorcycle', 'bicycle', 'sports', 'toys', 'books', 'music', 'newsagent', 'alcohol', 'tobacco', 'variety_store', 'hardware', 'furniture', 'carpet', 'diary', 'leather', 'optician', 'pet', 'office_supplies', 'outdoor', 'computer', 'hifi', 'charity', 'composite', 'covered_market', 'electronics', 'mobile_phone', 'doityourself', 'mall', 'second_hand', 'chemist'] },
      { key: 'amenity', values: ['marketplace'] }
    ],
    logic: 'or',
    description: '各種小売店舗'
  },
  {
    id: 'pharmacy',
    label: '薬局・ドラッグストア',
    tags: [
      { key: 'amenity', values: ['pharmacy'] },
      { key: 'shop', values: ['drugstore'] }
    ],
    logic: 'or',
    description: '薬局・ドラッグストア'
  },
  {
    id: 'hospital',
    label: '病院・クリニック',
    tags: [
      { key: 'amenity', values: ['hospital', 'clinic', 'doctors', 'dentist'] },
      { key: 'shop', values: ['massage'] }
    ],
    logic: 'or',
    description: '病院・クリニック・歯科'
  },
  {
    id: 'public_facility',
    label: '役所・公共機関',
    tags: [
      { key: 'amenity', values: ['townhall', 'post_office', 'police', 'fire_station', 'recycling', 'shelter', 'courthouse', 'public_building'] },
      { key: 'office', values: ['government', 'municipality'] }
    ],
    logic: 'or',
    description: '役所・郵便局・警察・消防など'
  },
  {
    // 会社・事務所: 民間の会社・専門事務所・団体のオフィス。
    // office のうち、既存カテゴリが扱う値（government/municipality → 公共施設、
    // educational_institution → 予備校・塾）を除く全般を扱う。Overpass QL に
    // 「値の除外」条件の機構がないため、office の共通値（taginfo）から
    // 民間・専門職系の値を列挙する方式（上記の除外値はリストに含まれない）。
    id: 'company_office',
    label: '会社・事務所',
    tags: [
      { key: 'office', values: [
        // 仕様が代表値として列挙する民間・専門職系の値
        // 注: coworking は「学ぶ・仕事」の独立詳細に移動（#再編）、financial は「銀行・金融」と二重所属（会社側にも残す）
        'company', 'lawyer', 'financial', 'it', 'research',
        'accounting', 'marketing', 'telecommunication',
        // その他の共通値（taginfo の office 頻出値から民間系を選定）
        'accountant', 'advertising_agency', 'airline', 'architect', 'association',
        'broadcaster', 'charity', 'construction_company', 'consulting', 'courier',
        'employment_agency', 'energy_supplier', 'engineer', 'estate_agent',
        'event_management', 'financial_advisor', 'foundation', 'graphic_design',
        'insurance', 'logistics', 'moving_company', 'newspaper', 'ngo',
        'notary', 'publisher', 'property_management', 'security', 'surveyor',
        'tax_advisor', 'transport', 'travel_agent', 'union', 'visa',
        'water_utility', 'yes'
      ] },
      { key: 'amenity', values: ['research_institute', 'studio'] }
    ],
    logic: 'or',
    description: '民間の会社・専門事務所・団体・研究所・スタジオ'
  },
  {
    id: 'park',
    label: '公園・広場',
    tags: [
      { key: 'leisure', values: ['park', 'playground', 'garden', 'pitch'] },
      { key: 'amenity', values: ['plaza'] }
    ],
    logic: 'or',
    description: '公園・遊具・庭園・広場'
  },
  {
    // (#44) 教育施設カテゴリ: 幼稚園・小学校・大学/短大・予備校を個別カテゴリ化
    // 根拠: 日本OSMデータでは amenity=* と education=*（2025年に承認された推奨キー）が
    // 併記される。実データ（東京圏）では education=prep_school が365件存在するなど、
    // 両キーを併用して取得率を確保する。
    id: 'kindergarten',
    label: '幼稚園・保育園',
    tags: [
      { key: 'amenity', values: ['kindergarten', 'childcare'] },
      { key: 'education', values: ['kindergarten'] },
      { key: 'school', values: ['kindergarten'] }
    ],
    logic: 'or',
    description: '幼稚園・保育園（public・private）'
  },
  {
    id: 'primary_school',
    label: '小学校',
    tags: [
      { key: 'school', values: ['primary'] },
      { key: 'amenity', values: ['primary_school'] },
      { key: 'education', values: ['primary_school'] }
    ],
    logic: 'or',
    description: 'school=primary等でタグ付けされた小学校（※OpenStreetMapでは多くの小学校がschool=primary未タグ付けのため、件数が実際の数より少なくなる場合があります）'
  },
  {
    id: 'university',
    label: '大学・短大',
    tags: [
      { key: 'amenity', values: ['university', 'college'] },
      { key: 'education', values: ['university', 'college'] },
      { key: 'university', values: ['yes', 'faculty'] }
    ],
    logic: 'or',
    description: '大学・短期大学・学部・学群'
  },
  {
    id: 'prep_school',
    label: '予備校・塾',
    tags: [
      { key: 'amenity', values: ['prep_school', 'language_school'] },
      { key: 'education', values: ['prep_school', 'language_school'] },
      { key: 'office', values: ['educational_institution'] }
    ],
    logic: 'or',
    description: '進学予備校・塾・語学学校'
  },
  {
    id: 'school',
    label: '学校・教育施設',
    tags: [
      { key: 'amenity', values: ['school'] },
      { key: 'education', values: ['school'] },
      { key: 'school', values: ['middle', 'high', 'yes'] },
      { key: 'leisure', values: ['common'] }
    ],
    logic: 'or',
    description: '中学校・高校・その他学校（幼稚園・大学等は個別カテゴリ参照）'
  },
  {
    // 図書館は運営主体（公立・民間）を問わず「学ぶ」に分類する
    // （ユーザー決定 2026-11-26、以前は役所・公共機関に含まれていた）
    id: 'library',
    label: '図書館',
    tags: [{ key: 'amenity', values: ['library'] }],
    logic: 'or',
    description: '図書館'
  },
  {
    id: 'transport',
    label: '交通・駅',
    tags: [
      { key: 'railway', values: ['station', 'subway_entry', 'tram_stop'] },
      { key: 'highway', values: ['bus_stop', 'platform'] },
      // (parking-split) amenity=parking は parking_general / parking_monthly の2種別に
      // 分離したためここからは外している（ユーザー決定 2026-12-17）
      { key: 'amenity', values: ['fuel', 'bicycle_rental', 'bicycle_parking', 'taxi', 'bus_station', 'ferry_terminal', 'car_rental', 'charging_station', 'car_wash'] },
      { key: 'leisure', values: ['marina'] }
    ],
    logic: 'or',
    description: '駅・バス停・ガソリンスタンド・レンタサイクル・駐輪場・タクシー・バスターミナル・フェリー乗り場・レンタカー・EV充電・洗車・マリーナ'
  },
  {
    // (parking-split) 駐車場（一般）: amenity=parking を access/fee/name で
    // 「一般」と「月極・専用」に2種別分けする（ユーザー決定 2026-12-17）。
    // 一般 = access が yes/permissive/customers、または fee=yes、
    // または name あり（access private/no は除く）。3ブランチは互いに重複せず、
    // parking_monthly と合わせて全駐車場を漏れなく分割する
    // （判定の一致は __tests__/parkingSplit.test.js で検証）。
    id: 'parking_general',
    label: '駐車場（一般）',
    tags: [
      { key: 'amenity', values: ['parking'], and: [{ key: 'access', values: ['yes', 'permissive', 'customers'] }] },
      { key: 'amenity', values: ['parking'], and: [{ key: 'fee', values: ['yes'] }] },
      { key: 'amenity', values: ['parking'], require: { key: 'name' }, exclude: { key: 'access', values: ['private', 'no'] } }
    ],
    logic: 'or',
    description: '一般公開されている駐車場（access=yes/permissive/customers・fee=yes・または名前あり）'
  },
  {
    // (parking-split) 駐車場（月極・専用）: 上記以外の amenity=parking。
    // access が private/no、または名前・access・fee ともに無し。OSMデータには
    // 「月極」を直接示すタグがほぼ無いため access/fee/name で判定する
    // （実測: 梅田半径1kmの駐車場322件を access/fee/name で振り分け）。
    // 初期検索には含めず（resultFilters.js の「移動・交通」初期除外）、
    // 種別詳細の絞り込みで選べる（vending_machine と同じ仕組み）。
    id: 'parking_monthly',
    label: '駐車場（月極・専用）',
    tags: [
      { key: 'amenity', values: ['parking'], and: [{ key: 'access', values: ['private', 'no'] }], exclude: { key: 'fee', values: ['yes'] } },
      { key: 'amenity', values: ['parking'], require: { key: 'name', absent: true }, exclude: [{ key: 'fee', values: ['yes'] }, { key: 'access', values: ['yes', 'permissive', 'customers'] }] }
    ],
    logic: 'or',
    description: '月極・専用などの駐車場（access が private/no、または名前・access・fee ともに無し）'
  },
  {
    // (entrance-gate-category) 入口・門: 名前の付いた門と entrances。
    // 駐車場ゲート等の無名ゲートは POI として意味がないため require name で
    // 名前ありに絞る（実測: 梅田半径2kmで名前ありは16件）。
    // entrance=no（「入口なし」を意味する値）は exclude で除外する。
    id: 'entrance_gate',
    label: '入口・門',
    tags: [
      { key: 'barrier', values: ['gate'], require: { key: 'name' } },
      { key: 'entrance', values: [], exclude: { key: 'entrance', values: ['no'] }, require: { key: 'name' } }
    ],
    logic: 'or',
    description: '名前のある入口・門（門・正門など）'
  },
  {
    id: 'accommodation',
    label: '宿泊施設',
    tags: [
      { key: 'tourism', values: ['hotel', 'hostel', 'motel', 'guest_house', 'apartment', 'camp_site'] },
      { key: 'building', values: ['hotel'] }
    ],
    logic: 'or',
    description: 'ホテル・ゲストハウス・旅館・キャンプ場'
  },
  {
    // (#再編) 銀行・金融: 銀行・ATMに加え質屋・金貸し・郵便局・証券会社・金貸し（office=financial）。
    // post_office は「公共施設」の public_facility にも、financial は「会社・事務所」の company_office にも残す（二重所属）。
    id: 'bank',
    label: '銀行・金融',
    tags: [
      { key: 'amenity', values: ['bank', 'atm', 'money_lending', 'post_office'] },
      { key: 'shop', values: ['pawnbroker'] },
      { key: 'office', values: ['financial'] }
    ],
    logic: 'or',
    description: '銀行・ATM・質屋・金貸し・郵便局・証券会社'
  },
  {
    id: 'toilets',
    label: 'トイレ',
    tags: [{ key: 'amenity', values: ['toilets'] }],
    logic: 'or',
    description: 'トイレ'
  },
  {
    id: 'telephone',
    label: '公衆電話',
    tags: [{ key: 'amenity', values: ['telephone'] }],
    logic: 'or',
    description: '公衆電話'
  },
  {
    id: 'drinking_water',
    label: '水飲み場',
    tags: [{ key: 'amenity', values: ['drinking_water'] }],
    logic: 'or',
    description: '水飲み場'
  },
  {
    id: 'aed',
    label: 'AED',
    tags: [{ key: 'emergency', values: ['defibrillator'] }],
    logic: 'or',
    description: 'AED（自動体外式除細動器）'
  },
  {
    id: 'post_box',
    label: '郵便ポスト',
    tags: [{ key: 'amenity', values: ['post_box'] }],
    logic: 'or',
    description: '郵便ポスト'
  },
  {
    id: 'worship',
    label: '寺院・神社',
    tags: [
      { key: 'amenity', values: ['place_of_worship'] },
      { key: 'building', values: ['temple', 'shrine', 'church'] }
    ],
    logic: 'or',
    description: '寺・神社・教会'
  },
  {
    id: 'sports',
    label: 'スポーツ施設',
    tags: [
      { key: 'leisure', values: ['sports_centre', 'stadium', 'swimming_pool', 'pitch', 'golf_course', 'tennis_court', 'basketball_court', 'volleyball_court', 'dance', 'fitness_centre', 'sports_hall'] }
    ],
    logic: 'or',
    description: 'スポーツセンター・プール・球場・コート・ダンススタジオ・フィットネス・体育館'
  },
  {
    id: 'barrier_free',
    label: 'バリアフリー',
    tags: [],
    logic: 'or',
    description: 'バリアフリー関連のインフラ（歩道・縁石・音声案内信号）'
  },
  {
    id: 'museum',
    label: '美術館・博物館',
    tags: [{ key: 'tourism', values: ['museum', 'gallery', 'art_gallery'] }],
    logic: 'or',
    description: '博物館・美術館・ギャラリー'
  },
  {
    id: 'sightseeing',
    label: '観光名所・展望台',
    tags: [{ key: 'tourism', values: ['attraction', 'yes', 'viewpoint'] }],
    logic: 'or'
  },
  {
    id: 'historic_site',
    label: '史跡・文化財',
    tags: [
      { key: 'historic', values: ['castle', 'ruins', 'archaeological_site', 'monument'] },
      { key: 'heritage', values: [], exclude: { key: 'heritage', values: ['no'] } }
    ],
    logic: 'or'
  },
  {
    id: 'visitor_leisure',
    label: '動物園・水族館・テーマパーク',
    tags: [{ key: 'tourism', values: ['zoo', 'aquarium', 'theme_park'] }],
    logic: 'or'
  },
  {
    id: 'religious_grounds',
    label: '寺社の境内',
    tags: [
      { key: 'landuse', values: ['religious'] },
      { key: 'religion', values: ['shinto', 'buddhist'] }
    ],
    logic: 'and'
  },
  {
    // (#再編) 「暮らし」へ: 葬儀場・葬儀社
    id: 'funeral',
    label: '葬儀',
    tags: [
      { key: 'amenity', values: ['funeral_hall'] },
      { key: 'shop', values: ['funeral_directors'] }
    ],
    logic: 'or',
    description: '葬儀場・葬儀社'
  },
  {
    // (#xx) 「買う」へ: 自販機。件数が多く初期表示では他の店に埋もれるため、
    // 検索はするが初期フィルタでは除外する（種別詳細の初期選択でチェックを外す）。
    id: 'vending_machine',
    label: '自動販売機',
    tags: [{ key: 'amenity', values: ['vending_machine'] }],
    logic: 'or',
    description: '自販機'
  },
  {
    // (#再編) 「学ぶ・仕事」へ: コワーキング（company_office から移動）
    id: 'coworking',
    label: 'コワーキング',
    tags: [{ key: 'office', values: ['coworking'] }],
    logic: 'or',
    description: 'コワーキングスペース'
  },
  {
    // (#再編) 「学ぶ・仕事」へ: 公民館・コミュニティ（public_facility から移動）
    id: 'community_centre',
    label: '公民館・コミュニティ',
    tags: [{ key: 'amenity', values: ['community_centre'] }],
    logic: 'or',
    description: '公民館・コミュニティセンター'
  },
  {
    // (#再編) 「学ぶ・仕事」へ: 習い事・教習
    id: 'lessons',
    label: '習い事・教習',
    tags: [{ key: 'amenity', values: ['driving_school', 'music_school', 'dojo'] }],
    logic: 'or',
    description: '自動車学校・音楽教室・道場'
  },
  {
    // (#再編) 「遊ぶ・巡る」へ: 映画・娯楽
    id: 'entertainment',
    label: '映画・娯楽',
    tags: [
      { key: 'amenity', values: ['cinema', 'theatre', 'karaoke_box', 'nightclub', 'casino', 'internet_cafe'] },
      { key: 'leisure', values: ['amusement_arcade', 'adult_gaming_centre'] },
      { key: 'tourism', values: ['zoo', 'theme_park', 'aquarium'] }
    ],
    logic: 'or',
    description: '映画・劇場・カラオケ・ゲームセンター・パチンコ・動物園・テーマパーク・ナイトクラブ・カジノ・ネットカフェ'
  },
  {
    // (#再編) 「暮らし」へ: 銭湯・サウナ
    id: 'bath',
    label: '銭湯・サウナ',
    tags: [
      { key: 'amenity', values: ['public_bath'] },
      { key: 'leisure', values: ['sauna'] }
    ],
    logic: 'or',
    description: '銭湯・サウナ'
  },
  {
    // (#再編) 「医療・福祉」へ: 動物病院
    id: 'veterinary',
    label: '動物病院',
    tags: [{ key: 'amenity', values: ['veterinary'] }],
    logic: 'or',
    description: '動物病院'
  },
  {
    // (#再編) 「医療・福祉」へ: 福祉施設
    id: 'welfare',
    label: '福祉施設',
    tags: [{ key: 'amenity', values: ['social_facility', 'nursing_home'] }],
    logic: 'or',
    description: '社会福祉施設・老人ホーム'
  },
  {
    id: 'venue',
    label: '会場・ホール',
    tags: [{ key: 'amenity', values: ['events_venue', 'arts_centre', 'exhibition_centre', 'conference_centre', 'social_centre'] }],
    logic: 'or',
    description: '会場・ホール'
  },
  {
    id: 'evacuation',
    label: '避難場所',
    tags: [
      { key: 'emergency', values: ['assembly_point'] },
      {
        key: 'amenity',
        values: ['shelter'],
        // 避難場所として意味のない shelter_type を除外する（12ボタン再編 81545d3 で
        // amenity=shelter を組み込んだが、全国実測でピクニックシェルター4,557件や
        // バス停の屋根（public_transport）1,627件等が混入していた）。
        // 無し・weather_shelter / basic_hut / lean_to / field_shelter /
        // rock_shelter / building は残す。Overpass QL では否定正規表現
        // ["shelter_type"!~"^(...)$"] で表現する（公共施設の public_facility に
        // 含まれる shelter は対象外＝ここでは変更しない）。
        exclude: {
          key: 'shelter_type',
          values: ['picnic_shelter', 'public_transport', 'gazebo', 'pavilion', 'pergola', 'sun_shelter']
        }
      }
    ],
    logic: 'or',
    description: '避難場所'
  },
  {
    id: 'fire_station',
    label: '消防署',
    tags: [{ key: 'amenity', values: ['fire_station'] }],
    logic: 'or',
    description: '消防署'
  },
  {
    // 検索サンプルのタイルを一意に復元できるよう、公共施設の aed と ID を分ける。
    id: 'emergency_aed',
    label: 'AED',
    tags: [{ key: 'emergency', values: ['defibrillator'] }],
    logic: 'or',
    description: 'AED'
  },
  {
    id: 'water_supply',
    label: '給水・防火水槽',
    tags: [
      { key: 'emergency', values: ['water_tank'] },
      { key: 'amenity', values: ['drinking_water'] }
    ],
    logic: 'or',
    description: '給水・防火水槽'
  },
  {
    id: 'emergency_phone',
    label: '公衆電話・非常電話',
    tags: [
      { key: 'amenity', values: ['telephone'] },
      { key: 'emergency', values: ['phone'] }
    ],
    logic: 'or',
    description: '公衆電話・非常電話'
  },
  {
    id: 'fire_hydrant',
    label: '消火栓',
    tags: [{ key: 'emergency', values: ['fire_hydrant'] }],
    logic: 'or',
    description: '消火栓'
  },
  {
    id: 'fire_extinguisher',
    label: '消火器',
    tags: [{ key: 'emergency', values: ['fire_extinguisher'] }],
    logic: 'or',
    description: '消火器'
  },
  {
    id: 'disaster_response',
    label: '防災拠点',
    tags: [{ key: 'emergency', values: ['disaster_response', 'siren'] }],
    logic: 'or',
    description: '防災拠点'
  },
  {
    id: 'hair_beauty',
    label: '美容・理容',
    tags: [{ key: 'shop', values: ['hairdresser', 'beauty'] }],
    logic: 'or',
    description: '美容・理容'
  },
  {
    id: 'cleaning',
    label: 'クリーニング',
    tags: [{ key: 'shop', values: ['dry_cleaning', 'laundry'] }],
    logic: 'or',
    description: 'クリーニング'
  },
  {
    id: 'car_repair',
    label: '車修理',
    tags: [{ key: 'shop', values: ['car_repair'] }],
    logic: 'or',
    description: '車修理'
  },
  {
    id: 'tattoo',
    label: 'タトゥー',
    tags: [{ key: 'shop', values: ['tattoo'] }],
    logic: 'or',
    description: 'タトゥー'
  },
  {
    id: 'storage_rental',
    label: 'トランクルーム',
    tags: [{ key: 'shop', values: ['storage_rental'] }],
    logic: 'or',
    description: 'トランクルーム'
  },
  {
    id: 'craft',
    label: '工房',
    tags: [{ key: 'craft', values: [] }],
    logic: 'or',
    description: '工房'
  }
]
// 注1: 旧スーパーマーケット(shop=supermarket)・ガソリンスタンド(amenity=fuel)エントリは、
// それぞれコンビニ・スーパー・交通・駅に完全に包含される重複だったため削除。
// 注2 (#54): 旧ラーメン店(cuisine=ramen AND amenity)エントリは削除。「カテゴリ＝施設の種類」に
// 統一し、料理（cuisine）は独立フィルタ（CUISINES）として扱う。旧共有URL c=ramen は
// urlState.js が「レストラン + cuisine=ramen」として復元する。

/**
 * カテゴリIDからカテゴリオブジェクトを取得
 */
const CATEGORY_ID_INDEX = new Map()
function ensureIndex() {
  if (CATEGORY_ID_INDEX.size === 0) {
    for (const c of CATEGORIES) CATEGORY_ID_INDEX.set(c.id, c)
  }
}
export function getCategoryById(id) {
  ensureIndex()
  return CATEGORY_ID_INDEX.get(id) || null
}

/**
 * (#44 改訂 2026-10-28、再編) 目的ベースの施設グループ — 「生活者目線UI」
 *
 * OSMタグキー（amenity=…など）を上位カテゴリにしない代わりに、利用目的で
 * グループ化する: 食べる／買う／遊ぶ・巡る／学ぶ・仕事／医療・福祉／公共施設／
 * 防災・緊急／暮らし／銀行・金融／会社・事務所／移動・交通／バリアフリー。
 * PCのカテゴリselectの <optgroup> ラベル、モバイルの目的チップ、トップ画面の
 * タイルで同じ定義を共有する（単一データソース）。
 * 各カテゴリはちょうど1つのグループにだけ所属する（重複所属はない）。
 * icon は目的チップ・タイル表示用（emoji）。
 * グループ内の順序はここで制御する（CATEGORIES 配列の順序に依存しない）。
 * チップ・セレクト・タイルでこの定義順を使う。
 */
export const CATEGORY_GROUPS = [
  { name: '食べる', icon: '🍜', ids: ['food_drink', 'cafe', 'restaurant', 'fast_food', 'bar_izakaya'] },
  { name: '買う', icon: '🛍️', ids: ['retail', 'convenience', 'vending_machine'] },
  { name: '観光・名所', icon: '📷', ids: ['sightseeing', 'museum', 'historic_site', 'visitor_leisure'] },
  { name: '寺社・教会', icon: '⛩️', ids: ['worship', 'religious_grounds'] },
  { name: '公園・遊び', icon: '🎠', ids: ['park', 'sports', 'venue', 'entertainment'] },
  { name: '泊まる', icon: '🛏️', ids: ['accommodation'] },
  { name: '移動・交通', icon: '🚉', ids: ['transport', 'parking_general', 'parking_monthly', 'entrance_gate'] },
  { name: '医療・福祉', icon: '🏥', ids: ['hospital', 'pharmacy', 'veterinary', 'welfare'] },
  { name: '教育・仕事', icon: '📚', ids: ['kindergarten', 'primary_school', 'university', 'prep_school', 'school', 'library', 'coworking', 'community_centre', 'lessons', 'company_office'] },
  { name: '公共・暮らし', icon: '🏛️', ids: ['toilets', 'telephone', 'drinking_water', 'aed', 'post_box', 'public_facility', 'funeral', 'bath', 'hair_beauty', 'cleaning', 'car_repair', 'tattoo', 'storage_rental', 'craft', 'bank'] },
  { name: '防災・緊急', icon: '⛑️', ids: ['evacuation', 'fire_station', 'emergency_aed', 'water_supply', 'emergency_phone', 'fire_hydrant', 'fire_extinguisher', 'disaster_response'] },
  { name: 'バリアフリー', icon: '♿', ids: ['barrier_free'] }
]

// 保存済みの検索条件で使われる旧目的名。
const LEGACY_PURPOSE_CATEGORIES = new Map([
  ['遊ぶ・巡る', ['park', 'sports', 'museum', 'worship', 'accommodation', 'venue', 'entertainment']],
  ['学ぶ・仕事', ['kindergarten', 'primary_school', 'university', 'prep_school', 'school', 'library', 'coworking', 'community_centre', 'lessons']],
  ['公共施設', ['toilets', 'telephone', 'drinking_water', 'aed', 'post_box', 'public_facility']],
  ['暮らし', ['funeral', 'bath', 'hair_beauty', 'cleaning', 'car_repair', 'tattoo', 'storage_rental', 'craft']],
  ['銀行・金融', ['bank']],
  ['会社・事務所', ['company_office']],
])

/**
 * (#54) 料理（cuisine）フィルタの選択肢。
 * カテゴリ（施設の種類）とは直交する独立次元で、飲食カテゴリ選択時に
 * セレクトで絞り込める。拡張が必要な場合はここに追加する。
 */
export const CUISINES = [
  { value: 'ramen', label: 'ラーメン' },
  { value: 'udon', label: 'うどん' },
  { value: 'soba', label: 'そば' },
  { value: 'sushi', label: '寿司' },
  { value: 'japanese', label: '和食' },
  { value: 'pizza', label: 'ピザ' },
  { value: 'italian', label: 'イタリアン' },
  { value: 'chinese', label: '中華' },
  { value: 'korean', label: '韓国' },
  { value: 'thai', label: 'タイ' },
  { value: 'indian', label: 'インド' },
  { value: 'french', label: 'フレンチ' },
  { value: 'american', label: 'アメリカン' },
  { value: 'burger', label: 'バーガー' },
  { value: 'curry', label: 'カレー' },
  { value: 'teppanyaki', label: '鉄板焼き' },
  { value: 'okinawan', label: '沖縄' },
  { value: 'vietnamese', label: 'ベトナム' }
]

/**
 * (#54) カテゴリが飲食グループに属するか判定（cuisineフィルタの表示条件）
 */
export function isFoodCategory(id) {
  if (!id) return false
  const foodGroup = CATEGORY_GROUPS.find((g) => g.name === '食べる')
  return !!foodGroup && foodGroup.ids.includes(id)
}

/**
 * (#44) 目的グループ名（'食べる'など）からカテゴリ一覧を取得
 * @param {string} purposeName - 目的グループ名
 * @returns {Array<object>|null} カテゴリ配列、未知の目的ならnull
 */
export function getCategoriesForPurpose(purposeName) {
  const group = CATEGORY_GROUPS.find((g) => g.name === purposeName)
  const ids = group?.ids ?? LEGACY_PURPOSE_CATEGORIES.get(purposeName)
  if (!ids) return null
  return ids.map((id) => getCategoryById(id)).filter(Boolean)
}

/**
 * (#44) 指定カテゴリが属する目的グループ名を返す（'食べる'など）、属さない場合は null
 * 各カテゴリはちょうど1つのグループにだけ所属するため、ここが「唯一の所属グループ」を返す
 */
export function getPurposeOfCategory(categoryId) {
  const group = CATEGORY_GROUPS.find((g) => g.ids.includes(categoryId))
  return group ? group.name : null
}

/**
 * (#44) 目的グループ全体のunionフィルタ一覧を取得（目的スコープ検索用）
 *
 * 「遊ぶ」などを目的チップとして選択したとき、その目的に属する全カテゴリの
 * タグ条件を1つのOR unionにまとめる。カテゴリ未選択のまま検索すると、
 * 「その目的の施設種類」に絞ったOverpassクエリが生成される。
 *
 * @param {string} purposeName - CATEGORY_GROUPS のグループ名（'食べる'など）
 * @returns {Array<string>} Overpass QLフィルタ文字列の配列（角括弧なし）。
 *   未知の目的・カテゴリが空の場合は空配列。
 */
export function getPurposeUnionFilters(purposeName) {
  const cats = getCategoriesForPurpose(purposeName)
  if (!cats || cats.length === 0) return []
  const filters = []
  const seen = new Set()
  for (const cat of cats) {
    const f = categoryToQueryFilter(cat)
    const branches = f.andFilters.length ? [f.andFilters.join('][')] : f.unionFilters
    for (const fl of branches) {
      if (!seen.has(fl)) {
        seen.add(fl)
        filters.push(fl)
      }
    }
  }
  return filters
}

/**
 * (#44) 目的グループの施設種類ラベルを「・」区切りで返す（UI案内文用）
 * 例: getPurposeLabelList('遊ぶ・巡る') → '公園・広場・スポーツ施設・美術館・博物館・寺院・神社・宿泊施設・会場・ホール・映画・娯楽'
 */
export function getPurposeLabelList(purposeName) {
  const cats = getCategoriesForPurpose(purposeName)
  if (!cats || cats.length === 0) return ''
  return cats.map((c) => c.label).join('・')
}

/**
 * ドメイン別にグループ化したカテゴリを返す（セレクトの <optgroup> 描画用）。
 * @returns {Array<{ group: string, categories: Array<object> }>}
 */
export function getGroupedCategories() {
  return CATEGORY_GROUPS
    .map((g) => ({
      group: g.name,
      categories: g.ids.map((id) => getCategoryById(id)).filter(Boolean)
    }))
    .filter((g) => g.categories.length > 0)
}

/**
 * カテゴリのタグ条件をOverpassクエリ用のフィルタ文字列に変換
 * 
 * logic='or': 各tag条件をunion（;区切り）で繋ぐ → いずれか一致
 * logic='and': 各tag条件を連結フィルタで繋ぐ → 全て一致
 *
 * 同一キーの複数値は正規表現 key~"^(v1|v2|...)$" で表現する
 *
 * @param {object} category - カテゴリオブジェクト
 * @returns {object} { unionFilters: string[], andFilter: string }
 *   - logic='or'  → unionFilters に各条件が入る（andFilterは空文字列）
 *   - logic='and' → andFilter に連結フィルタが入る（unionFiltersは空）
 */
export function categoryToQueryFilter(category) {
  if (!category || !category.tags || category.tags.length === 0) {
    return { unionFilters: [], andFilters: [] }
  }

  const logic = category.logic || 'or'

  // 各tag条件をOverpass QLフィルタに変換（角括弧なしのフィルタ内容）
  const filters = category.tags.map((tag) => {
    const safeKey = escapeStr(tag.key)
    let filter
    if (tag.values && tag.values.length > 1) {
      // 複数値 → 正規表現でOR
      const escaped = tag.values.map((v) => escapeRegex(v))
      filter = `${safeKey}~"^(${escaped.join('|')})$"`
    } else if (tag.values && tag.values.length === 1) {
      filter = `${safeKey}=${quoteValue(tag.values[0])}`
    } else {
      filter = safeKey
    }
    // AND追加条件（and）: 同じ角括弧内に正条件を連結する
    // （parking-split: amenity=parking かつ access=yes 等。values の空配列は
    // 「キーの存在」。categoryMatchesElement の and と同じ意味）
    if (Array.isArray(tag.and)) {
      for (const a of tag.and) {
        if (a.values && a.values.length > 1) {
          const aEscaped = a.values.map((v) => escapeRegex(v))
          filter += `][${escapeStr(a.key)}~"^(${aEscaped.join('|')})$"`
        } else if (a.values && a.values.length === 1) {
          filter += `][${escapeStr(a.key)}=${quoteValue(a.values[0])}`
        } else {
          filter += `][${escapeStr(a.key)}`
        }
      }
    }
    // 除外条件（exclude）: 同じ角括弧内に否定正規表現を連結する
    // （[key=value][excludeKey!~"^(...)$"] の形になる。呼び出し側が [f] で
    // 角括弧を付けるため、二重角括弧にはならない。
    // { key, values } の配列も可（parking-split: 月極・専用は fee と access を
    // 両方除外する）。Overpass の否定正規表現はキー未設定の要素にも一致する
    if (tag.exclude) {
      const excludes = Array.isArray(tag.exclude) ? tag.exclude : [tag.exclude]
      for (const ex of excludes) {
        if (Array.isArray(ex.values) && ex.values.length > 0) {
          const eKey = escapeStr(ex.key)
          const eEscaped = ex.values.map((v) => escapeRegex(v))
          filter += `][${eKey}!~"^(${eEscaped.join('|')})$"`
        }
      }
    }
    // 要求条件（require）: 同じ角括弧内に「キーの存在」を連結する。
    // 呼び出し側が [f] で角括弧を付けるため [barrier=gate][name] の形になる
    // （entrance-gate-category: 入口・門は name があること）。
    // absent: true のときは反転して「キーが存在しないこと」[!key] を要求する
    // （parking-split: 駐車場（月極・専用）は name が無しかつ access 等の条件付き）
    if (tag.require && tag.require.key) {
      filter += tag.require.absent ? `][!${escapeStr(tag.require.key)}` : `][${escapeStr(tag.require.key)}`
    }
    return filter
  })

  if (logic === 'and') {
    // AND: フィルタ配列を返す（クエリ生成側が [f1][f2] に連結）
    return { unionFilters: [], andFilters: filters }
  }

  // OR: 各フィルタを個別に返す（クエリ生成側が [f] でunionブランチ化）
  return { unionFilters: filters, andFilters: [] }
}

/**
 * カテゴリのタグを人間可読な形式で表示
 */
export function categoryToReadableTags(category) {
  if (!category || !category.tags) return ''
  const joiner = (category.logic === 'and') ? ' AND ' : ' OR '
  return category.tags.map((tag) => {
    let text
    if (tag.values && tag.values.length > 1) {
      text = `${tag.key} ∈ {${tag.values.join(', ')}}`
    } else if (tag.values && tag.values.length === 1) {
      text = `${tag.key}=${tag.values[0]}`
    } else {
      text = `${tag.key} (存在)`
    }
    if (Array.isArray(tag.and)) {
      for (const a of tag.and) {
        text += (a.values && a.values.length > 0)
          ? ` かつ ${a.key} ∈ {${a.values.join(', ')}}`
          : ` かつ ${a.key} (存在)`
      }
    }
    if (tag.exclude) {
      const excludes = Array.isArray(tag.exclude) ? tag.exclude : [tag.exclude]
      for (const ex of excludes) {
        if (Array.isArray(ex.values) && ex.values.length > 0) {
          text += `（${ex.key}が ${ex.values.join(' / ')} 以外）`
        }
      }
    }
    if (tag.require && tag.require.key) {
      text += tag.require.absent ? `（${tag.require.key}なし）` : `（${tag.require.key}あり）`
    }
    return text
  }).join(joiner)
}

// ---------- ヘルパー ----------

/**
 * Overpass QLのキーをエスケープ
 * キーは通常 alphanum + : + _ のみだが、安全のため特殊文字をエスケープ
 */
function escapeStr(str) {
  return String(str).replace(/\\/g, '\\\\').replace(/"/g, '\\"')
}

/**
 * 正規表現内で特殊な文字をエスケープ
 */
function escapeRegex(str) {
  return String(str).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * 値を適切に引用符で囲む（特殊文字を含む場合のみ）
 * (#54) cuisineフィルタ値のエスケープにも再利用されるためexport
 */
export function quoteValue(str) {
  const s = String(str)
  // 特殊文字を含む場合はダブルクォートで囲む
  if (/[",\\\s[\](){}]/.test(s)) {
    return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`
  }
  return s
}
