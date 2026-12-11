/*
 * calc.js — 예·적금 / 대출 갈아타기 실익 계산 (순수 계산 모듈)
 *
 * - DOM에 의존하지 않아 브라우저(WebView)와 Node/테스트에서 그대로 쓸 수 있어요.
 * - 모든 금액은 원(KRW) 단위, 금리는 연이율(%)로 받아요.
 * - 단리는 "원금 × 연이율 × 개월/12"로 계산해요(국내 예·적금 관행).
 * - 대출은 월 단위 상환 스케줄을 실제로 만들어 합산하므로 상환 방식별 차이가 그대로 반영돼요.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.SwitchCalc = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var TAX_RATE = 0.154; // 일반과세(소득세 14% + 지방소득세 1.4%)
  var TIE_THRESHOLD = 10000; // 세후 1만 원 미만 차이는 '차이 거의 없음'으로 판정

  function toNum(v) {
    if (typeof v === 'number') return isFinite(v) ? v : 0;
    var n = Number(String(v == null ? '' : v).replace(/[^0-9.\-]/g, ''));
    return isFinite(n) ? n : 0;
  }

  /* 단리 이자 */
  function simpleInterest(principal, annualRatePct, months) {
    return principal * (annualRatePct / 100) * (months / 12);
  }

  /* ---------- 예·적금 갈아타기 ---------- */

  /**
   * @param {Object} raw
   *  principal            현재 잔액(원)
   *  termMonths           총 가입 기간(개월)
   *  elapsedMonths        이미 지난 기간(개월)
   *  oldRate              기존 약정 금리(%)
   *  newRate              신규 상품 금리(%)
   *  tax                  'taxed' | 'exempt'
   *  earlyMode            'ratio' | 'amount'
   *  earlyRatio           약정금리 대비 중도해지이율 비율(%) — 기본 50
   *  earlyInterest        직접 입력한 중도해지 이자(원) — earlyMode==='amount'
   */
  function calcDeposit(raw) {
    raw = raw || {};
    var P = Math.max(0, toNum(raw.principal));
    var N = Math.max(0, Math.round(toNum(raw.termMonths)));
    var E = Math.max(0, Math.round(toNum(raw.elapsedMonths)));
    var oldRate = Math.max(0, toNum(raw.oldRate));
    var newRate = Math.max(0, toNum(raw.newRate));
    var exempt = raw.tax === 'exempt';
    var taxRate = exempt ? 0 : TAX_RATE;

    if (!(P > 0)) return { ok: false, error: '현재 잔액을 입력해 주세요.' };
    if (!(N >= 1)) return { ok: false, error: '가입 기간을 1개월 이상 입력해 주세요.' };
    if (E >= N) return { ok: false, error: '지난 개월은 가입 기간보다 짧아야 해요.' };
    if (oldRate > 20 || newRate > 20) return { ok: false, error: '금리는 20% 이하로 입력해 주세요.' };

    var ratio = Math.min(100, Math.max(0, toNum(raw.earlyRatio)));
    var remaining = N - E;

    // 지금까지 약정금리로 붙었을 이자와, 실제 중도해지로 받는 이자
    var contractAccrued = simpleInterest(P, oldRate, E);
    var earlyInterest = raw.earlyMode === 'amount'
      ? Math.max(0, toNum(raw.earlyInterest))
      : simpleInterest(P, oldRate * ratio / 100, E);

    // 중도해지로 포기하는 이자(세전)
    var forfeited = Math.max(0, contractAccrued - earlyInterest);

    // 세후로 실제 손에 쥐는 중도해지 이자 → 새 상품의 원금
    var earlyInterestAfterTax = earlyInterest * (1 - taxRate);
    var newPrincipal = P + earlyInterestAfterTax;

    // 같은 잔여 기간을 각각 굴렸을 때의 이자(세전)
    var stayFuture = simpleInterest(P, oldRate, remaining);
    var switchFuture = simpleInterest(newPrincipal, newRate, remaining);
    var addedInterest = switchFuture - stayFuture;      // 신규 상품에서 더 받는 이자(세전)

    var netPreTax = addedInterest - forfeited;
    var netAfterTax = netPreTax * (1 - taxRate);

    // 손익분기 신규 금리: netAfterTax = 0 을 newRate에 대해 푼 값
    // (P + early_at) * r_new * R/12 = P * r_old * R/12 + forfeited
    var breakEvenRate = null;
    if (remaining > 0 && newPrincipal > 0) {
      var annualNeed = P * (oldRate / 100) + forfeited * 12 / remaining;
      breakEvenRate = (annualNeed / newPrincipal) * 100;
    }

    var verdict = netAfterTax > TIE_THRESHOLD ? 'switch'
      : netAfterTax < -TIE_THRESHOLD ? 'keep' : 'tie';

    return {
      ok: true,
      kind: 'deposit',
      principal: P,
      termMonths: N,
      elapsedMonths: E,
      remainingMonths: remaining,
      oldRate: oldRate,
      newRate: newRate,
      earlyRatio: ratio,
      earlyMode: raw.earlyMode === 'amount' ? 'amount' : 'ratio',
      earlyRate: oldRate * ratio / 100,
      contractAccrued: contractAccrued,
      earlyInterest: earlyInterest,
      forfeited: forfeited,
      newPrincipal: newPrincipal,
      stayFuture: stayFuture,
      switchFuture: switchFuture,
      addedInterest: addedInterest,
      netPreTax: netPreTax,
      netAfterTax: netAfterTax,
      breakEvenRate: breakEvenRate,
      taxRate: taxRate,
      taxLabel: exempt ? '비과세' : '일반과세 15.4%',
      verdict: verdict
    };
  }

  /* ---------- 대출 갈아타기 ---------- */

  /**
   * 월별 상환 스케줄
   * method: 'equal' 원리금균등 | 'principal' 원금균등 | 'bullet' 만기일시
   */
  function loanSchedule(balance, months, annualRatePct, method) {
    var n = Math.max(1, Math.round(months));
    var i = Math.max(0, annualRatePct) / 1200;
    var rows = [];
    var bal = balance;

    if (method === 'principal') {
      var principalPart = balance / n;
      for (var k = 1; k <= n; k++) {
        var int = bal * i;
        var prin = k === n ? bal : principalPart;
        var pay = int + prin;
        bal -= prin;
        if (k === n) bal = 0;
        rows.push({ month: k, payment: pay, interest: int, principal: prin, balance: bal });
      }
    } else if (method === 'bullet') {
      for (var b = 1; b <= n; b++) {
        var interestOnly = bal * i;
        var principalOnly = b === n ? bal : 0;
        var payment = interestOnly + principalOnly;
        if (b === n) bal = 0;
        rows.push({ month: b, payment: payment, interest: interestOnly, principal: principalOnly, balance: bal });
      }
    } else {
      // 원리금균등: 매월 같은 납입액
      var payEq = i === 0 ? balance / n : balance * i / (1 - Math.pow(1 + i, -n));
      for (var e = 1; e <= n; e++) {
        var interestEq = bal * i;
        var principalEq = payEq - interestEq;
        if (e === n || principalEq > bal) principalEq = bal; // 마지막 달 잔액 정리
        bal -= principalEq;
        if (e === n) bal = 0;
        rows.push({ month: e, payment: interestEq + principalEq, interest: interestEq, principal: principalEq, balance: bal });
      }
    }

    var totalInterest = 0, totalPayment = 0;
    for (var r = 0; r < rows.length; r++) {
      totalInterest += rows[r].interest;
      totalPayment += rows[r].payment;
    }
    return {
      rows: rows,
      totalInterest: totalInterest,
      totalPayment: totalPayment,
      monthlyPayment: rows[0] ? rows[0].payment : 0
    };
  }

  /**
   * @param {Object} raw
   *  balance       대출 잔액(원)
   *  remainingMonths 남은 기간(개월)
   *  totalMonths   총 대출 기간(개월) — 중도상환수수료 일할 계산용
   *  method        'equal' | 'principal' | 'bullet'
   *  oldRate       기존 금리(%)
   *  newRate       신규 금리(%)
   *  feeRate       중도상환수수료율(%)
   *  feeMode       'prorated' 잔존기간 일할 | 'flat' 정률
   *  extraCost     부대비용(인지세·말소비용 등, 원)
   */
  function calcLoan(raw) {
    raw = raw || {};
    var B = Math.max(0, toNum(raw.balance));
    var n = Math.max(0, Math.round(toNum(raw.remainingMonths)));
    var T = Math.max(0, Math.round(toNum(raw.totalMonths)));
    var oldRate = Math.max(0, toNum(raw.oldRate));
    var newRate = Math.max(0, toNum(raw.newRate));
    var feeRate = Math.max(0, toNum(raw.feeRate));
    var extraCost = Math.max(0, toNum(raw.extraCost));
    var method = raw.method === 'principal' || raw.method === 'bullet' ? raw.method : 'equal';

    if (!(B > 0)) return { ok: false, error: '대출 잔액을 입력해 주세요.' };
    if (!(n >= 1)) return { ok: false, error: '남은 기간을 1개월 이상 입력해 주세요.' };
    if (oldRate > 30 || newRate > 30) return { ok: false, error: '금리는 30% 이하로 입력해 주세요.' };
    if (feeRate > 5) return { ok: false, error: '중도상환수수료율은 5% 이하로 입력해 주세요.' };

    var oldLoan = loanSchedule(B, n, oldRate, method);
    var newLoan = loanSchedule(B, n, newRate, method);

    var fee;
    var feeBasis = null;
    if (raw.feeMode === 'flat') {
      fee = B * feeRate / 100;
    } else {
      // 잔존기간 일할: 상환금액 × 수수료율 × 잔존기간/대출기간
      var totalT = Math.max(n, T || n);
      var share = Math.min(1, n / totalT);
      fee = B * feeRate / 100 * share;
      feeBasis = { totalMonths: totalT, remainingMonths: n, share: share };
    }

    var upfront = fee + extraCost;
    var interestSaving = oldLoan.totalInterest - newLoan.totalInterest;
    var netGain = interestSaving - upfront;

    // 수수료 회수(손익분기) 개월: 매월 '기존 이자 − 신규 이자'를 누적해 비용을 넘는 첫 달
    var breakEvenMonth = null;
    var cumulative = 0;
    var monthlyRows = [];
    for (var m = 0; m < n; m++) {
      var diff = oldLoan.rows[m].interest - newLoan.rows[m].interest;
      cumulative += diff;
      monthlyRows.push({ month: m + 1, saving: diff, cumulative: cumulative });
      if (breakEvenMonth === null && cumulative >= upfront) breakEvenMonth = m + 1;
    }
    if (upfront <= 0 && interestSaving > 0) breakEvenMonth = 1;
    if (interestSaving <= 0) breakEvenMonth = null;

    var verdict = netGain > TIE_THRESHOLD ? 'switch'
      : netGain < -TIE_THRESHOLD ? 'keep' : 'tie';

    return {
      ok: true,
      kind: 'loan',
      balance: B,
      remainingMonths: n,
      totalMonths: Math.max(n, T || n),
      method: method,
      oldRate: oldRate,
      newRate: newRate,
      oldPayment: oldLoan.monthlyPayment,
      newPayment: newLoan.monthlyPayment,
      paymentDiff: newLoan.monthlyPayment - oldLoan.monthlyPayment,
      oldTotalInterest: oldLoan.totalInterest,
      newTotalInterest: newLoan.totalInterest,
      interestSaving: interestSaving,
      feeRate: feeRate,
      fee: fee,
      feeMode: raw.feeMode === 'flat' ? 'flat' : 'prorated',
      feeBasis: feeBasis,
      extraCost: extraCost,
      upfront: upfront,
      netGain: netGain,
      breakEvenMonth: breakEvenMonth,
      monthlyRows: monthlyRows,
      verdict: verdict
    };
  }

  return {
    TAX_RATE: TAX_RATE,
    simpleInterest: simpleInterest,
    calcDeposit: calcDeposit,
    calcLoan: calcLoan,
    loanSchedule: loanSchedule
  };
});
