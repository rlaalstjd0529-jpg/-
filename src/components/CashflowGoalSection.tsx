import { ArrowRight, Check, Link2, Plus, Trash2 } from "lucide-react";
import { FormEvent, useMemo, useState } from "react";
import {
  ExpenseItem,
  FinancialPlan,
  FixedExpenseItem,
  FixedExpenseType,
  LoanRepaymentType,
} from "../types";
import {
  calculateCashflowMetrics,
  computeFixedExpenseMonthlyAmount,
  computeInstallmentMonthlyPayment,
  computeLoanPaymentDetail,
  formatKrw,
} from "../utils/format";

interface CashflowGoalSectionProps {
  plan: FinancialPlan;
  expenses: ExpenseItem[];
  totalSpent: number;
  monthlyBudget: number;
  onChangePlan: (next: FinancialPlan) => void;
  onApplySpendableToBudget: (amount: number) => void;
  onGoToLedger: () => void;
}

export function CashflowGoalSection({
  plan,
  expenses,
  totalSpent,
  monthlyBudget,
  onChangePlan,
  onApplySpendableToBudget,
  onGoToLedger,
}: CashflowGoalSectionProps) {
  const [newType, setNewType] = useState<FixedExpenseType>("loan");
  const [newTitle, setNewTitle] = useState("");
  const [newAmount, setNewAmount] = useState("");
  const [newPrincipal, setNewPrincipal] = useState("");
  const [newInterestRate, setNewInterestRate] = useState("4.5");
  const [newTermMonths, setNewTermMonths] = useState("12");
  const [newRepaymentType, setNewRepaymentType] =
    useState<LoanRepaymentType>("equal_payment");
  const [fixedError, setFixedError] = useState<string | null>(null);
  const [appliedNotice, setAppliedNotice] = useState(false);

  const metrics = useMemo(
    () => calculateCashflowMetrics(plan, totalSpent, monthlyBudget, expenses),
    [plan, totalSpent, monthlyBudget, expenses]
  );

  const recommendedMonthlySaving = metrics.habitRecommendedMonthlySaving;
  const recommendationBasis = metrics.habitRecommendationBasis;
  const savingDiff = recommendedMonthlySaving - metrics.requiredMonthlySaving;
  const recommendedPostSavingAvailable =
    metrics.netDisposableIncome - recommendedMonthlySaving;
  const isSyncedWithLedger =
    metrics.availableToSpend > 0 && monthlyBudget === metrics.availableToSpend;

  const previewMonthlyOutflow = useMemo(() => {
    if (newType === "general") {
      return Math.max(0, Math.round(Number(newAmount.replace(/,/g, "").trim()) || 0));
    }
    const principal = Math.max(
      0,
      Math.round(Number(newPrincipal.replace(/,/g, "").trim()) || 0)
    );
    const rate = Math.max(0, Number(newInterestRate) || 0);
    const months = Math.max(1, Math.round(Number(newTermMonths) || 1));
    if (newType === "loan") {
      return computeLoanPaymentDetail(principal, rate, months, newRepaymentType);
    }
    return computeInstallmentMonthlyPayment(principal, months, rate);
  }, [newType, newAmount, newPrincipal, newInterestRate, newTermMonths, newRepaymentType]);

  const updateAnnualIncome = (nextAnnual: number) => {
    const safeAnnual = Math.max(0, Math.round(nextAnnual));
    onChangePlan({
      ...plan,
      annualNetIncome: safeAnnual,
    });
  };

  const updateAnnualIncentive = (nextIncentive: number) => {
    const safeIncentive = Math.max(0, Math.round(nextIncentive));
    onChangePlan({
      ...plan,
      annualIncentive: safeIncentive,
    });
  };

  const updateMonthlyIncome = (nextMonthly: number) => {
    const safeMonthly = Math.max(0, Math.round(nextMonthly));
    onChangePlan({
      ...plan,
      monthlyIncome: safeMonthly,
    });
  };

  const handleSelectNewType = (nextType: FixedExpenseType) => {
    setNewType(nextType);
    setFixedError(null);
    if (nextType === "installment") {
      setNewInterestRate("0");
      setNewTermMonths("12");
    } else if (nextType === "loan") {
      setNewInterestRate("4.5");
      setNewTermMonths("36");
    }
  };

  const handleAddFixedExpense = (e: FormEvent) => {
    e.preventDefault();
    setFixedError(null);

    if (!newTitle.trim()) {
      setFixedError("항목명을 입력해 주세요.");
      return;
    }

    if (newType === "general") {
      const parsed = Math.round(Number(newAmount.replace(/,/g, "").trim()));
      if (!Number.isFinite(parsed) || parsed <= 0) {
        setFixedError("1원 이상의 월 고정 금액을 입력해 주세요.");
        return;
      }
      const nextItem: FixedExpenseItem = {
        id: `fixed-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        title: newTitle.trim(),
        type: "general",
        amount: parsed,
      };
      onChangePlan({
        ...plan,
        fixedExpenses: [...plan.fixedExpenses, nextItem],
      });
      setNewTitle("");
      setNewAmount("");
      return;
    }

    const principal = Math.round(Number(newPrincipal.replace(/,/g, "").trim()));
    const rate = Math.max(0, Number(newInterestRate) || 0);
    const months = Math.round(Number(newTermMonths));

    if (!Number.isFinite(principal) || principal <= 0) {
      setFixedError(
        newType === "loan"
          ? "1원 이상의 대출 원금을 입력해 주세요."
          : "1원 이상의 할부 총 금액을 입력해 주세요."
      );
      return;
    }
    if (!Number.isFinite(months) || months < 1) {
      setFixedError("1개월 이상의 기간을 입력해 주세요.");
      return;
    }

    const draftItem: FixedExpenseItem = {
      id: `fixed-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
      title: newTitle.trim(),
      type: newType,
      principal,
      interestRate: rate,
      termMonths: months,
      repaymentType: newType === "loan" ? newRepaymentType : undefined,
      amount: 0,
    };
    draftItem.amount = computeFixedExpenseMonthlyAmount(draftItem);

    onChangePlan({
      ...plan,
      fixedExpenses: [...plan.fixedExpenses, draftItem],
    });
    setNewTitle("");
    setNewPrincipal("");
  };

  const handleUpdateFixedItem = (id: string, patch: Partial<FixedExpenseItem>) => {
    onChangePlan({
      ...plan,
      fixedExpenses: plan.fixedExpenses.map((item) => {
        if (item.id !== id) return item;
        const merged: FixedExpenseItem = { ...item, ...patch };
        merged.amount = computeFixedExpenseMonthlyAmount(merged);
        return merged;
      }),
    });
  };

  const handleDeleteFixed = (id: string) => {
    onChangePlan({
      ...plan,
      fixedExpenses: plan.fixedExpenses.filter((item) => item.id !== id),
    });
  };

  const handleApplyToBudget = () => {
    if (metrics.availableToSpend <= 0) return;
    onApplySpendableToBudget(metrics.availableToSpend);
    setAppliedNotice(true);
    window.setTimeout(() => setAppliedNotice(false), 2000);
  };

  const fixedSharePct =
    metrics.monthlyIncome > 0
      ? Math.round((metrics.totalFixedExpense / metrics.monthlyIncome) * 100)
      : 0;

  return (
    <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
      <div className="px-5 py-4 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900">
            월 수입 · 고정지출 &amp; 저축 목표 플래너
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            세후 연봉·인센티브와 월 수입을 각각 입력해 대출·할부·고정지출 차감 후 월별·연도별 순수 사용 금액과 저축 후 사용 가능 돈을 계산합니다.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleApplyToBudget}
            disabled={metrics.availableToSpend <= 0 || isSyncedWithLedger}
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:bg-slate-200 disabled:text-slate-600 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {appliedNotice || isSyncedWithLedger ? (
              <>
                <Check className="w-3.5 h-3.5" />
                <span>가계부와 연동됨 ({formatKrw(metrics.availableToSpend)})</span>
              </>
            ) : (
              <>
                <Link2 className="w-3.5 h-3.5" />
                <span>월별 저축 후 사용 가능 돈 가계부 연동</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onGoToLedger}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            <span>가계부 보기</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="lg:col-span-5 p-5 space-y-5">
          <div className="space-y-4">
            <div>
              <div className="flex items-baseline justify-between gap-2 mb-1.5">
                <label htmlFor="annual-income-input" className="text-xs font-semibold text-slate-700">
                  연봉 (세후 실수령액)
                </label>
                <span className="text-xs font-mono-num font-semibold text-slate-900">
                  {formatKrw(metrics.annualNetIncome)}
                </span>
              </div>
              <input
                id="annual-income-input"
                type="number"
                min={0}
                step={100000}
                value={metrics.annualNetIncome || ""}
                onChange={(e) => updateAnnualIncome(Number(e.target.value) || 0)}
                placeholder="36000000"
                className="w-full px-3 py-2 text-sm font-mono-num font-semibold text-right text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
              />
              <div className="mt-1.5 flex items-center justify-between gap-2 text-[11px]">
                <span className="text-slate-500">연봉 월 환산액 (연봉 ÷ 12)</span>
                <span className="font-mono-num font-semibold text-slate-700">
                  {formatKrw(metrics.annualMonthlyIncome)} / 월
                </span>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {[
                  { label: "-500만", delta: -5000000 },
                  { label: "-100만", delta: -1000000 },
                  { label: "+100만", delta: 1000000 },
                  { label: "+500만", delta: 5000000 },
                  { label: "+1,000만", delta: 10000000 },
                ].map((btn) => (
                  <button
                    key={btn.label}
                    type="button"
                    onClick={() => updateAnnualIncome(metrics.annualNetIncome + btn.delta)}
                    className="px-2 py-1 text-[11px] font-mono-num text-slate-700 bg-slate-100 hover:bg-slate-200 rounded transition-colors whitespace-nowrap shrink-0"
                  >
                    {btn.label}
                  </button>
                ))}
              </div>

              <div className="mt-3.5 pt-3 border-t border-slate-100">
                <div className="flex items-baseline justify-between gap-2 mb-1.5">
                  <label
                    htmlFor="annual-incentive-input"
                    className="text-xs font-semibold text-slate-700"
                  >
                    인센티브 (세후 성과급 · 보너스)
                  </label>
                  <span className="text-xs font-mono-num font-semibold text-slate-900">
                    {formatKrw(metrics.annualIncentive)}
                  </span>
                </div>
                <input
                  id="annual-incentive-input"
                  type="number"
                  min={0}
                  step={100000}
                  value={metrics.annualIncentive || ""}
                  onChange={(e) => updateAnnualIncentive(Number(e.target.value) || 0)}
                  placeholder="0"
                  className="w-full px-3 py-2 text-sm font-mono-num font-semibold text-right text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                />
                <div className="mt-2 flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => updateAnnualIncentive(0)}
                    className="px-2 py-1 text-[11px] text-slate-600 bg-slate-100 hover:bg-slate-200 rounded transition-colors whitespace-nowrap shrink-0"
                  >
                    초기화
                  </button>
                  {[
                    { label: "+100만", delta: 1000000 },
                    { label: "+300만", delta: 3000000 },
                    { label: "+500만", delta: 5000000 },
                    { label: "+1,000만", delta: 10000000 },
                  ].map((btn) => (
                    <button
                      key={btn.label}
                      type="button"
                      onClick={() => updateAnnualIncentive(metrics.annualIncentive + btn.delta)}
                      className="px-2 py-1 text-[11px] font-mono-num text-slate-700 bg-slate-100 hover:bg-slate-200 rounded transition-colors whitespace-nowrap shrink-0"
                    >
                      {btn.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-2.5 pt-2 border-t border-slate-100 space-y-1 text-[11px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">연봉 + 인센티브 합계</span>
                  <span className="font-mono-num font-semibold text-slate-900">
                    {formatKrw(metrics.totalAnnualIncome)}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500">연수입 월 환산액 (합계 ÷ 12)</span>
                  <span className="font-mono-num font-semibold text-slate-700">
                    {formatKrw(metrics.annualMonthlyIncome)} / 월
                  </span>
                </div>
              </div>
            </div>

            <div className="pt-4 border-t border-slate-200">
              <div className="flex items-baseline justify-between gap-2 mb-1.5">
                <label htmlFor="monthly-income-input" className="text-xs font-semibold text-slate-700">
                  월 수입 (세후 실수령액 · 별도 입력)
                </label>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => updateMonthlyIncome(metrics.annualMonthlyIncome)}
                    className="text-[11px] font-medium text-emerald-700 hover:underline whitespace-nowrap shrink-0"
                  >
                    연수입 ÷ 12 적용
                  </button>
                  <span aria-hidden="true" className="text-slate-300 text-xs">
                    ·
                  </span>
                  <span className="text-xs font-mono-num font-semibold text-slate-900">
                    {formatKrw(metrics.monthlyIncome)}
                  </span>
                </div>
              </div>
              <input
                id="monthly-income-input"
                type="number"
                min={0}
                step={10000}
                value={metrics.monthlyIncome || ""}
                onChange={(e) => updateMonthlyIncome(Number(e.target.value) || 0)}
                placeholder="3000000"
                className="w-full px-3 py-2 text-sm font-mono-num font-semibold text-right text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
              />
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {[
                  { label: "-50만", delta: -500000 },
                  { label: "-10만", delta: -100000 },
                  { label: "+10만", delta: 100000 },
                  { label: "+30만", delta: 300000 },
                  { label: "+50만", delta: 500000 },
                ].map((btn) => (
                  <button
                    key={btn.label}
                    type="button"
                    onClick={() => updateMonthlyIncome(metrics.monthlyIncome + btn.delta)}
                    className="px-2 py-1 text-[11px] font-mono-num text-slate-700 bg-slate-100 hover:bg-slate-200 rounded transition-colors whitespace-nowrap shrink-0"
                  >
                    {btn.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 space-y-3">
            <div>
              <label htmlFor="goal-title-input" className="block text-xs font-semibold text-slate-700 mb-1">
                모으고 싶은 목표 이름
              </label>
              <input
                id="goal-title-input"
                type="text"
                value={plan.savingsGoalTitle}
                onChange={(e) =>
                  onChangePlan({ ...plan, savingsGoalTitle: e.target.value })
                }
                placeholder="예: 비상금, 여행 자금, 전세 보증금"
                className="w-full px-3 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label htmlFor="goal-amount-input" className="block text-xs font-semibold text-slate-700 mb-1">
                  목표 금액 (원)
                </label>
                <input
                  id="goal-amount-input"
                  type="number"
                  min={0}
                  step={100000}
                  value={plan.savingsGoalAmount || ""}
                  onChange={(e) =>
                    onChangePlan({
                      ...plan,
                      savingsGoalAmount: Math.max(0, Math.round(Number(e.target.value) || 0)),
                    })
                  }
                  placeholder="10000000"
                  className="w-full px-3 py-2 text-sm font-mono-num font-semibold text-right text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                />
                <div className="mt-1 text-[11px] font-mono-num text-slate-500 text-right">
                  {formatKrw(plan.savingsGoalAmount)}
                </div>
              </div>

              <div>
                <label htmlFor="goal-months-input" className="block text-xs font-semibold text-slate-700 mb-1">
                  희망 목표 기간 (개월)
                </label>
                <input
                  id="goal-months-input"
                  type="number"
                  min={1}
                  max={360}
                  value={plan.savingsGoalMonths || ""}
                  onChange={(e) =>
                    onChangePlan({
                      ...plan,
                      savingsGoalMonths: Math.max(1, Math.round(Number(e.target.value) || 1)),
                    })
                  }
                  placeholder="12"
                  className="w-full px-3 py-2 text-sm font-mono-num font-semibold text-right text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/20 focus:border-emerald-600"
                />
                <div className="mt-1.5 flex items-center justify-end gap-1">
                  {[6, 12, 24, 36].map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => onChangePlan({ ...plan, savingsGoalMonths: m })}
                      className={`px-2 py-0.5 text-[11px] font-mono-num rounded transition-colors whitespace-nowrap shrink-0 ${
                        plan.savingsGoalMonths === m
                          ? "bg-slate-900 text-white"
                          : "bg-slate-100 text-slate-600 hover:bg-slate-200"
                      }`}
                    >
                      {m}개월
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <div className="pt-3 border-t border-slate-200 space-y-2 text-xs">
              <div className="flex items-baseline justify-between gap-2">
                <span className="text-slate-600 font-medium">
                  희망 기간({plan.savingsGoalMonths}개월) 월별 필요 저축액
                </span>
                <span className="font-mono-num font-bold text-slate-900">
                  {formatKrw(metrics.requiredMonthlySaving)} / 월
                </span>
              </div>

              <div className="flex items-baseline justify-between gap-2">
                <span className="text-slate-600 font-medium">
                  내 소비습관 맞춤 추천 월 저축액
                </span>
                <span className="font-mono-num font-bold text-emerald-700">
                  {formatKrw(recommendedMonthlySaving)} / 월
                </span>
              </div>

              <div className="flex items-baseline justify-between gap-2">
                <span className="text-slate-600 font-medium">
                  추천 저축 후 사용 가능한 돈
                </span>
                <span
                  className={`font-mono-num font-bold ${
                    recommendedPostSavingAvailable >= 0 ? "text-slate-900" : "text-rose-600"
                  }`}
                >
                  {formatKrw(recommendedPostSavingAvailable)} / 월
                </span>
              </div>

              <p className="text-[11px] text-slate-500 leading-relaxed">
                {recommendationBasis}
              </p>

              <div className="flex items-baseline justify-between gap-2 pt-1 border-t border-slate-100 text-[11px]">
                <span className="text-slate-500">희망 목표 대비 추천 저축 여력</span>
                <span
                  className={`font-mono-num font-semibold ${
                    savingDiff >= 0 ? "text-emerald-700" : "text-amber-700"
                  }`}
                >
                  {savingDiff >= 0
                    ? `+${formatKrw(savingDiff)}/월 여유`
                    : `${formatKrw(Math.abs(savingDiff))}/월 추가 절감 필요`}
                </span>
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-7 p-5 flex flex-col justify-between gap-4">
          <div>
            <div className="flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 mb-3">
              <div>
                <h3 className="text-xs font-semibold text-slate-700">
                  월 고정지출 내역 (일반 · 대출 · 할부 자동 계산)
                </h3>
                <p className="text-[11px] text-slate-500 mt-0.5 font-mono-num">
                  일반 {formatKrw(metrics.generalFixedTotal)} · 대출 {formatKrw(metrics.loanMonthlyTotal)} · 할부 {formatKrw(metrics.installmentMonthlyTotal)}
                </p>
              </div>
              <div className="text-left sm:text-right shrink-0">
                <div className="text-[11px] text-slate-500">달마다 나가는 고정지출 총합</div>
                <div className="text-sm font-bold font-mono-num text-slate-900">
                  {formatKrw(metrics.totalFixedExpense)}{" "}
                  <span className="text-xs font-normal text-slate-500">
                    (월 수입의 {fixedSharePct}%)
                  </span>
                </div>
              </div>
            </div>

            {plan.fixedExpenses.length === 0 ? (
              <div className="py-6 px-3 text-xs text-slate-500 bg-slate-50 border border-dashed border-slate-200 rounded-lg text-center">
                등록된 고정지출이 없습니다. 아래에서 일반 고정지출, 대출(원금·이자), 할부(금액·기간)를 추가해 주세요.
              </div>
            ) : (
              <div className="divide-y divide-slate-200 border-t border-b border-slate-200 max-h-[340px] overflow-y-auto">
                {plan.fixedExpenses.map((item) => {
                  const type = item.type ?? "general";
                  const monthlyAmt = computeFixedExpenseMonthlyAmount(item);
                  const loanDetail =
                    type === "loan"
                      ? computeLoanPaymentDetail(
                          item.principal ?? item.amount ?? 0,
                          item.interestRate ?? 0,
                          item.termMonths ?? 12,
                          item.repaymentType ?? "equal_payment"
                        )
                      : null;

                  return (
                    <div key={item.id} className="py-3 space-y-2">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 text-xs">
                            <span className="font-semibold text-slate-900 truncate">
                              {item.title}
                            </span>
                            <span aria-hidden="true" className="text-slate-300">
                              ·
                            </span>
                            <span className="text-slate-500 whitespace-nowrap shrink-0">
                              {type === "loan"
                                ? "대출"
                                : type === "installment"
                                ? "할부"
                                : "일반 고정"}
                            </span>
                          </div>

                          {type === "loan" && loanDetail && (
                            <p className="text-[11px] text-slate-500 font-mono-num mt-0.5">
                              원금 {formatKrw(item.principal ?? 0)} · 연{" "}
                              {item.interestRate ?? 0}% · {item.termMonths ?? 12}개월 ·{" "}
                              {item.repaymentType === "interest_only"
                                ? "이자만 납부"
                                : `원리금균등 (첫 달 원금 ${formatKrw(
                                    loanDetail.firstMonthPrincipal
                                  )} + 이자 ${formatKrw(loanDetail.firstMonthInterest)})`}
                            </p>
                          )}

                          {type === "installment" && (
                            <p className="text-[11px] text-slate-500 font-mono-num mt-0.5">
                              할부 총액 {formatKrw(item.principal ?? 0)} · {item.termMonths ?? 1}개월{" "}
                              {(item.interestRate ?? 0) > 0
                                ? `· 연 ${item.interestRate}%`
                                : "무이자"}
                            </p>
                          )}
                        </div>

                        <div className="flex items-center gap-2 shrink-0">
                          <div className="text-right">
                            <div className="text-xs font-bold font-mono-num text-slate-900">
                              {formatKrw(monthlyAmt)}/월
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleDeleteFixed(item.id)}
                            aria-label={`${item.title} 삭제`}
                            className="p-1 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      {type === "general" && (
                        <div className="flex items-center gap-2">
                          <label className="text-[11px] text-slate-500">월 금액</label>
                          <input
                            type="number"
                            min={0}
                            step={1000}
                            aria-label={`${item.title} 월 금액`}
                            value={item.amount}
                            onChange={(e) =>
                              handleUpdateFixedItem(item.id, {
                                amount: Math.max(0, Math.round(Number(e.target.value) || 0)),
                              })
                            }
                            className="w-32 px-2.5 py-1 text-xs font-mono-num font-semibold text-right text-slate-900 bg-slate-50 border border-slate-200 rounded focus:outline-none focus:border-emerald-600"
                          />
                          <span className="text-[11px] text-slate-500">원/월</span>
                        </div>
                      )}

                      {type === "loan" && (
                        <div className="flex flex-wrap items-center gap-2 text-[11px]">
                          <div className="flex items-center gap-1">
                            <span className="text-slate-500">원금</span>
                            <input
                              type="number"
                              min={0}
                              step={100000}
                              aria-label={`${item.title} 원금`}
                              value={item.principal ?? 0}
                              onChange={(e) =>
                                handleUpdateFixedItem(item.id, {
                                  principal: Math.max(0, Math.round(Number(e.target.value) || 0)),
                                })
                              }
                              className="w-28 px-2 py-1 font-mono-num text-right text-slate-900 bg-slate-50 border border-slate-200 rounded focus:outline-none focus:border-emerald-600"
                            />
                            <span className="text-slate-500">원</span>
                          </div>
                          <div className="flex items-center gap-1">
                            <span className="text-slate-500">연이자</span>
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step={0.1}
                              aria-label={`${item.title} 연이자`}
                              value={item.interestRate ?? 0}
                              onChange={(e) =>
                                handleUpdateFixedItem(item.id, {
                                  interestRate: Math.max(0, Number(e.target.value) || 0),
                                })
                              }
                              className="w-16 px-2 py-1 font-mono-num text-right text-slate-900 bg-slate-50 border border-slate-200 rounded focus:outline-none focus:border-emerald-600"
                            />
                            <span className="text-slate-500">%</span>
                          </div>
                          <div className="flex items-center gap-1">
                            <span className="text-slate-500">기간</span>
                            <input
                              type="number"
                              min={1}
                              max={600}
                              aria-label={`${item.title} 상환 기간`}
                              value={item.termMonths ?? 12}
                              onChange={(e) =>
                                handleUpdateFixedItem(item.id, {
                                  termMonths: Math.max(1, Math.round(Number(e.target.value) || 1)),
                                })
                              }
                              className="w-16 px-2 py-1 font-mono-num text-right text-slate-900 bg-slate-50 border border-slate-200 rounded focus:outline-none focus:border-emerald-600"
                            />
                            <span className="text-slate-500">개월</span>
                          </div>
                          <select
                            aria-label={`${item.title} 상환 방식`}
                            value={item.repaymentType ?? "equal_payment"}
                            onChange={(e) =>
                              handleUpdateFixedItem(item.id, {
                                repaymentType: e.target.value as LoanRepaymentType,
                              })
                            }
                            className="px-2 py-1 text-[11px] text-slate-800 bg-slate-50 border border-slate-200 rounded focus:outline-none focus:border-emerald-600"
                          >
                            <option value="equal_payment">원리금균등</option>
                            <option value="interest_only">이자만(만기일시)</option>
                          </select>
                        </div>
                      )}

                      {type === "installment" && (
                        <div className="flex flex-wrap items-center gap-2 text-[11px]">
                          <div className="flex items-center gap-1">
                            <span className="text-slate-500">할부금액</span>
                            <input
                              type="number"
                              min={0}
                              step={10000}
                              aria-label={`${item.title} 할부 금액`}
                              value={item.principal ?? 0}
                              onChange={(e) =>
                                handleUpdateFixedItem(item.id, {
                                  principal: Math.max(0, Math.round(Number(e.target.value) || 0)),
                                })
                              }
                              className="w-28 px-2 py-1 font-mono-num text-right text-slate-900 bg-slate-50 border border-slate-200 rounded focus:outline-none focus:border-emerald-600"
                            />
                            <span className="text-slate-500">원</span>
                          </div>
                          <div className="flex items-center gap-1">
                            <span className="text-slate-500">할부기간</span>
                            <input
                              type="number"
                              min={1}
                              max={120}
                              aria-label={`${item.title} 할부 기간`}
                              value={item.termMonths ?? 12}
                              onChange={(e) =>
                                handleUpdateFixedItem(item.id, {
                                  termMonths: Math.max(1, Math.round(Number(e.target.value) || 1)),
                                })
                              }
                              className="w-16 px-2 py-1 font-mono-num text-right text-slate-900 bg-slate-50 border border-slate-200 rounded focus:outline-none focus:border-emerald-600"
                            />
                            <span className="text-slate-500">개월</span>
                          </div>
                          <div className="flex items-center gap-1">
                            <span className="text-slate-500">연이자</span>
                            <input
                              type="number"
                              min={0}
                              max={100}
                              step={0.1}
                              aria-label={`${item.title} 할부 이자율`}
                              value={item.interestRate ?? 0}
                              onChange={(e) =>
                                handleUpdateFixedItem(item.id, {
                                  interestRate: Math.max(0, Number(e.target.value) || 0),
                                })
                              }
                              className="w-16 px-2 py-1 font-mono-num text-right text-slate-900 bg-slate-50 border border-slate-200 rounded focus:outline-none focus:border-emerald-600"
                            />
                            <span className="text-slate-500">%</span>
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          <form onSubmit={handleAddFixedExpense} className="pt-2 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: "loan", label: "대출 (원금·이자)" },
                    { id: "installment", label: "할부 (금액·기간)" },
                    { id: "general", label: "일반 고정지출" },
                  ] as { id: FixedExpenseType; label: string }[]
                ).map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => handleSelectNewType(tab.id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      newType === tab.id
                        ? "bg-white text-slate-900 shadow-sm"
                        : "text-slate-600 hover:text-slate-900"
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {newType === "loan" && typeof previewMonthlyOutflow === "object" && (
                <div className="text-xs font-mono-num text-slate-700">
                  자동 계산 월 상환액:{" "}
                  <strong className="text-emerald-700">
                    {formatKrw(previewMonthlyOutflow.monthlyPayment)}/월
                  </strong>
                </div>
              )}

              {newType === "installment" && typeof previewMonthlyOutflow === "number" && (
                <div className="text-xs font-mono-num text-slate-700">
                  자동 계산 월 할부금:{" "}
                  <strong className="text-emerald-700">
                    {formatKrw(previewMonthlyOutflow)}/월
                  </strong>
                </div>
              )}
            </div>

            {newType === "general" && (
              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="고정지출 항목 (예: 월세, 보험료, 통신비)"
                  className="flex-1 px-3 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
                />
                <input
                  type="number"
                  min={0}
                  step={1000}
                  value={newAmount}
                  onChange={(e) => setNewAmount(e.target.value)}
                  placeholder="월 금액 (원)"
                  className="w-full sm:w-36 px-3 py-2 text-xs font-mono-num text-right text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
                />
                <button
                  type="submit"
                  className="inline-flex items-center justify-center gap-1 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>추가</span>
                </button>
              </div>
            )}

            {newType === "loan" && (
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="대출명 (예: 주택담보대출, 신용대출)"
                  className="sm:col-span-4 px-3 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
                />
                <input
                  type="number"
                  min={0}
                  step={100000}
                  value={newPrincipal}
                  onChange={(e) => setNewPrincipal(e.target.value)}
                  placeholder="원금 (원)"
                  className="sm:col-span-3 px-3 py-2 text-xs font-mono-num text-right text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
                />
                <div className="sm:col-span-2 flex items-center bg-slate-50 border border-slate-200 rounded-lg px-2">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={0.1}
                    value={newInterestRate}
                    onChange={(e) => setNewInterestRate(e.target.value)}
                    placeholder="4.5"
                    aria-label="연 이자율"
                    className="w-full py-2 text-xs font-mono-num text-right text-slate-900 bg-transparent focus:outline-none"
                  />
                  <span className="text-[11px] text-slate-500 ml-1 shrink-0">%</span>
                </div>
                <div className="sm:col-span-3 flex items-center gap-1.5">
                  <div className="flex-1 flex items-center bg-slate-50 border border-slate-200 rounded-lg px-2">
                    <input
                      type="number"
                      min={1}
                      max={600}
                      value={newTermMonths}
                      onChange={(e) => setNewTermMonths(e.target.value)}
                      placeholder="36"
                      aria-label="상환 기간 개월"
                      className="w-full py-2 text-xs font-mono-num text-right text-slate-900 bg-transparent focus:outline-none"
                    />
                    <span className="text-[11px] text-slate-500 ml-1 shrink-0">개월</span>
                  </div>
                </div>
                <div className="sm:col-span-9 flex items-center justify-between gap-2 text-xs">
                  <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                    <button
                      type="button"
                      onClick={() => setNewRepaymentType("equal_payment")}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        newRepaymentType === "equal_payment"
                          ? "bg-white text-slate-900 shadow-sm"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      원리금균등 (원금+이자)
                    </button>
                    <button
                      type="button"
                      onClick={() => setNewRepaymentType("interest_only")}
                      className={`px-2.5 py-1 text-[11px] font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                        newRepaymentType === "interest_only"
                          ? "bg-white text-slate-900 shadow-sm"
                          : "text-slate-600 hover:text-slate-900"
                      }`}
                    >
                      만기일시 (이자만)
                    </button>
                  </div>
                  {typeof previewMonthlyOutflow === "object" && previewMonthlyOutflow.monthlyPayment > 0 && (
                    <span className="text-[11px] text-slate-500 font-mono-num hidden md:inline">
                      첫 달 원금 {formatKrw(previewMonthlyOutflow.firstMonthPrincipal)} + 이자{" "}
                      {formatKrw(previewMonthlyOutflow.firstMonthInterest)}
                    </span>
                  )}
                </div>
                <button
                  type="submit"
                  className="sm:col-span-3 inline-flex items-center justify-center gap-1 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>대출 추가</span>
                </button>
              </div>
            )}

            {newType === "installment" && (
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <input
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="할부 항목 (예: 노트북, 스마트폰, 가전)"
                  className="sm:col-span-4 px-3 py-2 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
                />
                <input
                  type="number"
                  min={0}
                  step={10000}
                  value={newPrincipal}
                  onChange={(e) => setNewPrincipal(e.target.value)}
                  placeholder="할부 총 금액 (원)"
                  className="sm:col-span-3 px-3 py-2 text-xs font-mono-num text-right text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
                />
                <div className="sm:col-span-2 flex items-center bg-slate-50 border border-slate-200 rounded-lg px-2">
                  <input
                    type="number"
                    min={1}
                    max={120}
                    value={newTermMonths}
                    onChange={(e) => setNewTermMonths(e.target.value)}
                    placeholder="12"
                    aria-label="할부 기간 개월"
                    className="w-full py-2 text-xs font-mono-num text-right text-slate-900 bg-transparent focus:outline-none"
                  />
                  <span className="text-[11px] text-slate-500 ml-1 shrink-0">개월</span>
                </div>
                <div className="sm:col-span-1 flex items-center bg-slate-50 border border-slate-200 rounded-lg px-1.5">
                  <input
                    type="number"
                    min={0}
                    max={100}
                    step={0.1}
                    value={newInterestRate}
                    onChange={(e) => setNewInterestRate(e.target.value)}
                    placeholder="0"
                    aria-label="할부 연 이자율"
                    className="w-full py-2 text-xs font-mono-num text-right text-slate-900 bg-transparent focus:outline-none"
                  />
                  <span className="text-[10px] text-slate-500 ml-0.5 shrink-0">%</span>
                </div>
                <button
                  type="submit"
                  className="sm:col-span-2 inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>할부 추가</span>
                </button>
              </div>
            )}

            {fixedError && <p className="text-xs text-rose-600 font-medium">{fixedError}</p>}
          </form>
        </div>
      </div>

      <div className="border-t border-slate-200 bg-slate-50/80 divide-y divide-slate-200">
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200">
          <div className="p-4 sm:p-5">
            <div className="text-xs font-medium text-slate-500">
              월별 순수 사용 가능 금액
            </div>
            <div
              className={`mt-1 text-xl font-bold font-mono-num ${
                metrics.netDisposableIncome >= 0 ? "text-slate-900" : "text-rose-600"
              }`}
            >
              {formatKrw(metrics.netDisposableIncome)}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 font-mono-num">
              월 수입 {formatKrw(metrics.monthlyIncome)} - 월 고정 {formatKrw(metrics.totalFixedExpense)}
            </div>
          </div>

          <div className="p-4 sm:p-5">
            <div className="text-xs font-medium text-slate-500">
              월별 저축 후 사용 가능 돈
            </div>
            <div
              className={`mt-1 text-xl font-bold font-mono-num ${
                metrics.availableToSpend >= 0 ? "text-slate-900" : "text-rose-600"
              }`}
            >
              {formatKrw(metrics.availableToSpend)}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 font-mono-num">
              변동지출 차감 잔여{" "}
              {metrics.remainingAfterSpent >= 0
                ? formatKrw(metrics.remainingAfterSpent)
                : `-${formatKrw(Math.abs(metrics.remainingAfterSpent))}`}
            </div>
            {metrics.availableToSpend > 0 && (
              <div className="mt-2">
                <button
                  type="button"
                  onClick={handleApplyToBudget}
                  disabled={isSyncedWithLedger}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-slate-200 bg-white text-slate-700 hover:border-emerald-600 hover:text-emerald-700 disabled:border-emerald-200 disabled:bg-emerald-50 disabled:text-emerald-700 transition-colors whitespace-nowrap shrink-0"
                >
                  {isSyncedWithLedger ? (
                    <>
                      <Check className="w-3 h-3" />
                      <span>가계부 예산 연동됨</span>
                    </>
                  ) : (
                    <>
                      <Link2 className="w-3 h-3" />
                      <span>가계부 예산에 연동하기</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>

          <div className="p-4 sm:p-5">
            <div className="text-xs font-medium text-slate-500">
              월별 고정 지출 (일반·대출·할부)
            </div>
            <div className="mt-1 text-xl font-bold font-mono-num text-slate-900">
              {formatKrw(metrics.totalFixedExpense)}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 font-mono-num">
              일반 {formatKrw(metrics.generalFixedTotal)} · 대출 {formatKrw(metrics.loanMonthlyTotal)} · 할부{" "}
              {formatKrw(metrics.installmentMonthlyTotal)}
            </div>
          </div>

          <div className="p-4 sm:p-5">
            <div className="text-xs font-medium text-slate-500">
              희망 기간({plan.savingsGoalMonths}개월) 월별 필요 저축액
            </div>
            <div className="mt-1 text-xl font-bold font-mono-num text-slate-900">
              {formatKrw(metrics.requiredMonthlySaving)}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 font-mono-num">
              {plan.savingsGoalTitle || "목표 저축"} {formatKrw(plan.savingsGoalAmount)} 기준
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 divide-y sm:divide-y-0 sm:divide-x divide-slate-200 bg-white">
          <div className="p-4 sm:p-5">
            <div className="text-xs font-medium text-slate-500">
              연도별 순수 사용 가능 금액
            </div>
            <div
              className={`mt-1 text-xl font-bold font-mono-num ${
                metrics.annualTotalNetDisposableIncome >= 0 ? "text-slate-900" : "text-rose-600"
              }`}
            >
              {formatKrw(metrics.annualTotalNetDisposableIncome)}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 font-mono-num">
              {metrics.annualIncentive > 0
                ? `총 연수입(연봉+인센티브) ${formatKrw(metrics.totalAnnualIncome)} - 연 고정 ${formatKrw(metrics.annualTotalFixedExpense)}`
                : `세후 연봉 ${formatKrw(metrics.annualNetIncome)} - 연 고정 ${formatKrw(metrics.annualTotalFixedExpense)}`}
            </div>
          </div>

          <div className="p-4 sm:p-5">
            <div className="text-xs font-medium text-slate-500">
              연도별 저축 후 사용 가능 돈
            </div>
            <div
              className={`mt-1 text-xl font-bold font-mono-num ${
                metrics.annualTotalAvailableToSpend >= 0 ? "text-slate-900" : "text-rose-600"
              }`}
            >
              {formatKrw(metrics.annualTotalAvailableToSpend)}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 font-mono-num">
              연 저축 {formatKrw(metrics.requiredMonthlySaving * 12)} 제외 · 월 환산{" "}
              {formatKrw(metrics.annualAvailableToSpend)}/월
            </div>
          </div>

          <div className="p-4 sm:p-5">
            <div className="text-xs font-medium text-slate-500">
              연도별 고정 지출 (월 고정 × 12)
            </div>
            <div className="mt-1 text-xl font-bold font-mono-num text-slate-900">
              {formatKrw(metrics.annualTotalFixedExpense)}
            </div>
            <div className="mt-1 text-[11px] text-slate-500 font-mono-num">
              월 {formatKrw(metrics.totalFixedExpense)} × 12개월 기준
            </div>
          </div>

          <div className="p-4 sm:p-5">
            <div className="text-xs font-medium text-slate-500">
              내 소비습관 맞춤 추천 월 저축액
            </div>
            <div className="mt-1 text-xl font-bold font-mono-num text-emerald-700">
              {formatKrw(recommendedMonthlySaving)}/월
            </div>
            <div
              className={`mt-1.5 text-xs font-semibold font-mono-num ${
                recommendedPostSavingAvailable >= 0 ? "text-slate-800" : "text-rose-600"
              }`}
            >
              추천 저축 후 사용 가능한 돈 {formatKrw(recommendedPostSavingAvailable)}/월
            </div>
            <div className="mt-0.5 text-[11px] text-slate-500 font-mono-num">
              연간 {formatKrw(recommendedMonthlySaving * 12)} 저축 · 지출 패턴 자동 산출
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
