import {
  CashflowMetrics,
  ExpenseCategory,
  ExpenseItem,
  FinancialPlan,
  FixedExpenseItem,
  LoanRepaymentType,
} from "../types";

export interface LoanPaymentDetail {
  monthlyPayment: number;
  firstMonthPrincipal: number;
  firstMonthInterest: number;
  totalInterest: number;
}

export function computeLoanPaymentDetail(
  principal: number,
  annualInterestRate: number,
  termMonths: number,
  repaymentType: LoanRepaymentType = "equal_payment"
): LoanPaymentDetail {
  const safePrincipal = Math.max(0, Math.round(principal || 0));
  const safeRate = Math.max(0, Number(annualInterestRate) || 0);
  const safeMonths = Math.max(1, Math.round(termMonths || 1));

  if (safePrincipal === 0) {
    return {
      monthlyPayment: 0,
      firstMonthPrincipal: 0,
      firstMonthInterest: 0,
      totalInterest: 0,
    };
  }

  const monthlyRate = safeRate / 100 / 12;

  if (repaymentType === "interest_only") {
    const monthlyInterest = Math.round(safePrincipal * monthlyRate);
    return {
      monthlyPayment: monthlyInterest,
      firstMonthPrincipal: 0,
      firstMonthInterest: monthlyInterest,
      totalInterest: monthlyInterest * safeMonths,
    };
  }

  if (monthlyRate === 0) {
    const monthlyPayment = Math.ceil(safePrincipal / safeMonths);
    return {
      monthlyPayment,
      firstMonthPrincipal: monthlyPayment,
      firstMonthInterest: 0,
      totalInterest: 0,
    };
  }

  const factor = Math.pow(1 + monthlyRate, safeMonths);
  const exactMonthly = (safePrincipal * monthlyRate * factor) / (factor - 1);
  const monthlyPayment = Math.round(exactMonthly);
  const firstMonthInterest = Math.round(safePrincipal * monthlyRate);
  const firstMonthPrincipal = Math.max(0, monthlyPayment - firstMonthInterest);
  const totalInterest = Math.max(0, monthlyPayment * safeMonths - safePrincipal);

  return {
    monthlyPayment,
    firstMonthPrincipal,
    firstMonthInterest,
    totalInterest,
  };
}

export function computeInstallmentMonthlyPayment(
  totalAmount: number,
  termMonths: number,
  annualInterestRate = 0
): number {
  const safeAmount = Math.max(0, Math.round(totalAmount || 0));
  const safeMonths = Math.max(1, Math.round(termMonths || 1));
  const safeRate = Math.max(0, Number(annualInterestRate) || 0);
  if (safeAmount === 0) return 0;
  if (safeRate === 0) {
    return Math.ceil(safeAmount / safeMonths);
  }
  return computeLoanPaymentDetail(safeAmount, safeRate, safeMonths, "equal_payment").monthlyPayment;
}

export function computeFixedExpenseMonthlyAmount(item: FixedExpenseItem): number {
  const type = item.type ?? "general";
  if (type === "loan") {
    return computeLoanPaymentDetail(
      item.principal ?? item.amount ?? 0,
      item.interestRate ?? 0,
      item.termMonths ?? 12,
      item.repaymentType ?? "equal_payment"
    ).monthlyPayment;
  }
  if (type === "installment") {
    return computeInstallmentMonthlyPayment(
      item.principal ?? item.amount ?? 0,
      item.termMonths ?? 1,
      item.interestRate ?? 0
    );
  }
  return Math.max(0, Math.round(item.amount || 0));
}

