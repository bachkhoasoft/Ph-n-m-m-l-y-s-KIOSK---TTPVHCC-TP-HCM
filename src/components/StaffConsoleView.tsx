import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  BellRing,
  Building2,
  CheckCircle2,
  ChevronRight,
  Clock,
  Coffee,
  Delete,
  FileText,
  Hash,
  HeartHandshake,
  Keyboard,
  Lock,
  Maximize2,
  Minimize2,
  MoreVertical,
  Play,
  RotateCcw,
  SkipForward,
  Undo2,
  UserCheck,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import { playReturnChime } from '../lib/tts';
import type {
  ManualCallPreviewDTO,
  SiteDTO,
  SiteSnapshotDTO,
  TicketDTO,
} from '../types/qms';

interface StaffConsoleViewProps {
  sites: SiteDTO[];
  activeSiteId: number;
  onSelectSite: (siteId: number) => void;
  activeCounterId: number | null;
  onSelectCounter: (counterId: number) => void;
  snapshot: SiteSnapshotDTO | null;
  onRefresh: () => void;
  connected?: boolean;
}

const CANCEL_REASONS = [
  'Công dân tự rút hồ sơ',
  'Hồ sơ thiếu giấy tờ bắt buộc',
  'Lấy nhầm lĩnh vực thủ tục',
  'Công dân rời đi khi đang xử lý',
  'Sự cố kỹ thuật hệ thống',
];

const MANUAL_CALL_REASONS = [
  'Hồ sơ liên thông khẩn',
  'Công dân quay lại bổ sung hồ sơ',
  'Chỉ đạo Lãnh đạo Trung tâm',
  'Trường hợp ưu tiên chưa qua Lễ tân',
];

const PAUSE_REASONS = [
  'Nghỉ giải lao theo ca',
  'Xử lý hồ sơ tồn / bàn giao',
  'Họp giao ban đột xuất',
  'Hỗ trợ kỹ thuật quầy',
];

