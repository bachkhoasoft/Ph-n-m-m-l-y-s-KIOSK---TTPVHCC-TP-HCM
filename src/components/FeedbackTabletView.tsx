import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Lock, Maximize2, Minimize2, Sparkles } from 'lucide-react';
import type { SiteDTO, SiteSnapshotDTO } from '../types/qms';

interface FeedbackTabletViewProps {
  sites: SiteDTO[];
  activeSiteId: number;
  onSelectSite: (siteId: number) => void;
  activeCounterId: number | null;
  onSelectCounter: (counterId: number) => void;
  snapshot: SiteSnapshotDTO | null;
  onRefresh: () => void;
}

const SKYLINE_IMG = '/src/assets/images/saigon_civic_skyline_1798529626757.jpg';

const NEGATIVE_REASONS = [
  'Đợi quá lâu',
  'Thái độ cán bộ chưa tốt',
  'Quy trình thủ tục phức tạp',
  'Hướng dẫn hồ sơ chưa rõ ràng',
  'Cơ sở vật chất sảnh chờ chưa tốt',
];

const RATING_OPTIONS = [
  {
    rating: 1,
    emoji: '😠',
    label: 'Không hài lòng',
    colorClass: 'bg-red-50 border-red-300 text-[#DA251D] hover:bg-red-100',
    sizeClass: 'py-6',
  },
  {
    rating: 2,
    emoji: '😐',
    label: 'Bình thường',
    colorClass: 'bg-amber-50 border-amber-300 text-amber-800 hover:bg-amber-100',
    sizeClass: 'py-6',
  },
  {
    rating: 4,
    emoji: '🙂',
    label: 'Hài lòng',
    colorClass: 'bg-emerald-50 border-emerald-300 text-emerald-800 hover:bg-emerald-100',
    sizeClass: 'py-6',
  },
  {
    rating: 5,
    emoji: '😍',
    label: 'Rất hài lòng',
    colorClass: 'bg-emerald-600 border-emerald-700 text-white hover:bg-emerald-700 shadow-lg',
    sizeClass: 'py-8 scale-[1.03]',
  },
];

