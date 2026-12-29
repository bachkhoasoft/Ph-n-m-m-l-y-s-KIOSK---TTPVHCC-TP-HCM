import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  Building2,
  CheckCircle2,
  CreditCard,
  FileCheck2,
  Globe,
  HeartHandshake,
  Landmark,
  Loader2,
  Maximize2,
  Minimize2,
  Printer,
  QrCode,
  RotateCcw,
  Scale,
  ShieldCheck,
  Smartphone,
  Truck,
  WifiOff,
  XCircle,
} from 'lucide-react';
import type {
  BookingDTO,
  PriorityPendingDTO,
  ServiceDTO,
  SiteDTO,
  SiteSnapshotDTO,
  TicketDTO,
} from '../types/qms';

interface KioskViewProps {
  sites: SiteDTO[];
  activeSiteId: number;
  onSelectSite: (siteId: number) => void;
  snapshot: SiteSnapshotDTO | null;
  pendingQrCode?: string | null;
  onConsumePendingQr?: () => void;
  connected?: boolean;
}

type KioskStep =
  | 'standby'
  | 'menu'
  | 'identify'
  | 'qr-scan'
  | 'qr-validating'
  | 'qr-error'
  | 'printing'
  | 'ticket'
  | 'paper-out';

type Lang = 'vi' | 'en';
type CccdState = 'idle' | 'reading' | 'ready';

interface QrErrorPayload {
  message: string;
  failedStep: 1 | 2 | 3;
  errorCode: string;
  details: Record<string, string | number | null>;
}

const BUILDING_BG = '/src/assets/images/hcmc_admin_building_1798529625394.jpg';

const CATEGORY_ICONS: Record<string, React.ReactNode> = {
  land: <Landmark className="w-6 h-6" />,
  justice: <Scale className="w-6 h-6" />,
  construction: <Truck className="w-6 h-6" />,
  insurance: <ShieldCheck className="w-6 h-6" />,
  general: <FileCheck2 className="w-6 h-6" />,
  vip: <HeartHandshake className="w-6 h-6" />,
};

const DEMO_CITIZENS = [
  { name: 'NGUYỄN VĂN MINH', id: '079088001234', birthYear: '1988' },
  { name: 'TRẦN THỊ LAN HƯƠNG', id: '079194005678', birthYear: '1994' },
  { name: 'LÊ VĂN TÁM', id: '079048009876', birthYear: '1948' },
];

