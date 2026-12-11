# 갈아타기 계산기 (앱인토스 WebView 프로토타입)

예·적금과 대출을 지금 갈아탈 때 **세후로 얼마가 남는지** 계산해 주는 모바일 웹뷰 앱이에요.
토스 디자인 시스템(TDS) 느낌의 화면, 인앱 배너·리워드 광고 지면, 앱인토스 SDK 연동 지점을 코드 주석으로 표시해 두었습니다.

## 구성

| 파일 | 설명 |
|---|---|
| `index.html` | 화면·스타일·상호작용. 외부 CDN 없이 단독 실행돼요. 상단 주석에 앱인토스 SDK 연동 포인트가 있어요. |
| `calc.js` | 순수 계산 모듈(`window.SwitchCalc`). DOM에 의존하지 않아 Node·테스트에서도 그대로 써요. |

```bash
# 로컬 미리보기 (권장)
cd toss-switch-calculator
python3 -m http.server 8080
# → http://localhost:8080
```
`index.html`을 파일로 바로 열어도 동작해요.

## 계산 방식

### 예·적금
- 단리: `잔액 × 연이율 × 개월/12` (국내 예·적금 관행, 적금은 납입이 끝난 잔액 기준으로 단순화)
- 중도해지 이자: `약정금리 × 적용비율(10~100%)` 또는 직접 입력한 이자
- 손실: `지금까지 약정 이자 − 중도해지 이자`
- 갈아탈 때: 세후 해지 이자를 원금에 더해 남은 기간을 같은 금리로 굴린다고 가정
- 신규 추가 이자: `(원금 + 세후 해지이자) × 신규금리 × 남은개월/12 − 원금 × 기존금리 × 남은개월/12`
- 세후 순이득: `(추가 이자 − 손실) × (1 − 세율)`, 일반과세 15.4% / 비과세 0%
- 손익분기 신규 금리: 세후 순이득이 0이 되는 금리
  `r* = (P × r_old + 손실 × 12/남은개월) / (P + 세후 해지이자)`

### 대출
- 원리금균등·원금균등·만기일시 모두 **월별 상환 스케줄을 실제로 생성**해 이자를 합산
- 중도상환수수료: 잔존기간 일할(`잔액 × 수수료율 × 잔존개월/총개월`) 또는 정률(`잔액 × 수수료율`)
- 총 이자 절감: `기존 총이자 − 신규 총이자`
- 순이익: `이자 절감 − 중도상환수수료 − 부대비용`
- 수수료 회수(손익분기) 개월: 매월 아낀 이자를 누적해 비용을 처음 넘는 달

> 참고용 계산입니다. 금리 변동·우대조건·은행 약관(중도상환수수료 3년 경과 면제 등)은 반영하지 않았어요.

## 앱인토스에 올리는 순서

