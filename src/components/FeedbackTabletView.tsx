import React, { useCallback, useEffect, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  ArrowRight,
  Building2,
  Coffee,
  Maximize2,
  Minimize2,
  Tablet,
} from 'lucide-react';
import type { SiteDTO, SiteSnapshotDTO, TicketDTO } from '../types/qms';

interface FeedbackTabletViewProps {
  sites: SiteDTO[];
  activeSiteId: number;
  onSelectSite: (siteId: number) => void;
  activeCounterId: number | null;
  onSelectCounter: (counterId: number) => void;
  snapshot: SiteSnapshotDTO | null;
  onRefresh: () => void;
  connected?: boolean;
}

const SKYLINE_IMG = '/src/assets/images/saigon_civic_skyline_1798529626757.jpg';
const OFFLINE_QUEUE_KEY = 'qms_offline_feedbacks_v2';

// Appendix Section 3.8 & 8.1: 5 equal-sized face options (Left = Rất hài lòng -> Right = Rất không hài lòng)
const RATING_LEVELS: Array<{
  score: number;
  label: string;
  bg: string;
  border: string;
  text: string;
  stroke: string;
}> = [
  {
    score: 5,
    label: 'Rất hài lòng',
    bg: 'bg-emerald-50 hover:bg-emerald-100',
    border: 'border-emerald-300',
    text: 'text-[#14532D]',
    stroke: '#1B873F',
  },
  {
    score: 4,
    label: 'Hài lòng',
    bg: 'bg-teal-50 hover:bg-teal-100',
    border: 'border-teal-300',
    text: 'text-[#134E4A]',
    stroke: '#0F766E',
  },
  {
    score: 3,
    label: 'Bình thường',
    bg: 'bg-amber-50 hover:bg-amber-100',
    border: 'border-amber-300',
    text: 'text-[#78350F]',
    stroke: '#B45309',
  },
  {
    score: 2,
    label: 'Không hài lòng',
    bg: 'bg-orange-50 hover:bg-orange-100',
    border: 'border-orange-300',
    text: 'text-[#7C2D12]',
    stroke: '#C2410C',
  },
  {
    score: 1,
    label: 'Rất không hài lòng',
    bg: 'bg-rose-50 hover:bg-rose-100',
    border: 'border-rose-300',
    text: 'text-[#7F1D1D]',
    stroke: '#DA251D',
  },
];

// 3x2 grid reasons for Levels 1-3 (NO text input on Tablet per Section 3.8)
const NEGATIVE_REASONS = [
  'Chờ đợi quá lâu',
  'Thái độ phục vụ chưa thân thiện',
  'Hướng dẫn thủ tục chưa rõ ràng',
  'Thời gian giải quyết tại quầy chậm',
  'Cơ sở vật chất / âm thanh chưa tốt',
  'Khác (góp ý chi tiết qua QR)',
];

