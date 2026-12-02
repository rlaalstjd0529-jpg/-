import { Check, RotateCcw } from "lucide-react";
import { FormEvent, useState } from "react";
import { EXPENSE_CATEGORIES, ExpenseCategory, ExpenseItem } from "../types";
import { formatKrw } from "../utils/format";
import { SpotThumbnail } from "./SpotThumbnail";

interface BudgetSettingsViewProps {
  categoryBudgets: Record<ExpenseCategory, number>;
  expenses: ExpenseItem[];
  onSaveCategoryBudgets: (categories: Record<ExpenseCategory, number>) => void;
  onResetDefaults: () => void;
}

export function BudgetSettingsView({
  categoryBudgets,
  expenses,
  onSaveCategoryBudgets,
  onResetDefaults,
}: BudgetSettingsViewProps) {
  const [categoryDrafts, setCategoryDrafts] = useState<Record<ExpenseCategory, string>>(() => {
    const init = {} as Record<ExpenseCategory, string>;
    for (const cat of EXPENSE_CATEGORIES) {
      init[cat] = String(categoryBudgets[cat] ?? 0);
    }
    return init;
  });
  const [savedNotice, setSavedNotice] = useState(false);

  const spentByCategory = EXPENSE_CATEGORIES.reduce((acc, cat) => {
    acc[cat] = expenses
      .filter((e) => e.category === cat)
      .reduce((sum, e) => sum + e.amount, 0);
    return acc;
  }, {} as Record<ExpenseCategory, number>);

  const categorySum = EXPENSE_CATEGORIES.reduce(
    (s, cat) => s + (Number(categoryDrafts[cat]) || 0),
    0
  );

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const nextCats = {} as Record<ExpenseCategory, number>;
    for (const cat of EXPENSE_CATEGORIES) {
      nextCats[cat] = Math.max(0, Math.round(Number(categoryDrafts[cat]) || 0));
    }
    onSaveCategoryBudgets(nextCats);
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2500);
  };

  const handleApplyDefaults = () => {
    onResetDefaults();
    setCategoryDrafts({
      "식비": "220000",
      "배달·외식": "180000",
      "카페·간식": "70000",
      "쇼핑·의류": "150000",
      "생활·마트": "140000",
      "교통·차량": "100000",
      "구독·통신": "90000",
      "문화·여가": "100000",
      "건강·의료": "80000",
      "기타": "70000",
    });
    setSavedNotice(true);
    setTimeout(() => setSavedNotice(false), 2500);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-6">
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-5 border-b border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-3.5">
            <SpotThumbnail category="예산" size="lg" />
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                카테고리별 적정 예산 및 현재 소진율
              </h2>
              <p className="text-xs text-slate-500 mt-0.5 font-mono-num">
                카테고리별 상한선 합계 {formatKrw(categorySum)} · 초과 지출 시 가계부에 자동 표시됩니다.
                {savedNotice && (
                  <span className="ml-2 text-emerald-700 font-semibold">설정이 저장되었습니다.</span>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleApplyDefaults}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 hover:bg-slate-50 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>기본값 되돌리기</span>
            </button>
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
            >
              <Check className="w-3.5 h-3.5" />
              <span>예산 저장</span>
            </button>
          </div>
        </div>

        <div className="divide-y divide-slate-100">
          {EXPENSE_CATEGORIES.map((cat) => {
            const cap = Number(categoryDrafts[cat]) || 0;
            const spent = spentByCategory[cat] || 0;
            const pct = cap > 0 ? Math.min(100, Math.round((spent / cap) * 100)) : 0;
            const isOver = cap > 0 && spent > cap;

            return (
              <div
                key={cat}
                className="px-6 py-4 grid grid-cols-1 md:grid-cols-12 gap-4 items-center"
              >
                <div className="md:col-span-3 flex items-center gap-3">
                  <SpotThumbnail category={cat} size="sm" />
                  <div>
                    <div className="text-sm font-medium text-slate-900">{cat}</div>
                    <div className="text-xs font-mono-num text-slate-500 mt-0.5">
                      현재 사용 {formatKrw(spent)}
                    </div>
                  </div>
                </div>

                <div className="md:col-span-5">
                  <div className="flex justify-between text-xs mb-1">
                    <span className={isOver ? "text-rose-600 font-semibold" : "text-slate-500"}>
                      {isOver ? `${formatKrw(spent - cap)} 초과` : `${pct}% 사용`}
                    </span>
                    <span className="font-mono-num text-slate-500">{formatKrw(cap)}</span>
                  </div>
                  <div className="w-full h-1.5 bg-slate-100 rounded-sm overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${
                        isOver ? "bg-rose-600" : pct >= 85 ? "bg-amber-500" : "bg-emerald-600"
                      }`}
                      style={{ width: `${Math.min(100, pct)}%` }}
                    />
                  </div>
                </div>

                <div className="md:col-span-4 flex justify-end">
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() =>
                        setCategoryDrafts((prev) => ({
                          ...prev,
                          [cat]: String(Math.max(0, (Number(prev[cat]) || 0) - 100)),
                        }))
                      }
                      aria-label={`${cat} 100원 빼기`}
                      className="px-2 py-1.5 text-xs font-mono-num text-slate-600 bg-slate-100 hover:bg-slate-200 rounded transition-colors whitespace-nowrap shrink-0"
                    >
                      -100
                    </button>
                    <input
                      type="number"
                      min={0}
                      step={100}
                      aria-label={`${cat} 월 예산`}
                      value={categoryDrafts[cat]}
                      onChange={(e) =>
                        setCategoryDrafts((prev) => ({ ...prev, [cat]: e.target.value }))
                      }
                      className="w-32 px-3 py-1.5 text-sm font-mono-num text-right text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:border-emerald-600"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setCategoryDrafts((prev) => ({
                          ...prev,
                          [cat]: String((Number(prev[cat]) || 0) + 100),
                        }))
                      }
                      aria-label={`${cat} 100원 더하기`}
                      className="px-2 py-1.5 text-xs font-mono-num text-slate-600 bg-slate-100 hover:bg-slate-200 rounded transition-colors whitespace-nowrap shrink-0"
                    >
                      +100
                    </button>
                    <span className="text-xs text-slate-500">원</span>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </section>
    </form>
  );
}
