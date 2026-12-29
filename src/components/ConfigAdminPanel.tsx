import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Check,
  CheckCircle2,
  Edit3,
  FileText,
  History,
  Layers,
  Lock,
  Mail,
  Monitor,
  Plus,
  RefreshCw,
  Save,
  Settings,
  Shield,
  ShieldCheck,
  UserCheck,
  UserPlus,
  Users,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { authFetch } from '../lib/firebase';
import {
  PERMISSION_MATRIX_ROWS,
  ROLE_DEFINITIONS,
  ROLE_MAP,
  canAssignRole,
  canManageTargetSite,
  hasPermission,
  type UserRole,
} from '../lib/rbac';
import type {
  AdminUserDTO,
  ConfigAuditLogDTO,
  CounterDTO,
  ServiceDTO,
  SiteDTO,
  SystemConfigDTO,
} from '../types/qms';

interface ConfigAdminPanelProps {
  sites: SiteDTO[];
  isAuthenticated: boolean;
  userEmail: string | null;
  currentUser: AdminUserDTO | null;
  onSignIn: () => void;
  configDraft: SystemConfigDTO;
  setConfigDraft: React.Dispatch<React.SetStateAction<SystemConfigDTO | null>>;
  onSaveConfig: (e: React.FormEvent) => Promise<void>;
  savingConfig: boolean;
  onSitesChanged: () => void;
  onRefreshAnalytics: () => void;
}

type ConfigSubTab = 'roles' | 'params' | 'services' | 'counters' | 'tv_audit';

