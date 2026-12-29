import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowRightLeft,
  CheckCircle2,
  Clock,
  PauseCircle,
  PlayCircle,
  Radio,
  RotateCcw,
  SkipForward,
  Undo2,
  UserCheck,
  Volume2,
  X,
} from 'lucide-react';
import type { SiteDTO, SiteSnapshotDTO } from '../types/qms';

interface StaffConsoleViewProps {
  sites: SiteDTO[];
  activeSiteId: number;
  onSelectSite: (siteId: number) => void;
  activeCounterId: number | null;
  onSelectCounter: (counterId: number) => void;
  snapshot: SiteSnapshotDTO | null;
  onRefresh: () => void;
}

export default function StaffConsoleView({
  sites,
  activeSiteId,
  onSelectSite,
  activeCounterId,
  onSelectCounter,
  snapshot,
  onRefresh,
}: StaffConsoleViewProps) {
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedbackBanner, setFeedbackBanner] = useState<{ type: 'ok' | 'err'; text: string } | null>(
    null,
  );
  const [egovEvent, setEgovEvent] = useState<string | null>(null);
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [transferTargetId, setTransferTargetId] = useState<number | null>(null);
  const [transferNote, setTransferNote] = useState('');
  const [nowMs, setNowMs] = useState(Date.now());

  useEffect(() => {
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const counters = snapshot?.counters ?? [];
  const activeCounter = useMemo(
    () => counters.find((c) => c.id === activeCounterId) ?? counters[0] ?? null,
    [counters, activeCounterId],
  );

  useEffect(() => {
    if (!activeCounterId && counters.length > 0) {
      onSelectCounter(counters[0].id);
    }
  }, [activeCounterId, counters, onSelectCounter]);

  const currentTicket = activeCounter?.currentTicket ?? null;
  const recentTransfer = activeCounter
    ? snapshot?.recentTransfersByCounter?.[activeCounter.id] ?? null
    : null;

  const undoSecondsLeft = useMemo(() => {
    if (!recentTransfer) return 0;
    const elapsed = (nowMs - new Date(recentTransfer.transferredAt).getTime()) / 1000;
    return Math.max(0, Math.ceil(10 - elapsed));
  }, [recentTransfer, nowMs]);

  const slaElapsedSec = useMemo(() => {
    if (!currentTicket?.startTime) return 0;
    return Math.max(0, Math.floor((nowMs - new Date(currentTicket.startTime).getTime()) / 1000));
  }, [currentTicket, nowMs]);

  const slaLimitSec = (currentTicket?.estimatedMinutes ?? 15) * 60;
  const isOverSla = currentTicket && slaElapsedSec > slaLimitSec;

  const formatTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  const runAction = async (
    actionKey: string,
    url: string,
    method: 'POST' | 'PATCH' = 'POST',
    body?: Record<string, unknown>,
    onSuccess?: (data: Record<string, unknown>) => void,
  ) => {
    setBusyAction(actionKey);
    setFeedbackBanner(null);
    try {
      const res = await fetch(url, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Thao tác thất bại.');
      onSuccess?.(data);
      onRefresh();
    } catch (err) {
      setFeedbackBanner({
        type: 'err',
        text: err instanceof Error ? err.message : 'Lỗi kết nối máy chủ.',
      });
    } finally {
      setBusyAction(null);
    }
  };

  const handleCallNext = () => {
    if (!activeCounter) return;
    runAction('call', `/api/counters/${activeCounter.id}/call-next`, 'POST', undefined, (data) => {
      const ann = data.announcement as { ticketNumber?: string; counterNumber?: string } | undefined;
      setFeedbackBanner({
        type: 'ok',
        text: `Đã gọi số ${ann?.ticketNumber ?? ''} đến Quầy ${ann?.counterNumber ?? activeCounter.counterNumber} (đã phát loa AI TTS & TV sảnh).`,
      });
      setEgovEvent(
        `Đã gửi sự kiện REST API sang Phần mềm Một cửa điện tử: Mở sẵn form tiếp nhận hồ sơ cho số ${ann?.ticketNumber ?? ''}.`,
      );
    });
  };

  const handleRecall = () => {
    if (!activeCounter) return;
    runAction('recall', `/api/counters/${activeCounter.id}/recall`, 'POST', undefined, (data) => {
      setFeedbackBanner({
        type: 'ok',
        text: `Đã gọi lại lần ${data.recallCount}/${snapshot?.config.maxSkippedTimes ?? 3} trên loa và TV.`,
      });
    });
  };

  const handleComplete = () => {
    if (!activeCounter) return;
    runAction('complete', `/api/counters/${activeCounter.id}/complete`, 'POST', undefined, () => {
      setFeedbackBanner({
        type: 'ok',
        text: 'Đã hoàn thành giao dịch. Màn hình Tablet Đánh giá hài lòng SIPAS đã tự động bật lên tại quầy.',
      });
      setEgovEvent(null);
    });
  };

  const handleSkip = () => {
    if (!activeCounter) return;
    runAction('skip', `/api/counters/${activeCounter.id}/skip`, 'POST', undefined, () => {
      setFeedbackBanner({
        type: 'ok',
        text: 'Đã chuyển số phiếu vào danh sách Chờ nhỡ (lưu 30 phút theo quy tắc CALL-04).',
      });
      setEgovEvent(null);
    });
  };

  const handleTransferSubmit = (isReturn = false, directTargetId?: number) => {
    if (!activeCounter) return;
    const targetId = directTargetId ?? transferTargetId;
    if (!targetId) return;
    runAction(
      'transfer',
      `/api/counters/${activeCounter.id}/transfer`,
      'POST',
      {
        toCounterId: targetId,
        isReturnToOrigin: isReturn,
        note: transferNote || undefined,
      },
      (data) => {
        setShowTransferModal(false);
        setTransferNote('');
        setTransferTargetId(null);
        setFeedbackBanner({
          type: 'ok',
          text: isReturn
            ? `Đã chuyển trả số ${data.ticketNumber} về Quầy ${data.toCounterNumber} với thông báo "Khách đã quay lại".`
            : `Đã chuyển liên thông số ${data.ticketNumber} lên đầu hàng đợi Quầy ${data.toCounterNumber} (giữ nguyên số phiếu).`,
        });
      },
    );
  };

  const handleUndoTransfer = () => {
    if (!activeCounter || !recentTransfer) return;
    runAction(
      'undo',
      `/api/counters/${activeCounter.id}/undo-transfer`,
      'POST',
      { ticketId: recentTransfer.ticketId },
      () => {
        setFeedbackBanner({
          type: 'ok',
          text: `Đã thu hồi lệnh chuyển nhầm cho số ${recentTransfer.ticketNumber} (TRF-04).`,
        });
      },
    );
  };

  const handleToggleStatus = (newStatus: 'OPEN' | 'PAUSED') => {
    if (!activeCounter) return;
    runAction('status', `/api/counters/${activeCounter.id}/status`, 'PATCH', { status: newStatus }, () => {
      setFeedbackBanner({
        type: 'ok',
        text:
          newStatus === 'OPEN'
            ? `Quầy ${activeCounter.counterNumber} đã mở lại phục vụ.`
            : `Quầy ${activeCounter.counterNumber} chuyển trạng thái Tạm ngưng phục vụ.`,
      });
    });
  };

  const handleRestorePending = (ticketId: number, position: 'tail' | 'after3') => {
    runAction(`restore-${ticketId}`, `/api/tickets/${ticketId}/restore`, 'POST', { position }, () => {
      setFeedbackBanner({
        type: 'ok',
        text:
          position === 'after3'
            ? 'Đã phục hồi số chờ nhỡ vào vị trí sau 3 người chờ.'
            : 'Đã phục hồi số chờ nhỡ vào cuối hàng đợi.',
      });
    });
  };

  const eligibleQueue = useMemo(() => {
    if (!activeCounter || !snapshot) return [];
    const primaries = activeCounter.primaryPrefixes.split(',').map((s) => s.trim());
    const secondaries = activeCounter.secondaryPrefixes.split(',').map((s) => s.trim());
    const targeted = snapshot.waitingTickets.filter((t) => t.targetCounterId === activeCounter.id);
    const primary = snapshot.waitingTickets.filter(
      (t) =>
        t.targetCounterId === null && (primaries.includes(t.prefix) || t.prefix === 'VIP'),
    );
    const secondary = snapshot.waitingTickets.filter(
      (t) =>
        t.targetCounterId === null &&
        !primaries.includes(t.prefix) &&
        t.prefix !== 'VIP' &&
        secondaries.includes(t.prefix),
    );
    return [...targeted, ...primary, ...secondary];
  }, [activeCounter, snapshot]);

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Top Staff Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Phần Mềm Điều Khiển Gọi Số Cán Bộ Quầy (Web Console)
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Gọi số ưu tiên · Liên thông chuyển quầy giữ nguyên số (TRF-01..04) · Thu hồi chuyển nhầm 10 giây · Tích hợp Một cửa điện tử
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3">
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
            value={activeCounter?.id ?? ''}
            onChange={(e) => onSelectCounter(Number(e.target.value))}
            className="h-10 px-3 rounded-lg border border-[#0047AB] bg-white text-sm font-bold text-[#0047AB]"
          >
            {counters.map((c) => (
              <option key={c.id} value={c.id}>
                Quầy {c.counterNumber} — {c.staffName} ({c.primaryPrefixes})
              </option>
            ))}
          </select>

          {activeCounter && (
            <button
              onClick={() =>
                handleToggleStatus(activeCounter.status === 'OPEN' ? 'PAUSED' : 'OPEN')
              }
              className={`inline-flex items-center gap-2 h-10 px-3.5 rounded-lg text-xs font-bold whitespace-nowrap shrink-0 transition-colors ${
                activeCounter.status === 'OPEN'
                  ? 'bg-slate-100 text-slate-800 hover:bg-slate-200 border border-slate-300'
                  : 'bg-emerald-600 text-white hover:bg-emerald-700'
              }`}
            >
              {activeCounter.status === 'OPEN' ? (
                <>
                  <PauseCircle className="w-4 h-4" />
                  Tạm ngưng quầy
                </>
              ) : (
                <>
                  <PlayCircle className="w-4 h-4" />
                  Mở lại quầy
                </>
              )}
            </button>
          )}
        </div>
      </div>

      {/* Notifications */}
      {feedbackBanner && (
        <div
          className={`rounded-xl px-4 py-3 text-sm font-semibold flex items-center justify-between gap-3 border ${
            feedbackBanner.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-[#DA251D]'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {feedbackBanner.type === 'ok' ? (
              <CheckCircle2 className="w-5 h-5 shrink-0" />
            ) : (
              <AlertCircle className="w-5 h-5 shrink-0" />
            )}
            <span>{feedbackBanner.text}</span>
          </div>
          <button onClick={() => setFeedbackBanner(null)} className="p-1 opacity-70 hover:opacity-100">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* TRF-04: 10-Second Transfer Undo Banner */}
      {recentTransfer && undoSecondsLeft > 0 && (
        <div className="rounded-xl bg-amber-50 border border-amber-300 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
          <div className="text-sm font-semibold text-amber-950">
            Vừa chuyển phiếu <span className="font-mono font-bold">{recentTransfer.ticketNumber}</span> sang Quầy{' '}
            {recentTransfer.toCounterNumber}. Nếu chuyển nhầm, bạn có thể thu hồi ngay trong{' '}
            <span className="font-mono font-bold text-[#DA251D]">{undoSecondsLeft} giây</span>.
          </div>
          <button
            onClick={handleUndoTransfer}
            disabled={busyAction === 'undo'}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#DA251D] hover:bg-red-700 text-white text-xs font-bold whitespace-nowrap shrink-0"
          >
            <Undo2 className="w-4 h-4" />
            Thu hồi lệnh chuyển ({undoSecondsLeft}s)
          </button>
        </div>
      )}

      {/* Main 12-Column Staff Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left 7 Columns: Current Ticket + Control Panel */}
        <div className="lg:col-span-7 space-y-6">
          {/* Active Officer Header Strip */}
          {activeCounter && (
            <div className="bg-white rounded-2xl border border-slate-200 p-5 flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-center gap-4">
                <img
                  src={activeCounter.staffAvatar}
                  alt={activeCounter.staffName}
                  referrerPolicy="no-referrer"
                  className="w-14 h-14 rounded-xl object-cover border border-slate-200 bg-slate-100"
                />
                <div>
                  <div className="text-xs text-slate-500">
                    Quầy {activeCounter.counterNumber} · {activeCounter.departmentName} · {activeCounter.staffCode}
                  </div>
                  <div className="text-base font-bold text-slate-900 mt-0.5">
                    {activeCounter.staffName}
                  </div>
                  <div className="text-xs text-slate-600 mt-0.5">
                    Lĩnh vực chính: <strong className="font-mono">{activeCounter.primaryPrefixes}</strong> · Hỗ trợ phụ:{' '}
                    <strong className="font-mono">{activeCounter.secondaryPrefixes || 'Không'}</strong>
                  </div>
                </div>
              </div>

              <div className="text-right">
                <div
                  className={`text-xs font-bold ${
                    activeCounter.status === 'OPEN' ? 'text-emerald-700' : 'text-amber-700'
                  }`}
                >
                  {activeCounter.status === 'OPEN' ? 'ĐANG MỞ PHỤC VỤ' : 'TẠM NGƯNG PHỤC VỤ'}
                </div>
                <div className="text-xs text-slate-500 mt-0.5 tabular-nums">
                  {eligibleQueue.length} hồ sơ đang chờ quầy này
                </div>
              </div>
            </div>
          )}

          {/* Current Ticket Showcase + SLA Timer */}
          <div className="bg-white rounded-2xl border border-slate-200 p-6">
            <div className="flex items-center justify-between gap-2 pb-4 border-b border-slate-100">
              <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                Thông tin phiếu đang xử lý
              </span>
              {currentTicket && (
                <div
                  className={`inline-flex items-center gap-1.5 font-mono text-sm font-bold tabular-nums ${
                    isOverSla ? 'text-[#DA251D]' : 'text-[#0047AB]'
                  }`}
                >
                  <Clock className="w-4 h-4" />
                  SLA: {formatTimer(slaElapsedSec)} / {currentTicket.estimatedMinutes ?? 15}:00
                </div>
              )}
            </div>

            {currentTicket ? (
              <div className="py-6 flex flex-col sm:flex-row sm:items-center justify-between gap-6">
                <div>
                  <div className="flex items-center gap-3">
                    <span className="font-ticket text-7xl font-bold text-[#DA251D] leading-none">
                      {currentTicket.ticketNumber}
                    </span>
                    <div className="text-xs space-y-1">
                      <div className="font-mono font-semibold text-slate-500">
                        {currentTicket.fullTicketCode}
                      </div>
                      {currentTicket.isReturned && (
                        <div className="font-bold text-[#FF8800]">
                          KHÁCH LIÊN THÔNG ĐÃ QUAY LẠI
                        </div>
                      )}
                      {currentTicket.priorityLevel === 1 && (
                        <div className="font-bold text-[#FF8800]">PHIẾU ƯU TIÊN / ĐẶT LỊCH</div>
                      )}
                      {currentTicket.originCounterNumber && (
                        <div className="font-semibold text-[#0047AB]">
                          Chuyển từ Quầy {currentTicket.originCounterNumber}
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="mt-4 space-y-1 text-sm text-slate-700">
                    <div>
                      <span className="text-slate-500">Thủ tục:</span>{' '}
                      <strong className="text-slate-900">{currentTicket.serviceName}</strong>
                    </div>
                    <div>
                      <span className="text-slate-500">Công dân:</span>{' '}
                      <strong className="text-slate-900">
                        {currentTicket.citizenName || 'Khách vãng lai (chưa định danh)'}
                      </strong>
                      {currentTicket.citizenIdNumber ? ` · CCCD ${currentTicket.citizenIdNumber}` : ''}
                    </div>
                    <div className="text-xs text-slate-500 tabular-nums">
                      Số lần gọi lại: {currentTicket.recallCount}/{snapshot?.config.maxSkippedTimes ?? 3} · Thời gian chờ trước khi gọi:{' '}
                      {Math.round((currentTicket.waitSeconds ?? 0) / 60)} phút
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div className="py-10 text-center">
                <div className="font-ticket text-4xl font-bold text-slate-300">---</div>
                <p className="text-sm font-semibold text-slate-700 mt-2">
                  Quầy đang rảnh — Sẵn sàng gọi số tiếp theo
                </p>
                <p className="text-xs text-slate-500 mt-1">
                  {eligibleQueue.length > 0
                    ? `Số kế tiếp trong hàng đợi: ${eligibleQueue[0].ticketNumber} (${eligibleQueue[0].serviceName})`
                    : 'Hiện chưa có phiếu chờ thuộc lĩnh vực quầy này.'}
                </p>
              </div>
            )}

            {/* E-Gov Integration Dispatch Notice (SRS VII.4.1) */}
            {egovEvent && (
              <div className="mb-5 p-3 rounded-xl bg-blue-50 border border-blue-200 text-xs text-[#0047AB] flex items-center gap-2">
                <Radio className="w-4 h-4 shrink-0" />
                <span>{egovEvent}</span>
              </div>
            )}

            {/* 5 Color-Coded Staff Control Buttons (SRS Section V.5.1) */}
            <div className="space-y-3 pt-2">
              <button
                disabled={
                  busyAction !== null ||
                  !activeCounter ||
                  activeCounter.status !== 'OPEN' ||
                  Boolean(currentTicket) ||
                  eligibleQueue.length === 0
                }
                onClick={handleCallNext}
                className="w-full min-h-[64px] rounded-2xl bg-[#0047AB] hover:bg-[#003580] disabled:bg-slate-200 disabled:text-slate-400 text-white font-extrabold text-lg flex items-center justify-center gap-3 shadow-sm transition-colors"
              >
                <Volume2 className="w-6 h-6" />
                GỌI SỐ TIẾP THEO {eligibleQueue[0] ? `(${eligibleQueue[0].ticketNumber})` : ''}
              </button>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <button
                  disabled={busyAction !== null || !currentTicket}
                  onClick={handleRecall}
                  className="min-h-[54px] rounded-xl bg-[#FFCC00] hover:bg-[#f0be00] disabled:bg-slate-100 disabled:text-slate-400 text-slate-950 font-bold text-sm flex items-center justify-center gap-2 transition-colors"
                >
                  <RotateCcw className="w-4 h-4" />
                  Gọi lại
                </button>

                <button
                  disabled={busyAction !== null || !currentTicket}
                  onClick={() => setShowTransferModal(true)}
                  className="min-h-[54px] rounded-xl bg-[#FF8800] hover:bg-[#e87b00] disabled:bg-slate-100 disabled:text-slate-400 text-white font-bold text-sm flex items-center justify-center gap-2 transition-colors"
                >
                  <ArrowRightLeft className="w-4 h-4" />
                  Chuyển quầy
                </button>

                <button
                  disabled={busyAction !== null || !currentTicket}
                  onClick={handleComplete}
                  className="min-h-[54px] rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:bg-slate-100 disabled:text-slate-400 text-white font-bold text-sm flex items-center justify-center gap-2 transition-colors"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  Hoàn thành
                </button>

                <button
                  disabled={busyAction !== null || !currentTicket}
                  onClick={handleSkip}
                  className="min-h-[54px] rounded-xl bg-[#DA251D] hover:bg-red-700 disabled:bg-slate-100 disabled:text-slate-400 text-white font-bold text-sm flex items-center justify-center gap-2 transition-colors"
                >
                  <SkipForward className="w-4 h-4" />
                  Bỏ qua
                </button>
              </div>

              {/* Direct Round-Trip Return Shortcut when ticket came from another counter (TRF-03) */}
              {currentTicket?.originCounterId && (
                <button
                  disabled={busyAction !== null}
                  onClick={() => handleTransferSubmit(true, currentTicket.originCounterId!)}
                  className="w-full min-h-[48px] rounded-xl border-2 border-[#0047AB] bg-blue-50 hover:bg-blue-100 text-[#0047AB] font-bold text-sm flex items-center justify-center gap-2 transition-colors"
                >
                  <UserCheck className="w-4 h-4" />
                  Chuyển trả về Quầy gốc ({currentTicket.originCounterNumber}) để trả kết quả (TRF-03)
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Right 5 Columns: Live Queue List + Pending Skip Recovery */}
        <div className="lg:col-span-5 space-y-6">
          {/* Eligible Queue */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <h2 className="text-sm font-bold text-slate-900">
                Danh sách chờ Quầy {activeCounter?.counterNumber}
              </h2>
              <span className="font-mono text-xs font-bold text-[#0047AB] tabular-nums">
                {eligibleQueue.length} phiếu
              </span>
            </div>

            {eligibleQueue.length === 0 ? (
              <p className="py-8 text-center text-xs text-slate-500">
                Không có hồ sơ đang chờ cho quầy này.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 mt-1 max-h-[340px] overflow-y-auto">
                {eligibleQueue.map((t, index) => (
                  <div key={t.id} className="py-3 flex items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <span className="font-mono text-xs text-slate-400 w-5 shrink-0">
                        #{index + 1}
                      </span>
                      <span
                        className={`font-ticket text-2xl font-bold shrink-0 ${
                          t.priorityLevel >= 2
                            ? 'text-[#DA251D]'
                            : t.priorityLevel === 1
                            ? 'text-[#FF8800]'
                            : 'text-[#0047AB]'
                        }`}
                      >
                        {t.ticketNumber}
                      </span>
                      <div className="min-w-0">
                        <div className="text-xs font-bold text-slate-900 truncate">
                          {t.citizenName || t.serviceName}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate">
                          {t.isReturned
                            ? 'Khách quay lại (Ưu tiên đầu)'
                            : t.priorityLevel === 2
                            ? 'Chuyển quầy liên thông'
                            : t.priorityLevel === 1
                            ? 'Ưu tiên / Đặt lịch QR'
                            : t.serviceName}
                        </div>
                      </div>
                    </div>
                    <span className="font-mono text-xs text-slate-500 tabular-nums shrink-0">
                      {new Date(t.issueTime).toLocaleTimeString('vi-VN', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Pending Skip List (CALL-03 & CALL-04) */}
          <div className="bg-white rounded-2xl border border-slate-200 p-5">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div>
                <h2 className="text-sm font-bold text-slate-900">
                  Danh sách Chờ nhỡ (CALL-04 · Lưu 30 phút)
                </h2>
                <p className="text-xs text-slate-500">
                  Phục hồi khi công dân quay lại sau khi bị bỏ qua
                </p>
              </div>
              <span className="font-mono text-xs font-bold text-slate-600 tabular-nums">
                {snapshot?.pendingTickets.length ?? 0}
              </span>
            </div>

            {(snapshot?.pendingTickets ?? []).length === 0 ? (
              <p className="py-6 text-center text-xs text-slate-500">
                Hiện không có số phiếu nào trong danh sách chờ nhỡ.
              </p>
            ) : (
              <div className="divide-y divide-slate-100 mt-1">
                {(snapshot?.pendingTickets ?? []).map((pt) => (
                  <div
                    key={pt.id}
                    className="py-3 flex flex-wrap items-center justify-between gap-2"
                  >
                    <div>
                      <div className="font-ticket text-xl font-bold text-slate-800">
                        {pt.ticketNumber}
                      </div>
                      <div className="text-xs text-slate-500">
                        {pt.citizenName || pt.serviceName}
                      </div>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        onClick={() => handleRestorePending(pt.id, 'after3')}
                        className="px-2.5 py-1.5 rounded-lg bg-[#0047AB] text-white text-xs font-semibold hover:bg-[#003580]"
                      >
                        Sau 3 người
                      </button>
                      <button
                        onClick={() => handleRestorePending(pt.id, 'tail')}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-50"
                      >
                        Cuối hàng
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Inter-Counter Transfer Modal (TRF-01 / TRF-02 / TRF-03) */}
      {showTransferModal && currentTicket && activeCounter && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="w-full max-w-lg bg-white rounded-2xl border border-slate-200 shadow-2xl p-6 space-y-4">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-100">
              <div>
                <h3 className="text-lg font-bold text-slate-900">
                  Chuyển Quầy Liên Thông — Giữ nguyên số {currentTicket.ticketNumber}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Phiếu sẽ được chèn lên đầu hàng đợi quầy đích (TRF-02) và hỗ trợ thu hồi trong 10 giây (TRF-04)
                </p>
              </div>
              <button
                onClick={() => setShowTransferModal(false)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-2 max-h-[260px] overflow-y-auto">
              {counters
                .filter((c) => c.id !== activeCounter.id)
                .map((c) => {
                  const selected = transferTargetId === c.id;
                  const isOrigin = currentTicket.originCounterId === c.id;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setTransferTargetId(c.id)}
                      className={`w-full p-3.5 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors ${
                        selected
                          ? 'border-[#0047AB] bg-blue-50/70'
                          : 'border-slate-200 hover:border-slate-300'
                      }`}
                    >
                      <div>
                        <div className="text-sm font-bold text-slate-900">
                          Quầy {c.counterNumber} — {c.counterName}
                          {isOrigin ? ' (Quầy gốc — Trả về)' : ''}
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {c.staffName} · Đang chờ: {c.waitingCount ?? 0}
                        </div>
                      </div>
                      <span
                        className={`text-xs font-bold ${
                          c.status === 'OPEN' ? 'text-emerald-700' : 'text-amber-700'
                        }`}
                      >
                        {c.status === 'OPEN' ? 'Đang mở' : 'Tạm ngưng'}
                      </span>
                    </button>
                  );
                })}
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Ghi chú nghiệp vụ liên thông (Tùy chọn)
              </label>
              <input
                type="text"
                value={transferNote}
                onChange={(e) => setTransferNote(e.target.value)}
                placeholder="VD: Chuyển nộp thuế/lệ phí trước bạ, sau đó quay lại Quầy 01..."
                className="w-full h-10 px-3 rounded-xl border border-slate-300 text-sm focus:outline-none focus:border-[#0047AB]"
              />
            </div>

            <div className="flex justify-end gap-2.5 pt-2">
              <button
                onClick={() => setShowTransferModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-sm font-semibold text-slate-700 hover:bg-slate-50"
              >
                Hủy
              </button>
              <button
                disabled={!transferTargetId || busyAction === 'transfer'}
                onClick={() =>
                  handleTransferSubmit(currentTicket.originCounterId === transferTargetId)
                }
                className="px-5 py-2 rounded-xl bg-[#FF8800] hover:bg-[#e87b00] disabled:opacity-50 text-white text-sm font-bold"
              >
                Xác nhận chuyển quầy
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
