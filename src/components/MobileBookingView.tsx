import React, { useEffect, useMemo, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  Clock,
  LocateFixed,
  MapPin,
  QrCode,
  Search,
  ShieldCheck,
  Smartphone,
  Sun,
  Ticket,
  UserCheck,
} from 'lucide-react';
import type { BookingDTO, ServiceDTO, SiteDTO, TicketDTO, TimeSlotDTO } from '../types/qms';

interface MobileBookingViewProps {
  sites: SiteDTO[];
  onSendQrToKiosk: (bookingCode: string, siteId: number) => void;
}

type MobileStep = 'sites' | 'services' | 'schedule' | 'eticket';

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function getTodayVN(): string {
  const vn = new Date(Date.now() + 7 * 3600 * 1000);
  return vn.toISOString().slice(0, 10);
}

export default function MobileBookingView({ sites, onSendQrToKiosk }: MobileBookingViewProps) {
  const [step, setStep] = useState<MobileStep>('sites');
  const [selectedSite, setSelectedSite] = useState<SiteDTO | null>(null);
  const [services, setServices] = useState<ServiceDTO[]>([]);
  const [loadingServices, setLoadingServices] = useState(false);
  const [serviceSearch, setServiceSearch] = useState('');
  const [selectedService, setSelectedService] = useState<ServiceDTO | null>(null);

  const [serviceDate, setServiceDate] = useState(getTodayVN());
  const [slots, setSlots] = useState<TimeSlotDTO[]>([]);
  const [selectedSlot, setSelectedSlot] = useState<string>('');
  const [citizenName, setCitizenName] = useState('');
  const [citizenPhone, setCitizenPhone] = useState('');
  const [citizenIdNumber, setCitizenIdNumber] = useState('');
  const [vneidFilled, setVneidFilled] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [createdBooking, setCreatedBooking] = useState<BookingDTO | null>(null);
  const [myBookings, setMyBookings] = useState<BookingDTO[]>([]);

  // GPS nearest site recommendation (SRS Section V.2)
  const [userCoords, setUserCoords] = useState<{ lat: number; lng: number; label: string } | null>({
    lat: 10.7785,
    lng: 106.7019,
    label: 'Quận 1, TP. Hồ Chí Minh',
  });

  // Live Ticket Lookup
  const [trackCode, setTrackCode] = useState('');
  const [trackedTicket, setTrackedTicket] = useState<TicketDTO | null>(null);
  const [trackError, setTrackError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/bookings')
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d.bookings)) setMyBookings(d.bookings);
      })
      .catch(() => undefined);
  }, [createdBooking]);

  useEffect(() => {
    if (!selectedSite) return;
    setLoadingServices(true);
    fetch(`/api/sites/${selectedSite.id}/services`)
      .then((r) => r.json())
      .then((d) => setServices(Array.isArray(d.services) ? d.services : []))
      .catch(() => setServices([]))
      .finally(() => setLoadingServices(false));
  }, [selectedSite]);

  useEffect(() => {
    if (!selectedSite || !selectedService || !serviceDate) return;
    fetch(
      `/api/bookings/slots?siteId=${selectedSite.id}&serviceId=${selectedService.id}&serviceDate=${encodeURIComponent(
        serviceDate,
      )}`,
    )
      .then((r) => r.json())
      .then((d) => {
        if (Array.isArray(d.slots)) {
          setSlots(d.slots);
          if (!selectedSlot && d.slots.length > 0) {
            const firstAvailable = d.slots.find((s: TimeSlotDTO) => !s.isFull);
            if (firstAvailable) setSelectedSlot(firstAvailable.slot);
          }
        }
      })
      .catch(() => setSlots([]));
  }, [selectedSite, selectedService, serviceDate]);

  const sortedSites = useMemo(() => {
    if (!userCoords) return sites.map((s) => ({ site: s, distanceKm: null as number | null }));
    return [...sites]
      .map((s) => ({
        site: s,
        distanceKm: Number(haversineKm(userCoords.lat, userCoords.lng, s.lat, s.lng).toFixed(1)),
      }))
      .sort((a, b) => (a.distanceKm ?? 999) - (b.distanceKm ?? 999));
  }, [sites, userCoords]);

  const filteredServices = useMemo(() => {
    const q = serviceSearch.trim().toLowerCase();
    if (!q) return services;
    return services.filter(
      (s) =>
        s.serviceName.toLowerCase().includes(q) ||
        s.categoryName.toLowerCase().includes(q) ||
        s.prefix.toLowerCase().includes(q),
    );
  }, [services, serviceSearch]);

  const handleRequestRealGps = () => {
    if (!navigator.geolocation) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setUserCoords({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          label: `GPS thực tế (${pos.coords.latitude.toFixed(3)}, ${pos.coords.longitude.toFixed(3)})`,
        });
      },
      () => {
        setUserCoords({ lat: 10.7785, lng: 106.7019, label: 'Quận 1, TP. Hồ Chí Minh (Mặc định)' });
      },
    );
  };

  const handleVneidAutoFill = () => {
    setCitizenName('Trần Hoàng Minh');
    setCitizenPhone('0918456789');
    setCitizenIdNumber('079093008812');
    setVneidFilled(true);
  };

  const handleConfirmBooking = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedSite || !selectedService || !selectedSlot) return;
    setSubmitting(true);
    setErrorMsg(null);
    try {
      const res = await fetch('/api/bookings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          siteId: selectedSite.id,
          serviceId: selectedService.id,
          serviceDate,
          timeSlot: selectedSlot,
          citizenName,
          citizenPhone,
          citizenIdNumber,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Đặt lịch thất bại.');
      setCreatedBooking(data.booking);
      setStep('eticket');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Lỗi đặt lịch.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLookupTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!trackCode.trim()) return;
    setTrackError(null);
    setTrackedTicket(null);
    try {
      const res = await fetch(`/api/tickets/lookup/${encodeURIComponent(trackCode.trim())}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không tìm thấy số phiếu.');
      setTrackedTicket(data.ticket);
    } catch (err) {
      setTrackError(err instanceof Error ? err.message : 'Không tìm thấy phiếu.');
    }
  };

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Ứng Dụng Công Dân — Đặt Lịch Hẹn Trực Tuyến &amp; Vé Điện Tử QR
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Đặt lịch từ xa tại 03 Trung tâm (TP.HCM · Bình Dương · Bà Rịa - Vũng Tàu) · Không giới hạn số phiếu/ngày · Tích hợp VNeID
          </p>
        </div>

        {/* GPS Location Simulator for Testing Nearest-Center Ranking */}
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-slate-500">Vị trí GPS:</span>
          <button
            onClick={() => setUserCoords({ lat: 10.7785, lng: 106.7019, label: 'Quận 1, TP.HCM' })}
            className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white hover:bg-slate-50"
          >
            TP.HCM
          </button>
          <button
            onClick={() => setUserCoords({ lat: 11.051, lng: 106.68, label: 'Thủ Dầu Một, Bình Dương' })}
            className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white hover:bg-slate-50"
          >
            Bình Dương
          </button>
          <button
            onClick={() => setUserCoords({ lat: 10.495, lng: 107.17, label: 'TP. Bà Rịa, BR-VT' })}
            className="px-2.5 py-1.5 text-xs font-semibold rounded-lg border border-slate-300 bg-white hover:bg-slate-50"
          >
            BR-VT
          </button>
          <button
            onClick={handleRequestRealGps}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-[#0047AB] text-white hover:bg-[#003580]"
          >
            <LocateFixed className="w-3.5 h-3.5" />
            Định vị thực
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* Left: Authentic Mobile / Zalo Mini App Phone Frame */}
        <div className="lg:col-span-5 flex justify-center">
          <div className="w-full max-w-[410px] min-h-[740px] bg-white rounded-[36px] border-[10px] border-slate-900 shadow-2xl overflow-hidden flex flex-col">
            {/* Mobile App Top Bar */}
            <div className="bg-[#0047AB] text-white px-5 pt-4 pb-4 flex items-center justify-between gap-3">
              {step !== 'sites' ? (
                <button
                  onClick={() => {
                    if (step === 'services') setStep('sites');
                    else if (step === 'schedule') setStep('services');
                    else if (step === 'eticket') setStep('sites');
                  }}
                  className="w-9 h-9 rounded-full bg-white/15 flex items-center justify-center hover:bg-white/25"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
              ) : (
                <div className="w-9 h-9 rounded-full bg-white/15 flex items-center justify-center">
                  <Smartphone className="w-5 h-5 text-[#FFCC00]" />
                </div>
              )}

              <div className="flex-1 text-center min-w-0">
                <div className="text-sm font-bold truncate">
                  {step === 'sites' && 'Dịch Vụ Công — Đặt Lịch'}
                  {step === 'services' && 'Chọn Thủ Tục Hành Chính'}
                  {step === 'schedule' && 'Chọn Ngày & Khung Giờ'}
                  {step === 'eticket' && 'Vé Điện Tử (E-Ticket QR)'}
                </div>
                {selectedSite && step !== 'sites' && (
                  <div className="text-[11px] text-white/80 truncate">{selectedSite.siteName}</div>
                )}
              </div>

              <div className="w-9 text-right text-xs font-mono font-bold text-[#FFCC00]">
                {step === 'sites' ? '1/4' : step === 'services' ? '2/4' : step === 'schedule' ? '3/4' : '4/4'}
              </div>
            </div>

            {/* STEP 1: HOME / SITE SELECTION + GPS */}
            {step === 'sites' && (
              <div className="flex-1 bg-[#F5F7FA] p-4 space-y-4 overflow-y-auto">
                <div className="bg-white rounded-2xl border border-slate-200 p-4">
                  <div className="flex items-center gap-2 text-xs font-semibold text-[#0047AB]">
                    <MapPin className="w-4 h-4" />
                    <span>Vị trí hiện tại: {userCoords?.label}</span>
                  </div>
                  <p className="text-xs text-slate-600 mt-1">
                    Hệ thống tự động đề xuất Trung tâm Hành chính công gần nhất lên đầu danh sách.
                  </p>
                </div>

                <div className="space-y-3">
                  {sortedSites.map(({ site, distanceKm }, idx) => (
                    <button
                      key={site.id}
                      onClick={() => {
                        setSelectedSite(site);
                        setSelectedService(null);
                        setServiceSearch('');
                        setStep('services');
                      }}
                      className={`w-full p-4 rounded-2xl border text-left transition-all active:scale-[0.98] ${
                        idx === 0
                          ? 'bg-white border-[#0047AB] shadow-sm'
                          : 'bg-white border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-xs font-bold text-[#0047AB]">
                          {site.siteCode}
                        </span>
                        <span className="text-xs font-semibold text-slate-600 tabular-nums">
                          {idx === 0 ? 'Gần bạn nhất · ' : ''}
                          {distanceKm !== null ? `${distanceKm} km` : ''}
                        </span>
                      </div>
                      <div className="text-base font-bold text-slate-900 mt-1.5 leading-snug">
                        {site.siteName}
                      </div>
                      <div className="text-xs text-slate-500 mt-1">{site.address}</div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* STEP 2: DYNAMIC SERVICE LIST + SEARCH */}
            {step === 'services' && (
              <div className="flex-1 bg-[#F5F7FA] p-4 flex flex-col gap-3 overflow-y-auto">
                <div className="relative">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    value={serviceSearch}
                    onChange={(e) => setServiceSearch(e.target.value)}
                    placeholder="Tìm tên thủ tục, sở ngành, mã đầu số..."
                    className="w-full h-11 pl-10 pr-4 rounded-xl bg-white border border-slate-200 text-sm focus:outline-none focus:border-[#0047AB]"
                  />
                </div>

                {loadingServices ? (
                  <div className="py-12 text-center text-sm text-slate-500">
                    Đang tải danh mục thủ tục theo khu vực...
                  </div>
                ) : (
                  <div className="space-y-2.5 flex-1">
                    {filteredServices.map((svc) => (
                      <button
                        key={svc.id}
                        onClick={() => {
                          setSelectedService(svc);
                          setSelectedSlot('');
                          setErrorMsg(null);
                          setStep('schedule');
                        }}
                        className="w-full p-3.5 rounded-2xl bg-white border border-slate-200 hover:border-[#0047AB] text-left flex items-center gap-3.5 transition-colors"
                      >
                        <div className="w-11 h-11 rounded-xl bg-[#0047AB]/10 text-[#0047AB] font-ticket text-xl font-bold flex items-center justify-center shrink-0">
                          {svc.prefix}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs text-slate-500 truncate">{svc.categoryName}</div>
                          <div className="text-sm font-bold text-slate-900 leading-snug">
                            {svc.serviceName}
                          </div>
                          <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                            Quầy {svc.counterMapping} · SLA {svc.estimatedMinutes} phút · Đang chờ {svc.waitingCount ?? 0}
                          </div>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            {/* STEP 3: DATE + TIME SLOTS + VNEID FORM */}
            {step === 'schedule' && selectedService && (
              <form
                onSubmit={handleConfirmBooking}
                className="flex-1 bg-[#F5F7FA] p-4 flex flex-col gap-3.5 overflow-y-auto"
              >
                <div className="bg-white rounded-2xl border border-slate-200 p-3.5">
                  <div className="text-xs text-slate-500">{selectedService.categoryName}</div>
                  <div className="text-sm font-bold text-slate-900 mt-0.5">
                    [{selectedService.prefix}] {selectedService.serviceName}
                  </div>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-2.5">
                  <label className="flex items-center gap-2 text-xs font-bold text-slate-700">
                    <Calendar className="w-4 h-4 text-[#0047AB]" />
                    Chọn ngày hẹn giao dịch
                  </label>
                  <input
                    type="date"
                    value={serviceDate}
                    min={getTodayVN()}
                    onChange={(e) => setServiceDate(e.target.value)}
                    className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:border-[#0047AB]"
                  />
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-2.5">
                  <div className="flex items-center gap-2 text-xs font-bold text-slate-700">
                    <Clock className="w-4 h-4 text-[#0047AB]" />
                    Chọn khung giờ (Sáng 07:30-11:30 · Chiều 13:30-16:30)
                  </div>
                  <div className="grid grid-cols-1 gap-2">
                    {slots.map((s) => {
                      const active = selectedSlot === s.slot;
                      return (
                        <button
                          key={s.slot}
                          type="button"
                          disabled={s.isFull}
                          onClick={() => setSelectedSlot(s.slot)}
                          className={`min-h-[44px] px-3.5 py-2 rounded-xl border text-left flex items-center justify-between text-xs font-semibold transition-colors ${
                            s.isFull
                              ? 'bg-slate-100 border-slate-200 text-slate-400 cursor-not-allowed'
                              : active
                              ? 'bg-[#0047AB] border-[#0047AB] text-white'
                              : 'bg-white border-slate-200 text-slate-800 hover:border-[#0047AB]'
                          }`}
                        >
                          <span>{s.slot}</span>
                          {s.isFull ? (
                            <span className="font-bold text-[#DA251D]">HẾT CHỖ</span>
                          ) : (
                            <span className="font-mono tabular-nums opacity-85">
                              {s.bookedCount}/{s.maxQuota}
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Citizen Info + VNeID SSO Auto-fill (SRS VII.4.2) */}
                <div className="bg-white rounded-2xl border border-slate-200 p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-slate-700">Thông tin công dân</span>
                    <button
                      type="button"
                      onClick={handleVneidAutoFill}
                      className="inline-flex items-center gap-1 text-xs font-bold text-[#DA251D] hover:underline"
                    >
                      <ShieldCheck className="w-3.5 h-3.5" />
                      {vneidFilled ? 'Đã điền từ VNeID' : 'Tự điền qua VNeID'}
                    </button>
                  </div>
                  <input
                    required
                    type="text"
                    value={citizenName}
                    onChange={(e) => setCitizenName(e.target.value)}
                    placeholder="Họ và tên công dân *"
                    className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-[#0047AB]"
                  />
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      required
                      type="tel"
                      value={citizenPhone}
                      onChange={(e) => setCitizenPhone(e.target.value)}
                      placeholder="Số điện thoại *"
                      className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:border-[#0047AB]"
                    />
                    <input
                      type="text"
                      value={citizenIdNumber}
                      onChange={(e) => setCitizenIdNumber(e.target.value)}
                      placeholder="Số CCCD"
                      className="w-full h-11 px-3 rounded-xl border border-slate-300 text-sm font-mono focus:outline-none focus:border-[#0047AB]"
                    />
                  </div>
                </div>

                {errorMsg && (
                  <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-[#DA251D]">
                    {errorMsg}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting || !selectedSlot}
                  className="w-full min-h-[52px] rounded-2xl bg-[#FF8800] hover:bg-[#e87c00] disabled:opacity-50 text-white font-extrabold text-sm shadow-md transition-colors"
                >
                  {submitting ? 'Đang tạo mã QR...' : 'XÁC NHẬN ĐẶT LỊCH & NHẬN MÃ QR'}
                </button>
              </form>
            )}

            {/* STEP 4: E-TICKET / HIGH-BRIGHTNESS QR CODE (SRS V.2 Figure 4) */}
            {step === 'eticket' && createdBooking && (
              <div className="flex-1 bg-white p-5 flex flex-col items-center justify-between text-center gap-4">
                <div className="w-full flex items-center justify-between text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-xl px-3.5 py-2">
                  <span className="inline-flex items-center gap-1.5 font-semibold">
                    <Sun className="w-4 h-4" />
                    Độ sáng màn hình tự động: 100%
                  </span>
                  <span className="font-mono font-bold">{createdBooking.siteCode}</span>
                </div>

                <div className="space-y-1">
                  <div className="inline-flex items-center gap-1.5 text-emerald-700 text-xs font-bold">
                    <CheckCircle2 className="w-4 h-4" />
                    ĐẶT LỊCH THÀNH CÔNG
                  </div>
                  <h3 className="text-base font-extrabold text-slate-900 leading-snug">
                    {createdBooking.siteName}
                  </h3>
                  <p className="text-sm font-semibold text-[#0047AB]">
                    {createdBooking.serviceName}
                  </p>
                  <p className="text-xs text-slate-600 tabular-nums">
                    Ngày {createdBooking.serviceDate} · {createdBooking.timeSlot}
                  </p>
                </div>

                <div className="p-4 rounded-2xl border-2 border-[#0047AB]/20 bg-white shadow-sm">
                  <QRCodeSVG value={createdBooking.qrPayload} size={196} level="H" />
                </div>

                <div className="space-y-1">
                  <div className="text-xs text-slate-500">Mã định danh Booking</div>
                  <div className="font-mono text-base font-bold text-slate-900">
                    {createdBooking.bookingCode}
                  </div>
                  <div className="text-xs text-slate-600">
                    Công dân: <span className="font-semibold">{createdBooking.citizenName}</span>
                  </div>
                </div>

                <div className="w-full space-y-2.5 pt-2">
                  <button
                    onClick={() =>
                      onSendQrToKiosk(createdBooking.bookingCode, createdBooking.siteId)
                    }
                    className="w-full min-h-[50px] rounded-xl bg-[#0047AB] hover:bg-[#003580] text-white font-bold text-sm flex items-center justify-center gap-2"
                  >
                    <QrCode className="w-4 h-4" />
                    Quét mã QR này tại Kiosk {createdBooking.siteCode}
                  </button>
                  <button
                    onClick={() => setStep('sites')}
                    className="w-full min-h-[44px] rounded-xl border border-slate-300 text-slate-700 font-semibold text-xs hover:bg-slate-50"
                  >
                    Đặt thêm lịch hẹn khác
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Right: E-Ticket Wallet + Live Queue Status Tracker */}
        <div className="lg:col-span-7 space-y-6">
          {/* Live Ticket Status Tracker */}
          <div className="bg-white rounded-2xl border border-slate-200 p-6">
            <div className="flex items-center gap-2.5 mb-3">
              <Ticket className="w-5 h-5 text-[#0047AB]" />
              <h2 className="text-base font-bold text-slate-900">
                Tra Cứu Trạng Thái Số Phiếu Trực Tuyến (Quét QR trên phiếu in)
              </h2>
            </div>

            <form onSubmit={handleLookupTicket} className="flex gap-2.5">
              <input
                type="text"
                value={trackCode}
                onChange={(e) => setTrackCode(e.target.value)}
                placeholder="Nhập mã phiếu (VD: HCM-A-0004 hoặc A-0004)"
                className="flex-1 h-11 px-3.5 rounded-xl border border-slate-300 font-mono text-sm focus:outline-none focus:border-[#0047AB]"
              />
              <button
                type="submit"
                className="px-5 h-11 rounded-xl bg-[#0047AB] hover:bg-[#003580] text-white text-sm font-bold whitespace-nowrap shrink-0"
              >
                Tra cứu
              </button>
            </form>

            {trackError && (
              <p className="mt-3 text-xs font-semibold text-[#DA251D]">{trackError}</p>
            )}

            {trackedTicket && (
              <div className="mt-4 p-4 rounded-xl bg-[#F5F7FA] border border-slate-200 flex flex-wrap items-center justify-between gap-4">
                <div>
                  <div className="text-xs text-slate-500">
                    {trackedTicket.siteName} · {trackedTicket.serviceName}
                  </div>
                  <div className="flex items-baseline gap-3 mt-1">
                    <span className="font-ticket text-4xl font-bold text-[#0047AB]">
                      {trackedTicket.ticketNumber}
                    </span>
                    <span className="text-sm font-bold text-slate-800">
                      {trackedTicket.status === 'WAITING' && 'Đang chờ gọi'}
                      {trackedTicket.status === 'SERVING' &&
                        `Đang phục vụ tại Quầy ${trackedTicket.currentCounterNumber}`}
                      {trackedTicket.status === 'COMPLETED' && 'Đã hoàn thành'}
                      {trackedTicket.status === 'PENDING_SKIP' && 'Chờ nhỡ (Vui lòng báo lễ tân)'}
                    </span>
                  </div>
                </div>
                {trackedTicket.status === 'WAITING' && (
                  <div className="text-right">
                    <div className="text-xs text-slate-500">Số người chờ trước bạn</div>
                    <div className="font-ticket text-3xl font-bold text-[#FF8800]">
                      {trackedTicket.waitingAhead ?? 0}
                    </div>
                    {(trackedTicket.waitingAhead ?? 0) <= 3 && (
                      <div className="text-xs font-bold text-[#DA251D] mt-0.5">
                        Sắp đến lượt! Vui lòng về sảnh chờ
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Saved / Recent Bookings across 3 sites */}
          <div className="bg-white rounded-2xl border border-slate-200 p-6">
            <div className="flex items-center justify-between gap-2 pb-4 border-b border-slate-100">
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  Danh Sách Vé Đặt Lịch Online Gần Đây (3 Trung tâm)
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Nhấn vào vé để xem mã QR hoặc gửi thẳng sang màn hình Kiosk để kiểm tra Check-in đa điểm
                </p>
              </div>
              <span className="text-xs font-mono font-semibold text-slate-600 tabular-nums">
                {myBookings.length} lịch hẹn
              </span>
            </div>

            <div className="divide-y divide-slate-100 mt-2 max-h-[420px] overflow-y-auto">
              {myBookings.map((bk) => (
                <div
                  key={bk.id}
                  className="py-3.5 flex flex-wrap items-center justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 text-xs text-slate-500">
                      <span className="font-mono font-bold text-[#0047AB]">{bk.bookingCode}</span>
                      <span>·</span>
                      <span className="font-semibold text-slate-700">{bk.siteCode}</span>
                      <span>·</span>
                      <span
                        className={
                          bk.status === 'BOOKED'
                            ? 'text-emerald-700 font-semibold'
                            : 'text-slate-500'
                        }
                      >
                        {bk.status === 'BOOKED' ? 'Chưa Check-in' : 'Đã Check-in'}
                      </span>
                    </div>
                    <div className="text-sm font-bold text-slate-900 mt-0.5">
                      {bk.citizenName} — {bk.serviceName}
                    </div>
                    <div className="text-xs text-slate-500 tabular-nums">
                      Ngày {bk.serviceDate} · {bk.timeSlot}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => {
                        setCreatedBooking(bk);
                        setStep('eticket');
                      }}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                    >
                      Xem QR
                    </button>
                    {bk.status === 'BOOKED' && (
                      <button
                        onClick={() => onSendQrToKiosk(bk.bookingCode, bk.siteId)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0047AB] text-white text-xs font-semibold hover:bg-[#003580]"
                      >
                        <UserCheck className="w-3.5 h-3.5" />
                        Check-in Kiosk
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
