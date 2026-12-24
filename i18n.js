/* =========================================================
   브레터 (Bletter) — 0원 4개국어 i18n (한국어 · English · 中文 · 日本語)
   - 외부 유료 번역 API 없이 자체 사전(DICT)으로 전 페이지 공통 UI를 즉시 번역
   - 캠페인 제목·제공내역 등 동적 한국어 원문은 상단 1줄 안내 바에서
     Google Translate 무료 링크(translate.google.com/translate?sl=ko&tl=…)로 새 탭 열기
   - 저장: localStorage "bletter_lang" · URL: ?lang=en|zh|ja|ko
   - DOM 텍스트 노드 + placeholder/aria-label/title/alt 속성을 번역하고
     MutationObserver로 동적 렌더링(카드·칩·모달)도 자동 반영
   ========================================================= */
(function () {
  "use strict";

  var STORE_KEY = "bletter_lang";
  var LANGS = {
    ko: { label: "한국어", html: "ko", tl: "ko", hl: "ko", aria: "언어 선택" },
    en: { label: "English", html: "en", tl: "en", hl: "en", aria: "Select language" },
    zh: { label: "中文", html: "zh-Hans", tl: "zh-CN", hl: "zh-CN", aria: "选择语言" },
    ja: { label: "日本語", html: "ja", tl: "ja", hl: "ja", aria: "言語を選択" }
  };
  var ORDER = ["ko", "en", "zh", "ja"];
  var current = "ko";

  /* ---------------------------------------------------------- 사전 (ko → en / zh / ja) */
  var ROWS = [
    /* ── 브랜드·공통 ─────────────────────────────────────────── */
    ["브레터", "Bletter", "Bletter", "Bletter"],
    ["Bletter", "Bletter", "Bletter", "Bletter"],

    /* ── 헤더 · 메뉴 ─────────────────────────────────────────── */
    ["협업", "Campaigns", "合作", "コラボ"],
    ["라운지", "Lounge", "交流区", "ラウンジ"],
    ["로그인", "Log in", "登录", "ログイン"],
    ["회원가입", "Sign up", "注册", "新規登録"],
    ["로그아웃", "Log out", "退出登录", "ログアウト"],
    ["본문 바로가기", "Skip to content", "跳到正文", "本文へスキップ"],
    ["브레터 홈", "Bletter home", "Bletter 首页", "Bletter ホーム"],
    ["상단 메뉴", "Main menu", "顶部菜单", "トップメニュー"],
    ["브랜드·카테고리·키워드로 검색", "Search brands, categories, keywords", "搜索品牌·分类·关键词", "ブランド・カテゴリー・キーワードで検索"],
    ["협업 캠페인 키워드 검색", "Search collaboration campaigns", "搜索合作活动关键词", "コラボキャンペーンを検索"],
    ["필터 열기", "Open filters", "打开筛选", "フィルターを開く"],
    ["필터 닫기", "Close filters", "关闭筛选", "フィルターを閉じる"],
    ["필터 바", "Filter bar", "筛选栏", "フィルターバー"],
    ["채널 필터", "Channel filter", "渠道筛选", "チャンネルフィルター"],
    ["카테고리 필터", "Category filter", "分类筛选", "カテゴリーフィルター"],
    ["유형 필터", "Type filter", "类型筛选", "タイプフィルター"],
    ["지역 필터", "Region filter", "地区筛选", "地域フィルター"],
    ["사이트 필터", "Site filter", "站点筛选", "サイトフィルター"],
    ["페이지 목차", "Page contents", "页面目录", "ページ目次"],
    ["약관 및 바로가기", "Legal & links", "条款及快捷链接", "規約・リンク"],
    ["맨 위로", "Back to top", "回到顶部", "ページの先頭へ"],
    ["앱 설치", "Install app", "安装应用", "アプリをインストール"],
    ["브레터 앱 설치", "Install the Bletter app", "安装 Bletter 应用", "Bletter アプリをインストール"],
    ["앱 설치 버튼 숨기기", "Hide install button", "隐藏安装按钮", "インストールボタンを隠す"],

    /* ── 필터 · 정렬 ─────────────────────────────────────────── */
    ["카테고리", "Category", "分类", "カテゴリー"],
    ["유형", "Type", "类型", "タイプ"],
    ["지역", "Region", "地区", "地域"],
    ["사이트", "Site", "站点", "サイト"],
    ["초기화", "Reset", "重置", "リセット"],
    ["검색", "Search", "搜索", "検索"],
    ["AD · 광고 영역", "AD · Ad space", "AD · 广告位", "AD · 広告枠"],
    ["브랜드 광고·등록", "Brand ads & listing", "品牌广告·入驻", "ブランド広告・掲載"],
    ["이 자리에 브랜드 캠페인을 올려 보세요", "Put your brand campaign right here", "在这里投放您的品牌活动", "この枠にブランドキャンペーンを掲載しませんか"],
    ["협업을 찾는 크리에이터에게 상단 추천 슬롯·직접 등록으로 바로 도달하세요.", "Reach creators looking for collabs right away with a featured slot or direct listing.", "通过顶部推荐位·直接入驻，直达正在寻找合作的创作者。", "コラボを探すクリエイターに、上部のおすすめ枠・直接掲載ですぐリーチ。"],
    ["비즈니스 페이지 보기 →", "View business page →", "查看商务页面 →", "ビジネスページを見る →"],
    ["브랜드 광고·등록 — 이 자리에 브랜드 캠페인을 올려 보세요 — 비즈니스 페이지 보기", "Brand ads & listing — Put your brand campaign right here — View business page", "品牌广告·入驻 — 在这里投放您的品牌活动 — 查看商务页面", "ブランド広告・掲載 — この枠にブランドキャンペーンを掲載しませんか — ビジネスページを見る"],
    ["운영: 아르스 · 예나", "Operated by Ars · Yena", "运营：Ars · Yena", "運営：アルス・イェナ"],
    ["국내 크리에이터·인플루언서 협업·협찬 캠페인과 샤오홍슈·글로벌 협업 캠페인을 한곳에서 모아 검색할 수 있는 무료 레터입니다.", "A free letter that collects Korean creator/influencer collaboration campaigns and Xiaohongshu/global campaigns in one place to search.", "一站式汇集韩国创作者·网红合作·赞助活动与小红书·全球合作活动的免费信函。", "韓国のクリエイター・インフルエンサーのコラボ・キャンペーンと小红书・グローバルキャンペーンを一か所に集めて検索できる無料レターです。"],
    ["전체", "All", "全部", "すべて"],
    ["정렬 기준", "Sort by", "排序方式", "並び順"],
    ["수익 높은순", "Highest pay", "报酬从高到低", "報酬が高い順"],
    ["마감임박순", "Ending soon", "即将截止", "締切が近い順"],
    ["인기순", "Popular", "人气", "人気順"],
    ["최신순", "Newest", "最新", "新着順"],
    ["경쟁률 낮은순", "Lowest competition", "竞争率最低", "競争率が低い順"],
    ["적용된 필터", "Active filters", "已应用的筛选", "適用中のフィルター"],
    ["필터 제거", "Remove filter", "移除筛选", "フィルターを解除"],
    ["광고 영역", "Ad space", "广告位", "広告枠"],

    /* ── 채널 ─────────────────────────────────────────────── */
    ["인스타 피드", "Instagram Feed", "Instagram 帖子", "Instagram フィード"],
    ["인스타 릴스", "Instagram Reels", "Instagram Reels", "Instagram リール"],
    ["네이버 클립", "Naver Clip", "Naver Clip", "Naver クリップ"],
    ["틱톡", "TikTok", "TikTok", "TikTok"],
    ["샤오홍슈", "Xiaohongshu", "小红书", "小红书"],
    ["블로그", "Blog", "博客", "ブログ"],
    ["유튜브", "YouTube", "YouTube", "YouTube"],
    ["인스타그램 피드(게시물) 업로드 캠페인", "Instagram feed (post) upload campaign", "Instagram 帖子发布活动", "Instagram フィード（投稿）アップキャンペーン"],
    ["인스타그램 릴스 업로드 캠페인", "Instagram Reels upload campaign", "Instagram Reels 发布活动", "Instagram リールアップキャンペーン"],
    ["네이버 클립 업로드 캠페인", "Naver Clip upload campaign", "Naver Clip 发布活动", "Naver クリップアップキャンペーン"],
    ["틱톡 업로드 캠페인", "TikTok upload campaign", "TikTok 发布活动", "TikTok アップキャンペーン"],
    ["샤오홍슈(小红书) 업로드 캠페인", "Xiaohongshu upload campaign", "小红书发布活动", "小红书アップキャンペーン"],
    ["네이버 블로그·티스토리 등 블로그 업로드 캠페인", "Naver Blog / Tistory etc. blog upload campaign", "Naver 博客·Tistory 等博客发布活动", "Naver ブログ・Tistory などブログアップキャンペーン"],
    ["유튜브 영상·쇼츠 업로드 캠페인", "YouTube video / Shorts upload campaign", "YouTube 视频·Shorts 发布活动", "YouTube 動画・ショートアップキャンペーン"],

    /* ── 카테고리 · 유형 · 지역 ─────────────────────────────── */
    ["뷰티", "Beauty", "美妆", "ビューティー"],
    ["패션", "Fashion", "时尚", "ファッション"],
    ["맛집·카페", "Food & Cafés", "美食·咖啡厅", "グルメ・カフェ"],
    ["헤어·뷰티샵", "Hair & Beauty Salon", "美发·美容店", "ヘア・ビューティーサロン"],
    ["숙박·여행", "Stay & Travel", "住宿·旅行", "宿泊・旅行"],
    ["건강·운동", "Health & Fitness", "健康·运动", "健康・運動"],
    ["라이프·가전", "Living & Appliances", "生活·家电", "ライフ・家電"],
    ["기타", "Other", "其他", "その他"],
    ["방문형", "Visit", "到店型", "来店型"],
    ["배송형", "Delivery", "配送型", "配送型"],
    ["기자단", "Reporter", "记者团", "記者団"],
    ["구매평", "Review", "购买评价", "購入レビュー"],
    ["서울", "Seoul", "首尔", "ソウル"],
    ["경기", "Gyeonggi", "京畿", "京畿"],
    ["인천", "Incheon", "仁川", "仁川"],
    ["부산", "Busan", "釜山", "釜山"],
    ["대구", "Daegu", "大邱", "大邱"],
    ["대전", "Daejeon", "大田", "大田"],
    ["광주", "Gwangju", "光州", "光州"],
    ["울산", "Ulsan", "蔚山", "蔚山"],
    ["세종", "Sejong", "世宗", "世宗"],
    ["강원", "Gangwon", "江原", "江原"],
    ["충북", "Chungbuk", "忠北", "忠北"],
    ["충남", "Chungnam", "忠南", "忠南"],
    ["전북", "Jeonbuk", "全北", "全北"],
    ["전남", "Jeonnam", "全南", "全南"],
    ["경북", "Gyeongbuk", "庆北", "慶北"],
    ["경남", "Gyeongnam", "庆南", "慶南"],
    ["제주", "Jeju", "济州", "済州"],
    ["재택", "Remote", "居家", "在宅"],
    ["전국", "Nationwide", "全国", "全国"],
    ["해외", "Overseas", "海外", "海外"],

    /* ── 카드 · 결과 ─────────────────────────────────────────── */
    ["캠페인", "Campaigns", "活动", "キャンペーン"],
    ["페이백", "Payback", "返现", "ペイバック"],
    ["수익 확정", "Paid", "确定报酬", "報酬確定"],
    ["오늘 마감", "Ends today", "今日截止", "本日締切"],
    ["상시", "Always open", "长期招募", "常時募集"],
    ["지원하기", "Apply", "申请", "応募する"],
    ["제공형", "Product only", "提供型", "提供型"],
    ["제안 가능", "Negotiable", "可商议", "提案可"],
    ["결제 후 리뷰(페이백·구매형·구매평) 캠페인", "Post-purchase review (payback) campaign", "购买后评价（返现）活动", "購入後レビュー（ペイバック）キャンペーン"],
    ["모집", "Recruit", "招募", "募集"],
    ["신청", "Applied", "申请", "応募"],
    ["캠페인을 불러오는 중…", "Loading campaigns…", "正在加载活动…", "キャンペーンを読み込み中…"],
    ["조건에 맞는 협업 캠페인이 없어요", "No campaigns match your filters", "没有符合条件的合作活动", "条件に合うコラボキャンペーンがありません"],
    ["검색어를 바꾸거나 필터를 줄여서 다시 찾아보세요.", "Try another keyword or remove some filters.", "请更换关键词或减少筛选条件后再试。", "キーワードを変えるか、フィルターを減らして探してみてください。"],
    ["필터 초기화", "Reset filters", "重置筛选", "フィルターをリセット"],
    ["전체 캠페인 보기", "View all campaigns", "查看全部活动", "すべてのキャンペーンを見る"],
    ["더 보기", "Load more", "查看更多", "もっと見る"],
    ["데이터를 불러오지 못했습니다. 잠시 후 다시 시도해 주세요.", "Couldn't load the data. Please try again shortly.", "数据加载失败，请稍后再试。", "データを読み込めませんでした。しばらくしてから再度お試しください。"],
    ["캠페인 데이터를 불러오지 못했어요", "Couldn't load campaign data", "无法加载活动数据", "キャンペーンデータを読み込めませんでした"],
    ["네트워크 상태를 확인한 뒤 새로고침해 주세요.", "Check your connection and refresh.", "请检查网络后刷新页面。", "ネットワークを確認して再読み込みしてください。"],
    ["데이터 기준:", "Data as of:", "数据基准:", "データ基準:"],
    ["· 하루 4회 자동 갱신", "· Auto-updated 4× daily", "· 每日自动更新 4 次", "· 1日4回自動更新"],
    ["이 사이트는 협업 캠페인을 검색하기 위해 JavaScript를 사용합니다. 브라우저에서 JavaScript를 허용해 주세요.", "This site uses JavaScript to search collaboration campaigns. Please allow JavaScript in your browser.", "本网站使用 JavaScript 搜索合作活动，请在浏览器中允许 JavaScript。", "当サイトはコラボキャンペーンを検索するために JavaScript を使用しています。ブラウザで JavaScript を許可してください。"],

    /* ── 푸터 ─────────────────────────────────────────────── */
    ["데이터 기준: –", "Data as of: –", "数据基准: –", "データ基準: –"],
    ["정렬", "Sort", "排序", "並び替え"],
    ["게시판 분류", "Board categories", "板块分类", "掲示板の分類"],
    ["게시판 필터", "Board filters", "板块筛选", "掲示板のフィルター"],
    ["안내", "Notes", "说明", "ご案内"],
    ["공개된 캠페인 정보를 신선하게 모아 안내하며, 변동될 수 있습니다.", "Freshly collected public campaign info; details may change.", "汇总最新公开的活动信息，内容可能会有变动。", "公開キャンペーン情報を新鮮に集めてお届けしています。内容は変わる場合があります。"],
    ["신청 전 마감일·제공내역·미션은 원본 사이트에서 꼭 확인하세요.", "Before applying, check the deadline, offer, and mission on the original site.", "申请前请在原始网站确认截止日期·提供内容·任务要求。", "応募前に締切・提供内容・ミッションを元のサイトで必ず確認してください。"],
    ["본 사이트는 원본 글을 복제하지 않고 제목·요약·원본 링크만 안내합니다.", "We don't copy original posts — only titles, summaries, and links to the source.", "本网站不复制原文，仅提供标题·摘要·原文链接。", "当サイトは元の投稿を複製せず、タイトル・要約・元リンクのみをご案内します。"],
    ["문의·제휴", "Contact & Partnerships", "咨询·合作", "お問い合わせ・提携"],
    ["광고·제휴 문의는 사이트 운영자에게 연락해 주세요.", "For ads and partnerships, please contact the site operator.", "广告·合作咨询请联系网站运营者。", "広告・提携のお問い合わせは運営者までご連絡ください。"],
    ["광고·제휴·문의:", "Ads · Partnerships · Inquiries:", "广告·合作·咨询:", "広告・提携・お問い合わせ:"],
    ["크리에이터를 위한 협업·콜라보 레터입니다. 국내 협업·협찬 사이트와 샤오홍슈·글로벌 협업 캠페인을 한곳에서 찾아보고, 신청·선정·진행은 원본 사이트에서 이루어집니다.", "A collab & campaign letter for creators. Find Korean and global (Xiaohongshu) collaboration campaigns in one place — applying and running them happens on the original sites.", "为创作者准备的合作·联名信函。一站式查找韩国与全球（小红书）合作活动，申请·入选·进行均在原始网站完成。", "クリエイターのためのコラボ・キャンペーンレター。韓国・グローバル（小红书）のコラボキャンペーンを一か所で探せます。応募・選定・進行は元のサイトで行われます。"],
    ["가이드", "Guide", "指南", "ガイド"],
    ["이용약관", "Terms", "使用条款", "利用規約"],
    ["개인정보처리방침", "Privacy Policy", "隐私政策", "プライバシーポリシー"],
    ["비즈니스", "For Brands", "商务合作", "ビジネス"],
    ["캠페인 목록", "Campaigns", "活动列表", "キャンペーン一覧"],
    ["문의", "Contact", "咨询", "お問い合わせ"],
    ["가격·인원·마감 등 캠페인 정보의 최종 기준은 원본 사이트입니다.", "The original site is the final source for prices, headcount, deadlines and other campaign details.", "价格·人数·截止日期等活动信息以原始网站为准。", "価格・人数・締切などキャンペーン情報の最終基準は元のサイトです。"],
    ["© 2026 브레터 (Bletter) · 운영: 아르스 · 예나", "© 2026 Bletter · Operated by Ars · Yena", "© 2026 Bletter · 运营：Ars · Yena", "© 2026 Bletter · 運営：アルス・イェナ"],
    ["© 2026 브레터 · All rights reserved.", "© 2026 Bletter · All rights reserved.", "© 2026 Bletter · 版权所有。", "© 2026 Bletter · All rights reserved."],
    ["← 홈으로 돌아가기", "← Back to home", "← 返回首页", "← ホームに戻る"],

    /* ── 라운지 (정적 UI) ─────────────────────────────────── */
    ["오늘의 레터 열기", "Open today's letter", "打开今日信件", "今日のレターを開く"],
    ["오늘의 레터 열기 · 동행·촬영 · 교환·쉐어 · 라운지 톡 · 브레터 포인트", "Open today's letter · Meet up & shoot · Swap & share · Lounge talk · Bletter Points", "打开今日信件 · 同行·拍摄 · 交换·分享 · 交流区聊天 · Bletter 积分", "今日のレターを開く · 同行・撮影 · 交換・シェア · ラウンジトーク · Bletter ポイント"],
    ["매일 봉투 하나를 열어 브레터 포인트(P)를 모으고, 동행·촬영부터 교환·쉐어, 라운지 톡까지 — 크리에이터끼리 서로 손을 빌려 주는 공간입니다.", "Open one envelope a day to collect Bletter Points (P) — a space where creators help each other out, from meetups and shoots to swaps, shares, and lounge talk.", "每天拆一封信件收集 Bletter 积分（P），从同行·拍摄到交换·分享、交流区聊天——创作者互相帮忙的空间。", "毎日ひとつの封筒を開けてBletterポイント（P）を集め、同行・撮影から交換・シェア、ラウンジトークまで——クリエイター同士が助け合う場所です。"],
    ["글쓰기", "Write a post", "发帖", "投稿する"],
    ["1:1 채팅", "1:1 Chat", "1:1 聊天", "1:1 チャット"],
    ["1:1 채팅 열기", "Open 1:1 chat", "打开 1:1 聊天", "1:1 チャットを開く"],
    ["새 메시지 알림 받기", "Get new message alerts", "接收新消息提醒", "新着メッセージ通知を受け取る"],
    ["로그인하면 포인트가 쌓이고 글을 올릴 수 있어요.", "Log in to earn points and write posts.", "登录后即可累积积分并发布帖子。", "ログインするとポイントが貯まり、投稿できます。"],
    ["하루 1회 봉투 · 7일 보너스", "One envelope a day · 7-day bonus", "每日1封信 · 7天奖励", "1日1通の封筒・7日ボーナス"],
    ["라운지 게시판", "Lounge Board", "交流区板块", "ラウンジ掲示板"],
    ["동행·촬영 · 교환·쉐어 · 라운지 톡", "Meet & shoot · Swap & share · Lounge talk", "同行·拍摄 · 交换·分享 · 交流区聊天", "同行・撮影・交換・シェア・ラウンジトーク"],
    ["브레터 포인트 (P)", "Bletter Points (P)", "Bletter 积分（P）", "Bletter ポイント（P）"],
    ["브레터 포인트", "Bletter Points", "Bletter 积分", "Bletter ポイント"],
    ["모으는 법 · 쓰는 법", "How to earn · How to use", "赚取方法 · 使用方法", "貯め方・使い方"],
    ["모으는 법", "How to earn", "赚取方法", "貯め方"],
    ["쓰는 법", "How to use", "使用方法", "使い方"],
    ["리워드샵", "Reward Shop", "兑换商店", "リワードショップ"],
    ["준비 중 · 브랜드 입점 문의", "Coming soon · Brand partnership", "筹备中 · 品牌入驻咨询", "準備中・ブランド入駐のお問い合わせ"],
    ["준비 중", "Coming soon", "筹备中", "準備中"],
    ["하루 1회 · 자정 기준", "Once a day · resets at midnight", "每日1次 · 以零点为准", "1日1回・0時基準"],
    ["오늘의 레터 봉투 열기", "Open today's letter envelope", "打开今日信件信封", "今日のレターの封筒を開く"],
    ["오늘의 레터를 열어 보세요", "Open today's letter", "打开今日信件吧", "今日のレターを開いてみましょう"],
    ["오늘의 레터가 도착했어요", "Today's letter has arrived", "今日信件已送达", "今日のレターが届きました"],
    ["로그인하면 하루 한 번, 10~30P가 들어와요.", "Log in to get 10–30P once a day.", "登录后每天可获得 10~30P。", "ログインすると1日1回、10〜30Pがもらえます。"],
    ["7일 연속 출석 보드", "7-day streak board", "7天连续出勤板", "7日連続出席ボード"],
    ["로그인하면 연속 출석이 쌓여요", "Log in to build your streak", "登录后累积连续出勤", "ログインすると連続出席が貯まります"],
    ["전체 지역", "All regions", "全部地区", "すべての地域"],
    ["서울·성수", "Seoul · Seongsu", "首尔·圣水", "ソウル・聖水"],
    ["서울·강남", "Seoul · Gangnam", "首尔·江南", "ソウル・江南"],
    ["서울·홍대·연남", "Seoul · Hongdae · Yeonnam", "首尔·弘大·延南", "ソウル・弘大・延南"],
    ["서울·명동·을지로", "Seoul · Myeongdong · Euljiro", "首尔·明洞·乙支路", "ソウル・明洞・乙支路"],
    ["서울·기타", "Seoul · Other", "首尔·其他", "ソウル・その他"],
    ["인천·경기", "Incheon · Gyeonggi", "仁川·京畿", "仁川・京畿"],
    ["부산·영남", "Busan · Yeongnam", "釜山·岭南", "釜山・嶺南"],
    ["대구·충청·호남·제주", "Daegu · Chungcheong · Honam · Jeju", "大邱·忠清·湖南·济州", "大邱・忠清・湖南・済州"],
    ["기타·온라인", "Other · Online", "其他·线上", "その他・オンライン"],
    ["날짜 빠른순", "Soonest date", "日期最早", "日付が近い順"],
    ["포인트 높은순", "Most points", "积分最高", "ポイントが高い順"],
    ["포인트 지급만", "Point reward only", "仅看积分奖励", "ポイント付与のみ"],
    ["새로고침", "Refresh", "刷新", "更新"],
    ["동행·촬영", "Meet & Shoot", "同行·拍摄", "同行・撮影"],
    ["교환·쉐어", "Swap & Share", "交换·分享", "交換・シェア"],
    ["라운지 톡", "Lounge Talk", "交流区聊天", "ラウンジトーク"],
    ["라운지 톡 · 일상", "Lounge Talk · Daily", "交流区聊天 · 日常", "ラウンジトーク・日常"],
    ["라운지 톡 · 자유", "Lounge Talk · Free", "交流区聊天 · 自由", "ラウンジトーク・自由"],
    ["일상", "Daily", "日常", "日常"],
    ["자유", "Free", "自由", "自由"],
    ["아직 등록된 글이 없어요. 첫 번째 글을 남겨 보세요!", "No posts yet. Be the first to write one!", "还没有帖子，来写下第一篇吧！", "まだ投稿がありません。最初の投稿を書いてみましょう！"],
    ["로그인 후 글쓰기 버튼을 눌러 글을 올려 보세요.", "Log in and press Write to add a post.", "登录后点击发帖按钮发布帖子吧。", "ログインして投稿ボタンから投稿してみましょう。"],
    ["이 조건에 맞는 글이 없어요. 필터를 바꿔 보세요.", "No posts match these filters. Try changing them.", "没有符合该条件的帖子，请更换筛选。", "この条件に合う投稿がありません。フィルターを変えてみてください。"],
    ["이 분류에는 아직 글이 없어요. 첫 번째 글을 남겨 보세요!", "No posts in this category yet. Be the first!", "该分类还没有帖子，来写第一篇吧！", "この分類にはまだ投稿がありません。最初の投稿を書いてみましょう！"],
    ["게시판을 불러오지 못했어요.", "Couldn't load the board.", "无法加载板块。", "掲示板を読み込めませんでした。"],
    ["교환은 당사자 간 책임임을 확인합니다.", "Swaps are the responsibility of the parties involved.", "交换由当事人自行负责。", "交換は当事者間の自己責任であることを確認します。"],
    ["교환·쉐어 — 교환은 당사자 간 책임임을 확인합니다.", "Swap & Share — swaps are the responsibility of the parties involved.", "交换·分享 — 交换由当事人自行负责。", "交換・シェア — 交換は当事者間の自己責任であることを確認します。"],
    ["동행·촬영 보상", "Meet & shoot reward", "同行·拍摄奖励", "同行・撮影報酬"],
    ["가입 웰컴", "Welcome bonus", "注册欢迎礼", "入会ウェルカム"],
    ["친구 초대", "Invite friends", "邀请好友", "友達招待"],
    ["마감·과장 광고 캠페인 제보", "Report closed or misleading campaigns", "举报已截止·夸大广告活动", "締切・誇大広告のキャンペーン報告"],
    ["동행·촬영 보상 걸기", "Offer a meet & shoot reward", "设置同行·拍摄奖励", "同行・撮影報酬をかける"],
    ["교환·쉐어 글 작성", "Write a swap & share post", "发布交换·分享帖子", "交換・シェア投稿を書く"],
    ["라운지 톡 글 작성", "Write a lounge talk post", "发布交流区聊天帖子", "ラウンジトーク投稿を書く"],
    ["글 끌어올리기", "Bump post", "置顶帖子", "投稿を上げる"],
    ["내 포인트 내역 보기", "View my points history", "查看我的积分明细", "ポイント履歴を見る"],
    ["리워드샵 · 브랜드 입점 문의", "Reward Shop · Brand partnership inquiries", "兑换商店 · 品牌入驻咨询", "リワードショップ・ブランド入駐のお問い合わせ"],
    ["리워드샵 입점·제휴 문의", "Reward Shop partnership", "兑换商店入驻·合作咨询", "リワードショップ入駐・提携のお問い合わせ"],
    ["무료 품앗이", "Free favor swap", "免费互助", "無料の助け合い"],
    ["1:1 교환", "1:1 swap", "1:1 交换", "1:1 交換"],
    ["마감", "Closed", "已结束", "締切"],
    ["마감됨", "Closed", "已结束", "締切済み"],
    ["크리에이터", "Creator", "创作者", "クリエイター"],
    ["날짜", "Date", "日期", "日付"],
    ["시간", "Time", "时间", "時間"],
    ["장소", "Place", "地点", "場所"],
    ["요청", "Request", "请求", "依頼"],
    ["상세 장소", "Detailed place", "详细地点", "詳しい場所"],
    ["요청 내용 · 소요 시간", "Request · duration", "请求内容 · 所需时间", "依頼内容・所要時間"],
    ["동행·촬영 정보", "Meet & shoot info", "同行·拍摄信息", "同行・撮影情報"],
    ["교환·쉐어 확인", "Swap & share check", "交换·分享确认", "交換・シェア確認"],
    ["포인트 지급", "Point reward", "积分奖励", "ポイント付与"],
    ["보상 방식", "Reward type", "奖励方式", "報酬方式"],

    /* ── 라운지 (모달·동적 UI) ─────────────────────────────── */
    ["라운지에 글쓰기", "Write in the lounge", "在交流区发帖", "ラウンジに投稿する"],
    ["등록하기", "Publish", "发布", "投稿する"],
    ["등록 중…", "Posting…", "发布中…", "投稿中…"],
    ["취소", "Cancel", "取消", "キャンセル"],
    ["닫기", "Close", "关闭", "閉じる"],
    ["삭제", "Delete", "删除", "削除"],
    ["신고", "Report", "举报", "通報"],
    ["끌어올리기", "Bump", "置顶", "上げる"],
    ["마감하기", "Close post", "结束帖子", "掲載を終了"],
    ["신고 보내기", "Send report", "发送举报", "通報を送信"],
    ["신고 사유", "Reason for report", "举报原因", "通報理由"],
    ["내가 쓴 글", "My post", "我发布的帖子", "自分の投稿"],
    ["연락 방법", "Contact method", "联系方式", "連絡方法"],
    ["브레터 1:1 채팅", "Bletter 1:1 Chat", "Bletter 1:1 聊天", "Bletter 1:1 チャット"],
    ["💬 1:1 채팅하기", "💬 1:1 Chat", "💬 1:1 聊天", "💬 1:1 チャットする"],
    ["제목", "Title", "标题", "タイトル"],
    ["본문", "Body", "正文", "本文"],
    ["사진 첨부", "Attach photos", "添加照片", "写真を添付"],
    ["사진 추가", "Add photos", "添加照片", "写真を追加"],
    ["제품 상태", "Item condition", "产品状态", "商品の状態"],
    ["유지 기간 종료일", "Keep-until date", "持有期限结束日", "保持期限終了日"],
    ["확인 메모", "Note", "确认备注", "確認メモ"],
    ["선택해 주세요", "Please select", "请选择", "選択してください"],
    ["지역을 선택해 주세요", "Please select a region", "请选择地区", "地域を選択してください"],
    ["미개봉", "Sealed", "未开封", "未開封"],
    ["미사용", "Unused", "未使用", "未使用"],
    ["사용감 적음", "Lightly used", "使用痕迹少", "使用感少なめ"],
    ["사용감 있음", "Used", "有使用痕迹", "使用感あり"],
    ["추천 지역", "Suggested regions", "推荐地区", "おすすめ地域"],
    ["로그인하고 오늘의 레터 열기", "Log in and open today's letter", "登录并打开今日信件", "ログインして今日のレターを開く"],
    ["오늘의 레터를 열었어요 ✓", "Today's letter opened ✓", "今日信件已打开 ✓", "今日のレターを開きました ✓"],
    ["오늘의 레터를 열었어요", "You opened today's letter", "你已打开今日信件", "今日のレターを開きました"],
    ["내일 자정이 지나면 새 봉투가 도착해요.", "A new envelope arrives after midnight tomorrow.", "明天零点过后会有新信封送达。", "明日の0時を過ぎると新しい封筒が届きます。"],
    ["봉투를 누르면 오늘의 레터가 열려요. 10~30P가 들어와요.", "Tap the envelope to open today's letter. 10–30P arrives.", "点击信封即可打开今日信件，获得 10~30P。", "封筒を押すと今日のレターが開きます。10〜30Pがもらえます。"],
    ["로그인됐어요. 오늘의 레터를 열어 보세요.", "You're logged in. Open today's letter.", "已登录，快去打开今日信件吧。", "ログインしました。今日のレターを開いてみましょう。"],
    ["아직 연속 출석 0일", "Streak: 0 days", "连续出勤 0 天", "連続出席 0日"],
    ["계정 정보를 준비하고 있어요. 잠시 후 다시 확인해 주세요.", "Preparing your account info. Please check again shortly.", "正在准备账户信息，请稍后再查看。", "アカウント情報を準備しています。しばらくしてから再度ご確認ください。"],

    /* ── 계정 · 로그인 모달 ─────────────────────────────────── */
    ["브레터 시작하기", "Get started with Bletter", "开始使用 Bletter", "Bletter を始める"],
    ["이메일", "Email", "邮箱", "メール"],
    ["비밀번호", "Password", "密码", "パスワード"],
    ["닉네임", "Nickname", "昵称", "ニックネーム"],
    ["또는 이메일로", "or with email", "或使用邮箱", "またはメールで"],
    ["Google로 계속하기", "Continue with Google", "使用 Google 继续", "Google で続ける"],
    ["카카오로 계속하기", "Continue with Kakao", "使用 Kakao 继续", "Kakao で続ける"],
    ["내 초대 코드", "My invite code", "我的邀请码", "招待コード"],
    ["내 소셜 채널", "My social channels", "我的社交渠道", "マイSNSチャンネル"],
    ["비공개", "Private", "私密", "非公開"],
    ["연속 출석", "Streak", "连续出勤", "連続出席"],
    ["포인트 내역", "Points history", "积分明细", "ポイント履歴"],
    ["닉네임 변경", "Change nickname", "修改昵称", "ニックネーム変更"],
    ["변경", "Change", "修改", "変更"],
    ["저장", "Save", "保存", "保存"],
    ["복사", "Copy", "复制", "コピー"],
    ["불러오는 중…", "Loading…", "加载中…", "読み込み中…"],
    ["아직 포인트 내역이 없어요.", "No points history yet.", "还没有积分明细。", "ポイント履歴はまだありません。"],
    ["가입 웰컴 포인트", "Welcome bonus", "注册欢迎积分", "入会ウェルカムポイント"],
    ["친구 초대 보상", "Friend referral reward", "好友邀请奖励", "友達招待報酬"],
    ["초대 코드 보상", "Invite code reward", "邀请码奖励", "招待コード報酬"],
    ["연속 출석 보너스", "Streak bonus", "连续出勤奖励", "連続出席ボーナス"],
    ["제보 보상", "Report reward", "举报奖励", "通報報酬"],
    ["협업 팁 공유", "Collab tip shared", "分享合作技巧", "コラボのコツ共有"],
    ["운영자 지급", "Admin grant", "运营者发放", "運営者付与"],
    ["운영자 조정", "Admin adjustment", "运营者调整", "運営者調整"],
    ["라운지 글 작성 수수료", "Lounge post fee", "交流区发帖手续费", "ラウンジ投稿手数料"],
    ["보상 에스크로", "Reward escrow", "奖励托管", "報酬エスクロー"],
    ["보상 반환", "Reward refund", "奖励返还", "報酬返還"],
    ["보상 지급", "Reward paid", "奖励发放", "報酬支払い"],
    ["인기 캠페인 선공개", "Early access to popular campaigns", "热门活动抢先看", "人気キャンペーン先行公開"],
    ["무료 가입하고 계속 지원해 보세요! 찜한 캠페인·지원 내역·마감 알림까지 자동 저장되고, 가입하면 1,000P를 드려요. 친구 초대 코드를 입력하면 나도 친구도 1,000P씩 받아요.", "Sign up free and keep applying! Your saved campaigns, application history, and deadline alerts are stored automatically — and you get 1,000P when you join. Enter a friend's invite code and you both get 1,000P.", "免费注册后继续申请吧！收藏的活动、申请记录和截止提醒都会自动保存，注册即送 1,000P。输入好友邀请码，你和好友都能获得 1,000P。", "無料登録して応募を続けましょう！お気に入り・応募履歴・締切通知が自動保存され、登録で1,000Pプレゼント。友達の招待コードを入力すると、あなたも友達も1,000Pずつもらえます。"],
    ["채팅 닫기", "Close chat", "关闭聊天", "チャットを閉じる"],
    ["메시지를 입력해 주세요", "Type a message", "请输入消息", "メッセージを入力してください"],
    ["보내기", "Send", "发送", "送信"],
    ["첫 메시지를 보내 보세요", "Send the first message", "来发第一条消息吧", "最初のメッセージを送ってみましょう"],
    ["대화 내용은 두 참여자만 볼 수 있어요.", "Only the two participants can see this conversation.", "对话内容仅双方可见。", "会話内容は参加者2人だけが見られます。"],
    ["아직 대화가 없어요", "No conversations yet", "还没有对话", "まだ会話がありません"],
    ["대화 목록을 불러오는 중…", "Loading conversations…", "正在加载对话列表…", "会話リストを読み込み中…"],

    /* ── 1:1 채팅 탭(라운지 | 협업 제안) · 브랜드 협업 제안 받기 ── */
    ["1:1 채팅 분류", "1:1 chat tabs", "1:1 聊天分类", "1:1 チャット分類"],
    ["협업 제안", "Brand proposals", "合作提案", "コラボ提案"],
    ["브랜드 협업 제안", "Brand collaboration proposal", "品牌合作提案", "ブランドコラボ提案"],
    ["아직 받은 브랜드 협업 제안이 없어요", "No brand collaboration proposals yet", "还没有收到品牌合作提案", "まだブランドからのコラボ提案はありません"],
    ["계정 설정에서 '브랜드 협업 제안 받기'를 켜 두면 제안이 여기로 따로 도착해요.", "Turn on 'Receive brand collaboration proposals' in account settings and proposals will arrive here separately.", "在账户设置中开启“接收品牌合作提案”后，提案会单独送到这里。", "アカウント設定で「ブランドコラボ提案を受け取る」をオンにすると、提案はここに別々に届きます。"],
    ["계정 설정에서 켜기", "Turn on in account settings", "在账户设置中开启", "アカウント設定でオンにする"],
    ["브랜드 협업 제안 받기", "Receive brand collaboration proposals", "接收品牌合作提案", "ブランドコラボ提案を受け取る"],
    ["켜 두면 브랜드가 보낸 협업 제안이 1:1 채팅의 '협업 제안' 탭에 따로 도착해요.", "When on, collaboration proposals from brands arrive separately in the 'Brand proposals' tab of 1:1 Chat.", "开启后，品牌发来的合作提案会单独送到 1:1 聊天的“合作提案”标签页。", "オンにすると、ブランドからのコラボ提案が 1:1 チャットの「コラボ提案」タブに別々に届きます。"],
    ["실명·전화번호·이메일은 절대 공개되지 않으며, 제안을 수락했을 때만 1:1 대화방이 열려요.", "Your real name, phone number and email are never shared. A 1:1 chat room opens only when you accept a proposal.", "真实姓名、电话号码和邮箱绝不会公开，只有您接受提案后才会开启 1:1 对话。", "本名・電話番号・メールは一切公開されません。提案を承諾したときだけ 1:1 トークルームが開きます。"],
    ["주력 카테고리", "Main categories", "主要类别", "主なカテゴリー"],
    ["복수 선택 가능", "Multiple allowed", "可多选", "複数選択可"],
    ["활동 가능 지역", "Available regions", "可活动地区", "活動可能地域"],
    ["대표 포트폴리오 링크", "Main portfolio links", "代表作品集链接", "代表ポートフォリオリンク"],
    ["최대 2개 · 선택", "Up to 2 · optional", "最多 2 个 · 选填", "最大2件・任意"],
    ["희망 원고료 구간", "Desired rate range", "期望稿费区间", "希望報酬レンジ"],
    ["선택", "Optional", "选填", "任意"],
    ["선택 안 함", "Not selected", "不选择", "選択しない"],
    ["협의", "Negotiable", "协商", "相談可"],
    ["10만 원 이하", "Up to ₩100,000", "10万韩元以下", "10万ウォン以下"],
    ["10~30만 원", "₩100,000–300,000", "10~30万韩元", "10〜30万ウォン"],
    ["30~50만 원", "₩300,000–500,000", "30~50万韩元", "30〜50万ウォン"],
    ["50만 원 이상", "₩500,000 or more", "50万韩元以上", "50万ウォン以上"],
    ["푸드", "Food", "美食", "フード"],
    ["라이프", "Lifestyle", "生活", "ライフ"],
    ["테크", "Tech", "科技", "テック"],
    ["여행", "Travel", "旅行", "旅行"],
    ["온라인", "Online", "线上", "オンライン"],
    ["라운지·협업 제안 메시지를 여기서 바로 확인해요", "Check your lounge and brand proposal messages here", "在这里查看交流区和合作提案消息", "ラウンジとコラボ提案のメッセージはここで確認できます"],
    ["저장 중…", "Saving…", "保存中…", "保存中…"],
    ["브랜드 협업 제안 받기를 켰어요.", "Brand collaboration proposals are on.", "已开启接收品牌合作提案。", "ブランドコラボ提案の受付をオンにしました。"],
    ["브랜드 협업 제안 받기를 껐어요.", "Brand collaboration proposals are off.", "已关闭接收品牌合作提案。", "ブランドコラボ提案の受付をオフにしました。"],
    ["브랜드 협업 제안 받기를 켰어요. 받은 제안은 1:1 채팅의 '협업 제안' 탭에 도착해요.", "Brand collaboration proposals are on. Proposals will arrive in the 'Brand proposals' tab of 1:1 Chat.", "已开启接收品牌合作提案。收到的提案会送到 1:1 聊天的“合作提案”标签页。", "ブランドコラボ提案の受付をオンにしました。届いた提案は 1:1 チャットの「コラボ提案」タブに届きます。"],
    ["포트폴리오 링크는 https://로 시작하는 주소를 입력해 주세요.", "Portfolio links must start with https://", "作品集链接请输入以 https:// 开头的地址。", "ポートフォリオリンクは https:// で始まるアドレスを入力してください。"],
    ["브랜드 협업 제안 설정을 저장하지 못했어요. 잠시 후 다시 시도해 주세요.", "Couldn't save your brand proposal settings. Please try again shortly.", "未能保存品牌合作提案设置，请稍后再试。", "ブランドコラボ提案の設定を保存できませんでした。しばらくしてから再度お試しください。"],
    ["브랜드 협업 제안 설정을 불러오지 못했어요. 잠시 후 다시 시도해 주세요.", "Couldn't load your brand proposal settings. Please try again shortly.", "未能加载品牌合作提案设置，请稍后再试。", "ブランドコラボ提案の設定を読み込めませんでした。しばらくしてから再度お試しください。"],
    ["브랜드 협업 제안 설정을 저장했어요.", "Brand proposal settings saved.", "品牌合作提案设置已保存。", "ブランドコラボ提案の設定を保存しました。"],

    /* ── 비밀번호 찾기 · 변경 ─────────────────────────────── */
    ["비밀번호를 잊으셨나요?", "Forgot your password?", "忘记密码？", "パスワードをお忘れですか？"],
    ["비밀번호 찾기", "Reset password", "找回密码", "パスワード再設定"],
    ["가입한 이메일을 입력하면 비밀번호를 새로 설정할 수 있는 링크를 보내 드려요.", "Enter your sign-up email and we'll send you a link to set a new password.", "输入注册邮箱，我们会发送设置新密码的链接。", "登録メールアドレスを入力すると、新しいパスワードを設定するリンクをお送りします。"],
    ["재설정 메일 보내기", "Send reset email", "发送重置邮件", "リセットメールを送信"],
    ["보내는 중…", "Sending…", "发送中…", "送信中…"],
    ["로그인으로 돌아가기", "Back to login", "返回登录", "ログインに戻る"],
    ["로그인 이메일", "Login email", "登录邮箱", "ログイン用メール"],
    ["비밀번호 변경", "Change password", "修改密码", "パスワード変更"],
    ["새 비밀번호 설정", "Set a new password", "设置新密码", "新しいパスワードを設定"],
    ["새 비밀번호", "New password", "新密码", "新しいパスワード"],
    ["6자 이상", "6+ characters", "6位以上", "6文字以上"],
    ["새 비밀번호 확인", "Confirm new password", "确认新密码", "新しいパスワード（確認）"],
    ["새 비밀번호를 입력하면 다음 로그인부터 새 비밀번호를 사용해요.", "Enter a new password to use from your next login.", "输入新密码后，下次登录起将使用新密码。", "新しいパスワードを入力すると、次回のログインから新しいパスワードを使用します。"],
    ["재설정 링크로 접속했어요. 아래에서 새 비밀번호를 입력해 주세요.", "You arrived via a reset link. Enter a new password below.", "您通过重置链接访问，请在下方输入新密码。", "リセットリンクからアクセスしました。下で新しいパスワードを入力してください。"],
    ["비밀번호를 변경했어요.", "Password changed.", "密码已修改。", "パスワードを変更しました。"],
    ["입력하신 이메일로 비밀번호 재설정 링크를 보냈어요. 메일함(스팸함 포함)을 확인해 주세요.", "We sent a password reset link to that email. Check your inbox (and spam folder).", "已向该邮箱发送密码重置链接，请查收邮箱（包括垃圾邮件）。", "入力されたメールアドレスにパスワード再設定リンクを送りました。受信トレイ（迷惑メール含む）をご確認ください。"],
    ["같은 비밀번호 한 번 더", "Type it again", "再次输入密码", "もう一度入力"],
    ["변경 중…", "Saving…", "修改中…", "変更中…"],

    /* ── 지원 완료(목록 숨김 + 기록) · 내 지원 내역 (2026-12-24) ─────── */
    ["지원 완료", "Applied", "已申请", "応募済み"],
    ["기록 취소", "Undo record", "取消记录", "記録を取り消す"],
    ["지원 완료 포함", "Include applied", "包含已申请", "応募済みを含む"],
    ["지원 완료로 숨긴 캠페인까지 다시 보기", "Show campaigns hidden as applied", "显示因已申请而隐藏的活动", "応募済みで隠したキャンペーンも表示"],
    ["지원 완료로 기록하고 목록에서 숨기기", "Mark as applied and hide from list", "标记为已申请并从列表隐藏", "応募済みとして記録してリストから隠す"],
    ["지원 완료 기록 취소", "Undo applied record", "取消已申请记录", "応募済みの記録を取り消す"],
    ["내 지원 내역", "My applications", "我的申请记录", "応募履歴"],
    ["협업 목록에서 보기 →", "View in campaigns →", "在合作列表中查看 →", "コラボ一覧で見る →"],
    ["플랫폼별 지원 건수", "Applied count by platform", "各平台申请数量", "プラットフォーム別の応募数"],
    ["아직 지원 완료로 기록한 캠페인이 없어요. 협업 목록에서 카드의 ‘지원 완료’를 누르면 여기에 차곡차곡 모여요.", "No applied campaigns yet. Tap ‘Applied’ on a card in the campaigns list and it will collect here.", "还没有已申请的记录。在合作列表里点击卡片上的“已申请”，就会汇集到这里。", "まだ応募済みの記録はありません。コラボ一覧のカードで「応募済み」を押すとここに貯まります。"],
    ["목록 숨김 중", "Hidden from list", "列表中已隐藏", "リスト非表示中"],
    ["목록에 표시 중", "Shown in list", "列表中显示", "リストに表示中"],
    ["제목 없는 캠페인", "Untitled campaign", "无标题活动", "タイトルなしのキャンペーン"],
    ["원본 보기 ↗", "View original ↗", "查看原文 ↗", "元を見る ↗"],
    ["메모", "Memo", "备注", "メモ"],
    ["한 줄 메모 (예: 발표일 12/30, 제출 링크 확인)", "One-line memo (e.g. results 12/30, check submit link)", "一行备注（例：结果 12/30，确认提交链接）", "一行メモ（例：発表 12/30、提出リンク確認）"],
    ["메모 저장", "Save memo", "保存备注", "メモを保存"],
    ["숨김 해제", "Unhide", "取消隐藏", "非表示を解除"],
    ["다시 숨기기", "Hide again", "再次隐藏", "再び隠す"],
    ["기록 삭제", "Delete record", "删除记录", "記録を削除"],
    ["실행 취소", "Undo", "撤销", "元に戻す"],
    ["지원 완료로 기록·숨김 처리했어요", "Marked as applied and hidden", "已记录为已申请并隐藏", "応募済みとして記録し非表示にしました"],
    ["지원 완료로 저장하지 못했어요. 잠시 후 다시 시도해 주세요.", "Couldn't save as applied. Please try again shortly.", "无法保存为已申请，请稍后再试。", "応募済みとして保存できませんでした。しばらくしてからもう一度お試しください。"],
    ["기록을 취소했어요. 지원 완료 표시를 지웠어요.", "Record removed. The applied mark is gone.", "已取消记录，已清除已申请标记。", "記録を取り消しました。応募済みの表示を消しました。"],
    ["기록을 취소하지 못했어요. 잠시 후 다시 시도해 주세요.", "Couldn't undo the record. Please try again shortly.", "无法取消记录，请稍后再试。", "記録を取り消せませんでした。しばらくしてからもう一度お試しください。"],
    ["숨김을 취소했어요. 목록에 다시 보여요.", "Hidden campaign restored to the list.", "已取消隐藏，重新显示在列表中。", "非表示を取り消しました。リストに再び表示されます。"],
    ["실행 취소하지 못했어요. 잠시 후 다시 시도해 주세요.", "Couldn't undo. Please try again shortly.", "无法撤销，请稍后再试。", "元に戻せませんでした。しばらくしてからもう一度お試しください。"],
    ["로그인하면 폰·PC 어디서든 자동 저장돼요", "Log in and it saves automatically on your phone and PC", "登录后手机、电脑随处自动保存", "ログインするとスマホ・PCどこでも自動保存されます"],
    ["모두 지원 완료로 숨겨져 있어요", "All hidden as applied", "都因已申请而隐藏了", "すべて応募済みで隠れています"],
    ["메모를 저장했어요.", "Memo saved.", "备注已保存。", "メモを保存しました。"],
    ["메모를 저장하지 못했어요. 잠시 후 다시 시도해 주세요.", "Couldn't save the memo. Please try again shortly.", "无法保存备注，请稍后再试。", "メモを保存できませんでした。しばらくしてからもう一度お試しください。"],
    ["숨김을 해제했어요. 협업 목록에 다시 보여요.", "Unhidden. It's back in the campaigns list.", "已取消隐藏，重新显示在合作列表中。", "非表示を解除しました。コラボ一覧に再び表示されます。"],
    ["숨김을 해제하지 못했어요. 잠시 후 다시 시도해 주세요.", "Couldn't unhide. Please try again shortly.", "无法取消隐藏，请稍后再试。", "非表示を解除できませんでした。しばらくしてからもう一度お試しください。"],
    ["다시 숨겼어요. 협업 목록에서 빠져요.", "Hidden again. It's removed from the campaigns list.", "已再次隐藏，从合作列表中移除。", "再び隠しました。コラボ一覧から外れます。"],
    ["다시 숨기지 못했어요. 잠시 후 다시 시도해 주세요.", "Couldn't hide again. Please try again shortly.", "无法再次隐藏，请稍后再试。", "再び隠せませんでした。しばらくしてからもう一度お試しください。"],
    ["기록을 삭제했어요. 협업 목록에 다시 보여요.", "Record deleted. It's back in the campaigns list.", "已删除记录，重新显示在合作列表中。", "記録を削除しました。コラボ一覧に再び表示されます。"],
    ["기록을 삭제하지 못했어요. 잠시 후 다시 시도해 주세요.", "Couldn't delete the record. Please try again shortly.", "无法删除记录，请稍后再试。", "記録を削除できませんでした。しばらくしてからもう一度お試しください。"],
    ["캠페인 번호 복사", "Copy campaign no.", "复制活动编号", "キャンペーン番号をコピー"],
    ["캠페인 번호를 복사했어요.", "Campaign number copied.", "已复制活动编号。", "キャンペーン番号をコピーしました。"],
    ["자동 복사가 안 됐어요. 번호를 길게 눌러 복사해 주세요.", "Auto-copy didn't work. Press and hold the number to copy it.", "自动复制未成功，请长按编号复制。", "自動コピーできませんでした。番号を長押ししてコピーしてください。"],

    /* ── 외부 캠페인 복귀 시 지원 완료 확인 바 (2026-12-24) ─────────── */
    ["방금 보신 캠페인, 지원 완료하셨나요?", "Did you apply to the campaign you just opened?", "刚才查看的活动，您已经申请了吗？", "今ご覧になったキャンペーン、応募はお済みですか？"],
    ["네, 기록·숨기기", "Yes, record & hide", "是的，记录并隐藏", "はい、記録して隠す"],
    ["아니요", "No", "否", "いいえ"],
    ["지원 완료 확인", "Confirm applied", "确认已申请", "応募済みの確認"]
  ];

  /* 채널 라벨(사전에 있는 값)을 값 그대로 찾을 때 쓰는 3개 언어 사전 */
  var DICT = { ko: {}, en: {}, zh: {}, ja: {} };
  (function buildDict() {
    for (var i = 0; i < ROWS.length; i++) {
      var r = ROWS[i];
      DICT.en[r[0]] = r[1];
      DICT.zh[r[0]] = r[2];
      DICT.ja[r[0]] = r[3];
    }
  })();

  function hasKey(lang, k) {
    return DICT[lang] && Object.prototype.hasOwnProperty.call(DICT[lang], k);
  }

  /* ---------------------------------------------------- 패턴 번역 (숫자 포함 동적 문장) */
  var FILTER_PREFIX = {
    "채널": { en: "Channel", zh: "渠道", ja: "チャンネル" },
    "카테고리": { en: "Category", zh: "分类", ja: "カテゴリー" },
    "유형": { en: "Type", zh: "类型", ja: "タイプ" },
    "지역": { en: "Region", zh: "地区", ja: "地域" },
    "사이트": { en: "Site", zh: "站点", ja: "サイト" }
  };

  function lookup(lang, s) {
    return hasKey(lang, s) ? DICT[lang][s] : s;
  }

  var PATTERNS = [
    [/^(.+) 원본 사이트에서 보기$/, ["$1 — View on original site", "$1 — 在原始网站查看", "$1 — 元のサイトで見る"]],
    [/^(.+) 원본 사이트에서 지원하기$/, ["$1 — Apply on original site", "$1 — 在原始网站申请", "$1 — 元のサイトで応募する"]],
    [/^수익 ₩([\d,]+)$/, ["Pay ₩$1", "报酬 ₩$1", "報酬 ₩$1"]],
    [/^모집 ([\d,]+)명 · 신청 ([\d,]+)명$/, ["Recruit $1 · Applied $2", "招募 $1人 · 申请 $2人", "募集 $1名 · 応募 $2名"]],
    [/^모집 ([\d,]+)명$/, ["Recruit $1", "招募 $1人", "募集 $1名"]],
    [/^신청 ([\d,]+)명$/, ["Applied $1", "申请 $1人", "応募 $1名"]],
    [/^([\d,]+)건 중 ([\d,]+)건 표시 중$/, ["Showing $2 of $1", "显示 $2 / $1", "$1件中 $2件を表示中"]],
    [/^\/ 전체 ([\d,]+)$/, ["/ of $1", "/ 共 $1", "/ 全体 $1"]],
    [/^“(.+)”에 맞는 협업 캠페인이 없어요$/, ["No campaigns match “$1”", "没有符合“$1”的合作活动", "「$1」に合うコラボキャンペーンがありません"]],
    [/^검색어 "(.+)"$/, ['Search "$1"', '搜索“$1”', '検索「$1」']],
    [/^글 ([\d,]+)개$/, ["$1 posts", "$1 篇", "$1件"]],
    [/^방금 전$/, ["Just now", "刚刚", "たった今"]],
    [/^(\d+)분 전$/, ["$1 min ago", "$1 分钟前", "$1分前"]],
    [/^(\d+)시간 전$/, ["$1 hr ago", "$1 小时前", "$1時間前"]],
    [/^(\d+)시간 (\d+)분 전$/, ["$1 hr $2 min ago", "$1 小时 $2 分钟前", "$1時間$2分前"]],
    [/^(\d+)일 전$/, ["$1 d ago", "$1 天前", "$1日前"]],
    [/^(\d+)일 (\d+)시간 전$/, ["$1 d $2 hr ago", "$1 天 $2 小时前", "$1日$2時間前"]],
    [/^💛 포인트 지급 · ([\d,]+)P$/, ["💛 Point reward · $1P", "💛 积分奖励 · $1P", "💛 ポイント付与 · $1P"]],
    [/^연속 (\d+)일째! 오늘 봉투를 열면 기록이 이어져요\.$/, ["Day $1 streak! Open today's envelope to keep it going.", "连续 $1 天！今天打开信封即可延续记录。", "連続$1日目！今日の封筒を開けると記録が続きます。"]],
    [/^(\d+)일 연속 출석 보너스$/, ["$1-day streak bonus", "连续 $1 天出勤奖励", "$1日連続出席ボーナス"]],
    [/^(.+) · 잔액 ([\d,]+)P$/, ["$1 · Balance $2P", "$1 · 余额 $2P", "$1 · 残高 $2P"]],
    [/^(.+)님 · 오늘의 레터를 열었어요\. 게시판에서 인사해 보세요\.$/, ["$1 · You opened today's letter. Say hi on the board.", "$1 · 你已打开今日信件，去板块打个招呼吧。", "$1 さん · 今日のレターを開きました。掲示板で挨拶してみましょう。"]],
    [/^(.+)님 · 오늘의 레터를 열어 보세요\.$/, ["$1 · Open today's letter.", "$1 · 去打开今日信件吧。", "$1 さん · 今日のレターを開いてみましょう。"]],
    [/^연속 (\d+)일째 · (.+)$/, ["Day $1 streak · $2", "连续 $1 天 · $2", "連続$1日目 · $2"]],
    [/^(.+)님 · (.+)$/, ["$1 · $2", "$1 · $2", "$1 さん · $2"]],
    [/^\(([\d,]+)건\)$/, ["($1)", "($1 件)", "($1件)"]],
    [/^신청일 (\d{4})\. (\d{1,2})\. (\d{1,2})\.$/, ["Applied $1-$2-$3", "申请日 $1-$2-$3", "応募日 $1-$2-$3"]],
    [/^‘지원 완료 포함’을 켜면 숨긴 캠페인 ([\d,]+)건을 다시 볼 수 있어요\.$/, ["Turn on ‘Include applied’ to see $1 hidden campaigns again.", "打开“包含已申请”即可再次查看隐藏的 $1 个活动。", "「応募済みを含む」をオンにすると隠した$1件を再び見られます。"]]
  ];

  var WD_EN = { "일": "Sunday", "월": "Monday", "화": "Tuesday", "수": "Wednesday", "목": "Thursday", "금": "Friday", "토": "Saturday" };
  var WD_ZH = { "일": "星期日", "월": "星期一", "화": "星期二", "수": "星期三", "목": "星期四", "금": "星期五", "토": "星期六" };
  var WD_JA = { "일": "日", "월": "月", "화": "火", "수": "水", "목": "木", "금": "金", "토": "土" };
  var MO_EN = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

  function applyPattern(lang, trimmed) {
    // 라운지 편지 날짜: "2026년 12월 23일 수요일" → Wednesday, December 23, 2026 / 2026年12月23日 星期三 / 2026年12月23日(水)
    var dm = /^(\d{4})년 (\d{1,2})월 (\d{1,2})일 ([일월화수목금토])요일$/.exec(trimmed);
    if (dm) {
      var y = dm[1], mo = Number(dm[2]), da = Number(dm[3]), wd = dm[4];
      if (lang === "en") return WD_EN[wd] + ", " + MO_EN[mo - 1] + " " + da + ", " + y;
      if (lang === "zh") return y + "年" + mo + "月" + da + "日 " + WD_ZH[wd];
      return y + "年" + mo + "月" + da + "日(" + WD_JA[wd] + ")";
    }
    var idx = lang === "en" ? 0 : (lang === "zh" ? 1 : 2);
    for (var i = 0; i < PATTERNS.length; i++) {
      var m = PATTERNS[i][0].exec(trimmed);
      if (m) {
        var rep = PATTERNS[i][1][idx];
        return rep.replace(/\$(\d)/g, function (_, d) { return m[Number(d)] == null ? "" : m[Number(d)]; });
      }
    }
    // "채널: 릴스" 같은 활성 필터 칩 — 접두어 + 값(사전에 있으면 번역)
    var p = /^(채널|카테고리|유형|지역|사이트): (.+)$/.exec(trimmed);
    if (p) {
      var pre = FILTER_PREFIX[p[1]][lang] || p[1];
      var val = p[1] === "채널" ? lookup(lang, p[2]) : lookup(lang, p[2]);
      return pre + ": " + val;
    }
    return null;
  }

  /* ---------------------------------------------------------- 값 번역 */
  function translateValue(raw) {
    if (current === "ko" || raw == null) return raw;
    var s = String(raw);
    var trimmed = s.trim();
    if (!trimmed) return raw;
    if (hasKey(current, trimmed)) {
      var t = DICT[current][trimmed];
      var at = s.indexOf(trimmed);
      return s.slice(0, at) + t + s.slice(at + trimmed.length);
    }
    var pat = applyPattern(current, trimmed);
    if (pat != null) {
      var at2 = s.indexOf(trimmed);
      return s.slice(0, at2) + pat + s.slice(at2 + trimmed.length);
    }
    return raw;
  }

  /* ---------------------------------------------------------- DOM 번역 */
  var ATTRS = ["placeholder", "aria-label", "title", "alt"];
  var SKIP_TAGS = { SCRIPT: 1, STYLE: 1, NOSCRIPT: 1, TEXTAREA: 1, OPTION: 0, CODE: 1, PRE: 1 };
  var SKIP_SEL = ".lang-drop, .i18n-bar, [translate='no'], .notranslate";

  function isSkipped(el) {
    if (!el || el.nodeType !== 1) return false;
    if (SKIP_TAGS[el.tagName] === 1) return true;
    try { if (el.closest && el.closest(SKIP_SEL)) return true; } catch (e) { /* noop */ }
    return false;
  }

  function translateTextNode(node) {
    var parent = node.parentNode;
    if (!parent) return;
    if (parent.nodeType === 1 && isSkipped(parent)) return;
    var raw = node.nodeValue;
    if (!raw || !/\S/.test(raw)) return;
    var t = translateValue(raw);
    if (t === raw) return;
    node.__i18nOrig = raw;
    node.nodeValue = t;
  }

  function translateAttr(el, attr) {
    if (!el.getAttribute) return;
    var raw = el.getAttribute(attr);
    if (!raw) return;
    var t = translateValue(raw);
    if (t === raw) return;
    if (!el.__i18nAttrOrig) el.__i18nAttrOrig = {};
    el.__i18nAttrOrig[attr] = raw;
    el.setAttribute(attr, t);
  }

  function walk(node) {
    if (!node) return;
    if (node.nodeType === 3) { translateTextNode(node); return; }
    if (node.nodeType !== 1) return;
    var el = node;
    if (SKIP_TAGS[el.tagName] === 1) return;
    try { if (el.matches && el.matches(SKIP_SEL)) return; } catch (e) { /* noop */ }
    for (var i = 0; i < ATTRS.length; i++) translateAttr(el, ATTRS[i]);
    var child = el.firstChild;
    while (child) {
      var next = child.nextSibling;
      if (child.nodeType === 3) translateTextNode(child);
      else if (child.nodeType === 1) {
        if (child.tagName === "OPTION") {
          // option 은 라벨 텍스트만 번역 (value 는 한국어 원본 유지)
          var oc = child.firstChild;
          while (oc) { if (oc.nodeType === 3) translateTextNode(oc); oc = oc.nextSibling; }
        } else {
          walk(child);
        }
      }
      child = next;
    }
  }

  /* 원본(한국어) 복원 */
  function restoreAll() {
    if (!document.body) return;
    var walker = document.createTreeWalker(document.body, 4 /* SHOW_TEXT */, null, false);
    var n;
    while ((n = walker.nextNode())) {
      if (n.__i18nOrig != null) {
        try { n.nodeValue = n.__i18nOrig; } catch (e) { /* noop */ }
        delete n.__i18nOrig;
      }
    }
    var all = document.body.querySelectorAll("*");
    for (var i = 0; i < all.length; i++) {
      var el = all[i];
      if (el.__i18nAttrOrig) {
        for (var k in el.__i18nAttrOrig) {
          if (Object.prototype.hasOwnProperty.call(el.__i18nAttrOrig, k)) {
            try { el.setAttribute(k, el.__i18nAttrOrig[k]); } catch (e) { /* noop */ }
          }
        }
        delete el.__i18nAttrOrig;
      }
    }
  }

  /* ------------------------------------------------------ MutationObserver */
  var mo = null;
  function startObserver() {
    if (mo || typeof MutationObserver === "undefined") return;
    mo = new MutationObserver(function (muts) {
      if (current === "ko") return;
      for (var i = 0; i < muts.length; i++) {
        var m = muts[i];
        if (m.type === "characterData") {
          translateTextNode(m.target);
        } else if (m.type === "attributes") {
          var el = m.target;
          if (el && el.nodeType === 1 && !isSkipped(el)) translateAttr(el, m.attributeName);
        } else if (m.type === "childList") {
          for (var j = 0; j < m.addedNodes.length; j++) {
            var added = m.addedNodes[j];
            if (added.nodeType === 3) translateTextNode(added);
            else if (added.nodeType === 1) walk(added);
          }
        }
      }
    });
    mo.observe(document.documentElement, {
      childList: true, subtree: true, characterData: true,
      attributes: true, attributeFilter: ATTRS
    });
  }

  /* ---------------------------------------------------------- 제목 */
  var origTitle = "";
  var TITLES = {
    home: {
      en: "Bletter — Collaboration campaigns & collab letters for creators",
      zh: "Bletter — 面向创作者的协作·联名活动精选",
      ja: "Bletter — クリエイターのためのコラボ・キャンペーンレター"
    },
    lounge: {
      en: "Lounge — Today's letter · Meetups, shoots, swaps & share | Bletter",
      zh: "交流区 — 今日信件 · 同行·拍摄·交换·分享 | Bletter",
      ja: "ラウンジ — 今日のレター・同行·撮影・交換・シェア | Bletter"
    },
    guide: {
      en: "Creator collaboration tips — Apply, ad disclosure, contracts, payouts | Bletter",
      zh: "创作者合作实战技巧 — 申请·广告标注·合同·结算 | Bletter",
      ja: "クリエイターのコラボ実践のコツ — 応募・広告表記・契約・精算 | Bletter"
    },
    terms: { en: "Terms of Service — Bletter", zh: "使用条款 — Bletter", ja: "利用規約 — Bletter" },
    privacy: { en: "Privacy Policy — Bletter", zh: "隐私政策 — Bletter", ja: "プライバシーポリシー — Bletter" }
  };

  function pageKey() {
    var p = (location.pathname || "/").toLowerCase();
    if (p.indexOf("lounge") !== -1) return "lounge";
    if (p.indexOf("guide") !== -1) return "guide";
    if (p.indexOf("terms") !== -1) return "terms";
    if (p.indexOf("privacy") !== -1) return "privacy";
    return "home";
  }

  function applyTitle() {
    var key = pageKey();
    if (current === "ko") { if (origTitle) document.title = origTitle; return; }
    var t = TITLES[key] && TITLES[key][current];
    if (t) document.title = t;
  }

  /* ------------------------------------------------------ 1줄 안내 바 (Google Translate 무료 링크) */
  var BAR = {
    en: { text: "Campaign text is in Korean", link: "Open full-page auto-translation ↗" },
    zh: { text: "活动原文为韩文", link: "打开整页自动翻译 ↗" },
    ja: { text: "キャンペーン原文は韓国語です", link: "ページ全体を自動翻訳で開く ↗" }
  };
  var bar = null, barText = null, barLink = null;

  function translateUrl() {
    var L = LANGS[current] || LANGS.ko;
    return "https://translate.google.com/translate?sl=ko&tl=" + encodeURIComponent(L.tl) +
      "&hl=" + encodeURIComponent(L.hl) + "&u=" + encodeURIComponent(location.href);
  }

  function mountBar() {
    if (bar) return;
    bar = document.createElement("div");
    bar.id = "i18nBar";
    bar.className = "i18n-bar";
    bar.setAttribute("translate", "no");
    bar.hidden = true;
    bar.innerHTML = '<div class="i18n-bar-inner"><span class="i18n-bar-text"></span>' +
      '<a class="i18n-bar-link" target="_blank" rel="noopener"></a></div>';
    barText = bar.querySelector(".i18n-bar-text");
    barLink = bar.querySelector(".i18n-bar-link");
    barLink.addEventListener("click", function () { barLink.href = translateUrl(); });
    var first = document.body.firstChild;
    document.body.insertBefore(bar, first);
  }

  function renderBar() {
    if (!bar) return;
    if (current === "ko" || !BAR[current]) { bar.hidden = true; return; }
    bar.hidden = false;
    barText.textContent = BAR[current].text + " · ";
    barLink.textContent = BAR[current].link;
    barLink.href = translateUrl();
    barLink.setAttribute("aria-label", BAR[current].link);
  }

  /* ------------------------------------------------------ 언어 선택기 (헤더) */
  var drop = null;

  function mountPicker() {
    if (drop) return;
    var nav = document.querySelector(".header-nav");
    if (!nav) return;
    drop = document.createElement("details");
    drop.id = "langDrop";
    drop.className = "lang-drop";
    drop.setAttribute("translate", "no");
    drop.innerHTML =
      '<summary id="langDropBtn">' +
        '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"><circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c2.6 2.6 4 6 4 9s-1.4 6.4-4 9c-2.6-2.6-4-6-4-9s1.4-6.4 4-9z"/></svg>' +
        '<span class="lang-cur" id="langCur">한국어</span>' +
        '<span class="lang-caret" aria-hidden="true">▾</span>' +
      "</summary>" +
      '<div class="lang-panel" role="listbox" aria-label="Language">' +
        ORDER.map(function (l) {
          return '<button type="button" class="lang-opt" role="option" data-lang="' + l + '" lang="' + (l === "zh" ? "zh-CN" : l) + '">' +
            '<span class="lang-opt-label">' + LANGS[l].label + "</span>" +
            '<span class="lang-opt-check" aria-hidden="true"></span></button>';
        }).join("") +
      "</div>";

    var ref = document.getElementById("headerChatBtn") || document.getElementById("authChip");
    if (ref && ref.parentNode === nav) nav.insertBefore(drop, ref);
    else nav.appendChild(drop);

    drop.querySelector(".lang-panel").addEventListener("click", function (e) {
      var b = e.target.closest ? e.target.closest("button[data-lang]") : null;
      if (!b) return;
      e.preventDefault();
      setLang(b.getAttribute("data-lang"));
      drop.open = false;
    });
    document.addEventListener("click", function (e) {
      if (drop.open && !drop.contains(e.target)) drop.open = false;
    });
    document.addEventListener("keydown", function (e) {
      if (e.key === "Escape" && drop.open) drop.open = false;
    });
  }

  function renderPicker() {
    if (!drop) return;
    var L = LANGS[current];
    var cur = document.getElementById("langCur");
    if (cur) cur.textContent = L.label;
    var sum = drop.querySelector("summary");
    if (sum) sum.setAttribute("aria-label", L.aria);
    var opts = drop.querySelectorAll(".lang-opt");
    for (var i = 0; i < opts.length; i++) {
      var on = opts[i].getAttribute("data-lang") === current;
      opts[i].classList.toggle("is-active", on);
      opts[i].setAttribute("aria-selected", on ? "true" : "false");
      var check = opts[i].querySelector(".lang-opt-check");
      if (check) check.textContent = on ? "✓" : "";
    }
  }

  /* ---------------------------------------------------------- setLang */
  function normalizeLang(v) {
    var s = String(v == null ? "" : v).trim().toLowerCase();
    if (s === "ko" || s === "kr" || s === "korean") return "ko";
    if (s === "en" || s === "english") return "en";
    if (s === "zh" || s === "zh-cn" || s === "zh_cn" || s === "cn" || s === "chinese") return "zh";
    if (s === "ja" || s === "jp" || s === "japanese") return "ja";
    return "";
  }

  function setLang(lang) {
    lang = normalizeLang(lang);
    if (!lang || !LANGS[lang]) return;
    var changed = lang !== current;

    // 이전 언어(영문/중문/일문)로 바뀐 노드를 먼저 한국어 원문으로 되돌린 뒤 새 언어로 번역
    if (current !== "ko" && changed) restoreAll();

    current = lang;
    try { localStorage.setItem(STORE_KEY, lang); } catch (e) { /* noop */ }

    document.documentElement.setAttribute("data-lang", lang);
    document.documentElement.setAttribute("lang", LANGS[lang].html);

    if (lang === "ko") {
      document.title = origTitle || document.title;
    } else {
      if (document.body) walk(document.body);
      applyTitle();
    }
    renderPicker();
    renderBar();
    // 주소에도 언어를 반영 (?lang=en|zh|ja, 한국어는 제거) — 공유·새로고침 호환
    try {
      var u = new URL(location.href);
      if (lang === "ko") u.searchParams.delete("lang");
      else u.searchParams.set("lang", lang);
      history.replaceState(null, "", u.pathname + (u.search ? u.search : "") + (u.hash || ""));
    } catch (e) { /* noop */ }
    if (changed) {
      try { document.dispatchEvent(new CustomEvent("bletter-lang", { detail: { lang: lang } })); } catch (e) { /* noop */ }
    }
  }

  /* ---------------------------------------------------------- init */
  function detectInitialLang() {
    var fromUrl = "";
    try { fromUrl = normalizeLang(new URLSearchParams(location.search).get("lang")); } catch (e) { fromUrl = ""; }
    if (fromUrl) return fromUrl;
    try { return normalizeLang(localStorage.getItem(STORE_KEY)) || "ko"; } catch (e) { return "ko"; }
  }

  function init() {
    origTitle = document.title;
    document.documentElement.setAttribute("data-lang", "ko");
    mountBar();
    mountPicker();
    startObserver();
    current = "ko"; // 강제 번역이 없는 기본값
    var initial = detectInitialLang();
    if (initial !== "ko") setLang(initial);
    else { renderPicker(); renderBar(); }
    // app.js가 곧이어 document.title을 한국어로 다시 설정하므로(설정 반영),
    // 비한국어일 때는 잠시 뒤 한 번 더 번역 제목을 적용한다.
    setTimeout(function () { if (current !== "ko") applyTitle(); }, 60);
    setTimeout(function () { if (current !== "ko") applyTitle(); }, 600);
  }

  window.BletterI18n = {
    getLang: function () { return current; },
    setLang: setLang,
    translateUrl: translateUrl,
    languages: ORDER.map(function (l) { return { code: l, label: LANGS[l].label }; })
  };

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();
})();