export default function ConfigAdminPanel({
  sites,
  isAuthenticated,
  userEmail,
  currentUser,
  onSignIn,
  configDraft,
  setConfigDraft,
  onSaveConfig,
  savingConfig,
  onSitesChanged,
  onRefreshAnalytics,
}: ConfigAdminPanelProps) {
  const [subTab, setSubTab] = useState<ConfigSubTab>('roles');

  // Role Preview allows inspecting role boundaries clearly while real mutations always enforce DB role server-side
  const [previewRole, setPreviewRole] = useState<UserRole | null>(null);
  const [previewSiteId, setPreviewSiteId] = useState<number>(sites[0]?.id ?? 1);

  const effectiveRole: UserRole = previewRole ?? currentUser?.role ?? 'AUDITOR';
  const effectiveSiteId: number | null =
    effectiveRole === 'SUPER_ADMIN' || effectiveRole === 'AUDITOR'
      ? null
      : previewRole
      ? previewSiteId
      : currentUser?.siteId ?? sites[0]?.id ?? 1;

  const effectiveActor = useMemo(
    () => ({ role: effectiveRole, siteId: effectiveSiteId }),
    [effectiveRole, effectiveSiteId],
  );

  // Scoped site filter for Services / Counters / Audit tables
  const [selectedSiteId, setSelectedSiteId] = useState<number>(sites[0]?.id ?? 1);

  useEffect(() => {
    if (effectiveSiteId !== null) {
      setSelectedSiteId(effectiveSiteId);
    } else if (sites.length > 0 && !sites.some((s) => s.id === selectedSiteId)) {
      setSelectedSiteId(sites[0].id);
    }
  }, [effectiveSiteId, sites, selectedSiteId]);

  // Data state
  const [usersList, setUsersList] = useState<AdminUserDTO[]>([]);
  const [servicesList, setServicesList] = useState<ServiceDTO[]>([]);
  const [countersList, setCountersList] = useState<CounterDTO[]>([]);
  const [auditLogs, setAuditLogs] = useState<ConfigAuditLogDTO[]>([]);
  const [loadingData, setLoadingData] = useState(false);

  // Feedback banner
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  // TV & Alerts drafts
  const [marqueeDrafts, setMarqueeDrafts] = useState<Record<number, string>>({});
  const [urgentDrafts, setUrgentDrafts] = useState<Record<number, string>>({});
  const [emergencyViDrafts, setEmergencyViDrafts] = useState<Record<number, string>>({});
  const [emergencyEnDrafts, setEmergencyEnDrafts] = useState<Record<number, string>>({});

  useEffect(() => {
    const nextM: Record<number, string> = {};
    const nextU: Record<number, string> = {};
    const nextVi: Record<number, string> = {};
    const nextEn: Record<number, string> = {};
    for (const s of sites) {
      nextM[s.id] = s.marqueeText;
      nextU[s.id] = s.urgentMarquee ?? '';
      nextVi[s.id] = s.emergencyAlertVi ?? '';
      nextEn[s.id] = s.emergencyAlertEn ?? '';
    }
    setMarqueeDrafts(nextM);
    setUrgentDrafts(nextU);
    setEmergencyViDrafts(nextVi);
    setEmergencyEnDrafts(nextEn);
  }, [sites]);

  // Modals: User Create / Edit
  const [userModalOpen, setUserModalOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<AdminUserDTO | null>(null);
  const [userForm, setUserForm] = useState({
    email: '',
    displayName: '',
    role: 'STAFF' as UserRole,
    siteId: sites[0]?.id ?? 1,
    assignedCounterId: '' as string,
    departmentNote: '',
    isActive: true,
  });

  // Modals: Service Create / Edit
  const [serviceModalOpen, setServiceModalOpen] = useState(false);
  const [editingService, setEditingService] = useState<ServiceDTO | null>(null);
  const [serviceForm, setServiceForm] = useState({
    siteId: sites[0]?.id ?? 1,
    categoryName: 'Thủ tục hành chính',
    serviceName: '',
    prefix: '',
    counterMapping: '01, 02',
    estimatedMinutes: 15,
    maxQuotaPerDay: '' as string,
    isActive: true,
    note: '',
  });

  // Modals: Counter Create / Edit
  const [counterModalOpen, setCounterModalOpen] = useState(false);
  const [editingCounter, setEditingCounter] = useState<CounterDTO | null>(null);
  const [counterForm, setCounterForm] = useState({
    siteId: sites[0]?.id ?? 1,
    counterNumber: '',
    counterName: '',
    primaryPrefixes: 'A',
    secondaryPrefixes: '',
    staffName: '',
    staffCode: '',
    staffTitle: 'Chuyên viên tiếp nhận',
    departmentName: 'Bộ phận Một cửa',
    status: 'OPEN' as 'OPEN' | 'PAUSED' | 'CLOSED',
  });

  const [submitting, setSubmitting] = useState(false);

  const loadConfigData = useCallback(async () => {
    setLoadingData(true);
    try {
      const siteQs = effectiveSiteId ? `?siteId=${effectiveSiteId}` : '';
      const [uRes, sRes, cRes, aRes] = await Promise.all([
        fetch(`/api/admin/users${siteQs}`),
        fetch('/api/admin/services'),
        fetch('/api/admin/counters'),
        fetch(`/api/admin/audit-logs${siteQs ? `${siteQs}&limit=50` : '?limit=50'}`),
      ]);
      if (uRes.ok) {
        const d = await uRes.json();
        setUsersList(d.users ?? []);
      }
      if (sRes.ok) {
        const d = await sRes.json();
        setServicesList(d.services ?? []);
      }
      if (cRes.ok) {
        const d = await cRes.json();
        setCountersList(d.counters ?? []);
      }
      if (aRes.ok) {
        const d = await aRes.json();
        setAuditLogs(d.logs ?? []);
      }
    } finally {
      setLoadingData(false);
    }
  }, [effectiveSiteId]);

  useEffect(() => {
    loadConfigData();
  }, [loadConfigData]);

  // Derived permission booleans for UI clarity
  const canEditGlobal = hasPermission(effectiveRole, 'manage_global_config');
  const canManageUsers = hasPermission(effectiveRole, 'manage_users_site');
  const canManageServices = hasPermission(effectiveRole, 'manage_services');
  const canManageCounters = hasPermission(effectiveRole, 'manage_counters');
  const canManageFailover = hasPermission(effectiveRole, 'manage_failover_alerts');
  const canManageMarquee = hasPermission(effectiveRole, 'manage_marquee');
  const canViewAudit = hasPermission(effectiveRole, 'view_audit_logs');

  const visibleServices = useMemo(
    () => servicesList.filter((s) => s.siteId === selectedSiteId),
    [servicesList, selectedSiteId],
  );
  const visibleCounters = useMemo(
    () => countersList.filter((c) => c.siteId === selectedSiteId),
    [countersList, selectedSiteId],
  );
  const visibleSitesForTv = useMemo(
    () => (effectiveSiteId !== null ? sites.filter((s) => s.id === effectiveSiteId) : sites),
    [sites, effectiveSiteId],
  );

  const requireSignedIn = (actionLabel: string): boolean => {
    if (!isAuthenticated) {
      setNotice({
        type: 'err',
        text: `Vui lòng đăng nhập tài khoản Google Cán bộ / Quản trị để thực hiện: ${actionLabel}.`,
      });
      return false;
    }
    return true;
  };

  // --- USER CRUD HANDLERS ---
  const openCreateUser = () => {
    const defaultRole: UserRole = effectiveRole === 'SUPER_ADMIN' ? 'SITE_ADMIN' : 'STAFF';
    setEditingUser(null);
    setUserForm({
      email: '',
      displayName: '',
      role: defaultRole,
      siteId: effectiveSiteId ?? sites[0]?.id ?? 1,
      assignedCounterId: '',
      departmentNote: '',
      isActive: true,
    });
    setUserModalOpen(true);
  };

  const openEditUser = (u: AdminUserDTO) => {
    setEditingUser(u);
    setUserForm({
      email: u.email,
      displayName: u.displayName,
      role: u.role,
      siteId: u.siteId ?? effectiveSiteId ?? sites[0]?.id ?? 1,
      assignedCounterId: u.assignedCounterId ? String(u.assignedCounterId) : '',
      departmentNote: u.departmentNote ?? '',
      isActive: u.isActive,
    });
    setUserModalOpen(true);
  };

  const handleSaveUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!requireSignedIn('Lưu phân quyền tài khoản')) return;
    setSubmitting(true);
    setNotice(null);
    try {
      const payload = {
        email: userForm.email.trim(),
        displayName: userForm.displayName.trim(),
        role: userForm.role,
        siteId: userForm.role === 'SUPER_ADMIN' ? null : Number(userForm.siteId),
        assignedCounterId:
          userForm.role === 'STAFF' && userForm.assignedCounterId
            ? Number(userForm.assignedCounterId)
            : null,
        departmentNote: userForm.departmentNote.trim() || null,
        isActive: userForm.isActive,
      };
      const url = editingUser ? `/api/admin/users/${editingUser.id}` : '/api/admin/users';
      const method = editingUser ? 'PATCH' : 'POST';
      const res = await authFetch(url, { method, body: JSON.stringify(payload) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không thể lưu tài khoản.');
      setUserModalOpen(false);
      setNotice({
        type: 'ok',
        text: editingUser
          ? `Đã cập nhật phân quyền cho ${data.user.email} (${ROLE_MAP[data.user.role as UserRole]?.label ?? data.user.role}).`
          : `Đã thêm tài khoản ${data.user.email} vào danh sách phân quyền.`,
      });
      await loadConfigData();
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Lỗi cập nhật tài khoản.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  // --- SERVICE CRUD HANDLERS ---
  const openCreateService = () => {
    setEditingService(null);
    setServiceForm({
      siteId: selectedSiteId,
      categoryName: 'Thủ tục hành chính',
      serviceName: '',
      prefix: '',
      counterMapping: '01, 02',
      estimatedMinutes: 15,
      maxQuotaPerDay: '',
      isActive: true,
      note: '',
    });
    setServiceModalOpen(true);
  };

  const openEditService = (svc: ServiceDTO) => {
    setEditingService(svc);
    setServiceForm({
      siteId: svc.siteId,
      categoryName: svc.categoryName,
      serviceName: svc.serviceName,
      prefix: svc.prefix,
      counterMapping: svc.counterMapping,
      estimatedMinutes: svc.estimatedMinutes,
      maxQuotaPerDay: svc.maxQuotaPerDay ? String(svc.maxQuotaPerDay) : '',
      isActive: svc.isActive,
      note: svc.note ?? '',
    });
    setServiceModalOpen(true);
  };

  const handleSaveService = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!requireSignedIn('Lưu cấu hình thủ tục')) return;
    setSubmitting(true);
    setNotice(null);
    try {
      const url = editingService
        ? `/api/admin/services/${editingService.id}`
        : '/api/admin/services';
      const method = editingService ? 'PATCH' : 'POST';
      const res = await authFetch(url, {
        method,
        body: JSON.stringify({
          siteId: serviceForm.siteId,
          categoryName: serviceForm.categoryName,
          serviceName: serviceForm.serviceName,
          prefix: serviceForm.prefix,
          counterMapping: serviceForm.counterMapping,
          estimatedMinutes: Number(serviceForm.estimatedMinutes),
          maxQuotaPerDay: serviceForm.maxQuotaPerDay ? Number(serviceForm.maxQuotaPerDay) : null,
          isActive: serviceForm.isActive,
          note: serviceForm.note || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không thể lưu thủ tục.');
      setServiceModalOpen(false);
      setNotice({
        type: 'ok',
        text: editingService
          ? `Đã cập nhật thủ tục ${data.service.prefix} · ${data.service.serviceName}.`
          : `Đã thêm thủ tục mới ${data.service.prefix} · ${data.service.serviceName}.`,
      });
      await loadConfigData();
      onRefreshAnalytics();
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Lỗi lưu cấu hình thủ tục.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  // --- COUNTER CRUD HANDLERS ---
  const openCreateCounter = () => {
    setEditingCounter(null);
    setCounterForm({
      siteId: selectedSiteId,
      counterNumber: '',
      counterName: '',
      primaryPrefixes: 'A',
      secondaryPrefixes: '',
      staffName: '',
      staffCode: '',
      staffTitle: 'Chuyên viên tiếp nhận',
      departmentName: 'Bộ phận Một cửa',
      status: 'OPEN',
    });
    setCounterModalOpen(true);
  };

  const openEditCounter = (c: CounterDTO) => {
    setEditingCounter(c);
    setCounterForm({
      siteId: c.siteId,
      counterNumber: c.counterNumber,
      counterName: c.counterName,
      primaryPrefixes: c.primaryPrefixes,
      secondaryPrefixes: c.secondaryPrefixes,
      staffName: c.staffName,
      staffCode: c.staffCode,
      staffTitle: c.staffTitle,
      departmentName: c.departmentName,
      status: c.status,
    });
    setCounterModalOpen(true);
  };

  const handleSaveCounter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!requireSignedIn('Lưu cấu hình quầy giao dịch')) return;
    setSubmitting(true);
    setNotice(null);
    try {
      const url = editingCounter
        ? `/api/admin/counters/${editingCounter.id}`
        : '/api/admin/counters';
      const method = editingCounter ? 'PATCH' : 'POST';
      const res = await authFetch(url, {
        method,
        body: JSON.stringify(counterForm),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không thể lưu cấu hình quầy.');
      setCounterModalOpen(false);
      setNotice({
        type: 'ok',
        text: editingCounter
          ? `Đã cập nhật Quầy ${data.counter.counterNumber} (${data.counter.staffName}).`
          : `Đã tạo mới Quầy ${data.counter.counterNumber}.`,
      });
      await loadConfigData();
      onRefreshAnalytics();
    } catch (err) {
      setNotice({
        type: 'err',
        text: err instanceof Error ? err.message : 'Lỗi lưu cấu hình quầy.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  // --- SITE TV / FAILOVER / ALERTS HANDLERS ---
  const handleToggleOffline = async (siteId: number, nextOffline: boolean) => {
    if (!requireSignedIn('Bật/Tắt chế độ dự phòng Offline Edge')) return;
    setNotice(null);
    try {
      const res = await authFetch(`/api/admin/sites/${siteId}/offline`, {
        method: 'PATCH',
        body: JSON.stringify({ isOfflineMode: nextOffline }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Thao tác thất bại.');
      setNotice({
        type: 'ok',
        text: nextOffline
          ? `Đã kích hoạt chế độ Offline Edge cho ${data.site.siteName}.`
          : `Đã khôi phục kết nối Cloud trực tuyến cho ${data.site.siteName}.`,
      });
      onSitesChanged();
      await loadConfigData();
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Lỗi chuyển chế độ.' });
    }
  };

  const handleSaveMarquee = async (siteId: number) => {
    if (!requireSignedIn('Cập nhật dòng chữ chạy TV Sảnh')) return;
    setNotice(null);
    try {
      const res = await authFetch(`/api/admin/sites/${siteId}/marquee`, {
        method: 'PATCH',
        body: JSON.stringify({ marqueeText: marqueeDrafts[siteId] }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không thể lưu thông báo TV.');
      setNotice({ type: 'ok', text: `Đã cập nhật chữ chạy thường kỳ cho TV Sảnh ${data.site.siteCode}.` });
      onSitesChanged();
      await loadConfigData();
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Lỗi lưu chữ chạy TV.' });
    }
  };

  const handleSaveAlerts = async (
    siteId: number,
    override?: { urgentMarquee?: string | null; emergencyAlertVi?: string | null; emergencyAlertEn?: string | null },
  ) => {
    if (!requireSignedIn('Phát hoặc tắt cảnh báo khẩn cấp TV')) return;
    setNotice(null);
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
      if (!res.ok) throw new Error(data.error || 'Không thể cập nhật cảnh báo TV.');
      setNotice({ type: 'ok', text: `Đã đồng bộ cảnh báo TV Sảnh ${data.site.siteCode}.` });
      onSitesChanged();
      await loadConfigData();
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : 'Lỗi cập nhật cảnh báo.' });
    }
  };

  const countersForUserModalSite = useMemo(
    () => countersList.filter((c) => c.siteId === Number(userForm.siteId)),
    [countersList, userForm.siteId],
  );

  const currentRoleDef = ROLE_MAP[effectiveRole];

  return (
    <div className="space-y-5">
      {/* Identity, Verified Role & Role Preview Bar */}
      <div className="bg-white rounded-2xl border border-slate-200 p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-[#002A66] text-white flex items-center justify-center shrink-0">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900">
                Quản Trị Cấu Hình Hệ Thống &amp; Phân Quyền Theo Vai Trò (RBAC)
              </h2>
              {isAuthenticated && currentUser ? (
                <p className="text-xs text-slate-600 mt-0.5">
                  Tài khoản đang đăng nhập:{' '}
                  <strong className="text-slate-900">{currentUser.displayName}</strong> ({userEmail}) · Vai trò thực tế:{' '}
                  <strong className="text-[#0047AB]">
                    {ROLE_MAP[currentUser.role]?.label ?? currentUser.role}
                  </strong>
                  {currentUser.siteCode ? ` · Phạm vi: ${currentUser.siteCode}` : ' · Phạm vi: Toàn TP'}
                </p>
              ) : (
                <p className="text-xs text-slate-600 mt-0.5">
                  Đang ở chế độ xem công khai. Đăng nhập Google Cán bộ để lưu thay đổi vào Cloud SQL; máy chủ luôn kiểm tra vai trò và phạm vi Trung tâm trên từng thao tác.
                </p>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={loadConfigData}
              className="inline-flex items-center gap-1.5 h-9 px-3 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-700"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loadingData ? 'animate-spin' : ''}`} />
              Đồng bộ
            </button>
            {!isAuthenticated && (
              <button
                type="button"
                onClick={onSignIn}
                className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#0047AB] hover:bg-[#003580] text-white text-xs font-bold whitespace-nowrap"
              >
                <Shield className="w-3.5 h-3.5" />
                Đăng nhập Google Quản trị
              </button>
            )}
          </div>
        </div>

        {/* Role Preview Switcher */}
        <div className="pt-3.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-bold text-slate-500 mr-1">
              Kiểm tra giao diện theo vai trò:
            </span>
            {ROLE_DEFINITIONS.map((def) => {
              const active = effectiveRole === def.role;
              return (
                <button
                  key={def.role}
                  type="button"
                  onClick={() => setPreviewRole(def.role)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-colors border ${
                    active
                      ? 'bg-[#0047AB] text-white border-[#0047AB]'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  {def.shortLabel}
                </button>
              );
            })}
            {previewRole && currentUser && (
              <button
                type="button"
                onClick={() => setPreviewRole(null)}
                className="px-2.5 py-1.5 text-xs font-semibold text-[#0047AB] hover:underline"
              >
                Về vai trò thật ({ROLE_MAP[currentUser.role]?.shortLabel})
              </button>
            )}
          </div>

          {previewRole && ['SITE_ADMIN', 'RECEPTIONIST', 'STAFF'].includes(previewRole) && (
            <div className="flex items-center gap-2 text-xs">
              <span className="font-semibold text-slate-600">Trung tâm phụ trách:</span>
              <select
                value={previewSiteId}
                onChange={(e) => setPreviewSiteId(Number(e.target.value))}
                className="h-8 px-2.5 rounded-lg border border-slate-300 bg-white font-bold text-slate-800 text-xs"
              >
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.siteCode} — {s.siteName}
                  </option>
                ))}
              </select>
            </div>
          )}
        </div>

        {/* Active Role Summary Strip */}
        <div className="rounded-xl bg-slate-50 border border-slate-200 px-4 py-3 flex flex-wrap items-center justify-between gap-2">
          <div className="text-xs text-slate-700">
            <span className="font-extrabold text-[#002A66]">{currentRoleDef.label}</span>
            {' · '}
            <span className="font-semibold text-slate-600">Phạm vi: {currentRoleDef.scopeLabel}</span>
            {' — '}
            <span>{currentRoleDef.description}</span>
          </div>
          {previewRole && (
            <span className="text-[11px] font-bold text-amber-900 bg-amber-100 border border-amber-300 px-2.5 py-1 rounded-md shrink-0">
              Đang xem thử vai trò (Quyền lưu thực tế vẫn theo tài khoản đăng nhập)
            </span>
          )}
        </div>
      </div>

      {/* Sub-Navigation inside Configuration Admin */}
      <div className="flex flex-wrap items-center gap-2">
        {[
          { id: 'roles', label: 'Phân quyền & Tài khoản', icon: Users, locked: false },
          { id: 'params', label: 'Tham số Hệ thống TP', icon: Settings, locked: !canEditGlobal },
          { id: 'services', label: 'Thủ tục & Hạn mức', icon: FileText, locked: !canManageServices },
          { id: 'counters', label: 'Quầy & Phân luồng', icon: Layers, locked: !canManageCounters },
          {
            id: 'tv_audit',
            label: 'TV Sảnh, Failover & Nhật ký',
            icon: Monitor,
            locked: !canManageFailover && !canManageMarquee && !canViewAudit,
          },
        ].map((tab) => {
          const Icon = tab.icon;
          const active = subTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => {
                setSubTab(tab.id as ConfigSubTab);
                setNotice(null);
              }}
              className={`inline-flex items-center gap-2 px-4 py-2.5 rounded-xl text-xs font-bold border transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#002A66] text-white border-[#002A66]'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              <Icon className="w-4 h-4" />
              <span>{tab.label}</span>
              {tab.locked && (
                <Lock
                  className={`w-3.5 h-3.5 ${active ? 'text-amber-300' : 'text-slate-400'}`}
                  aria-label="Chỉ xem"
                />
              )}
            </button>
          );
        })}
      </div>

      {notice && (
        <div
          className={`rounded-xl px-4 py-3 text-sm font-semibold border flex items-center justify-between gap-3 ${
            notice.type === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-[#DA251D]'
          }`}
        >
          <div className="flex items-center gap-2.5">
            {notice.type === 'ok' ? (
              <CheckCircle2 className="w-5 h-5 shrink-0" />
            ) : (
              <AlertTriangle className="w-5 h-5 shrink-0" />
            )}
            <span>{notice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setNotice(null)}
            className="p-1 hover:bg-black/5 rounded"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* SUB-TAB 1: ROLES MATRIX & USER ACCOUNTS */}
      {subTab === 'roles' && (
        <div className="space-y-6">
          {/* Permission Matrix Table */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100">
              <h3 className="text-base font-bold text-slate-900">
                Ma Trận Phân Quyền Quản Trị (05 Vai Trò × 08 Nhóm Chức Năng)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Phân tách rõ quyền cấp Thành phố, quyền theo từng Trung tâm (HCM / BD / VT), Lễ tân, Cán bộ quầy và Thanh tra giám sát.
              </p>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-slate-50 border-b border-slate-200 text-slate-700">
                  <tr>
                    <th className="px-5 py-3.5 font-bold min-w-[260px]">Nhóm quyền cấu hình</th>
                    {ROLE_DEFINITIONS.map((def) => {
                      const isSelected = def.role === effectiveRole;
                      return (
                        <th
                          key={def.role}
                          className={`px-3 py-3.5 text-center font-bold min-w-[130px] ${
                            isSelected ? 'bg-blue-50 text-[#0047AB]' : ''
                          }`}
                        >
                          <div>{def.shortLabel}</div>
                          <div className="text-[10px] font-medium text-slate-500 mt-0.5">
                            {def.scopeLabel}
                          </div>
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {PERMISSION_MATRIX_ROWS.map((row) => (
                    <tr key={row.permission} className="hover:bg-slate-50/50">
                      <td className="px-5 py-3">
                        <div className="font-bold text-slate-900">{row.label}</div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{row.detail}</div>
                      </td>
                      {ROLE_DEFINITIONS.map((def) => {
                        const allowed = def.permissions.includes(row.permission);
                        const isSiteScoped =
                          allowed &&
                          def.role !== 'SUPER_ADMIN' &&
                          def.role !== 'AUDITOR' &&
                          row.permission !== 'manage_global_config';
                        const isSelected = def.role === effectiveRole;
                        return (
                          <td
                            key={def.role}
                            className={`px-3 py-3 text-center ${
                              isSelected ? 'bg-blue-50/50' : ''
                            }`}
                          >
                            {allowed ? (
                              <div className="inline-flex flex-col items-center">
                                <Check className="w-4 h-4 text-[#1B873F]" />
                                <span className="text-[10px] font-bold text-[#1B873F]">
                                  {isSiteScoped ? 'Trong điểm' : 'Toàn TP'}
                                </span>
                              </div>
                            ) : (
                              <span className="text-slate-300 font-mono">—</span>
                            )}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* User Accounts & Role Assignment Table */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Danh Sách Tài Khoản &amp; Phân Công Vai Trò ({usersList.length})
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Tài khoản được cấp quyền trước theo Email Google sẽ tự động liên kết vai trò ngay khi cán bộ đăng nhập lần đầu.
                </p>
              </div>
              {canManageUsers ? (
                <button
                  type="button"
                  onClick={openCreateUser}
                  className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#0047AB] hover:bg-[#003580] text-white text-xs font-bold"
                >
                  <UserPlus className="w-4 h-4" />
                  Thêm tài khoản phân quyền
                </button>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500">
                  <Lock className="w-3.5 h-3.5" />
                  Chỉ đọc với vai trò {currentRoleDef.shortLabel}
                </span>
              )}
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm text-left">
                <thead className="bg-slate-50 text-xs font-bold text-slate-600 border-b border-slate-200">
                  <tr>
                    <th className="px-5 py-3">Cán bộ / Email Google</th>
                    <th className="px-4 py-3">Vai trò</th>
                    <th className="px-4 py-3">Phạm vi / Quầy</th>
                    <th className="px-4 py-3">Đơn vị / Ghi chú</th>
                    <th className="px-4 py-3">Trạng thái</th>
                    <th className="px-5 py-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {usersList.map((u) => {
                    const roleInfo = ROLE_MAP[u.role];
                    const editableByActor =
                      canManageUsers &&
                      (effectiveRole === 'SUPER_ADMIN' ||
                        (canAssignRole(effectiveRole, u.role) &&
                          u.siteId !== null &&
                          canManageTargetSite(effectiveActor, u.siteId)));

                    return (
                      <tr key={u.id} className="hover:bg-slate-50/70">
                        <td className="px-5 py-3">
                          <div className="font-bold text-slate-900">{u.displayName}</div>
                          <div className="text-xs font-mono text-slate-500">{u.email}</div>
                        </td>
                        <td className="px-4 py-3">
                          <div className="text-xs font-bold text-[#002A66]">
                            {roleInfo?.label ?? u.role}
                          </div>
                          <div className="text-[11px] font-mono text-slate-400">{u.role}</div>
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-700">
                          {u.siteCode ? (
                            <span className="font-bold text-[#0047AB]">{u.siteCode}</span>
                          ) : (
                            <span className="font-semibold text-slate-600">Toàn TP (03 Điểm)</span>
                          )}
                          {u.assignedCounterNumber && (
                            <span className="text-slate-600"> · Quầy {u.assignedCounterNumber}</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-xs text-slate-600 max-w-[220px] truncate">
                          {u.departmentNote || '—'}
                        </td>
                        <td className="px-4 py-3 text-xs">
                          <span
                            className={`font-bold ${
                              !u.isActive
                                ? 'text-[#DA251D]'
                                : u.isPendingLogin
                                ? 'text-amber-700'
                                : 'text-[#1B873F]'
                            }`}
                          >
                            {!u.isActive
                              ? 'Đã khóa'
                              : u.isPendingLogin
                              ? 'Chờ đăng nhập lần đầu'
                              : 'Đang hoạt động'}
                          </span>
                        </td>
                        <td className="px-5 py-3 text-right">
                          {editableByActor ? (
                            <button
                              type="button"
                              onClick={() => openEditUser(u)}
                              className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                              Phân quyền
                            </button>
                          ) : (
                            <span className="text-xs text-slate-400">Khóa theo vai trò</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 2: GLOBAL SYSTEM PARAMETERS (SUPER_ADMIN ONLY) */}
      {subTab === 'params' && (
        <form
          onSubmit={onSaveConfig}
          className="bg-white rounded-2xl border border-slate-200 p-6 space-y-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 pb-3">
            <div className="flex items-center gap-2.5">
              <Settings className="w-5 h-5 text-[#0047AB]" />
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Tham Số Hệ Thống Toàn Thành Phố (Không Hard-code — Mục VI.3.5 &amp; Phụ lục Mục 9)
                </h3>
                <p className="text-xs text-slate-500">
                  Áp dụng đồng bộ cho cả 03 Trung tâm HCM, Bình Dương, Bà Rịa - Vũng Tàu.
                </p>
              </div>
            </div>
            {!canEditGlobal && (
              <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-amber-100 border border-amber-300 text-xs font-bold text-amber-950">
                <Lock className="w-3.5 h-3.5" />
                Chỉ Quản trị Hệ thống TP (Super Admin) được chỉnh sửa
              </div>
            )}
          </div>

          <fieldset disabled={!canEditGlobal} className="space-y-5 disabled:opacity-75">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Giờ bắt đầu làm việc
                </label>
                <input
                  type="time"
                  value={configDraft.startTime}
                  onChange={(e) => setConfigDraft({ ...configDraft, startTime: e.target.value })}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Giờ kết thúc làm việc
                </label>
                <input
                  type="time"
                  value={configDraft.endTime}
                  onChange={(e) => setConfigDraft({ ...configDraft, endTime: e.target.value })}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Nghỉ trưa (Trừ CALC-01)
                </label>
                <div className="grid grid-cols-2 gap-1.5">
                  <input
                    type="time"
                    value={configDraft.lunchStart}
                    onChange={(e) =>
                      setConfigDraft({ ...configDraft, lunchStart: e.target.value })
                    }
                    className="h-10 px-2 rounded-lg border border-slate-300 font-mono text-xs bg-white"
                  />
                  <input
                    type="time"
                    value={configDraft.lunchEnd}
                    onChange={(e) => setConfigDraft({ ...configDraft, lunchEnd: e.target.value })}
                    className="h-10 px-2 rounded-lg border border-slate-300 font-mono text-xs bg-white"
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
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm bg-white"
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
                    setConfigDraft({ ...configDraft, maxSkippedTimes: Number(e.target.value) })
                  }
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm bg-white"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Độ dài số thứ tự (Ticket Padding)
                </label>
                <select
                  value={configDraft.ticketPadding}
                  onChange={(e) =>
                    setConfigDraft({ ...configDraft, ticketPadding: Number(e.target.value) })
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
                    setConfigDraft({ ...configDraft, vipDelaySteps: Number(e.target.value) })
                  }
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm bg-white"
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
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm bg-white"
                />
              </div>
            </div>

            <div className="pt-4 border-t border-slate-100 space-y-4">
              <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#002A66]">
                Hàng đợi 5 hạng &amp; Quy tắc bảo vệ chống bỏ đói
              </h4>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Delay Ưu tiên V
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={configDraft.delayPriority}
                    onChange={(e) =>
                      setConfigDraft({ ...configDraft, delayPriority: Number(e.target.value) })
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 font-mono text-xs bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Delay Đặt lịch
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={configDraft.delayBooking}
                    onChange={(e) =>
                      setConfigDraft({ ...configDraft, delayBooking: Number(e.target.value) })
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 font-mono text-xs bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Delay Khôi phục
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={configDraft.delayRestore}
                    onChange={(e) =>
                      setConfigDraft({ ...configDraft, delayRestore: Number(e.target.value) })
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 font-mono text-xs bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Cửa sổ Sắp gọi
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={configDraft.showWindow}
                    onChange={(e) =>
                      setConfigDraft({ ...configDraft, showWindow: Number(e.target.value) })
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 font-mono text-xs bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Nhường tối đa
                  </label>
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={configDraft.maxOvertake}
                    onChange={(e) =>
                      setConfigDraft({ ...configDraft, maxOvertake: Number(e.target.value) })
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 font-mono text-xs bg-white"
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
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 font-mono text-xs bg-white"
                  />
                </div>
              </div>

              <h4 className="text-xs font-extrabold uppercase tracking-wider text-[#002A66] pt-2">
                Gọi số, Chế độ loa TV, Phiếu XN &amp; Chống bấm hộ
              </h4>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Giãn cách gọi lại (s)
                  </label>
                  <input
                    type="number"
                    min={5}
                    max={60}
                    value={configDraft.recallGapSeconds}
                    onChange={(e) =>
                      setConfigDraft({ ...configDraft, recallGapSeconds: Number(e.target.value) })
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 font-mono text-xs bg-white"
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
                      setConfigDraft({
                        ...configDraft,
                        pendingTimeMinutes: Number(e.target.value),
                      })
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 font-mono text-xs bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Cảnh báo chỉ định (%)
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
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 font-mono text-xs bg-white"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Hiệu lực phiếu XN (p)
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
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 font-mono text-xs bg-white"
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
                      setConfigDraft({ ...configDraft, proxyThresholdMs: Number(e.target.value) })
                    }
                    className="w-full h-9 px-2.5 rounded-lg border border-slate-300 font-mono text-xs bg-white"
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
                      setConfigDraft({ ...configDraft, manualReasonRequired: e.target.checked })
                    }
                    className="w-4 h-4 accent-[#0047AB]"
                  />
                  Bắt buộc lý do khi gọi vượt lượt
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={configDraft.enforceWorkingHours}
                    onChange={(e) =>
                      setConfigDraft({ ...configDraft, enforceWorkingHours: e.target.checked })
                    }
                    className="w-4 h-4 accent-[#0047AB]"
                  />
                  Chặn Kiosk in vé ngoài giờ ({configDraft.startTime}–{configDraft.endTime})
                </label>
              </div>
            </div>

            <div className="pt-2">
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
                className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm bg-white"
              />
            </div>
          </fieldset>

          {canEditGlobal && (
            <div className="pt-2 flex justify-end">
              <button
                type="submit"
                disabled={savingConfig}
                className="inline-flex items-center gap-2 px-6 py-2.5 rounded-xl bg-[#0047AB] hover:bg-[#003580] text-white text-sm font-bold"
              >
                <Save className="w-4 h-4" />
                {savingConfig ? 'Đang lưu...' : 'Lưu tham số toàn Thành phố'}
              </button>
            </div>
          )}
        </form>
      )}

      {/* SUB-TAB 3: SERVICES & QUOTA CONFIGURATION */}
      {subTab === 'services' && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Danh Mục Thủ Tục, Đầu Số &amp; Hạn Mức Tiếp Nhận Trong Ngày
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Quản trị Hệ thống TP và Quản trị Điểm được thêm/sửa thủ tục, thời gian SLA và hạn mức phiếu/ngày trong phạm vi Trung tâm.
              </p>
            </div>
            <div className="flex items-center gap-2.5">
              <select
                value={selectedSiteId}
                disabled={effectiveSiteId !== null}
                onChange={(e) => setSelectedSiteId(Number(e.target.value))}
                className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 disabled:bg-slate-100"
              >
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.siteCode} — {s.siteName}
                  </option>
                ))}
              </select>
              {canManageServices && canManageTargetSite(effectiveActor, selectedSiteId) ? (
                <button
                  type="button"
                  onClick={openCreateService}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#0047AB] hover:bg-[#003580] text-white text-xs font-bold whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  Thêm thủ tục
                </button>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500">
                  <Lock className="w-3.5 h-3.5" />
                  Chỉ đọc
                </span>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs font-bold text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-5 py-3">Đầu số</th>
                  <th className="px-4 py-3">Tên nhóm thủ tục / Lĩnh vực</th>
                  <th className="px-4 py-3">Ánh xạ quầy</th>
                  <th className="px-4 py-3 text-right">SLA chuẩn</th>
                  <th className="px-4 py-3 text-right">Hạn mức/ngày</th>
                  <th className="px-4 py-3">Trạng thái Kiosk</th>
                  <th className="px-5 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleServices.map((svc) => (
                  <tr key={svc.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3 font-mono text-base font-extrabold text-[#0047AB]">
                      {svc.prefix}
                    </td>
                    <td className="px-4 py-3">
                      <div className="font-bold text-slate-900">{svc.serviceName}</div>
                      <div className="text-xs text-slate-500">
                        {svc.categoryName}
                        {svc.note ? ` · ${svc.note}` : ''}
                      </div>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs font-semibold text-slate-700">
                      Quầy {svc.counterMapping}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs font-bold text-slate-800">
                      {svc.estimatedMinutes} phút
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-xs text-slate-700">
                      {svc.maxQuotaPerDay ? `${svc.maxQuotaPerDay} phiếu` : 'Không giới hạn'}
                    </td>
                    <td className="px-4 py-3 text-xs">
                      <span
                        className={`font-bold ${
                          svc.isActive ? 'text-[#1B873F]' : 'text-slate-400'
                        }`}
                      >
                        {svc.isActive ? 'Đang hiển thị' : 'Tạm ẩn'}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-right">
                      {canManageServices && canManageTargetSite(effectiveActor, svc.siteId) ? (
                        <button
                          type="button"
                          onClick={() => openEditService(svc)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          Chỉnh sửa
                        </button>
                      ) : (
                        <span className="text-xs text-slate-400">Chỉ xem</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-TAB 4: COUNTERS & MULTISKILL ROUTING */}
      {subTab === 'counters' && (
        <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
          <div className="px-6 py-4 border-b border-slate-100 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h3 className="text-base font-bold text-slate-900">
                Cấu Hình Quầy Giao Dịch, Phân Công Cán Bộ &amp; Phân Luồng Đa Kỹ Năng
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Đầu số chính được gọi ưu tiên tại quầy; đầu số phụ (Multiskill) tự động hỗ trợ giảm tải khi hàng đợi chính trống.
              </p>
            </div>
            <div className="flex items-center gap-2.5">
              <select
                value={selectedSiteId}
                disabled={effectiveSiteId !== null}
                onChange={(e) => setSelectedSiteId(Number(e.target.value))}
                className="h-9 px-3 rounded-lg border border-slate-300 bg-white text-xs font-bold text-slate-800 disabled:bg-slate-100"
              >
                {sites.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.siteCode} — {s.siteName}
                  </option>
                ))}
              </select>
              {canManageCounters && canManageTargetSite(effectiveActor, selectedSiteId) ? (
                <button
                  type="button"
                  onClick={openCreateCounter}
                  className="inline-flex items-center gap-1.5 h-9 px-4 rounded-lg bg-[#0047AB] hover:bg-[#003580] text-white text-xs font-bold whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
                  Thêm quầy mới
                </button>
              ) : (
                <span className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500">
                  <Lock className="w-3.5 h-3.5" />
                  Chỉ đọc
                </span>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-sm text-left">
              <thead className="bg-slate-50 text-xs font-bold text-slate-600 border-b border-slate-200">
                <tr>
                  <th className="px-5 py-3">Quầy</th>
                  <th className="px-4 py-3">Đơn vị / Bộ phận</th>
                  <th className="px-4 py-3">Đầu số chính</th>
                  <th className="px-4 py-3">Hỗ trợ đa kỹ năng</th>
                  <th className="px-4 py-3">Cán bộ trực quầy</th>
                  <th className="px-4 py-3">Trạng thái</th>
                  <th className="px-5 py-3 text-right">Thao tác</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {visibleCounters.map((c) => (
                  <tr key={c.id} className="hover:bg-slate-50/70">
                    <td className="px-5 py-3">
                      <div className="font-mono font-extrabold text-[#0047AB]">
                        Quầy {c.counterNumber}
                      </div>
                      <div className="text-xs text-slate-500">{c.counterName}</div>
                    </td>
                    <td className="px-4 py-3 text-xs font-semibold text-slate-700">
                      {c.departmentName}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs font-extrabold text-[#002A66]">
                      {c.primaryPrefixes}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-slate-600">
                      {c.secondaryPrefixes || '—'}
                    </td>
                    <td className="px-4 py-3">
                      <div className="text-xs font-bold text-slate-900">{c.staffName}</div>
                      <div className="text-[11px] text-slate-500">
                        {c.staffCode} · {c.staffTitle}
                      </div>
                    </td>
                    <td className="px-4 py-3 text-xs font-bold">
                      <span
                        className={
                          c.status === 'OPEN'
                            ? 'text-[#1B873F]'
                            : c.status === 'PAUSED'
                            ? 'text-amber-700'
                            : 'text-slate-500'
                        }
                      >
                        {c.status === 'OPEN'
                          ? 'Đang mở'
                          : c.status === 'PAUSED'
                          ? 'Tạm ngưng'
                          : 'Đã đóng'}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-right">
                      {canManageCounters && canManageTargetSite(effectiveActor, c.siteId) ? (
                        <button
                          type="button"
                          onClick={() => openEditCounter(c)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-xs font-bold text-slate-800"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          Cấu hình
                        </button>
                      ) : (
                        <span className="text-xs text-slate-400">Chỉ xem</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* SUB-TAB 5: TV SẢNH, OFFLINE FAILOVER & AUDIT LOGS */}
      {subTab === 'tv_audit' && (
        <div className="space-y-6">
          <div className="bg-white rounded-2xl border border-slate-200 p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900">
                  Điều Khiển Offline Edge Failover, Thông Báo TV Sảnh &amp; Cảnh Báo Khẩn
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Lễ tân được cập nhật dòng thông báo thường kỳ tại điểm; Quản trị Điểm &amp; Super Admin được bật Offline Edge và phát cảnh báo khẩn cấp.
                </p>
              </div>
              {effectiveSiteId !== null && (
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0047AB]">
                  <Building2 className="w-4 h-4" />
                  Đang lọc theo Trung tâm phụ trách
                </span>
              )}
            </div>

            <div className="divide-y divide-slate-100">
              {visibleSitesForTv.map((s) => {
                const inScope = canManageTargetSite(effectiveActor, s.id);
                const allowFailover = canManageFailover && inScope;
                const allowMarquee = canManageMarquee && inScope;

                return (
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
                        type="button"
                        disabled={!allowFailover}
                        onClick={() => handleToggleOffline(s.id, !s.isOfflineMode)}
                        className={`inline-flex items-center gap-2 px-4 py-2 rounded-xl text-xs font-bold transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                          s.isOfflineMode
                            ? 'bg-amber-400 hover:bg-amber-500 text-slate-950'
                            : 'bg-emerald-50 border border-emerald-300 text-emerald-900 hover:bg-emerald-100'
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

                    {/* Routine Marquee */}
                    <div className="flex gap-2">
                      <input
                        type="text"
                        disabled={!allowMarquee}
                        value={marqueeDrafts[s.id] ?? s.marqueeText}
                        onChange={(e) =>
                          setMarqueeDrafts({ ...marqueeDrafts, [s.id]: e.target.value })
                        }
                        className="flex-1 h-10 px-3 rounded-lg border border-slate-300 text-xs bg-white disabled:bg-slate-50"
                      />
                      <button
                        type="button"
                        disabled={!allowMarquee}
                        onClick={() => handleSaveMarquee(s.id)}
                        className="px-4 h-10 rounded-lg border border-slate-300 bg-slate-50 hover:bg-slate-100 text-xs font-bold text-slate-800 whitespace-nowrap shrink-0 disabled:opacity-50 disabled:cursor-not-allowed"
                      >
                        Cập nhật chữ chạy TV
                      </button>
                    </div>

                    {/* Urgent / Emergency Alerts */}
                    <div className="rounded-xl bg-red-50/70 border border-red-200 p-3.5 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="text-[11px] font-extrabold uppercase text-[#DA251D]">
                          Cảnh báo Khẩn trên TV Sảnh (Chữ chạy đỏ / Toàn màn hình song ngữ)
                        </p>
                        {!allowFailover && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-600">
                            <Lock className="w-3 h-3" />
                            Yêu cầu Quản trị Điểm / Super Admin
                          </span>
                        )}
                      </div>
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
                        <input
                          type="text"
                          disabled={!allowFailover}
                          value={urgentDrafts[s.id] ?? ''}
                          onChange={(e) =>
                            setUrgentDrafts({ ...urgentDrafts, [s.id]: e.target.value })
                          }
                          placeholder="Chữ chạy đỏ khẩn (để trống = tắt)..."
                          className="h-9 px-3 rounded-lg border border-red-200 bg-white text-xs disabled:bg-slate-50"
                        />
                        <input
                          type="text"
                          disabled={!allowFailover}
                          value={emergencyViDrafts[s.id] ?? ''}
                          onChange={(e) =>
                            setEmergencyViDrafts({ ...emergencyViDrafts, [s.id]: e.target.value })
                          }
                          placeholder="Khẩn toàn màn hình (Tiếng Việt)..."
                          className="h-9 px-3 rounded-lg border border-red-200 bg-white text-xs disabled:bg-slate-50"
                        />
                        <input
                          type="text"
                          disabled={!allowFailover}
                          value={emergencyEnDrafts[s.id] ?? ''}
                          onChange={(e) =>
                            setEmergencyEnDrafts({ ...emergencyEnDrafts, [s.id]: e.target.value })
                          }
                          placeholder="Emergency Fullscreen (English)..."
                          className="h-9 px-3 rounded-lg border border-red-200 bg-white text-xs disabled:bg-slate-50"
                        />
                      </div>
                      {allowFailover && (
                        <div className="flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() => handleSaveAlerts(s.id)}
                            className="px-3.5 py-1.5 rounded-lg bg-[#DA251D] hover:bg-[#B81C15] text-white text-xs font-extrabold"
                          >
                            Phát cảnh báo lên TV Sảnh
                          </button>
                          {(s.urgentMarquee || s.emergencyAlertVi) && (
                            <button
                              type="button"
                              onClick={() =>
                                handleSaveAlerts(s.id, {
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
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Audit Logs Trail */}
          <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-100 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <History className="w-5 h-5 text-[#0047AB]" />
                <div>
                  <h3 className="text-base font-bold text-slate-900">
                    Nhật Ký Thay Đổi Cấu Hình (Audit Trail)
                  </h3>
                  <p className="text-xs text-slate-500">
                    Lưu vết mọi thao tác thay đổi tham số, phân quyền, thủ tục, quầy và cảnh báo TV trong Cloud SQL.
                  </p>
                </div>
              </div>
            </div>

            {!canViewAudit ? (
              <div className="p-8 text-center text-sm text-slate-500 flex flex-col items-center gap-2">
                <Lock className="w-5 h-5 text-slate-400" />
                <span>
                  Vai trò {currentRoleDef.label} không có quyền xem Nhật ký cấu hình. Chỉ Super Admin, Quản trị Điểm và Thanh tra Giám sát được truy cập.
                </span>
              </div>
            ) : auditLogs.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500">
                Chưa có bản ghi nhật ký thay đổi cấu hình nào.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs text-left">
                  <thead className="bg-slate-50 font-bold text-slate-600 border-b border-slate-200">
                    <tr>
                      <th className="px-5 py-3">Thời điểm</th>
                      <th className="px-4 py-3">Người thực hiện / Vai trò</th>
                      <th className="px-4 py-3">Phạm vi</th>
                      <th className="px-4 py-3">Đối tượng</th>
                      <th className="px-5 py-3">Nội dung thay đổi</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {auditLogs.map((log) => (
                      <tr key={log.id} className="hover:bg-slate-50/70">
                        <td className="px-5 py-3 font-mono text-slate-500 whitespace-nowrap tabular-nums">
                          {new Date(log.createdAt).toLocaleString('vi-VN')}
                        </td>
                        <td className="px-4 py-3">
                          <div className="font-bold text-slate-900">{log.actorEmail}</div>
                          <div className="text-[11px] text-[#0047AB] font-semibold">
                            {ROLE_MAP[log.actorRole as UserRole]?.shortLabel ?? log.actorRole}
                          </div>
                        </td>
                        <td className="px-4 py-3 font-mono font-bold text-slate-700">
                          {log.siteCode ?? 'TOÀN TP'}
                        </td>
                        <td className="px-4 py-3 font-bold text-slate-800">{log.targetLabel}</td>
                        <td className="px-5 py-3 text-slate-700">{log.summary}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL: CREATE / EDIT USER */}
      {userModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveUser}
            className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-lg p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2">
                <UserCheck className="w-5 h-5 text-[#0047AB]" />
                <h3 className="text-base font-bold text-slate-900">
                  {editingUser ? 'Cập Nhật Phân Quyền Tài Khoản' : 'Thêm Tài Khoản Phân Quyền Mới'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setUserModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Email Google Cán bộ
                </label>
                <input
                  type="email"
                  required
                  disabled={Boolean(editingUser)}
                  value={userForm.email}
                  onChange={(e) => setUserForm({ ...userForm, email: e.target.value })}
                  placeholder="canbo@tphcm.gov.vn"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm disabled:bg-slate-100"
                />
              </div>

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Họ và tên hiển thị
                </label>
                <input
                  type="text"
                  required
                  value={userForm.displayName}
                  onChange={(e) => setUserForm({ ...userForm, displayName: e.target.value })}
                  placeholder="Nguyễn Văn A"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Vai trò phân quyền
                  </label>
                  <select
                    value={userForm.role}
                    onChange={(e) =>
                      setUserForm({ ...userForm, role: e.target.value as UserRole })
                    }
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm bg-white font-semibold"
                  >
                    {ROLE_DEFINITIONS.filter((r) => canAssignRole(effectiveRole, r.role)).map(
                      (r) => (
                        <option key={r.role} value={r.role}>
                          {r.label}
                        </option>
                      ),
                    )}
                  </select>
                </div>

                {userForm.role !== 'SUPER_ADMIN' && (
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Trung tâm phụ trách
                    </label>
                    <select
                      value={userForm.siteId}
                      disabled={effectiveRole === 'SITE_ADMIN'}
                      onChange={(e) =>
                        setUserForm({
                          ...userForm,
                          siteId: Number(e.target.value),
                          assignedCounterId: '',
                        })
                      }
                      className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm bg-white disabled:bg-slate-100"
                    >
                      {sites.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.siteCode} — {s.siteName}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
              </div>

              {userForm.role === 'STAFF' && (
                <div>
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Quầy giao dịch được phân công
                  </label>
                  <select
                    value={userForm.assignedCounterId}
                    onChange={(e) =>
                      setUserForm({ ...userForm, assignedCounterId: e.target.value })
                    }
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm bg-white"
                  >
                    <option value="">-- Chưa cố định quầy --</option>
                    {countersForUserModalSite.map((c) => (
                      <option key={c.id} value={c.id}>
                        Quầy {c.counterNumber} — {c.counterName} ({c.primaryPrefixes})
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Đơn vị công tác / Ghi chú chức danh
                </label>
                <input
                  type="text"
                  value={userForm.departmentNote}
                  onChange={(e) => setUserForm({ ...userForm, departmentNote: e.target.value })}
                  placeholder="VD: Sở Tài nguyên & Môi trường / Tổ Lễ tân Sảnh"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>

              {editingUser && (
                <label className="flex items-center gap-2 text-xs font-bold text-slate-800 pt-1 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={userForm.isActive}
                    onChange={(e) => setUserForm({ ...userForm, isActive: e.target.checked })}
                    className="w-4 h-4 accent-[#0047AB]"
                  />
                  Cho phép tài khoản hoạt động (bỏ chọn để khóa tạm thời)
                </label>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setUserModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-700"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2 rounded-xl bg-[#0047AB] hover:bg-[#003580] text-white text-xs font-bold"
              >
                {submitting ? 'Đang lưu...' : 'Lưu phân quyền'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: CREATE / EDIT SERVICE */}
      {serviceModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveService}
            className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-lg p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-slate-900">
                {editingService
                  ? `Chỉnh Sửa Thủ Tục (${editingService.prefix})`
                  : 'Thêm Thủ Tục Hành Chính Mới'}
              </h3>
              <button
                type="button"
                onClick={() => setServiceModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Đầu số (Prefix)
                </label>
                <input
                  type="text"
                  required
                  maxLength={3}
                  disabled={Boolean(editingService)}
                  value={serviceForm.prefix}
                  onChange={(e) =>
                    setServiceForm({ ...serviceForm, prefix: e.target.value.toUpperCase() })
                  }
                  placeholder="VD: H"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm uppercase disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Ánh xạ quầy phục vụ
                </label>
                <input
                  type="text"
                  required
                  value={serviceForm.counterMapping}
                  onChange={(e) =>
                    setServiceForm({ ...serviceForm, counterMapping: e.target.value })
                  }
                  placeholder="01, 02"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Tên thủ tục hiển thị trên Kiosk
                </label>
                <input
                  type="text"
                  required
                  value={serviceForm.serviceName}
                  onChange={(e) =>
                    setServiceForm({ ...serviceForm, serviceName: e.target.value })
                  }
                  placeholder="VD: Cấp đổi Giấy phép kinh doanh"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Nhóm lĩnh vực
                </label>
                <input
                  type="text"
                  required
                  value={serviceForm.categoryName}
                  onChange={(e) =>
                    setServiceForm({ ...serviceForm, categoryName: e.target.value })
                  }
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  SLA chuẩn (phút)
                </label>
                <input
                  type="number"
                  min={1}
                  max={180}
                  required
                  value={serviceForm.estimatedMinutes}
                  onChange={(e) =>
                    setServiceForm({ ...serviceForm, estimatedMinutes: Number(e.target.value) })
                  }
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Hạn mức phiếu/ngày (trống = không giới hạn)
                </label>
                <input
                  type="number"
                  min={0}
                  value={serviceForm.maxQuotaPerDay}
                  onChange={(e) =>
                    setServiceForm({ ...serviceForm, maxQuotaPerDay: e.target.value })
                  }
                  placeholder="VD: 120"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Ghi chú hướng dẫn
                </label>
                <input
                  type="text"
                  value={serviceForm.note}
                  onChange={(e) => setServiceForm({ ...serviceForm, note: e.target.value })}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              {editingService && (
                <label className="sm:col-span-2 flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={serviceForm.isActive}
                    onChange={(e) =>
                      setServiceForm({ ...serviceForm, isActive: e.target.checked })
                    }
                    className="w-4 h-4 accent-[#0047AB]"
                  />
                  Hiển thị thủ tục này trên Kiosk &amp; Đặt lịch Online
                </label>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setServiceModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-700"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2 rounded-xl bg-[#0047AB] hover:bg-[#003580] text-white text-xs font-bold"
              >
                {submitting ? 'Đang lưu...' : 'Lưu thủ tục'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* MODAL: CREATE / EDIT COUNTER */}
      {counterModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveCounter}
            className="bg-white rounded-2xl border border-slate-200 shadow-xl w-full max-w-lg p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="text-base font-bold text-slate-900">
                {editingCounter
                  ? `Cấu Hình Quầy ${editingCounter.counterNumber}`
                  : 'Thêm Quầy Giao Dịch Mới'}
              </h3>
              <button
                type="button"
                onClick={() => setCounterModalOpen(false)}
                className="p-1 text-slate-400 hover:text-slate-700"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Số hiệu quầy
                </label>
                <input
                  type="text"
                  required
                  disabled={Boolean(editingCounter)}
                  value={counterForm.counterNumber}
                  onChange={(e) =>
                    setCounterForm({ ...counterForm, counterNumber: e.target.value })
                  }
                  placeholder="VD: 15"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm disabled:bg-slate-100"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Tên quầy hiển thị
                </label>
                <input
                  type="text"
                  required
                  value={counterForm.counterName}
                  onChange={(e) => setCounterForm({ ...counterForm, counterName: e.target.value })}
                  placeholder="Quầy 15 - Tiếp nhận"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Đầu số chính (phẩy phân cách)
                </label>
                <input
                  type="text"
                  required
                  value={counterForm.primaryPrefixes}
                  onChange={(e) =>
                    setCounterForm({ ...counterForm, primaryPrefixes: e.target.value.toUpperCase() })
                  }
                  placeholder="VD: A,V"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm uppercase"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Đầu số hỗ trợ (Multiskill)
                </label>
                <input
                  type="text"
                  value={counterForm.secondaryPrefixes}
                  onChange={(e) =>
                    setCounterForm({
                      ...counterForm,
                      secondaryPrefixes: e.target.value.toUpperCase(),
                    })
                  }
                  placeholder="VD: B,C"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm uppercase"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Họ tên Cán bộ trực quầy
                </label>
                <input
                  type="text"
                  required
                  value={counterForm.staffName}
                  onChange={(e) => setCounterForm({ ...counterForm, staffName: e.target.value })}
                  placeholder="NGUYỄN VĂN A"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Mã cán bộ
                </label>
                <input
                  type="text"
                  required
                  value={counterForm.staffCode}
                  onChange={(e) => setCounterForm({ ...counterForm, staffCode: e.target.value })}
                  placeholder="CB-HCM-15"
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 font-mono text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Chức danh
                </label>
                <input
                  type="text"
                  value={counterForm.staffTitle}
                  onChange={(e) => setCounterForm({ ...counterForm, staffTitle: e.target.value })}
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  Đơn vị / Sở ngành
                </label>
                <input
                  type="text"
                  required
                  value={counterForm.departmentName}
                  onChange={(e) =>
                    setCounterForm({ ...counterForm, departmentName: e.target.value })
                  }
                  className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm"
                />
              </div>
              {editingCounter && (
                <div className="sm:col-span-2">
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Trạng thái hoạt động
                  </label>
                  <select
                    value={counterForm.status}
                    onChange={(e) =>
                      setCounterForm({
                        ...counterForm,
                        status: e.target.value as 'OPEN' | 'PAUSED' | 'CLOSED',
                      })
                    }
                    className="w-full h-10 px-3 rounded-lg border border-slate-300 text-sm bg-white font-semibold"
                  >
                    <option value="OPEN">OPEN — Đang mở phục vụ</option>
                    <option value="PAUSED">PAUSED — Tạm ngưng</option>
                    <option value="CLOSED">CLOSED — Đã đóng quầy</option>
                  </select>
                </div>
              )}
            </div>

            <div className="flex justify-end gap-2 pt-3 border-t border-slate-100">
              <button
                type="button"
                onClick={() => setCounterModalOpen(false)}
                className="px-4 py-2 rounded-xl border border-slate-300 text-xs font-bold text-slate-700"
              >
                Hủy
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-5 py-2 rounded-xl bg-[#0047AB] hover:bg-[#003580] text-white text-xs font-bold"
              >
                {submitting ? 'Đang lưu...' : 'Lưu cấu hình quầy'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
