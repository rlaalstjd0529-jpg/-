import "dotenv/config";
import express from "express";
import type { Request, Response } from "express";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const distPath = path.resolve(__dirname, "dist");
const distIndexPath = path.join(distPath, "index.html");
const isDevCommand = process.argv.includes("--dev");
const isProduction =
  process.env.NODE_ENV === "production" ||
  (!isDevCommand && (Boolean(process.env.K_SERVICE) || fs.existsSync(distIndexPath)));

interface ExpenseInput {
  id: string;
  date: string;
  title: string;
  category: string;
  amount: number;
  memo?: string;
}

interface FixedExpenseInput {
  id?: string;
  title: string;
  type?: "general" | "loan" | "installment";
  amount: number;
  principal?: number;
  interestRate?: number;
  termMonths?: number;
  repaymentType?: "equal_payment" | "interest_only";
}

interface FinancialPlanInput {
  annualNetIncome?: number;
  annualIncentive?: number;
  monthlyIncome: number;
  fixedExpenses: FixedExpenseInput[];
  savingsGoalTitle?: string;
  savingsGoalAmount: number;
  savingsGoalMonths: number;
}

function computeServerFixedMonthlyAmount(item: FixedExpenseInput): number {
  const type = item.type ?? "general";
  if (type === "loan") {
    const p = Math.max(0, Math.round(Number(item.principal ?? item.amount) || 0));
    const r = Math.max(0, Number(item.interestRate) || 0) / 100 / 12;
    const n = Math.max(1, Math.round(Number(item.termMonths) || 12));
    if (p === 0) return 0;
    if (item.repaymentType === "interest_only") return Math.round(p * r);
    if (r === 0) return Math.ceil(p / n);
    const f = Math.pow(1 + r, n);
    return Math.round((p * r * f) / (f - 1));
  }
  if (type === "installment") {
    const p = Math.max(0, Math.round(Number(item.principal ?? item.amount) || 0));
    const r = Math.max(0, Number(item.interestRate) || 0) / 100 / 12;
    const n = Math.max(1, Math.round(Number(item.termMonths) || 1));
    if (p === 0) return 0;
    if (r === 0) return Math.ceil(p / n);
    const f = Math.pow(1 + r, n);
    return Math.round((p * r * f) / (f - 1));
  }
  return Math.max(0, Math.round(Number(item.amount) || 0));
}

interface AnalyzeRequestBody {
  month: string;
  monthlyBudget: number;
  categoryBudgets?: Record<string, number>;
  financialPlan?: FinancialPlanInput;
  expenses: ExpenseInput[];
}

async function getAiClient() {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!apiKey || apiKey === "MY_GEMINI_API_KEY") {
    throw new Error("MISSING_API_KEY");
  }
  const { GoogleGenAI, ThinkingLevel, Type } = await import("@google/genai");
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
  return { ai, ThinkingLevel, Type };
}

function getErrorStatus(err: unknown): number | undefined {
  if (err && typeof err === "object" && "status" in err) {
    const s = (err as { status?: unknown }).status;
    if (typeof s === "number") return s;
  }
  return undefined;
}

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error("AI_TIMEOUT")), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function isRetryableError(err: unknown): boolean {
  const status = getErrorStatus(err);
  if (status === 429 || status === 500 || status === 502 || status === 503 || status === 504) {
    return true;
  }
  const raw = err instanceof Error ? err.message : String(err);
  return (
    raw.includes("429") ||
    raw.includes("500") ||
    raw.includes("503") ||
    raw.includes("504") ||
    raw.includes("RESOURCE_EXHAUSTED") ||
    raw.includes("UNAVAILABLE") ||
    raw.includes("DEADLINE_EXCEEDED") ||
    raw.includes("fetch failed") ||
    raw.includes("ECONNRESET") ||
    raw.includes("ETIMEDOUT") ||
    raw === "AI_TIMEOUT" ||
    raw === "EMPTY_AI_RESPONSE" ||
    raw === "INVALID_JSON_RESPONSE"
  );
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 1): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastError = err;
      if (attempt === maxRetries || !isRetryableError(err)) {
        throw err;
      }
      const delayMs = 600 * Math.pow(2, attempt);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }
  throw lastError;
}

function extractCleanJsonText(raw: string | undefined, fallback: "{}" | "[]"): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "";
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  if (!unfenced) return fallback;
  return unfenced;
}

