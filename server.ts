import "dotenv/config";
import express from "express";
import type { Request, Response } from "express";
import fs from "fs";
import os from "os";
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

const COOLDOWN_FILE = path.join(os.tmpdir(), "savenote_model_cooldowns.json");

function loadPersistedCooldowns(): { hydrogen: number; lite: number } {
  try {
    if (fs.existsSync(COOLDOWN_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(COOLDOWN_FILE, "utf8")) as {
        hydrogen?: number;
        lite?: number;
      };
      return {
        hydrogen: typeof parsed.hydrogen === "number" ? parsed.hydrogen : 0,
        lite: typeof parsed.lite === "number" ? parsed.lite : 0,
      };
    }
  } catch {
    // Ignore tmp read errors
  }
  return { hydrogen: 0, lite: 0 };
}

function savePersistedCooldowns(hydrogen: number, lite: number) {
  try {
    fs.writeFileSync(COOLDOWN_FILE, JSON.stringify({ hydrogen, lite }));
  } catch {
    // Ignore tmp write errors
  }
}

const initialCooldowns = loadPersistedCooldowns();
let hydrogenCooldownUntil = initialCooldowns.hydrogen;
let liteCooldownUntil = initialCooldowns.lite;

function markModelCooldown(model: "gemini-4-hydrogen" | "gemini-3.1-flash-lite", durationMs: number) {
  const until = Date.now() + durationMs;
  if (model === "gemini-4-hydrogen") {
    hydrogenCooldownUntil = Math.max(hydrogenCooldownUntil, until);
  } else {
    liteCooldownUntil = Math.max(liteCooldownUntil, until);
  }
  savePersistedCooldowns(hydrogenCooldownUntil, liteCooldownUntil);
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

async function withAbortTimeout<T>(
  fn: (signal: AbortSignal) => Promise<T>,
  timeoutMs: number
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      fn(controller.signal),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          controller.abort();
          reject(new Error("AI_TIMEOUT"));
        }, timeoutMs);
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
    raw.includes("502") ||
    raw.includes("503") ||
    raw.includes("504") ||
    raw.includes("RESOURCE_EXHAUSTED") ||
    raw.includes("UNAVAILABLE") ||
    raw.includes("DEADLINE_EXCEEDED") ||
    raw.includes("fetch failed") ||
    raw.includes("ECONNRESET") ||
    raw.includes("ETIMEDOUT") ||
    raw.includes("AbortError") ||
    raw.includes("aborted") ||
    raw === "AI_TIMEOUT" ||
    raw === "EMPTY_AI_RESPONSE" ||
    raw === "INVALID_JSON_RESPONSE"
  );
}

