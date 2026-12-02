import { Loader2, Sparkles } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";
import { AiAnalysisView } from "./components/AiAnalysisView";
import { BudgetSettingsView } from "./components/BudgetSettingsView";
import { CashflowGoalSection } from "./components/CashflowGoalSection";
import { Footer } from "./components/Footer";
import { LedgerView } from "./components/LedgerView";
import { Sidebar } from "./components/Sidebar";
import {
  DEFAULT_CATEGORY_BUDGETS,
  DEFAULT_FINANCIAL_PLAN,
  DEFAULT_MONTHLY_BUDGET,
  SAMPLE_EXPENSES,
} from "./data/sampleExpenses";
import {
  ActiveTab,
  AiAnalysisResponse,
  ExpenseCategory,
  ExpenseItem,
  FinancialPlan,
} from "./types";
import {
  calculateCashflowMetrics,
  formatMonthLabel,
  normalizeFinancialPlan,
} from "./utils/format";

const STORAGE_KEYS = {
  expenses: "savenote_expenses_v1",
  monthlyBudget: "savenote_monthly_budget_v1",
  categoryBudgets: "savenote_category_budgets_v1",
  financialPlan: "savenote_financial_plan_v1",
  analysisByMonth: "savenote_analysis_by_month_v1",
  checkedStrategies: "savenote_checked_strategies_v1",
};

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>("ledger");
  const [selectedMonth, setSelectedMonth] = useState<string>("2026-11");

  const [expenses, setExpenses] = useState<ExpenseItem[]>(() =>
    loadJson<ExpenseItem[]>(STORAGE_KEYS.expenses, SAMPLE_EXPENSES)
  );
  const [monthlyBudget, setMonthlyBudget] = useState<number>(() =>
    loadJson<number>(STORAGE_KEYS.monthlyBudget, DEFAULT_MONTHLY_BUDGET)
  );
  const [categoryBudgets, setCategoryBudgets] = useState<Record<ExpenseCategory, number>>(() =>
    loadJson<Record<ExpenseCategory, number>>(
      STORAGE_KEYS.categoryBudgets,
      DEFAULT_CATEGORY_BUDGETS
    )
  );
  const [financialPlan, setFinancialPlan] = useState<FinancialPlan>(() =>
    normalizeFinancialPlan(
      loadJson<Partial<FinancialPlan>>(STORAGE_KEYS.financialPlan, DEFAULT_FINANCIAL_PLAN),
      DEFAULT_FINANCIAL_PLAN
    )
  );
  const [analysisByMonth, setAnalysisByMonth] = useState<Record<string, AiAnalysisResponse>>(() =>
    loadJson<Record<string, AiAnalysisResponse>>(STORAGE_KEYS.analysisByMonth, {})
  );
  const [checkedStrategies, setCheckedStrategies] = useState<string[]>(() =>
    loadJson<string[]>(STORAGE_KEYS.checkedStrategies, [])
  );

  const [dirtyMonths, setDirtyMonths] = useState<Record<string, boolean>>({});
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.expenses, JSON.stringify(expenses));
    } catch {
      // Ignore storage quota errors
    }
  }, [expenses]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.monthlyBudget, String(monthlyBudget));
    } catch {
      // Ignore
    }
  }, [monthlyBudget]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.categoryBudgets, JSON.stringify(categoryBudgets));
    } catch {
      // Ignore
    }
  }, [categoryBudgets]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.financialPlan, JSON.stringify(financialPlan));
    } catch {
      // Ignore
    }
  }, [financialPlan]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.analysisByMonth, JSON.stringify(analysisByMonth));
    } catch {
      // Ignore
    }
  }, [analysisByMonth]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.checkedStrategies, JSON.stringify(checkedStrategies));
    } catch {
      // Ignore
    }
  }, [checkedStrategies]);

  const availableMonths = useMemo(() => {
    const monthSet = new Set<string>(["2026-12", "2026-11", "2026-10"]);
    for (const exp of expenses) {
      if (/^\d{4}-\d{2}/.test(exp.date)) {
        monthSet.add(exp.date.slice(0, 7));
      }
    }
    return Array.from(monthSet).sort((a, b) => b.localeCompare(a));
  }, [expenses]);

  const monthExpenses = useMemo(
    () => expenses.filter((e) => e.date.startsWith(selectedMonth)),
    [expenses, selectedMonth]
  );

  const totalSpent = useMemo(
    () => monthExpenses.reduce((sum, e) => sum + e.amount, 0),
    [monthExpenses]
  );

  const cashflowMetrics = useMemo(
    () => calculateCashflowMetrics(financialPlan, totalSpent, monthlyBudget, monthExpenses),
    [financialPlan, totalSpent, monthlyBudget, monthExpenses]
  );

  const markMonthDirty = useCallback((ym: string) => {
    setDirtyMonths((prev) => ({ ...prev, [ym]: true }));
  }, []);

  const handleAddExpense = (item: Omit<ExpenseItem, "id">) => {
    const newItem: ExpenseItem = {
      ...item,
      id: `exp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    };
    setExpenses((prev) => [newItem, ...prev]);
    const ym = item.date.slice(0, 7);
    if (ym && ym !== selectedMonth && /^\d{4}-\d{2}$/.test(ym)) {
      setSelectedMonth(ym);
    }
    markMonthDirty(ym || selectedMonth);
  };

  const handleAddMultipleExpenses = (items: Omit<ExpenseItem, "id">[]) => {
    const created: ExpenseItem[] = items.map((item, idx) => ({
      ...item,
      id: `exp-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
    }));
    setExpenses((prev) => [...created, ...prev]);
    for (const it of created) {
      markMonthDirty(it.date.slice(0, 7));
    }
  };

  const handleUpdateExpense = (updated: ExpenseItem) => {
    setExpenses((prev) => prev.map((e) => (e.id === updated.id ? updated : e)));
    markMonthDirty(updated.date.slice(0, 7));
  };

  const handleDeleteExpense = (id: string) => {
    const target = expenses.find((e) => e.id === id);
    setExpenses((prev) => prev.filter((e) => e.id !== id));
    if (target) {
      markMonthDirty(target.date.slice(0, 7));
    }
  };

  const handleClearMonth = () => {
    setExpenses((prev) => prev.filter((e) => !e.date.startsWith(selectedMonth)));
    markMonthDirty(selectedMonth);
  };

  const handleRestoreSample = () => {
    setExpenses((prev) => {
      const others = prev.filter((e) => !e.date.startsWith("2026-11"));
      return [...SAMPLE_EXPENSES, ...others];
    });
    setSelectedMonth("2026-11");
    markMonthDirty("2026-11");
  };

  const handleSaveCategoryBudgets = (nextCategories: Record<ExpenseCategory, number>) => {
    setCategoryBudgets(nextCategories);
    markMonthDirty(selectedMonth);
  };

  const handleResetCategoryDefaults = () => {
    setCategoryBudgets(DEFAULT_CATEGORY_BUDGETS);
    markMonthDirty(selectedMonth);
  };

  const handleToggleStrategy = (title: string) => {
    setCheckedStrategies((prev) =>
      prev.includes(title) ? prev.filter((t) => t !== title) : [...prev, title]
    );
  };

  const runAiAnalysis = useCallback(async () => {
    setActiveTab("analysis");
    if (monthExpenses.length === 0) return;

    setIsAnalyzing(true);
    setAnalysisError(null);

    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 140000);

    try {
      let data: { error?: string; analysis?: unknown } | null = null;
      let lastResStatus = 0;

      for (let attempt = 0; attempt < 2; attempt++) {
        if (attempt > 0) {
          await new Promise((resolve) => window.setTimeout(resolve, 2500));
        }
        const res = await fetch("/api/analyze", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            month: selectedMonth,
            monthlyBudget,
            categoryBudgets,
            financialPlan,
            expenses: monthExpenses,
          }),
        });

        lastResStatus = res.status;
        const rawText = await res.text();
        try {
          data = rawText ? (JSON.parse(rawText) as { error?: string; analysis?: unknown }) : null;
        } catch {
          data = null;
        }

        if (res.ok && data?.analysis) {
          break;
        }

        const isTransient = res.status === 502 || res.status === 503 || res.status === 504;
        if (!isTransient || attempt === 1) {
          throw new Error(
            data?.error || `AI 분석 요청 처리 중 오류가 발생했습니다. (HTTP ${res.status})`
          );
        }
      }

      if (!data || !data.analysis) {
        throw new Error(
          data?.error || `AI 분석 응답 형식이 올바르지 않습니다. (HTTP ${lastResStatus || 500})`
        );
      }

      setAnalysisByMonth((prev) => ({
        ...prev,
        [selectedMonth]: data as AiAnalysisResponse,
      }));
      setDirtyMonths((prev) => ({ ...prev, [selectedMonth]: false }));
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") {
        setAnalysisError("AI 분석 요청 시간이 초과되었습니다. 잠시 후 다시 시도해 주세요.");
      } else {
        setAnalysisError(
          err instanceof Error ? err.message : "서버와 통신하는 중 문제가 발생했습니다."
        );
      }
    } finally {
      window.clearTimeout(timeoutId);
      setIsAnalyzing(false);
    }
  }, [monthExpenses, selectedMonth, monthlyBudget, categoryBudgets, financialPlan]);

  const currentAnalysis = analysisByMonth[selectedMonth] || null;
  const hasUnsavedAnalysisChanges = Boolean(dirtyMonths[selectedMonth] && currentAnalysis);

  const tabBreadcrumb =
    activeTab === "ledger"
      ? "가계부 · 지출 내역"
      : activeTab === "budget"
      ? "예산 · 카테고리 설정"
      : activeTab === "cashflow"
      ? "월 수입 · 고정지출 & 저축 목표 플래너"
      : "AI 소비 분석 리포트";

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      <div className="flex-1 flex flex-col lg:flex-row">
      <Sidebar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        selectedMonth={selectedMonth}
        availableMonths={availableMonths}
        onSelectMonth={setSelectedMonth}
        totalSpent={totalSpent}
        monthlyBudget={monthlyBudget}
        availableToSpend={cashflowMetrics.availableToSpend}
        hasUnsavedAnalysisChanges={hasUnsavedAnalysisChanges}
      />

      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-6">
          <div className="flex items-center gap-2 text-sm text-slate-500 min-w-0">
            <span className="truncate">{formatMonthLabel(selectedMonth)}</span>
            <span aria-hidden="true">/</span>
            <span className="font-semibold text-slate-900 truncate">{tabBreadcrumb}</span>
          </div>

          <button
            type="button"
            onClick={runAiAnalysis}
            disabled={isAnalyzing || monthExpenses.length === 0}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 hover:bg-emerald-800 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap shrink-0"
          >
            {isAnalyzing ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>분석 중...</span>
              </>
            ) : (
              <>
                <Sparkles className="w-3.5 h-3.5" />
                <span>AI 소비 습관 분석하기</span>
              </>
            )}
          </button>
        </header>

        <main className="flex-1 p-5 sm:p-7 max-w-[1200px] w-full mx-auto">
          {activeTab === "ledger" && (
            <LedgerView
              selectedMonth={selectedMonth}
              expenses={monthExpenses}
              monthlyBudget={monthlyBudget}
              categoryBudgets={categoryBudgets}
              onAddExpense={handleAddExpense}
              onAddMultipleExpenses={handleAddMultipleExpenses}
              onUpdateExpense={handleUpdateExpense}
              onDeleteExpense={handleDeleteExpense}
              onUpdateMonthlyBudget={(next) => {
                setMonthlyBudget(next);
                markMonthDirty(selectedMonth);
              }}
              onOpenBudgetSettings={() => setActiveTab("budget")}
              onClearMonth={handleClearMonth}
              onRestoreSample={handleRestoreSample}
            />
          )}

          {activeTab === "budget" && (
            <BudgetSettingsView
              categoryBudgets={categoryBudgets}
              expenses={monthExpenses}
              onSaveCategoryBudgets={handleSaveCategoryBudgets}
              onResetDefaults={handleResetCategoryDefaults}
            />
          )}

          {activeTab === "cashflow" && (
            <CashflowGoalSection
              plan={financialPlan}
              expenses={monthExpenses}
              totalSpent={totalSpent}
              monthlyBudget={monthlyBudget}
              onChangePlan={(next) => {
                setFinancialPlan(next);
                markMonthDirty(selectedMonth);
              }}
              onApplySpendableToBudget={(next) => {
                setMonthlyBudget(next);
                markMonthDirty(selectedMonth);
              }}
              onGoToLedger={() => setActiveTab("ledger")}
            />
          )}

          {activeTab === "analysis" && (
            <AiAnalysisView
              selectedMonth={selectedMonth}
              expenseCount={monthExpenses.length}
              totalSpent={totalSpent}
              financialPlan={financialPlan}
              analysisResult={currentAnalysis}
              isLoading={isAnalyzing}
              error={analysisError}
              hasUnsavedChanges={hasUnsavedAnalysisChanges}
              checkedStrategies={checkedStrategies}
              onToggleStrategy={handleToggleStrategy}
              onRunAnalysis={runAiAnalysis}
              onGoToLedger={() => setActiveTab("ledger")}
            />
          )}
        </main>
      </div>
      </div>

      <Footer />
    </div>
  );
}