function extractErrorMessage(err: unknown): { status: number; message: string } {
  const status = getErrorStatus(err);
  const raw = err instanceof Error ? err.message : String(err);
  if (raw === "MISSING_API_KEY") {
    return {
      status: 500,
      message: "GEMINI_API_KEY가 설정되지 않았습니다. Settings > Secrets 패널에서 API 키를 확인해 주세요.",
    };
  }
  if (
    status === 403 ||
    raw.includes("403") ||
    raw.includes("PERMISSION_DENIED") ||
    raw.includes("API_KEY_INVALID")
  ) {
    return {
      status: 403,
      message: "Gemini API 키 인증에 실패했습니다. Settings > Secrets 패널에서 유효한 키를 확인해 주세요.",
    };
  }
  if (status === 429 || raw.includes("429") || raw.includes("RESOURCE_EXHAUSTED")) {
    return {
      status: 429,
      message: "요청 한도를 초과했습니다. 잠시 후 다시 시도해 주세요.",
    };
  }
  if (status === 404 || raw.includes("NOT_FOUND")) {
    return {
      status: 502,
      message: "AI 모델을 찾을 수 없습니다. 잠시 후 다시 시도해 주세요.",
    };
  }
  if (
    status === 503 ||
    status === 504 ||
    raw === "AI_TIMEOUT" ||
    raw.includes("UNAVAILABLE") ||
    raw.includes("DEADLINE_EXCEEDED")
  ) {
    return {
      status: 504,
      message: "AI 서버 응답이 지연되고 있습니다. 잠시 후 다시 시도해 주세요.",
    };
  }
  if (raw === "EMPTY_AI_RESPONSE" || raw === "INVALID_JSON_RESPONSE") {
    return {
      status: 502,
      message: "AI 분석 결과를 올바른 형식으로 받지 못했습니다. 다시 시도해 주세요.",
    };
  }
  return {
    status: 500,
    message: `AI 분석 중 오류가 발생했습니다: ${raw}`,
  };
}

function buildSpendingStats(expenses: ExpenseInput[], monthlyBudget: number) {
  const totalSpent = expenses.reduce((sum, e) => sum + e.amount, 0);
  const byCategory: Record<string, { total: number; count: number }> = {};
  const byDayOfWeek: Record<string, { total: number; count: number }> = {
    일: { total: 0, count: 0 },
    월: { total: 0, count: 0 },
    화: { total: 0, count: 0 },
    수: { total: 0, count: 0 },
    목: { total: 0, count: 0 },
    금: { total: 0, count: 0 },
    토: { total: 0, count: 0 },
  };
  const dayNames = ["일", "월", "화", "수", "목", "금", "토"];

  let weekendTotal = 0;
  let weekdayTotal = 0;
  const itemFrequency: Record<string, { count: number; total: number }> = {};

  for (const exp of expenses) {
    if (!byCategory[exp.category]) {
      byCategory[exp.category] = { total: 0, count: 0 };
    }
    byCategory[exp.category].total += exp.amount;
    byCategory[exp.category].count += 1;

    const d = new Date(`${exp.date}T00:00:00`);
    if (!Number.isNaN(d.getTime())) {
      const dow = dayNames[d.getDay()];
      byDayOfWeek[dow].total += exp.amount;
      byDayOfWeek[dow].count += 1;
      if (d.getDay() === 0 || d.getDay() === 6 || d.getDay() === 5) {
        if (d.getDay() === 0 || d.getDay() === 6) weekendTotal += exp.amount;
        else weekdayTotal += exp.amount;
      } else {
        weekdayTotal += exp.amount;
      }
    }

    const key = exp.title.trim();
    if (!itemFrequency[key]) {
      itemFrequency[key] = { count: 0, total: 0 };
    }
    itemFrequency[key].count += 1;
    itemFrequency[key].total += exp.amount;
  }

  const sortedCategories = Object.entries(byCategory)
    .map(([category, info]) => ({
      category,
      total: info.total,
      count: info.count,
      sharePercent: totalSpent > 0 ? Math.round((info.total / totalSpent) * 1000) / 10 : 0,
    }))
    .sort((a, b) => b.total - a.total);

  const repeatedItems = Object.entries(itemFrequency)
    .filter(([, v]) => v.count >= 2)
    .map(([title, v]) => ({ title, count: v.count, total: v.total }))
    .sort((a, b) => b.total - a.total);

  const sortedExpenses = [...expenses].sort((a, b) => a.date.localeCompare(b.date));

  return {
    totalSpent,
    monthlyBudget,
    budgetDiff: monthlyBudget - totalSpent,
    transactionCount: expenses.length,
    averageTransaction: expenses.length > 0 ? Math.round(totalSpent / expenses.length) : 0,
    weekendTotal,
    weekdayTotal,
    sortedCategories,
    byDayOfWeek,
    repeatedItems,
    sortedExpenses,
  };
}

