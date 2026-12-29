import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertOctagon,
  Building2,
  Layers,
  Maximize2,
  Minimize2,
  Volume2,
  VolumeX,
  WifiOff,
} from 'lucide-react';
import { announceBatchOrSingle } from '../lib/tts';
import type { CallAnnouncementEvent, SiteDTO, SiteSnapshotDTO } from '../types/qms';

interface LobbyTvViewProps {
  sites: SiteDTO[];
  activeSiteId: number;
  onSelectSite: (siteId: number) => void;
  snapshot: SiteSnapshotDTO | null;
  latestCall: CallAnnouncementEvent | null;
  connected?: boolean;
}

const SKYLINE_IMG = '/src/assets/images/saigon_civic_skyline_1798529626757.jpg';

export default function LobbyTvView({
  sites,
  activeSiteId,
  onSelectSite,
  snapshot,
  latestCall,
  connected = true,
}: LobbyTvViewProps) {
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [nowTime, setNowTime] = useState('');
  const [nowDate, setNowDate] = useState('');
  const [lastUpdatedStr, setLastUpdatedStr] = useState('');

  // Rotating Queue Status Card Strip (4 cards per page every 8s)
  const [stripPage, setStripPage] = useState(0);

  // Calling Overlay Queue & Batch Coalescing (Mode a vs Mode b)
  const [activeOverlayBatch, setActiveOverlayBatch] = useState<CallAnnouncementEvent[]>([]);
  const [overlayDurationMs, setOverlayDurationMs] = useState(12000);
  const [overlayKey, setOverlayKey] = useState(0);
  const pendingBufferRef = useRef<CallAnnouncementEvent[]>([]);
  const coalesceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const queueBatchesRef = useRef<CallAnnouncementEvent[][]>([]);
  const isPlayingRef = useRef(false);
  const lastHandledTsRef = useRef<string | null>(null);

  // Disconnect Escalation (Section 2.7: 10s greyscale, 60s speaker notice)
  const [simDisconnect, setSimDisconnect] = useState(false);
  const [disconnectSeconds, setDisconnectSeconds] = useState(0);

  const tvRef = useRef<HTMLDivElement | null>(null);

  const activeSite = snapshot?.site ?? sites.find((s) => s.id === activeSiteId) ?? null;
  const callMergeMode = snapshot?.config.callMergeMode ?? 'sequential';
  const effectiveConnected = connected && !simDisconnect;

  // Live clock
  useEffect(() => {
    const tick = () => {
      const d = new Date();
      setNowTime(d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }));
      setNowDate(
        d.toLocaleDateString('vi-VN', { weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' }),
      );
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);

  // Track last successful snapshot timestamp
  useEffect(() => {
    if (snapshot) {
      setLastUpdatedStr(
        new Date().toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }),
      );
    }
  }, [snapshot]);

  // Disconnect escalation timer
  useEffect(() => {
    if (effectiveConnected) {
      setDisconnectSeconds(0);
      return;
    }
    const id = setInterval(() => setDisconnectSeconds((s) => s + 1), 1000);
    return () => clearInterval(id);
  }, [effectiveConnected]);

  // Order services with Priority 'V' as last card per Section 5.1
  const statusCards = useMemo(() => {
    const list = snapshot?.services ?? [];
    const regular = list.filter((s) => !s.isPriorityService);
    const prio = list.filter((s) => s.isPriorityService);
    return [...regular, ...prio];
  }, [snapshot?.services]);

  const totalPages = Math.max(1, Math.ceil(statusCards.length / 4));

  useEffect(() => {
    const id = setInterval(() => {
      setStripPage((p) => (p + 1) % totalPages);
    }, 8000);
    return () => clearInterval(id);
  }, [totalPages]);

  const visibleCards = statusCards.slice(stripPage * 4, stripPage * 4 + 4);

  const playNextBatch = () => {
    if (isPlayingRef.current) return;
    const nextBatch = queueBatchesRef.current.shift();
    if (!nextBatch || nextBatch.length === 0) {
      setActiveOverlayBatch([]);
      return;
    }
    isPlayingRef.current = true;
    const mode = nextBatch.length > 1 ? 'batch' : callMergeMode;
    const durMs = nextBatch.length > 1 ? 15000 : 12000;
    setOverlayDurationMs(durMs);
    setActiveOverlayBatch(nextBatch);
    setOverlayKey((k) => k + 1);

    let finished = false;
    const finishBatch = () => {
      if (finished) return;
      finished = true;
      isPlayingRef.current = false;
      if (queueBatchesRef.current.length > 0) {
        playNextBatch();
      } else {
        setActiveOverlayBatch([]);
      }
    };

    const hardCap = setTimeout(finishBatch, durMs);
    announceBatchOrSingle(
      nextBatch.map((e) => ({ ticketNumber: e.ticketNumber, counterNumber: e.counterNumber })),
      mode,
      soundEnabled,
      () => {
        clearTimeout(hardCap);
        setTimeout(finishBatch, 900);
      },
    );
  };

  const enqueueEvents = (events: CallAnnouncementEvent[]) => {
    if (callMergeMode === 'batch') {
      // Chunk into frames of max 3 tickets (Section 5.2 Mode b)
      for (let i = 0; i < events.length; i += 3) {
        queueBatchesRef.current.push(events.slice(i, i + 3));
      }
    } else {
      // Mode a: sequential 1-by-1
      for (const ev of events) {
        queueBatchesRef.current.push([ev]);
      }
    }
    playNextBatch();
  };

  // Coalesce incoming WebSocket calls over 400ms
  useEffect(() => {
    if (!latestCall) return;
    if (activeSite && latestCall.siteId !== activeSite.id) return;
    const sig = `${latestCall.ticketId}-${latestCall.timestamp}-${latestCall.recallCount}`;
    if (lastHandledTsRef.current === sig) return;
    lastHandledTsRef.current = sig;

    pendingBufferRef.current.push(latestCall);
    if (coalesceTimerRef.current) clearTimeout(coalesceTimerRef.current);
    coalesceTimerRef.current = setTimeout(() => {
      const batch = [...pendingBufferRef.current];
      pendingBufferRef.current = [];
      enqueueEvents(batch);
    }, 400);
  }, [latestCall, activeSite?.id]);

  // Evaluator demo button: simulate 3 simultaneous calls to test Mode (b) Batch Merge or Mode (a) Sequential
  const handleSimulateMultiCall = () => {
    if (!activeSite) return;
    const demoEvents: CallAnnouncementEvent[] = [
      {
        ticketId: 9901,
        siteId: activeSite.id,
        siteCode: activeSite.siteCode,
        ticketNumber: 'A-0042',
        fullTicketCode: `${activeSite.siteCode}-A-0042`,
        counterId: 1,
        counterNumber: '01',
        counterName: 'Quầy 01',
        serviceName: 'Đất đai - Cấp mới/Cấp đổi',
        priorityLevel: 4,
        isBooking: false,
        isRecall: false,
        recallCount: 1,
        isReturn: false,
        originCounterNumber: null,
        nextTicketNumber: 'A-0043',
        timestamp: new Date().toISOString(),
      },
      {
        ticketId: 9902,
        siteId: activeSite.id,
        siteCode: activeSite.siteCode,
        ticketNumber: 'V-0005',
        fullTicketCode: `${activeSite.siteCode}-V-0005`,
        counterId: 2,
        counterNumber: '02',
        counterName: 'Quầy 02',
        serviceName: 'Đối tượng ưu tiên',
        priorityLevel: 1,
        isBooking: false,
        isRecall: false,
        recallCount: 1,
        isReturn: false,
        originCounterNumber: null,
        nextTicketNumber: 'A-0044',
        timestamp: new Date().toISOString(),
      },
      {
        ticketId: 9903,
        siteId: activeSite.id,
        siteCode: activeSite.siteCode,
        ticketNumber: 'C-0018',
        fullTicketCode: `${activeSite.siteCode}-C-0018`,
        counterId: 4,
        counterNumber: '06',
        counterName: 'Quầy 06',
        serviceName: 'Quốc tịch, hộ tịch',
        priorityLevel: 2,
        isBooking: true,
        isRecall: false,
        recallCount: 1,
        isReturn: false,
        originCounterNumber: null,
        nextTicketNumber: 'C-0019',
        timestamp: new Date().toISOString(),
      },
    ];
    enqueueEvents(demoEvents);
  };

  const handleToggleFullscreen = () => {
    if (!document.fullscreenElement && tvRef.current) {
      tvRef.current.requestFullscreen?.().catch(() => {});
      setIsFullscreen(true);
    } else if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
      setIsFullscreen(false);
    }
  };

  const recentCalled = (snapshot?.recentCalled ?? []).slice(0, 6);
  const totalWaiting = snapshot?.waitingTickets.length ?? 0;

  const getTagLabel = (item: { priorityLevel: number; isBooking?: boolean; isReturn?: boolean; originCounterNumber?: string | null }) => {
    if (item.isReturn) return `QUAY LẠI${item.originCounterNumber ? ` · Q.${item.originCounterNumber}` : ''}`;
    if (item.priorityLevel === 0) return 'CHUYỂN QUẦY';
    if (item.priorityLevel === 1) return 'ƯU TIÊN';
    if (item.priorityLevel === 2 || item.isBooking) return 'ĐẶT LỊCH';
    return null;
  };

  return (
    <div className="max-w-[1440px] mx-auto px-4 py-4 space-y-3">
      {/* Evaluator Control Bar (Outside TV Screen) */}
      <div className="bg-white border border-slate-200 rounded-xl px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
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
          <span className="text-xs text-slate-400">·</span>
          <span className="text-xs font-semibold text-slate-600">
            Chế độ gộp loa:{' '}
            <strong className="text-[#0047AB]">
              {callMergeMode === 'batch' ? '(b) Gộp tối đa 3 số/khung' : '(a) Tuần tự từng số'}
            </strong>
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={handleSimulateMultiCall}
            className="px-3 py-1.5 rounded-lg bg-[#0047AB] hover:bg-[#003580] text-white text-xs font-bold flex items-center gap-1.5"
          >
            <Layers className="w-3.5 h-3.5" />
            Thử gọi 3 số cùng lúc
          </button>
          <button
            onClick={() => setSoundEnabled((v) => !v)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-1.5 ${
              soundEnabled
                ? 'bg-emerald-50 border-emerald-200 text-[#1B873F]'
                : 'bg-slate-50 border-slate-200 text-slate-600'
            }`}
          >
            {soundEnabled ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            {soundEnabled ? 'Loa TTS đang bật' : 'Đã tắt loa'}
          </button>
          <button
            onClick={() => setSimDisconnect((v) => !v)}
            className={`px-3 py-1.5 rounded-lg border text-xs font-bold flex items-center gap-1.5 ${
              simDisconnect
                ? 'bg-red-50 border-red-300 text-[#DA251D]'
                : 'bg-slate-50 border-slate-200 text-slate-600'
            }`}
          >
            <WifiOff className="w-3.5 h-3.5" />
            {simDisconnect ? `Mất kết nối (${disconnectSeconds}s)` : 'Giả lập mất mạng'}
          </button>
          <button
            onClick={handleToggleFullscreen}
            className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100"
            title="Toàn màn hình TV 16:9"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* 16:9 Central Lobby TV Canvas (Zero citizen PII per Section 2.6) */}
      <div
        ref={tvRef}
        className={`w-full aspect-video min-h-[560px] bg-[#0B172A] rounded-2xl overflow-hidden shadow-2xl border-4 border-[#002A66] flex flex-col relative select-none transition-all ${
          !effectiveConnected && disconnectSeconds >= 10 ? 'grayscale-[65%]' : ''
        }`}
      >
        {/* Top Official Header (#002A66) */}
        <div className="bg-[#002A66] text-white px-6 py-3 flex items-center justify-between gap-4 border-b border-white/15 shrink-0">
          <div className="min-w-0">
            <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-[#FFCC00]">
              ỦY BAN NHÂN DÂN THÀNH PHỐ HỒ CHÍ MINH
            </p>
            <h1 className="text-lg lg:text-2xl font-extrabold truncate">
              {activeSite?.siteName ?? 'TRUNG TÂM PHỤC VỤ HÀNH CHÍNH CÔNG'}
            </h1>
          </div>
          <div className="flex items-center gap-6 shrink-0">
            <div className="text-right">
              <p className="text-[10px] font-bold uppercase tracking-wider text-blue-200">
                Đang chờ toàn sảnh
              </p>
              <p className="font-ticket text-2xl lg:text-3xl font-bold text-[#FFCC00] leading-none">
                {totalWaiting} <span className="text-sm font-sans font-bold text-white">lượt</span>
              </p>
            </div>
            <div className="h-10 w-px bg-white/20" />
            <div className="text-right">
              <p className="font-ticket text-2xl lg:text-3xl font-bold leading-none text-white">
                {nowTime}
              </p>
              <p className="text-[11px] text-blue-200 capitalize mt-0.5">{nowDate}</p>
            </div>
          </div>
        </div>

        {/* Main 60 / 40 Split Body */}
        <div className="flex-1 grid grid-cols-12 min-h-0 bg-[#F5F7FA]">
          {/* LEFT 60% (7 cols): Media + Queue Status Card Strip Underneath */}
          <div className="col-span-7 flex flex-col min-h-0 border-r border-slate-200 bg-[#0F1E36]">
            {/* Top Media Area (Muted visual civic showcase) */}
            <div
              className="flex-1 relative bg-cover bg-center flex flex-col justify-end p-6"
              style={{
                backgroundImage: `linear-gradient(180deg, rgba(0,42,102,0.18) 0%, rgba(0,26,64,0.85) 100%), url(${SKYLINE_IMG})`,
              }}
            >
              <div className="max-w-xl space-y-1">
                <p className="text-xs font-extrabold uppercase tracking-[0.14em] text-[#FFCC00]">
                  HÀNH CHÍNH PHỤC VỤ · MINH BẠCH · HIỆN ĐẠI
                </p>
                <h2 className="text-xl lg:text-2xl font-extrabold text-white leading-tight">
                  Cải cách thủ tục hành chính liên thông điện tử một cửa
                </h2>
                <p className="text-xs text-blue-100">
                  Quý công dân vui lòng theo dõi số thứ tự trên bảng bên phải hoặc lắng nghe loa thông báo.
                </p>
              </div>
            </div>

            {/* Bottom Queue Status Card Strip (Section 5.1: 4 cards/page rotating every 8s) */}
            <div className="bg-[#002A66] p-3.5 border-t border-white/15 shrink-0">
              <div className="flex items-center justify-between mb-2 px-1">
                <span className="text-[11px] font-extrabold uppercase tracking-wider text-[#FFCC00]">
                  TÌNH TRẠNG HÀNG ĐỢI CÁC LĨNH VỰC
                </span>
                <div className="flex items-center gap-1.5">
                  {Array.from({ length: totalPages }).map((_, i) => (
                    <span
                      key={i}
                      className={`h-1.5 rounded-full transition-all ${
                        i === stripPage ? 'w-5 bg-[#FFCC00]' : 'w-1.5 bg-white/30'
                      }`}
                    />
                  ))}
                </div>
              </div>
              <div className="grid grid-cols-4 gap-2.5">
                {visibleCards.map((svc) => (
                  <div
                    key={svc.id}
                    className={`rounded-xl p-2.5 border flex flex-col justify-between ${
                      svc.isPriorityService
                        ? 'bg-[#FF8800] border-[#FFCC00] text-[#431407]'
                        : 'bg-white/10 border-white/15 text-white'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span
                        className={`font-ticket text-xl font-bold leading-none ${
                          svc.isPriorityService ? 'text-[#431407]' : 'text-[#FFCC00]'
                        }`}
                      >
                        {svc.prefix}
                      </span>
                      <span
                        className={`text-[10px] font-extrabold ${
                          svc.isPriorityService ? 'text-[#431407]' : 'text-blue-200'
                        }`}
                      >
                        {svc.waitingCount ?? 0} chờ
                      </span>
                    </div>
                    <p className="text-[11px] font-bold leading-tight truncate mt-1">
                      {svc.serviceName}
                    </p>
                    <div className="mt-1.5 pt-1 border-t border-current/15 flex items-center justify-between text-[10px] font-bold">
                      <span className="font-ticket text-xs">
                        {svc.currentCallingNumber ? `Đến ${svc.currentCallingNumber}` : 'Chưa gọi'}
                      </span>
                      <span>
                        {(svc.estimatedWaitMinutes ?? 0) > 0 ? `~${svc.estimatedWaitMinutes}p` : 'Ngay'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* RIGHT 40% (5 cols): 6 Recent Called Rows (Top 1 Active Red + 5 Previous) */}
          <div className="col-span-5 flex flex-col min-h-0 bg-white">
            <div className="grid grid-cols-12 bg-[#0047AB] text-white px-5 py-2.5 text-xs font-extrabold uppercase tracking-wider shrink-0">
              <div className="col-span-7">SỐ THỨ TỰ</div>
              <div className="col-span-5 text-right">QUẦY PHỤC VỤ</div>
            </div>

            <div className="flex-1 flex flex-col divide-y divide-slate-200">
              {Array.from({ length: 6 }).map((_, idx) => {
                const row = recentCalled[idx];
                const isLatest = idx === 0 && Boolean(row);
                const tag = row ? getTagLabel(row) : null;

                return (
                  <div
                    key={row ? `${row.ticketId}-${row.callTime}` : `empty-${idx}`}
                    className={`flex-1 grid grid-cols-12 items-center px-5 transition-colors ${
                      isLatest
                        ? 'bg-[#DA251D] text-white'
                        : idx % 2 === 1
                        ? 'bg-[#F5F7FA] text-slate-900'
                        : 'bg-white text-slate-900'
                    }`}
                  >
                    <div className="col-span-7 flex items-center gap-2.5 min-w-0">
                      <span
                        className={`font-ticket font-bold leading-none tracking-tight ${
                          isLatest
                            ? 'text-4xl lg:text-5xl text-white'
                            : 'text-3xl lg:text-4xl text-[#002A66]'
                        }`}
                      >
                        {row ? row.ticketNumber : '---'}
                      </span>
                      {tag && (
                        <span
                          className={`text-[10px] font-extrabold uppercase px-1.5 py-0.5 rounded shrink-0 ${
                            isLatest
                              ? 'bg-[#FFCC00] text-[#002A66]'
                              : row.priorityLevel === 1
                              ? 'bg-[#FF8800] text-[#431407]'
                              : 'bg-[#FFCC00] text-[#0047AB]'
                          }`}
                        >
                          {tag}
                        </span>
                      )}
                    </div>
                    <div className="col-span-5 text-right">
                      <span
                        className={`font-ticket font-bold leading-none ${
                          isLatest
                            ? 'text-4xl lg:text-5xl text-[#FFCC00]'
                            : 'text-3xl lg:text-4xl text-[#0047AB]'
                        }`}
                      >
                        {row ? row.counterNumber : '--'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Footer Marquee: Normal (#002A66) or Red Urgent Mode (#DA251D) */}
        <div
          className={`px-4 py-2 overflow-hidden shrink-0 ${
            activeSite?.urgentMarquee ? 'bg-[#DA251D] text-white' : 'bg-[#002A66] text-white'
          }`}
        >
          <div className="flex items-center gap-4">
            {activeSite?.urgentMarquee && (
              <span className="text-xs font-extrabold uppercase bg-[#FFCC00] text-[#002A66] px-2 py-0.5 rounded shrink-0">
                KHẨN
              </span>
            )}
            <div className="overflow-hidden whitespace-nowrap flex-1">
              <p className="inline-block text-sm font-bold tracking-wide animate-[marquee_28s_linear_infinite]">
                {activeSite?.urgentMarquee ||
                  activeSite?.marqueeText ||
                  'TRUNG TÂM PHỤC VỤ HÀNH CHÍNH CÔNG THÀNH PHỐ HỒ CHÍ MINH'}
              </p>
            </div>
          </div>
        </div>

        {/* ==================== CALLING OVERLAY (Mode a / Mode b + WCAG 2.3.1 1Hz Pulse) ==================== */}
        {activeOverlayBatch.length > 0 && !activeSite?.emergencyAlertVi && (
          <div className="absolute inset-0 z-20 bg-[#002A66]/92 backdrop-blur-sm flex items-center justify-center p-8">
            <div
              key={overlayKey}
              className="w-full max-w-4xl bg-white rounded-3xl shadow-2xl border-4 border-[#FFCC00] overflow-hidden"
            >
              <div className="bg-[#0047AB] text-white px-7 py-4 flex items-center justify-between">
                <span className="text-lg font-extrabold uppercase tracking-wider">
                  {activeOverlayBatch.length > 1
                    ? `XIN MỜI ${activeOverlayBatch.length} CÔNG DÂN VÀO QUẦY`
                    : activeOverlayBatch[0].isRecall
                    ? `GỌI LẠI LẦN ${activeOverlayBatch[0].recallCount} · XIN MỜI VÀO QUẦY`
                    : 'XIN MỜI CÔNG DÂN CÓ SỐ THỨ TỰ'}
                </span>
                <span className="text-xs font-bold text-[#FFCC00] uppercase">
                  {activeSite?.siteCode}
                </span>
              </div>

              {activeOverlayBatch.length === 1 ? (
                <div className="p-8 text-center space-y-5">
                  {getTagLabel(activeOverlayBatch[0]) && (
                    <span className="inline-block px-4 py-1 rounded-lg bg-[#FF8800] text-[#431407] text-sm font-extrabold uppercase tracking-wider">
                      {getTagLabel(activeOverlayBatch[0])}
                    </span>
                  )}

                  <div className="grid grid-cols-12 items-center gap-4 py-2">
                    <div className="col-span-7 text-center">
                      <p className="text-xs font-extrabold uppercase text-slate-500 tracking-wider">
                        SỐ THỨ TỰ
                      </p>
                      <p className="font-ticket text-8xl lg:text-9xl font-bold text-[#DA251D] leading-none animate-call-pulse">
                        {activeOverlayBatch[0].ticketNumber}
                      </p>
                    </div>
                    <div className="col-span-5 text-center border-l-2 border-slate-200 pl-4">
                      <p className="text-xs font-extrabold uppercase text-slate-500 tracking-wider">
                        ĐẾN QUẦY SỐ
                      </p>
                      <p className="font-ticket text-8xl lg:text-9xl font-bold text-[#0047AB] leading-none">
                        {activeOverlayBatch[0].counterNumber}
                      </p>
                    </div>
                  </div>

                  <p className="text-base font-bold text-slate-700">
                    {activeOverlayBatch[0].serviceName}
                    {activeOverlayBatch[0].nextTicketNumber && (
                      <span className="text-slate-500">
                        {' '}
                        · Sắp gọi tiếp theo:{' '}
                        <strong className="font-ticket text-lg text-[#002A66]">
                          {activeOverlayBatch[0].nextTicketNumber}
                        </strong>
                      </span>
                    )}
                  </p>
                </div>
              ) : (
                /* Mode (b) Batch Merge: up to 3 tickets in one high-clarity frame */
                <div className="divide-y divide-slate-200">
                  {activeOverlayBatch.map((ev) => (
                    <div
                      key={`${ev.ticketId}-${ev.counterNumber}`}
                      className="grid grid-cols-12 items-center px-8 py-5"
                    >
                      <div className="col-span-6 flex items-center gap-3">
                        <span className="font-ticket text-6xl font-bold text-[#DA251D] animate-call-pulse">
                          {ev.ticketNumber}
                        </span>
                        {getTagLabel(ev) && (
                          <span className="px-2.5 py-0.5 rounded bg-[#FF8800] text-[#431407] text-xs font-extrabold uppercase">
                            {getTagLabel(ev)}
                          </span>
                        )}
                      </div>
                      <div className="col-span-3 text-sm font-bold text-slate-600 truncate">
                        {ev.serviceName}
                      </div>
                      <div className="col-span-3 text-right">
                        <span className="text-xs font-bold text-slate-500 block uppercase">Quầy</span>
                        <span className="font-ticket text-6xl font-bold text-[#0047AB] leading-none">
                          {ev.counterNumber}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Synced TTS Progress Bar */}
              <div className="h-2.5 bg-slate-200 w-full overflow-hidden">
                <div
                  className="h-full bg-[#0047AB]"
                  style={{
                    width: '100%',
                    animation: `shrinkBar ${overlayDurationMs}ms linear forwards`,
                  }}
                />
              </div>
            </div>
          </div>
        )}

        {/* ==================== FULLSCREEN BILINGUAL EMERGENCY ALERT (Section 5.3) ==================== */}
        {activeSite?.emergencyAlertVi && (
          <div className="absolute inset-0 z-30 bg-[#002A66] text-white flex flex-col items-center justify-center p-10 text-center space-y-6">
            <div className="w-24 h-24 rounded-full bg-[#DA251D] text-white flex items-center justify-center border-4 border-[#FFCC00]">
              <AlertOctagon className="w-14 h-14" />
            </div>
            <p className="text-sm font-extrabold uppercase tracking-[0.2em] text-[#FFCC00]">
              THÔNG BÁO KHẨN CẤP · EMERGENCY NOTICE
            </p>
            <h2 className="text-3xl lg:text-5xl font-extrabold max-w-4xl leading-snug">
              {activeSite.emergencyAlertVi}
            </h2>
            {activeSite.emergencyAlertEn && (
              <p className="text-xl lg:text-2xl font-semibold text-blue-100 max-w-4xl leading-relaxed border-t border-white/25 pt-5">
                {activeSite.emergencyAlertEn}
              </p>
            )}
          </div>
        )}

        {/* ==================== LOCAL SERVER DISCONNECT ESCALATION (Section 2.7) ==================== */}
        {!effectiveConnected && disconnectSeconds >= 10 && (
          <div className="absolute top-20 left-1/2 -translate-x-1/2 z-40 max-w-2xl w-[90%] rounded-2xl bg-[#002A66]/95 border-2 border-[#FFCC00] text-white px-6 py-4 shadow-2xl text-center space-y-1">
            <div className="flex items-center justify-center gap-2 text-[#FFCC00] font-extrabold text-sm">
              <WifiOff className="w-5 h-5" />
              <span>
                {disconnectSeconds >= 60
                  ? 'TẠM MẤT KẾT NỐI HIỂN THỊ — QUÝ CÔNG DÂN VUI LÒNG THEO DÕI LOA THÔNG BÁO'
                  : `Mất kết nối máy chủ nội bộ · Cập nhật gần nhất lúc ${lastUpdatedStr || nowTime}`}
              </span>
            </div>
            <p className="text-xs text-blue-100">
              Hệ thống đang tự động kết nối lại ({disconnectSeconds}s)...
            </p>
          </div>
        )}
      </div>

      <style>{`
        @keyframes marquee {
          0% { transform: translateX(65%); }
          100% { transform: translateX(-100%); }
        }
        @keyframes shrinkBar {
          0% { width: 100%; }
          100% { width: 0%; }
        }
      `}</style>
    </div>
  );
}