function formatDurationMMSS(totalSec: number): string {
  const abs = Math.max(0, Math.floor(totalSec));
  const m = Math.floor(abs / 60);
  const s = abs % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

export default function StaffConsoleView({
  sites,
  activeSiteId,
  onSelectSite,
  activeCounterId,
  onSelectCounter,
  snapshot,
  onRefresh,
  connected = true,
}: StaffConsoleViewProps) {
  // Left workspace tab: E-Gov One-Stop vs Receptionist XN->V Verification
  const [workspaceTab, setWorkspaceTab] = useState<'egov' | 'reception'>('egov');
  // Compact 400x56 floating bar mode (Section 7.1)
  const [compactBar, setCompactBar] = useState(false);

  // Queue tabs in 400px AppBar
  const [queueTab, setQueueTab] = useState<'waiting' | 'pending' | 'handled'>('waiting');
  const [submenuOpen, setSubmenuOpen] = useState(false);

  // Modals
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [transferTargetId, setTransferTargetId] = useState<number>(0);
  const [transferNote, setTransferNote] = useState('');

  const [showEarlySkipConfirm, setShowEarlySkipConfirm] = useState(false);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [cancelReason, setCancelReason] = useState(CANCEL_REASONS[0]);

  const [showPauseModal, setShowPauseModal] = useState(false);
  const [pauseReason, setPauseReason] = useState(PAUSE_REASONS[0]);
  const [pauseMinutes, setPauseMinutes] = useState(15);

  const [showShortcutsModal, setShowShortcutsModal] = useState(false);

  // Controlled Manual Call (Section 3.4)
  const [manualOpen, setManualOpen] = useState(false);
  const [manualQuery, setManualQuery] = useState('');
  const [manualPreview, setManualPreview] = useState<ManualCallPreviewDTO | null>(null);
  const [manualReason, setManualReason] = useState(MANUAL_CALL_REASONS[0]);
  const [showKeypad, setShowKeypad] = useState(false);

  // Receptionist XN->V state
  const [selectedServiceByPending, setSelectedServiceByPending] = useState<Record<number, number>>({});
  const [receptionToast, setReceptionToast] = useState<string | null>(null);

  // E-Gov simulated notes
  const [egovDossierCode, setEgovDossierCode] = useState('');
  const [egovNote, setEgovNote] = useState('');

  // Status & Timers
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const prevPrivateReturnIdsRef = useRef<Set<number>>(new Set());

  const counters = snapshot?.counters ?? [];
  const selectedCounter =
    counters.find((c) => c.id === activeCounterId) ?? counters[0] ?? null;
  const cfg = snapshot?.config;
  const maxCalls = cfg?.maxSkippedTimes ?? 3;
  const recallGapSec = cfg?.recallGapSeconds ?? 10;
  const pendingLimitMin = cfg?.pendingTimeMinutes ?? 30;
  const undoWindowSec = cfg?.transferUndoSeconds ?? 10;

  useEffect(() => {
    if (!activeCounterId && counters.length > 0) {
      onSelectCounter(counters[0].id);
    }
  }, [activeCounterId, counters, onSelectCounter]);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  const flashToast = useCallback((type: 'ok' | 'err', text: string) => {
    setToast({ type, text });
    setTimeout(() => setToast((cur) => (cur?.text === text ? null : cur)), 4000);
  }, []);

  const curTicket = selectedCounter?.currentTicket ?? null;
  const isCalling = curTicket?.status === 'CALLING';
  const isServing = curTicket?.status === 'SERVING';
  const isIdle = !curTicket;

  // Auto-generate simulated E-Gov dossier code when ticket changes
  useEffect(() => {
    if (curTicket) {
      setEgovDossierCode(`H29-${curTicket.ticketDate.replace(/-/g, '')}-${curTicket.ticketNumber}`);
      setEgovNote('');
    } else {
      setEgovDossierCode('');
    }
  }, [curTicket?.id]);

  // Split waiting tickets into Private Queue (Class 0) and Shared Queue for this counter
  const { privateQueue, sharedQueue } = useMemo(() => {
    if (!selectedCounter || !snapshot) return { privateQueue: [], sharedQueue: [] };
    const primaries = selectedCounter.primaryPrefixes.split(',').map((p) => p.trim()).filter(Boolean);
    const secondaries = selectedCounter.secondaryPrefixes.split(',').map((p) => p.trim()).filter(Boolean);
    const allowed = new Set([...primaries, ...secondaries]);

    const priv = snapshot.waitingTickets
      .filter((t) => t.targetCounterId === selectedCounter.id)
      .sort((a, b) => a.queueOrder - b.queueOrder);

    const shared = snapshot.waitingTickets
      .filter((t) => {
        if (t.targetCounterId !== null) return false;
        const dept = t.targetPrefix || t.prefix;
        return allowed.has(dept) || (t.prefix === 'V' && !t.targetPrefix);
      })
      .sort((a, b) => a.queueOrder - b.queueOrder);

    return { privateQueue: priv, sharedQueue: shared };
  }, [selectedCounter, snapshot]);

  // Section 3.9: Play gentle chime when a returned ticket arrives in private queue
  useEffect(() => {
    const currentReturnIds = new Set(privateQueue.filter((t) => t.isReturned).map((t) => t.id));
    let hasNewReturn = false;
    for (const id of currentReturnIds) {
      if (!prevPrivateReturnIdsRef.current.has(id)) {
        hasNewReturn = true;
      }
    }
    if (hasNewReturn && prevPrivateReturnIdsRef.current.size >= 0) {
      playReturnChime();
    }
    prevPrivateReturnIdsRef.current = currentReturnIds;
  }, [privateQueue]);

  // Recall 10s gap countdown
  const recallCooldownRemaining = useMemo(() => {
    if (!isCalling || !curTicket?.callTime) return 0;
    const elapsed = Math.floor((nowMs - new Date(curTicket.callTime).getTime()) / 1000);
    return Math.max(0, recallGapSec - elapsed);
  }, [isCalling, curTicket?.callTime, nowMs, recallGapSec]);

  // SLA Timer (ONLY starts at startTime when SERVING per Section 3.6!)
  const slaInfo = useMemo(() => {
    if (!isServing || !curTicket?.startTime) return null;
    const elapsedSec = Math.max(0, Math.floor((nowMs - new Date(curTicket.startTime).getTime()) / 1000));
    const slaSec = (curTicket.estimatedMinutes ?? 15) * 60;
    const ratio = elapsedSec / slaSec;
    const overtimeSec = Math.max(0, elapsedSec - slaSec);
    return {
      elapsedSec,
      slaSec,
      percent: Math.min(100, Math.round(ratio * 100)),
      level: ratio > 1 ? 'over' : ratio >= 0.8 ? 'warn' : 'ok',
      overtimeSec,
    };
  }, [isServing, curTicket?.startTime, curTicket?.estimatedMinutes, nowMs]);

  // Recent transfer undo window (10s)
  const undoTransferInfo = useMemo(() => {
    if (!selectedCounter || !snapshot) return null;
    const rec = snapshot.recentTransfersByCounter[selectedCounter.id];
    if (!rec) return null;
    const elapsed = Math.floor((nowMs - new Date(rec.transferredAt).getTime()) / 1000);
    const remaining = undoWindowSec - elapsed;
    if (remaining <= 0) return null;
    return { ...rec, remaining };
  }, [selectedCounter, snapshot, nowMs, undoWindowSec]);

  // Debounced manual call live preview
  useEffect(() => {
    if (!manualOpen || !selectedCounter || !manualQuery.trim()) {
      setManualPreview(null);
      return;
    }
    const t = setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/counters/${selectedCounter.id}/manual-preview?q=${encodeURIComponent(manualQuery.trim())}`,
        );
        const data = await res.json();
        if (res.ok && data.preview) {
          setManualPreview(data.preview);
        }
      } catch {
        // Ignore transient network error
      }
    }, 220);
    return () => clearTimeout(t);
  }, [manualOpen, manualQuery, selectedCounter?.id]);

  // --- API Actions ---
  const postAction = useCallback(
    async (url: string, body?: Record<string, unknown>, method: 'POST' | 'PATCH' = 'POST') => {
      if (busy) return null;
      setBusy(true);
      try {
        const res = await fetch(url, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: body ? JSON.stringify(body) : undefined,
        });
        const data = await res.json();
        if (!res.ok) {
          flashToast('err', data.error || 'Thao tác không thành công.');
          return null;
        }
        onRefresh();
        return data;
      } catch {
        flashToast('err', 'Mất kết nối máy chủ QMS.');
        return null;
      } finally {
        setBusy(false);
      }
    },
    [busy, flashToast, onRefresh],
  );

  const handleCallNext = useCallback(async () => {
    if (!selectedCounter) return;
    const res = await postAction(`/api/counters/${selectedCounter.id}/call-next`);
    if (res?.announcement) {
      flashToast('ok', `Đang mời số ${res.announcement.ticketNumber} vào Quầy ${selectedCounter.counterNumber}`);
    }
  }, [selectedCounter, postAction, flashToast]);

  const handleArrived = useCallback(
    async (source: 'staff' | 'egov' = 'staff') => {
      if (!selectedCounter) return;
      const res = await postAction(`/api/counters/${selectedCounter.id}/arrived`, { source });
      if (res?.ok) {
        flashToast(
          'ok',
          source === 'egov'
            ? 'Đã đồng bộ "Bắt đầu tiếp nhận" từ Một cửa điện tử.'
            : 'Đã xác nhận Khách đã đến — Bắt đầu tính giờ xử lý.',
        );
      }
    },
    [selectedCounter, postAction, flashToast],
  );

  const handleRecall = useCallback(async () => {
    if (!selectedCounter) return;
    const res = await postAction(`/api/counters/${selectedCounter.id}/recall`);
    if (res?.announcement) {
      flashToast('ok', `Đã gọi lại lần ${res.recallCount}/${maxCalls}`);
    }
  }, [selectedCounter, postAction, flashToast, maxCalls]);

  const handleSkipRequest = useCallback(() => {
    if (!curTicket || !isCalling) return;
    if (curTicket.recallCount < maxCalls) {
      setShowEarlySkipConfirm(true);
    } else {
      executeSkip();
    }
  }, [curTicket, isCalling, maxCalls]);

  const executeSkip = useCallback(async () => {
    if (!selectedCounter) return;
    setShowEarlySkipConfirm(false);
    const res = await postAction(`/api/counters/${selectedCounter.id}/skip`);
    if (res?.ok) {
      flashToast('ok', 'Đã chuyển số phiếu sang danh sách Chờ nhỡ (giữ 30 phút).');
    }
  }, [selectedCounter, postAction, flashToast]);

  const handleComplete = useCallback(async () => {
    if (!selectedCounter) return;
    const res = await postAction(`/api/counters/${selectedCounter.id}/complete`);
    if (res?.ok) {
      flashToast('ok', 'Đã hoàn thành phục vụ · Đã bật màn hình đánh giá trên Tablet.');
    }
  }, [selectedCounter, postAction, flashToast]);

  const handleCancelTicket = async () => {
    if (!selectedCounter) return;
    const res = await postAction(`/api/counters/${selectedCounter.id}/cancel`, {
      reason: cancelReason,
    });
    if (res?.ok) {
      setShowCancelModal(false);
      flashToast('ok', `Đã hủy số phiếu (${cancelReason}).`);
    }
  };

  const handleTransferSubmit = async (isReturn = false, overrideTargetId?: number) => {
    if (!selectedCounter) return;
    const targetId = overrideTargetId ?? transferTargetId;
    if (!targetId) {
      flashToast('err', 'Vui lòng chọn quầy đích.');
      return;
    }
    const res = await postAction(`/api/counters/${selectedCounter.id}/transfer`, {
      toCounterId: targetId,
      isReturnToOrigin: isReturn,
      note: transferNote,
    });
    if (res?.ok) {
      setShowTransferModal(false);
      setTransferNote('');
      flashToast('ok', `Đã chuyển ${res.ticketNumber} sang Quầy ${res.toCounterNumber}.`);
    }
  };

  const handleUndoTransfer = async () => {
    if (!selectedCounter || !undoTransferInfo) return;
    const res = await postAction(`/api/counters/${selectedCounter.id}/undo-transfer`, {
      ticketId: undoTransferInfo.ticketId,
    });
    if (res?.ok) {
      flashToast('ok', `Đã thu hồi số ${undoTransferInfo.ticketNumber} về lại quầy.`);
    }
  };

  const handleExecuteManualCall = async () => {
    if (!selectedCounter || !manualPreview?.canCall) return;
    const res = await postAction(`/api/counters/${selectedCounter.id}/manual-call`, {
      query: manualQuery.trim(),
      reason: manualPreview.requiresReason ? manualReason : undefined,
    });
    if (res?.announcement) {
      setManualQuery('');
      setManualPreview(null);
      setManualOpen(false);
      flashToast('ok', `Đang mời số chỉ định ${res.announcement.ticketNumber}`);
    }
  };

  const handleRestorePending = async (ticketId: number, position: 'after3' | 'tail') => {
    const res = await postAction(`/api/tickets/${ticketId}/restore`, { position });
    if (res?.ok) {
      flashToast(
        'ok',
        position === 'after3'
          ? 'Đã khôi phục số nhỡ vào hàng đợi (chèn sau 3 người).'
          : 'Đã khôi phục số nhỡ vào cuối hàng đợi.',
      );
    }
  };

  const handlePauseConfirm = async () => {
    if (!selectedCounter) return;
    const res = await postAction(
      `/api/counters/${selectedCounter.id}/status`,
      { status: 'PAUSED', pauseReason, pauseMinutes },
      'PATCH',
    );
    if (res?.ok) {
      setShowPauseModal(false);
      flashToast('ok', `Quầy ${selectedCounter.counterNumber} tạm nghỉ ${pauseMinutes} phút.`);
    }
  };

  const handleResumeCounter = async () => {
    if (!selectedCounter) return;
    const res = await postAction(
      `/api/counters/${selectedCounter.id}/status`,
      { status: 'OPEN' },
      'PATCH',
    );
    if (res?.ok) {
      flashToast('ok', `Quầy ${selectedCounter.counterNumber} đã sẵn sàng phục vụ.`);
    }
  };

  const handleVerifyPending = async (pendingId: number, approved: boolean) => {
    const regularSvcs = (snapshot?.services ?? []).filter((s) => !s.isPriorityService);
    const chosenSvcId = selectedServiceByPending[pendingId] ?? regularSvcs[0]?.id;
    if (!chosenSvcId) {
      flashToast('err', 'Vui lòng chọn lĩnh vực thủ tục.');
      return;
    }
    const res = await postAction(`/api/reception/priority-pendings/${pendingId}/verify`, {
      serviceId: chosenSvcId,
      approved,
    });
    if (res?.ticket) {
      setReceptionToast(
        approved
          ? `Đã xác nhận ưu tiên: cấp số ${res.ticket.ticketNumber} (${res.ticket.serviceName})`
          : `Đã chuyển số thường: cấp số ${res.ticket.ticketNumber} (${res.ticket.serviceName})`,
      );
      setTimeout(() => setReceptionToast(null), 5000);
    }
  };

  // Appendix Section 7.4 Keyboard Shortcuts (Ctrl+Alt+Key)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || !e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === 'n' && isIdle) {
        e.preventDefault();
        handleCallNext();
      } else if (k === 'd' && isCalling) {
        e.preventDefault();
        handleArrived('staff');
      } else if (k === 'r' && isCalling && recallCooldownRemaining === 0 && (curTicket?.recallCount ?? 0) < maxCalls) {
        e.preventDefault();
        handleRecall();
      } else if (k === 'b' && isCalling) {
        e.preventDefault();
        handleSkipRequest();
      } else if (k === 'h' && isServing) {
        e.preventDefault();
        handleComplete();
      } else if (k === 'c' && isServing) {
        e.preventDefault();
        setShowTransferModal(true);
      } else if (k === 'g') {
        e.preventDefault();
        setManualOpen((v) => !v);
      } else if (k === 'm') {
        e.preventDefault();
        setCompactBar((v) => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    isIdle,
    isCalling,
    isServing,
    recallCooldownRemaining,
    curTicket?.recallCount,
    maxCalls,
    handleCallNext,
    handleArrived,
    handleRecall,
    handleSkipRequest,
    handleComplete,
  ]);

  const regularServices = (snapshot?.services ?? []).filter((s) => !s.isPriorityService);
  const pendingPendings = (snapshot?.priorityPendings ?? []).filter((p) => p.status === 'PENDING');
  const otherCounters = counters.filter((c) => c.id !== selectedCounter?.id);
  const counterHandled = (snapshot?.handledTickets ?? []).filter(
    (t) => t.currentCounterId === selectedCounter?.id || t.status === 'PENDING_SKIP',
  );
  const allowedPrefixButtons = useMemo(() => {
    if (!selectedCounter) return ['A'];
    const p = selectedCounter.primaryPrefixes.split(',').map((x) => x.trim()).filter(Boolean);
    const s = selectedCounter.secondaryPrefixes.split(',').map((x) => x.trim()).filter(Boolean);
    return Array.from(new Set([...p, ...s, 'V']));
  }, [selectedCounter]);

  const feedbackStatusText =
    selectedCounter?.lastFeedbackStatus === 'RECEIVED'
      ? 'Đã nhận'
      : selectedCounter?.lastFeedbackStatus === 'NO_RATING'
      ? 'Không đánh giá'
      : selectedCounter?.lastFeedbackStatus === 'PENDING'
      ? 'Đang chờ bấm'
      : 'Chưa phát sinh';

  return (
    <div className="max-w-[1440px] mx-auto px-4 py-4 space-y-3">
      {/* Top Selector Strip */}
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
          <select
            value={selectedCounter?.id ?? ''}
            onChange={(e) => onSelectCounter(Number(e.target.value))}
            className="text-xs font-extrabold text-[#0047AB] bg-transparent focus:outline-none"
          >
            {counters.map((c) => (
              <option key={c.id} value={c.id}>
                Quầy {c.counterNumber} — {c.staffName} ({c.primaryPrefixes})
              </option>
            ))}
          </select>
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setWorkspaceTab('egov')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors ${
              workspaceTab === 'egov'
                ? 'bg-[#0047AB] text-white'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            Một cửa điện tử (E-Gov)
          </button>
          <button
            onClick={() => setWorkspaceTab('reception')}
            className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors flex items-center gap-1.5 ${
              workspaceTab === 'reception'
                ? 'bg-[#FF8800] text-[#431407]'
                : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <HeartHandshake className="w-3.5 h-3.5" />
            Lễ tân Xác nhận Ưu tiên ({pendingPendings.length})
          </button>
          <button
            onClick={() => setCompactBar((v) => !v)}
            className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-bold text-slate-700 hover:bg-slate-50 flex items-center gap-1.5"
            title="Thu gọn thành thanh nổi 400×56px (Ctrl+Alt+M)"
          >
            {compactBar ? <Maximize2 className="w-3.5 h-3.5" /> : <Minimize2 className="w-3.5 h-3.5" />}
            {compactBar ? 'Mở rộng AppBar 400px' : 'Thu gọn thanh nổi'}
          </button>
        </div>
      </div>

      {!connected && (
        <div className="rounded-xl bg-[#FF8800] text-[#431407] px-4 py-2 text-xs font-extrabold flex items-center gap-2">
          <WifiOff className="w-4 h-4" />
          Mất kết nối máy chủ nội bộ — các nút thao tác sẽ tự đồng bộ lại ngay khi có mạng.
        </div>
      )}

      {toast && (
        <div
          className={`rounded-xl px-4 py-2.5 text-xs font-extrabold flex items-center justify-between border ${
            toast.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-[#1B873F]'
              : 'bg-red-50 border-red-200 text-[#DA251D]'
          }`}
        >
          <span>{toast.text}</span>
          <button onClick={() => setToast(null)}>
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Main Split: Flexible Left Desktop Workspace + 400px Right-Pinned QMS AppBar */}
      <div className="flex flex-col lg:flex-row items-start gap-4">
        {/* ==================== LEFT WORKSPACE ==================== */}
        <div className="flex-1 w-full min-w-0">
          {workspaceTab === 'egov' ? (
            /* Simulated E-Gov One-Stop Software (Section 7.1) */
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
              <div className="bg-[#002A66] text-white px-5 py-3.5 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <FileText className="w-5 h-5 text-[#FFCC00]" />
                  <div>
                    <h2 className="text-sm font-extrabold">
                      HỆ THỐNG THÔNG TIN GIẢI QUYẾT THỦ TỤC HÀNH CHÍNH (MỘT CỬA ĐIỆN TỬ)
                    </h2>
                    <p className="text-[11px] text-blue-200">
                      Tích hợp đồng bộ thời gian thực với thanh công cụ QMS bên phải (AppBar 400px)
                    </p>
                  </div>
                </div>
                <span className="text-xs font-bold text-[#FFCC00]">
                  Quầy {selectedCounter?.counterNumber}
                </span>
              </div>

              <div className="p-6 space-y-5">
                {curTicket ? (
                  <>
                    <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
                      <div>
                        <p className="text-[11px] font-extrabold uppercase text-slate-500">
                          Hồ sơ tự động điền từ số QMS
                        </p>
                        <div className="flex items-baseline gap-3 mt-1">
                          <span className="font-ticket text-4xl font-bold text-[#DA251D]">
                            {curTicket.ticketNumber}
                          </span>
                          <span className="text-sm font-extrabold text-slate-900">
                            {curTicket.serviceName}
                          </span>
                        </div>
                      </div>

                      {isCalling ? (
                        <button
                          disabled={busy}
                          onClick={() => handleArrived('egov')}
                          className="px-5 py-3 rounded-xl bg-[#1B873F] hover:bg-[#156E33] text-white text-sm font-extrabold shadow-md flex items-center gap-2"
                        >
                          <Play className="w-4 h-4" />
                          Bắt đầu tiếp nhận hồ sơ (→ Đang phục vụ)
                        </button>
                      ) : (
                        <span className="text-xs font-extrabold text-[#1B873F] bg-emerald-50 border border-emerald-200 px-3.5 py-2 rounded-xl">
                          Đang tiếp nhận hồ sơ · Mã: {egovDossierCode}
                        </span>
                      )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                      <div className="bg-[#F5F7FA] rounded-xl p-4 space-y-1">
                        <p className="text-[11px] font-bold uppercase text-slate-500">
                          Họ tên công dân (Chỉ hiển thị cho Cán bộ)
                        </p>
                        <p className="text-base font-extrabold text-slate-900">
                          {curTicket.citizenName || 'Khách vãng lai chưa quẹt CCCD'}
                        </p>
                        <p className="text-xs text-slate-600">
                          Nguồn định danh: <strong>{curTicket.idSource || 'Không định danh'}</strong>
                          {curTicket.citizenIdNumber ? ` · CCCD: ${curTicket.citizenIdNumber}` : ''}
                        </p>
                      </div>

                      <div className="bg-[#F5F7FA] rounded-xl p-4 space-y-1">
                        <p className="text-[11px] font-bold uppercase text-slate-500">
                          Mã biên nhận Một cửa dự kiến
                        </p>
                        <p className="font-mono text-base font-extrabold text-[#0047AB]">
                          {egovDossierCode}
                        </p>
                        <p className="text-xs text-slate-600">
                          Phân loại:{' '}
                          <strong>
                            {curTicket.priorityLevel === 0
                              ? 'Hồ sơ Liên thông / Quay lại'
                              : curTicket.priorityLevel === 1
                              ? 'Ưu tiên xác nhận (V)'
                              : curTicket.priorityLevel === 2
                              ? `Đặt lịch Online (${curTicket.bookingTimeSlot || ''})`
                              : 'Hồ sơ thường'}
                          </strong>
                        </p>
                      </div>
                    </div>

                    <div className="space-y-2">
                      <label className="block text-xs font-extrabold uppercase text-slate-700">
                        Ghi chú thẩm định &amp; thành phần hồ sơ
                      </label>
                      <textarea
                        rows={4}
                        value={egovNote}
                        onChange={(e) => setEgovNote(e.target.value)}
                        placeholder="Nhập ghi chú kiểm tra giấy tờ, liên thông thuế/công chứng..."
                        className="w-full rounded-xl border border-slate-200 p-3 text-sm focus:outline-none focus:border-[#0047AB]"
                      />
                    </div>
                  </>
                ) : (
                  <div className="py-16 text-center space-y-3">
                    <FileText className="w-12 h-12 text-slate-300 mx-auto" />
                    <h3 className="text-lg font-extrabold text-slate-700">
                      Chưa có công dân tại Quầy {selectedCounter?.counterNumber}
                    </h3>
                    <p className="text-sm text-slate-500 max-w-md mx-auto">
                      Nhấn <strong>GỌI SỐ TIẾP THEO</strong> trên thanh QMS bên phải (hoặc bấm{' '}
                      <kbd className="px-1.5 py-0.5 rounded bg-slate-100 border border-slate-300 font-mono text-xs">
                        Ctrl+Alt+N
                      </kbd>
                      ) để hệ thống tự động điền thông tin công dân vào màn hình Một cửa điện tử.
                    </p>
                  </div>
                )}
              </div>
            </div>
          ) : (
            /* Appendix Section 3.2: Receptionist Priority Verification Panel (XN-xxxx -> V-xxxx) */
            <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-sm">
              <div className="bg-[#FF8800] text-[#431407] px-5 py-3.5 flex items-center justify-between">
                <div className="flex items-center gap-2.5">
                  <HeartHandshake className="w-5 h-5" />
                  <div>
                    <h2 className="text-sm font-extrabold uppercase">
                      QUẦY LỄ TÂN — XÁC NHẬN ĐỐI TƯỢNG ƯU TIÊN (PHIẾU XN → CẤP SỐ V)
                    </h2>
                    <p className="text-xs font-bold text-[#431407]/85">
                      Kiểm tra giấy tờ ưu tiên, chọn đúng lĩnh vực thủ tục và cấp số V-xxxx (Hạng 1) hoặc chuyển số thường (Hạng 4)
                    </p>
                  </div>
                </div>
              </div>

              <div className="p-5 space-y-4">
                {receptionToast && (
                  <div className="rounded-xl bg-emerald-50 border border-emerald-200 px-4 py-3 text-sm font-extrabold text-[#1B873F]">
                    {receptionToast}
                  </div>
                )}

                {pendingPendings.length === 0 ? (
                  <div className="py-12 text-center space-y-2">
                    <CheckCircle2 className="w-10 h-10 text-slate-300 mx-auto" />
                    <p className="text-sm font-bold text-slate-600">
                      Hiện không có phiếu XN nào đang chờ xác nhận ưu tiên.
                    </p>
                    <p className="text-xs text-slate-500">
                      Công dân bấm ô &quot;Đối tượng ưu tiên&quot; màu cam trên Kiosk sẽ tạo phiếu XN-xxxx hiển thị ngay tại đây.
                    </p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {pendingPendings.map((p) => {
                      const remMin = Math.max(
                        0,
                        Math.ceil((new Date(p.expiresAt).getTime() - nowMs) / 60000),
                      );
                      const chosenSvcId =
                        selectedServiceByPending[p.id] ?? regularServices[0]?.id ?? 0;

                      return (
                        <div
                          key={p.id}
                          className="rounded-2xl border-2 border-orange-200 bg-orange-50/40 p-4 space-y-3"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="flex items-center gap-3">
                              <span className="font-ticket text-3xl font-bold text-[#DA251D]">
                                {p.pendingCode}
                              </span>
                              <div>
                                <p className="text-sm font-extrabold text-slate-900">
                                  {p.citizenName || 'Công dân chưa quẹt CCCD'}
                                </p>
                                <p className="text-xs text-slate-600">
                                  {p.birthYear ? `Năm sinh: ${p.birthYear} · ` : ''}
                                  Nguồn: {p.idSource || 'Kiosk'} · Còn hiệu lực{' '}
                                  <strong className="text-[#DA251D]">{remMin} phút</strong>
                                </p>
                              </div>
                            </div>
                          </div>

                          <div className="flex flex-wrap items-center gap-2.5">
                            <select
                              value={chosenSvcId}
                              onChange={(e) =>
                                setSelectedServiceByPending((prev) => ({
                                  ...prev,
                                  [p.id]: Number(e.target.value),
                                }))
                              }
                              className="flex-1 min-w-[220px] px-3 py-2.5 rounded-xl border border-slate-300 bg-white text-xs font-bold text-slate-800 focus:outline-none focus:border-[#0047AB]"
                            >
                              {regularServices.map((s) => (
                                <option key={s.id} value={s.id}>
                                  [{s.prefix}] {s.serviceName} (Quầy {s.counterMapping})
                                </option>
                              ))}
                            </select>

                            <button
                              disabled={busy}
                              onClick={() => handleVerifyPending(p.id, true)}
                              className="px-4 py-2.5 rounded-xl bg-[#FF8800] hover:bg-[#EA7C00] text-[#431407] text-xs font-extrabold shadow-sm"
                            >
                              Xác nhận Ưu tiên (Cấp số V)
                            </button>
                            <button
                              disabled={busy}
                              onClick={() => handleVerifyPending(p.id, false)}
                              className="px-4 py-2.5 rounded-xl bg-white border border-slate-300 hover:bg-slate-50 text-slate-700 text-xs font-bold"
                            >
                              Chuyển số thường
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* History of processed XN slips today */}
                {(snapshot?.priorityPendings ?? []).filter((p) => p.status !== 'PENDING').length > 0 && (
                  <div className="pt-3 border-t border-slate-200 space-y-2">
                    <p className="text-xs font-extrabold uppercase text-slate-500">
                      Đã xử lý hôm nay
                    </p>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {(snapshot?.priorityPendings ?? [])
                        .filter((p) => p.status !== 'PENDING')
                        .slice(0, 6)
                        .map((p) => (
                          <div
                            key={p.id}
                            className="rounded-xl bg-slate-50 border border-slate-200 px-3 py-2 flex items-center justify-between text-xs"
                          >
                            <span className="font-mono font-bold text-slate-700">
                              {p.pendingCode} →{' '}
                              <strong className="text-[#0047AB]">{p.issuedTicketNumber || '--'}</strong>
                            </span>
                            <span
                              className={`font-bold ${
                                p.status === 'APPROVED_VIP' ? 'text-[#1B873F]' : 'text-slate-500'
                              }`}
                            >
                              {p.status === 'APPROVED_VIP'
                                ? 'Đã cấp V'
                                : p.status === 'DOWNGRADED_NORMAL'
                                ? 'Số thường'
                                : 'Hết hạn'}
                            </span>
                          </div>
                        ))}
                    </div>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* ==================== RIGHT PINNED 400PX APPBAR CONSOLE (Section 7.1) ==================== */}
        {!compactBar && selectedCounter && (
          <aside className="w-full lg:w-[400px] shrink-0 bg-white rounded-2xl border-2 border-[#002A66]/20 shadow-xl overflow-hidden flex flex-col">
            {/* AppBar Header */}
            <div className="bg-[#002A66] text-white px-4 py-3 flex items-center justify-between gap-2 relative">
              <div className="min-w-0">
                <p className="text-[11px] font-extrabold text-[#FFCC00] uppercase">
                  QUẦY {selectedCounter.counterNumber} · {selectedCounter.primaryPrefixes}
                  {selectedCounter.secondaryPrefixes ? ` (+${selectedCounter.secondaryPrefixes})` : ''}
                </p>
                <p className="text-xs font-bold truncate">{selectedCounter.staffName}</p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {selectedCounter.status === 'PAUSED' && (
                  <button
                    onClick={handleResumeCounter}
                    className="px-2.5 py-1 rounded bg-[#1B873F] text-white text-[11px] font-extrabold"
                  >
                    Mở lại
                  </button>
                )}
                <button
                  onClick={() => setManualOpen((v) => !v)}
                  className={`p-1.5 rounded-lg text-xs font-bold transition-colors ${
                    manualOpen ? 'bg-[#FFCC00] text-[#002A66]' : 'bg-white/15 hover:bg-white/25 text-white'
                  }`}
                  title="Gọi số chỉ định (Ctrl+Alt+G)"
                >
                  <Hash className="w-4 h-4" />
                </button>
                <button
                  onClick={() => setCompactBar(true)}
                  className="p-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white"
                  title="Thu gọn thành thanh nổi 400×56px (Ctrl+Alt+M)"
                >
                  <Minimize2 className="w-4 h-4" />
                </button>
                <div className="relative">
                  <button
                    onClick={() => setSubmenuOpen((v) => !v)}
                    className="p-1.5 rounded-lg bg-white/15 hover:bg-white/25 text-white"
                    title="Menu mở rộng"
                  >
                    <MoreVertical className="w-4 h-4" />
                  </button>
                  {submenuOpen && (
                    <div className="absolute right-0 mt-1.5 w-52 bg-white text-slate-900 rounded-xl shadow-2xl border border-slate-200 py-1.5 z-30 text-xs font-bold">
                      <button
                        disabled={isIdle}
                        onClick={() => {
                          setSubmenuOpen(false);
                          setShowCancelModal(true);
                        }}
                        className="w-full px-3.5 py-2 text-left hover:bg-red-50 text-[#DA251D] disabled:opacity-40 flex items-center gap-2"
                      >
                        <XCircle className="w-4 h-4" />
                        Hủy số (chọn lý do)
                      </button>
                      <button
                        disabled={!isIdle}
                        onClick={() => {
                          setSubmenuOpen(false);
                          setShowPauseModal(true);
                        }}
                        className="w-full px-3.5 py-2 text-left hover:bg-amber-50 text-amber-800 disabled:opacity-40 flex items-center gap-2"
                      >
                        <Coffee className="w-4 h-4" />
                        Tạm nghỉ có lý do
                      </button>
                      <button
                        onClick={() => {
                          setSubmenuOpen(false);
                          setShowShortcutsModal(true);
                        }}
                        className="w-full px-3.5 py-2 text-left hover:bg-slate-50 text-slate-700 flex items-center gap-2"
                      >
                        <Keyboard className="w-4 h-4" />
                        Bảng phím tắt
                      </button>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Active Ticket Panel */}
            <div className="p-4 border-b border-slate-200 bg-[#F5F7FA] space-y-3">
              {selectedCounter.status === 'PAUSED' ? (
                <div className="rounded-xl bg-amber-50 border border-[#FF8800] p-4 text-center space-y-2">
                  <p className="text-xs font-extrabold uppercase text-[#431407]">
                    QUẦY ĐANG TẠM NGHỈ
                  </p>
                  <p className="text-sm font-bold text-slate-800">
                    {selectedCounter.pauseReason || 'Tạm nghỉ'}
                  </p>
                  <button
                    onClick={handleResumeCounter}
                    className="w-full py-2.5 rounded-xl bg-[#1B873F] text-white text-xs font-extrabold"
                  >
                    MỞ LẠI QUẦY PHỤC VỤ
                  </button>
                </div>
              ) : curTicket ? (
                <div className="bg-white rounded-xl border border-slate-200 p-3.5 space-y-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span
                        className={`text-[11px] font-extrabold uppercase ${
                          isCalling ? 'text-[#DA251D]' : 'text-[#1B873F]'
                        }`}
                      >
                        {isCalling
                          ? `ĐANG MỜI VÀO QUẦY · LẦN ${curTicket.recallCount}/${maxCalls}`
                          : 'ĐANG PHỤC VỤ'}
                      </span>
                      <p className="font-ticket text-5xl font-bold text-[#DA251D] leading-none mt-1">
                        {curTicket.ticketNumber}
                      </p>
                    </div>
                    <div className="text-right">
                      {curTicket.priorityLevel === 1 && (
                        <span className="inline-block px-2 py-0.5 rounded bg-[#FF8800] text-[#431407] text-[10px] font-extrabold uppercase">
                          ƯU TIÊN V
                        </span>
                      )}
                      {curTicket.priorityLevel === 2 && (
                        <span className="inline-block px-2 py-0.5 rounded bg-[#FFCC00] text-[#0047AB] text-[10px] font-extrabold uppercase">
                          ĐẶT LỊCH
                        </span>
                      )}
                      {curTicket.priorityLevel === 0 && (
                        <span className="inline-block px-2 py-0.5 rounded bg-[#FF8800] text-[#431407] text-[10px] font-extrabold uppercase">
                          {curTicket.isReturned ? 'QUAY LẠI' : 'CHUYỂN ĐẾN'}
                        </span>
                      )}
                      <p className="text-xs font-bold text-slate-800 mt-1">
                        {curTicket.citizenName || 'Khách vãng lai'}
                      </p>
                      <p className="text-[11px] text-slate-500 truncate max-w-[170px]">
                        {curTicket.serviceName}
                      </p>
                    </div>
                  </div>

                  {/* Color-coded SLA Progress Bar (SERVING only per Section 7.2) */}
                  {isServing && slaInfo && (
                    <div className="space-y-1 pt-1">
                      <div className="flex items-center justify-between text-[11px] font-bold">
                        <span className="text-slate-600 flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" />
                          Thời gian xử lý: {formatDurationMMSS(slaInfo.elapsedSec)} /{' '}
                          {curTicket.estimatedMinutes ?? 15}:00
                        </span>
                        {slaInfo.level === 'over' && (
                          <span className="text-[#DA251D] font-extrabold">
                            +{formatDurationMMSS(slaInfo.overtimeSec)}
                          </span>
                        )}
                      </div>
                      <div className="h-2 rounded-full bg-slate-200 overflow-hidden">
                        <div
                          className={`h-full transition-all ${
                            slaInfo.level === 'over'
                              ? 'bg-[#DA251D]'
                              : slaInfo.level === 'warn'
                              ? 'bg-[#FF8800]'
                              : 'bg-[#1B873F]'
                          }`}
                          style={{ width: `${slaInfo.percent}%` }}
                        />
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                <div className="bg-white rounded-xl border border-dashed border-slate-300 p-4 text-center space-y-1">
                  <p className="text-xs font-extrabold uppercase text-slate-500">
                    QUẦY ĐANG TRỐNG
                  </p>
                  <p className="text-xs text-slate-600">
                    Đang chờ: <strong>{privateQueue.length + sharedQueue.length}</strong> lượt
                    {privateQueue.length > 0 && (
                      <span className="text-[#DA251D] font-extrabold">
                        {' '}
                        ({privateQueue.length} hàng riêng ưu tiên)
                      </span>
                    )}
                  </p>
                </div>
              )}

              {/* TRF-04 Undo Transfer Banner (10s window) */}
              {undoTransferInfo && isIdle && (
                <div className="rounded-xl bg-amber-50 border border-[#FF8800] px-3 py-2 flex items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-[#431407]">
                    Vừa chuyển <strong>{undoTransferInfo.ticketNumber}</strong> → Q.
                    {undoTransferInfo.toCounterNumber}
                  </span>
                  <button
                    onClick={handleUndoTransfer}
                    className="px-2.5 py-1 rounded-lg bg-[#431407] text-[#FFCC00] font-extrabold flex items-center gap-1 shrink-0"
                  >
                    <Undo2 className="w-3.5 h-3.5" />
                    Thu hồi ({undoTransferInfo.remaining}s)
                  </button>
                </div>
              )}

              {/* Primary Action CTA: Call Next (Idle) OR Customer Arrived (CALLING) */}
              {isIdle && (
                <button
                  disabled={busy || selectedCounter.status !== 'OPEN' || privateQueue.length + sharedQueue.length === 0}
                  onClick={handleCallNext}
                  className="w-full py-3.5 rounded-xl bg-[#0047AB] hover:bg-[#003580] text-white text-sm font-extrabold shadow-md disabled:opacity-45 flex items-center justify-center gap-2"
                >
                  <BellRing className="w-5 h-5" />
                  GỌI SỐ TIẾP THEO
                </button>
              )}

              {isCalling && (
                <button
                  disabled={busy}
                  onClick={() => handleArrived('staff')}
                  className="w-full py-3.5 rounded-xl bg-[#1B873F] hover:bg-[#156E33] text-white text-sm font-extrabold shadow-md disabled:opacity-45 flex items-center justify-center gap-2"
                >
                  <UserCheck className="w-5 h-5" />
                  KHÁCH ĐÃ ĐẾN · BẮT ĐẦU PHỤC VỤ
                </button>
              )}

              {/* Section 7.2 Lock Matrix + Diagonal Separation */}
              <div className="grid grid-cols-2 gap-2">
                {/* Recall (CALLING only, Yellow/Cobalt + 3 dots + 10s bar) */}
                <button
                  disabled={
                    busy ||
                    !isCalling ||
                    recallCooldownRemaining > 0 ||
                    (curTicket?.recallCount ?? 0) >= maxCalls
                  }
                  onClick={handleRecall}
                  className="relative overflow-hidden py-2.5 px-3 rounded-xl bg-[#FFCC00] hover:bg-[#F2C200] text-[#0047AB] text-xs font-extrabold disabled:opacity-40 flex flex-col items-center justify-center"
                >
                  <span className="flex items-center gap-1.5">
                    <RotateCcw className="w-3.5 h-3.5" />
                    {recallCooldownRemaining > 0
                      ? `Gọi lại (${recallCooldownRemaining}s)`
                      : 'Gọi lại'}
                  </span>
                  {isCalling && curTicket && (
                    <span className="text-[10px] font-bold mt-0.5 tracking-widest">
                      {Array.from({ length: maxCalls })
                        .map((_, i) => (i < curTicket.recallCount ? '●' : '○'))
                        .join('')}{' '}
                      {curTicket.recallCount}/{maxCalls}
                    </span>
                  )}
                  {recallCooldownRemaining > 0 && (
                    <span
                      className="absolute bottom-0 left-0 h-1 bg-[#0047AB] transition-all duration-1000"
                      style={{ width: `${(recallCooldownRemaining / recallGapSec) * 100}%` }}
                    />
                  )}
                </button>

                {/* Skip (CALLING only, Red) */}
                <button
                  disabled={busy || !isCalling}
                  onClick={handleSkipRequest}
                  className="py-2.5 px-3 rounded-xl bg-[#DA251D] hover:bg-[#BE1E17] text-white text-xs font-extrabold disabled:opacity-35 flex items-center justify-center gap-1.5"
                >
                  <SkipForward className="w-4 h-4" />
                  Bỏ qua
                </button>

                {/* Transfer (SERVING only, Orange + dark brown text) */}
                <button
                  disabled={busy || !isServing}
                  onClick={() => {
                    if (otherCounters.length > 0 && !transferTargetId) {
                      setTransferTargetId(otherCounters[0].id);
                    }
                    setShowTransferModal(true);
                  }}
                  className="py-2.5 px-3 rounded-xl bg-[#FF8800] hover:bg-[#EC7E00] text-[#431407] text-xs font-extrabold disabled:opacity-35 flex items-center justify-center gap-1.5"
                >
                  <ArrowRightLeft className="w-4 h-4" />
                  Chuyển quầy
                </button>

                {/* Complete (SERVING only, Green #1B873F) */}
                <button
                  disabled={busy || !isServing}
                  onClick={handleComplete}
                  className="py-2.5 px-3 rounded-xl bg-[#1B873F] hover:bg-[#156E33] text-white text-xs font-extrabold disabled:opacity-35 flex items-center justify-center gap-1.5"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  Hoàn thành
                </button>
              </div>

              {/* Controlled Manual Call Drawer (Section 3.4) */}
              {manualOpen && (
                <div className="bg-white rounded-xl border-2 border-[#0047AB]/30 p-3 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-extrabold text-[#002A66]">
                      Gọi số chỉ định (Kiểm soát vượt lượt)
                    </span>
                    <button
                      onClick={() => setShowKeypad((v) => !v)}
                      className="text-[11px] font-bold text-[#0047AB] underline"
                    >
                      {showKeypad ? 'Ẩn bàn phím' : 'Bàn phím số'}
                    </button>
                  </div>

                  <div className="flex gap-1.5">
                    <input
                      type="text"
                      value={manualQuery}
                      onChange={(e) => setManualQuery(e.target.value)}
                      placeholder="Nhập A-0005 hoặc 5..."
                      className="flex-1 px-3 py-2 rounded-lg border border-slate-300 font-mono text-xs font-bold uppercase focus:outline-none focus:border-[#0047AB]"
                    />
                    <button
                      onClick={() => setManualQuery('')}
                      className="px-2.5 py-2 rounded-lg bg-slate-100 text-slate-600 hover:bg-slate-200"
                    >
                      <Delete className="w-4 h-4" />
                    </button>
                  </div>

                  {showKeypad && (
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap gap-1">
                        {allowedPrefixButtons.map((pref) => (
                          <button
                            key={pref}
                            type="button"
                            onClick={() => setManualQuery(`${pref}-`)}
                            className="px-2.5 py-1 rounded bg-[#0047AB]/10 text-[#0047AB] font-mono text-xs font-extrabold"
                          >
                            {pref}-
                          </button>
                        ))}
                      </div>
                      <div className="grid grid-cols-5 gap-1">
                        {['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'].map((d) => (
                          <button
                            key={d}
                            type="button"
                            onClick={() => setManualQuery((q) => q + d)}
                            className="py-1.5 rounded bg-slate-100 hover:bg-slate-200 font-mono text-xs font-bold"
                          >
                            {d}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {manualPreview && (
                    <div
                      className={`rounded-lg p-2.5 text-xs space-y-2 border ${
                        manualPreview.canCall
                          ? manualPreview.requiresReason
                            ? 'bg-amber-50 border-[#FF8800] text-[#431407]'
                            : 'bg-emerald-50 border-emerald-200 text-[#1B873F]'
                          : 'bg-red-50 border-red-200 text-[#DA251D]'
                      }`}
                    >
                      <div>
                        <p className="font-extrabold">
                          {manualPreview.normalizedNumber} · {manualPreview.statusLabel}
                        </p>
                        <p className="text-[11px] opacity-90">{manualPreview.reasonHint}</p>
                      </div>

                      {manualPreview.canCall && manualPreview.requiresReason && (
                        <select
                          value={manualReason}
                          onChange={(e) => setManualReason(e.target.value)}
                          className="w-full px-2.5 py-1.5 rounded bg-white border border-amber-300 text-xs font-bold text-slate-800"
                        >
                          {MANUAL_CALL_REASONS.map((r) => (
                            <option key={r} value={r}>
                              Lý do: {r}
                            </option>
                          ))}
                        </select>
                      )}

                      {manualPreview.canCall && (
                        <button
                          disabled={busy}
                          onClick={handleExecuteManualCall}
                          className="w-full py-2 rounded-lg bg-[#0047AB] text-white text-xs font-extrabold"
                        >
                          Xác nhận gọi {manualPreview.normalizedNumber}
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* 3 Queue Tabs: Hàng đợi | Chờ nhỡ | Đã phục vụ */}
            <div className="grid grid-cols-3 border-b border-slate-200 text-xs font-extrabold">
              <button
                onClick={() => setQueueTab('waiting')}
                className={`py-2.5 border-b-2 transition-colors ${
                  queueTab === 'waiting'
                    ? 'border-[#0047AB] text-[#0047AB]'
                    : 'border-transparent text-slate-500'
                }`}
              >
                Hàng đợi ({privateQueue.length + sharedQueue.length})
              </button>
              <button
                onClick={() => setQueueTab('pending')}
                className={`py-2.5 border-b-2 transition-colors ${
                  queueTab === 'pending'
                    ? 'border-[#0047AB] text-[#0047AB]'
                    : 'border-transparent text-slate-500'
                }`}
              >
                Chờ nhỡ ({snapshot?.pendingTickets.length ?? 0})
              </button>
              <button
                onClick={() => setQueueTab('handled')}
                className={`py-2.5 border-b-2 transition-colors ${
                  queueTab === 'handled'
                    ? 'border-[#0047AB] text-[#0047AB]'
                    : 'border-transparent text-slate-500'
                }`}
              >
                Đã phục vụ ({counterHandled.length})
              </button>
            </div>

            {/* Queue List Body */}
            <div className="flex-1 max-h-[360px] overflow-y-auto p-3 space-y-2">
              {queueTab === 'waiting' && (
                <>
                  {/* Pinned Private Queue (Class 0: Transfer / Return) */}
                  {privateQueue.length > 0 && (
                    <div className="space-y-1.5 pb-2 border-b border-orange-200">
                      <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#431407] bg-orange-100 px-2 py-1 rounded">
                        HÀNG RIÊNG QUẦY {selectedCounter.counterNumber} (GỌI TRƯỚC)
                      </p>
                      {privateQueue.map((t) => (
                        <div
                          key={t.id}
                          className="rounded-xl bg-orange-50 border border-[#FF8800] px-3 py-2 flex items-center justify-between text-xs"
                        >
                          <div>
                            <span className="font-ticket text-lg font-bold text-[#DA251D]">
                              {t.ticketNumber}
                            </span>
                            <span className="ml-2 font-bold text-[#431407]">
                              {t.isReturned
                                ? `Quay lại từ Q.${t.originCounterNumber ?? '--'}`
                                : `Chuyển từ Q.${t.originCounterNumber ?? '--'}`}
                            </span>
                          </div>
                          <span className="text-[11px] font-bold text-slate-600 truncate max-w-[110px]">
                            {t.citizenName || 'Công dân'}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Shared Department Queue */}
                  {sharedQueue.length === 0 && privateQueue.length === 0 ? (
                    <p className="text-xs text-center text-slate-500 py-8">
                      Hàng đợi trống — chưa có công dân chờ.
                    </p>
                  ) : (
                    sharedQueue.map((t, idx) => {
                      const waitMin = Math.max(
                        0,
                        Math.floor((nowMs - new Date(t.issueTime).getTime()) / 60000),
                      );
                      const isOver30 = waitMin >= 30;
                      return (
                        <div
                          key={t.id}
                          className={`rounded-xl border px-3 py-2 flex items-center justify-between gap-2 text-xs ${
                            isOver30
                              ? 'bg-red-50 border-red-200'
                              : idx === 0
                              ? 'bg-blue-50/60 border-[#0047AB]/30'
                              : 'bg-white border-slate-200'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="text-[10px] font-extrabold text-slate-400">
                                #{idx + 1}
                              </span>
                              <span className="font-ticket text-lg font-bold text-[#002A66]">
                                {t.ticketNumber}
                              </span>
                              {t.isLocked && (
                                <span title="Phiếu đã khóa vị trí bảo vệ (Mục 3.3)">
                                  <Lock className="w-3.5 h-3.5 text-[#0047AB]" />
                                </span>
                              )}
                              {t.priorityLevel === 1 && (
                                <span className="px-1.5 py-0.5 rounded bg-[#FF8800] text-[#431407] text-[10px] font-extrabold">
                                  ƯU TIÊN
                                </span>
                              )}
                              {t.priorityLevel === 2 && (
                                <span className="px-1.5 py-0.5 rounded bg-[#FFCC00] text-[#0047AB] text-[10px] font-extrabold">
                                  ĐẶT LỊCH
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-600 truncate">
                              {t.citizenName || t.serviceName}
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <span
                              className={`font-bold ${
                                isOver30 ? 'text-[#DA251D]' : 'text-slate-600'
                              }`}
                            >
                              Chờ {waitMin}p
                            </span>
                            {t.overtakeCount > 0 && (
                              <span className="block text-[10px] text-slate-400">
                                Đã nhường {t.overtakeCount}/3
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })
                  )}
                </>
              )}

              {queueTab === 'pending' && (
                <>
                  {(snapshot?.pendingTickets ?? []).length === 0 ? (
                    <p className="text-xs text-center text-slate-500 py-8">
                      Không có số phiếu nào trong danh sách Chờ nhỡ.
                    </p>
                  ) : (
                    (snapshot?.pendingTickets ?? []).map((t) => {
                      const elapsedMin = t.skippedAt
                        ? Math.floor((nowMs - new Date(t.skippedAt).getTime()) / 60000)
                        : 0;
                      const remMin = Math.max(0, pendingLimitMin - elapsedMin);
                      return (
                        <div
                          key={t.id}
                          className="rounded-xl border border-slate-200 p-2.5 space-y-2 text-xs"
                        >
                          <div className="flex items-center justify-between">
                            <div>
                              <span className="font-ticket text-lg font-bold text-[#DA251D]">
                                {t.ticketNumber}
                              </span>
                              <span className="ml-2 font-bold text-slate-700">
                                {t.citizenName || t.serviceName}
                              </span>
                            </div>
                            <span className="font-bold text-amber-700">Còn {remMin}p</span>
                          </div>
                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              disabled={busy}
                              onClick={() => handleRestorePending(t.id, 'after3')}
                              className="py-1.5 rounded-lg bg-[#0047AB] text-white text-[11px] font-bold"
                            >
                              Khôi phục (sau 3)
                            </button>
                            <button
                              disabled={busy}
                              onClick={() => handleRestorePending(t.id, 'tail')}
                              className="py-1.5 rounded-lg border border-slate-300 text-slate-700 text-[11px] font-bold"
                            >
                              Xếp cuối hàng
                            </button>
                          </div>
                        </div>
                      );
                    })
                  )}
                </>
              )}

              {queueTab === 'handled' && (
                <>
                  {counterHandled.length === 0 ? (
                    <p className="text-xs text-center text-slate-500 py-8">
                      Chưa có số phiếu nào hoàn tất hôm nay.
                    </p>
                  ) : (
                    counterHandled.slice(0, 20).map((t) => (
                      <div
                        key={t.id}
                        className="rounded-xl border border-slate-200 px-3 py-2 flex items-center justify-between text-xs"
                      >
                        <div className="min-w-0">
                          <span className="font-ticket text-base font-bold text-slate-900">
                            {t.ticketNumber}
                          </span>
                          <span className="ml-2 text-slate-600 truncate">
                            {t.citizenName || t.serviceName}
                          </span>
                          {t.cancelReason && (
                            <p className="text-[10px] text-[#DA251D] truncate">
                              Hủy: {t.cancelReason}
                            </p>
                          )}
                        </div>
                        <span
                          className={`text-[11px] font-extrabold shrink-0 ${
                            t.status === 'COMPLETED'
                              ? 'text-[#1B873F]'
                              : t.status === 'CANCELLED'
                              ? 'text-[#DA251D]'
                              : 'text-amber-700'
                          }`}
                        >
                          {t.status === 'COMPLETED'
                            ? 'Hoàn thành'
                            : t.status === 'CANCELLED'
                            ? 'Đã hủy'
                            : 'Chờ nhỡ'}
                        </span>
                      </div>
                    ))
                  )}
                </>
              )}
            </div>

            {/* Footer Stats Bar (Section 2.6 Privacy: shows Tablet status ONLY, never score!) */}
            <div className="bg-[#F5F7FA] border-t border-slate-200 px-3.5 py-2.5 text-[11px] font-bold text-slate-700 flex flex-wrap items-center justify-between gap-1.5">
              <span>
                Xong: <strong>{selectedCounter.todayCompletedCount ?? 0}</strong> · AHT:{' '}
                <strong>{selectedCounter.todayAvgHandleMinutes ?? 0}p</strong>
              </span>
              <span
                className={
                  (selectedCounter.todayManualCallPercent ?? 0) > (cfg?.manualCallAlertPercent ?? 10)
                    ? 'text-[#DA251D] font-extrabold'
                    : ''
                }
              >
                Chỉ định: {selectedCounter.todayManualCallPercent ?? 0}%
              </span>
              <span>
                Tablet: <strong className="text-[#0047AB]">{feedbackStatusText}</strong>
              </span>
            </div>
          </aside>
        )}
      </div>

      {/* ==================== COMPACT 400×56PX FLOATING BAR (Section 7.1) ==================== */}
      {compactBar && selectedCounter && (
        <div className="fixed bottom-4 right-4 z-40 w-[400px] h-[56px] bg-[#002A66] text-white rounded-2xl shadow-2xl border-2 border-[#FFCC00] px-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[11px] font-extrabold text-[#FFCC00] shrink-0">
              Q.{selectedCounter.counterNumber}
            </span>
            <span className="font-ticket text-2xl font-bold leading-none truncate">
              {curTicket ? curTicket.ticketNumber : 'TRỐNG'}
            </span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {isIdle && (
              <button
                disabled={busy || privateQueue.length + sharedQueue.length === 0}
                onClick={handleCallNext}
                className="px-3 py-1.5 rounded-lg bg-[#0047AB] hover:bg-[#003580] text-xs font-extrabold disabled:opacity-40"
              >
                Gọi tiếp ({privateQueue.length + sharedQueue.length})
              </button>
            )}
            {isCalling && (
              <button
                disabled={busy}
                onClick={() => handleArrived('staff')}
                className="px-3 py-1.5 rounded-lg bg-[#1B873F] text-xs font-extrabold"
              >
                Khách đến
              </button>
            )}
            {isServing && (
              <button
                disabled={busy}
                onClick={handleComplete}
                className="px-3 py-1.5 rounded-lg bg-[#1B873F] text-xs font-extrabold"
              >
                Hoàn thành
              </button>
            )}
            <button
              onClick={() => setCompactBar(false)}
              className="p-1.5 rounded-lg bg-white/15 hover:bg-white/25"
              title="Mở rộng AppBar 400px"
            >
              <Maximize2 className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* ==================== MODAL: EARLY SKIP CONFIRMATION (Section 3.5) ==================== */}
      {showEarlySkipConfirm && curTicket && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center gap-3 text-[#DA251D]">
              <AlertTriangle className="w-6 h-6 shrink-0" />
              <h3 className="text-base font-extrabold">Xác nhận Bỏ qua sớm?</h3>
            </div>
            <p className="text-sm text-slate-700 leading-relaxed">
              Số <strong>{curTicket.ticketNumber}</strong> mới được gọi{' '}
              <strong>
                {curTicket.recallCount}/{maxCalls} lần
              </strong>
              . Theo quy định nên gọi đủ {maxCalls} lần trước khi bỏ qua. Bạn có chắc muốn chuyển số
              này sang danh sách Chờ nhỡ?
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowEarlySkipConfirm(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-700"
              >
                Hủy, tiếp tục mời
              </button>
              <button
                onClick={executeSkip}
                className="px-4 py-2 rounded-xl bg-[#DA251D] text-white text-xs font-extrabold"
              >
                Xác nhận Bỏ qua
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: CANCEL TICKET (Section 3.7) ==================== */}
      {showCancelModal && curTicket && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <h3 className="text-base font-extrabold text-[#DA251D]">
              Hủy số phiếu {curTicket.ticketNumber}
            </h3>
            <p className="text-xs text-slate-600">
              Số bị hủy sẽ không tính vào thời gian xử lý trung bình (CALC-02), không bật màn hình
              đánh giá và được thống kê theo lý do.
            </p>
            <div className="space-y-1.5">
              {CANCEL_REASONS.map((r) => (
                <label
                  key={r}
                  className={`flex items-center gap-2.5 p-2.5 rounded-xl border text-xs font-bold cursor-pointer ${
                    cancelReason === r
                      ? 'border-[#DA251D] bg-red-50 text-[#DA251D]'
                      : 'border-slate-200 text-slate-700'
                  }`}
                >
                  <input
                    type="radio"
                    name="cancelReason"
                    checked={cancelReason === r}
                    onChange={() => setCancelReason(r)}
                  />
                  {r}
                </label>
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowCancelModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold"
              >
                Đóng
              </button>
              <button
                disabled={busy}
                onClick={handleCancelTicket}
                className="px-4 py-2 rounded-xl bg-[#DA251D] text-white text-xs font-extrabold"
              >
                Xác nhận Hủy số
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: TRANSFER INTER-COUNTER (Section 3.9) ==================== */}
      {showTransferModal && curTicket && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <h3 className="text-base font-extrabold text-[#002A66]">
              Chuyển quầy liên thông · {curTicket.ticketNumber}
            </h3>

            {curTicket.originCounterId && curTicket.originCounterId !== selectedCounter?.id && (
              <button
                disabled={busy}
                onClick={() => handleTransferSubmit(true, curTicket.originCounterId!)}
                className="w-full py-3 px-4 rounded-xl bg-[#FF8800] text-[#431407] text-xs font-extrabold flex items-center justify-between"
              >
                <span>
                  Chuyển QUAY LẠI Quầy gốc {curTicket.originCounterNumber} (Hạng 0 — Gọi ngay)
                </span>
                <ChevronRight className="w-4 h-4" />
              </button>
            )}

            <div className="space-y-2">
              <label className="block text-xs font-bold text-slate-700">Chọn quầy đích</label>
              <select
                value={transferTargetId}
                onChange={(e) => setTransferTargetId(Number(e.target.value))}
                className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs font-bold"
              >
                {otherCounters.map((c) => (
                  <option key={c.id} value={c.id}>
                    Quầy {c.counterNumber} — {c.departmentName} ({c.staffName})
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={transferNote}
                onChange={(e) => setTransferNote(e.target.value)}
                placeholder="Ghi chú liên thông (VD: Nộp thuế đất đai xong quay lại)..."
                className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowTransferModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold"
              >
                Hủy
              </button>
              <button
                disabled={busy}
                onClick={() => handleTransferSubmit(false)}
                className="px-4 py-2 rounded-xl bg-[#0047AB] text-white text-xs font-extrabold"
              >
                Chuyển quầy ngay
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: PAUSE COUNTER WITH REASON & DURATION ==================== */}
      {showPauseModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <h3 className="text-base font-extrabold text-[#002A66]">
              Tạm nghỉ Quầy {selectedCounter?.counterNumber}
            </h3>
            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Lý do tạm nghỉ</label>
                <select
                  value={pauseReason}
                  onChange={(e) => setPauseReason(e.target.value)}
                  className="w-full px-3 py-2.5 rounded-xl border border-slate-300 text-xs font-bold"
                >
                  {PAUSE_REASONS.map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Thời gian dự kiến mở lại
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {[10, 15, 30].map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setPauseMinutes(m)}
                      className={`py-2 rounded-xl border text-xs font-extrabold ${
                        pauseMinutes === m
                          ? 'bg-[#0047AB] border-[#0047AB] text-white'
                          : 'bg-white border-slate-300 text-slate-700'
                      }`}
                    >
                      {m} phút
                    </button>
                  ))}
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowPauseModal(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold"
              >
                Đóng
              </button>
              <button
                disabled={busy}
                onClick={handlePauseConfirm}
                className="px-4 py-2 rounded-xl bg-[#FF8800] text-[#431407] text-xs font-extrabold"
              >
                Xác nhận tạm nghỉ
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ==================== MODAL: KEYBOARD SHORTCUTS (Section 7.4) ==================== */}
      {showShortcutsModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <h3 className="text-base font-extrabold text-[#002A66]">
              Phím tắt thao tác nhanh (Staff AppBar)
            </h3>
            <div className="divide-y divide-slate-100 text-xs">
              {[
                ['Ctrl + Alt + N', 'Gọi số tiếp theo'],
                ['Ctrl + Alt + D', 'Xác nhận Khách đã đến (CALLING → SERVING)'],
                ['Ctrl + Alt + R', 'Gọi lại (sau giãn cách 10s)'],
                ['Ctrl + Alt + B', 'Bỏ qua sang Chờ nhỡ'],
                ['Ctrl + Alt + C', 'Chuyển quầy liên thông'],
                ['Ctrl + Alt + H', 'Hoàn thành phục vụ'],
                ['Ctrl + Alt + G', 'Mở / Đóng Gọi số chỉ định'],
                ['Ctrl + Alt + M', 'Thu gọn / Mở rộng thanh nổi 400×56px'],
              ].map(([k, desc]) => (
                <div key={k} className="py-2 flex items-center justify-between gap-2">
                  <span className="text-slate-700 font-semibold">{desc}</span>
                  <kbd className="px-2 py-0.5 rounded bg-slate-100 border border-slate-300 font-mono font-bold text-[#0047AB]">
                    {k}
                  </kbd>
                </div>
              ))}
            </div>
            <div className="flex justify-end">
              <button
                onClick={() => setShowShortcutsModal(false)}
                className="px-4 py-2 rounded-xl bg-[#0047AB] text-white text-xs font-extrabold"
              >
                Đã hiểu
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
