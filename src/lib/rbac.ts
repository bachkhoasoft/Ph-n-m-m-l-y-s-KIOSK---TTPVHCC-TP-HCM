export type UserRole =
  | 'SUPER_ADMIN'
  | 'SITE_ADMIN'
  | 'RECEPTIONIST'
  | 'STAFF'
  | 'AUDITOR';

export type ConfigPermission =
  | 'manage_global_config'
  | 'manage_all_sites'
  | 'manage_users_all'
  | 'manage_users_site'
  | 'manage_services'
  | 'manage_counters'
  | 'manage_failover_alerts'
  | 'manage_marquee'
  | 'verify_priority'
  | 'view_audit_logs';

export interface RoleDefinition {
  role: UserRole;
  label: string;
  shortLabel: string;
  scopeLabel: string;
  description: string;
  permissions: ConfigPermission[];
}

export const ROLE_DEFINITIONS: RoleDefinition[] = [
  {
    role: 'SUPER_ADMIN',
    label: 'Quản trị Hệ thống TP',
    shortLabel: 'Super Admin',
    scopeLabel: 'Toàn bộ 03 Trung tâm',
    description:
      'Toàn quyền cấu hình tham số động toàn thành phố, quản lý mọi tài khoản & phân vai trò, quản trị dịch vụ/quầy, bật chế độ Offline Failover và phát cảnh báo khẩn cấp.',
    permissions: [
      'manage_global_config',
      'manage_all_sites',
      'manage_users_all',
      'manage_users_site',
      'manage_services',
      'manage_counters',
      'manage_failover_alerts',
      'manage_marquee',
      'verify_priority',
      'view_audit_logs',
    ],
  },
  {
    role: 'SITE_ADMIN',
    label: 'Quản trị Điểm (Giám đốc TT)',
    shortLabel: 'Site Admin',
    scopeLabel: 'Trong 01 Trung tâm phụ trách',
    description:
      'Quản lý thủ tục, hạn mức, quầy giao dịch, định tuyến đa kỹ năng, phân quyền cán bộ/lễ tân và điều khiển TV Sảnh / Offline Edge trong phạm vi Trung tâm được giao.',
    permissions: [
      'manage_users_site',
      'manage_services',
      'manage_counters',
      'manage_failover_alerts',
      'manage_marquee',
      'verify_priority',
      'view_audit_logs',
    ],
  },
  {
    role: 'RECEPTIONIST',
    label: 'Lễ tân & Điều phối Sảnh',
    shortLabel: 'Lễ tân',
    scopeLabel: 'Trong 01 Trung tâm',
    description:
      'Xác nhận phiếu ưu tiên XN → V, hỗ trợ công dân tại sảnh và cập nhật dòng thông báo chân trang TV Sảnh thường kỳ của Trung tâm.',
    permissions: ['manage_marquee', 'verify_priority'],
  },
  {
    role: 'STAFF',
    label: 'Cán bộ Quầy giao dịch',
    shortLabel: 'Cán bộ quầy',
    scopeLabel: 'Quầy được phân công',
    description:
      'Vận hành thanh công cụ gọi số tại quầy được phân công; chỉ xem cấu hình dịch vụ và quầy ở chế độ chỉ đọc.',
    permissions: [],
  },
  {
    role: 'AUDITOR',
    label: 'Lãnh đạo / Thanh tra Giám sát',
    shortLabel: 'Giám sát',
    scopeLabel: 'Chỉ đọc toàn hệ thống',
    description:
      'Theo dõi báo cáo hiệu suất, mức độ hài lòng tại quầy, nhật ký thay đổi cấu hình và xuất báo cáo Excel/PDF (không được chỉnh sửa cấu hình).',
    permissions: ['view_audit_logs'],
  },
];

export const PERMISSION_MATRIX_ROWS: Array<{
  permission: ConfigPermission;
  label: string;
  detail: string;
}> = [
  {
    permission: 'manage_global_config',
    label: 'Tham số hệ thống toàn TP',
    detail: 'Giờ làm việc, hàng đợi 5 hạng, giãn cách gọi lại, gộp loa TV, ngưỡng chống bấm hộ',
  },
  {
    permission: 'manage_users_all',
    label: 'Phân quyền toàn hệ thống',
    detail: 'Tạo/sửa mọi vai trò bao gồm Quản trị Hệ thống TP và Quản trị Điểm',
  },
  {
    permission: 'manage_users_site',
    label: 'Quản lý nhân sự tại Điểm',
    detail: 'Tạo/khóa tài khoản Lễ tân, Cán bộ quầy, Giám sát trong Trung tâm phụ trách',
  },
  {
    permission: 'manage_services',
    label: 'Danh mục thủ tục & Hạn mức',
    detail: 'Chỉnh sửa tên thủ tục, đầu số, SLA (phút), hạn mức phiếu/ngày, ánh xạ quầy',
  },
  {
    permission: 'manage_counters',
    label: 'Quầy & Phân luồng đa kỹ năng',
    detail: 'Cấu hình đầu số chính/phụ (multiskill), phân công cán bộ và trạng thái quầy',
  },
  {
    permission: 'manage_failover_alerts',
    label: 'Offline Edge & Cảnh báo khẩn TV',
    detail: 'Chuyển chế độ dự phòng nội bộ, chữ chạy đỏ khẩn và cảnh báo toàn màn hình song ngữ',
  },
  {
    permission: 'manage_marquee',
    label: 'Cập nhật thông báo TV thường kỳ',
    detail: 'Chỉnh sửa nội dung dòng chữ chạy hướng dẫn công dân trên TV Sảnh',
  },
  {
    permission: 'view_audit_logs',
    label: 'Xem Nhật ký thay đổi cấu hình',
    detail: 'Tra cứu lịch sử ai đã sửa tham số, dịch vụ, quầy hoặc vai trò vào thời điểm nào',
  },
];

export const ROLE_MAP: Record<UserRole, RoleDefinition> = ROLE_DEFINITIONS.reduce(
  (acc, def) => {
    acc[def.role] = def;
    return acc;
  },
  {} as Record<UserRole, RoleDefinition>,
);

export function isValidRole(value: unknown): value is UserRole {
  return (
    typeof value === 'string' &&
    ['SUPER_ADMIN', 'SITE_ADMIN', 'RECEPTIONIST', 'STAFF', 'AUDITOR'].includes(value)
  );
}

export function hasPermission(role: UserRole | null | undefined, perm: ConfigPermission): boolean {
  if (!role || !ROLE_MAP[role]) return false;
  return ROLE_MAP[role].permissions.includes(perm);
}

export function canManageTargetSite(
  actor: { role: UserRole; siteId: number | null },
  targetSiteId: number,
): boolean {
  if (actor.role === 'SUPER_ADMIN') return true;
  return actor.siteId !== null && actor.siteId === targetSiteId;
}

export function canAssignRole(actorRole: UserRole, targetRole: UserRole): boolean {
  if (actorRole === 'SUPER_ADMIN') return true;
  if (actorRole === 'SITE_ADMIN') {
    return ['RECEPTIONIST', 'STAFF', 'AUDITOR'].includes(targetRole);
  }
  return false;
}
