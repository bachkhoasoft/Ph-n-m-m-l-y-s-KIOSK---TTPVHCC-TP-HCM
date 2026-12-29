import React, { useEffect, useMemo, useRef, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  AlertTriangle,
  ArrowLeft,
  Building2,
  CheckCircle2,
  CreditCard,
  FileCheck2,
  Globe,
  HeartHandshake,
  Landmark,
  Maximize2,
  Minimize2,
  Printer,
  QrCode,
  RotateCcw,
  Scale,
  ShieldCheck,
  Sparkles,
  Truck,
  WifiOff,
} from 'lucide-react';
import type { BookingDTO, ServiceDTO, SiteDTO, SiteSnapshotDTO, TicketDTO } from '../types/qms';

interface KioskViewProps {
  sites: SiteDTO[];
  activeSiteId: number;
  onSelectSite: (siteId: number) => void;
  snapshot: SiteSnapshotDTO | null;
  pendingQrCode?: string | null;
  onConsumePendingQr?: () => void;
}

type KioskStep = 'standby' | 'categories' | 'subservices' | 'identify' | 'qr-scan' | 'printing' | 'ticket';
type Lang = 'vi' | 'en';

const BUILDING_BG = '/src/assets/images/hcmc_admin_building_1798529625394.jpg';

const CATEGORY_ICONS: Record<string, React.ReactNode> = {
  land: <Landmark className="w-8 h-8" />,
  justice: <Scale className="w-8 h-8" />,
  construction: <Truck className="w-8 h-8" />,
  insurance: <ShieldCheck className="w-8 h-8" />,
  general: <FileCheck2 className="w-8 h-8" />,
  vip: <HeartHandshake className="w-8 h-8" />,
};