function FaceSvg({ score, color }: { score: number; color: string }) {
  return (
    <svg viewBox="0 0 64 64" className="w-16 h-16 mx-auto" fill="none">
      <circle cx="32" cy="32" r="28" stroke={color} strokeWidth="3.5" fill="white" />
      <circle cx="22" cy="25" r="3" fill={color} />
      <circle cx="42" cy="25" r="3" fill={color} />
      {score === 5 && (
        <path
          d="M19 36 C22 47, 42 47, 45 36 Z"
          fill={color}
          stroke={color}
          strokeWidth="2.5"
          strokeLinejoin="round"
        />
      )}
      {score === 4 && (
        <path d="M21 38 C25 45, 39 45, 43 38" stroke={color} strokeWidth="3.5" strokeLinecap="round" />
      )}
      {score === 3 && (
        <line x1="22" y1="41" x2="42" y2="41" stroke={color} strokeWidth="3.5" strokeLinecap="round" />
      )}
      {score === 2 && (
        <path d="M22 44 C26 38, 38 38, 42 44" stroke={color} strokeWidth="3.5" strokeLinecap="round" />
      )}
      {score === 1 && (
        <>
          <path d="M18 19 L26 22" stroke={color} strokeWidth="2.5" strokeLinecap="round" />
          <path d="M46 19 L38 22" stroke={color} strokeWidth="2.5" strokeLinecap="round" />
          <path d="M20 46 C25 36, 39 36, 44 46" stroke={color} strokeWidth="3.5" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
}

function getInitials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'CB';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default function FeedbackTabletView({
  sites,
  activeSiteId,
  onSelectSite,
  activeCounterId,
  onSelectCounter,
  snapshot,
  onRefresh,
  connected = true,
}: FeedbackTabletViewProps) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);

  // Session Hold: hold feedback ticket locally even if officer calls next ticket!
  const [heldTicket, setHeldTicket] = useState<TicketDTO | null>(null);
  const [heldCounterId, setHeldCounterId] = useState<number | null>(null);
  const [phase, setPhase] = useState<'idle' | 'rate' | 'reasons' | 'thanks'>('idle');
  const [chosenScore, setChosenScore] = useState<number | null>(null);
  const [selectedReasons, setSelectedReasons] = useState<string[]>([]);
  const [countdown, setCountdown] = useState(15);
  const [submitting, setSubmitting] = useState(false);
  const lastHandledFeedbackIdRef = useRef<number | null>(null);
  const tabletRef = useRef<HTMLDivElement | null>(null);

  const counters = snapshot?.counters ?? [];
  const selectedCounter =
    counters.find((c) => c.id === activeCounterId) ?? counters[0] ?? null;

  useEffect(() => {
    if (!activeCounterId && counters.length > 0) {
      onSelectCounter(counters[0].id);
    }
  }, [activeCounterId, counters, onSelectCounter]);

  useEffect(() => {
    setAvatarFailed(false);
  }, [selectedCounter?.id]);

  // Silent Offline Queue Auto-Flush when connection returns (Section 2.7 & 8.2)
  useEffect(() => {
    if (!connected) return;
    try {
      const raw = localStorage.getItem(OFFLINE_QUEUE_KEY);
      if (!raw) return;
      const queued: Array<{ counterId: number; ticketId: number; rating: number; reasons: string[] }> =
        JSON.parse(raw);
      if (!Array.isArray(queued) || queued.length === 0) return;

      (async () => {
        const remaining: typeof queued = [];
        for (const item of queued) {
          try {
            const res = await fetch('/api/feedback', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(item),
            });
            if (!res.ok) remaining.push(item);
          } catch {
            remaining.push(item);
          }
        }
        if (remaining.length === 0) {
          localStorage.removeItem(OFFLINE_QUEUE_KEY);
        } else {
          localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(remaining));
        }
        onRefresh();
      })();
    } catch {
      // Ignore storage errors
    }
  }, [connected, onRefresh]);

  // Detect new feedbackTicket on counter and activate Session Hold
  useEffect(() => {
    if (!selectedCounter) return;
    const fbT = selectedCounter.feedbackTicket ?? null;
    if (fbT && fbT.id !== lastHandledFeedbackIdRef.current && phase === 'idle') {
      lastHandledFeedbackIdRef.current = fbT.id;
      setHeldTicket(fbT);
      setHeldCounterId(selectedCounter.id);
      setChosenScore(null);
      setSelectedReasons([]);
      setCountdown(15);
      setPhase('rate');
    }
  }, [selectedCounter?.feedbackTicket, selectedCounter?.id, phase]);

  const sendFeedbackPayload = useCallback(
    async (score: number, reasons: string[]) => {
      if (!heldTicket || !heldCounterId || submitting) return;
      setSubmitting(true);
      const payload = {
        counterId: heldCounterId,
        ticketId: heldTicket.id,
        rating: score,
        reasons,
      };
      try {
        const res = await fetch('/api/feedback', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        });
        if (!res.ok) throw new Error('offline');
        onRefresh();
      } catch {
        // Silent offline localStorage buffer (Section 8.2)
        try {
          const existing = JSON.parse(localStorage.getItem(OFFLINE_QUEUE_KEY) || '[]');
          existing.push(payload);
          localStorage.setItem(OFFLINE_QUEUE_KEY, JSON.stringify(existing));
        } catch {
          // Ignore quota error
        }
      } finally {
        setSubmitting(false);
        if (score === 0) {
          // Timeout: return silently to idle/serving
          setHeldTicket(null);
          setPhase('idle');
        } else {
          setChosenScore(score);
          setPhase('thanks');
          setTimeout(() => {
            setHeldTicket(null);
            setPhase('idle');
            setChosenScore(null);
            setSelectedReasons([]);
          }, 4000);
        }
      }
    },
    [heldTicket, heldCounterId, submitting, onRefresh],
  );

  // 15s countdown for Rate & Reasons phases
  useEffect(() => {
    if (phase !== 'rate' && phase !== 'reasons') return;
    if (countdown <= 0) {
      if (phase === 'rate') {
        // Record rating: 0 ("Không đánh giá") on 15s timeout
        sendFeedbackPayload(0, []);
      } else if (phase === 'reasons' && chosenScore !== null) {
        // Auto-submit chosen score & selected reasons on 15s timeout
        sendFeedbackPayload(chosenScore, selectedReasons);
      }
      return;
    }
    const t = setTimeout(() => setCountdown((c) => Math.max(0, c - 1)), 1000);
    return () => clearTimeout(t);
  }, [phase, countdown, chosenScore, selectedReasons, sendFeedbackPayload]);

  const handleTapRating = (score: number) => {
    if (submitting) return;
    setChosenScore(score);
    if (score >= 4) {
      // Levels 4-5: immediate submit
      sendFeedbackPayload(score, []);
    } else {
      // Levels 1-3: open 3x2 reason selector (reset 15s timer)
      setSelectedReasons([]);
      setCountdown(15);
      setPhase('reasons');
    }
  };

  const toggleReason = (reason: string) => {
    setCountdown(15);
    setSelectedReasons((prev) =>
      prev.includes(reason) ? prev.filter((r) => r !== reason) : [...prev, reason],
    );
  };

  const handleToggleFullscreen = () => {
    if (!document.fullscreenElement && tabletRef.current) {
      tabletRef.current.requestFullscreen?.().catch(() => {});
      setIsFullscreen(true);
    } else if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
      setIsFullscreen(false);
    }
  };

  const curTicket = selectedCounter?.currentTicket ?? null;
  const transferGuide = selectedCounter?.transferGuide ?? null;
  const openSiblingCounters = counters.filter(
    (c) =>
      selectedCounter &&
      c.id !== selectedCounter.id &&
      c.status === 'OPEN' &&
      c.primaryPrefixes === selectedCounter.primaryPrefixes,
  );

  const detailedQrUrl =
    typeof window !== 'undefined'
      ? `${window.location.origin}/?view=mobile&site=${snapshot?.site.siteCode ?? 'HCM'}`
      : 'https://hcc.tphcm.gov.vn';

  return (
    <div className="max-w-[1200px] mx-auto px-4 py-4 space-y-3">
      {/* Selector Bar */}
      <div className="bg-white border border-slate-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2">
            <Building2 className="w-4 h-4 text-[#0047AB]" />
            <select
              value={activeSiteId}
              onChange={(e) => onSelectSite(Number(e.target.value))}
              className="text-xs font-bold text-slate-800 bg-transparent focus:outline-none"
            >
              {sites.map((s) => (
                <option key={s.id} value={s.id}>
                  [{s.siteCode}] {s.siteName}
                </option>
              ))}
            </select>
          </div>
          <span className="text-slate-300">|</span>
          <div className="flex items-center gap-2">
            <Tablet className="w-4 h-4 text-[#0047AB]" />
            <select
              value={selectedCounter?.id ?? ''}
              onChange={(e) => {
                setPhase('idle');
                setHeldTicket(null);
                onSelectCounter(Number(e.target.value));
              }}
              className="text-xs font-bold text-[#0047AB] bg-transparent focus:outline-none"
            >
              {counters.map((c) => (
                <option key={c.id} value={c.id}>
                  Tablet Quầy {c.counterNumber} — {c.staffName}
                </option>
              ))}
            </select>
          </div>
        </div>

        <button
          onClick={handleToggleFullscreen}
          className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100"
          title="Toàn màn hình Tablet 10 inch"
        >
          {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
        </button>
      </div>

      {/* 10-inch Landscape Tablet Frame (16:10, ZERO citizen PII) */}
      <div
        ref={tabletRef}
        className="w-full aspect-[16/10] min-h-[540px] bg-white rounded-[28px] border-[8px] border-[#002A66] shadow-2xl overflow-hidden flex flex-col relative select-none"
      >
        {/* Top Compact Official Header */}
        <div className="bg-[#002A66] text-white px-6 py-3 flex items-center justify-between shrink-0">
          <div className="min-w-0">
            <p className="text-[10px] font-extrabold uppercase tracking-[0.12em] text-[#FFCC00] truncate">
              {snapshot?.site.siteName ?? 'TRUNG TÂM PHỤC VỤ HÀNH CHÍNH CÔNG'}
            </p>
            <p className="text-sm font-extrabold">
              QUẦY {selectedCounter?.counterNumber ?? '--'} · {selectedCounter?.departmentName}
            </p>
          </div>
          {(phase === 'rate' || phase === 'reasons') && (
            <span className="font-ticket text-lg font-bold text-[#FFCC00]">
              Tự đóng sau {countdown}s
            </span>
          )}
        </div>

        {/* ==================== PHASE: RATING (5 EQUAL SVG FACES) ==================== */}
        {phase === 'rate' && heldTicket && (
          <div className="flex-1 flex flex-col justify-between p-6 bg-[#F5F7FA]">
            <div className="text-center space-y-1">
              <p className="text-xs font-extrabold uppercase tracking-wider text-[#0047AB]">
                ĐÁNH GIÁ MỨC ĐỘ HÀI LÒNG TẠI QUẦY · PHIẾU {heldTicket.ticketNumber}
              </p>
              <h2 className="text-2xl lg:text-3xl font-extrabold text-[#002A66]">
                Quý công dân có hài lòng với chất lượng phục vụ tại Quầy{' '}
                {selectedCounter?.counterNumber}?
              </h2>
              <p className="text-xs font-semibold text-slate-600">
                Cán bộ tiếp nhận: <strong>{selectedCounter?.staffName}</strong> (Mã:{' '}
                {selectedCounter?.staffCode})
              </p>
            </div>

            {/* 5 Equal-Sized Face Buttons (Section 8.1) */}
            <div className="grid grid-cols-5 gap-3 my-4 flex-1 max-h-[260px]">
              {RATING_LEVELS.map((lvl) => (
                <button
                  key={lvl.score}
                  disabled={submitting}
                  onClick={() => handleTapRating(lvl.score)}
                  className={`rounded-2xl border-2 ${lvl.bg} ${lvl.border} ${lvl.text} p-4 flex flex-col items-center justify-center gap-3 shadow-sm active:scale-[0.97] transition-all`}
                >
                  <FaceSvg score={lvl.score} color={lvl.stroke} />
                  <span className="text-sm lg:text-base font-extrabold text-center leading-tight">
                    {lvl.label}
                  </span>
                </button>
              ))}
            </div>

            {/* Bottom 15s countdown bar */}
            <div className="h-2 bg-slate-200 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#0047AB] transition-all duration-1000 ease-linear"
                style={{ width: `${(countdown / 15) * 100}%` }}
              />
            </div>
          </div>
        )}

        {/* ==================== PHASE: REASONS (LEVELS 1-3, 3x2 GRID, NO TEXT INPUT) ==================== */}
        {phase === 'reasons' && heldTicket && (
          <div className="flex-1 flex flex-col justify-between p-6 bg-[#F5F7FA] gap-4">
            <div className="text-center space-y-1">
              <p className="text-xs font-extrabold uppercase tracking-wider text-[#DA251D]">
                GÓP Ý CẢI THIỆN CHẤT LƯỢNG PHỤC VỤ
              </p>
              <h2 className="text-2xl font-extrabold text-[#002A66]">
                Quý công dân chưa hài lòng ở điểm nào? (Có thể chọn nhiều mục)
              </h2>
            </div>

            {/* 3x2 Multi-select Reason Grid */}
            <div className="grid grid-cols-3 gap-3 flex-1">
              {NEGATIVE_REASONS.map((reason) => {
                const active = selectedReasons.includes(reason);
                return (
                  <button
                    key={reason}
                    type="button"
                    onClick={() => toggleReason(reason)}
                    className={`rounded-2xl border-2 p-4 text-center text-sm font-extrabold flex items-center justify-center transition-all ${
                      active
                        ? 'bg-[#0047AB] border-[#0047AB] text-white shadow-md'
                        : 'bg-white border-slate-300 text-slate-800 hover:border-[#0047AB]'
                    }`}
                  >
                    {reason}
                  </button>
                );
              })}
            </div>

            {/* Skip (1/3) + Submit (2/3) */}
            <div className="grid grid-cols-3 gap-3">
              <button
                disabled={submitting}
                onClick={() => sendFeedbackPayload(chosenScore ?? 3, [])}
                className="col-span-1 py-4 rounded-2xl border-2 border-slate-300 bg-white text-slate-700 text-base font-extrabold"
              >
                Bỏ qua
              </button>
              <button
                disabled={submitting}
                onClick={() => sendFeedbackPayload(chosenScore ?? 3, selectedReasons)}
                className="col-span-2 py-4 rounded-2xl bg-[#1B873F] hover:bg-[#156E33] text-white text-base font-extrabold shadow-lg"
              >
                Gửi đánh giá ({countdown}s)
              </button>
            </div>
          </div>
        )}

        {/* ==================== PHASE: THANK YOU (4 SECONDS) ==================== */}
        {phase === 'thanks' && (
          <div className="flex-1 bg-[#F5F7FA] flex items-center justify-center p-8">
            <div className="max-w-2xl w-full bg-white rounded-3xl border-2 border-[#1B873F]/30 p-8 text-center space-y-5 shadow-lg">
              <svg viewBox="0 0 80 80" className="w-20 h-20 mx-auto" fill="none">
                <circle cx="40" cy="40" r="36" fill="#1B873F" fillOpacity="0.12" stroke="#1B873F" strokeWidth="4" />
                <path
                  d="M24 41 L35 52 L57 28"
                  stroke="#1B873F"
                  strokeWidth="6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="animate-draw-check"
                />
              </svg>

              <h2 className="text-3xl font-extrabold text-[#1B873F]">
                Trân trọng cảm ơn Quý công dân!
              </h2>

              {chosenScore !== null && chosenScore <= 2 ? (
                <p className="text-base font-bold text-[#002A66] bg-amber-50 border border-[#FF8800] rounded-2xl px-5 py-3">
                  Ý kiến của Quý khách đã được chuyển trực tiếp đến{' '}
                  <strong>Lãnh đạo Trung tâm</strong> để kịp thời chấn chỉnh và nâng cao chất lượng
                  phục vụ.
                </p>
              ) : (
                <p className="text-base font-semibold text-slate-600">
                  Đánh giá của Quý khách là động lực giúp Trung tâm phục vụ ngày càng chuyên nghiệp
                  hơn.
                </p>
              )}

              {/* QR for optional detailed mobile feedback (since Tablet has no keyboard) */}
              <div className="inline-flex items-center gap-3 bg-[#F5F7FA] border border-slate-200 rounded-2xl px-4 py-2.5">
                <QRCodeSVG value={detailedQrUrl} size={56} />
                <p className="text-left text-xs font-semibold text-slate-600 max-w-[220px]">
                  Muốn góp ý chi tiết hơn? Quét mã QR này trên điện thoại của Quý khách.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* ==================== PHASE: IDLE -> TRANSFER GUIDE / PAUSED / SERVING / SCREENSAVER ==================== */}
        {phase === 'idle' && (
          <>
            {transferGuide ? (
              /* Appendix Section 3.9: 20s Transfer Guidance Screen on Departing Counter Tablet */
              <div className="flex-1 bg-[#0047AB] text-white flex flex-col items-center justify-center p-8 text-center space-y-5">
                <p className="text-sm font-extrabold uppercase tracking-[0.2em] text-[#FFCC00]">
                  HƯỚNG DẪN CHUYỂN QUẦY LIÊN THÔNG
                </p>
                <div className="flex items-center gap-6">
                  <div>
                    <p className="text-xs font-bold text-blue-200 uppercase">Giữ nguyên số phiếu</p>
                    <p className="font-ticket text-7xl font-bold text-white leading-none">
                      {transferGuide.ticketNumber}
                    </p>
                  </div>
                  <ArrowRight className="w-12 h-12 text-[#FFCC00]" />
                  <div>
                    <p className="text-xs font-bold text-blue-200 uppercase">Mời sang Quầy</p>
                    <p className="font-ticket text-7xl font-bold text-[#FFCC00] leading-none">
                      {transferGuide.toCounterNumber}
                    </p>
                  </div>
                </div>
                <p className="text-xl font-extrabold max-w-xl">
                  Bộ phận tiếp nhận tiếp theo: {transferGuide.toDepartment}
                </p>
                <p className="text-sm text-blue-100">
                  Quý công dân không cần lấy số mới — Quầy {transferGuide.toCounterNumber} sẽ gọi ưu
                  tiên ngay.
                </p>
              </div>
            ) : selectedCounter?.status === 'PAUSED' || selectedCounter?.status === 'CLOSED' ? (
              <div className="flex-1 bg-[#F5F7FA] flex flex-col items-center justify-center p-8 text-center space-y-4">
                <div className="w-20 h-20 rounded-full bg-amber-100 text-[#431407] flex items-center justify-center border-2 border-[#FF8800]">
                  <Coffee className="w-10 h-10" />
                </div>
                <h2 className="text-3xl font-extrabold text-[#002A66]">
                  Quầy {selectedCounter.counterNumber} tạm ngưng phục vụ
                </h2>
                <p className="text-base font-semibold text-slate-600">
                  {selectedCounter.pauseReason || 'Cán bộ đang tạm nghỉ theo ca'}
                </p>
                {openSiblingCounters.length > 0 && (
                  <p className="text-sm font-bold text-[#1B873F]">
                    Quý khách vui lòng theo dõi Quầy{' '}
                    {openSiblingCounters.map((c) => c.counterNumber).join(', ')} cùng lĩnh vực.
                  </p>
                )}
              </div>
            ) : curTicket ? (
              /* Serving / Calling Screen: 40% Officer Left + 60% Ticket Right (NO citizen name, NO rating buttons) */
              <div className="flex-1 grid grid-cols-12">
                <div className="col-span-5 bg-[#F5F7FA] border-r border-slate-200 p-6 flex flex-col items-center justify-center text-center gap-3">
                  <div className="w-32 h-32 rounded-full p-1 bg-gradient-to-br from-[#FFCC00] via-[#D4AF37] to-[#B8860B] shadow-md">
                    <div className="w-full h-full rounded-full overflow-hidden bg-[#0047AB] border-2 border-white flex items-center justify-center">
                      {selectedCounter?.staffAvatar && !avatarFailed ? (
                        <img
                          src={selectedCounter.staffAvatar}
                          alt={selectedCounter.staffName}
                          onError={() => setAvatarFailed(true)}
                          className="w-full h-full object-cover object-top"
                        />
                      ) : (
                        <span className="font-ticket text-4xl font-bold text-white">
                          {getInitials(selectedCounter?.staffName ?? 'CB')}
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="space-y-0.5">
                    <p className="text-xs font-bold uppercase text-slate-500">
                      {selectedCounter?.staffTitle}
                    </p>
                    <h3 className="text-xl font-extrabold text-[#002A66]">
                      {selectedCounter?.staffName}
                    </h3>
                    <p className="text-xs font-bold text-[#0047AB]">
                      Mã CB: {selectedCounter?.staffCode}
                    </p>
                  </div>
                </div>

                <div className="col-span-7 bg-white p-8 flex flex-col items-center justify-center text-center space-y-3">
                  <p className="text-sm font-extrabold uppercase tracking-[0.18em] text-[#0047AB]">
                    KÍNH CHÀO QUÝ CÔNG DÂN
                  </p>
                  <span
                    className={`px-4 py-1 rounded-lg text-xs font-extrabold uppercase ${
                      curTicket.status === 'CALLING'
                        ? 'bg-[#DA251D] text-white'
                        : 'bg-[#1B873F] text-white'
                    }`}
                  >
                    {curTicket.status === 'CALLING' ? 'XIN MỜI SỐ THỨ TỰ' : 'ĐANG PHỤC VỤ SỐ'}
                  </span>
                  <p className="font-ticket text-8xl font-bold text-[#DA251D] leading-none">
                    {curTicket.ticketNumber}
                  </p>
                  <p className="text-base font-bold text-slate-700">{curTicket.serviceName}</p>
                </div>
              </div>
            ) : (
              /* Calm Civic Screensaver */
              <div
                className="flex-1 bg-cover bg-center flex flex-col items-center justify-center p-8 text-center text-white"
                style={{
                  backgroundImage: `linear-gradient(180deg, rgba(0,42,102,0.72) 0%, rgba(0,26,64,0.92) 100%), url(${SKYLINE_IMG})`,
                }}
              >
                <p className="text-xs font-extrabold uppercase tracking-[0.2em] text-[#FFCC00]">
                  QUẦY GIAO DỊCH SỐ {selectedCounter?.counterNumber}
                </p>
                <h2 className="text-3xl lg:text-4xl font-extrabold mt-2">
                  Kính chào Quý công dân
                </h2>
                <p className="text-sm text-blue-100 mt-2 max-w-md">
                  Cán bộ {selectedCounter?.staffName} sẵn sàng tiếp nhận hồ sơ lĩnh vực{' '}
                  {selectedCounter?.departmentName}.
                </p>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
}
