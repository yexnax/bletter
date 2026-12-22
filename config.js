/* 브레터 (Bletter) 사이트 설정
 * 배포 전에 아래 값만 바꾸면 됩니다. (index.html 상단 <title>도 함께 바꿔 주세요)
 */
window.SITE_CONFIG = {
  siteName: "브레터",
  siteNameEn: "Bletter",
  tagline: "크리에이터를 위한 돈 되는 협업·체험단 레터",
  headerTagline: "돈 되는 협업·체험단 레터",
  description: "리뷰노트·링블·디너의여왕·아싸뷰·브랜더진·인포크딜 등 국내 크리에이터·인플루언서 협업·협찬 캠페인을 한 번에 검색하는 무료 레터",
  contactEmail: "",              // 문의·광고 제휴 이메일 (비워 두면 문의 문구 숨김)
  dataUrl: "./data/campaigns.json",

  // 검색창 아래 추천 키워드 (자유롭게 수정)
  popularKeywords: ["파우치", "키티", "치이카와", "마이멜로디", "시나모롤", "리락쿠마", "인스타 피드", "인스타 릴스", "네이버 클립", "배송형", "인천 맛집"],

  // ── Google AdSense ──────────────────────────────────────────────
  // 승인 후 client(예: "ca-pub-1234567890123456")와 슬롯 ID(data-ad-slot 숫자)를 넣고 enabled: true
  adsense: {
    enabled: false,
    client: "",
    slots: {
      top: "",        // 결과 상단 가로 배너 (728x90 / 반응형)
      infeed: "",     // 카드 목록 사이 (반응형)
      sidebar: ""     // 데스크톱 왼쪽 필터 아래 (300x250 / 160x600)
    }
  },

  // ── 직접 판매 스폰서 배너(선택) ─────────────────────────────────
  // enabled: true 로 두면 결과 상단에 스폰서 카드가 표시됩니다.
  sponsor: {
    enabled: false,
    label: "스폰서",
    title: "",
    text: "",
    link: "",
    image: ""
  }
};
