# 살림창고 — 집 물품 재고관리 (개인용 PWA)

- 데이터: 아이폰 내부(IndexedDB)에만 저장. CSP로 외부 서버 통신 차단.
- 사진 인식: 바코드(zxing-wasm) + 한/영 OCR(Tesseract.js) — 모두 기기 내 처리, 모델 파일은 vendor/에 포함.
- 오프라인 동작(서비스워커 캐시), 홈 화면 아이콘 실행.

## 아이폰 설치
1. HTTPS로 호스팅된 주소를 Safari로 연다.
2. 공유 버튼 → "홈 화면에 추가".

## 로컬 실행
    python3 -m http.server 8765   # http://localhost:8765

## 구조
- index.html / styles.css — 화면
- js/app.js — 재고·장보기·카테고리·설정, 백업(JSON)/CSV 내보내기
- js/recognize.js — 바코드·OCR·이름/브랜드/카테고리 추정
- js/dict.js — 기본 카테고리, 브랜드 사전, 단위·보관위치
- js/db.js — IndexedDB
- sw.js — 오프라인 캐시
