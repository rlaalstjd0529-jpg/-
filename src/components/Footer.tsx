export function Footer() {
  return (
    <footer className="bg-white border-t border-slate-200 text-slate-600">
      <div className="max-w-[1440px] mx-auto px-6 py-7">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
            <span className="font-bold text-slate-900 tracking-tight">
              AI 소비습관 분석 가계부
            </span>
            <span className="text-slate-300" aria-hidden="true">|</span>
            <span className="text-xs font-medium text-slate-700">A반 7조</span>
            <span className="text-slate-300" aria-hidden="true">|</span>
            <span className="text-xs text-slate-500">2026 웹페이지 만들기 기말과제</span>
          </div>
          <p className="text-xs text-slate-400 font-mono-num">@2026 A반 7조</p>
        </div>
      </div>
    </footer>
  );
}