export default function FeedbackTabletView({
  sites,
  activeSiteId,
  onSelectSite,
  activeCounterId,
  onSelectCounter,
  snapshot,
  onRefresh,
}: FeedbackTabletViewProps) {
  const [fullscreenMode, setFullscreenMode] = useState(false);
  const [selectedNegativeRating, setSelectedNegativeRating] = useState<number | null>(null);
  const [selectedReasons, setSelectedReasons] = useState<string[]>([]);
  const [comment, setComment] = useState('');
  const [thankYouVisible, setThankYouVisible] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [timeoutSec, setTimeoutSec] = useState(15);

  const counters = snapshot?.counters ?? [];
  const counter = useMemo(
    () => counters.find((c) => c.id === activeCounterId) ?? counters[0] ?? null,
    [counters, activeCounterId],
  );

  useEffect(() => {
    if (!activeCounterId && counters.length > 0) {
      onSelectCounter(counters[0].id);
    }
  }, [activeCounterId, counters, onSelectCounter]);

  const currentTicket = counter?.currentTicket ?? null;
  const feedbackTicket = counter?.feedbackTicket ?? null;

  // 15-second auto-dismiss countdown when rating prompt is open (SRS IV.5 & V.5.2)
  useEffect(() => {
    if (!feedbackTicket || selectedNegativeRating !== null || thankYouVisible) return;
    setTimeoutSec(15);
    const timer = setInterval(() => {
      setTimeoutSec((prev) => {
        if (prev <= 1) {
          clearInterval(timer);
          if (counter) {
            fetch(`/api/counters/${counter.id}/dismiss-feedback`, { method: 'POST' })
              .then(() => onRefresh())
              .catch(() => undefined);
          }
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [feedbackTicket?.id, selectedNegativeRating, thankYouVisible, counter?.id]);

  const submitRating = async (rating: number, reasons: string[] = [], note = '') => {
    if (!counter || !feedbackTicket) return;
    setSubmitting(true);
    try {
      const res = await fetch('/api/feedback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          counterId: counter.id,
          ticketId: feedbackTicket.id,
          rating,
          reasons,
          comment: note,
        }),
      });
      if (res.ok) {
        setSelectedNegativeRating(null);
        setSelectedReasons([]);
        setComment('');
        setThankYouVisible(true);
        setTimeout(() => {
          setThankYouVisible(false);
          onRefresh();
        }, 3000);
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleTapRating = (rating: number) => {
    if (rating <= 2) {
      setSelectedNegativeRating(rating);
    } else {
      submitRating(rating);
    }
  };

  const toggleReason = (reason: string) => {
    setSelectedReasons((prev) =>
      prev.includes(reason) ? prev.filter((r) => r !== reason) : [...prev, reason],
    );
  };

  return (
    <div
      className={
        fullscreenMode
          ? 'fixed inset-0 z-50 bg-slate-950 flex items-center justify-center p-4'
          : 'max-w-5xl mx-auto px-4 sm:px-6 py-6 space-y-5'
      }
    >
      {!fullscreenMode && (
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              Tablet Đánh Giá Sự Hài Lòng SIPAS (8–10 inch Kiosk Mode)
            </h1>
            <p className="text-sm text-slate-600 mt-0.5">
              Tự động kích hoạt 4 biểu tượng cảm xúc ngay khi Cán bộ bấm &ldquo;Hoàn thành&rdquo; · Tự đóng sau 15 giây · Góp ý nhanh khi chọn Chưa hài lòng
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <select
              value={activeSiteId}
              onChange={(e) => onSelectSite(Number(e.target.value))}
              className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-800"
            >
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.siteCode}
                </option>
              ))}
            </select>

            <select
              value={counter?.id ?? ''}
              onChange={(e) => onSelectCounter(Number(e.target.value))}
              className="h-10 px-3 rounded-lg border border-[#0047AB] bg-white text-sm font-bold text-[#0047AB]"
            >
              {counters.map((c) => (
                <option key={c.id} value={c.id}>
                  Tablet Quầy {c.counterNumber} — {c.staffName}
                </option>
              ))}
            </select>

            <button
              onClick={() => setFullscreenMode(true)}
              className="inline-flex items-center gap-2 h-10 px-3.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 hover:bg-slate-50"
            >
              <Maximize2 className="w-4 h-4" />
              Khóa Kiosk Mode
            </button>
          </div>
        </div>
      )}

      {/* Horizontal 10-inch Tablet Bezel */}
      <div
        className={`relative w-full ${
          fullscreenMode ? 'max-w-5xl h-[86vh]' : 'aspect-[16/10] min-h-[520px]'
        } rounded-[32px] border-[14px] border-slate-900 bg-white shadow-2xl overflow-hidden flex flex-col`}
      >
        {fullscreenMode && (
          <button
            onClick={() => setFullscreenMode(false)}
            className="absolute top-3 right-3 z-50 p-2 rounded-full bg-black/45 text-white hover:bg-black/75"
          >
            <Minimize2 className="w-4 h-4" />
          </button>
        )}

        {/* STATE 4: THANK YOU (3 seconds) */}
        {thankYouVisible ? (
          <div className="flex-1 bg-[#0047AB] text-white flex flex-col items-center justify-center p-10 text-center">
            <div className="w-20 h-20 rounded-full bg-emerald-500 flex items-center justify-center mb-5 shadow-lg">
              <CheckCircle2 className="w-11 h-11 text-white" />
            </div>
            <h2 className="text-3xl font-extrabold">Trân trọng cảm ơn Quý công dân!</h2>
            <p className="mt-3 text-base text-white/85 max-w-md">
              Đánh giá SIPAS của Quý khách đã được ghi nhận vào hệ thống để nâng cao chất lượng phục vụ.
            </p>
          </div>
        ) : feedbackTicket && selectedNegativeRating !== null ? (
          /* STATE 3: QUICK REASONS SCREEN (SRS V.5.2 Figure 11) */
          <div className="flex-1 bg-[#F5F7FA] p-8 flex flex-col justify-between">
            <div>
              <div className="text-xs font-bold uppercase tracking-wider text-[#DA251D]">
                GÓP Ý NHANH ĐỂ CẢI THIỆN CHẤT LƯỢNG PHỤC VỤ
              </div>
              <h2 className="text-2xl font-extrabold text-slate-900 mt-1">
                Điều gì khiến Quý khách chưa thực sự hài lòng?
              </h2>
              <p className="text-sm text-slate-600 mt-1">
                Quầy {counter?.counterNumber} · Cán bộ {counter?.staffName} · Phiếu {feedbackTicket.ticketNumber}
              </p>

              <div className="mt-5 flex flex-wrap gap-3">
                {NEGATIVE_REASONS.map((reason) => {
                  const active = selectedReasons.includes(reason);
                  return (
                    <button
                      key={reason}
                      type="button"
                      onClick={() => toggleReason(reason)}
                      className={`min-h-[48px] px-4 py-2.5 rounded-xl border text-sm font-bold transition-colors ${
                        active
                          ? 'bg-[#0047AB] border-[#0047AB] text-white'
                          : 'bg-white border-slate-300 text-slate-800 hover:border-[#0047AB]'
                      }`}
                    >
                      {reason}
                    </button>
                  );
                })}
              </div>

              <div className="mt-5">
                <input
                  type="text"
                  value={comment}
                  onChange={(e) => setComment(e.target.value)}
                  placeholder="Nhập thêm góp ý chi tiết (không bắt buộc)..."
                  className="w-full h-12 px-4 rounded-xl border border-slate-300 bg-white text-sm focus:outline-none focus:border-[#0047AB]"
                />
              </div>
            </div>

            <div className="flex items-center justify-between gap-4 pt-4 border-t border-slate-200">
              <button
                onClick={() => setSelectedNegativeRating(null)}
                className="min-h-[50px] px-5 rounded-xl border border-slate-300 bg-white text-sm font-bold text-slate-700"
              >
                ← Chọn lại mức đánh giá
              </button>
              <button
                disabled={submitting}
                onClick={() => submitRating(selectedNegativeRating, selectedReasons, comment)}
                className="min-h-[52px] px-8 rounded-xl bg-[#0047AB] hover:bg-[#003580] text-white text-base font-extrabold"
              >
                Gửi đánh giá ngay
              </button>
            </div>
          </div>
        ) : feedbackTicket ? (
          /* STATE 2: 4-EMOJI SIPAS SURVEY POPUP (SRS V.5.2 Figure 10) */
          <div className="flex-1 bg-white p-8 flex flex-col justify-between">
            <div className="flex items-start justify-between gap-4">
              <div>
                <div className="text-xs font-bold uppercase tracking-wider text-[#0047AB]">
                  KHẢO SÁT CHỈ SỐ HÀI LÒNG SIPAS · QUẦY {counter?.counterNumber}
                </div>
                <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 mt-1">
                  Quý khách có hài lòng với chất lượng phục vụ không?
                </h2>
                <p className="text-sm text-slate-600 mt-1">
                  Phiếu <strong className="font-mono">{feedbackTicket.ticketNumber}</strong> · Cán bộ phục vụ:{' '}
                  <strong>{counter?.staffName}</strong>
                </p>
              </div>
              <div className="font-mono text-xs font-bold text-slate-500 tabular-nums shrink-0">
                Tự đóng sau {timeoutSec}s
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 my-auto py-4">
              {RATING_OPTIONS.map((opt) => (
                <button
                  key={opt.rating}
                  disabled={submitting}
                  onClick={() => handleTapRating(opt.rating)}
                  className={`rounded-2xl border-2 px-4 flex flex-col items-center justify-center gap-3 transition-transform active:scale-95 ${opt.colorClass} ${opt.sizeClass}`}
                >
                  <span className="text-5xl leading-none" role="img" aria-label={opt.label}>
                    {opt.emoji}
                  </span>
                  <span className="text-base font-extrabold text-center">{opt.label}</span>
                </button>
              ))}
            </div>

            <div className="flex items-center justify-between text-xs text-slate-400 pt-2 border-t border-slate-100">
              <span className="inline-flex items-center gap-1.5">
                <Lock className="w-3.5 h-3.5" />
                Chế độ Kiosk Mode · PoE 24/7
              </span>
              <span>Chạm 1 lần để gửi đánh giá</span>
            </div>
          </div>
        ) : currentTicket ? (
          /* STATE 1: SERVING GREETING SCREEN — NO RATING BUTTONS (SRS V.5.2 Figure 9) */
          <div className="flex-1 bg-gradient-to-br from-[#0047AB] to-[#002868] text-white p-8 flex flex-col justify-between">
            <div className="flex items-center justify-between">
              <div className="text-xs font-bold uppercase tracking-widest text-[#FFCC00]">
                {snapshot?.site.siteName}
              </div>
              <div className="font-ticket text-2xl font-bold">QUẦY {counter?.counterNumber}</div>
            </div>

            <div className="my-auto flex flex-col sm:flex-row items-center gap-8">
              <img
                src={counter?.staffAvatar}
                alt={counter?.staffName}
                referrerPolicy="no-referrer"
                className="w-32 h-32 rounded-2xl object-cover border-4 border-white/25 shadow-lg shrink-0"
              />
              <div>
                <div className="text-lg text-[#FFCC00] font-bold">
                  Xin chào {currentTicket.citizenName ? `Ông/Bà ${currentTicket.citizenName}` : 'Quý công dân'}
                </div>
                <h2 className="text-3xl font-extrabold mt-1">
                  Đang phục vụ số phiếu:{' '}
                  <span className="font-ticket text-5xl text-[#FFCC00] ml-2">
                    {currentTicket.ticketNumber}
                  </span>
                </h2>
                <p className="text-sm text-white/85 mt-3">
                  Thủ tục: <strong>{currentTicket.serviceName}</strong> · Cán bộ tiếp nhận:{' '}
                  <strong>{counter?.staffName}</strong>
                </p>
              </div>
            </div>

            <div className="text-xs text-white/70 flex items-center justify-between border-t border-white/15 pt-3">
              <span>Bảng đánh giá hài lòng sẽ tự động hiển thị sau khi cán bộ hoàn tất hồ sơ.</span>
              <span className="inline-flex items-center gap-1">
                <Sparkles className="w-3.5 h-3.5 text-[#FFCC00]" />
                Hành chính công số
              </span>
            </div>
          </div>
        ) : (
          /* STATE 0: IDLE SCREENSAVER */
          <div className="relative flex-1 flex flex-col justify-end p-8 text-white">
            <img
              src={SKYLINE_IMG}
              alt="Cảnh quan Thành phố Hồ Chí Minh"
              referrerPolicy="no-referrer"
              className="absolute inset-0 w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#002255]/95 via-[#003580]/45 to-transparent" />
            <div className="relative z-10 flex items-end justify-between gap-4">
              <div>
                <div className="text-xs font-bold uppercase tracking-widest text-[#FFCC00]">
                  QUẦY SỐ {counter?.counterNumber} — {counter?.staffName}
                </div>
                <h2 className="text-3xl font-extrabold mt-1">
                  Kính chào Quý công dân đến làm thủ tục hành chính
                </h2>
                <p className="text-sm text-white/85 mt-1">
                  Trung tâm Phục vụ Hành chính công Thành phố Hồ Chí Minh · Minh bạch — Tận tâm — Hiện đại
                </p>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