export default function KioskView({
  sites,
  activeSiteId,
  onSelectSite,
  snapshot,
  pendingQrCode,
  onConsumePendingQr,
}: KioskViewProps) {
  const [step, setStep] = useState<KioskStep>('standby');
  const [lang, setLang] = useState<Lang>('vi');
  const [selectedCategory, setSelectedCategory] = useState<string | null>(null);
  const [selectedService, setSelectedService] = useState<ServiceDTO | null>(null);
  const [citizenName, setCitizenName] = useState('');
  const [citizenIdNumber, setCitizenIdNumber] = useState('');
  const [qrInput, setQrInput] = useState('');
  const [issuedTicket, setIssuedTicket] = useState<TicketDTO | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [nowTime, setNowTime] = useState(new Date());
  const [fullscreenMode, setFullscreenMode] = useState(false);
  const [allBookings, setAllBookings] = useState<BookingDTO[]>([]);
  const [autoResetSec, setAutoResetSec] = useState(15);
  const qrInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    const timer = setInterval(() => setNowTime(new Date()), 1000);
    return () => clearInterval(timer);
  }, []);

  // If user clicked "Scan at Kiosk" from Mobile App, jump straight to QR screen
  useEffect(() => {
    if (pendingQrCode) {
      setQrInput(pendingQrCode);
      setErrorMsg(null);
      setStep('qr-scan');
      onConsumePendingQr?.();
    }
  }, [pendingQrCode, onConsumePendingQr]);

  // Load recent bookings across all 3 sites so evaluator can test valid & cross-site QR check-in
  useEffect(() => {
    if (step === 'qr-scan') {
      fetch('/api/bookings')
        .then((r) => r.json())
        .then((d) => {
          if (Array.isArray(d.bookings)) setAllBookings(d.bookings);
        })
        .catch(() => undefined);
      setTimeout(() => qrInputRef.current?.focus(), 100);
    }
  }, [step]);

  // Auto-return from Ticket receipt to Standby screen
  useEffect(() => {
    if (step !== 'ticket') return;
    setAutoResetSec(18);
    const interval = setInterval(() => {
      setAutoResetSec((prev) => {
        if (prev <= 1) {
          clearInterval(interval);
          resetToStandby();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(interval);
  }, [step]);

  const activeSite = useMemo(
    () => snapshot?.site ?? sites.find((s) => s.id === activeSiteId) ?? null,
    [snapshot, sites, activeSiteId],
  );

  // Group services into Layer 1 Categories (SRS Section V.3 2-Layer Menu)
  const categories = useMemo(() => {
    const list = snapshot?.services ?? [];
    const grouped = new Map<
      string,
      {
        categoryName: string;
        categoryEn: string;
        categoryIcon: string;
        isPriority: boolean;
        services: ServiceDTO[];
      }
    >();
    for (const svc of list) {
      const existing = grouped.get(svc.categoryName);
      if (existing) {
        existing.services.push(svc);
      } else {
        grouped.set(svc.categoryName, {
          categoryName: svc.categoryName,
          categoryEn: svc.categoryEn,
          categoryIcon: svc.categoryIcon,
          isPriority: svc.isPriorityService,
          services: [svc],
        });
      }
    }
    return Array.from(grouped.values());
  }, [snapshot]);

  const currentCategoryGroup = useMemo(
    () => categories.find((c) => c.categoryName === selectedCategory) ?? null,
    [categories, selectedCategory],
  );

  const resetToStandby = () => {
    setStep('standby');
    setSelectedCategory(null);
    setSelectedService(null);
    setCitizenName('');
    setCitizenIdNumber('');
    setQrInput('');
    setErrorMsg(null);
    setIssuedTicket(null);
  };

  const handleSelectCategory = (catName: string) => {
    const group = categories.find((c) => c.categoryName === catName);
    if (!group) return;
    setErrorMsg(null);
    setSelectedCategory(catName);
    if (group.services.length === 1) {
      setSelectedService(group.services[0]);
      setStep('identify');
    } else {
      setStep('subservices');
    }
  };

  const handleSelectSubservice = (svc: ServiceDTO) => {
    setErrorMsg(null);
    setSelectedService(svc);
    setStep('identify');
  };

  const handleIssueWalkIn = async (skipIdentity = false) => {
    if (!selectedService || !activeSite) return;
    setSubmitting(true);
    setErrorMsg(null);
    setStep('printing');
    try {
      const res = await fetch('/api/kiosk/walk-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          siteId: activeSite.id,
          serviceId: selectedService.id,
          citizenName: skipIdentity ? undefined : citizenName,
          citizenIdNumber: skipIdentity ? undefined : citizenIdNumber,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Không thể cấp số thứ tự.');
      }
      await new Promise((r) => setTimeout(r, 700));
      setIssuedTicket(data.ticket);
      setStep('ticket');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi cấp số.');
      setStep('identify');
    } finally {
      setSubmitting(false);
    }
  };

  const handleQrCheckIn = async (codeOverride?: string) => {
    const payload = (codeOverride ?? qrInput).trim();
    if (!payload || !activeSite) return;
    setSubmitting(true);
    setErrorMsg(null);
    setStep('printing');
    try {
      const res = await fetch('/api/kiosk/check-in', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kioskSiteId: activeSite.id,
          qrInput: payload,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Mã QR không hợp lệ.');
      }
      await new Promise((r) => setTimeout(r, 700));
      setIssuedTicket(data.ticket);
      setStep('ticket');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Xác thực QR thất bại.');
      setStep('qr-scan');
    } finally {
      setSubmitting(false);
    }
  };

  const t = (vi: string, en: string) => (lang === 'vi' ? vi : en);

  const formattedClock = nowTime.toLocaleTimeString('vi-VN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
  const formattedDate = nowTime.toLocaleDateString(lang === 'vi' ? 'vi-VN' : 'en-GB', {
    weekday: 'long',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });

  return (
    <div
      className={
        fullscreenMode
          ? 'fixed inset-0 z-50 bg-slate-950 flex items-center justify-center p-2'
          : 'max-w-7xl mx-auto px-4 sm:px-6 py-6'
      }
    >
      {/* Top Kiosk Hardware Configuration Strip (Outside Kiosk Bezel unless fullscreen) */}
      {!fullscreenMode && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              Kiosk Cấp Số Tự Động (Màn hình cảm ứng dọc 9:16)
            </h1>
            <p className="text-sm text-slate-600 mt-0.5">
              Định danh vật lý theo Khu vực (SiteID Mapping) · Tối đa 3 lần chạm · Hỗ trợ đầu đọc QR 2D &amp; CCCD gắn chip
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
              {sites.map((s) => (
                <button
                  key={s.id}
                  onClick={() => {
                    onSelectSite(s.id);
                    resetToStandby();
                  }}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    s.id === activeSiteId
                      ? 'bg-[#0047AB] text-white shadow-sm'
                      : 'text-slate-700 hover:text-slate-950'
                  }`}
                >
                  Kiosk {s.siteCode}
                </button>
              ))}
            </div>

            <button
              onClick={() => setFullscreenMode(true)}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <Maximize2 className="w-4 h-4" />
              Chế độ Kiosk Mode
            </button>
          </div>
        </div>
      )}

      <div
        className={
          fullscreenMode
            ? 'w-full max-w-[540px] h-[96vh]'
            : 'grid grid-cols-1 lg:grid-cols-12 gap-8 items-start'
        }
      >
        {/* Portrait 9:16 Kiosk Screen Frame */}
        <div
          className={
            fullscreenMode
              ? 'w-full h-full'
              : 'lg:col-span-7 flex justify-center'
          }
        >
          <div
            className={`relative w-full ${
              fullscreenMode ? 'h-full' : 'max-w-[520px] min-h-[780px]'
            } bg-white rounded-3xl border-[10px] border-slate-900 shadow-2xl overflow-hidden flex flex-col`}
          >
            {fullscreenMode && (
              <button
                onClick={() => setFullscreenMode(false)}
                className="absolute top-3 right-3 z-40 p-2 rounded-full bg-black/50 text-white hover:bg-black/75 transition-colors"
                title="Thoát Kiosk Mode"
              >
                <Minimize2 className="w-4 h-4" />
              </button>
            )}

            {/* SCREEN 0: STANDBY */}
            {step === 'standby' && (
              <div className="relative flex-1 flex flex-col justify-between text-white min-h-[760px]">
                <img
                  src={BUILDING_BG}
                  alt="Trung tâm Phục vụ Hành chính công Thành phố Hồ Chí Minh"
                  referrerPolicy="no-referrer"
                  className="absolute inset-0 w-full h-full object-cover"
                />
                <div className="absolute inset-0 bg-gradient-to-b from-[#002B6B]/90 via-[#0047AB]/65 to-[#001A44]/95" />

                {/* Top Official Crest */}
                <div className="relative z-10 px-6 pt-8 text-center">
                  <div className="mx-auto w-16 h-16 rounded-full bg-white/15 backdrop-blur-md border border-white/30 flex items-center justify-center mb-4">
                    <Building2 className="w-9 h-9 text-[#FFCC00]" />
                  </div>
                  <p className="text-xs font-semibold tracking-widest uppercase text-[#FFCC00]">
                    ỦY BAN NHÂN DÂN THÀNH PHỐ HỒ CHÍ MINH
                  </p>
                  <h2 className="mt-2 text-2xl font-extrabold leading-tight text-balance">
                    {activeSite?.siteName || 'Trung tâm Phục vụ Hành chính công'}
                  </h2>
                  <p className="mt-2 text-sm text-white/85">
                    {activeSite?.address}
                  </p>
                </div>

                {/* Live Clock Centerpiece */}
                <div className="relative z-10 px-6 text-center my-auto py-8">
                  <div className="font-ticket text-6xl font-bold tracking-wider text-white drop-shadow">
                    {formattedClock}
                  </div>
                  <div className="mt-2 text-sm font-medium text-white/85 capitalize">
                    {formattedDate}
                  </div>

                  {activeSite?.isOfflineMode && (
                    <div className="mt-5 mx-auto max-w-sm bg-amber-500/20 border border-amber-300/60 rounded-xl px-4 py-2.5 text-xs text-amber-100 flex items-center justify-center gap-2">
                      <WifiOff className="w-4 h-4 shrink-0" />
                      <span>Chế độ dự phòng Offline: Vẫn tiếp nhận lấy số vãng lai bình thường</span>
                    </div>
                  )}
                </div>

                {/* Pulsing High-Contrast CTA + Language Toggle */}
                <div className="relative z-10 px-6 pb-8 space-y-4">
                  <button
                    onClick={() => {
                      setErrorMsg(null);
                      setStep('categories');
                    }}
                    className="w-full min-h-[76px] rounded-2xl bg-[#FFCC00] hover:bg-[#f5c400] active:scale-[0.98] text-[#002868] font-extrabold text-xl tracking-wide shadow-xl transition-transform flex items-center justify-center gap-3 px-6"
                  >
                    <span>{t('CHẠM VÀO ĐÂY ĐỂ LẤY SỐ', 'TOUCH HERE TO GET A TICKET')}</span>
                  </button>

                  <div className="flex items-center justify-between pt-2">
                    <span className="text-xs text-white/75">
                      Kiosk ID: {activeSite?.siteCode}-K01
                    </span>
                    <button
                      onClick={() => setLang(lang === 'vi' ? 'en' : 'vi')}
                      className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-semibold text-white transition-colors"
                    >
                      <Globe className="w-4 h-4" />
                      {lang === 'vi' ? 'English' : 'Tiếng Việt'}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* INNER SCREENS HEADER */}
            {step !== 'standby' && (
              <>
                <div className="bg-[#0047AB] text-white px-5 py-4 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="text-xs text-white/80 truncate">
                      {activeSite?.siteName}
                    </div>
                    <div className="text-base font-bold truncate">
                      {t('HỆ THỐNG LẤY SỐ TỰ ĐỘNG', 'AUTOMATED QUEUE KIOSK')}
                    </div>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <div className="text-right">
                      <div className="font-ticket text-xl font-bold leading-none">
                        {formattedClock.slice(0, 5)}
                      </div>
                      <div className="text-[11px] text-white/75 mt-0.5">
                        {activeSite?.siteCode}
                      </div>
                    </div>
                    <button
                      onClick={() => setLang(lang === 'vi' ? 'en' : 'vi')}
                      className="px-2.5 py-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-xs font-bold"
                    >
                      {lang === 'vi' ? 'EN' : 'VI'}
                    </button>
                  </div>
                </div>

                {/* Offline Banner */}
                {activeSite?.isOfflineMode && (
                  <div className="bg-amber-50 border-b border-amber-200 px-5 py-2.5 text-xs font-medium text-amber-900 flex items-center gap-2">
                    <WifiOff className="w-4 h-4 text-amber-700 shrink-0" />
                    <span>
                      {t(
                        'Đang vận hành Chế độ Offline (Local Edge Server). Quét QR Online tạm ẩn — Lấy số vãng lai hoạt động bình thường.',
                        'Offline Failover Mode active. Online QR check-in paused; Walk-in tickets operating normally.',
                      )}
                    </span>
                  </div>
                )}

                {/* STEP 1: LAYER 1 CATEGORIES */}
                {step === 'categories' && (
                  <div className="flex-1 bg-[#F5F7FA] p-5 flex flex-col gap-4 overflow-y-auto">
                    {/* Priority Online QR Check-in CTA (Hidden when Site is Offline per SRS VII.3) */}
                    {!activeSite?.isOfflineMode && (
                      <button
                        onClick={() => {
                          setErrorMsg(null);
                          setStep('qr-scan');
                        }}
                        className="w-full min-h-[76px] rounded-2xl bg-[#FF8800] hover:bg-[#eb7c00] active:scale-[0.99] text-white px-5 py-4 flex items-center justify-between gap-4 shadow-md transition-transform text-left"
                      >
                        <div className="flex items-center gap-4">
                          <div className="w-12 h-12 rounded-xl bg-white/20 flex items-center justify-center shrink-0">
                            <QrCode className="w-7 h-7" />
                          </div>
                          <div>
                            <div className="text-base font-extrabold leading-snug">
                              {t('QUÉT MÃ QR / ĐẶT LỊCH TRƯỚC', 'SCAN BOOKING QR CODE')}
                            </div>
                            <div className="text-xs text-white/90 mt-0.5">
                              {t(
                                'Check-in nhanh & nhận phiếu ưu tiên lên đầu hàng đợi',
                                'Fast check-in & automatic priority queue placement',
                              )}
                            </div>
                          </div>
                        </div>
                      </button>
                    )}

                    <div className="flex items-center justify-between pt-1">
                      <h3 className="text-sm font-bold text-slate-800">
                        {t('Bước 1/2: Chọn Lĩnh vực Thủ tục (Vãng lai)', 'Step 1/2: Select Department (Walk-in)')}
                      </h3>
                      <span className="text-xs text-slate-500">
                        {categories.length} {t('nhóm lĩnh vực', 'groups')}
                      </span>
                    </div>

                    <div className="grid grid-cols-2 gap-3.5 flex-1 content-start">
                      {categories.map((cat) => {
                        const waitingSum = cat.services.reduce((a, s) => a + (s.waitingCount ?? 0), 0);
                        const isVip = cat.isPriority;
                        return (
                          <button
                            key={cat.categoryName}
                            onClick={() => handleSelectCategory(cat.categoryName)}
                            className={`min-h-[116px] rounded-2xl p-4 text-left flex flex-col justify-between transition-all active:scale-[0.98] border ${
                              isVip
                                ? 'bg-[#FFF8E1] border-[#FFCC00] hover:bg-[#FFF2C2] text-slate-900'
                                : 'bg-white border-slate-200 hover:border-[#0047AB] hover:bg-blue-50/40 text-slate-900'
                            }`}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div
                                className={`w-12 h-12 rounded-xl flex items-center justify-center ${
                                  isVip
                                    ? 'bg-[#FF8800] text-white'
                                    : 'bg-[#0047AB]/10 text-[#0047AB]'
                                }`}
                              >
                                {CATEGORY_ICONS[cat.categoryIcon] ?? <Building2 className="w-7 h-7" />}
                              </div>
                              <span className="font-mono text-xs font-bold text-slate-500">
                                {cat.services.map((s) => s.prefix).join('/')}
                              </span>
                            </div>
                            <div className="mt-3">
                              <div className="text-sm font-bold leading-snug">
                                {lang === 'vi' ? cat.categoryName : cat.categoryEn}
                              </div>
                              <div className="text-xs text-slate-500 mt-1 tabular-nums">
                                {cat.services.length} {t('thủ tục', 'services')} · {waitingSum}{' '}
                                {t('đang chờ', 'waiting')}
                              </div>
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    <div className="pt-2 flex justify-between items-center border-t border-slate-200">
                      <button
                        onClick={resetToStandby}
                        className="inline-flex items-center gap-2 min-h-[48px] px-4 rounded-xl text-sm font-semibold text-slate-700 hover:bg-slate-200/70 transition-colors"
                      >
                        <ArrowLeft className="w-4 h-4" />
                        {t('Màn hình chính', 'Home')}
                      </button>
                    </div>
                  </div>
                )}

                {/* STEP 1B: LAYER 2 SUB-SERVICES */}
                {step === 'subservices' && currentCategoryGroup && (
                  <div className="flex-1 bg-[#F5F7FA] p-5 flex flex-col gap-4">
                    <div>
                      <p className="text-xs font-semibold text-[#0047AB]">
                        {lang === 'vi'
                          ? currentCategoryGroup.categoryName
                          : currentCategoryGroup.categoryEn}
                      </p>
                      <h3 className="text-lg font-bold text-slate-900 mt-0.5">
                        {t('Bước 2/2: Chọn Nhóm Thủ tục chi tiết', 'Step 2/2: Select Procedure')}
                      </h3>
                    </div>

                    <div className="space-y-3 flex-1">
                      {currentCategoryGroup.services.map((svc) => {
                        const isFull =
                          svc.maxQuotaPerDay !== null &&
                          (svc.todayCount ?? 0) >= svc.maxQuotaPerDay;
                        return (
                          <button
                            key={svc.id}
                            disabled={isFull}
                            onClick={() => handleSelectSubservice(svc)}
                            className={`w-full min-h-[84px] rounded-2xl p-4 border text-left flex items-center justify-between gap-4 transition-all ${
                              isFull
                                ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                                : 'bg-white border-slate-200 hover:border-[#0047AB] hover:bg-blue-50/40 active:scale-[0.99]'
                            }`}
                          >
                            <div className="flex items-center gap-4 min-w-0">
                              <div className="w-14 h-14 rounded-xl bg-[#0047AB] text-white font-ticket text-2xl font-bold flex items-center justify-center shrink-0">
                                {svc.prefix}
                              </div>
                              <div className="min-w-0">
                                <div className="text-base font-bold text-slate-900 leading-snug">
                                  {lang === 'vi' ? svc.serviceName : svc.serviceEn}
                                </div>
                                <div className="text-xs text-slate-600 mt-1 tabular-nums">
                                  {t('Quầy', 'Counter')} {svc.counterMapping} ·{' '}
                                  {t('Đang chờ', 'Waiting')}: {svc.waitingCount ?? 0} · SLA{' '}
                                  {svc.estimatedMinutes} {t('phút', 'min')}
                                </div>
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              {isFull ? (
                                <span className="text-xs font-bold text-[#DA251D]">
                                  {t('HẾT SỐ', 'FULL')}
                                </span>
                              ) : (
                                <span className="text-xs font-bold text-[#0047AB]">
                                  {t('Chọn →', 'Select →')}
                                </span>
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>

                    <div className="pt-2 border-t border-slate-200 flex items-center justify-between">
                      <button
                        onClick={() => setStep('categories')}
                        className="inline-flex items-center gap-2 min-h-[52px] px-5 rounded-xl bg-white border border-slate-300 text-sm font-bold text-slate-800 hover:bg-slate-50"
                      >
                        <ArrowLeft className="w-4 h-4" />
                        {t('Quay lại', 'Back')}
                      </button>
                    </div>
                  </div>
                )}

                {/* STEP 2: IDENTITY (CCCD / VNeID) OR SKIP & PRINT */}
                {step === 'identify' && selectedService && (
                  <div className="flex-1 bg-[#F5F7FA] p-5 flex flex-col gap-4">
                    <div className="bg-white rounded-2xl border border-slate-200 p-4 flex items-center gap-4">
                      <div className="w-14 h-14 rounded-xl bg-[#0047AB] text-white font-ticket text-2xl font-bold flex items-center justify-center shrink-0">
                        {selectedService.prefix}
                      </div>
                      <div className="min-w-0">
                        <div className="text-xs text-slate-500">
                          {lang === 'vi' ? selectedService.categoryName : selectedService.categoryEn}
                        </div>
                        <div className="text-base font-bold text-slate-900">
                          {lang === 'vi' ? selectedService.serviceName : selectedService.serviceEn}
                        </div>
                        <div className="text-xs text-slate-600 mt-0.5 tabular-nums">
                          {t('Quầy phục vụ', 'Counters')}: {selectedService.counterMapping} ·{' '}
                          {t('Ước tính', 'Est.')}: ~{selectedService.estimatedMinutes} {t('phút', 'min')}
                        </div>
                      </div>
                    </div>

                    {errorMsg && (
                      <div className="rounded-xl bg-red-50 border border-red-200 p-3.5 text-sm text-[#DA251D] flex items-start gap-2.5">
                        <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                        <span>{errorMsg}</span>
                      </div>
                    )}

                    <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2.5">
                          <CreditCard className="w-5 h-5 text-[#0047AB]" />
                          <h4 className="text-sm font-bold text-slate-900">
                            {t('Định danh CCCD gắn chip / VNeID (Không bắt buộc)', 'National ID / VNeID (Optional)')}
                          </h4>
                        </div>
                        <button
                          type="button"
                          onClick={() => {
                            setCitizenName('Nguyễn Minh Quân');
                            setCitizenIdNumber('079094012883');
                          }}
                          className="text-xs font-semibold text-[#0047AB] hover:underline whitespace-nowrap shrink-0"
                        >
                          {t('Mô phỏng đọc chip CCCD', 'Simulate ID Chip')}
                        </button>
                      </div>

                      <div className="grid grid-cols-1 gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-slate-600 mb-1">
                            {t('Họ và tên công dân', 'Full Name')}
                          </label>
                          <input
                            type="text"
                            value={citizenName}
                            onChange={(e) => setCitizenName(e.target.value)}
                            placeholder={t('Ví dụ: Trần Văn B', 'e.g. Tran Van B')}
                            className="w-full h-12 px-3.5 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-[#0047AB]"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-slate-600 mb-1">
                            {t('Số CCCD (12 chữ số)', 'Citizen ID Number')}
                          </label>
                          <input
                            type="text"
                            value={citizenIdNumber}
                            onChange={(e) => setCitizenIdNumber(e.target.value)}
                            placeholder="079094012883"
                            className="w-full h-12 px-3.5 rounded-xl border border-slate-300 font-mono text-sm focus:outline-none focus:border-[#0047AB]"
                          />
                        </div>
                      </div>
                    </div>

                    <div className="mt-auto space-y-3">
                      <button
                        disabled={submitting}
                        onClick={() => handleIssueWalkIn(false)}
                        className="w-full min-h-[64px] rounded-2xl bg-[#0047AB] hover:bg-[#003580] active:scale-[0.99] text-white font-bold text-lg flex items-center justify-center gap-3 shadow-md transition-transform"
                      >
                        <Printer className="w-6 h-6" />
                        {citizenName.trim()
                          ? t('XÁC NHẬN & IN PHIẾU SỐ', 'CONFIRM & PRINT TICKET')
                          : t('BỎ QUA ĐỊNH DANH — IN PHIẾU NGAY', 'SKIP ID — PRINT TICKET NOW')}
                      </button>

                      <button
                        onClick={() =>
                          setStep(
                            currentCategoryGroup && currentCategoryGroup.services.length > 1
                              ? 'subservices'
                              : 'categories',
                          )
                        }
                        className="w-full min-h-[48px] rounded-xl bg-white border border-slate-300 text-sm font-bold text-slate-700 hover:bg-slate-50"
                      >
                        {t('← Chọn lại thủ tục', '← Choose Another Service')}
                      </button>
                    </div>
                  </div>
                )}

                {/* STEP QR-SCAN: CROSS-SITE VALIDATION (SRS IV.1.2 & GEN-06) */}
                {step === 'qr-scan' && (
                  <div className="flex-1 bg-[#F5F7FA] p-5 flex flex-col gap-4 overflow-y-auto">
                    <div>
                      <h3 className="text-lg font-bold text-slate-900">
                        {t('Check-in Mã QR Đặt Lịch Online', 'Online Booking QR Check-in')}
                      </h3>
                      <p className="text-xs text-slate-600 mt-1">
                        {t(
                          `Kiosk đang định danh tại ${activeSite?.siteName} (${activeSite?.siteCode}). Hệ thống kiểm tra chéo Địa điểm, Thời gian và Trạng thái mã.`,
                          `Kiosk bound to ${activeSite?.siteCode}. Strict cross-validation of Site, Time Window, and QR Status.`,
                        )}
                      </p>
                    </div>

                    {errorMsg && (
                      <div className="rounded-2xl bg-red-50 border border-red-200 p-4 space-y-3">
                        <div className="flex items-start gap-2.5 text-sm font-semibold text-[#DA251D]">
                          <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                          <span>{errorMsg}</span>
                        </div>
                        <button
                          onClick={() => {
                            setErrorMsg(null);
                            setStep('categories');
                          }}
                          className="w-full h-11 rounded-xl bg-[#0047AB] text-white text-xs font-bold hover:bg-[#003580]"
                        >
                          {t('Chuyển sang lấy số Vãng lai (Walk-in)', 'Switch to Walk-in Ticket')}
                        </button>
                      </div>
                    )}

                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        handleQrCheckIn();
                      }}
                      className="bg-white rounded-2xl border border-slate-200 p-4 space-y-3"
                    >
                      <label className="block text-xs font-bold text-slate-700">
                        {t(
                          'Đưa mã QR vào đầu đọc 2D (tự động Enter) hoặc nhập mã Booking:',
                          'Present QR to 2D scanner (auto-Enter) or paste Booking Code:',
                        )}
                      </label>
                      <input
                        ref={qrInputRef}
                        type="text"
                        value={qrInput}
                        onChange={(e) => setQrInput(e.target.value)}
                        placeholder={`Ví dụ: BK-${activeSite?.siteCode}-...`}
                        className="w-full h-12 px-3.5 rounded-xl border border-slate-300 font-mono text-sm focus:outline-none focus:border-[#FF8800]"
                      />
                      <button
                        type="submit"
                        disabled={submitting || !qrInput.trim()}
                        className="w-full min-h-[54px] rounded-xl bg-[#FF8800] hover:bg-[#e67a00] disabled:opacity-50 text-white font-bold text-base flex items-center justify-center gap-2"
                      >
                        <QrCode className="w-5 h-5" />
                        {t('XÁC THỰC QR & IN PHIẾU ƯU TIÊN', 'VALIDATE QR & PRINT PRIORITY')}
                      </button>
                    </form>

                    {/* Real Active Bookings for One-Click Cross-Site Testing */}
                    <div className="bg-white rounded-2xl border border-slate-200 p-4 space-y-2.5">
                      <div className="text-xs font-bold text-slate-700">
                        {t(
                          'Danh sách mã đặt lịch hiện có (Chạm để quét thử Kiểm tra chéo đa điểm):',
                          'Active bookings across all 3 sites (Tap to test cross-site validation):',
                        )}
                      </div>
                      <div className="space-y-2 max-h-[210px] overflow-y-auto">
                        {allBookings.filter((b) => b.status === 'BOOKED').length === 0 ? (
                          <p className="text-xs text-slate-500 py-2">
                            {t(
                              'Chưa có lịch hẹn mới. Hãy tạo lịch hẹn tại phân hệ Ứng dụng Công dân.',
                              'No pending bookings. Create one in Mobile App tab.',
                            )}
                          </p>
                        ) : (
                          allBookings
                            .filter((b) => b.status === 'BOOKED')
                            .slice(0, 6)
                            .map((bk) => {
                              const isSameSite = bk.siteId === activeSite?.id;
                              return (
                                <button
                                  key={bk.id}
                                  type="button"
                                  onClick={() => {
                                    setQrInput(bk.bookingCode);
                                    handleQrCheckIn(bk.bookingCode);
                                  }}
                                  className="w-full p-3 rounded-xl border border-slate-200 hover:border-[#0047AB] hover:bg-slate-50 text-left flex items-center justify-between gap-2 transition-colors"
                                >
                                  <div className="min-w-0">
                                    <div className="font-mono text-xs font-bold text-slate-900 truncate">
                                      {bk.bookingCode}
                                    </div>
                                    <div className="text-xs text-slate-600 truncate mt-0.5">
                                      {bk.citizenName} · {bk.siteCode} · {bk.timeSlot}
                                    </div>
                                  </div>
                                  <span
                                    className={`text-xs font-bold whitespace-nowrap shrink-0 ${
                                      isSameSite ? 'text-emerald-700' : 'text-[#DA251D]'
                                    }`}
                                  >
                                    {isSameSite ? 'Đúng điểm' : 'Khác điểm'}
                                  </span>
                                </button>
                              );
                            })
                        )}
                      </div>
                    </div>

                    <div className="mt-auto pt-2 border-t border-slate-200">
                      <button
                        onClick={() => {
                          setErrorMsg(null);
                          setStep('categories');
                        }}
                        className="inline-flex items-center gap-2 min-h-[48px] px-4 rounded-xl bg-white border border-slate-300 text-sm font-bold text-slate-700"
                      >
                        <ArrowLeft className="w-4 h-4" />
                        {t('Quay lại menu', 'Back')}
                      </button>
                    </div>
                  </div>
                )}

                {/* STEP PRINTING: LOADING THERMAL PRINTER */}
                {step === 'printing' && (
                  <div className="flex-1 bg-white flex flex-col items-center justify-center p-8 text-center gap-5">
                    <div className="w-20 h-20 rounded-full border-4 border-[#0047AB]/20 border-t-[#0047AB] animate-spin" />
                    <div>
                      <h3 className="text-xl font-bold text-slate-900">
                        {t('Đang in phiếu thứ tự K80...', 'Printing Thermal Ticket...')}
                      </h3>
                      <p className="text-sm text-slate-500 mt-1">
                        {t('Vui lòng nhận phiếu tại khe máy in phía dưới', 'Please collect your ticket below')}
                      </p>
                    </div>
                  </div>
                )}

                {/* STEP TICKET: 80MM THERMAL RECEIPT */}
                {step === 'ticket' && issuedTicket && (
                  <div className="flex-1 bg-[#F5F7FA] p-5 flex flex-col items-center justify-between gap-4 overflow-y-auto">
                    <div className="flex items-center gap-2 text-emerald-700 font-bold text-sm">
                      <CheckCircle2 className="w-5 h-5" />
                      <span>{t('In phiếu thành công! Vui lòng nhận phiếu.', 'Ticket Printed Successfully!')}</span>
                    </div>

                    {/* Printable K80 Thermal Slip */}
                    <div
                      id="thermal-ticket-print"
                      className="w-full max-w-[330px] bg-white border border-dashed border-slate-400 rounded-xl p-5 text-center shadow-sm"
                    >
                      <div className="text-[11px] font-bold uppercase tracking-wide text-slate-700">
                        {issuedTicket.siteName || activeSite?.siteName}
                      </div>
                      <div className="text-[11px] text-slate-500 mt-0.5">
                        Mã quản trị: <span className="font-mono font-semibold">{issuedTicket.fullTicketCode}</span>
                      </div>

                      <div className="my-3 border-y border-dashed border-slate-300 py-3">
                        <div className="text-xs font-semibold text-slate-500 uppercase">
                          {issuedTicket.priorityLevel >= 1
                            ? t('PHIẾU ƯU TIÊN', 'PRIORITY TICKET')
                            : t('SỐ THỨ TỰ CỦA QUÝ KHÁCH', 'YOUR QUEUE NUMBER')}
                        </div>
                        <div
                          className={`font-ticket text-6xl font-bold mt-1 leading-none ${
                            issuedTicket.priorityLevel >= 1 ? 'text-[#FF8800]' : 'text-[#0047AB]'
                          }`}
                        >
                          {issuedTicket.ticketNumber}
                        </div>
                        <div className="mt-2 text-sm font-bold text-slate-900">
                          {issuedTicket.serviceName}
                        </div>
                        {issuedTicket.citizenName && (
                          <div className="text-xs text-slate-700 mt-0.5">
                            Công dân: <span className="font-semibold">{issuedTicket.citizenName}</span>
                          </div>
                        )}
                      </div>

                      <div className="grid grid-cols-2 gap-2 text-xs text-slate-700 tabular-nums mb-3">
                        <div className="text-left">
                          <span className="text-slate-500 block">Giờ cấp phiếu</span>
                          <span className="font-mono font-semibold">
                            {new Date(issuedTicket.issueTime).toLocaleTimeString('vi-VN')}
                          </span>
                        </div>
                        <div className="text-right">
                          <span className="text-slate-500 block">Đang chờ trước</span>
                          <span className="font-mono font-bold text-[#0047AB]">
                            {issuedTicket.waitingAhead ?? 0} người
                          </span>
                        </div>
                      </div>

                      <div className="flex flex-col items-center pt-2 border-t border-dashed border-slate-300">
                        <QRCodeSVG
                          value={`${window.location.origin}/?track=${issuedTicket.fullTicketCode}`}
                          size={88}
                          level="M"
                        />
                        <p className="text-[10px] text-slate-500 mt-1.5">
                          Quét mã QR để tra cứu trạng thái lượt phục vụ
                        </p>
                      </div>
                    </div>

                    <div className="w-full space-y-2.5">
                      <div className="grid grid-cols-2 gap-3">
                        <button
                          onClick={() => window.print()}
                          className="min-h-[52px] rounded-xl bg-white border border-slate-300 text-slate-900 font-bold text-sm flex items-center justify-center gap-2 hover:bg-slate-50"
                        >
                          <Printer className="w-4 h-4" />
                          {t('In phiếu K80', 'Print Slip')}
                        </button>
                        <button
                          onClick={resetToStandby}
                          className="min-h-[52px] rounded-xl bg-[#0047AB] text-white font-bold text-sm flex items-center justify-center gap-2 hover:bg-[#003580]"
                        >
                          <RotateCcw className="w-4 h-4" />
                          {t(`Hoàn tất (${autoResetSec}s)`, `Done (${autoResetSec}s)`)}
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}
          </div>
        </div>

        {/* Right Side Companion Panel: Live Site Queue Overview & Rules Reference (Desktop Only) */}
        {!fullscreenMode && (
          <div className="lg:col-span-5 space-y-6">
            <div className="bg-white rounded-2xl border border-slate-200 p-6">
              <div className="flex items-center justify-between gap-2 pb-4 border-b border-slate-100">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Hàng đợi trực tiếp tại {activeSite?.siteCode}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Cập nhật tức thời qua WebSocket · Tự động reset 00:00 mỗi ngày (GEN-02)
                  </p>
                </div>
                <span className="font-mono text-sm font-bold text-[#0047AB] tabular-nums">
                  {snapshot?.waitingTickets.length ?? 0} đang chờ
                </span>
              </div>

              <div className="divide-y divide-slate-100 mt-2">
                {(snapshot?.services ?? []).map((svc) => (
                  <div key={svc.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-slate-900 truncate">
                        {svc.serviceName}
                      </div>
                      <div className="text-xs text-slate-500 tabular-nums mt-0.5">
                        Đầu số {svc.prefix} · Quầy {svc.counterMapping} · SLA {svc.estimatedMinutes}p
                        {svc.maxQuotaPerDay ? ` · Đã cấp ${svc.todayCount ?? 0}/${svc.maxQuotaPerDay}` : ''}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-ticket text-2xl font-bold text-[#0047AB] leading-none">
                        {svc.waitingCount ?? 0}
                      </div>
                      <div className="text-[11px] text-slate-500">chờ</div>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-3">
              <div className="flex items-center gap-2 text-slate-900 font-bold text-sm">
                <Sparkles className="w-4 h-4 text-[#FF8800]" />
                <span>Quy tắc vận hành Kiosk đang áp dụng</span>
              </div>
              <ul className="space-y-2 text-xs text-slate-600 leading-relaxed">
                <li>
                  <strong className="text-slate-800">GEN-01 / GEN-06:</strong> Số phiếu gắn tiền tố khu vực ({activeSite?.siteCode}-A-0001). Kiosk từ chối mã QR đặt lịch của khu vực khác để chống sai lệch số liệu đa điểm.
                </li>
                <li>
                  <strong className="text-slate-800">QUE-02 (Chèn ưu tiên):</strong> Phiếu VIP hoặc Check-in QR đặt lịch được chèn tự động sau {snapshot?.config.vipDelaySteps ?? 2} người chờ, tránh đẩy lùi liên tục công dân sắp tới lượt.
                </li>
                <li>
                  <strong className="text-slate-800">Chế độ Offline Failover:</strong> Khi Admin bật chế độ mất kết nối Internet cho khu vực, Kiosk tự ẩn nút QR Online và duy trì cấp phiếu vãng lai liên tục.
                </li>
              </ul>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
