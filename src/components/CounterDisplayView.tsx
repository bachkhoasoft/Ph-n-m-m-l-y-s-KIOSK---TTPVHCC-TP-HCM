import React, { useEffect, useMemo, useState } from 'react';
import { Clock, Maximize2, Minimize2, PauseCircle, Users } from 'lucide-react';
import type { SiteDTO, SiteSnapshotDTO } from '../types/qms';

interface CounterDisplayViewProps {
  sites: SiteDTO[];
  activeSiteId: number;
  onSelectSite: (siteId: number) => void;
  activeCounterId: number | null;
  onSelectCounter: (counterId: number) => void;
  snapshot: SiteSnapshotDTO | null;
}

export default function CounterDisplayView({
  sites,
  activeSiteId,
  onSelectSite,
  activeCounterId,
  onSelectCounter,
  snapshot,
}: CounterDisplayViewProps) {
  const [fullscreenMode, setFullscreenMode] = useState(false);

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
  const upcoming = counter?.upcomingTickets ?? [];
  const isPaused = counter?.status !== 'OPEN';

  return (
    <div
      className={
        fullscreenMode
          ? 'fixed inset-0 z-50 bg-slate-950 flex flex-col p-3'
          : 'max-w-6xl mx-auto px-4 sm:px-6 py-6 space-y-5'
      }
    >
      {!fullscreenMode && (
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h1 className="text-xl font-bold text-slate-900">
              Màn Hình Hiển Thị Tại Quầy (LCD 19–24 inch)
            </h1>
            <p className="text-sm text-slate-600 mt-0.5">
              Bố cục bất đối xứng: Định danh cán bộ · Số đang phục vụ nổi bật · Dải băng dự báo 3 số sắp gọi &amp; thời gian chờ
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
                  {s.siteCode} — {s.siteName}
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
                  Quầy {c.counterNumber} — {c.staffName}
                </option>
              ))}
            </select>

            <button
              onClick={() => setFullscreenMode(true)}
              className="inline-flex items-center gap-2 h-10 px-3.5 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 hover:bg-slate-50"
            >
              <Maximize2 className="w-4 h-4" />
              Toàn màn hình
            </button>
          </div>
        </div>
      )}

      {/* LCD Screen Frame */}
      <div
        className={`relative rounded-2xl border-[10px] border-slate-900 shadow-2xl overflow-hidden flex flex-col ${
          fullscreenMode ? 'flex-1' : 'aspect-[16/10] min-h-[540px]'
        } ${isPaused ? 'bg-slate-200' : 'bg-white'}`}
      >
        {fullscreenMode && (
          <button
            onClick={() => setFullscreenMode(false)}
            className="absolute top-3 right-3 z-40 p-2 rounded-full bg-black/50 text-white hover:bg-black/80"
          >
            <Minimize2 className="w-5 h-5" />
          </button>
        )}

        {/* PAUSED / CLOSED STATE (SRS V.4.2) */}
        {isPaused ? (
          <div className="flex-1 flex flex-col items-center justify-center p-10 text-center bg-slate-200 text-slate-700">
            <PauseCircle className="w-20 h-20 text-slate-500 mb-5" />
            <div className="font-ticket text-5xl font-bold text-slate-700">
              QUẦY SỐ {counter?.counterNumber}
            </div>
            <h2 className="mt-4 text-3xl sm:text-4xl font-extrabold tracking-wide text-slate-800">
              QUẦY TẠM NGƯNG PHỤC VỤ
            </h2>
            <p className="mt-3 text-base text-slate-600 max-w-md">
              Kính mong Quý công dân thông cảm và vui lòng theo dõi hướng dẫn sang các quầy khác đang hoạt động.
            </p>
          </div>
        ) : (
          <>
            {/* Top Civic Bar */}
            <div className="bg-[#0047AB] text-white px-7 py-4 flex items-center justify-between gap-4">
              <div>
                <div className="text-xs uppercase tracking-widest text-[#FFCC00] font-bold">
                  {snapshot?.site.siteName}
                </div>
                <div className="text-lg font-extrabold mt-0.5">{counter?.counterName}</div>
              </div>
              <div className="font-ticket text-4xl font-bold text-[#FFCC00]">
                QUẦY {counter?.counterNumber}
              </div>
            </div>

            {/* Asymmetric Main Body: Level 2 (Officer ID Left) + Level 1 (Giant Ticket Right) */}
            <div className="flex-1 grid grid-cols-12 min-h-0">
              {/* Level 2: Officer Info (5 cols) */}
              <div className="col-span-12 md:col-span-5 bg-[#F5F7FA] border-r border-slate-200 p-7 flex flex-col items-center justify-center text-center">
                <div className="w-40 h-40 rounded-2xl overflow-hidden border-4 border-white shadow-md bg-slate-200">
                  {counter?.staffAvatar ? (
                    <img
                      src={counter.staffAvatar}
                      alt={counter.staffName}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : null}
                </div>
                <div className="mt-5">
                  <div className="text-xs font-bold uppercase tracking-wider text-[#0047AB]">
                    Cán bộ tiếp nhận
                  </div>
                  <div className="text-xl font-extrabold text-slate-900 mt-1">
                    {counter?.staffName}
                  </div>
                  <div className="text-sm font-medium text-slate-600 mt-0.5">
                    {counter?.staffTitle}
                  </div>
                  <div className="text-xs text-slate-500 mt-2">
                    {counter?.departmentName}
                  </div>
                </div>
              </div>

              {/* Level 1: Dominant Current Ticket Number (7 cols) */}
              <div className="col-span-12 md:col-span-7 bg-white p-8 flex flex-col items-center justify-center text-center">
                <div className="text-sm font-extrabold uppercase tracking-widest text-slate-500">
                  SỐ ĐANG PHỤC VỤ
                </div>

                {currentTicket ? (
                  <div
                    key={currentTicket.id}
                    className="mt-4 w-full max-w-md rounded-3xl bg-[#DA251D] text-white py-10 px-6 shadow-xl animate-slide-up"
                  >
                    <div className="font-ticket text-8xl sm:text-9xl font-bold leading-none">
                      {currentTicket.ticketNumber}
                    </div>
                    <div className="mt-4 text-sm font-semibold text-white/95">
                      {currentTicket.serviceName}
                    </div>
                    {currentTicket.citizenName && (
                      <div className="mt-1 text-xs text-[#FFCC00] font-bold">
                        Kính mời Ông/Bà: {currentTicket.citizenName}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="mt-4 w-full max-w-md rounded-3xl bg-[#F5F7FA] border-2 border-dashed border-slate-300 py-12 px-6">
                    <div className="font-ticket text-6xl font-bold text-slate-300">SẴN SÀNG</div>
                    <div className="mt-3 text-sm font-semibold text-slate-600">
                      Quầy sẵn sàng tiếp nhận công dân tiếp theo
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Level 3: Bottom Forecast Strip (Dải băng dự báo - SRS Section V.4.2) */}
            <div className="bg-[#002868] text-white px-7 py-4 flex flex-wrap items-center justify-between gap-4 border-t border-white/10">
              {upcoming.length === 0 ? (
                <div className="w-full text-center text-sm font-semibold text-[#FFCC00]">
                  Hiện không có khách chờ, mời quý khách lấy số tại Kiosk sảnh chính
                </div>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-4">
                    <span className="text-xs font-extrabold uppercase tracking-wider text-[#FFCC00]">
                      SẮP GỌI:
                    </span>
                    <div className="flex items-center gap-3">
                      {upcoming.map((t) => (
                        <div
                          key={t.id}
                          className={`px-3.5 py-1.5 rounded-lg font-ticket text-2xl font-bold flex items-center gap-2 ${
                            t.priorityLevel >= 1
                              ? 'bg-[#FF8800] text-white'
                              : 'bg-white/15 text-white'
                          }`}
                        >
                          <span>{t.ticketNumber}</span>
                          {t.priorityLevel >= 1 && (
                            <span className="font-sans text-[10px] font-extrabold uppercase">
                              {t.priorityLevel === 2 ? 'LT' : 'ƯT'}
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="flex items-center gap-6 text-sm font-semibold tabular-nums">
                    <div className="flex items-center gap-2">
                      <Users className="w-4 h-4 text-[#FFCC00]" />
                      <span>Đang chờ: {counter?.waitingCount ?? 0}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <Clock className="w-4 h-4 text-[#FFCC00]" />
                      <span>Dự kiến: ~{counter?.estimatedWaitMinutes ?? 0} phút</span>
                    </div>
                  </div>
                </>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