async function createServer() {
  const app = express();
  app.use(express.json({ limit: "2mb" }));

  app.post("/api/analyze", async (req: Request, res: Response) => {
    try {
      const body = req.body as AnalyzeRequestBody;
      if (!body || !Array.isArray(body.expenses) || body.expenses.length === 0) {
        res.status(400).json({ error: "분석할 지출 내역이 없습니다. 최소 1건 이상의 지출을 입력해 주세요." });
        return;
      }

      const sanitizedExpenses: ExpenseInput[] = body.expenses
        .map((e) => ({
          id: String(e?.id || ""),
          date: String(e?.date || "").slice(0, 10),
          title: typeof e?.title === "string" ? e.title.trim().slice(0, 80) : "",
          category: String(e?.category || "기타").slice(0, 30),
          amount: Math.round(Number(e?.amount)),
          memo: e?.memo ? String(e.memo).trim().slice(0, 100) : undefined,
        }))
        .filter((e) => e.title.length > 0 && Number.isFinite(e.amount) && e.amount > 0);

      if (sanitizedExpenses.length === 0) {
        res.status(400).json({ error: "유효한 지출 내역이 없습니다." });
        return;
      }

      const monthlyBudget =
        typeof body.monthlyBudget === "number" && body.monthlyBudget > 0
          ? Math.round(body.monthlyBudget)
          : 1500000;
      const stats = buildSpendingStats(sanitizedExpenses, monthlyBudget);

      const rawPlan = body.financialPlan;
      const sanitizedFixedExpenses = Array.isArray(rawPlan?.fixedExpenses)
        ? rawPlan.fixedExpenses
            .map((f) => {
              const type =
                f?.type === "loan" || f?.type === "installment" || f?.type === "general"
                  ? f.type
                  : "general";
              const item: FixedExpenseInput = {
                title: typeof f?.title === "string" ? f.title.trim().slice(0, 50) : "고정지출",
                type,
                amount: Math.max(0, Math.round(Number(f?.amount) || 0)),
                principal:
                  f?.principal !== undefined ? Math.max(0, Math.round(Number(f.principal) || 0)) : undefined,
                interestRate:
                  f?.interestRate !== undefined ? Math.max(0, Number(f.interestRate) || 0) : undefined,
                termMonths:
                  f?.termMonths !== undefined
                    ? Math.max(1, Math.round(Number(f.termMonths) || 1))
                    : undefined,
                repaymentType:
                  f?.repaymentType === "interest_only" || f?.repaymentType === "equal_payment"
                    ? f.repaymentType
                    : undefined,
              };
              item.amount = computeServerFixedMonthlyAmount(item);
              return item;
            })
            .filter((f) => f.title.length > 0 && f.amount > 0)
        : [];
      const annualNetIncome = Math.max(
        0,
        Math.round(
          rawPlan?.annualNetIncome !== undefined
            ? Number(rawPlan.annualNetIncome) || 0
            : (Number(rawPlan?.monthlyIncome) || 0) * 12
        )
      );
      const annualIncentive = Math.max(0, Math.round(Number(rawPlan?.annualIncentive) || 0));
      const totalAnnualIncome = annualNetIncome + annualIncentive;
      const annualMonthlyIncome = Math.round(totalAnnualIncome / 12);
      const monthlyIncome = Math.max(
        0,
        Math.round(
          rawPlan?.monthlyIncome !== undefined
            ? Number(rawPlan.monthlyIncome) || 0
            : Math.round(annualNetIncome / 12)
        )
      );

      let generalFixedTotal = 0;
      let loanMonthlyTotal = 0;
      let installmentMonthlyTotal = 0;
      for (const f of sanitizedFixedExpenses) {
        if (f.type === "loan") loanMonthlyTotal += f.amount;
        else if (f.type === "installment") installmentMonthlyTotal += f.amount;
        else generalFixedTotal += f.amount;
      }

      const totalFixedExpense = generalFixedTotal + loanMonthlyTotal + installmentMonthlyTotal;
      const netDisposableIncome = monthlyIncome - totalFixedExpense;
      const savingsGoalTitle =
        typeof rawPlan?.savingsGoalTitle === "string" && rawPlan.savingsGoalTitle.trim()
          ? rawPlan.savingsGoalTitle.trim().slice(0, 50)
          : "목표 저축 자금";
      const savingsGoalAmount = Math.max(0, Math.round(Number(rawPlan?.savingsGoalAmount) || 0));
      const savingsGoalMonths = Math.max(1, Math.round(Number(rawPlan?.savingsGoalMonths) || 1));
      const requiredMonthlySaving =
        savingsGoalAmount > 0 ? Math.ceil(savingsGoalAmount / savingsGoalMonths) : 0;
      const availableToSpend = netDisposableIncome - requiredMonthlySaving;
      const remainingAfterSpent = availableToSpend - stats.totalSpent;
      const projectedMonthlySaving = netDisposableIncome - stats.totalSpent;
      const estimatedMonthsToGoal =
        savingsGoalAmount > 0 && projectedMonthlySaving > 0
          ? Math.ceil(savingsGoalAmount / projectedMonthlySaving)
          : null;
      const budgetBasedMonthlySaving = netDisposableIncome - stats.monthlyBudget;
      const budgetBasedMonthsToGoal =
        savingsGoalAmount > 0 && budgetBasedMonthlySaving > 0
          ? Math.ceil(savingsGoalAmount / budgetBasedMonthlySaving)
          : null;

      const annualTotalFixedExpense = totalFixedExpense * 12;
      const annualNetDisposableIncome = annualMonthlyIncome - totalFixedExpense;
      const annualTotalNetDisposableIncome = totalAnnualIncome - annualTotalFixedExpense;
      const annualAvailableToSpend = annualNetDisposableIncome - requiredMonthlySaving;
      const annualTotalAvailableToSpend = annualTotalNetDisposableIncome - requiredMonthlySaving * 12;
      const annualRemainingAfterSpent = annualAvailableToSpend - stats.totalSpent;
      const annualProjectedMonthlySaving = annualNetDisposableIncome - stats.totalSpent;
      const annualEstimatedMonthsToGoal =
        savingsGoalAmount > 0 && annualProjectedMonthlySaving > 0
          ? Math.ceil(savingsGoalAmount / annualProjectedMonthlySaving)
          : null;
      const annualBudgetMonthlySaving = annualNetDisposableIncome - stats.monthlyBudget;
      const annualBudgetBasedMonthsToGoal =
        savingsGoalAmount > 0 && annualBudgetMonthlySaving > 0
          ? Math.ceil(savingsGoalAmount / annualBudgetMonthlySaving)
          : null;

      const discretionaryCategories = new Set([
        "배달·외식",
        "카페·간식",
        "쇼핑·의류",
        "문화·여가",
        "구독·통신",
      ]);
      const discretionarySpent = sanitizedExpenses
        .filter((e) => discretionaryCategories.has(e.category))
        .reduce((s, e) => s + e.amount, 0);
      const rawHabitSaveable =
        discretionarySpent > 0
          ? Math.min(Math.round(discretionarySpent * 0.3), Math.round(stats.totalSpent * 0.4))
          : Math.round(stats.totalSpent * 0.15);
      const habitSaveableEstimate = Math.max(0, Math.round(rawHabitSaveable / 10000) * 10000);
      const adjustedMonthlySpend = Math.max(0, stats.totalSpent - habitSaveableEstimate);
      const habitRecommendedMonthlySaving =
        netDisposableIncome <= 0
          ? 0
          : Math.round(
              Math.max(0, Math.min(netDisposableIncome, netDisposableIncome - adjustedMonthlySpend)) /
                10000
            ) * 10000;
      const habitRecommendationBasis =
        netDisposableIncome <= 0
          ? "고정지출이 월 수입 이상이어서 고정지출 조정이 먼저 필요합니다."
          : `선택지출(${discretionarySpent.toLocaleString()}원) 중 약 ${habitSaveableEstimate.toLocaleString()}원 절감을 반영한 기준 저축액`;

      const cashflowStats =
        totalAnnualIncome > 0 || monthlyIncome > 0 || totalFixedExpense > 0 || savingsGoalAmount > 0
          ? {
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
            }
          : undefined;

      const { ai, ThinkingLevel, Type } = await getAiClient();

      const cashflowPromptBlock = cashflowStats
        ? `
[월 수입 · 세후 연봉 · 인센티브 · 고정지출(대출·할부 포함) 및 목표 저축 계획]
- 세후 연봉: ${annualNetIncome.toLocaleString()}원 / 세후 인센티브: ${annualIncentive.toLocaleString()}원 / 총 연수입(연봉+인센티브): ${totalAnnualIncome.toLocaleString()}원 (연수입 1/12 환산: ${annualMonthlyIncome.toLocaleString()}원/월)
- 별도 입력 월 수입: ${monthlyIncome.toLocaleString()}원/월
- 고정지출 합계: 월 ${totalFixedExpense.toLocaleString()}원 / 연 ${annualTotalFixedExpense.toLocaleString()}원 (일반 ${generalFixedTotal.toLocaleString()}원 / 대출 ${loanMonthlyTotal.toLocaleString()}원 / 할부 ${installmentMonthlyTotal.toLocaleString()}원)
- 고정지출 상세: ${
            sanitizedFixedExpenses.length > 0
              ? sanitizedFixedExpenses
                  .map((f) => {
                    if (f.type === "loan") {
                      return `${f.title}(대출 원금 ${(f.principal ?? 0).toLocaleString()}원, 연 ${f.interestRate ?? 0}%, ${f.termMonths ?? 12}개월 -> 월 ${f.amount.toLocaleString()}원)`;
                    }
                    if (f.type === "installment") {
                      return `${f.title}(할부 ${(f.principal ?? 0).toLocaleString()}원, ${f.termMonths ?? 1}개월 -> 월 ${f.amount.toLocaleString()}원)`;
                    }
                    return `${f.title} ${f.amount.toLocaleString()}원`;
                  })
                  .join(", ")
              : "항목 없음"
          }
- 순수 사용 가능 금액: 월 ${netDisposableIncome.toLocaleString()}원 / 연 ${annualTotalNetDisposableIncome.toLocaleString()}원
- 목표 저축 제외 후 사용 가능 돈: 월 ${availableToSpend.toLocaleString()}원 / 연 ${annualTotalAvailableToSpend.toLocaleString()}원
- 목표 저축명 / 목표 금액 / 희망 목표 기간: ${savingsGoalTitle} / ${savingsGoalAmount.toLocaleString()}원 / ${savingsGoalMonths}개월 (월 필요 저축액: ${requiredMonthlySaving.toLocaleString()}원)
- 현재 지출 패턴 기준 참고 월 추천 저축액: ${habitRecommendedMonthlySaving.toLocaleString()}원 (${habitRecommendationBasis})
`
        : "";

      const prompt = `당신은 한국의 실전 개인 재무·소비습관 분석 전문가입니다.
아래 사용자의 ${body.month || "이번 달"} 가계부 지출 데이터와 세후 연봉/고정지출(대출·할부)/저축 목표를 면밀히 분석하여:
1. 사용자의 실제 소비 습관 패턴(요일, 빈도, 반복 소액 지출, 야식/배달, 충동구매 등)을 구체적 날짜와 내역을 인용해 진단하세요.
2. 어디서 과소비하고 있는지 카테고리 및 구체적 항목을 짚어주고, 적정 상한선 대비 초과 지출액을 산출하세요.
3. 현실적이고 실천 가능한 절약 방안을 구체적인 예상 월 절감액과 함께 제안하세요.
4. "이번 달 절약 가능 금액(monthlySaveableAmount)"을 산출하세요. 주의: 이 금액은 불필요/반복/과소비 지출에서 현실적으로 줄일 수 있는 합계여야 하며, 총 지출(${stats.totalSpent.toLocaleString()}원)보다 크거나 비현실적이어서는 안 됩니다. 또한 절약 방안들의 예상 절감액 합계와 논리적으로 일관되어야 합니다.
5. 세후 연봉 기준 월 수입에서 일반 고정지출과 대출·할부 상환액을 뺀 순수 사용 금액과, 희망 목표 기간(${savingsGoalMonths}개월) 동안 목표 금액(${savingsGoalAmount.toLocaleString()}원)을 모으기 위해 필요한 월 저축액을 반영했을 때 실제로 사용할 수 있는 돈이 충분한지, 현재 지출 기준 예상 소요 기간과 목표 기간 사이의 차이를 줄이기 위해 어떤 조정이 필요한지 진단하세요.

[집계 통계]
- 대상 월: ${body.month}
- 월 목표 예산: ${stats.monthlyBudget.toLocaleString()}원
- 현재 변동 총 지출: ${stats.totalSpent.toLocaleString()}원 (${stats.transactionCount}건)
- 예산 대비 잔여/초과: ${stats.budgetDiff >= 0 ? `${stats.budgetDiff.toLocaleString()}원 남음` : `${Math.abs(stats.budgetDiff).toLocaleString()}원 초과`}
- 1회 평균 지출: ${stats.averageTransaction.toLocaleString()}원
- 평일 총 지출: ${stats.weekdayTotal.toLocaleString()}원 / 주말(토·일) 총 지출: ${stats.weekendTotal.toLocaleString()}원
- 카테고리별 예산 설정: ${JSON.stringify(body.categoryBudgets || {})}
- 카테고리별 집계: ${JSON.stringify(stats.sortedCategories)}
- 반복 지출 항목(2회 이상): ${JSON.stringify(stats.repeatedItems)}
${cashflowPromptBlock}
[날짜별 지출 목록${stats.sortedExpenses.length > 45 ? " (최근/주요 45건)" : ""}]
${stats.sortedExpenses
  .slice(-45)
  .map((e) => `${e.date} | ${e.category} | ${e.title} | ${e.amount.toLocaleString()}원${e.memo ? ` (${e.memo})` : ""}`)
  .join("\n")}

모든 금액은 원(KRW) 단위 정수(number)로 반환하고, 한국어로 명확하고 핵심 위주로 간결하게(각 항목 1~2문장) 작성하세요.`;

      const analysisSchema = {
        type: Type.OBJECT,
        properties: {
          headlineSummary: {
            type: Type.STRING,
            description: "이번 달 소비 상태를 요약하는 핵심 1~2문장 총평",
          },
          spendingPersona: {
            type: Type.STRING,
            description: "사용자의 소비 성향을 나타내는 짧은 별칭 (예: 주말 배달·소액 카페 반복형)",
          },
          monthlySaveableAmount: {
            type: Type.INTEGER,
            description: "이번 달 불필요 지출을 줄였을 때 절약 가능한 예상 금액 (원, 정수)",
          },
          saveableBasis: {
            type: Type.STRING,
            description: "절약 가능 금액이 어떤 항목/카테고리 절감 합산에서 나왔는지 1~2문장 근거",
          },
          cashflowAnalysis: {
            type: Type.OBJECT,
            description: "월/년 순수 사용 금액과 소비습관 맞춤 월 추천 저축액 분석",
            properties: {
              goalReachabilityStatus: {
                type: Type.STRING,
                enum: ["달성 여유", "적정", "주의", "목표 미달 위험"],
              },
              recommendedMonthlySaving: {
                type: Type.INTEGER,
                description:
                  "사용자의 실제 소비습관과 월 순수 사용 가능 금액, 현실적 절약 가능액을 종합해 추천하는 월 적정 저축 금액 (원, 정수)",
              },
              savingRecommendationReason: {
                type: Type.STRING,
                description:
                  "왜 이 월 저축 금액을 추천하는지 실제 지출 습관 항목과 절감 여력을 근거로 1~2문장 설명",
              },
              cashflowDiagnosis: {
                type: Type.STRING,
                description:
                  "월·년 순수 사용 금액에서 월 필요 저축액을 뺀 실제 사용 가능 금액 대비 현재 지출 페이스 진단 (1~2문장)",
              },
              goalAchievementAdvice: {
                type: Type.STRING,
                description:
                  "목표 금액과 기간 달성을 위한 구체적 조정 제안 또는 절약 실행 시 효과 (1~2문장)",
              },
            },
            required: [
              "goalReachabilityStatus",
              "recommendedMonthlySaving",
              "savingRecommendationReason",
              "cashflowDiagnosis",
              "goalAchievementAdvice",
            ],
          },
          habitAnalysis: {
            type: Type.ARRAY,
            description: "데이터에서 발견된 핵심 소비 습관 3가지",
            items: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                patternDetail: { type: Type.STRING },
                impactLevel: { type: Type.STRING, enum: ["높음", "보통", "낮음"] },
                evidenceDates: { type: Type.STRING, description: "근거가 된 실제 날짜 및 지출 내역 요약" },
              },
              required: ["title", "patternDetail", "impactLevel", "evidenceDates"],
            },
          },
          overspendingAreas: {
            type: Type.ARRAY,
            description: "과소비로 판단되는 카테고리/영역 Top 2~3개",
            items: {
              type: Type.OBJECT,
              properties: {
                category: { type: Type.STRING },
                spentAmount: { type: Type.INTEGER },
                recommendedCap: { type: Type.INTEGER },
                excessAmount: { type: Type.INTEGER },
                reason: { type: Type.STRING },
                triggerItems: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
              },
              required: ["category", "spentAmount", "recommendedCap", "excessAmount", "reason", "triggerItems"],
            },
          },
          savingStrategies: {
            type: Type.ARRAY,
            description: "구체적인 절약 방안 추천 3~4가지",
            items: {
              type: Type.OBJECT,
              properties: {
                title: { type: Type.STRING },
                category: { type: Type.STRING },
                expectedMonthlySaving: { type: Type.INTEGER },
                difficulty: { type: Type.STRING, enum: ["쉬움", "보통", "도전"] },
                actionStep: { type: Type.STRING },
              },
              required: ["title", "category", "expectedMonthlySaving", "difficulty", "actionStep"],
            },
          },
          immediateActions: {
            type: Type.ARRAY,
            description: "이번 주 당장 실행할 3가지 짧은 체크리스트 액션",
            items: { type: Type.STRING },
          },
        },
        required: [
          "headlineSummary",
          "spendingPersona",
          "monthlySaveableAmount",
          "saveableBasis",
          "cashflowAnalysis",
          "habitAnalysis",
          "overspendingAreas",
          "savingStrategies",
          "immediateActions",
        ],
      };

      const runAnalyzeModel = async (
        model: string,
        thinkingLevel: typeof ThinkingLevel.LOW | typeof ThinkingLevel.MINIMAL,
        timeoutMs: number
      ) => {
        const response = await withTimeout(
          ai.models.generateContent({
            model,
            contents: prompt,
            config: {
              thinkingConfig: { thinkingLevel },
              systemInstruction:
                "You are a sharp, practical Korean personal finance analyst. Analyze exact ledger items, identify overspending objectively, keep every field concise (1-2 crisp Korean sentences), and ensure all KRW numbers are mathematically consistent.",
              responseMimeType: "application/json",
              responseSchema: analysisSchema,
            },
          }),
          timeoutMs
        );

        const rawText = extractCleanJsonText(response.text, "{}");
        if (!rawText) {
          throw new Error("EMPTY_AI_RESPONSE");
        }
        let json: Record<string, unknown>;
        try {
          json = JSON.parse(rawText) as Record<string, unknown>;
        } catch {
          throw new Error("INVALID_JSON_RESPONSE");
        }
        if (!json || typeof json !== "object" || typeof json.headlineSummary !== "string") {
          throw new Error("INVALID_JSON_RESPONSE");
        }

        const rawCf = json.cashflowAnalysis as Record<string, unknown> | undefined;
        const validStatuses = ["달성 여유", "적정", "주의", "목표 미달 위험"];
        const cashflowAnalysis =
          rawCf && typeof rawCf === "object"
            ? {
                goalReachabilityStatus:
                  typeof rawCf.goalReachabilityStatus === "string" &&
                  validStatuses.includes(rawCf.goalReachabilityStatus)
                    ? rawCf.goalReachabilityStatus
                    : "적정",
                recommendedMonthlySaving:
                  rawCf.recommendedMonthlySaving !== undefined
                    ? Math.max(0, Math.round(Number(rawCf.recommendedMonthlySaving) || 0))
                    : habitRecommendedMonthlySaving,
                savingRecommendationReason:
                  typeof rawCf.savingRecommendationReason === "string"
                    ? rawCf.savingRecommendationReason
                    : habitRecommendationBasis,
                cashflowDiagnosis:
                  typeof rawCf.cashflowDiagnosis === "string" ? rawCf.cashflowDiagnosis : "",
                goalAchievementAdvice:
                  typeof rawCf.goalAchievementAdvice === "string" ? rawCf.goalAchievementAdvice : "",
              }
            : undefined;

        return {
          headlineSummary: json.headlineSummary,
          spendingPersona: typeof json.spendingPersona === "string" ? json.spendingPersona : "소비 분석 리포트",
          monthlySaveableAmount: Math.max(0, Math.round(Number(json.monthlySaveableAmount) || 0)),
          saveableBasis: typeof json.saveableBasis === "string" ? json.saveableBasis : "",
          cashflowAnalysis,
          habitAnalysis: Array.isArray(json.habitAnalysis) ? json.habitAnalysis : [],
          overspendingAreas: Array.isArray(json.overspendingAreas) ? json.overspendingAreas : [],
          savingStrategies: Array.isArray(json.savingStrategies) ? json.savingStrategies : [],
          immediateActions: Array.isArray(json.immediateActions) ? json.immediateActions : [],
        };
      };

      let parsed;
      try {
        parsed = await runAnalyzeModel("gemini-4-hydrogen", ThinkingLevel.LOW, 10000);
      } catch (primaryErr) {
        if (!isRetryableError(primaryErr)) {
          throw primaryErr;
        }
        console.warn("[/api/analyze] Primary model delayed/failed, falling back to gemini-3.1-flash-lite");
        parsed = await withRetry(
          () => runAnalyzeModel("gemini-3.1-flash-lite", ThinkingLevel.LOW, 25000),
          1
        );
      }

      res.json({
        analyzedAt: new Date().toISOString(),
        stats: {
          totalSpent: stats.totalSpent,
          monthlyBudget: stats.monthlyBudget,
          transactionCount: stats.transactionCount,
          cashflow: cashflowStats,
        },
        analysis: parsed,
      });
    } catch (err) {
      console.error("[/api/analyze error]", err);
      const { status, message } = extractErrorMessage(err);
      res.status(status).json({ error: message });
    }
  });

  app.post("/api/parse-expenses", async (req: Request, res: Response) => {
    try {
      const { rawText, defaultDate } = req.body as { rawText?: string; defaultDate?: string };
      if (!rawText || typeof rawText !== "string" || rawText.trim().length === 0) {
        res.status(400).json({ error: "변환할 지출 메모를 입력해 주세요." });
        return;
      }

      const { ai, ThinkingLevel, Type } = await getAiClient();
      const fallbackDate = defaultDate || new Date().toISOString().slice(0, 10);

      const parsed = await withRetry(async () => {
        const response = await ai.models.generateContent({
          model: "gemini-4-hydrogen",
          contents: `다음 자유 형식의 지출 메모에서 날짜, 항목명, 금액(KRW 정수), 카테고리를 추출해 주세요.
기본 날짜(날짜가 명시되지 않은 경우): ${fallbackDate}
사용 가능한 카테고리 목록(반드시 이 중 하나 선택):
["식비", "배달·외식", "카페·간식", "쇼핑·의류", "교통·차량", "구독·통신", "문화·여가", "생활·마트", "건강·의료", "기타"]

입력 텍스트:
${rawText.slice(0, 3000)}`,
          config: {
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  date: { type: Type.STRING, description: "YYYY-MM-DD 형식 날짜" },
                  title: { type: Type.STRING, description: "지출 내역 또는 상호명" },
                  amount: { type: Type.INTEGER, description: "원 단위 정수 금액" },
                  category: {
                    type: Type.STRING,
                    enum: [
                      "식비",
                      "배달·외식",
                      "카페·간식",
                      "쇼핑·의류",
                      "교통·차량",
                      "구독·통신",
                      "문화·여가",
                      "생활·마트",
                      "건강·의료",
                      "기타",
                    ],
                  },
                  memo: { type: Type.STRING, description: "부가 메모 (없으면 빈 문자열)" },
                },
                required: ["date", "title", "amount", "category"],
              },
            },
          },
        });

        const cleaned = extractCleanJsonText(response.text, "[]");
        if (!cleaned) {
          throw new Error("EMPTY_AI_RESPONSE");
        }
        try {
          const items = JSON.parse(cleaned);
          if (!Array.isArray(items)) {
            throw new Error("INVALID_JSON_RESPONSE");
          }
          return items;
        } catch {
          throw new Error("INVALID_JSON_RESPONSE");
        }
      });

      res.json({ items: parsed });
    } catch (err) {
      console.error("[/api/parse-expenses error]", err);
      const { status, message } = extractErrorMessage(err);
      res.status(status).json({ error: message });
    }
  });

  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  if (isProduction) {
    app.use(
      "/assets",
      express.static(path.join(distPath, "assets"), {
        maxAge: "7d",
        immutable: true,
      })
    );
    app.use(
      express.static(distPath, {
        maxAge: "1h",
        index: false,
      })
    );
    app.use((req: Request, res: Response, next) => {
      if (req.method !== "GET" && req.method !== "HEAD") {
        next();
        return;
      }
      if (!fs.existsSync(distIndexPath)) {
        res.status(503).send("Application build not found.");
        return;
      }
      res.setHeader("Cache-Control", "no-cache");
      res.sendFile(distIndexPath);
    });
  } else {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  }

  const server = app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });

  const shutdown = () => {
    server.close(() => process.exit(0));
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}

createServer().catch((err) => {
  console.error("Failed to start server:", err);
  process.exit(1);
});