function extractCleanJsonText(raw: string | undefined, fallback: "{}" | "[]"): string {
  const trimmed = (raw ?? "").trim();
  if (!trimmed) return "";
  const unfenced = trimmed
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  if (!unfenced) return fallback;
  const openChar = fallback[0];
  const closeChar = fallback[1];
  const firstIdx = unfenced.indexOf(openChar);
  const lastIdx = unfenced.lastIndexOf(closeChar);
  if (firstIdx !== -1 && lastIdx > firstIdx) {
    return unfenced.slice(firstIdx, lastIdx + 1);
  }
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
      message: "무료 등급 API 요청 한도를 초과했습니다. 잠시 후 다시 시도하거나 Settings > Secrets 패널에서 결제 연동 API 키를 확인해 주세요.",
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

      const compactCategoryLines = stats.sortedCategories
        .map((c) => {
          const cap = Number((body.categoryBudgets || {})[c.category]) || 0;
          return `${c.category}:${c.total.toLocaleString()}원(${c.count}건,${c.sharePercent}%${cap > 0 ? `,예산${cap.toLocaleString()}원` : ""})`;
        })
        .join(" / ");
      const compactRepeatLines =
        stats.repeatedItems.length > 0
          ? stats.repeatedItems
              .slice(0, 8)
              .map((r) => `${r.title}(${r.count}회,${r.total.toLocaleString()}원)`)
              .join(", ")
          : "없음";

      const prompt = `당신은 한국의 실전 개인 재무·소비습관 분석 전문가입니다.
${body.month || "이번 달"} 지출 내역과 수지·목표를 분석해 JSON 스키마로 응답하세요.
원칙:
1. 구체적 날짜·항목을 인용해 핵심 소비 습관(habitAnalysis) 3가지와 과소비 영역(overspendingAreas) 2가지를 짚으세요.
2. 현실적인 절약 방안(savingStrategies) 3가지와 이번 주 실행 액션(immediateActions) 3가지를 제안하세요.
3. monthlySaveableAmount는 총 지출(${stats.totalSpent.toLocaleString()}원) 이하의 현실적 월 절감액이어야 합니다.
4. 모든 문자열 필드는 핵심만 1문장(50자 이내)으로 간결하게 작성하고, 금액은 원(KRW) 정수만 사용하세요.

[통계 요약]
- 대상 월: ${body.month} | 예산: ${stats.monthlyBudget.toLocaleString()}원 | 총지출: ${stats.totalSpent.toLocaleString()}원(${stats.transactionCount}건) | 잔여/초과: ${stats.budgetDiff >= 0 ? `${stats.budgetDiff.toLocaleString()}원 남음` : `${Math.abs(stats.budgetDiff).toLocaleString()}원 초과`}
- 1회 평균: ${stats.averageTransaction.toLocaleString()}원 | 평일: ${stats.weekdayTotal.toLocaleString()}원 / 주말: ${stats.weekendTotal.toLocaleString()}원
- 카테고리별: ${compactCategoryLines}
- 반복 지출(2회+): ${compactRepeatLines}
${cashflowPromptBlock}
[지출 목록${stats.sortedExpenses.length > 25 ? " (최근 25건)" : ""}]
${stats.sortedExpenses
  .slice(-25)
  .map((e) => `${e.date.slice(5)}|${e.category}|${e.title}|${e.amount.toLocaleString()}원${e.memo ? `(${e.memo})` : ""}`)
  .join("\n")}`;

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
        idleTimeoutMs: number,
        useSchema: boolean
      ) => {
        const schemaGuide = useSchema
          ? ""
          : `\n반드시 아래 JSON 객체 형식(키 이름 정확히 일치)만 출력하세요:\n{"headlineSummary":"문자열","spendingPersona":"문자열","monthlySaveableAmount":정수,"saveableBasis":"문자열","cashflowAnalysis":{"goalReachabilityStatus":"달성 여유|적정|주의|목표 미달 위험","recommendedMonthlySaving":정수,"savingRecommendationReason":"문자열","cashflowDiagnosis":"문자열","goalAchievementAdvice":"문자열"},"habitAnalysis":[{"title":"문자열","patternDetail":"문자열","impactLevel":"높음|보통|낮음","evidenceDates":"문자열"}],"overspendingAreas":[{"category":"문자열","spentAmount":정수,"recommendedCap":정수,"excessAmount":정수,"reason":"문자열","triggerItems":["문자열"]}],"savingStrategies":[{"title":"문자열","category":"문자열","expectedMonthlySaving":정수,"difficulty":"쉬움|보통|도전","actionStep":"문자열"}],"immediateActions":["문자열","문자열","문자열"]}`;

        const controller = new AbortController();
        let timedOut = false;
        let idleTimer: ReturnType<typeof setTimeout> | undefined;
        let maxTimer: ReturnType<typeof setTimeout> | undefined;
        const resetIdle = () => {
          if (idleTimer) clearTimeout(idleTimer);
          idleTimer = setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, idleTimeoutMs);
        };

        let streamedText = "";
        try {
          resetIdle();
          maxTimer = setTimeout(() => {
            timedOut = true;
            controller.abort();
          }, 55000);

          const stream = await ai.models.generateContentStream({
            model,
            contents: prompt + schemaGuide,
            config: {
              abortSignal: controller.signal,
              thinkingConfig: { thinkingLevel },
              systemInstruction:
                "You are a concise Korean personal finance analyst. Return compact JSON strictly under 1200 tokens: every string field must be 1 crisp sentence (max 55 Korean characters), with exactly 3 habitAnalysis, 2 overspendingAreas, 3 savingStrategies, and 3 immediateActions.",
              responseMimeType: "application/json",
              ...(useSchema ? { responseSchema: analysisSchema } : {}),
            },
          });

          for await (const chunk of stream) {
            resetIdle();
            if (chunk.text) {
              streamedText += chunk.text;
            }
          }
        } catch (err) {
          if (timedOut) {
            throw new Error("AI_TIMEOUT");
          }
          throw err;
        } finally {
          if (idleTimer) clearTimeout(idleTimer);
          if (maxTimer) clearTimeout(maxTimer);
        }

        const rawText = extractCleanJsonText(streamedText, "{}");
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

      const modelBlockedInRequest = new Set<string>();
      const startWithHydrogen =
        Date.now() < liteCooldownUntil && Date.now() >= hydrogenCooldownUntil;

      const candidatePlan: Array<{
        model: "gemini-4-hydrogen" | "gemini-3.1-flash-lite";
        thinkingLevel: typeof ThinkingLevel.LOW | typeof ThinkingLevel.MINIMAL;
        timeoutMs: number;
        delayBeforeMs: number;
        useSchema: boolean;
      }> = startWithHydrogen
        ? [
            { model: "gemini-4-hydrogen", thinkingLevel: ThinkingLevel.LOW, timeoutMs: 25000, delayBeforeMs: 0, useSchema: true },
            { model: "gemini-3.1-flash-lite", thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 30000, delayBeforeMs: 500, useSchema: true },
            { model: "gemini-3.1-flash-lite", thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 35000, delayBeforeMs: 2000, useSchema: false },
          ]
        : [
            { model: "gemini-3.1-flash-lite", thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 30000, delayBeforeMs: 0, useSchema: true },
            { model: "gemini-4-hydrogen", thinkingLevel: ThinkingLevel.LOW, timeoutMs: 25000, delayBeforeMs: 400, useSchema: true },
            { model: "gemini-3.1-flash-lite", thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 35000, delayBeforeMs: 1800, useSchema: false },
            { model: "gemini-3.1-flash-lite", thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 35000, delayBeforeMs: 3200, useSchema: true },
          ];

      let parsed;
      let lastErr: unknown;
      let executedAttempts = 0;
      for (let i = 0; i < candidatePlan.length; i++) {
        const step = candidatePlan[i];
        if (modelBlockedInRequest.has(step.model)) {
          continue;
        }
        if (step.model === "gemini-4-hydrogen" && Date.now() < hydrogenCooldownUntil) {
          continue;
        }
        if (step.model === "gemini-3.1-flash-lite" && Date.now() < liteCooldownUntil) {
          continue;
        }
        if (executedAttempts > 0 && step.delayBeforeMs > 0) {
          await new Promise((resolve) => setTimeout(resolve, step.delayBeforeMs));
        }
        executedAttempts++;
        try {
          parsed = await runAnalyzeModel(step.model, step.thinkingLevel, step.timeoutMs, step.useSchema);
          break;
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          const errStatus = getErrorStatus(err);
          const isRateLimit = errStatus === 429 || errMsg.includes("429") || errMsg.includes("RESOURCE_EXHAUSTED");
          const isDailyQuota = errMsg.includes("PerDay") || errMsg.includes("RequestsPerDay");
          const isUnavailable = errStatus === 503 || errMsg.includes("UNAVAILABLE");

          if (!lastErr || !(isRateLimit && isDailyQuota && step.model === "gemini-4-hydrogen")) {
            lastErr = err;
          }

          if (isRateLimit) {
            modelBlockedInRequest.add(step.model);
            markModelCooldown(step.model, isDailyQuota ? 12 * 60 * 60_000 : 60_000);
          } else if (isUnavailable && step.model === "gemini-4-hydrogen") {
            markModelCooldown("gemini-4-hydrogen", 60_000);
          }

          if (
            errMsg === "MISSING_API_KEY" ||
            errStatus === 403 ||
            errMsg.includes("API_KEY_INVALID") ||
            (!isRetryableError(err) && i > 0)
          ) {
            throw err;
          }
        }
      }

      if (!parsed) {
        throw lastErr ?? new Error("EMPTY_AI_RESPONSE");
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
      const { status, message } = extractErrorMessage(err);
      if (status === 500) {
        console.error("[/api/analyze internal]", err instanceof Error ? err.message : String(err));
      }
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

      const runParseModel = async (
        model: string,
        thinkingLevel: typeof ThinkingLevel.LOW | typeof ThinkingLevel.MINIMAL,
        timeoutMs: number
      ) => {
        const response = await withAbortTimeout(
          (signal) =>
            ai.models.generateContent({
              model,
              contents: `다음 자유 형식의 지출 메모에서 날짜, 항목명, 금액(KRW 정수), 카테고리를 추출해 주세요.
기본 날짜(날짜가 명시되지 않은 경우): ${fallbackDate}
사용 가능한 카테고리 목록(반드시 이 중 하나 선택):
["식비", "배달·외식", "카페·간식", "쇼핑·의류", "교통·차량", "구독·통신", "문화·여가", "생활·마트", "건강·의료", "기타"]

입력 텍스트:
${rawText.slice(0, 3000)}`,
              config: {
                abortSignal: signal,
                thinkingConfig: { thinkingLevel },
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
            }),
          timeoutMs
        );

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
      };

      const parseStartWithHydrogen =
        Date.now() < liteCooldownUntil && Date.now() >= hydrogenCooldownUntil;
      const parsePlan: Array<{
        model: "gemini-4-hydrogen" | "gemini-3.1-flash-lite";
        thinkingLevel: typeof ThinkingLevel.LOW | typeof ThinkingLevel.MINIMAL;
        timeoutMs: number;
      }> = parseStartWithHydrogen
        ? [
            { model: "gemini-4-hydrogen", thinkingLevel: ThinkingLevel.LOW, timeoutMs: 14000 },
            { model: "gemini-3.1-flash-lite", thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 18000 },
            { model: "gemini-3.1-flash-lite", thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 20000 },
          ]
        : [
            { model: "gemini-3.1-flash-lite", thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 16000 },
            { model: "gemini-4-hydrogen", thinkingLevel: ThinkingLevel.LOW, timeoutMs: 15000 },
            { model: "gemini-3.1-flash-lite", thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 18000 },
            { model: "gemini-3.1-flash-lite", thinkingLevel: ThinkingLevel.MINIMAL, timeoutMs: 20000 },
          ];

      let parsed;
      let parseLastErr: unknown;
      const parseBlocked = new Set<string>();
      let parseExecuted = 0;
      for (let i = 0; i < parsePlan.length; i++) {
        const step = parsePlan[i];
        if (parseBlocked.has(step.model)) continue;
        if (step.model === "gemini-4-hydrogen" && Date.now() < hydrogenCooldownUntil) continue;
        if (step.model === "gemini-3.1-flash-lite" && Date.now() < liteCooldownUntil) continue;
        if (parseExecuted > 0) {
          await new Promise((resolve) => setTimeout(resolve, parseExecuted === 1 ? 600 : 2000));
        }
        parseExecuted++;
        try {
          parsed = await runParseModel(step.model, step.thinkingLevel, step.timeoutMs);
          break;
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          const errStatus = getErrorStatus(err);
          if (errMsg === "MISSING_API_KEY" || errStatus === 403 || errMsg.includes("API_KEY_INVALID")) {
            throw err;
          }
          const isDailyQuota = errMsg.includes("PerDay") || errMsg.includes("RequestsPerDay");
          const isRateLimit = errStatus === 429 || errMsg.includes("429") || errMsg.includes("RESOURCE_EXHAUSTED");
          if (!parseLastErr || !(isRateLimit && isDailyQuota && step.model === "gemini-4-hydrogen")) {
            parseLastErr = err;
          }
          if (isRateLimit) {
            parseBlocked.add(step.model);
            markModelCooldown(step.model, isDailyQuota ? 12 * 60 * 60_000 : 60_000);
          } else if (step.model === "gemini-4-hydrogen" && (errStatus === 503 || errMsg.includes("UNAVAILABLE"))) {
            markModelCooldown("gemini-4-hydrogen", 60_000);
          }
        }
      }
      if (!parsed) {
        throw parseLastErr ?? new Error("EMPTY_AI_RESPONSE");
      }

      res.json({ items: parsed });
    } catch (err) {
      const { status, message } = extractErrorMessage(err);
      if (status === 500) {
        console.error("[/api/parse-expenses internal]", err instanceof Error ? err.message : String(err));
      }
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