export function normalizeFinancialPlan(
  raw: Partial<FinancialPlan> | null | undefined,
  fallback: FinancialPlan
): FinancialPlan {
  if (!raw || typeof raw !== "object") {
    return fallback;
  }

  const rawAnnual = Number(raw.annualNetIncome);
  const rawIncentive = Number(raw.annualIncentive);
  const rawMonthly = Number(raw.monthlyIncome);
  const annualNetIncome =
    Number.isFinite(rawAnnual) && rawAnnual >= 0
      ? Math.round(rawAnnual)
      : Number.isFinite(rawMonthly) && rawMonthly >= 0
      ? Math.round(rawMonthly * 12)
      : fallback.annualNetIncome;
  const annualIncentive =
    Number.isFinite(rawIncentive) && rawIncentive >= 0
      ? Math.round(rawIncentive)
      : fallback.annualIncentive ?? 0;
  const monthlyIncome =
    Number.isFinite(rawMonthly) && rawMonthly >= 0
      ? Math.round(rawMonthly)
      : Math.round(annualNetIncome / 12);

  const fixedExpenses: FixedExpenseItem[] = Array.isArray(raw.fixedExpenses)
    ? raw.fixedExpenses.map((item, idx) => {
        const type =
          item?.type === "loan" || item?.type === "installment" || item?.type === "general"
            ? item.type
            : "general";
        const normalized: FixedExpenseItem = {
          id: String(item?.id || `fixed-${idx}-${Date.now()}`),
          title: typeof item?.title === "string" ? item.title : "고정지출",
          type,
          amount: Math.max(0, Math.round(Number(item?.amount) || 0)),
          principal:
            item?.principal !== undefined ? Math.max(0, Math.round(Number(item.principal) || 0)) : undefined,
          interestRate:
            item?.interestRate !== undefined ? Math.max(0, Number(item.interestRate) || 0) : undefined,
          termMonths:
            item?.termMonths !== undefined
              ? Math.max(1, Math.round(Number(item.termMonths) || 1))
              : undefined,
          repaymentType:
            item?.repaymentType === "interest_only" || item?.repaymentType === "equal_payment"
              ? item.repaymentType
              : undefined,
        };
        normalized.amount = computeFixedExpenseMonthlyAmount(normalized);
        return normalized;
      })
    : fallback.fixedExpenses;

  return {
    annualNetIncome,
    annualIncentive,
    monthlyIncome,
    fixedExpenses,
    savingsGoalTitle:
      typeof raw.savingsGoalTitle === "string" ? raw.savingsGoalTitle : fallback.savingsGoalTitle,
    savingsGoalAmount: Math.max(
      0,
      Math.round(Number(raw.savingsGoalAmount ?? fallback.savingsGoalAmount) || 0)
    ),
    savingsGoalMonths: Math.max(
      1,
      Math.round(Number(raw.savingsGoalMonths ?? fallback.savingsGoalMonths) || 1)
    ),
  };
}

const DISCRETIONARY_CATEGORIES = new Set<string>([
  "배달·외식",
  "카페·간식",
  "쇼핑·의류",
  "문화·여가",
  "구독·통신",
]);

