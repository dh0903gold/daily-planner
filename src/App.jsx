import React, { useEffect, useMemo, useState } from "react";

// 안전한 localStorage 접근 유틸 (SSR/프리뷰 대비)
const ls = {
  get(key) {
    try {
      if (typeof window === "undefined") return null;
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  set(key, val) {
    try {
      if (typeof window === "undefined") return;
      window.localStorage.setItem(key, val);
    } catch {}
  },
};

const defaultRow = () => ({
  subject: "",
  plan: "",
  check: "",
  minutes: 0,
});

const defaultData = () => ({
  memo: "",
  rows: [defaultRow()],
  summary: "",
});

export default function App() {
  // ---- 날짜(입장 시 오늘로 자동 세팅) ----
  const isoToday = () => {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, "0");
    const d = String(now.getDate()).padStart(2, "0");
    return `${y}-${m}-${d}`;
  };

  // ---- 날짜 유틸 ----
  const parseISO = (iso) => {
    const [y, m, d] = iso.split("-").map(Number);
    return new Date(y, m - 1, d);
  };
  const toISO = (d) => {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    return `${y}-${m}-${day}`;
  };
  const addDays = (d, n) => {
    const t = new Date(d);
    t.setDate(t.getDate() + n);
    return t;
  };
  const getMonday = (d) => {
    const day = d.getDay(); // 0=일,1=월,...
    const diff = day === 0 ? -6 : 1 - day; // 월요일로 이동
    return addDays(d, diff);
  };
  const getSunday = (d) => addDays(getMonday(d), 6);
  const isSunday = (d) => d.getDay() === 0;
  const isWeekday = (d) => {
    const g = d.getDay();
    return g >= 1 && g <= 5; // 월~금
  };

  const [date, setDate] = useState(isoToday());

  // ---- 수능일 (기본값: 올해 11월 둘째 목요일, 이미 지났으면 내년) ----
  const secondThursdayOfNovember = (year) => {
    const firstDay = new Date(year, 10, 1);
    const dayOfWeek = firstDay.getDay();
    const firstThursdayDate = 1 + ((4 - dayOfWeek + 7) % 7);
    const secondThursdayDate = firstThursdayDate + 7;
    return new Date(year, 10, secondThursdayDate);
  };
  const defaultSuneungDate = () => {
    const today = new Date();
    const thisYear = today.getFullYear();
    const candidate = secondThursdayOfNovember(thisYear);
    if (candidate >= new Date(thisYear, today.getMonth(), today.getDate())) return candidate;
    return secondThursdayOfNovember(thisYear + 1);
  };

  // 초기값은 기본값으로 두고, 마운트 후 저장값 로드(SSR/프리뷰 안전)
  const [suneung, setSuneung] = useState(defaultSuneungDate());
  const [suneungEdit, setSuneungEdit] = useState(false);
  useEffect(() => {
    const raw = ls.get("suneung-date");
    if (raw) {
      const d = new Date(raw);
      if (!isNaN(d.getTime())) setSuneung(d);
    }
  }, []);

  const suneungISO = `${suneung.getFullYear()}-${String(suneung.getMonth() + 1).padStart(2, "0")}-${String(
    suneung.getDate()
  ).padStart(2, "0")}`;
  useEffect(() => {
    ls.set("suneung-date", suneungISO);
  }, [suneungISO]);

  // ---- 저장 로직 ----
  const storageKey = useMemo(() => `planner-${date}`, [date]);
  const [data, setData] = useState(defaultData());
  const [savedTick, setSavedTick] = useState(0);

  useEffect(() => {
    const raw = ls.get(storageKey);
    if (raw) {
      try {
        setData(JSON.parse(raw));
      } catch {
        setData(defaultData());
      }
    } else {
      setData(defaultData());
    }
  }, [storageKey]);

  useEffect(() => {
    ls.set(storageKey, JSON.stringify(data));
    setSavedTick((t) => t + 1);
  }, [data, storageKey]);

  const addRow = () => setData((d) => ({ ...d, rows: [...d.rows, defaultRow()] }));
  const removeRow = (idx) => setData((d) => ({ ...d, rows: d.rows.filter((_, i) => i !== idx) }));
  const updateRow = (idx, field, value) =>
    setData((d) => ({
      ...d,
      rows: d.rows.map((r, i) => (i === idx ? { ...r, [field]: value } : r)),
    }));

  const totalRowMinutes = data.rows.reduce((a, r) => a + (Number(r.minutes) || 0), 0);
  const fromMinutes = (min) => ({ h: Math.floor(min / 60), m: min % 60 });

  // ---- D-데이 계산 ----
  const startOfDay = (dt) => new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
  const ddayNumber = Math.ceil((startOfDay(suneung) - startOfDay(new Date())) / (1000 * 60 * 60 * 24));
  const ddayLabel = ddayNumber > 0 ? `D-${ddayNumber}` : ddayNumber === 0 ? "D-DAY" : `D+${Math.abs(ddayNumber)}`;

  // ---- 실시간 반영 주말(일요일만) 자동 편성 ----
  const [autoPlannedInfo, setAutoPlannedInfo] = useState(null); // {generatedDates: string[]}
  const isEmptyPlanner = (obj) => {
    if (!obj) return true;
    const memoEmpty = !obj.memo?.trim();
    const onlyOneEmptyRow =
      Array.isArray(obj.rows) &&
      obj.rows.length === 1 &&
      !obj.rows[0].subject &&
      !obj.rows[0].plan &&
      !obj.rows[0].minutes;
    const summaryEmpty = !obj.summary?.trim();
    return memoEmpty && onlyOneEmptyRow && summaryEmpty;
  };

  const collectWeekPerformance = (weekMonISO) => {
    // 월~금의 확인 상태를 수집 (X=2점, △=1점)
    const scores = {}; // subject -> {score, x, tri}
    for (let i = 0; i < 5; i++) {
      const iso = toISO(addDays(parseISO(weekMonISO), i));
      const raw = ls.get(`planner-${iso}`);
      if (!raw) continue;
      try {
        const obj = JSON.parse(raw);
        (obj.rows || []).forEach((r) => {
          if (!r?.subject) return;
          const mark = r.check;
          if (mark === "X" || mark === "△") {
            const w = mark === "X" ? 2 : 1;
            if (!scores[r.subject]) scores[r.subject] = { score: 0, x: 0, tri: 0 };
            scores[r.subject].score += w;
            if (mark === "X") scores[r.subject].x += 1;
            else scores[r.subject].tri += 1;
          }
        });
      } catch {}
    }
    return scores;
  };

  const generateSundayPlan = (baseDate, { overwrite } = { overwrite: false }) => {
    // baseDate가 속한 주의 월~금 성과로 그 주 '일요일' 계획 생성
    const d = parseISO(baseDate);
    const monday = getMonday(d);
    const weekMonISO = toISO(monday);
    const scores = collectWeekPerformance(weekMonISO);

    const subjects = Object.entries(scores)
      .sort((a, b) => b[1].score - a[1].score || b[1].x - a[1].x || b[1].tri - a[1].tri)
      .map(([subject, stat]) => ({ subject, ...stat }));

    if (subjects.length === 0) return null;

    const sundayISO = toISO(getSunday(d));

    // 분배: 모든 과목을 일요일에 배치, 분 = (2*X+△)*30 (30~180)
    const rows = subjects.map((s) => ({
      subject: s.subject,
      plan: `주중 미완료 보완/복습 (X:${s.x}, △:${s.tri})`,
      check: "",
      minutes: Math.min(180, Math.max(30, (2 * s.x + s.tri) * 30)),
    }));

    const key = `planner-${sundayISO}`;
    const raw = ls.get(key);
    let shouldWrite = true;
    if (raw && !overwrite) {
      try { shouldWrite = isEmptyPlanner(JSON.parse(raw)); } catch { shouldWrite = true; }
    }
    if (shouldWrite || overwrite) {
      const obj = { memo: "자동 편성된 일요일 일정입니다.", rows, summary: "" };
      ls.set(key, JSON.stringify(obj));
      return { generatedDates: [sundayISO] };
    }
    return null;
  };

  // 1) 일요일 화면을 열면 생성(비었을 때)
  useEffect(() => {
    const dt = parseISO(date);
    if (isSunday(dt)) {
      const res = generateSundayPlan(date, { overwrite: false });
      if (res) setAutoPlannedInfo(res); else setAutoPlannedInfo(null);
    } else {
      setAutoPlannedInfo(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date]);

  // 2) 월~금에서 체크/분량을 수정하면 해당 주의 '일요일' 계획을 즉시 갱신(overwrite)
  useEffect(() => {
    const dt = parseISO(date);
    if (isWeekday(dt)) {
      generateSundayPlan(date, { overwrite: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900 p-4 sm:p-8">
      <div className="max-w-5xl mx-auto bg-white rounded-2xl shadow-sm border border-neutral-200 p-4 sm:p-6">
        {/* 헤더 */}
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-4">
          <div className="flex items-center gap-3">
            <div className="text-2xl font-bold">일일 플래너</div>
            {/* 들어왔을 때 오늘 날짜로 자동 세팅 */}
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="border rounded-xl px-3 py-2 text-sm"
            />
          </div>

          {/* 우측 상단: 수능 D-데이 */}
          <div className="flex items-center gap-2 self-start sm:self-auto">
            <div className="text-right">
              <div className="text-xs text-neutral-500">수능일: {suneungISO}</div>
              <div className="text-lg font-bold text-red-600">{ddayLabel}</div>
              <div className="text-[10px] text-neutral-400">개인 브라우저에만 저장돼요</div>
            </div>
            <button
              onClick={() => setSuneungEdit((v) => !v)}
              className="px-3 py-2 rounded-xl border text-sm hover:bg-neutral-50"
              title="수능일 설정"
            >
              설정
            </button>
          </div>
        </div>

        {suneungEdit && (
          <div className="mt-2 flex items-center justify-end gap-2">
            <input
              type="date"
              value={suneungISO}
              onChange={(e) => setSuneung(new Date(e.target.value))}
              className="border rounded-xl px-3 py-2 text-sm"
            />
            <button
              onClick={() => setSuneungEdit(false)}
              className="px-3 py-2 rounded-xl border text-sm hover:bg-neutral-50"
            >
              완료
            </button>
          </div>
        )}

        {/* 자동 편성 안내 배너 (일요일 전용) */}
        {autoPlannedInfo && (
          <div className="mt-3 border rounded-xl p-3 bg-amber-50 text-amber-800 text-sm">
            일요일 일정이 자동으로 편성되었어요: {autoPlannedInfo.generatedDates.join(", ")}
          </div>
        )}

        {/* 메모 */}
        <section className="mt-5">
          <div className="flex items-center justify-between">
            <h2 className="font-semibold">메모</h2>
            <div className="text-xs text-neutral-500">자동 저장됨 • {savedTick}</div>
          </div>
          <textarea
            value={data.memo}
            onChange={(e) => setData({ ...data, memo: e.target.value })}
            placeholder="오늘의 목표, 다짐 등을 적어보세요"
            className="mt-2 w-full border rounded-xl p-3 min-h-[72px]"
          />
        </section>

        {/* 공부 계획 표 */}
        <section className="mt-8">
          <h2 className="font-semibold mb-2">공부 계획</h2>
          <div className="overflow-x-auto">
            <table className="w-full border-separate [border-spacing:0]">
              <thead>
                <tr className="bg-neutral-100">
                  <th className="border border-neutral-200 p-2 text-left w-28">과목</th>
                  <th className="border border-neutral-200 p-2 text-left">공부 계획</th>
                  <th className="border border-neutral-200 p-2 text-center w-28">확인</th>
                  <th className="border border-neutral-200 p-2 text-center w-40">총공부량 (분)</th>
                  <th className="border border-neutral-200 p-2 w-16"></th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r, idx) => (
                  <tr key={idx}>
                    <td className="border border-neutral-200 p-2 align-top">
                      <input
                        value={r.subject}
                        onChange={(e) => updateRow(idx, "subject", e.target.value)}
                        placeholder="예: 수학"
                        className="w-full border rounded-lg px-2 py-1"
                      />
                    </td>
                    <td className="border border-neutral-200 p-2 align-top">
                      <textarea
                        value={r.plan}
                        onChange={(e) => updateRow(idx, "plan", e.target.value)}
                        placeholder="학습할 내용 작성"
                        className="w-full border rounded-lg px-2 py-1 min-h-[42px]"
                      />
                    </td>
                    <td className="border border-neutral-200 p-2 align-top text-center">
                      <div className="flex items-center justify-center gap-2">
                        {["○", "△", "X"].map((opt) => (
                          <button
                            key={opt}
                            onClick={() => updateRow(idx, "check", r.check === opt ? "" : opt)}
                            className={`px-2 py-1 rounded-lg border ${r.check === opt ? "bg-red-500 text-white" : ""}`}
                          >
                            {opt}
                          </button>
                        ))}
                      </div>
                    </td>
                    <td className="border border-neutral-200 p-2 align-top">
                      <input
                        type="number"
                        min={0}
                        value={r.minutes}
                        onChange={(e) => updateRow(idx, "minutes", Number(e.target.value))}
                        className="w-24 border rounded-lg px-2 py-1"
                      />
                    </td>
                    <td className="border border-neutral-200 p-2 text-center align-top">
                      <button onClick={() => removeRow(idx)} className="px-2 py-1 rounded-lg border hover:bg-neutral-50">
                        삭제
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="mt-3 flex items-center justify-between">
            <button onClick={addRow} className="px-4 py-2 rounded-xl border bg-neutral-50 hover:bg-neutral-100">
              + 항목 추가
            </button>
            <div className="text-sm text-neutral-700">
              합계: <b>{fromMinutes(totalRowMinutes).h}</b> h <b>{fromMinutes(totalRowMinutes).m}</b> m
            </div>
          </div>
        </section>

        <section className="mt-8">
          <h2 className="font-semibold">핵심정리</h2>
          <textarea
            value={data.summary}
            onChange={(e) => setData({ ...data, summary: e.target.value })}
            placeholder="오늘의 핵심만 간단히 정리"
            className="mt-2 w-full border rounded-xl p-3 min-h-[120px]"
          />
        </section>
      </div>
    </div>
  );
}
