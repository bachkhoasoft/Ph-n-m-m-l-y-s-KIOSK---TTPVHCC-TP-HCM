import React, { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import * as XLSX from 'xlsx';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  Lock,
  Mail,
  Printer,
  RefreshCw,
  Save,
  Settings,
  Shield,
  Star,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { authFetch } from '../lib/firebase';
import type { DashboardAnalyticsDTO, SiteDTO, SystemConfigDTO } from '../types/qms';

interface AdminDashboardViewProps {
  sites: SiteDTO[];
  isAuthenticated: boolean;
  userEmail: string | null;
  onSignIn: () => void;
  refreshSignal: number;
  onSitesChanged: () => void;
}

type AdminTab = 'monitor' | 'performance' | 'traffic' | 'config';

export default function AdminDashboardView({
  sites,
  isAuthenticated,
  userEmail,
  onSignIn,
  refreshSignal,
  onSitesChanged,
}: AdminDashboardViewProps) {
  const [activeTab, setActiveTab] = useState<AdminTab>('monitor');
  const [roleScope, setRoleScope] = useState<'SUPER_ADMIN' | 'SITE_ADMIN'>('SUPER_ADMIN');
  const [siteFilter, setSiteFilter] = useState<number | 'ALL'>('ALL');
  const [analytics, setAnalytics] = useState<DashboardAnalyticsDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [configDraft, setConfigDraft] = useState<SystemConfigDTO | null>(null);
  const [marqueeDrafts, setMarqueeDrafts] = useState<Record<number, string>>({});
  const [urgentDrafts, setUrgentDrafts] = useState<Record<number, string>>({});
  const [emergencyViDrafts, setEmergencyViDrafts] = useState<Record<number, string>>({});
  const [emergencyEnDrafts, setEmergencyEnDrafts] = useState<Record<number, string>>({});
  const [saveMessage, setSaveMessage] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [saving, setSaving] = useState(false);

  const effectiveSiteId =
    roleScope === 'SITE_ADMIN'
      ? typeof siteFilter === 'number'
        ? siteFilter
        : sites[0]?.id
      : siteFilter === 'ALL'
      ? undefined
      : siteFilter;

  const fetchAnalytics = useCallback(async () => {
    try {
      const qs = effectiveSiteId ? `?siteId=${effectiveSiteId}` : '';
      const res = await fetch(`/api/admin/analytics${qs}`);
      if (!res.ok) return;
      const data: DashboardAnalyticsDTO = await res.json();
      setAnalytics(data);
      setConfigDraft((prev) => prev ?? data.config);
    } finally {
      setLoading(false);
    }
  }, [effectiveSiteId]);

  useEffect(() => {
    fetchAnalytics();
  }, [fetchAnalytics, refreshSignal]);

  // Auto-refresh every 10 seconds per SRS Section VII.1.1
  useEffect(() => {
    const timer = setInterval(fetchAnalytics, 10000);
    return () => clearInterval(timer);
  }, [fetchAnalytics]);

  useEffect(() => {
    const nextMarquee: Record<number, string> = {};
    const nextUrgent: Record<number, string> = {};
    const nextEmVi: Record<number, string> = {};
    const nextEmEn: Record<number, string> = {};
    for (const s of sites) {
      nextMarquee[s.id] = s.marqueeText;
      nextUrgent[s.id] = s.urgentMarquee ?? '';
      nextEmVi[s.id] = s.emergencyAlertVi ?? '';
      nextEmEn[s.id] = s.emergencyAlertEn ?? '';
    }
    setMarqueeDrafts(nextMarquee);
    setUrgentDrafts(nextUrgent);
    setEmergencyViDrafts(nextEmVi);
    setEmergencyEnDrafts(nextEmEn);
  }, [sites]);

  const handleSaveConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!configDraft) return;
    if (!isAuthenticated) {
      setSaveMessage({
        type: 'err',
        text: 'Vui lòng đăng nhập tài khoản Google Quản trị để lưu thay đổi cấu hình hệ thống.',
      });
      return;
    }
    setSaving(true);
    setSaveMessage(null);
    try {
      const res = await authFetch('/api/admin/config', {
        method: 'PUT',
        body: JSON.stringify(configDraft),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không thể lưu cấu hình.');
      setConfigDraft(data.config);
      setSaveMessage({ type: 'ok', text: 'Đã lưu tham số cấu hình động vào Cloud SQL.' });
      fetchAnalytics();
    } catch (err) {
      setSaveMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Lỗi lưu cấu hình.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleToggleSiteOffline = async (siteId: number, nextOffline: boolean) => {
    if (!isAuthenticated) {
      setSaveMessage({
        type: 'err',
        text: 'Vui lòng đăng nhập tài khoản Quản trị để chuyển đổi Chế độ Dự phòng Offline.',
      });
      return;
    }
    setSaveMessage(null);
    try {
      const res = await authFetch(`/api/admin/sites/${siteId}/offline`, {
        method: 'PATCH',
        body: JSON.stringify({ isOfflineMode: nextOffline }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Thao tác thất bại.');
      setSaveMessage({
        type: 'ok',
        text: nextOffline
          ? `Đã kích hoạt Chế độ Dự phòng Offline (Local Edge) cho ${data.site.siteName}. Kiosk đã tự ẩn nút QR Online.`
          : `Đã khôi phục kết nối Cloud & đồng bộ dữ liệu cho ${data.site.siteName}.`,
      });
      onSitesChanged();
      fetchAnalytics();
    } catch (err) {
      setSaveMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Lỗi cập nhật trạng thái mạng.',
      });
    }
  };

  const handleSaveMarquee = async (siteId: number) => {
    if (!isAuthenticated) {
      setSaveMessage({
        type: 'err',
        text: 'Vui lòng đăng nhập tài khoản Quản trị để cập nhật thông báo chân trang TV.',
      });
      return;
    }
    try {
      const res = await authFetch(`/api/admin/sites/${siteId}/marquee`, {
        method: 'PATCH',
        body: JSON.stringify({ marqueeText: marqueeDrafts[siteId] }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không thể lưu thông báo TV.');
      setSaveMessage({ type: 'ok', text: 'Đã cập nhật dòng chữ chạy TV Sảnh tức thời.' });
      onSitesChanged();
    } catch (err) {
      setSaveMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Lỗi lưu thông báo TV.',
      });
    }
  };

  const handleSaveSiteAlerts = async (
    siteId: number,
    override?: { urgentMarquee?: string | null; emergencyAlertVi?: string | null; emergencyAlertEn?: string | null },
  ) => {
    if (!isAuthenticated) {
      setSaveMessage({
        type: 'err',
        text: 'Vui lòng đăng nhập tài khoản Quản trị để phát/tắt thông báo khẩn cấp TV.',
      });
      return;
    }
    try {
      const payload = override ?? {
        urgentMarquee: urgentDrafts[siteId] || null,
        emergencyAlertVi: emergencyViDrafts[siteId] || null,
        emergencyAlertEn: emergencyEnDrafts[siteId] || null,
      };
      const res = await authFetch(`/api/admin/sites/${siteId}/alerts`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không thể cập nhật thông báo khẩn.');
      setSaveMessage({ type: 'ok', text: 'Đã cập nhật cảnh báo TV Sảnh tức thời.' });
      onSitesChanged();
    } catch (err) {
      setSaveMessage({
        type: 'err',
        text: err instanceof Error ? err.message : 'Lỗi cập nhật cảnh báo TV.',
      });
    }
  };

  const handleExportExcel = () => {
    if (!analytics) return;
    const wb = XLSX.utils.book_new();

    const summarySheet = XLSX.utils.json_to_sheet([
      {
        'Khu vực':
          effectiveSiteId
            ? sites.find((s) => s.id === effectiveSiteId)?.siteName ?? ''
            : 'Toàn hệ thống (3 Trung tâm)',
        'Tổng số phiếu cấp': analytics.summary.totalIssued,
        'Đang chờ': analytics.summary.waiting,
        'Đang phục vụ': analytics.summary.serving,
        'Đã hoàn thành': analytics.summary.completed,
        'Hủy / Bỏ qua': analytics.summary.missedOrCancelled,
        'AWT - Chờ TB (phút)': analytics.summary.avgWaitMinutes,
        'AHT - Xử lý TB (phút)': analytics.summary.avgHandleMinutes,
        'Hài lòng tại quầy (/5.0)': analytics.summary.avgRating,
        'Tỷ lệ hài lòng 4-5 (%)': analytics.summary.satisfiedPercent,
        'Tỷ lệ không đánh giá (%)': analytics.summary.noRatingPercent,
        'Nghi bấm hộ (<1s)': analytics.summary.suspectedProxyCount,
        'Tỷ lệ gọi chỉ định (%)': analytics.summary.manualCallPercent,
      },
    ]);
    XLSX.utils.book_append_sheet(wb, summarySheet, 'Tong_Quan');

    const staffSheet = XLSX.utils.json_to_sheet(
      analytics.staffPerformance.map((s) => ({
        'Khu vực': s.siteCode,
        'Quầy': s.counterNumber,
        'Mã cán bộ': s.staffCode,
        'Họ tên cán bộ': s.staffName,
        'Đơn vị': s.departmentName,
        'Tổng số gọi': s.totalCalled,
        'Hoàn thành': s.totalCompleted,
        'AHT (phút)': s.avgHandleMinutes,
        'Giờ làm việc': s.workingHours,
        'Hiệu suất (%)': s.efficiencyPercent,
        'Gọi chỉ định': s.manualCallCount,
        'Tỷ lệ gọi chỉ định (%)': s.manualCallPercent,
        'Đánh giá kém (1-2)': s.poorRatingsCount,
        'Hài lòng TB (/5)': s.avgRating,
      })),
    );
    XLSX.utils.book_append_sheet(wb, staffSheet, 'Hieu_Suat_Can_Bo');

    const svcSheet = XLSX.utils.json_to_sheet(
      analytics.serviceWaitStats.map((svc) => ({
        'Mã đầu số': svc.prefix,
        'Nhóm thủ tục': svc.serviceName,
        'Tổng phiếu phát': svc.totalIssued,
        'Chờ TB - AWT (phút)': svc.avgWaitMinutes,
        'SLA tiêu chuẩn (phút)': svc.slaMinutes,
      })),
    );
    XLSX.utils.book_append_sheet(wb, svcSheet, 'Chat_Luong_SLA');

    if (analytics.cancelReasonStats.length > 0) {
      const cancelSheet = XLSX.utils.json_to_sheet(
        analytics.cancelReasonStats.map((c) => ({
          'Lý do hủy số': c.reason,
          'Số lượng': c.count,
        })),
      );
      XLSX.utils.book_append_sheet(wb, cancelSheet, 'Thong_Ke_Huy_So');
    }

    const dateTag = new Date().toISOString().slice(0, 10);
    XLSX.writeFile(wb, `Bao_Cao_QMS_HanhChinhCong_${dateTag}.xlsx`);
  };

  const summary = analytics?.summary;
  const isWaitingAlert =
    summary ? summary.waiting >= summary.waitingAlertThreshold : false;

  return (
    <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-6 space-y-6">
      {/* Header + Multi-Site Scoping Controls (SRS IV.6.3) */}
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-xl font-bold text-slate-900">
            Dashboard Quản Trị &amp; Báo Cáo Đa Điểm (QMS v2.1.1)
          </h1>
          <p className="text-sm text-slate-600 mt-0.5">
            Giám sát trực tuyến 3 Trung tâm · Mức độ hài lòng tại quầy (tham khảo SIPAS) · Làm mới mỗi 10 giây
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {/* RBAC Scope Switcher */}
          <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-lg">
            <button
              onClick={() => {
                setRoleScope('SUPER_ADMIN');
                setSiteFilter('ALL');
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                roleScope === 'SUPER_ADMIN'
                  ? 'bg-[#0047AB] text-white shadow-sm'
                  : 'text-slate-700 hover:text-slate-950'
              }`}
            >
              Super Admin
            </button>
            <button
              onClick={() => {
                setRoleScope('SITE_ADMIN');
                if (siteFilter === 'ALL' && sites[0]) setSiteFilter(sites[0].id);
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 ${
                roleScope === 'SITE_ADMIN'
                  ? 'bg-[#0047AB] text-white shadow-sm'
                  : 'text-slate-700 hover:text-slate-950'
              }`}
            >
              Site Admin
            </button>
          </div>

          {/* Site Dropdown Filter (SRS IV.6.3) */}
          <select
            value={siteFilter === 'ALL' ? 'ALL' : String(siteFilter)}
            onChange={(e) => {
              const v = e.target.value;
              setSiteFilter(v === 'ALL' ? 'ALL' : Number(v));
            }}
            className="h-10 px-3 rounded-lg border border-slate-300 bg-white text-sm font-semibold text-slate-800"
          >
            {roleScope === 'SUPER_ADMIN' && <option value="ALL">Tất cả 03 Khu vực</option>}
            {sites.map((s) => (
              <option key={s.id} value={s.id}>
                {s.siteCode} — {s.siteName}
              </option>
            ))}
          </select>

          <button
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold whitespace-nowrap shrink-0"
          >
            <FileSpreadsheet className="w-4 h-4" />
            Xuất Excel (.xlsx)
          </button>

          <button
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 h-10 px-3.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-bold whitespace-nowrap shrink-0"
          >
            <Printer className="w-4 h-4" />
            In / PDF
          </button>

          <button
            onClick={fetchAnalytics}
            className="inline-flex items-center justify-center w-10 h-10 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700"
            title="Làm mới ngay"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Sub-Navigation Tabs */}
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-3">
        {[
          { id: 'monitor', label: 'Giám sát Trung tâm & Heatmap' },
          { id: 'performance', label: 'Hiệu suất & Hài lòng tại quầy' },
          { id: 'traffic', label: 'Lưu lượng & Dự báo' },
          { id: 'config', label: 'Cấu hình Tham số động & Cảnh báo TV' },
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => setActiveTab(tab.id as AdminTab)}
            className={`px-4 py-2 rounded-lg text-sm font-semibold transition-colors whitespace-nowrap shrink-0 ${
              activeTab === tab.id
                ? 'bg-[#0047AB] text-white'
                : 'text-slate-600 hover:text-slate-950 hover:bg-slate-200/60'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {saveMessage && (
        <div
          className={`rounded-xl px-4 py-3 text-sm font-semibold border flex items-center gap-2.5 ${
            saveMessage.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-[#DA251D]'
          }`}
        >
          {saveMessage.type === 'ok' ? (
            <CheckCircle2 className="w-5 h-5 shrink-0" />
          ) : (
            <AlertTriangle className="w-5 h-5 shrink-0" />
          )}
          <span>{saveMessage.text}</span>
        </div>
      )}

      {loading && !analytics ? (
        <div className="py-20 text-center text-sm text-slate-500">
          Đang tải số liệu thời gian thực từ Cloud SQL...
        </div>
      ) : (
        analytics && (
          <>
            {/* TAB 1: REAL-TIME MONITORING & COUNTER HEATMAP */}
            {activeTab === 'monitor' && (
              <div className="space-y-6">
                {/* 5 Key Metrics Cards (SRS IV.6.1.1) */}
                <div className="grid grid-cols-2 lg:grid-cols-5 gap-4">
                  <div className="bg-white rounded-2xl border border-slate-200 p-5">
                    <div className="text-xs font-semibold text-slate-500">Tổng phiếu cấp hôm nay</div>
                    <div className="font-ticket text-4xl font-bold text-[#0047AB] mt-2">
                      {summary!.totalIssued}
                    </div>
                    <div className="text-xs text-slate-500 mt-1 tabular-nums">
                      AWT: {summary!.avgWaitMinutes}p · AHT: {summary!.avgHandleMinutes}p
                    </div>
                  </div>

                  <div
                    className={`rounded-2xl border p-5 ${
                      isWaitingAlert
                        ? 'bg-red-50 border-[#DA251D]'
                        : 'bg-white border-slate-200'
                    }`}
                  >
                    <div className="text-xs font-semibold text-slate-600 flex items-center justify-between">
                      <span>Đang chờ (Waiting)</span>
                      {isWaitingAlert && (
                        <span className="text-[11px] font-bold text-[#DA251D]">VƯỢT NGƯỠNG</span>
                      )}
                    </div>
                    <div
                      className={`font-ticket text-4xl font-bold mt-2 ${
                        isWaitingAlert ? 'text-[#DA251D]' : 'text-[#FF8800]'
                      }`}
                    >
                      {summary!.waiting}
                    </div>
                    <div className="text-xs text-slate-500 mt-1 tabular-nums">
                      Ngưỡng cảnh báo: &gt;{summary!.waitingAlertThreshold} phiếu
                    </div>
                  </div>

                  <div className="bg-white rounded-2xl border border-slate-200 p-5">
                    <div className="text-xs font-semibold text-slate-500">Đang phục vụ (Serving)</div>
                    <div className="font-ticket text-4xl font-bold text-emerald-700 mt-2">
                      {summary!.serving}
                    </div>
                    <div className="text-xs text-slate-500 mt-1">
                      Tại các quầy đang mở
                    </div>
                  </div>

                  <div className="bg-white rounded-2xl border border-slate-200 p-5">
                    <div className="text-xs font-semibold text-slate-500">Đã hoàn thành</div>
                    <div className="font-ticket text-4xl font-bold text-slate-900 mt-2">
                      {summary!.completed}
                    </div>
                    <div className="text-xs text-slate-500 mt-1 tabular-nums">
                      Hài lòng (4–5): <strong className="text-[#1B873F]">{summary!.satisfiedPercent}%</strong> · {summary!.avgRating}/5
                    </div>
                  </div>

                  <div
                    className={`rounded-2xl border p-5 ${
                      summary!.manualCallPercent > (analytics.config.manualCallAlertPercent ?? 10) &&
                      summary!.manualCallCount > 0
                        ? 'bg-red-50 border-[#DA251D]'
                        : 'bg-white border-slate-200'
                    }`}
                  >
                    <div className="text-xs font-semibold text-slate-500">Gọi chỉ định &amp; Hủy/Nhỡ</div>
                    <div className="font-ticket text-4xl font-bold text-slate-800 mt-2">
                      {summary!.manualCallPercent}%
                    </div>
                    <div className="text-xs text-slate-500 mt-1 tabular-nums">
                      {summary!.manualCallCount} lượt vượt · Hủy/Nhỡ: {summary!.missedOrCancelled}
                    </div>
                  </div>
                </div>

                {/* v2.1.1 Quality & Audit Strip */}
                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="bg-white rounded-2xl border border-slate-200 p-4 flex items-center justify-between">
                    <div>
                      <p className="text-xs font-bold text-slate-500">Không đánh giá (Hết 15s)</p>
                      <p className="font-ticket text-2xl font-bold text-slate-900 mt-0.5">
                        {summary!.noRatingCount} lượt ({summary!.noRatingPercent}%)
                      </p>
                    </div>
                    <span className="text-xs font-semibold text-slate-500">Ghi nhận mức 0</span>
                  </div>
                  <div className="bg-white rounded-2xl border border-slate-200 p-4 flex items-center justify-between">
                    <div>
                      <p className="text-xs font-bold text-slate-500">Nghi bấm hộ (&lt;{analytics.config.proxyThresholdMs}ms)</p>
                      <p className={`font-ticket text-2xl font-bold mt-0.5 ${summary!.suspectedProxyCount > 0 ? 'text-[#DA251D]' : 'text-[#1B873F]'}`}>
                        {summary!.suspectedProxyCount} phiếu
                      </p>
                    </div>
                    <span className="text-xs font-semibold text-slate-500">Cờ kiểm tra chéo</span>
                  </div>
                  <div className="bg-white rounded-2xl border border-slate-200 p-4">
                    <p className="text-xs font-bold text-slate-500">Thống kê Hủy số theo lý do</p>
                    {analytics.cancelReasonStats.length === 0 ? (
                      <p className="text-xs text-slate-500 mt-1">Chưa có phiếu hủy hôm nay.</p>
                    ) : (
                      <div className="mt-1 space-y-0.5 text-xs font-semibold text-slate-800">
                        {analytics.cancelReasonStats.slice(0, 3).map((cr) => (
                          <div key={cr.reason} className="flex justify-between">
                            <span className="truncate pr-2">{cr.reason}</span>
                            <span className="font-mono font-bold text-[#DA251D]">{cr.count}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>

                {/* Multi-Site Comparison Table (Super Admin View) */}
                {analytics.siteComparison.length > 1 && (
                  <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                    <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between">
                      <div>
                        <h2 className="text-base font-bold text-slate-900">
                          So Sánh Hiệu Suất 03 Trung Tâm Khu Vực
                        </h2>
                        <p className="text-xs text-slate-500 mt-0.5">
                          TP. Hồ Chí Minh · Bình Dương · Bà Rịa - Vũng Tàu
                        </p>
                      </div>
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-sm text-left">
                        <thead className="bg-slate-50 text-xs font-bold text-slate-600 border-b border-slate-200">
                          <tr>
                            <th className="px-6 py-3">Trung tâm</th>
                            <th className="px-4 py-3 text-right">Tổng cấp</th>
                            <th className="px-4 py-3 text-right">Đang chờ</th>
                            <th className="px-4 py-3 text-right">Đang làm</th>
                            <th className="px-4 py-3 text-right">Hoàn thành</th>
                            <th className="px-4 py-3 text-right">AWT (phút)</th>
                            <th className="px-4 py-3 text-right">SIPAS (/5)</th>
                            <th className="px-6 py-3 text-right">Kết nối Cloud</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 tabular-nums">
                          {analytics.siteComparison.map((row) => (
                            <tr key={row.siteId} className="hover:bg-slate-50/60">
                              <td className="px-6 py-3.5 font-bold text-slate-900">
                                <span className="font-mono text-[#0047AB] mr-2">{row.siteCode}</span>
                                {row.siteName}
                              </td>
                              <td className="px-4 py-3.5 text-right font-mono font-semibold">
                                {row.totalIssued}
                              </td>
                              <td className="px-4 py-3.5 text-right font-mono font-bold text-[#FF8800]">
                                {row.waiting}
                              </td>
                              <td className="px-4 py-3.5 text-right font-mono text-emerald-700 font-semibold">
                                {row.serving}
                              </td>
                              <td className="px-4 py-3.5 text-right font-mono">{row.completed}</td>
                              <td className="px-4 py-3.5 text-right font-mono">{row.avgWaitMinutes}</td>
                              <td className="px-4 py-3.5 text-right font-mono font-bold text-slate-900">
                                {row.avgRating}
                              </td>
                              <td className="px-6 py-3.5 text-right">
                                <span
                                  className={`text-xs font-bold ${
                                    row.isOfflineMode ? 'text-amber-700' : 'text-emerald-700'
                                  }`}
                                >
                                  {row.isOfflineMode ? 'Offline Edge' : 'Trực tuyến'}
                                </span>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* Counter Floorplan Heatmap (SRS IV.6.1.1) */}
                <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-base font-bold text-slate-900">
                        Biểu Đồ Nhiệt Mặt Bằng Quầy Giao Dịch (Heatmap)
                      </h2>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Xanh: Đang làm việc · Xám: Trống / Tạm ngưng · Đỏ: Ùn tắc (chờ &gt; 30 phút hoặc vượt ngưỡng)
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
                    {analytics.counterHeatmap.map((c) => {
                      const tone = c.isCongested
                        ? 'bg-red-50 border-[#DA251D] text-slate-900'
                        : c.status !== 'OPEN'
                        ? 'bg-slate-100 border-slate-300 text-slate-500'
                        : 'bg-emerald-50/70 border-emerald-300 text-slate-900';

                      return (
                        <div key={c.counterId} className={`rounded-xl border p-4 space-y-2 ${tone}`}>
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-mono text-xs font-bold text-[#0047AB]">
                              {c.siteCode} · Quầy {c.counterNumber}
                            </span>
                            <span
                              className={`text-[11px] font-bold ${
                                c.isCongested
                                  ? 'text-[#DA251D]'
                                  : c.status === 'OPEN'
                                  ? 'text-emerald-700'
                                  : 'text-slate-500'
                              }`}
                            >
                              {c.isCongested
                                ? 'Ùn tắc'
                                : c.status === 'OPEN'
                                ? 'Hoạt động'
                                : 'Tạm ngưng'}
                            </span>
                          </div>
                          <div className="text-sm font-bold truncate">{c.staffName}</div>
                          <div className="text-xs text-slate-600 truncate">{c.departmentName}</div>
                          <div className="pt-2 border-t border-black/5 flex items-center justify-between text-xs tabular-nums">
                            <span>
                              Đang xử lý:{' '}
                              <strong className="font-mono">
                                {c.currentTicketNumber ?? 'Trống'}
                              </strong>
                            </span>
                            <span>
                              Chờ: <strong className="font-mono">{c.waitingCount}</strong>
                            </span>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}

            {/* TAB 2: STAFF PERFORMANCE & SIPAS QUALITY */}
            {activeTab === 'performance' && (
              <div className="space-y-6">
                {/* Staff Performance Table (CALC-02, CALC-04) */}
                <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
                  <div className="px-6 py-4 border-b border-slate-100">
                    <h2 className="text-base font-bold text-slate-900">
                      Báo Cáo Hiệu Suất Cán Bộ (CALC-02 &amp; CALC-04)
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Hiệu suất phục vụ = (Tổng thời gian xử lý thực tế / Tổng thời gian phiên làm việc) × 100%
                    </p>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm text-left">
                      <thead className="bg-slate-50 text-xs font-bold text-slate-600 border-b border-slate-200">
                        <tr>
                          <th className="px-6 py-3">Cán bộ / Mã NV</th>
                          <th className="px-4 py-3">Khu vực / Quầy</th>
                          <th className="px-4 py-3 text-right">Đã gọi</th>
                          <th className="px-4 py-3 text-right">Hoàn thành</th>
                          <th className="px-4 py-3 text-right">AHT (phút)</th>
                          <th className="px-4 py-3 text-right">Gọi chỉ định</th>
                          <th className="px-4 py-3 text-right">Hiệu suất</th>
                          <th className="px-4 py-3 text-right">Kém (1-2)</th>
                          <th className="px-6 py-3 text-right">Hài lòng</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 tabular-nums">
                        {analytics.staffPerformance.map((st) => (
                          <tr key={st.counterId} className="hover:bg-slate-50/70">
                            <td className="px-6 py-3">
                              <div className="font-bold text-slate-900">{st.staffName}</div>
                              <div className="text-xs text-slate-500">
                                {st.staffCode} · {st.departmentName}
                              </div>
                            </td>
                            <td className="px-4 py-3 font-mono text-xs font-semibold text-[#0047AB]">
                              {st.siteCode} · Quầy {st.counterNumber}
                            </td>
                            <td className="px-4 py-3 text-right font-mono">{st.totalCalled}</td>
                            <td className="px-4 py-3 text-right font-mono font-bold text-[#1B873F]">
                              {st.totalCompleted}
                            </td>
                            <td className="px-4 py-3 text-right font-mono">{st.avgHandleMinutes}</td>
                            <td
                              className={`px-4 py-3 text-right font-mono font-bold ${
                                st.isManualCallAlert ? 'text-[#DA251D]' : 'text-slate-700'
                              }`}
                            >
                              {st.manualCallPercent}% ({st.manualCallCount})
                              {st.isManualCallAlert && (
                                <span className="block text-[10px] font-sans text-[#DA251D]">
                                  Vượt &gt;{analytics.config.manualCallAlertPercent}%
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-3 text-right font-mono font-bold">
                              {st.efficiencyPercent}%
                            </td>
                            <td className="px-4 py-3 text-right font-mono font-bold text-[#DA251D]">
                              {st.poorRatingsCount}
                            </td>
                            <td className="px-6 py-3 text-right font-mono font-bold text-slate-900">
                              {st.avgRating}/5
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Service SLA Chart + Wait Time Distribution */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                  <div className="lg:col-span-7 bg-white rounded-2xl border border-slate-200 p-6">
                    <h3 className="text-base font-bold text-slate-900">
                      Thời Gian Chờ Trung Bình (AWT) Theo Lĩnh Vực So Với SLA
                    </h3>
                    <div className="h-[300px] mt-4">
                      <ResponsiveContainer width="100%" height="100%">
                        <BarChart data={analytics.serviceWaitStats}>
                          <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                          <XAxis dataKey="prefix" tick={{ fontSize: 12 }} />
                          <YAxis tick={{ fontSize: 12 }} unit="p" />
                          <Tooltip />
                          <Legend />
                          <Bar dataKey="avgWaitMinutes" name="Chờ TB thực tế (phút)" fill="#0047AB" radius={[4, 4, 0, 0]} />
                          <Bar dataKey="slaMinutes" name="SLA chuẩn (phút)" fill="#FF8800" radius={[4, 4, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    </div>
                  </div>

                  <div className="lg:col-span-5 bg-white rounded-2xl border border-slate-200 p-6 space-y-5">
                    <div>
                      <h3 className="text-base font-bold text-slate-900">
                        Phân Bố Thời Gian Chờ &amp; Chỉ Số SIPAS
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Đo lường tỷ lệ công dân chờ &lt;15 phút, 15–30 phút và &gt;30 phút
                      </p>
                    </div>

                    <div className="space-y-4">
                      {analytics.waitDistribution.map((b, i) => (
                        <div key={b.bucket} className="space-y-1.5">
                          <div className="flex justify-between text-xs font-semibold tabular-nums">
                            <span className="text-slate-700">{b.bucket}</span>
                            <span className="font-mono text-slate-900">
                              {b.count} phiếu ({b.percent}%)
                            </span>
                          </div>
                          <div className="w-full h-2.5 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                i === 0
                                  ? 'bg-emerald-600'
                                  : i === 1
                                  ? 'bg-[#FF8800]'
                                  : 'bg-[#DA251D]'
                              }`}
                              style={{ width: `${Math.max(4, b.percent)}%` }}
                            />
                          </div>
                        </div>
                      ))}
                    </div>

                    <div className="pt-4 border-t border-slate-100 flex items-center justify-between">
                      <div>
                        <div className="text-xs text-slate-500">
                          Mức độ hài lòng tại quầy (tham khảo SIPAS)
                        </div>
                        <div className="flex items-center gap-2 mt-1">
                          <Star className="w-5 h-5 text-[#FF8800] fill-[#FF8800]" />
                          <span className="font-ticket text-3xl font-bold text-slate-900">
                            {summary!.avgRating} / 5.0
                          </span>
                          <span className="text-sm font-bold text-[#1B873F]">
                            ({summary!.satisfiedPercent}% hài lòng)
                          </span>
                        </div>
                      </div>
                      <div className="text-right text-xs text-slate-600 tabular-nums">
                        <div>Tổng phản hồi: {summary!.totalFeedbacks} · Không đánh giá: {summary!.noRatingCount}</div>
                        <div className="text-[#DA251D] font-semibold">
                          Phiếu kém (1–2): {summary!.negativeFeedbacks} · Nghi bấm hộ: {summary!.suspectedProxyCount}
                        </div>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Detailed Negative Feedbacks List (SRS IV.6.1.3) */}
                <div className="bg-white rounded-2xl border border-slate-200 p-6">
                  <h3 className="text-base font-bold text-slate-900 pb-3 border-b border-slate-100">
                    Danh Sách Chi Tiết Đánh Giá Tiêu Cực (1–2 Sao) Cần Khắc Phục
                  </h3>
                  {analytics.recentNegativeFeedbacks.length === 0 ? (
                    <p className="py-8 text-center text-sm text-slate-500">
                      Không có đánh giá tiêu cực nào trong phạm vi lọc hiện tại.
                    </p>
                  ) : (
                    <div className="divide-y divide-slate-100 mt-1">
                      {analytics.recentNegativeFeedbacks.map((fb) => (
                        <div key={fb.id} className="py-3.5 flex flex-wrap items-start justify-between gap-4">
                          <div className="space-y-1">
                            <div className="text-xs text-slate-500">
                              <span className="font-mono font-bold text-[#DA251D]">{fb.rating} sao</span>
                              {' · '}
                              <span>{fb.siteCode} · Quầy {fb.counterNumber}</span>
                              {' · '}
                              <span>Cán bộ: {fb.staffName}</span>
                              {fb.ticketNumber ? ` · Phiếu ${fb.ticketNumber}` : ''}
                            </div>
                            <div className="text-sm font-semibold text-slate-900">
                              Lý do: {fb.reasons.length > 0 ? fb.reasons.join(', ') : 'Chưa chọn lý do cụ thể'}
                            </div>
                            {fb.comment && (
                              <div className="text-xs text-slate-600">Ghi chú: &ldquo;{fb.comment}&rdquo;</div>
                            )}
                          </div>
                          <span className="font-mono text-xs text-slate-400 tabular-nums">
                            {new Date(fb.createdAt).toLocaleString('vi-VN')}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {/* TAB 3: TRAFFIC & FORECASTING */}
            {activeTab === 'traffic' && (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <div className="bg-white rounded-2xl border border-slate-200 p-6">
                  <h3 className="text-base font-bold text-slate-900">
                    Lưu Lượng Hồ Sơ Theo Khung Giờ Trong Ngày (Xác định giờ cao điểm)
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Phân tách lượng khách Vãng lai (Walk-in) và Đặt lịch Online (Booking QR)
                  </p>
                  <div className="h-[320px] mt-4">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={analytics.hourlyTraffic}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="hour" tick={{ fontSize: 12 }} />
                        <YAxis tick={{ fontSize: 12 }} />
                        <Tooltip />
                        <Legend />
                        <Bar dataKey="walkIn" stackId="a" name="Vãng lai (Walk-in)" fill="#0047AB" />
                        <Bar dataKey="booking" stackId="a" name="Đặt lịch QR" fill="#FF8800" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>

                <div className="bg-white rounded-2xl border border-slate-200 p-6">
                  <h3 className="text-base font-bold text-slate-900">
                    So Sánh Lưu Lượng Theo Ngày Trong Tuần (Tháng này vs Tháng trước)
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Thứ Hai đến Thứ Bảy — Dự báo xu hướng tăng/giảm nhân sự quầy
                  </p>
                  <div className="h-[320px] mt-4">
                    <ResponsiveContainer width="100%" height="100%">
                      <BarChart data={analytics.weekdayTraffic}>
                        <CartesianGrid strokeDasharray="3 3" stroke="#e2e8f0" />
                        <XAxis dataKey="day" tick={{ fontSize: 12 }} />
                        <YAxis tick={{ fontSize: 12 }} />
                        <Tooltip />
                        <Legend />
                        <Bar dataKey="previousMonth" name="Tháng trước" fill="#94a3b8" radius={[4, 4, 0, 0]} />
                        <Bar dataKey="currentMonth" name="Tháng này" fill="#0047AB" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  </div>
                </div>
              </div>
            )}

            {/* TAB 4: DYNAMIC PARAMETERS & OFFLINE FAILOVER (SRS VI.3.5 & VII.3) */}
            {activeTab === 'config' && configDraft && (
              <div className="space-y-6">
                {!isAuthenticated && (
                  <div className="rounded-2xl bg-blue-50 border border-blue-200 p-5 flex flex-wrap items-center justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <Lock className="w-5 h-5 text-[#0047AB] shrink-0 mt-0.5" />
                      <div>
                        <div className="text-sm font-bold text-slate-900">
                          Xác thực Quản trị viên (Firebase Auth)
                        </div>
                        <p className="text-xs text-slate-600 mt-0.5">
                          Các thay đổi tham số hệ thống, chế độ Offline Failover và thông báo TV yêu cầu đăng nhập tài khoản Google Quản trị.
                        </p>
                      </div>
                    </div>
                    <button
                      onClick={onSignIn}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0047AB] hover:bg-[#003580] text-white text-xs font-bold whitespace-nowrap shrink-0"
                    >
                      <Shield className="w-4 h-4" />
                      Đăng nhập Google Quản trị
                    </button>
                  </div>
                )}

                {isAuthenticated && (
                  <div className="text-xs text-emerald-700 font-semibold flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4" />
                    Đã xác thực Quản trị viên: {userEmail}
                  </div>
                )}

                {/* Dynamic System Parameters Form (SRS VI.3.5) */}
                <form
                  onSubmit={handleSaveConfig}
                  className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5"
                >
                  <div className="flex items-center gap-2.5 border-b border-slate-100 pb-3">
                    <Settings className="w-5 h-5 text-[#0047AB]" />
                    <h2 className="text-base font-bold text-slate-900">
                      Tham Số Hệ Thống Cấu Hình Động (Không Hard-code — Mục VI.3.5)
                    </h2>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Giờ bắt đầu làm việc
                      </label>
                      <input
                        type="time"
                        value={configDraft.startTime}
                        onChange={(e) =>
                          setConfigDraft({ ...configDraft, startTime: e.target.value })
                        }
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Giờ kết thúc làm việc
                      </label>
                      <input
                        type="time"
                        value={configDraft.endTime}
                        onChange={(e) =>
                          setConfigDraft({ ...configDraft, endTime: e.target.value })
                        }
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Nghỉ trưa (Trừ khi tính CALC-01)
                      </label>
                      <div className="grid grid-cols-2 gap-1.5">
                        <input
                          type="time"
                          value={configDraft.lunchStart}
                          onChange={(e) =>
                            setConfigDraft({ ...configDraft, lunchStart: e.target.value })
                          }
                          className="h-10 px-2 rounded-lg border border-slate-300 font-mono text-xs"
                        />
                        <input
                          type="time"
                          value={configDraft.lunchEnd}
                          onChange={(e) =>
                            setConfigDraft({ ...configDraft, lunchEnd: e.target.value })
                          }
                          className="h-10 px-2 rounded-lg border border-slate-300 font-mono text-xs"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Tự động hủy số tồn cuối ngày
                      </label>
                      <input
                        type="text"
                        value={configDraft.autoCancelTime}
                        onChange={(e) =>
                          setConfigDraft({ ...configDraft, autoCancelTime: e.target.value })
                        }
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Số lần gọi lại tối đa (CALL-02)
                      </label>
                      <input
                        type="number"
                        min={1}
                        max={5}
                        value={configDraft.maxSkippedTimes}
                        onChange={(e) =>
                          setConfigDraft({
                            ...configDraft,
                            maxSkippedTimes: Number(e.target.value),
                          })
                        }
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Độ dài số thứ tự (Ticket Padding)
                      </label>
                      <select
                        value={configDraft.ticketPadding}
                        onChange={(e) =>
                          setConfigDraft({
                            ...configDraft,
                            ticketPadding: Number(e.target.value),
                          })
                        }
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm bg-white"
                      >
                        <option value={3}>3 chữ số (001)</option>
                        <option value={4}>4 chữ số (0001)</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Bước nhảy chèn VIP (QUE-02)
                      </label>
                      <input
                        type="number"
                        min={0}
                        max={10}
                        value={configDraft.vipDelaySteps}
                        onChange={(e) =>
                          setConfigDraft({
                            ...configDraft,
                            vipDelaySteps: Number(e.target.value),
                          })
                        }
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-bold text-slate-700 mb-1">
                        Ngưỡng cảnh báo Đỏ Đang chờ
                      </label>
                      <input
                        type="number"
                        min={3}
                        max={100}
                        value={configDraft.waitingAlertThreshold}
                        onChange={(e) =>
                          setConfigDraft({
                            ...configDraft,
                            waitingAlertThreshold: Number(e.target.value),
                          })
                        }
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm"
                      />
                    </div>
                  </div>

                  {/* Appendix v2.1.1 Section 9: Queue Protection, Calling, Kiosk/TV & Anti-Proxy Parameters */}
                  <div className="pt-4 border-t border-slate-100 space-y-4">
                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#002A66]">
                      Nhóm tham số Hàng đợi 5 hạng &amp; Quy tắc bảo vệ (Phụ lục Mục 3.3 &amp; 9)
                    </h3>
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Delay Ưu tiên V (Hạng 1)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={10}
                          value={configDraft.delayPriority}
                          onChange={(e) =>
                            setConfigDraft({ ...configDraft, delayPriority: Number(e.target.value) })
                          }
                          className="w-full h-9 px-2.5 rounded-lg border border-slate-300 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Delay Đặt lịch (Hạng 2)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={10}
                          value={configDraft.delayBooking}
                          onChange={(e) =>
                            setConfigDraft({ ...configDraft, delayBooking: Number(e.target.value) })
                          }
                          className="w-full h-9 px-2.5 rounded-lg border border-slate-300 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Delay Khôi phục (Hạng 3)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={10}
                          value={configDraft.delayRestore}
                          onChange={(e) =>
                            setConfigDraft({ ...configDraft, delayRestore: Number(e.target.value) })
                          }
                          className="w-full h-9 px-2.5 rounded-lg border border-slate-300 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Cửa sổ Sắp gọi (Show_Window)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={5}
                          value={configDraft.showWindow}
                          onChange={(e) =>
                            setConfigDraft({ ...configDraft, showWindow: Number(e.target.value) })
                          }
                          className="w-full h-9 px-2.5 rounded-lg border border-slate-300 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Nhường tối đa (Max_Overtake)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={10}
                          value={configDraft.maxOvertake}
                          onChange={(e) =>
                            setConfigDraft({ ...configDraft, maxOvertake: Number(e.target.value) })
                          }
                          className="w-full h-9 px-2.5 rounded-lg border border-slate-300 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Khóa sau chờ (phút)
                        </label>
                        <input
                          type="number"
                          min={10}
                          max={120}
                          value={configDraft.waitLockMinutes}
                          onChange={(e) =>
                            setConfigDraft({ ...configDraft, waitLockMinutes: Number(e.target.value) })
                          }
                          className="w-full h-9 px-2.5 rounded-lg border border-slate-300 font-mono text-xs"
                        />
                      </div>
                    </div>

                    <h3 className="text-xs font-extrabold uppercase tracking-wider text-[#002A66] pt-2">
                      Gọi số, Chế độ gộp loa TV, Phiếu XN &amp; Chống bấm hộ
                    </h3>
                    <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Giãn cách gọi lại (giây)
                        </label>
                        <input
                          type="number"
                          min={5}
                          max={60}
                          value={configDraft.recallGapSeconds}
                          onChange={(e) =>
                            setConfigDraft({ ...configDraft, recallGapSeconds: Number(e.target.value) })
                          }
                          className="w-full h-9 px-2.5 rounded-lg border border-slate-300 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Giữ số nhỡ (phút)
                        </label>
                        <input
                          type="number"
                          min={5}
                          max={90}
                          value={configDraft.pendingTimeMinutes}
                          onChange={(e) =>
                            setConfigDraft({ ...configDraft, pendingTimeMinutes: Number(e.target.value) })
                          }
                          className="w-full h-9 px-2.5 rounded-lg border border-slate-300 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Cảnh báo gọi chỉ định (%)
                        </label>
                        <input
                          type="number"
                          min={1}
                          max={50}
                          value={configDraft.manualCallAlertPercent}
                          onChange={(e) =>
                            setConfigDraft({
                              ...configDraft,
                              manualCallAlertPercent: Number(e.target.value),
                            })
                          }
                          className="w-full h-9 px-2.5 rounded-lg border border-slate-300 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Hiệu lực phiếu XN (phút)
                        </label>
                        <input
                          type="number"
                          min={10}
                          max={120}
                          value={configDraft.priorityPendingValidMin}
                          onChange={(e) =>
                            setConfigDraft({
                              ...configDraft,
                              priorityPendingValidMin: Number(e.target.value),
                            })
                          }
                          className="w-full h-9 px-2.5 rounded-lg border border-slate-300 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Ngưỡng bấm hộ (ms)
                        </label>
                        <input
                          type="number"
                          min={300}
                          max={5000}
                          step={100}
                          value={configDraft.proxyThresholdMs}
                          onChange={(e) =>
                            setConfigDraft({
                              ...configDraft,
                              proxyThresholdMs: Number(e.target.value),
                            })
                          }
                          className="w-full h-9 px-2.5 rounded-lg border border-slate-300 font-mono text-xs"
                        />
                      </div>
                      <div>
                        <label className="block text-[11px] font-bold text-slate-600 mb-1">
                          Chế độ loa TV Sảnh
                        </label>
                        <select
                          value={configDraft.callMergeMode}
                          onChange={(e) =>
                            setConfigDraft({
                              ...configDraft,
                              callMergeMode: e.target.value === 'batch' ? 'batch' : 'sequential',
                            })
                          }
                          className="w-full h-9 px-2 rounded-lg border border-slate-300 bg-white text-xs font-bold"
                        >
                          <option value="sequential">(a) Tuần tự từng số</option>
                          <option value="batch">(b) Gộp tối đa 3 số</option>
                        </select>
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-6 pt-1 text-xs font-bold text-slate-800">
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={configDraft.allowManualCall}
                          onChange={(e) =>
                            setConfigDraft({ ...configDraft, allowManualCall: e.target.checked })
                          }
                          className="w-4 h-4 accent-[#0047AB]"
                        />
                        Cho phép Gọi số chỉ định
                      </label>
                      <label className="flex items-center gap-2 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={configDraft.manualReasonRequired}
                          onChange={(e) =>
                            setConfigDraft({
                              ...configDraft,
                              manualReasonRequired: e.target.checked,
                            })
                          }
                          className="w-4 h-4 accent-[#0047AB]"
                        />
                        Bắt buộc lý do khi gọi vượt lượt
                      </label>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4 pt-2">
                    <div>
                      <label className="flex items-center gap-1.5 text-xs font-bold text-slate-700 mb-1">
                        <Mail className="w-3.5 h-3.5 text-[#0047AB]" />
                        Danh sách Email Lãnh đạo nhận Daily Snapshot (17:30 hàng ngày)
                      </label>
                      <input
                        type="text"
                        value={configDraft.dailyReportEmails}
                        onChange={(e) =>
                          setConfigDraft({ ...configDraft, dailyReportEmails: e.target.value })
                        }
                        className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                      />
                    </div>

                    <div className="flex items-end">
                      <label className="flex items-center gap-2.5 text-sm font-semibold text-slate-800 cursor-pointer h-10">
                        <input
                          type="checkbox"
                          checked={configDraft.enforceWorkingHours}
                          onChange={(e) =>
                            setConfigDraft({
                              ...configDraft,
                              enforceWorkingHours: e.target.checked,
                            })
                          }
                          className="w-4 h-4 accent-[#0047AB]"
                        />
                        Chặn Kiosk in vé ngoài giờ làm việc ({configDraft.startTime} -{' '}
                        {configDraft.endTime})
                      </label>
                    </div>
                  </div>

                  <div className="pt-2 flex justify-end">
                    <button
                      type="submit"
                      disabled={saving}
                      className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-[#0047AB] hover:bg-[#003580] text-white text-sm font-bold"
                    >
                      <Save className="w-4 h-4" />
                      {saving ? 'Đang lưu...' : 'Lưu cấu hình toàn hệ thống'}
                    </button>
                  </div>
                </form>

                {/* Multi-site Offline Failover & TV Marquee Control (SRS VII.3 & III.3.2) */}
                <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      Điều Khiển Chế Độ Dự Phòng Offline (Local Edge) &amp; Dòng Chạy TV Sảnh
                    </h2>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Khi bật chế độ Offline cho 1 khu vực (mô phỏng đứt cáp Internet lên Cloud), Kiosk khu vực đó tự ẩn quét QR Booking nhưng vẫn cấp số vãng lai bình thường.
                    </p>
                  </div>

                  <div className="divide-y divide-slate-100">
                    {sites.map((s) => (
                      <div key={s.id} className="py-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <div className="text-sm font-bold text-slate-900">
                              <span className="font-mono text-[#0047AB] mr-2">{s.siteCode}</span>
                              {s.siteName}
                            </div>
                            <div className="text-xs text-slate-500">{s.address}</div>
                          </div>

                          <button
                            onClick={() => handleToggleSiteOffline(s.id, !s.isOfflineMode)}
                            className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-colors ${
                              s.isOfflineMode
                                ? 'bg-amber-600 hover:bg-amber-700 text-white'
                                : 'bg-emerald-50 border border-emerald-300 text-emerald-800 hover:bg-emerald-100'
                            }`}
                          >
                            {s.isOfflineMode ? (
                              <>
                                <WifiOff className="w-4 h-4" />
                                Đang Offline Edge (Bấm để đồng bộ Cloud)
                              </>
                            ) : (
                              <>
                                <Wifi className="w-4 h-4" />
                                Kết nối Cloud bình thường (Mô phỏng Offline)
                              </>
                            )}
                          </button>
                        </div>

                        <div className="flex gap-2">
                          <input
                            type="text"
                            value={marqueeDrafts[s.id] ?? s.marqueeText}
                            onChange={(e) =>
                              setMarqueeDrafts({ ...marqueeDrafts, [s.id]: e.target.value })
                            }
                            className="flex-1 h-10 px-3 rounded-lg border border-slate-300 text-xs"
                          />
                          <button
                            onClick={() => handleSaveMarquee(s.id)}
                            className="px-4 h-10 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-800 whitespace-nowrap shrink-0"
                          >
                            Cập nhật chữ chạy TV
                          </button>
                        </div>

                        {/* Appendix Section 5.3: Urgent Red Marquee & Fullscreen Bilingual Emergency Alert */}
                        <div className="rounded-xl bg-red-50/70 border border-red-200 p-3.5 space-y-2.5">
                          <p className="text-[11px] font-extrabold uppercase text-[#DA251D]">
                            Cảnh báo Khẩn trên TV Sảnh (Chữ chạy đỏ / Toàn màn hình song ngữ)
                          </p>
                          <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                            <input
                              type="text"
                              value={urgentDrafts[s.id] ?? ''}
                              onChange={(e) =>
                                setUrgentDrafts({ ...urgentDrafts, [s.id]: e.target.value })
                              }
                              placeholder="Chữ chạy đỏ khẩn (để trống = tắt)..."
                              className="h-9 px-3 rounded-lg border border-red-200 bg-white text-xs"
                            />
                            <input
                              type="text"
                              value={emergencyViDrafts[s.id] ?? ''}
                              onChange={(e) =>
                                setEmergencyViDrafts({ ...emergencyViDrafts, [s.id]: e.target.value })
                              }
                              placeholder="Khẩn toàn màn hình (Tiếng Việt)..."
                              className="h-9 px-3 rounded-lg border border-red-200 bg-white text-xs"
                            />
                            <input
                              type="text"
                              value={emergencyEnDrafts[s.id] ?? ''}
                              onChange={(e) =>
                                setEmergencyEnDrafts({ ...emergencyEnDrafts, [s.id]: e.target.value })
                              }
                              placeholder="Emergency Fullscreen (English)..."
                              className="h-9 px-3 rounded-lg border border-red-200 bg-white text-xs"
                            />
                          </div>
                          <div className="flex flex-wrap gap-2">
                            <button
                              type="button"
                              onClick={() => handleSaveSiteAlerts(s.id)}
                              className="px-3.5 py-1.5 rounded-lg bg-[#DA251D] hover:bg-[#B81C15] text-white text-xs font-extrabold"
                            >
                              Phát cảnh báo lên TV Sảnh
                            </button>
                            {(s.urgentMarquee || s.emergencyAlertVi) && (
                              <button
                                type="button"
                                onClick={() =>
                                  handleSaveSiteAlerts(s.id, {
                                    urgentMarquee: null,
                                    emergencyAlertVi: null,
                                    emergencyAlertEn: null,
                                  })
                                }
                                className="px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-bold"
                              >
                                Tắt toàn bộ cảnh báo khẩn
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </>
        )
      )}
    </div>
  );
}
