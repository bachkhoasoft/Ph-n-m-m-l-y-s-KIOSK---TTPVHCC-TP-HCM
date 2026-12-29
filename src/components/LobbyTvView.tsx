import React, { useEffect, useState } from 'react';
import {
  ArrowRight,
  Building2,
  Maximize2,
  Minimize2,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { announceTicketCall, formatAnnouncementVietnamese } from '../lib/tts';
import type { CallAnnouncementEvent, SiteDTO, SiteSnapshotDTO } from '../types/qms';

interface LobbyTvViewProps {
  sites: SiteDTO[];
  activeSiteId: number;
  onSelectSite: (siteId: number) => void;
  snapshot: SiteSnapshotDTO | null;
  latestCall: CallAnnouncementEvent | null;
}

const SKYLINE_IMG = '/src/assets/images/saigon_civic_skyline_1798529626757.jpg';

const CIVIC_SLIDES = [
  {
    title: 'Đặt lịch trực tuyến qua Mobile App & VNeID',
    subtitle:
      'Chủ động chọn ngày, khung giờ giao dịch tại TP.HCM, Bình Dương và Bà Rịa - Vũng Tàu. Quét mã QR tại Kiosk để nhận phiếu ưu tiên tức thì.',
    tag: 'CHUYỂN ĐỔI SỐ QUỐC GIA',
  },
  {
    title: 'Cơ chế Một cửa Liên thông — Chỉ lấy số 01 lần duy nhất',
    subtitle:
      'Hồ sơ cần luân chuyển nhiều quầy (Tiếp nhận → Thuế/Phí → Trả kết quả) sẽ được cán bộ chuyển trực tiếp lên đầu hàng đợi quầy tiếp theo.',
    tag: 'HÀNH CHÍNH PHỤC VỤ',
  },
  {
    title: 'Khảo sát sự hài lòng SIPAS ngay tại quầy',
    subtitle:
      'Ý kiến đánh giá của Quý công dân sau mỗi giao dịch là thước đo trực tiếp để nâng cao chất lượng phục vụ của cơ quan hành chính nhà nước.',
    tag: 'MINH BẠCH & HIỆN ĐẠI',
  },
];

export default function LobbyTvView({
  sites,
  activeSiteId,
  onSelectSite,
  snapshot,
  latestCall,
}: LobbyTvViewProps) {
  const [audioEnabled, setAudioEnabled] = useState(true);
  const [fullscreenMode, setFullscreenMode] = useState(false);
  const [overlayCall, setOverlayCall] = useState<CallAnnouncementEvent | null>(null);
  const [lastSpokenPhrase, setLastSpokenPhrase] = useState<string>('');
  const [slideIdx, setSlideIdx] = useState(0);
  const [clock, setClock] = useState(new Date());

  useEffect(() => {
    const t = setInterval(() => setClock(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const t = setInterval(() => {
      setSlideIdx((prev) => (prev + 1) % CIVIC_SLIDES.length);
    }, 8000);
    return () => clearInterval(t);
  }, []);

  // Trigger 10-second Red Overlay Popup + AI TTS when a ticket is called at this site (SRS IV.4 & V.4.1)
  useEffect(() => {
    if (!latestCall || latestCall.siteId !== activeSiteId) return;
    setOverlayCall(latestCall);
    const phrase = announceTicketCall(
      latestCall.ticketNumber,
      latestCall.counterNumber,
      audioEnabled,
    );
    setLastSpokenPhrase(phrase);

    const dismissTimer = setTimeout(() => {
      setOverlayCall(null);
    }, 10000);

    return () => clearTimeout(dismissTimer);
  }, [latestCall, activeSiteId, audioEnabled]);

  const activeSite = snapshot?.site ?? sites.find((s) => s.id === activeSiteId);
  const recentCalled = snapshot?.recentCalled ?? [];
  const slide = CIVIC_SLIDES[slideIdx];

  const handleTestVoice = () => {
    const sampleNum = recentCalled[0]?.ticketNumber ?? 'A-0005';
    const sampleCounter = recentCalled[0]?.counterNumber ?? '03';
    const phrase = announceTicketCall(sampleNum, sampleCounter, true);
    setLastSpokenPhrase(phrase);
    setOverlayCall({
      ticketId: 0,
      siteId: activeSiteId,
      siteCode: activeSite?.siteCode ?? 'HCM',
      ticketNumber: sampleNum,
      fullTicketCode: `${activeSite?.siteCode ?? 'HCM'}-${sampleNum}`,
      counterId: 0,
      counterNumber: sampleCounter,
      counterName: `Quầy ${sampleCounter}`,
      serviceName: recentCalled[0]?.serviceName ?? 'Đất đai - Cấp mới/Cấp đổi',
      isRecall: false,
      isReturn: false,
      timestamp: new Date().toISOString(),
    });
    setTimeout(() => setOverlayCall(null), 10000);
  };

  return (
    <div
      className={
        fullscreenMode
          ? 'fixed inset-0 z-50 bg-[#041430] flex flex-col'
          : 'max-w-[1440px] mx-auto px-4 sm:px-6 py-6 space-y-4'
      }
    >
      {/* Controls Strip (Hidden in Fullscreen TV Mode) */}
      {!fullscreenMode && (
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              Màn Hình Hiển Thị Trung Tâm Tại Sảnh (Smart TV 16:9 &amp; Loa AI TTS)
            </h1>
            <p className="text-sm text-slate-600 mt-0.5">
              Bố cục 60/40 đọc rõ từ 10–15m · Tự động bật Popup gọi số 10 giây + nhạc hiệu Ding-Dong + AI TTS lặp 2 lần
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
                  TV Sảnh {s.siteCode} — {s.siteName}
                </option>
              ))}
            </select>

            <button
              onClick={() => setAudioEnabled((v) => !v)}
              className={`inline-flex items-center gap-2 h-10 px-3.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 ${
                audioEnabled
                  ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                  : 'bg-slate-200 text-slate-700 hover:bg-slate-300'
              }`}
            >
              {audioEnabled ? <Volume2 className="w-4 h-4" /> : <VolumeX className="w-4 h-4" />}
              {audioEnabled ? 'Loa AI TTS: BẬT' : 'Loa AI TTS: TẮT'}
            </button>

            <button
              onClick={handleTestVoice}
              className="h-10 px-3.5 rounded-lg bg-[#FF8800] hover:bg-[#e57a00] text-white text-xs font-bold whitespace-nowrap shrink-0"
            >
              Phát thử gọi loa &amp; Popup
            </button>

            <button
              onClick={() => setFullscreenMode(true)}
              className="inline-flex items-center gap-2 h-10 px-3.5 rounded-lg border border-slate-300 bg-white text-slate-800 text-xs font-bold hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Maximize2 className="w-4 h-4" />
              Toàn màn hình TV
            </button>
          </div>
        </div>
      )}

      {/* 16:9 TV Display Canvas */}
      <div
        className={`relative bg-[#071A3C] text-white overflow-hidden flex flex-col ${
          fullscreenMode
            ? 'flex-1'
            : 'w-full aspect-video rounded-2xl border-[8px] border-slate-900 shadow-2xl min-h-[560px]'
        }`}
      >
        {fullscreenMode && (
          <button
            onClick={() => setFullscreenMode(false)}
            className="absolute top-3 right-3 z-50 p-2 rounded-full bg-black/50 text-white hover:bg-black/80"
            title="Thoát toàn màn hình"
          >
            <Minimize2 className="w-5 h-5" />
          </button>
        )}

        {/* TV Official Header Bar */}
        <div className="bg-[#0047AB] px-6 py-3.5 flex items-center justify-between gap-4 border-b border-white/15 shrink-0">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-xl bg-white/15 flex items-center justify-center shrink-0">
              <Building2 className="w-6 h-6 text-[#FFCC00]" />
            </div>
            <div className="min-w-0">
              <div className="text-[11px] font-bold tracking-widest uppercase text-[#FFCC00]">
                ỦY BAN NHÂN DÂN THÀNH PHỐ HỒ CHÍ MINH
              </div>
              <div className="text-lg font-extrabold truncate">
                {activeSite?.siteName || 'TRUNG TÂM PHỤC VỤ HÀNH CHÍNH CÔNG'}
              </div>
            </div>
          </div>

          <div className="text-right shrink-0 pr-8">
            <div className="font-ticket text-3xl font-bold leading-none">
              {clock.toLocaleTimeString('vi-VN', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
            </div>
            <div className="text-xs text-white/80 mt-0.5 capitalize">
              {clock.toLocaleDateString('vi-VN', {
                weekday: 'long',
                day: '2-digit',
                month: '2-digit',
                year: 'numeric',
              })}
            </div>
          </div>
        </div>

        {/* 60 / 40 Split Screen Body */}
        <div className="flex-1 grid grid-cols-12 min-h-0">
          {/* LEFT 60% (7 cols): Civic Broadcast Media Showcase */}
          <div
            className={`col-span-12 lg:col-span-7 relative overflow-hidden transition-opacity duration-300 ${
              overlayCall ? 'opacity-25' : 'opacity-100'
            }`}
          >
            <img
              src={SKYLINE_IMG}
              alt="Toàn cảnh Thành phố Hồ Chí Minh"
              referrerPolicy="no-referrer"
              className="absolute inset-0 w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#041430]/95 via-[#041430]/45 to-transparent" />

            <div className="relative z-10 h-full p-8 flex flex-col justify-end">
              <div className="text-xs font-bold tracking-widest uppercase text-[#FFCC00]">
                {slide.tag}
              </div>
              <h2 className="text-3xl font-extrabold leading-tight mt-2 max-w-2xl text-balance">
                {slide.title}
              </h2>
              <p className="text-sm text-white/85 mt-3 max-w-xl leading-relaxed">
                {slide.subtitle}
              </p>

              {/* Last TTS Phrase Preview */}
              {lastSpokenPhrase && (
                <div className="mt-5 inline-flex items-center gap-2.5 bg-black/45 backdrop-blur-sm border border-white/15 rounded-xl px-4 py-2.5 text-xs text-white/90 max-w-fit">
                  <Volume2 className="w-4 h-4 text-[#FFCC00] shrink-0" />
                  <span>Phát thanh gần nhất: &ldquo;{lastSpokenPhrase}&rdquo;</span>
                </div>
              )}
            </div>
          </div>

          {/* RIGHT 40% (5 cols): 2-Column Queue Table (SỐ PHIẾU | QUẦY SỐ) */}
          <div className="col-span-12 lg:col-span-5 bg-[#081F49] border-l border-white/15 flex flex-col min-h-0">
            <div className="grid grid-cols-12 bg-[#003580] px-5 py-3 text-xs font-extrabold uppercase tracking-wider text-[#FFCC00] border-b border-white/15">
              <div className="col-span-7">SỐ PHIẾU</div>
              <div className="col-span-5 text-right">QUẦY SỐ</div>
            </div>

            <div className="flex-1 divide-y divide-white/10 overflow-hidden">
              {recentCalled.length === 0 ? (
                <div className="h-full flex items-center justify-center p-8 text-center text-white/60 text-sm">
                  Chưa có lượt gọi số trong ngày hôm nay
                </div>
              ) : (
                recentCalled.slice(0, 6).map((item, idx) => {
                  const isNewest = idx === 0;
                  return (
                    <div
                      key={`${item.ticketId}-${item.callTime}`}
                      className={`grid grid-cols-12 items-center px-5 py-3.5 transition-colors ${
                        isNewest ? 'bg-[#DA251D]/25' : idx % 2 === 0 ? 'bg-white/[0.02]' : ''
                      }`}
                    >
                      <div className="col-span-7 min-w-0">
                        <div
                          className={`font-ticket font-bold leading-none ${
                            isNewest
                              ? 'text-5xl text-[#FFCC00]'
                              : 'text-4xl text-white'
                          }`}
                        >
                          {item.ticketNumber}
                        </div>
                        <div className="text-[11px] text-white/65 truncate mt-1">
                          {item.serviceName}
                        </div>
                      </div>
                      <div className="col-span-5 text-right">
                        <span
                          className={`font-ticket font-bold leading-none ${
                            isNewest
                              ? 'text-5xl text-[#FFCC00]'
                              : 'text-4xl text-sky-200'
                          }`}
                        >
                          {item.counterNumber}
                        </span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        </div>

        {/* Footer 10%: Marquee Ticker */}
        <div className="bg-[#002868] border-t border-white/15 py-2.5 overflow-hidden shrink-0">
          <div className="animate-marquee text-sm font-bold tracking-wide text-[#FFCC00]">
            {activeSite?.marqueeText ||
              'TRUNG TÂM PHỤC VỤ HÀNH CHÍNH CÔNG THÀNH PHỐ HỒ CHÍ MINH — KÍNH CHÀO QUÝ CÔNG DÂN'}
          </div>
        </div>

        {/* 10-SECOND CALLING OVERLAY POPUP (SRS V.4.1 Figure 7) */}
        {overlayCall && (
          <div className="absolute inset-0 z-40 bg-[#041028]/85 backdrop-blur-sm flex items-center justify-center p-6">
            <div className="w-full max-w-4xl bg-white rounded-3xl border-[6px] border-[#DA251D] shadow-2xl overflow-hidden animate-slide-up">
              <div className="bg-[#DA251D] text-white px-8 py-4 flex items-center justify-between">
                <span className="text-lg font-extrabold tracking-widest uppercase">
                  {overlayCall.isRecall
                    ? 'THÔNG BÁO GỌI LẠI SỐ THỨ TỰ'
                    : overlayCall.isReturn
                    ? 'MỜI CÔNG DÂN LIÊN THÔNG QUAY LẠI QUẦY'
                    : 'MỜI CÔNG DÂN ĐẾN QUẦY GIAO DỊCH'}
                </span>
                <span className="font-mono text-sm font-bold text-[#FFCC00]">
                  {overlayCall.siteCode}
                </span>
              </div>

              <div className="p-10 text-center bg-white">
                <div className="flex flex-col sm:flex-row items-center justify-center gap-8">
                  <div>
                    <div className="text-sm font-bold uppercase tracking-widest text-slate-500">
                      MỜI SỐ PHIẾU
                    </div>
                    <div className="font-ticket text-8xl sm:text-9xl font-bold text-[#DA251D] leading-none mt-2 animate-calling">
                      {overlayCall.ticketNumber}
                    </div>
                  </div>

                  <ArrowRight className="w-16 h-16 text-[#FF8800] shrink-0 hidden sm:block" />

                  <div>
                    <div className="text-sm font-bold uppercase tracking-widest text-slate-500">
                      ĐẾN QUẦY SỐ
                    </div>
                    <div className="font-ticket text-8xl sm:text-9xl font-bold text-[#0047AB] leading-none mt-2">
                      {overlayCall.counterNumber}
                    </div>
                  </div>
                </div>

                <div className="mt-8 pt-5 border-t border-slate-200 text-base font-bold text-slate-700">
                  {formatAnnouncementVietnamese(overlayCall.ticketNumber, overlayCall.counterNumber)}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