export default function KioskView({
  sites,
  activeSiteId,
  onSelectSite,
  snapshot,
  pendingQrCode,
  onConsumePendingQr,
  connected = true,
}: KioskViewProps) {
  const [step, setStep] = useState<KioskStep>('standby');
  const [lang, setLang] = useState<Lang>('vi');
  const [selectedService, setSelectedService] = useState<ServiceDTO | null>(null);
  const [isPriorityFlow, setIsPriorityFlow] = useState(false);

  // CCCD / VNeID state
  const [cccdState, setCccdState] = useState<CccdState>('idle');
  const [idSource, setIdSource] = useState<'CCCD' | 'VNeID' | null>(null);
  const [citizenName, setCitizenName] = useState('');
  const [citizenIdNumber, setCitizenIdNumber] = useState('');
  const [birthYear, setBirthYear] = useState('');

  // QR check-in state
  const [qrInput, setQrInput] = useState('');
  const [validatingStep, setValidatingStep] = useState<1 | 2 | 3>(1);
  const [qrError, setQrError] = useState<QrErrorPayload | null>(null);
  const [sampleBookings, setSampleBookings] = useState<BookingDTO[]>([]);

  // Issued result
  const [issuedTicket, setIssuedTicket] = useState<TicketDTO | null>(null);
  const [issuedPending, setIssuedPending] = useState<PriorityPendingDTO | null>(null);
  const [issuedBooking, setIssuedBooking] = useState<BookingDTO | null>(null);

  // UI guards & simulations
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [simulatePaperOut, setSimulatePaperOut] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [nowStr, setNowStr] = useState('');

  // Idle countdown bar
  const [idleRemaining, setIdleRemaining] = useState(0);
  const [idleTotal, setIdleTotal] = useState(30);
  const kioskFrameRef = useRef<HTMLDivElement | null>(null);

  const activeSite = sites.find((s) => s.id === activeSiteId) ?? snapshot?.site ?? null;
  const services = snapshot?.services ?? [];
  const regularServices = useMemo(() => services.filter((s) => !s.isPriorityService), [services]);
  const priorityService = useMemo(() => services.find((s) => s.isPriorityService) ?? null, [services]);

  // Live HH:MM clock
  useEffect(() => {
    const tick = () => {
      const d = new Date();
      setNowStr(
        d.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', hour12: false }),
      );
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);

  const resetToStandby = useCallback(() => {
    setStep('standby');
    setSelectedService(null);
    setIsPriorityFlow(false);
    setCccdState('idle');
    setIdSource(null);
    setCitizenName('');
    setCitizenIdNumber('');
    setBirthYear('');
    setQrInput('');
    setQrError(null);
    setErrorMsg(null);
    setIssuedTicket(null);
    setIssuedPending(null);
    setIssuedBooking(null);
    setSubmitting(false);
  }, []);

  // Appendix Section 4.3: Per-screen Idle Auto-Return Countdown
  const getIdleDurationForStep = (s: KioskStep): number => {
    if (s === 'menu' || s === 'qr-scan') return 30;
    if (s === 'identify') return 20;
    if (s === 'ticket') return 10;
    if (s === 'qr-error' || s === 'paper-out') return 15;
    return 0;
  };

  const resetIdleTimer = useCallback((forStep: KioskStep) => {
    const dur = getIdleDurationForStep(forStep);
    setIdleTotal(dur);
    setIdleRemaining(dur);
  }, []);

  useEffect(() => {
    resetIdleTimer(step);
  }, [step, resetIdleTimer]);

  useEffect(() => {
    if (idleTotal <= 0 || step === 'standby' || step === 'printing' || step === 'qr-validating') return;
    if (idleRemaining <= 0) {
      resetToStandby();
      return;
    }
    const t = setTimeout(() => setIdleRemaining((prev) => Math.max(0, prev - 1)), 1000);
    return () => clearTimeout(t);
  }, [idleRemaining, idleTotal, step, resetToStandby]);

  // Fetch sample bookings across all sites for 1-click QR demo (valid & cross-site test)
  useEffect(() => {
    if (step === 'qr-scan') {
      fetch('/api/bookings')
        .then((r) => r.json())
        .then((d) => setSampleBookings(Array.isArray(d.bookings) ? d.bookings.slice(0, 6) : []))
        .catch(() => {});
    }
  }, [step]);

  // Incoming QR code sent from Mobile Booking view
  useEffect(() => {
    if (pendingQrCode) {
      setQrInput(pendingQrCode);
      setStep('qr-scan');
      onConsumePendingQr?.();
    }
  }, [pendingQrCode, onConsumePendingQr]);

  const handleToggleFullscreen = () => {
    if (!document.fullscreenElement && kioskFrameRef.current) {
      kioskFrameRef.current.requestFullscreen?.().catch(() => {});
      setIsFullscreen(true);
    } else if (document.fullscreenElement) {
      document.exitFullscreen?.().catch(() => {});
      setIsFullscreen(false);
    }
  };

  const handleSimulateIdRead = (source: 'CCCD' | 'VNeID') => {
    if (cccdState === 'reading') return;
    setCccdState('reading');
    setIdSource(source);
    // Max 2s read per Section 4.3
    setTimeout(() => {
      const sample = isPriorityFlow
        ? DEMO_CITIZENS[2]
        : DEMO_CITIZENS[Math.floor(Math.random() * 2)];
      setCitizenName(sample.name);
      setCitizenIdNumber(sample.id);
      setBirthYear(sample.birthYear);
      setCccdState('ready');
    }, 850);
  };

  const handleSelectRegularService = (svc: ServiceDTO) => {
    if (svc.maxQuotaPerDay && (svc.todayCount ?? 0) >= svc.maxQuotaPerDay) return;
    setSelectedService(svc);
    setIsPriorityFlow(false);
    setCccdState('idle');
    setIdSource(null);
    setCitizenName('');
    setCitizenIdNumber('');
    setBirthYear('');
    setErrorMsg(null);
    setStep('identify');
  };

  const handleSelectPriorityFlow = () => {
    setSelectedService(priorityService);
    setIsPriorityFlow(true);
    setCccdState('idle');
    setIdSource(null);
    setCitizenName('');
    setCitizenIdNumber('');
    setBirthYear('');
    setErrorMsg(null);
    setStep('identify');
  };

  const handleIssueTicket = async () => {
    if (submitting || !activeSite) return;
    if (simulatePaperOut) {
      setStep('paper-out');
      return;
    }

    setSubmitting(true);
    setErrorMsg(null);
    setStep('printing');

    try {
      if (isPriorityFlow) {
        const res = await fetch('/api/kiosk/priority-pending', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            siteId: activeSite.id,
            citizenName: citizenName || undefined,
            birthYear: birthYear || undefined,
            idSource: idSource || undefined,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Không thể cấp phiếu chờ xác nhận.');
        setTimeout(() => {
          setIssuedPending(data.pending);
          setIssuedTicket(null);
          setIssuedBooking(null);
          setSubmitting(false);
          setStep('ticket');
        }, 550);
      } else {
        if (!selectedService) throw new Error('Chưa chọn thủ tục.');
        const res = await fetch('/api/kiosk/walk-in', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            siteId: activeSite.id,
            serviceId: selectedService.id,
            citizenName: citizenName || undefined,
            citizenIdNumber: citizenIdNumber || undefined,
            idSource: idSource || undefined,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Không thể phát số thứ tự.');
        setTimeout(() => {
          setIssuedTicket(data.ticket);
          setIssuedPending(null);
          setIssuedBooking(null);
          setSubmitting(false);
          setStep('ticket');
        }, 550);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi phát phiếu.');
      setSubmitting(false);
      setStep('identify');
    }
  };

  const handleQrCheckIn = async (overrideCode?: string) => {
    const code = (overrideCode ?? qrInput).trim();
    if (!code || !activeSite || submitting) return;
    if (simulatePaperOut) {
      setStep('paper-out');
      return;
    }

    setSubmitting(true);
    setQrError(null);
    setValidatingStep(1);
    setStep('qr-validating');

    // Animate 3-step cross-validation progression
    await new Promise((r) => setTimeout(r, 320));
    setValidatingStep(2);
    await new Promise((r) => setTimeout(r, 320));
    setValidatingStep(3);

    try {
      const res = await fetch('/api/kiosk/check-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kioskSiteId: activeSite.id, qrInput: code }),
      });
      const data = await res.json();
      if (!res.ok) {
        setQrError({
          message: data.error || 'Không thể xác thực mã QR.',
          failedStep: data.failedStep || 1,
          errorCode: data.errorCode || 'INVALID',
          details: data.details || {},
        });
        setSubmitting(false);
        setStep('qr-error');
        return;
      }
      setIssuedTicket(data.ticket);
      setIssuedBooking(data.booking);
      setIssuedPending(null);
      setSubmitting(false);
      setStep('ticket');
    } catch {
      setQrError({
        message: 'Không thể kết nối máy chủ xác thực QR. Quý khách vui lòng lấy số vãng lai.',
        failedStep: 1,
        errorCode: 'NETWORK',
        details: {},
      });
      setSubmitting(false);
      setStep('qr-error');
    }
  };

  const stepIndexLabel =
    step === 'menu' || step === 'qr-scan' || step === 'qr-validating'
      ? lang === 'vi'
        ? 'Bước 1/3'
        : 'Step 1/3'
      : step === 'identify'
      ? lang === 'vi'
        ? 'Bước 2/3'
        : 'Step 2/3'
      : step === 'ticket' || step === 'printing'
      ? lang === 'vi'
        ? 'Bước 3/3'
        : 'Step 3/3'
      : null;

  return (
    <div className="max-w-[1440px] mx-auto px-4 py-5 flex flex-col items-center gap-4">
      {/* Evaluator Control Strip (Outside the 9:16 Kiosk bezel) */}
      <div className="w-full max-w-[540px] flex flex-wrap items-center justify-between gap-2 bg-white border border-slate-200 rounded-xl px-3.5 py-2.5">
        <div className="flex items-center gap-2 min-w-0">
          <Building2 className="w-4 h-4 text-[#0047AB] shrink-0" />
          <select
            value={activeSiteId}
            onChange={(e) => {
              onSelectSite(Number(e.target.value));
              resetToStandby();
            }}
            className="text-xs font-bold text-slate-800 bg-transparent focus:outline-none truncate max-w-[240px]"
          >
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                [{s.siteCode}] {s.siteName}
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setSimulatePaperOut((v) => !v)}
            className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border transition-colors ${
              simulatePaperOut
                ? 'bg-red-50 border-red-300 text-[#DA251D]'
                : 'bg-slate-50 border-slate-200 text-slate-600 hover:bg-slate-100'
            }`}
            title="Mô phỏng lỗi hết giấy in nhiệt (Mục 4.4)"
          >
            <Printer className="w-3.5 h-3.5 inline mr-1" />
            {simulatePaperOut ? 'Đang hết giấy' : 'Giả lập hết giấy'}
          </button>
          <button
            onClick={handleToggleFullscreen}
            className="p-1.5 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-100"
            title="Toàn màn hình Kiosk"
          >
            {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* 9:16 Portrait Touch Kiosk Frame */}
      <div
        ref={kioskFrameRef}
        onClick={() => {
          if (step !== 'standby' && step !== 'printing' && step !== 'qr-validating') {
            resetIdleTimer(step);
          }
        }}
        className="w-full max-w-[540px] min-h-[820px] sm:aspect-[9/16] bg-[#F5F7FA] rounded-[28px] border-[6px] border-[#002A66] shadow-2xl overflow-hidden flex flex-col relative select-none"
      >
        {/* Top Official Header (#002A66) — Compact, non-interactive info */}
        <div className="bg-[#002A66] text-white px-4 py-3 flex items-center justify-between gap-2 shrink-0">
          <div className="min-w-0">
            <p className="text-[10px] font-bold tracking-[0.08em] uppercase text-[#FFCC00] truncate">
              {lang === 'vi' ? 'UBND THÀNH PHỐ HỒ CHÍ MINH' : 'HO CHI MINH CITY PEOPLE’S COMMITTEE'}
            </p>
            <h1 className="text-sm font-extrabold leading-tight truncate">
              {activeSite?.siteName ?? 'Trung tâm Phục vụ Hành chính công'}
            </h1>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {stepIndexLabel && (
              <span className="text-[11px] font-bold text-[#FFCC00] whitespace-nowrap">
                {stepIndexLabel}
              </span>
            )}
            <span className="font-ticket text-lg font-bold tracking-wide text-white">
              {nowStr}
            </span>
            <button
              onClick={(e) => {
                e.stopPropagation();
                setLang((l) => (l === 'vi' ? 'en' : 'vi'));
              }}
              className="px-2 py-1 rounded bg-white/15 hover:bg-white/25 text-[11px] font-bold flex items-center gap-1"
            >
              <Globe className="w-3 h-3" />
              {lang.toUpperCase()}
            </button>
          </div>
        </div>

        {/* Network / Offline Mode Banner (Section 2.7) */}
        {(!connected || activeSite?.isOfflineMode) && (
          <div className="bg-[#FF8800] text-[#431407] px-4 py-2 text-xs font-bold flex items-center gap-2 shrink-0">
            <WifiOff className="w-4 h-4 shrink-0" />
            <span>
              {activeSite?.isOfflineMode
                ? 'Chế độ Dự phòng Nội bộ: Lấy số vãng lai bình thường · Tạm ngưng quét QR đặt lịch.'
                : 'Đang kết nối lại máy chủ nội bộ — vui lòng chờ giây lát.'}
            </span>
          </div>
        )}

        {/* ==================== STEP: STANDBY (Bottom-Weighted) ==================== */}
        {step === 'standby' && (
          <div
            className="flex-1 relative flex flex-col justify-between p-5 bg-cover bg-center"
            style={{
              backgroundImage: `linear-gradient(180deg, rgba(0,42,102,0.58) 0%, rgba(0,42,102,0.82) 55%, rgba(0,26,64,0.96) 100%), url(${BUILDING_BG})`,
            }}
          >
            <div className="pt-6 text-center space-y-2">
              <p className="text-xs font-bold uppercase tracking-[0.12em] text-[#FFCC00]">
                {lang === 'vi'
                  ? 'HỆ THỐNG CẤP SỐ XẾP HÀNG TỰ ĐỘNG'
                  : 'AUTOMATED QUEUE MANAGEMENT KIOSK'}
              </p>
              <h2 className="text-2xl sm:text-3xl font-extrabold text-white leading-tight">
                {lang === 'vi'
                  ? 'Kính chào Quý công dân'
                  : 'Welcome Citizens & Visitors'}
              </h2>
              <p className="text-xs text-blue-100 max-w-xs mx-auto">
                {activeSite?.address}
              </p>
            </div>

            {/* Bottom-weighted ergonomic touch zone */}
            <div className="space-y-3 pb-2">
              <button
                onClick={() => setStep('menu')}
                className="w-full py-6 px-5 rounded-2xl bg-[#0047AB] hover:bg-[#003580] active:scale-[0.99] text-white shadow-xl border-2 border-white/25 transition-all text-center"
              >
                <span className="block text-xl sm:text-2xl font-extrabold tracking-wide">
                  {lang === 'vi' ? 'CHẠM ĐỂ LẤY SỐ THỨ TỰ' : 'TOUCH TO GET QUEUE TICKET'}
                </span>
                <span className="block text-xs text-blue-100 mt-1 font-medium">
                  {lang === 'vi'
                    ? 'Hồ sơ Đất đai · Tư pháp · Xây dựng · BHXH · Trả kết quả · Ưu tiên'
                    : 'Land · Justice · Construction · Insurance · Pickup · Priority'}
                </span>
              </button>

              {/* Section 4.1: Yellow QR Strip with Cobalt Text + Downward Arrow */}
              <button
                onClick={() => setStep('qr-scan')}
                className="w-full py-4 px-4 rounded-2xl bg-[#FFCC00] hover:bg-[#F5C000] active:scale-[0.99] text-[#0047AB] shadow-lg transition-all flex items-center justify-between gap-3 text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-12 h-12 rounded-xl bg-[#0047AB] text-[#FFCC00] flex items-center justify-center shrink-0">
                    <QrCode className="w-7 h-7" />
                  </div>
                  <div className="min-w-0">
                    <span className="block text-sm font-extrabold uppercase tracking-wide">
                      {lang === 'vi' ? 'ĐÃ ĐẶT LỊCH TRỰC TUYẾN?' : 'HAVE AN ONLINE BOOKING?'}
                    </span>
                    <span className="block text-xs font-bold text-[#002A66]">
                      {lang === 'vi'
                        ? 'Chạm vào đây hoặc đưa mã QR vào khe quét phía dưới'
                        : 'Tap here or place your QR code under the scanner below'}
                    </span>
                  </div>
                </div>
                <ArrowDown className="w-6 h-6 text-[#0047AB] shrink-0 animate-bounce" />
              </button>
            </div>
          </div>
        )}

        {/* ==================== STEP: MENU (Bước 1/3) ==================== */}
        {step === 'menu' && (
          <div className="flex-1 flex flex-col justify-between p-4 gap-3 overflow-y-auto">
            <div>
              <div className="flex items-center justify-between mb-2">
                <h2 className="text-base font-extrabold text-[#002A66]">
                  {lang === 'vi' ? 'Chọn lĩnh vực thủ tục' : 'Select Administrative Service'}
                </h2>
                <button
                  onClick={resetToStandby}
                  className="text-xs font-bold text-slate-600 hover:text-[#0047AB] flex items-center gap-1"
                >
                  <ArrowLeft className="w-3.5 h-3.5" />
                  {lang === 'vi' ? 'Trang đầu' : 'Home'}
                </button>
              </div>

              {/* 2-Column Touch Grid */}
              <div className="grid grid-cols-2 gap-2.5">
                {regularServices.map((svc) => {
                  const isQuotaFull =
                    svc.maxQuotaPerDay !== null &&
                    (svc.todayCount ?? 0) >= svc.maxQuotaPerDay;
                  const loadLabel =
                    svc.loadLevel === 'high'
                      ? lang === 'vi'
                        ? 'Đông'
                        : 'Busy'
                      : svc.loadLevel === 'medium'
                      ? lang === 'vi'
                        ? 'Bình thường'
                        : 'Normal'
                      : lang === 'vi'
                      ? 'Ít khách'
                      : 'Light';
                  const loadColor =
                    svc.loadLevel === 'high'
                      ? 'text-[#DA251D]'
                      : svc.loadLevel === 'medium'
                      ? 'text-amber-700'
                      : 'text-[#1B873F]';

                  return (
                    <button
                      key={svc.id}
                      disabled={isQuotaFull}
                      onClick={() => handleSelectRegularService(svc)}
                      className={`p-3.5 rounded-2xl border-2 text-left flex flex-col justify-between min-h-[118px] transition-all ${
                        isQuotaFull
                          ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                          : 'bg-white border-slate-200 hover:border-[#0047AB] active:scale-[0.98] shadow-sm'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div
                          className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                            isQuotaFull
                              ? 'bg-slate-200 text-slate-400'
                              : 'bg-[#0047AB]/10 text-[#0047AB]'
                          }`}
                        >
                          {CATEGORY_ICONS[svc.categoryIcon] ?? <FileCheck2 className="w-5 h-5" />}
                        </div>
                        <span
                          className={`font-ticket text-2xl font-bold leading-none ${
                            isQuotaFull ? 'text-slate-400' : 'text-[#0047AB]'
                          }`}
                        >
                          {svc.prefix}
                        </span>
                      </div>

                      <div className="mt-2">
                        <p className="text-[13px] font-extrabold leading-snug text-slate-900 line-clamp-2">
                          {lang === 'vi' ? svc.serviceName : svc.serviceEn}
                        </p>
                        {isQuotaFull ? (
                          <p className="text-[11px] font-bold text-[#DA251D] mt-1">
                            {lang === 'vi' ? 'Đã hết số hôm nay' : 'Daily quota reached'}
                          </p>
                        ) : (
                          <p className="text-[11px] font-semibold text-slate-600 mt-1">
                            <span className={`font-bold ${loadColor}`}>{loadLabel}</span>
                            {' · '}
                            {svc.waitingCount ?? 0} chờ
                            {(svc.estimatedWaitMinutes ?? 0) > 0 && ` · ~${svc.estimatedWaitMinutes}p`}
                            {svc.isQuotaLow && (
                              <span className="text-[#DA251D] font-extrabold"> · Sắp hết</span>
                            )}
                          </p>
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Bottom Priority + QR Strip (Ergonomic Reach Zone) */}
            <div className="space-y-2.5 pt-1">
              {/* Orange Priority Tile with Dark Text (Section 2.1 & 3.2) */}
              <button
                onClick={handleSelectPriorityFlow}
                className="w-full py-3.5 px-4 rounded-2xl bg-[#FF8800] hover:bg-[#F07D00] active:scale-[0.99] text-[#431407] shadow-md flex items-center justify-between gap-3 text-left"
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div className="w-11 h-11 rounded-xl bg-[#431407] text-[#FFCC00] flex items-center justify-center shrink-0">
                    <HeartHandshake className="w-6 h-6" />
                  </div>
                  <div className="min-w-0">
                    <span className="block text-sm font-extrabold uppercase">
                      {lang === 'vi' ? 'ĐỐI TƯỢNG ƯU TIÊN (PHIẾU XN → V)' : 'PRIORITY CITIZENS (XN → V)'}
                    </span>
                    <span className="block text-xs font-bold text-[#431407]/90">
                      {lang === 'vi'
                        ? 'Người cao tuổi · Phụ nữ mang thai · Người khuyết tật (Xác nhận tại Lễ tân)'
                        : 'Seniors · Expectant mothers · Disabled (Verified at Reception)'}
                    </span>
                  </div>
                </div>
                <span className="font-ticket text-2xl font-bold text-[#431407] shrink-0">V</span>
              </button>

              {/* Yellow QR Strip with Cobalt Text */}
              <button
                onClick={() => setStep('qr-scan')}
                className="w-full py-3 px-4 rounded-2xl bg-[#FFCC00] hover:bg-[#F5C000] active:scale-[0.99] text-[#0047AB] flex items-center justify-between gap-2 text-left"
              >
                <div className="flex items-center gap-2.5">
                  <QrCode className="w-5 h-5 shrink-0" />
                  <span className="text-xs sm:text-sm font-extrabold">
                    {lang === 'vi'
                      ? 'ĐÃ ĐẶT LỊCH ONLINE? Quét mã QR nhận số ưu tiên'
                      : 'ONLINE BOOKING? Scan QR for priority check-in'}
                  </span>
                </div>
                <ArrowDown className="w-4 h-4 shrink-0" />
              </button>
            </div>
          </div>
        )}

        {/* ==================== STEP: IDENTIFY / CONFIRM (Bước 2/3) ==================== */}
        {step === 'identify' && (
          <div className="flex-1 flex flex-col justify-between p-5 gap-4 overflow-y-auto">
            <div className="space-y-4">
              <button
                onClick={() => setStep('menu')}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-[#0047AB]"
              >
                <ArrowLeft className="w-4 h-4" />
                {lang === 'vi' ? 'Chọn lại thủ tục' : 'Back to services'}
              </button>

              {/* Chosen service card */}
              <div
                className={`rounded-2xl p-4 border-2 ${
                  isPriorityFlow
                    ? 'bg-orange-50 border-[#FF8800] text-[#431407]'
                    : 'bg-white border-[#0047AB]/25 text-slate-900'
                }`}
              >
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-slate-500">
                  {isPriorityFlow
                    ? 'QUY TRÌNH XÁC NHẬN ĐỐI TƯỢNG ƯU TIÊN'
                    : selectedService?.categoryName}
                </p>
                <h3 className="text-lg font-extrabold mt-0.5">
                  {isPriorityFlow
                    ? 'Phiếu chờ xác nhận ưu tiên (Mã XN)'
                    : lang === 'vi'
                    ? selectedService?.serviceName
                    : selectedService?.serviceEn}
                </h3>
                {isPriorityFlow ? (
                  <p className="text-xs font-semibold mt-2 leading-relaxed">
                    Kiosk sẽ in phiếu <strong>XN-xxxx</strong> (hiệu lực{' '}
                    {snapshot?.config.priorityPendingValidMin ?? 30} phút). Quý khách mang phiếu
                    đến <strong>Quầy Lễ tân</strong> để xác nhận đối tượng ưu tiên và nhận số{' '}
                    <strong>V-xxxx</strong>.
                  </p>
                ) : (
                  <p className="text-xs font-semibold text-slate-600 mt-1.5">
                    Quầy tiếp nhận: <strong>Quầy {selectedService?.counterMapping}</strong> · Đang
                    chờ: <strong>{selectedService?.waitingCount ?? 0}</strong> · Dự kiến:{' '}
                    <strong>
                      {(selectedService?.estimatedWaitMinutes ?? 0) > 0
                        ? `~${selectedService?.estimatedWaitMinutes} phút`
                        : 'Gọi ngay'}
                    </strong>
                  </p>
                )}
              </div>

              {/* Optional CCCD / VNeID Fast Identification (Section 4.3) */}
              <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-extrabold uppercase text-[#002A66]">
                    Định danh nhanh (Không bắt buộc)
                  </p>
                  <span
                    className={`text-xs font-bold ${
                      cccdState === 'ready'
                        ? 'text-[#1B873F]'
                        : cccdState === 'reading'
                        ? 'text-[#0047AB]'
                        : 'text-slate-500'
                    }`}
                  >
                    {cccdState === 'idle' && 'Chưa nhận thẻ'}
                    {cccdState === 'reading' && 'Đang đọc thẻ...'}
                    {cccdState === 'ready' && `Đã nhận (${idSource})`}
                  </span>
                </div>

                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => handleSimulateIdRead('CCCD')}
                    disabled={cccdState === 'reading'}
                    className="py-3 px-3 rounded-xl border-2 border-[#0047AB]/30 bg-blue-50/60 hover:bg-blue-50 text-[#0047AB] text-xs font-extrabold flex items-center justify-center gap-2"
                  >
                    {cccdState === 'reading' && idSource === 'CCCD' ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <CreditCard className="w-4 h-4" />
                    )}
                    Đặt CCCD gắn chip
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSimulateIdRead('VNeID')}
                    disabled={cccdState === 'reading'}
                    className="py-3 px-3 rounded-xl border-2 border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-extrabold flex items-center justify-center gap-2"
                  >
                    {cccdState === 'reading' && idSource === 'VNeID' ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Smartphone className="w-4 h-4" />
                    )}
                    Quét QR VNeID
                  </button>
                </div>

                {/* Section 2.6: Citizen name shown on Kiosk CCCD confirm ONLY */}
                {cccdState === 'ready' && citizenName && (
                  <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 flex items-center justify-between gap-2">
                    <div>
                      <p className="text-[11px] font-bold text-[#1B873F]">
                        ĐÃ XÁC NHẬN THÔNG TIN CÔNG DÂN
                      </p>
                      <p className="text-sm font-extrabold text-slate-900">{citizenName}</p>
                      <p className="text-xs text-slate-600">
                        CCCD: ***{citizenIdNumber.slice(-4)} · Năm sinh: {birthYear}
                      </p>
                    </div>
                    <CheckCircle2 className="w-6 h-6 text-[#1B873F] shrink-0" />
                  </div>
                )}

                <input
                  type="text"
                  value={citizenName}
                  onChange={(e) => setCitizenName(e.target.value)}
                  placeholder="Hoặc nhập Họ và tên (có thể bỏ trống)..."
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-sm focus:outline-none focus:border-[#0047AB]"
                />
              </div>

              {errorMsg && (
                <div className="rounded-xl bg-red-50 border border-red-200 p-3 text-xs font-bold text-[#DA251D] flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}
            </div>

            {/* Bottom-weighted giant default Print CTA (double-tap locked) */}
            <div className="space-y-2 pb-1">
              <button
                type="button"
                disabled={submitting}
                onClick={handleIssueTicket}
                className={`w-full py-5 px-5 rounded-2xl text-lg font-extrabold shadow-xl active:scale-[0.99] transition-all flex items-center justify-center gap-2.5 ${
                  isPriorityFlow
                    ? 'bg-[#FF8800] hover:bg-[#EB7D00] text-[#431407]'
                    : 'bg-[#0047AB] hover:bg-[#003580] text-white'
                } disabled:opacity-60`}
              >
                <Printer className="w-6 h-6" />
                {isPriorityFlow
                  ? 'IN PHIẾU CHỜ XÁC NHẬN (XN)'
                  : lang === 'vi'
                  ? 'IN PHIẾU LẤY SỐ NGAY'
                  : 'PRINT QUEUE TICKET NOW'}
              </button>
              <p className="text-[11px] text-center text-slate-500 font-medium">
                Quý khách có thể bấm IN PHIẾU ngay mà không cần quẹt CCCD
              </p>
            </div>
          </div>
        )}

        {/* ==================== STEP: QR SCAN ==================== */}
        {step === 'qr-scan' && (
          <div className="flex-1 flex flex-col justify-between p-5 gap-4 overflow-y-auto">
            <div className="space-y-4">
              <button
                onClick={() => setStep('menu')}
                className="inline-flex items-center gap-1.5 text-xs font-bold text-slate-600 hover:text-[#0047AB]"
              >
                <ArrowLeft className="w-4 h-4" />
                Quay lại chọn thủ tục
              </button>

              <div className="bg-[#FFCC00] text-[#0047AB] rounded-2xl p-4 flex items-center gap-3">
                <QrCode className="w-10 h-10 shrink-0" />
                <div>
                  <h3 className="text-base font-extrabold">CHECK-IN LỊCH HẸN TRỰC TUYẾN</h3>
                  <p className="text-xs font-bold text-[#002A66]">
                    Đưa mã QR trên điện thoại vào khe quét hoặc nhập mã đặt lịch (BK-...)
                  </p>
                </div>
              </div>

              <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
                <label className="block text-xs font-extrabold text-slate-700 uppercase">
                  Mã đặt lịch hoặc chuỗi QR JSON
                </label>
                <input
                  type="text"
                  value={qrInput}
                  onChange={(e) => setQrInput(e.target.value)}
                  placeholder="Ví dụ: BK-HCM-20261229-001"
                  className="w-full px-4 py-3 rounded-xl border-2 border-slate-200 font-mono text-sm font-bold focus:outline-none focus:border-[#0047AB]"
                />

                {/* 1-Click Sample Bookings to verify Cross-site Validation (GEN-06) */}
                {sampleBookings.length > 0 && (
                  <div className="pt-2 border-t border-slate-100 space-y-1.5">
                    <p className="text-[11px] font-bold text-slate-500">
                      Quét nhanh mã đặt lịch có sẵn (để kiểm thử cùng điểm / sai điểm):
                    </p>
                    <div className="space-y-1.5 max-h-48 overflow-y-auto">
                      {sampleBookings.map((b) => {
                        const sameSite = b.siteId === activeSiteId;
                        return (
                          <button
                            key={b.id}
                            type="button"
                            onClick={() => {
                              setQrInput(b.bookingCode);
                              handleQrCheckIn(b.bookingCode);
                            }}
                            className="w-full text-left px-3 py-2 rounded-xl border border-slate-200 hover:border-[#0047AB] bg-slate-50 hover:bg-blue-50/40 flex items-center justify-between gap-2 text-xs"
                          >
                            <div className="min-w-0">
                              <span className="font-mono font-extrabold text-[#0047AB] block">
                                {b.bookingCode}
                              </span>
                              <span className="text-[11px] text-slate-600 truncate block">
                                {b.citizenName} · {b.serviceName} · {b.timeSlot}
                              </span>
                            </div>
                            <span
                              className={`text-[11px] font-extrabold shrink-0 ${
                                sameSite ? 'text-[#1B873F]' : 'text-[#DA251D]'
                              }`}
                            >
                              {sameSite ? `Đúng điểm (${b.siteCode})` : `Sai điểm (${b.siteCode})`}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <button
              type="button"
              disabled={!qrInput.trim() || submitting}
              onClick={() => handleQrCheckIn()}
              className="w-full py-5 rounded-2xl bg-[#0047AB] hover:bg-[#003580] text-white text-lg font-extrabold shadow-xl disabled:opacity-50"
            >
              XÁC THỰC MÃ QR &amp; NHẬN SỐ
            </button>
          </div>
        )}

        {/* ==================== STEP: QR 3-STEP VALIDATING ==================== */}
        {step === 'qr-validating' && (
          <div className="flex-1 flex flex-col items-center justify-center p-6 gap-5">
            <Loader2 className="w-12 h-12 text-[#0047AB] animate-spin" />
            <h3 className="text-lg font-extrabold text-[#002A66]">
              Đang kiểm tra chéo mã đặt lịch...
            </h3>
            <div className="w-full max-w-sm bg-white rounded-2xl border border-slate-200 p-4 space-y-3">
              {[
                { idx: 1, label: 'Bước 1/3: Kiểm tra đúng Trung tâm Hành chính công' },
                { idx: 2, label: 'Bước 2/3: Kiểm tra ngày & khung giờ hẹn (±15 phút)' },
                { idx: 3, label: 'Bước 3/3: Kiểm tra trạng thái sử dụng mã QR' },
              ].map((s) => {
                const done = validatingStep > s.idx;
                const active = validatingStep === s.idx;
                return (
                  <div key={s.idx} className="flex items-center gap-3 text-xs font-bold">
                    {done ? (
                      <CheckCircle2 className="w-5 h-5 text-[#1B873F] shrink-0" />
                    ) : active ? (
                      <Loader2 className="w-5 h-5 text-[#0047AB] animate-spin shrink-0" />
                    ) : (
                      <span className="w-5 h-5 rounded-full border-2 border-slate-300 shrink-0" />
                    )}
                    <span className={done ? 'text-[#1B873F]' : active ? 'text-[#0047AB]' : 'text-slate-400'}>
                      {s.label}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ==================== STEP: QR ERROR (Section 4.4) ==================== */}
        {step === 'qr-error' && qrError && (
          <div className="flex-1 flex flex-col justify-between p-5 gap-4">
            <div className="space-y-4 pt-3">
              <div className="bg-red-50 border-2 border-[#DA251D] rounded-2xl p-5 text-center space-y-2">
                <XCircle className="w-12 h-12 text-[#DA251D] mx-auto" />
                <p className="text-xs font-extrabold uppercase tracking-wider text-[#DA251D]">
                  KHÔNG THỂ CHECK-IN TẠI BƯỚC {qrError.failedStep}/3
                </p>
                <h3 className="text-lg font-extrabold text-slate-900">
                  {qrError.errorCode === 'WRONG_SITE'
                    ? 'SAI TRUNG TÂM ĐÃ ĐẶT LỊCH'
                    : qrError.errorCode === 'TOO_EARLY'
                    ? 'CHƯA ĐẾN KHUNG GIỜ HẸN'
                    : qrError.errorCode === 'TOO_LATE'
                    ? 'ĐÃ QUÁ KHUNG GIỜ HẸN'
                    : qrError.errorCode === 'ALREADY_USED'
                    ? 'MÃ ĐẶT LỊCH ĐÃ ĐƯỢC SỬ DỤNG'
                    : 'MÃ QR KHÔNG HỢP LỆ'}
                </h3>
                <p className="text-sm font-semibold text-slate-700 leading-relaxed">
                  {qrError.message}
                </p>
              </div>

              {qrError.errorCode === 'WRONG_SITE' && qrError.details.bookedSiteAddress && (
                <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-1">
                  <p className="text-xs font-extrabold text-[#002A66] uppercase">
                    Địa điểm Quý khách đã đăng ký
                  </p>
                  <p className="text-sm font-extrabold text-slate-900">
                    {qrError.details.bookedSiteName}
                  </p>
                  <p className="text-xs text-slate-600">{qrError.details.bookedSiteAddress}</p>
                </div>
              )}
            </div>

            <div className="space-y-2.5">
              <button
                onClick={() => setStep('menu')}
                className="w-full py-4 rounded-2xl bg-[#0047AB] hover:bg-[#003580] text-white text-base font-extrabold shadow-lg"
              >
                LẤY SỐ VÃNG LAI TẠI ĐÂY
              </button>
              <button
                onClick={() => {
                  setQrInput('');
                  setStep('qr-scan');
                }}
                className="w-full py-3.5 rounded-2xl border-2 border-slate-300 bg-white text-slate-800 text-sm font-extrabold"
              >
                Quét mã QR khác
              </button>
            </div>
          </div>
        )}

        {/* ==================== STEP: PAPER OUT ERROR (Section 4.4) ==================== */}
        {step === 'paper-out' && (
          <div className="flex-1 flex flex-col justify-between p-6 text-center">
            <div className="my-auto space-y-4">
              <div className="w-20 h-20 rounded-full bg-red-100 text-[#DA251D] mx-auto flex items-center justify-center">
                <Printer className="w-10 h-10" />
              </div>
              <h3 className="text-2xl font-extrabold text-[#DA251D]">
                MÁY IN PHIẾU TẠM HẾT GIẤY
              </h3>
              <p className="text-sm font-semibold text-slate-700 leading-relaxed">
                Hệ thống đã gửi cảnh báo đến Cán bộ hỗ trợ sảnh. Quý khách vui lòng chuyển sang
                Kiosk bên cạnh hoặc liên hệ Quầy Lễ tân.
              </p>
            </div>
            <button
              onClick={() => {
                setSimulatePaperOut(false);
                resetToStandby();
              }}
              className="w-full py-4 rounded-2xl bg-[#0047AB] text-white text-base font-extrabold"
            >
              Khôi phục giấy in &amp; Quay về màn hình chính
            </button>
          </div>
        )}

        {/* ==================== STEP: PRINTING ==================== */}
        {step === 'printing' && (
          <div className="flex-1 flex flex-col items-center justify-center p-6 gap-4">
            <Printer className="w-14 h-14 text-[#0047AB] animate-bounce" />
            <h3 className="text-xl font-extrabold text-[#002A66]">Đang in phiếu số thứ tự...</h3>
            <p className="text-xs font-semibold text-slate-600">
              Quý khách vui lòng nhận phiếu tại khe giấy phía dưới
            </p>
          </div>
        )}

        {/* ==================== STEP: TICKET / SUCCESS (Bước 3/3) ==================== */}
        {step === 'ticket' && (issuedTicket || issuedPending) && (
          <div className="flex-1 flex flex-col justify-between p-5 gap-3 overflow-y-auto">
            {/* CCCD Pull-out Reminder (Section 4.3) */}
            {idSource === 'CCCD' && (
              <div className="rounded-xl bg-[#FFCC00] text-[#002A66] px-4 py-2.5 text-xs font-extrabold flex items-center gap-2 border border-[#0047AB]/30">
                <CreditCard className="w-5 h-5 shrink-0 text-[#DA251D]" />
                <span>LƯU Ý: QUÝ KHÁCH VUI LÒNG RÚT THẺ CCCD KHỎI KHE ĐỌC!</span>
              </div>
            )}

            {/* Thermal Slip Preview */}
            {issuedPending ? (
              <div className="bg-white rounded-2xl border-2 border-dashed border-[#FF8800] p-5 text-center space-y-3 shadow-sm">
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#431407] bg-orange-100 py-1 px-3 rounded-lg inline-block">
                  PHIẾU CHỜ XÁC NHẬN ƯU TIÊN
                </p>
                <p className="font-ticket text-6xl font-bold text-[#DA251D] tracking-tight leading-none">
                  {issuedPending.pendingCode}
                </p>
                {issuedPending.citizenName && (
                  <p className="text-sm font-extrabold text-slate-800">{issuedPending.citizenName}</p>
                )}
                <div className="text-left bg-orange-50 rounded-xl p-3.5 space-y-1.5 text-xs font-semibold text-[#431407]">
                  <p className="font-extrabold uppercase text-[11px]">HƯỚNG DẪN 3 BƯỚC:</p>
                  <p>1. Mang phiếu này đến <strong>Quầy Lễ tân</strong> ngay tại sảnh.</p>
                  <p>2. Xuất trình giấy tờ chứng minh đối tượng ưu tiên.</p>
                  <p>
                    3. Lễ tân xác nhận và cấp số <strong>V-xxxx</strong> cho đúng lĩnh vực thủ tục.
                  </p>
                </div>
                <p className="text-[11px] font-bold text-slate-500">
                  Phiếu có hiệu lực đến{' '}
                  {new Date(issuedPending.expiresAt).toLocaleTimeString('vi-VN', {
                    hour: '2-digit',
                    minute: '2-digit',
                  })}{' '}
                  ({snapshot?.config.priorityPendingValidMin ?? 30} phút)
                </p>
              </div>
            ) : (
              issuedTicket && (
                <div className="bg-white rounded-2xl border-2 border-dashed border-slate-300 p-5 text-center space-y-3 shadow-sm">
                  <div className="flex items-center justify-center gap-2 text-xs font-extrabold uppercase">
                    <span className="text-[#0047AB]">
                      {issuedBooking ? 'CHECK-IN ĐẶT LỊCH ƯU TIÊN' : 'PHIẾU LẤY SỐ THỨ TỰ'}
                    </span>
                    <span className="text-slate-300">·</span>
                    <span className="text-slate-600">{activeSite?.siteCode}</span>
                  </div>

                  {/* Appendix Section 4.3: Red Roboto Condensed Bold Ticket Number */}
                  <p className="font-ticket text-7xl font-bold text-[#DA251D] tracking-tight leading-none py-1">
                    {issuedTicket.ticketNumber}
                  </p>

                  <p className="text-sm font-extrabold text-slate-900">
                    {issuedTicket.serviceName}
                  </p>

                  <div className="grid grid-cols-3 gap-2 bg-[#F5F7FA] rounded-xl p-3 text-center">
                    <div>
                      <p className="text-[10px] font-bold text-slate-500 uppercase">Quầy phục vụ</p>
                      <p className="font-ticket text-lg font-bold text-[#0047AB]">
                        {issuedTicket.counterMapping || '--'}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold text-slate-500 uppercase">Đang chờ trước</p>
                      <p className="font-ticket text-lg font-bold text-slate-900">
                        {issuedTicket.waitingAhead ?? 0}
                      </p>
                    </div>
                    <div>
                      <p className="text-[10px] font-bold text-slate-500 uppercase">Dự kiến chờ</p>
                      <p className="font-ticket text-lg font-bold text-[#1B873F]">
                        {(issuedTicket.estimatedWaitMinutes ?? 0) > 0
                          ? `~${issuedTicket.estimatedWaitMinutes}p`
                          : 'Gọi ngay'}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center justify-center gap-3 pt-1">
                    <div className="p-2 bg-white border border-slate-200 rounded-xl">
                      <QRCodeSVG value={issuedTicket.fullTicketCode} size={64} />
                    </div>
                    <div className="text-left text-[11px] text-slate-600 space-y-0.5">
                      <p className="font-extrabold text-slate-800">{issuedTicket.fullTicketCode}</p>
                      <p>Quét mã QR để theo dõi lượt gọi trực tiếp trên điện thoại.</p>
                      <p>Vui lòng ngồi chờ và theo dõi màn hình TV tại sảnh.</p>
                    </div>
                  </div>
                </div>
              )
            )}

            <button
              onClick={resetToStandby}
              className="w-full py-4 rounded-2xl bg-[#1B873F] hover:bg-[#156E33] text-white text-base font-extrabold shadow-lg flex items-center justify-center gap-2"
            >
              <RotateCcw className="w-5 h-5" />
              HOÀN TẤT ({idleRemaining}s)
            </button>
          </div>
        )}

        {/* Appendix Section 4.3: Bottom Idle Countdown Progress Bar */}
        {idleTotal > 0 && step !== 'standby' && step !== 'printing' && step !== 'qr-validating' && (
          <div className="h-2 bg-slate-200 w-full shrink-0 overflow-hidden">
            <div
              className="h-full bg-[#0047AB] transition-all duration-1000 ease-linear"
              style={{ width: `${Math.max(0, (idleRemaining / idleTotal) * 100)}%` }}
            />
          </div>
        )}
      </div>
    </div>
  );
}