1. **콘솔 등록** — [앱인토스 콘솔](https://apps-in-toss.toss.im)에서 비게임 미니앱을 만들고 앱 이름·아이콘·소개·고객센터 링크를 등록해요. `appName`은 콘솔의 앱 이름과 같아야 업로드돼요.
2. **WebView SDK 3.x로 감싸기**
   ```bash
   npm install @apps-in-toss/web-framework
   npx ait init
   ```
   만들어진 `apps-in-toss.config.ts`를 아래처럼 맞춰요.
   ```ts
   import { defineConfig } from '@apps-in-toss/web-framework/config';

   export default defineConfig({
     appName: 'switch-calculator',     // 콘솔에 등록한 이름과 동일
     webView: {},
     permissions: [],
     webBundleDir: 'dist',
     navigationBar: { withTitle: true, theme: 'light' }
   });
   ```
   이 폴더의 `index.html`과 `calc.js`를 빌드 산출물(`dist`)에 넣고, `npm run dev`로 로컬 확인 → `npm run build`로 `.ait` 번들 생성 → 콘솔에 업로드해요.
3. **토스앱 테스트** — 콘솔 QR로 실제 토스앱에서 확인한 뒤 출시 요청을 보내요. (SDK 3.x는 로컬 브라우저 devtools로도 테스트돼요.)
4. **광고 연결** — 콘솔 > 인앱 광고에서 광고 그룹을 만들고 발급된 ID를 `index.html`의 `AD_GROUP_ID`에 넣어요. 테스트 단계에서는 `ait-ad-test-banner-id` 같은 테스트 ID를 써야 해요.

## 광고 연동 지점

`index.html` 안에서 `USE_REAL_SDK = false`를 `true`로 바꾸고, 주석 처리된 호출을 살리면 실제 지면과 붙어요.

**배너 (스크롤 하단)**
```js
TossAds.initialize({ callbacks: { onInitialized: () => {
  TossAds.attachBanner('AD_GROUP_ID', document.getElementById('banner-container'), {
    theme: 'auto', tone: 'grey', variant: 'expanded',
    callbacks: { onAdViewable: () => Analytics.log({ log_name: 'banner_viewable', log_type: 'event', params: {} }) }
  });
}}});
```
- 토스 앱 5.241.0 이상, 콘텐츠 폭 340px 미만이면 노출되지 않아요.
- 문구형 배너는 높이 88px 고정, 컨테이너는 `width:100%`로 비워 둬요.
- 심사 가이드상 **배너를 화면 상단에 두면 안 되고**, 스크롤이 있는 화면은 중간이나 하단에만 둘 수 있어요. 그래서 이 앱은 결과 아래·푸터 위에만 배치했어요.
- 광고 영역에 버튼·내비게이션 바가 겹치면 안 되고, `Ad` 표기를 유지해야 해요.

**리워드 (상세 비교표 해금)**
```js
Ads.loadFullScreenAd({
  options: { adGroupId: 'REWARD_ID' },
  onEvent: (e) => { if (e.type === 'loaded') {
    Ads.showFullScreenAd({
      options: { adGroupId: 'REWARD_ID' },
      onEvent: (ev) => { if (ev.type === 'userEarnedReward') openDetail(); },
      onError: () => {}
    });
  }}
});
```
- 전면/리워드 통합 API는 토스 앱 5.227.0 이상이에요.
- 광고를 미리 로드(`load → show → load`)하고, 재고 부족·네트워크 오류여도 **핵심 계산 기능은 그대로** 동작해야 해요.
- 보상은 `userEarnedReward` 이벤트에서만 지급해요. 광고 클릭 자체를 보상과 직접 연결하면 정책 위반이에요.
- 이 프로토타입은 `USE_REAL_SDK=false`일 때 3초 카운트다운 시뮬레이션 모달로 동작해요. 상세 비교표(광고 보상)와 결과 저장 버튼이 여기에 연결돼요.

**내비게이션 바 / 분석**
- 상단 내비게이션은 SDK가 기본 제공해요. 필요하면 `NavigationBar.setOptions({ withTitle: true, theme: 'light' })`.
- `track()` 함수가 `Analytics.log({ log_name, log_type, params })` 호출 지점이에요. 현재 기록하는 이벤트: `screen_view`, `tab_view`, `preset_click`, `segment_change`, `calc_deposit`, `calc_loan`, `detail_click`, `rewarded_ad_request`, `rewarded_ad_completed`, `rewarded_ad_dismissed`, `detail_view`, `result_saved`.

## 수익화 체크

- 인앱 광고는 **자연 유입 방문자 500명**을 모아야 콘솔에서 시작할 수 있어요(게임·비게임 동일).
- 누적 5,000원을 넘겨 정산받거나 인앱결제·토스 로그인을 쓰려면 **사업자 등록**이 필요해요.
- 언론사 재직 중이면 겸직 제한 여부를 먼저 확인하는 게 안전해요.
- 광고는 콘텐츠보다 많으면 품질 점수가 떨어져요. 이 화면은 배너 1개 + 사용자가 직접 누르는 리워드 1개로 제한했어요.

## 검증

- 계산: 예금 5개 케이스(과세/비과세/직접입력/경과 0), 대출 4개 케이스(상환 방식 3종·정률/일할·금리 역전)를 독립 파이썬 참조식과 비교 → 금액 오차 1원 이내
- 대출 월 상환액은 알려진 값(1,000만 원·5%·12개월 원리금균등 = 856,075원)으로 교차 확인
- DOM: 입력 포매팅·프리셋·탭 전환·검증 오류·리워드 시뮬레이션·상세 시트·분석 이벤트까지 146개 체크 통과
- 레이아웃: 320/360/390/430px에서 가로 스크롤·요소 넘침 없음

## 다음 단계 아이디어

1. 금융감독원 「금융상품 한눈에」 등 공개 데이터로 실제 금리 프리셋 채우기 (서버 없는 정적 JSON부터)
2. 저장한 비교 결과 목록 화면 + 토스 공유하기
3. 예·적금을 적금(월납)까지 정확히 계산하는 납입 스케줄 모드
4. 다크 모드·TDS React 컴포넌트(`@toss/tds-mobile`)로 마이그레이션