export function calculateCashflowMetrics(
  plan: FinancialPlan,
  totalVariableSpent: number,
  monthlyBudget?: number,
  expenses: ExpenseItem[] = []
): CashflowMetrics {
  const annualNetIncome = Math.max(
    0,
    Math.round(
      plan.annualNetIncome !== undefined
        ? plan.annualNetIncome
        : (plan.monthlyIncome || 0) * 12
    )
  );
  const annualIncentive = Math.max(0, Math.round(plan.annualIncentive || 0));
  const totalAnnualIncome = annualNetIncome + annualIncentive;
  const annualMonthlyIncome = Math.round(totalAnnualIncome / 12);
  const monthlyIncome = Math.max(
    0,
    Math.round(
      plan.monthlyIncome !== undefined ? plan.monthlyIncome : Math.round(annualNetIncome / 12)
    )
  );

  let generalFixedTotal = 0;
  let loanMonthlyTotal = 0;
  let installmentMonthlyTotal = 0;

  for (const item of plan.fixedExpenses) {
    const monthlyAmt = computeFixedExpenseMonthlyAmount(item);
    const t = item.type ?? "general";
    if (t === "loan") {
      loanMonthlyTotal += monthlyAmt;
    } else if (t === "installment") {
      installmentMonthlyTotal += monthlyAmt;
    } else {
      generalFixedTotal += monthlyAmt;
    }
  }

  const totalFixedExpense = generalFixedTotal + loanMonthlyTotal + installmentMonthlyTotal;
  const annualTotalFixedExpense = totalFixedExpense * 12;
  const netDisposableIncome = monthlyIncome - totalFixedExpense;
  const months = Math.max(1, Math.round(plan.savingsGoalMonths || 1));
  const goalAmount = Math.max(0, Math.round(plan.savingsGoalAmount || 0));
  const requiredMonthlySaving = goalAmount > 0 ? Math.ceil(goalAmount / months) : 0;
  const availableToSpend = netDisposableIncome - requiredMonthlySaving;
  const safeSpent = Math.round(totalVariableSpent || 0);
  const remainingAfterSpent = availableToSpend - safeSpent;
  const projectedMonthlySaving = netDisposableIncome - safeSpent;
  const estimatedMonthsToGoal =
    goalAmount > 0 && projectedMonthlySaving > 0
      ? Math.ceil(goalAmount / projectedMonthlySaving)
      : null;

  const safeBudget = Math.max(0, Math.round(monthlyBudget ?? 0));
  const budgetBasedMonthlySaving = netDisposableIncome - safeBudget;
  const budgetBasedMonthsToGoal =
    goalAmount > 0 && budgetBasedMonthlySaving > 0
      ? Math.ceil(goalAmount / budgetBasedMonthlySaving)
      : null;

  const annualNetDisposableIncome = annualMonthlyIncome - totalFixedExpense;
  const annualTotalNetDisposableIncome = totalAnnualIncome - annualTotalFixedExpense;
  const annualAvailableToSpend = annualNetDisposableIncome - requiredMonthlySaving;
  const annualTotalAvailableToSpend = annualTotalNetDisposableIncome - requiredMonthlySaving * 12;
  const annualRemainingAfterSpent = annualAvailableToSpend - safeSpent;
  const annualProjectedMonthlySaving = annualNetDisposableIncome - safeSpent;
  const annualEstimatedMonthsToGoal =
    goalAmount > 0 && annualProjectedMonthlySaving > 0
      ? Math.ceil(goalAmount / annualProjectedMonthlySaving)
      : null;
  const annualBudgetMonthlySaving = annualNetDisposableIncome - safeBudget;
  const annualBudgetBasedMonthsToGoal =
    goalAmount > 0 && annualBudgetMonthlySaving > 0
      ? Math.ceil(goalAmount / annualBudgetMonthlySaving)
      : null;

  let habitSaveableEstimate = 0;
  let habitRecommendedMonthlySaving = 0;
  let habitRecommendationBasis = "";

  if (netDisposableIncome <= 0) {
    habitRecommendedMonthlySaving = 0;
    habitSaveableEstimate = 0;
    habitRecommendationBasis =
      "고정지출이 월 수입 이상이므로 대출·할부 또는 고정지출 조정이 먼저 필요합니다.";
  } else if (expenses.length > 0 && safeSpent > 0) {
    const categoryTotals: Record<string, number> = {};
    let discretionarySpent = 0;
    for (const exp of expenses) {
      categoryTotals[exp.category] = (categoryTotals[exp.category] || 0) + exp.amount;
      if (DISCRETIONARY_CATEGORIES.has(exp.category)) {
        discretionarySpent += exp.amount;
      }
    }

    const topDiscretionary = Object.entries(categoryTotals)
      .filter(([cat]) => DISCRETIONARY_CATEGORIES.has(cat))
      .sort((a, b) => b[1] - a[1])
      .slice(0, 2)
      .map(([cat]) => cat);

    const rawSaveable =
      discretionarySpent > 0
        ? Math.min(Math.round(discretionarySpent * 0.3), Math.round(safeSpent * 0.4))
        : Math.round(safeSpent * 0.15);
    habitSaveableEstimate = Math.max(0, Math.round(rawSaveable / 10000) * 10000);
    const adjustedSpend = Math.max(0, safeSpent - habitSaveableEstimate);
    const rawRec = Math.max(0, Math.min(netDisposableIncome, netDisposableIncome - adjustedSpend));
    habitRecommendedMonthlySaving = Math.round(rawRec / 10000) * 10000;

    if (topDiscretionary.length > 0 && habitSaveableEstimate > 0) {
      habitRecommendationBasis = `${topDiscretionary.join("·")} 등 선택지출에서 월 ${formatKrw(
        habitSaveableEstimate
      )} 절감을 반영한 추천 저축액입니다.`;
    } else if (habitRecommendedMonthlySaving > 0) {
      habitRecommendationBasis = `현재 변동지출(${formatKrw(
        safeSpent
      )}) 패턴 기준 무리 없이 유지 가능한 월 저축액입니다.`;
    } else {
      habitRecommendationBasis = `현재 지출이 순수 사용 금액을 초과해 선택지출을 추가로 줄여야 저축이 가능합니다.`;
    }
  } else {
    const baselineSpend =
      safeBudget > 0 ? Math.round(safeBudget * 0.9) : Math.round(netDisposableIncome * 0.6);
    const rawRec = Math.max(0, Math.min(netDisposableIncome, netDisposableIncome - baselineSpend));
    habitRecommendedMonthlySaving = Math.round(rawRec / 10000) * 10000;
    habitSaveableEstimate = safeBudget > 0 ? Math.max(0, safeBudget - baselineSpend) : 0;
    habitRecommendationBasis =
      "이번 달 지출 내역을 입력하면 소비 패턴에 맞춰 추천 저축액이 더 정교하게 조정됩니다.";
  }

  return {
    annualNetIncome,
    annualIncentive,
    totalAnnualIncome,
    annualMonthlyIncome,
    monthlyIncome,
    totalFixedExpense,
    annualTotalFixedExpense,
    generalFixedTotal,
    loanMonthlyTotal,
    installmentMonthlyTotal,
    netDisposableIncome,
    requiredMonthlySaving,
    availableToSpend,
    remainingAfterSpent,
    projectedMonthlySaving,
    estimatedMonthsToGoal,
    budgetBasedMonthlySaving,
    budgetBasedMonthsToGoal,
    annualNetDisposableIncome,
    annualTotalNetDisposableIncome,
    annualAvailableToSpend,
    annualTotalAvailableToSpend,
    annualRemainingAfterSpent,
    annualProjectedMonthlySaving,
    annualEstimatedMonthsToGoal,
    annualBudgetBasedMonthsToGoal,
    habitRecommendedMonthlySaving,
    habitSaveableEstimate,
    habitRecommendationBasis,
  };
}

