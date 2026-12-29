import React, { useCallback, useEffect, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { LogIn, LogOut } from 'lucide-react';
import { auth, logOut, signInWithGoogle } from './lib/firebase';
import { useQmsSocket } from './lib/qms-ws';
import KioskView from './components/KioskView';
import MobileBookingView from './components/MobileBookingView';
import StaffConsoleView from './components/StaffConsoleView';
import LobbyTvView from './components/LobbyTvView';
import CounterDisplayView from './components/CounterDisplayView';
import FeedbackTabletView from './components/FeedbackTabletView';
import AdminDashboardView from './components/AdminDashboardView';
import type {
  CallAnnouncementEvent,
  SiteDTO,
  SiteSnapshotDTO,
  TouchpointView,
} from './types/qms';

const NAV_ITEMS: Array<{ id: TouchpointView; label: string }> = [
  { id: 'kiosk', label: 'Kiosk Lấy Số' },
  { id: 'mobile', label: 'Đặt Lịch QR' },
  { id: 'staff', label: 'Cán Bộ Quầy' },
  { id: 'lobby-tv', label: 'TV Sảnh' },
  { id: 'counter-display', label: 'Màn Quầy' },
  { id: 'feedback-tablet', label: 'Đánh Giá' },
  { id: 'admin', label: 'Quản Trị' },
];

function getInitialUrlParams(): {
  view: TouchpointView;
  siteParam: string | null;
  counterParam: string | null;
} {
  if (typeof window === 'undefined') {
    return { view: 'kiosk', siteParam: null, counterParam: null };
  }
  const params = new URLSearchParams(window.location.search);
  const v = params.get('view') as TouchpointView | null;
  const view = v && NAV_ITEMS.some((i) => i.id === v) ? v : 'kiosk';
  return {
    view,
    siteParam: params.get('site'),
    counterParam: params.get('counter'),
  };
}

export default function App() {
  const initialParams = getInitialUrlParams();
  const [activeView, setActiveView] = useState<TouchpointView>(initialParams.view);
  const [sites, setSites] = useState<SiteDTO[]>([]);
  const [activeSiteId, setActiveSiteId] = useState<number>(0);
  const [activeCounterId, setActiveCounterId] = useState<number | null>(null);
  const [pendingCounterParam, setPendingCounterParam] = useState<string | null>(
    initialParams.counterParam,
  );
  const [snapshot, setSnapshot] = useState<SiteSnapshotDTO | null>(null);
  const [latestCall, setLatestCall] = useState<CallAnnouncementEvent | null>(null);
  const [adminRefreshSignal, setAdminRefreshSignal] = useState(0);
  const [pendingQrCode, setPendingQrCode] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [loadingSites, setLoadingSites] = useState(true);
  const [initError, setInitError] = useState<string | null>(null);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setUser(u);
    });
    return () => unsub();
  }, []);

  const loadSites = useCallback(async () => {
    try {
      const res = await fetch('/api/sites');
      if (!res.ok) throw new Error('Không thể tải danh sách Trung tâm hành chính.');
      const data = await res.json();
      const list: SiteDTO[] = Array.isArray(data.sites) ? data.sites : [];
      setSites(list);
      setActiveSiteId((prev) => {
        if (prev && list.some((s) => s.id === prev)) return prev;
        if (initialParams.siteParam) {
          const matched = list.find(
            (s) =>
              s.siteCode.toUpperCase() === initialParams.siteParam!.toUpperCase() ||
              String(s.id) === initialParams.siteParam,
          );
          if (matched) return matched.id;
        }
        return list[0]?.id ?? 0;
      });
      setInitError(null);
    } catch (err) {
      setInitError(err instanceof Error ? err.message : 'Lỗi kết nối máy chủ QMS.');
    } finally {
      setLoadingSites(false);
    }
  }, [initialParams.siteParam]);

  useEffect(() => {
    loadSites();
  }, [loadSites]);

  const loadSnapshot = useCallback(async (siteId: number) => {
    if (!siteId) return;
    try {
      const res = await fetch(`/api/sites/${siteId}/snapshot`);
      if (!res.ok) return;
      const data: SiteSnapshotDTO = await res.json();
      setSnapshot(data);
    } catch {
      // Handled gracefully by WebSocket reconnect
    }
  }, []);

  useEffect(() => {
    if (activeSiteId) {
      setActiveCounterId(null);
      loadSnapshot(activeSiteId);
    }
  }, [activeSiteId, loadSnapshot]);

  // Apply ?counter=01 URL parameter once snapshot loads (Appendix Section 2.5)
  useEffect(() => {
    if (!pendingCounterParam || !snapshot) return;
    const matched = snapshot.counters.find(
      (c) =>
        c.counterNumber === pendingCounterParam.padStart(2, '0') ||
        String(c.id) === pendingCounterParam,
    );
    if (matched) {
      setActiveCounterId(matched.id);
    }
    setPendingCounterParam(null);
  }, [pendingCounterParam, snapshot]);

  // Real-time WebSocket Subscription (<0.5s push from Server -> all touchpoints)
  const { connected } = useQmsSocket({
    siteId: activeSiteId || undefined,
    channel: activeView === 'admin' ? 'admin' : 'site',
    onSnapshot: (snap) => {
      setSnapshot(snap);
    },
    onTicketCalled: (event) => {
      setLatestCall(event);
    },
    onFeedbackPrompt: () => {
      if (activeSiteId) loadSnapshot(activeSiteId);
    },
    onAdminRefresh: () => {
      setAdminRefreshSignal((n) => n + 1);
    },
  });

  const handleSelectSite = (siteId: number) => {
    setActiveSiteId(siteId);
  };

  const handleSendQrToKiosk = (bookingCode: string, siteId: number) => {
    setActiveSiteId(siteId);
    setPendingQrCode(bookingCode);
    setActiveView('kiosk');
  };

  const handleSignIn = async () => {
    try {
      await signInWithGoogle();
    } catch (err) {
      console.error('Google sign-in failed:', err);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F5F7FA] text-slate-900">
      {/* Official 3-Zone Top Navigation Bar */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <button
            onClick={() => setActiveView('kiosk')}
            className="text-base sm:text-lg font-extrabold tracking-tight text-[#0047AB] whitespace-nowrap shrink-0 text-left"
          >
            QMS Hành Chính Công
          </button>

          <nav className="flex items-center gap-4 lg:gap-6 overflow-x-auto no-scrollbar">
            {NAV_ITEMS.map((item) => {
              const active = activeView === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveView(item.id)}
                  className={`py-2 text-xs sm:text-sm font-semibold whitespace-nowrap shrink-0 border-b-2 transition-colors ${
                    active
                      ? 'border-[#0047AB] text-[#0047AB]'
                      : 'border-transparent text-slate-600 hover:text-slate-950'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center shrink-0">
            {user ? (
              <button
                onClick={() => logOut()}
                className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-slate-300 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                title={user.email ?? ''}
              >
                <LogOut className="w-3.5 h-3.5" />
                Đăng xuất
              </button>
            ) : (
              <button
                onClick={handleSignIn}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0047AB] hover:bg-[#003580] text-white text-xs font-bold whitespace-nowrap shrink-0 transition-colors"
              >
                <LogIn className="w-3.5 h-3.5" />
                Đăng nhập
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1">
        {loadingSites ? (
          <div className="max-w-3xl mx-auto py-24 text-center space-y-3">
            <div className="mx-auto w-10 h-10 rounded-full border-4 border-[#0047AB]/20 border-t-[#0047AB] animate-spin" />
            <p className="text-sm font-semibold text-slate-600">
              Đang khởi tạo dữ liệu Hệ thống QMS Đa điểm (TP.HCM · Bình Dương · Bà Rịa - Vũng Tàu)...
            </p>
          </div>
        ) : initError ? (
          <div className="max-w-xl mx-auto my-16 bg-white rounded-2xl border border-red-200 p-8 text-center space-y-4">
            <p className="text-base font-bold text-[#DA251D]">{initError}</p>
            <button
              onClick={loadSites}
              className="px-5 py-2.5 rounded-xl bg-[#0047AB] text-white text-sm font-bold hover:bg-[#003580]"
            >
              Thử kết nối lại
            </button>
          </div>
        ) : (
          <>
            {activeView === 'kiosk' && (
              <KioskView
                sites={sites}
                activeSiteId={activeSiteId}
                onSelectSite={handleSelectSite}
                snapshot={snapshot}
                pendingQrCode={pendingQrCode}
                onConsumePendingQr={() => setPendingQrCode(null)}
                connected={connected}
              />
            )}

            {activeView === 'mobile' && (
              <MobileBookingView sites={sites} onSendQrToKiosk={handleSendQrToKiosk} />
            )}

            {activeView === 'staff' && (
              <StaffConsoleView
                sites={sites}
                activeSiteId={activeSiteId}
                onSelectSite={handleSelectSite}
                activeCounterId={activeCounterId}
                onSelectCounter={setActiveCounterId}
                snapshot={snapshot}
                onRefresh={() => loadSnapshot(activeSiteId)}
                connected={connected}
              />
            )}

            {activeView === 'lobby-tv' && (
              <LobbyTvView
                sites={sites}
                activeSiteId={activeSiteId}
                onSelectSite={handleSelectSite}
                snapshot={snapshot}
                latestCall={latestCall}
                connected={connected}
              />
            )}

            {activeView === 'counter-display' && (
              <CounterDisplayView
                sites={sites}
                activeSiteId={activeSiteId}
                onSelectSite={handleSelectSite}
                activeCounterId={activeCounterId}
                onSelectCounter={setActiveCounterId}
                snapshot={snapshot}
                connected={connected}
              />
            )}

            {activeView === 'feedback-tablet' && (
              <FeedbackTabletView
                sites={sites}
                activeSiteId={activeSiteId}
                onSelectSite={handleSelectSite}
                activeCounterId={activeCounterId}
                onSelectCounter={setActiveCounterId}
                snapshot={snapshot}
                onRefresh={() => loadSnapshot(activeSiteId)}
                connected={connected}
              />
            )}

            {activeView === 'admin' && (
              <AdminDashboardView
                sites={sites}
                isAuthenticated={Boolean(user)}
                userEmail={user?.email ?? null}
                onSignIn={handleSignIn}
                refreshSignal={adminRefreshSignal}
                onSitesChanged={loadSites}
              />
            )}
          </>
        )}
      </main>
    </div>
  );
}
