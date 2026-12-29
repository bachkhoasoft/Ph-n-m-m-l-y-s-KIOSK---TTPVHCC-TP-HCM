import React, { useEffect, useRef, useState } from 'react';
import {
  Building2,
  CheckCircle2,
  Clock,
  Coffee,
  Maximize2,
  Minimize2,
  Monitor,
  WifiOff,
} from 'lucide-react';
import type { SiteDTO, SiteSnapshotDTO, TicketDTO } from '../types/qms';

interface CounterDisplayViewProps {
  sites: SiteDTO[];
  activeSiteId: number;
  onSelectSite: (siteId: number) => void;
  activeCounterId: number | null;
  onSelectCounter: (counterId: number) => void;
  snapshot: SiteSnapshotDTO | null;
  connected?: boolean;
}

function getInitials(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'CB';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export default function CounterDisplayView({
  sites,
  activeSiteId,
  onSelectSite,
  activeCounterId,
  onSelectCounter,
  snapshot,
  connected = true,
}: CounterDisplayViewProps) {
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [avatarFailed, setAvatarFailed] = useState(false);
  const [showThankYou, setShowThankYou] = useState(false);
  const [isPulsingCall, setIsPulsingCall] = useState(false);
  const prevFeedbackTicketIdRef = useRef<number | null>(null);
  const lastCallSigRef = useRef<string | null>(null);
  const screenRef = useRef<HTMLDivElement | null>(null);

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

  // Trigger 12s WCAG 2.3.1 pulse when a CALLING ticket arrives or is recalled
  const curTicket = selectedCounter?.currentTicket ?? null;
  useEffect(() => {
    if (curTicket && curTicket.status === 'CALLING') {
      const sig = `${curTicket.id}-${curTicket.recallCount}-${curTicket.callTime}`;
      if (lastCallSigRef.current !== sig) {
        lastCallSigRef.current = sig;
        setIsPulsingCall(true);
        const t = setTimeout(() => setIsPulsingCall(false), 12000);
        return () => clearTimeout(t);
      }
    } else {
      setIsPulsingCall(false);
    }
  }, [curTicket?.id, curTicket?.status, curTicket?.recallCount, curTicket?.callTime]);

  // Section 6.2: 10-second Thank-You screen right after Complete
  useEffect(() => {
    const fbId = selectedCounter?.feedbackTicketId ?? null;
    if (fbId && fbId !== prevFeedbackTicketIdRef.current && !curTicket) {
      prevFeedbackTicketIdRef.current = fbId;
      setShowThankYou(true);
      const t = setTimeout(() => setShowThankYou(false), 10000);
      return () => clearTimeout(t);
    }
    if (curTicket) {
      setShowThankYou(false);
    }
  }, [selectedCounter?.feedbackTicketId, curTicket]);

  const handleToggleFullscreen = () => {
    if (!document.fullscreenElement && screenRef.current) {
      screenRef.current.requestFullscreen?.().catch(() => {});
      setIsFullscreen(true);
    } else if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
      setIsFullscreen(false);
    }
  };

  // Suggested open sibling counters when paused
  const openSiblingCounters = counters.filter(
    (c) =>
      selectedCounter &&
      c.id !== selectedCounter.id &&
      c.status === 'OPEN' &&
      c.primaryPrefixes === selectedCounter.primaryPrefixes,
  );

  const getUpcomingTag = (t: TicketDTO): { label: string; style: string } => {
    if (t.isReturned) {
      return {
        label: `QUAY LẠI${t.originCounterNumber ? ` · Q.${t.originCounterNumber}` : ''}`,
        style: 'bg-[#FF8800] text-[#431407]',
      };
    }
    if (t.priorityLevel === 0) {
      return {
        label: `CHUYỂN ĐẾN${t.originCounterNumber ? ` · Q.${t.originCounterNumber}` : ''}`,
        style: 'bg-[#FF8800] text-[#431407]',
      };
    }
    if (t.priorityLevel === 1 || t.prefix === 'V') {
      return { label: 'ƯU TIÊN', style: 'bg-[#FF8800] text-[#431407]' };
    }
    if (t.priorityLevel === 2 || t.bookingId !== null) {
      return { label: 'ĐẶT LỊCH', style: 'bg-[#FFCC00] text-[#0047AB]' };
    }
    return { label: 'SẮP GỌI', style: 'bg-white/15 text-blue-100' };
  };

  const upcoming = (selectedCounter?.upcomingTickets ?? []).slice(0, 3);
  const sharedNums = selectedCounter?.sharedCounterNumbers ?? [];

  return (
    <div className="max-w-[1440px] mx-auto px-4 py-4 space-y-3">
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
            <Monitor className="w-4 h-4 text-[#0047AB]" />
            <select
              value={selectedCounter?.id ?? ''}
              onChange={(e) => onSelectCounter(Number(e.target.value))}
              className="text-xs font-bold text-[#0047AB] bg-transparent focus:outline-none"
            >
              {counters.map((c) => (
                <option key={c.id} value={c.id}>
                  Quầy {c.counterNumber} — {c.staffName} ({c.status})
                </option>
              ))}
            </select>
          </div>
        </div>

        <button
          onClick={handleToggleFullscreen}
          className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100"
          title="Toàn màn hình LCD Quầy"
        >
          {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
        </button>
      </div>

      {/* 16:9 Counter LCD Screen (Asymmetric 3-Tier, Zero citizen PII, Zero SLA timer) */}
      <div
        ref={screenRef}
        className="w-full aspect-video min-h-[540px] bg-[#F5F7FA] rounded-2xl overflow-hidden shadow-2xl border-4 border-[#002A66] flex flex-col relative select-none"
      >
        {!connected && (
          <div className="bg-[#FF8800] text-[#431407] px-5 py-2 text-xs font-extrabold flex items-center justify-center gap-2">
            <WifiOff className="w-4 h-4" />
            Đang kết nối lại máy chủ nội bộ — vui lòng theo dõi loa sảnh
          </div>
        )}

        {/* UPPER 78%: Asymmetric 1/3 Left + 2/3 Right */}
        <div className="flex-1 grid grid-cols-12 min-h-0">
          {/* LEFT 1/3 (4 cols): Counter Number Block + Circular Avatar Officer Card */}
          <div className="col-span-4 flex flex-col border-r-2 border-slate-200">
            {/* Upper Left: Huge Cobalt Counter Number */}
            <div className="bg-[#0047AB] text-white flex flex-col items-center justify-center py-6 px-4 text-center">
              <p className="text-sm font-extrabold uppercase tracking-[0.2em] text-[#FFCC00]">
                QUẦY GIAO DỊCH
              </p>
              <p className="font-ticket text-8xl lg:text-9xl font-bold leading-none mt-1">
                {selectedCounter?.counterNumber ?? '--'}
              </p>
            </div>

            {/* Lower Left: Officer Info Card with Circular Gold-Bordered Avatar (Section 6.1) */}
            <div className="flex-1 bg-white p-5 flex flex-col items-center justify-center text-center gap-3">
              <div className="w-28 h-28 rounded-full p-1 bg-gradient-to-br from-[#FFCC00] via-[#D4AF37] to-[#B8860B] shadow-md shrink-0">
                <div className="w-full h-full rounded-full overflow-hidden bg-[#0047AB] border-2 border-white flex items-center justify-center">
                  {selectedCounter?.staffAvatar && !avatarFailed ? (
                    <img
                      src={selectedCounter.staffAvatar}
                      alt={selectedCounter.staffName}
                      onError={() => setAvatarFailed(true)}
                      className="w-full h-full object-cover object-top"
                    />
                  ) : (
                    <span className="font-ticket text-3xl font-bold text-white">
                      {getInitials(selectedCounter?.staffName ?? 'CB')}
                    </span>
                  )}
                </div>
              </div>
              <div className="space-y-0.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  {selectedCounter?.staffTitle ?? 'Chuyên viên tiếp nhận'}
                </p>
                <h2 className="text-lg lg:text-xl font-extrabold text-[#002A66] leading-tight">
                  {selectedCounter?.staffName ?? 'Đang phân công'}
                </h2>
                <p className="text-xs font-bold text-[#0047AB]">
                  Mã CB: {selectedCounter?.staffCode ?? '--'} · {selectedCounter?.departmentName}
                </p>
              </div>
            </div>
          </div>

          {/* RIGHT 2/3 (8 cols): Active Ticket / Thank-You / Paused / Ready */}
          <div className="col-span-8 flex flex-col justify-center items-center p-8 text-center relative">
            {selectedCounter?.status === 'PAUSED' || selectedCounter?.status === 'CLOSED' ? (
              <div className="max-w-xl space-y-4">
                <div className="w-20 h-20 rounded-full bg-amber-100 text-[#431407] mx-auto flex items-center justify-center border-2 border-[#FF8800]">
                  <Coffee className="w-10 h-10" />
                </div>
                <p className="text-sm font-extrabold uppercase tracking-[0.18em] text-[#431407]">
                  {selectedCounter.status === 'CLOSED' ? 'QUẦY ĐÃ ĐÓNG CA' : 'QUẦY TẠM NGƯNG PHỤC VỤ'}
                </p>
                <h3 className="text-3xl font-extrabold text-[#002A66]">
                  {selectedCounter.pauseReason || 'Cán bộ đang tạm nghỉ / xử lý hồ sơ nội bộ'}
                </h3>
                {selectedCounter.pauseUntil && (
                  <p className="inline-flex items-center gap-2 text-base font-bold text-[#0047AB] bg-blue-50 px-4 py-2 rounded-xl">
                    <Clock className="w-5 h-5" />
                    Dự kiến mở lại lúc{' '}
                    {new Date(selectedCounter.pauseUntil).toLocaleTimeString('vi-VN', {
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </p>
                )}
                {openSiblingCounters.length > 0 && (
                  <div className="pt-2 text-sm font-bold text-slate-700">
                    Quý công dân vui lòng theo dõi{' '}
                    <strong className="text-[#1B873F]">
                      Quầy {openSiblingCounters.map((c) => c.counterNumber).join(', ')}
                    </strong>{' '}
                    đang tiếp nhận cùng lĩnh vực {selectedCounter.departmentName}.
                  </div>
                )}
              </div>
            ) : showThankYou ? (
              <div className="w-full h-full rounded-2xl bg-[#1B873F] text-white flex flex-col items-center justify-center p-8 space-y-4">
                <CheckCircle2 className="w-20 h-20 text-[#FFCC00]" />
                <h3 className="text-4xl font-extrabold">Cảm ơn Quý công dân!</h3>
                <p className="text-xl font-semibold text-emerald-100 max-w-lg">
                  Kính mời Quý công dân đánh giá mức độ hài lòng trên máy tính bảng tại quầy.
                </p>
              </div>
            ) : curTicket ? (
              <div
                className={`w-full h-full rounded-2xl flex flex-col items-center justify-center p-8 transition-colors ${
                  curTicket.status === 'CALLING'
                    ? 'bg-[#DA251D] text-white'
                    : 'bg-white border-4 border-[#0047AB] text-[#002A66]'
                }`}
              >
                <div className="flex items-center gap-3 mb-3">
                  <span
                    className={`text-lg lg:text-2xl font-extrabold uppercase tracking-[0.18em] ${
                      curTicket.status === 'CALLING' ? 'text-[#FFCC00]' : 'text-[#0047AB]'
                    }`}
                  >
                    {curTicket.status === 'CALLING'
                      ? curTicket.recallCount > 1
                        ? `MỜI SỐ · GỌI LẦN ${curTicket.recallCount}`
                        : 'XIN MỜI SỐ THỨ TỰ'
                      : 'ĐANG PHỤC VỤ SỐ'}
                  </span>
                  {curTicket.priorityLevel === 1 && (
                    <span className="px-3 py-0.5 rounded bg-[#FF8800] text-[#431407] text-xs font-extrabold uppercase">
                      ƯU TIÊN
                    </span>
                  )}
                  {curTicket.priorityLevel === 2 && (
                    <span className="px-3 py-0.5 rounded bg-[#FFCC00] text-[#0047AB] text-xs font-extrabold uppercase">
                      ĐẶT LỊCH
                    </span>
                  )}
                </div>

                <p
                  className={`font-ticket font-bold leading-none tracking-tight text-[7.5rem] lg:text-[9.5rem] ${
                    curTicket.status === 'CALLING'
                      ? `text-white ${isPulsingCall ? 'animate-call-pulse' : ''}`
                      : 'text-[#DA251D]'
                  }`}
                >
                  {curTicket.ticketNumber}
                </p>

                <p
                  className={`text-xl font-bold mt-4 ${
                    curTicket.status === 'CALLING' ? 'text-white/95' : 'text-slate-700'
                  }`}
                >
                  {curTicket.serviceName}
                </p>
              </div>
            ) : (
              <div className="space-y-3">
                <p className="text-sm font-extrabold uppercase tracking-[0.2em] text-[#1B873F]">
                  TRẠNG THÁI HOẠT ĐỘNG
                </p>
                <h3 className="text-4xl font-extrabold text-[#002A66]">
                  QUẦY SẴN SÀNG PHỤC VỤ
                </h3>
                <p className="text-base font-semibold text-slate-600">
                  {selectedCounter?.departmentName} · Xin mời Quý công dân chờ gọi số tiếp theo
                </p>
              </div>
            )}
          </div>
        </div>

        {/* BOTTOM 22%: Shared-Department Forecast Strip (#002A66) — Section 6.2 */}
        <div className="bg-[#002A66] text-white px-6 py-3.5 border-t-2 border-[#FFCC00] shrink-0">
          <div className="flex items-center justify-between gap-4 mb-2">
            <p className="text-xs font-extrabold uppercase tracking-wider text-[#FFCC00] truncate">
              SẮP GỌI · {selectedCounter?.departmentName ?? 'Lĩnh vực'}
              {sharedNums.length > 0 ? ` · Quầy ${sharedNums.join(', ')}` : ''}
            </p>
            <div className="flex items-center gap-4 text-xs font-bold shrink-0">
              <span>
                ĐANG CHỜ:{' '}
                <strong className="font-ticket text-base text-[#FFCC00]">
                  {selectedCounter?.waitingCount ?? 0}
                </strong>
              </span>
              <span className="text-white/30">|</span>
              <span>
                DỰ KIẾN:{' '}
                <strong className="font-ticket text-base text-white">
                  {(selectedCounter?.estimatedWaitMinutes ?? 0) > 0
                    ? `~${selectedCounter?.estimatedWaitMinutes} phút`
                    : 'Gọi ngay'}
                </strong>
              </span>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-3">
            {[0, 1, 2].map((slotIdx) => {
              const t = upcoming[slotIdx];
              const tag = t ? getUpcomingTag(t) : null;
              return (
                <div
                  key={slotIdx}
                  className="rounded-xl bg-white/10 border border-white/15 px-4 py-2.5 flex items-center justify-between gap-2"
                >
                  <div>
                    <span className="text-[10px] font-extrabold uppercase text-blue-200 block">
                      THỨ {slotIdx + 1}
                    </span>
                    <span className="font-ticket text-3xl font-bold leading-none text-white">
                      {t ? t.ticketNumber : '---'}
                    </span>
                  </div>
                  {tag && (
                    <span className={`px-2 py-0.5 rounded text-[10px] font-extrabold uppercase ${tag.style}`}>
                      {tag.label}
                    </span>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
