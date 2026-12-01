export const EXPENSE_CATEGORIES = [
  "식비",
  "배달·외식",
  "카페·간식",
  "쇼핑·의류",
  "생활·마트",
  "교통·차량",
  "구독·통신",
  "문화·여가",
  "건강·의료",
  "기타",
] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

export interface ExpenseItem {
  id: string;
  date: string; // YYYY-MM-DD
  title: string;
  category: ExpenseCategory;
  amount: number;
  memo?: string;
}

export type FixedExpenseType = "general" | "loan" | "installment";

export type LoanRepaymentType = "equal_payment" | "interest_only";

export interface FixedExpenseItem {
  id: string;
  title: string;
  type?: FixedExpenseType;
  amount: number; // 월 납부액 (일반은 직접 입력, 대출/할부는 자동 계산값)
  principal?: number; // 대출 원금 또는 할부 총 금액
  interestRate?: number; // 연 이자율 (%)
  termMonths?: number; // 상환/할부 기간 (개월)
  repaymentType?: LoanRepaymentType; // 대출 상환 방식
}

export interface FinancialPlan {
  annualNetIncome: number; // 세후 연봉
  annualIncentive?: number; // 세후 인센티브 (성과급/보너스)
  monthlyIncome: number; // 세후 월 수입
  fixedExpenses: FixedExpenseItem[];
  savingsGoalTitle: string;
  savingsGoalAmount: number;
  savingsGoalMonths: number;
}

export interface CashflowMetrics {
  annualNetIncome: number;
  annualIncentive: number;
  totalAnnualIncome: number;
  annualMonthlyIncome: number;
  monthlyIncome: number;
  totalFixedExpense: number;
  annualTotalFixedExpense: number;
  generalFixedTotal: number;
  loanMonthlyTotal: number;
  installmentMonthlyTotal: number;
  netDisposableIncome: number;
  requiredMonthlySaving: number;
  availableToSpend: number;
  remainingAfterSpent: number;
  projectedMonthlySaving: number;
  estimatedMonthsToGoal: number | null;
  budgetBasedMonthlySaving: number;
  budgetBasedMonthsToGoal: number | null;
  annualNetDisposableIncome: number;
  annualTotalNetDisposableIncome: number;
  annualAvailableToSpend: number;
  annualTotalAvailableToSpend: number;
  annualRemainingAfterSpent: number;
  annualProjectedMonthlySaving: number;
  annualEstimatedMonthsToGoal: number | null;
  annualBudgetBasedMonthsToGoal: number | null;
  habitRecommendedMonthlySaving: number;
  habitSaveableEstimate: number;
  habitRecommendationBasis: string;
}

export interface CashflowAnalysis {
  goalReachabilityStatus: "달성 여유" | "적정" | "주의" | "목표 미달 위험";
  recommendedMonthlySaving?: number;
  savingRecommendationReason?: string;
  cashflowDiagnosis: string;
  goalAchievementAdvice: string;
}

export interface HabitItem {
  title: string;
  patternDetail: string;
  impactLevel: "높음" | "보통" | "낮음";
  evidenceDates: string;
}

export interface OverspendingArea {
  category: string;
  spentAmount: number;
  recommendedCap: number;
  excessAmount: number;
  reason: string;
  triggerItems: string[];
}

export interface SavingStrategy {
  title: string;
  category: string;
  expectedMonthlySaving: number;
  difficulty: "쉬움" | "보통" | "도전";
  actionStep: string;
}

export interface AiAnalysisPayload {
  headlineSummary: string;
  spendingPersona: string;
  monthlySaveableAmount: number;
  saveableBasis: string;
  cashflowAnalysis?: CashflowAnalysis;
  habitAnalysis: HabitItem[];
  overspendingAreas: OverspendingArea[];
  savingStrategies: SavingStrategy[];
  immediateActions: string[];
}

export interface AiAnalysisResponse {
  analyzedAt: string;
  stats: {
    totalSpent: number;
    monthlyBudget: number;
    transactionCount: number;
    cashflow?: CashflowMetrics;
  };
  analysis: AiAnalysisPayload;
}

export type ActiveTab = "ledger" | "budget" | "cashflow" | "analysis";