export function formatDurationMonths(months: number): string {
  const safe = Math.max(1, Math.round(months));
  const years = Math.floor(safe / 12);
  const rem = safe % 12;
  if (years === 0) return `${safe}개월`;
  if (rem === 0) return `${safe}개월 (${years}년)`;
  return `${safe}개월 (${years}년 ${rem}개월)`;
}

export function addMonthsToMonthLabel(baseYm: string, monthsToAdd: number): string {
  const [yStr, mStr] = baseYm.split("-");
  const y = Number(yStr);
  const m = Number(mStr);
  if (!y || !m) return "";
  const total = y * 12 + (m - 1) + Math.max(1, Math.round(monthsToAdd));
  const targetYear = Math.floor(total / 12);
  const targetMonth = (total % 12) + 1;
  return `${targetYear}년 ${targetMonth}월`;
}

export function formatKrw(amount: number): string {
  return `${Math.round(amount).toLocaleString("ko-KR")}원`;
}

export function formatWonSymbol(amount: number): string {
  return `₩${Math.round(amount).toLocaleString("ko-KR")}`;
}

export function formatMonthLabel(ym: string): string {
  const [year, month] = ym.split("-");
  if (!year || !month) return ym;
  return `${year}년 ${Number(month)}월`;
}

export function formatDateWithDay(dateStr: string): string {
  const d = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(d.getTime())) return dateStr;
  const days = ["일", "월", "화", "수", "목", "금", "토"];
  const [, month, day] = dateStr.split("-");
  return `${Number(month)}월 ${Number(day)}일 (${days[d.getDay()]})`;
}

export const CATEGORY_COLOR_DOT: Record<ExpenseCategory, string> = {
  "식비": "bg-emerald-600",
  "배달·외식": "bg-rose-600",
  "카페·간식": "bg-amber-600",
  "쇼핑·의류": "bg-indigo-600",
  "생활·마트": "bg-teal-600",
  "교통·차량": "bg-sky-600",
  "구독·통신": "bg-slate-600",
  "문화·여가": "bg-violet-600",
  "건강·의료": "bg-cyan-600",
  "기타": "bg-zinc-500",
};

export const CATEGORY_BAR_HEX: Record<ExpenseCategory, string> = {
  "식비": "#059669",
  "배달·외식": "#E11D48",
  "카페·간식": "#D97706",
  "쇼핑·의류": "#4F46E5",
  "생활·마트": "#0D9488",
  "교통·차량": "#0284C7",
  "구독·통신": "#475569",
  "문화·여가": "#7C3AED",
  "건강·의료": "#0891B2",
  "기타": "#71717A",
};

export function exportExpensesToCsv(expenses: ExpenseItem[], month: string) {
  const header = ["날짜", "카테고리", "지출 내역", "금액(원)", "메모"];
  const rows = [...expenses]
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((e) => [
      e.date,
      e.category,
      `"${e.title.replace(/"/g, '""')}"`,
      String(e.amount),
      `"${(e.memo || "").replace(/"/g, '""')}"`,
    ]);

  const csvContent = "\uFEFF" + [header.join(","), ...rows.map((r) => r.join(","))].join("\n");
  const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `savenote-ledger-${month}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}
