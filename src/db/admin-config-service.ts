import { and, asc, desc, eq, sql } from 'drizzle-orm';
import { db } from './index.ts';
import { configAuditLogs, counters, services, sites, users } from './schema.ts';
import { ensureSeeded } from './qms-service.ts';
import {
  canAssignRole,
  canManageTargetSite,
  hasPermission,
  isValidRole,
  type UserRole,
} from '../lib/rbac.ts';
import type { AdminUserDTO, ConfigAuditLogDTO, CounterDTO, ServiceDTO } from '../types/qms.ts';

const OWNER_BOOTSTRAP_EMAIL = 'chuxuantinhcs@gmail.com';
const DEFAULT_AVATAR = '/src/assets/images/officer_avatar_female_1_1798529626763.jpg';

export class ForbiddenError extends Error {
  status = 403;
  constructor(message: string) {
    super(message);
    this.name = 'ForbiddenError';
  }
}

export interface ActorContext {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  siteId: number | null;
  assignedCounterId: number | null;
  isActive: boolean;
}

export async function recordAuditLog(params: {
  actor: Pick<ActorContext, 'uid' | 'email' | 'role'>;
  siteId?: number | null;
  action: string;
  targetType: 'SYSTEM_CONFIG' | 'USER' | 'SERVICE' | 'COUNTER' | 'SITE';
  targetLabel: string;
  summary: string;
}): Promise<void> {
  await db.insert(configAuditLogs).values({
    actorUid: params.actor.uid,
    actorEmail: params.actor.email,
    actorRole: params.actor.role,
    siteId: params.siteId ?? null,
    action: params.action,
    targetType: params.targetType,
    targetLabel: params.targetLabel,
    summary: params.summary,
  });
}

/**
 * Resolves a verified Firebase user to their Cloud SQL RBAC profile.
 * - Links pre-invited accounts (`pending:<email>`) to real Firebase UID on first login.
 * - Bootstraps owner email or first-ever admin as SUPER_ADMIN; new uninvited logins get AUDITOR (read-only).
 * - Blocks deactivated accounts with 403 Forbidden.
 */
export async function resolveAuthenticatedUser(
  uid: string,
  email: string,
  displayName?: string,
): Promise<ActorContext> {
  await ensureSeeded();
  const normalizedEmail = email.trim().toLowerCase();

  // 1. Direct lookup by Firebase UID
  const byUid = await db.select().from(users).where(eq(users.uid, uid)).limit(1);
  if (byUid.length > 0) {
    const u = byUid[0];
    if (!u.isActive) {
      throw new ForbiddenError('Tài khoản của bạn đã bị khóa bởi Quản trị viên.');
    }
    const role: UserRole = isValidRole(u.role) ? u.role : 'AUDITOR';
    return {
      id: u.id,
      uid: u.uid,
      email: u.email,
      displayName: u.displayName || u.email.split('@')[0],
      role,
      siteId: u.siteId,
      assignedCounterId: u.assignedCounterId,
      isActive: u.isActive,
    };
  }

  // 2. Lookup pre-invited user by email (case-insensitive)
  if (normalizedEmail) {
    const byEmail = await db
      .select()
      .from(users)
      .where(sql`lower(${users.email}) = ${normalizedEmail}`)
      .limit(1);

    if (byEmail.length > 0) {
      const existing = byEmail[0];
      if (!existing.isActive) {
        throw new ForbiddenError('Tài khoản của bạn đã bị khóa bởi Quản trị viên.');
      }
      const [linked] = await db
        .update(users)
        .set({
          uid,
          displayName: existing.displayName || displayName || normalizedEmail.split('@')[0],
          updatedAt: new Date(),
        })
        .where(eq(users.id, existing.id))
        .returning();

      const role: UserRole = isValidRole(linked.role) ? linked.role : 'AUDITOR';
      return {
        id: linked.id,
        uid: linked.uid,
        email: linked.email,
        displayName: linked.displayName || linked.email.split('@')[0],
        role,
        siteId: linked.siteId,
        assignedCounterId: linked.assignedCounterId,
        isActive: linked.isActive,
      };
    }
  }

  // 3. First-time uninvited sign-in: owner email -> SUPER_ADMIN, otherwise AUDITOR (safe read-only)
  const existingAdmins = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.role, 'SUPER_ADMIN'), eq(users.isActive, true)))
    .limit(1);

  const assignedRole: UserRole =
    normalizedEmail === OWNER_BOOTSTRAP_EMAIL || existingAdmins.length === 0
      ? 'SUPER_ADMIN'
      : 'AUDITOR';

  const [created] = await db
    .insert(users)
    .values({
      uid,
      email: normalizedEmail || `${uid}@unknown.local`,
      displayName: displayName || normalizedEmail.split('@')[0] || 'Cán bộ',
      role: assignedRole,
      siteId: null,
      isActive: true,
    })
    .returning();

  return {
    id: created.id,
    uid: created.uid,
    email: created.email,
    displayName: created.displayName || created.email.split('@')[0],
    role: assignedRole,
    siteId: created.siteId,
    assignedCounterId: created.assignedCounterId,
    isActive: created.isActive,
  };
}

export async function listAdminUsers(filterSiteId?: number): Promise<AdminUserDTO[]> {
  await ensureSeeded();
  const [allUsers, allSites, allCounters] = await Promise.all([
    db.select().from(users).orderBy(asc(users.id)),
    db.select().from(sites),
    db.select().from(counters),
  ]);

  const siteMap = new Map(allSites.map((s) => [s.id, s]));
  const counterMap = new Map(allCounters.map((c) => [c.id, c]));

  const scoped = filterSiteId
    ? allUsers.filter((u) => u.siteId === filterSiteId || u.siteId === null)
    : allUsers;

  return scoped.map((u) => {
    const s = u.siteId ? siteMap.get(u.siteId) : undefined;
    const c = u.assignedCounterId ? counterMap.get(u.assignedCounterId) : undefined;
    return {
      id: u.id,
      uid: u.uid,
      email: u.email,
      displayName: u.displayName || u.email.split('@')[0],
      role: isValidRole(u.role) ? u.role : 'AUDITOR',
      siteId: u.siteId,
      siteCode: s?.siteCode ?? null,
      siteName: s?.siteName ?? null,
      assignedCounterId: u.assignedCounterId,
      assignedCounterNumber: c?.counterNumber ?? null,
      departmentNote: u.departmentNote,
      isActive: u.isActive,
      isPendingLogin: u.uid.startsWith('pending:'),
      createdAt: u.createdAt ? u.createdAt.toISOString() : new Date().toISOString(),
    };
  });
}

export async function createOrInviteAdminUser(
  actor: ActorContext,
  payload: {
    email: string;
    displayName: string;
    role: string;
    siteId?: number | null;
    assignedCounterId?: number | null;
    departmentNote?: string | null;
  },
): Promise<AdminUserDTO> {
  if (!hasPermission(actor.role, 'manage_users_site')) {
    throw new ForbiddenError('Vai trò của bạn không có quyền tạo hoặc phân quyền tài khoản.');
  }
  const email = payload.email.trim().toLowerCase();
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error('Địa chỉ email không hợp lệ.');
  }
  if (!isValidRole(payload.role)) {
    throw new Error('Vai trò phân quyền không hợp lệ.');
  }
  const targetRole: UserRole = payload.role;
  if (!canAssignRole(actor.role, targetRole)) {
    throw new ForbiddenError(
      `Vai trò ${actor.role} không được phép gán vai trò ${targetRole}. Chỉ Quản trị Hệ thống TP mới có quyền này.`,
    );
  }

  let targetSiteId: number | null = payload.siteId ?? null;
  if (actor.role === 'SITE_ADMIN') {
    if (!actor.siteId) {
      throw new ForbiddenError('Tài khoản Quản trị Điểm chưa được gán Trung tâm phụ trách.');
    }
    targetSiteId = actor.siteId;
  } else if (['SITE_ADMIN', 'RECEPTIONIST', 'STAFF'].includes(targetRole) && !targetSiteId) {
    throw new Error('Vai trò Quản trị Điểm, Lễ tân hoặc Cán bộ quầy cần được gán Trung tâm cụ thể.');
  }

  if (targetSiteId && !canManageTargetSite(actor, targetSiteId)) {
    throw new ForbiddenError('Bạn chỉ được quản lý nhân sự trong Trung tâm phụ trách của mình.');
  }

  const dup = await db
    .select({ id: users.id })
    .from(users)
    .where(sql`lower(${users.email}) = ${email}`)
    .limit(1);
  if (dup.length > 0) {
    throw new Error(`Email ${email} đã tồn tại trong danh sách phân quyền.`);
  }

  const [created] = await db
    .insert(users)
    .values({
      uid: `pending:${email}`,
      email,
      displayName: payload.displayName.trim() || email.split('@')[0],
      role: targetRole,
      siteId: targetRole === 'SUPER_ADMIN' ? null : targetSiteId,
      assignedCounterId: targetRole === 'STAFF' ? payload.assignedCounterId ?? null : null,
      departmentNote: payload.departmentNote?.trim() || null,
      isActive: true,
      updatedAt: new Date(),
    })
    .returning();

  await recordAuditLog({
    actor,
    siteId: created.siteId,
    action: 'CREATE_USER',
    targetType: 'USER',
    targetLabel: created.email,
    summary: `Thêm tài khoản ${created.displayName} (${created.email}) với vai trò ${targetRole}`,
  });

  const all = await listAdminUsers();
  return all.find((u) => u.id === created.id)!;
}

export async function updateAdminUser(
  actor: ActorContext,
  userId: number,
  patch: {
    displayName?: string;
    role?: string;
    siteId?: number | null;
    assignedCounterId?: number | null;
    departmentNote?: string | null;
    isActive?: boolean;
  },
): Promise<AdminUserDTO> {
  if (!hasPermission(actor.role, 'manage_users_site')) {
    throw new ForbiddenError('Vai trò của bạn không có quyền cập nhật phân quyền tài khoản.');
  }

  const [target] = await db.select().from(users).where(eq(users.id, userId));
  if (!target) throw new Error('Không tìm thấy tài khoản cần cập nhật.');

  const currentRole: UserRole = isValidRole(target.role) ? target.role : 'AUDITOR';
  const nextRole: UserRole = patch.role !== undefined ? (isValidRole(patch.role) ? patch.role : currentRole) : currentRole;

  if (actor.role !== 'SUPER_ADMIN') {
    if (['SUPER_ADMIN', 'SITE_ADMIN'].includes(currentRole)) {
      throw new ForbiddenError('Quản trị Điểm không được chỉnh sửa tài khoản Super Admin hoặc Quản trị Điểm khác.');
    }
    if (!canAssignRole(actor.role, nextRole)) {
      throw new ForbiddenError(`Không được phép nâng vai trò lên ${nextRole}.`);
    }
    if (!target.siteId || !canManageTargetSite(actor, target.siteId)) {
      throw new ForbiddenError('Bạn chỉ được chỉnh sửa tài khoản thuộc Trung tâm của mình.');
    }
  }

  const nextActive = patch.isActive !== undefined ? Boolean(patch.isActive) : target.isActive;

  // Prevent locking out the last active SUPER_ADMIN
  if (currentRole === 'SUPER_ADMIN' && (nextRole !== 'SUPER_ADMIN' || !nextActive)) {
    const activeSupers = await db
      .select({ id: users.id })
      .from(users)
      .where(and(eq(users.role, 'SUPER_ADMIN'), eq(users.isActive, true)));
    if (activeSupers.length <= 1) {
      throw new Error('Không thể hạ quyền hoặc khóa Quản trị Hệ thống TP cuối cùng đang hoạt động.');
    }
  }

  const nextSiteId =
    nextRole === 'SUPER_ADMIN'
      ? null
      : patch.siteId !== undefined
      ? patch.siteId
      : target.siteId;

  if (nextSiteId && !canManageTargetSite(actor, nextSiteId)) {
    throw new ForbiddenError('Không thể chuyển tài khoản sang Trung tâm ngoài phạm vi phụ trách.');
  }

  const [updated] = await db
    .update(users)
    .set({
      displayName: patch.displayName?.trim() || target.displayName,
      role: nextRole,
      siteId: nextSiteId,
      assignedCounterId:
        nextRole === 'STAFF'
          ? patch.assignedCounterId !== undefined
            ? patch.assignedCounterId
            : target.assignedCounterId
          : null,
      departmentNote:
        patch.departmentNote !== undefined ? (patch.departmentNote?.trim() || null) : target.departmentNote,
      isActive: nextActive,
      updatedAt: new Date(),
    })
    .where(eq(users.id, userId))
    .returning();

  await recordAuditLog({
    actor,
    siteId: updated.siteId,
    action: 'UPDATE_USER',
    targetType: 'USER',
    targetLabel: updated.email,
    summary: `Cập nhật ${updated.email}: vai trò ${currentRole} → ${nextRole}, trạng thái ${nextActive ? 'Hoạt động' : 'Đã khóa'}`,
  });

  const all = await listAdminUsers();
  return all.find((u) => u.id === updated.id)!;
}

export async function listServicesForAdmin(siteId?: number): Promise<ServiceDTO[]> {
  await ensureSeeded();
  const rows = siteId
    ? await db.select().from(services).where(eq(services.siteId, siteId)).orderBy(asc(services.id))
    : await db.select().from(services).orderBy(asc(services.siteId), asc(services.id));
  return rows;
}

export async function createServiceConfig(
  actor: ActorContext,
  payload: {
    siteId: number;
    categoryName: string;
    categoryEn?: string;
    categoryIcon?: string;
    serviceName: string;
    serviceEn?: string;
    prefix: string;
    counterMapping: string;
    estimatedMinutes: number;
    maxQuotaPerDay?: number | null;
    note?: string | null;
  },
): Promise<ServiceDTO> {
  if (!hasPermission(actor.role, 'manage_services')) {
    throw new ForbiddenError('Vai trò của bạn không có quyền cấu hình danh mục thủ tục.');
  }
  if (!canManageTargetSite(actor, payload.siteId)) {
    throw new ForbiddenError('Bạn chỉ được cấu hình thủ tục trong Trung tâm phụ trách.');
  }

  const prefix = payload.prefix.trim().toUpperCase();
  if (!/^[A-Z]{1,3}$/.test(prefix)) {
    throw new Error('Mã đầu số (Prefix) phải gồm 1–3 chữ cái in hoa (VD: A, B, H).');
  }
  const existingPref = await db
    .select({ id: services.id })
    .from(services)
    .where(and(eq(services.siteId, payload.siteId), eq(services.prefix, prefix)))
    .limit(1);
  if (existingPref.length > 0) {
    throw new Error(`Đầu số "${prefix}" đã tồn tại tại Trung tâm này.`);
  }

  const sla = Math.max(1, Math.min(180, Number(payload.estimatedMinutes) || 15));
  const quota =
    payload.maxQuotaPerDay !== null && payload.maxQuotaPerDay !== undefined && Number(payload.maxQuotaPerDay) > 0
      ? Number(payload.maxQuotaPerDay)
      : null;

  const [created] = await db
    .insert(services)
    .values({
      siteId: payload.siteId,
      categoryName: payload.categoryName.trim() || 'Thủ tục hành chính',
      categoryEn: payload.categoryEn?.trim() || 'Administrative Service',
      categoryIcon: payload.categoryIcon || 'general',
      serviceName: payload.serviceName.trim(),
      serviceEn: payload.serviceEn?.trim() || payload.serviceName.trim(),
      prefix,
      counterMapping: payload.counterMapping.trim() || '01',
      estimatedMinutes: sla,
      maxQuotaPerDay: quota,
      isPriorityService: false,
      isActive: true,
      note: payload.note?.trim() || null,
    })
    .returning();

  await recordAuditLog({
    actor,
    siteId: created.siteId,
    action: 'CREATE_SERVICE',
    targetType: 'SERVICE',
    targetLabel: `${created.prefix} · ${created.serviceName}`,
    summary: `Thêm thủ tục mới ${created.prefix} (${created.serviceName}), SLA ${sla} phút, quầy ${created.counterMapping}`,
  });

  return created;
}

export async function updateServiceConfig(
  actor: ActorContext,
  serviceId: number,
  patch: {
    serviceName?: string;
    categoryName?: string;
    counterMapping?: string;
    estimatedMinutes?: number;
    maxQuotaPerDay?: number | null;
    isActive?: boolean;
    note?: string | null;
  },
): Promise<ServiceDTO> {
  if (!hasPermission(actor.role, 'manage_services')) {
    throw new ForbiddenError('Vai trò của bạn không có quyền chỉnh sửa thủ tục.');
  }

  const [existing] = await db.select().from(services).where(eq(services.id, serviceId));
  if (!existing) throw new Error('Không tìm thấy thủ tục cần cập nhật.');
  if (!canManageTargetSite(actor, existing.siteId)) {
    throw new ForbiddenError('Bạn chỉ được chỉnh sửa thủ tục trong Trung tâm phụ trách.');
  }

  const nextSla =
    patch.estimatedMinutes !== undefined
      ? Math.max(1, Math.min(180, Number(patch.estimatedMinutes) || existing.estimatedMinutes))
      : existing.estimatedMinutes;
  const nextQuota =
    patch.maxQuotaPerDay !== undefined
      ? patch.maxQuotaPerDay === null || Number(patch.maxQuotaPerDay) <= 0
        ? null
        : Number(patch.maxQuotaPerDay)
      : existing.maxQuotaPerDay;

  const [updated] = await db
    .update(services)
    .set({
      serviceName: patch.serviceName?.trim() || existing.serviceName,
      categoryName: patch.categoryName?.trim() || existing.categoryName,
      counterMapping: patch.counterMapping?.trim() || existing.counterMapping,
      estimatedMinutes: nextSla,
      maxQuotaPerDay: nextQuota,
      isActive: patch.isActive !== undefined ? Boolean(patch.isActive) : existing.isActive,
      note: patch.note !== undefined ? (patch.note?.trim() || null) : existing.note,
    })
    .where(eq(services.id, serviceId))
    .returning();

  await recordAuditLog({
    actor,
    siteId: updated.siteId,
    action: 'UPDATE_SERVICE',
    targetType: 'SERVICE',
    targetLabel: `${updated.prefix} · ${updated.serviceName}`,
    summary: `Cập nhật thủ tục ${updated.prefix}: SLA ${updated.estimatedMinutes}p, hạn mức ${updated.maxQuotaPerDay ?? 'Không giới hạn'}, quầy ${updated.counterMapping}, ${updated.isActive ? 'Đang mở' : 'Tạm ẩn'}`,
  });

  return updated;
}

export async function listCountersForAdmin(siteId?: number): Promise<CounterDTO[]> {
  await ensureSeeded();
  const rows = siteId
    ? await db
        .select()
        .from(counters)
        .where(eq(counters.siteId, siteId))
        .orderBy(asc(counters.counterNumber))
    : await db
        .select()
        .from(counters)
        .orderBy(asc(counters.siteId), asc(counters.counterNumber));

  return rows.map((c) => ({
    id: c.id,
    siteId: c.siteId,
    counterNumber: c.counterNumber,
    counterName: c.counterName,
    primaryPrefixes: c.primaryPrefixes,
    secondaryPrefixes: c.secondaryPrefixes,
    status: c.status as CounterDTO['status'],
    pauseReason: c.pauseReason,
    pauseUntil: c.pauseUntil ? c.pauseUntil.toISOString() : null,
    staffName: c.staffName,
    staffCode: c.staffCode,
    staffTitle: c.staffTitle,
    staffAvatar: c.staffAvatar,
    departmentName: c.departmentName,
    shiftStartTime: c.shiftStartTime ? c.shiftStartTime.toISOString() : null,
    currentTicketId: c.currentTicketId,
    feedbackTicketId: c.feedbackTicketId,
    lastFeedbackStatus: c.lastFeedbackStatus,
    transferGuide: null,
  }));
}

export async function createCounterConfig(
  actor: ActorContext,
  payload: {
    siteId: number;
    counterNumber: string;
    counterName: string;
    primaryPrefixes: string;
    secondaryPrefixes?: string;
    staffName: string;
    staffCode: string;
    staffTitle?: string;
    departmentName: string;
  },
): Promise<CounterDTO> {
  if (!hasPermission(actor.role, 'manage_counters')) {
    throw new ForbiddenError('Vai trò của bạn không có quyền tạo mới quầy giao dịch.');
  }
  if (!canManageTargetSite(actor, payload.siteId)) {
    throw new ForbiddenError('Bạn chỉ được cấu hình quầy trong Trung tâm phụ trách.');
  }

  const counterNum = payload.counterNumber.trim().padStart(2, '0');
  if (!/^\d{2,3}$/.test(counterNum)) {
    throw new Error('Số hiệu quầy phải là số (VD: 03, 09, 15).');
  }

  const dup = await db
    .select({ id: counters.id })
    .from(counters)
    .where(and(eq(counters.siteId, payload.siteId), eq(counters.counterNumber, counterNum)))
    .limit(1);
  if (dup.length > 0) {
    throw new Error(`Quầy số ${counterNum} đã tồn tại tại Trung tâm này.`);
  }

  const cleanPrimaries = payload.primaryPrefixes
    .split(',')
    .map((p) => p.trim().toUpperCase())
    .filter(Boolean)
    .join(',');
  const cleanSecondaries = (payload.secondaryPrefixes ?? '')
    .split(',')
    .map((p) => p.trim().toUpperCase())
    .filter(Boolean)
    .join(',');

  if (!cleanPrimaries) {
    throw new Error('Vui lòng nhập ít nhất 1 đầu số chính (VD: A).');
  }

  const [created] = await db
    .insert(counters)
    .values({
      siteId: payload.siteId,
      counterNumber: counterNum,
      counterName: payload.counterName.trim() || `Quầy ${counterNum}`,
      primaryPrefixes: cleanPrimaries,
      secondaryPrefixes: cleanSecondaries,
      status: 'OPEN',
      staffName: payload.staffName.trim().toUpperCase(),
      staffCode: payload.staffCode.trim().toUpperCase(),
      staffTitle: payload.staffTitle?.trim() || 'Chuyên viên tiếp nhận',
      staffAvatar: DEFAULT_AVATAR,
      departmentName: payload.departmentName.trim() || 'Bộ phận Một cửa',
      shiftStartTime: new Date(),
    })
    .returning();

  await recordAuditLog({
    actor,
    siteId: created.siteId,
    action: 'CREATE_COUNTER',
    targetType: 'COUNTER',
    targetLabel: `Quầy ${created.counterNumber}`,
    summary: `Thêm Quầy ${created.counterNumber} (${created.staffName}) · Đầu số chính [${created.primaryPrefixes}], phụ [${created.secondaryPrefixes || 'Không'}]`,
  });

  const all = await listCountersForAdmin(created.siteId);
  return all.find((c) => c.id === created.id)!;
}

export async function updateCounterConfig(
  actor: ActorContext,
  counterId: number,
  patch: {
    counterName?: string;
    primaryPrefixes?: string;
    secondaryPrefixes?: string;
    staffName?: string;
    staffCode?: string;
    staffTitle?: string;
    departmentName?: string;
    status?: 'OPEN' | 'PAUSED' | 'CLOSED';
  },
): Promise<CounterDTO> {
  if (!hasPermission(actor.role, 'manage_counters')) {
    throw new ForbiddenError('Vai trò của bạn không có quyền cấu hình quầy giao dịch.');
  }

  const [existing] = await db.select().from(counters).where(eq(counters.id, counterId));
  if (!existing) throw new Error('Không tìm thấy quầy giao dịch.');
  if (!canManageTargetSite(actor, existing.siteId)) {
    throw new ForbiddenError('Bạn chỉ được cấu hình quầy trong Trung tâm phụ trách.');
  }

  const cleanPrimaries =
    patch.primaryPrefixes !== undefined
      ? patch.primaryPrefixes
          .split(',')
          .map((p) => p.trim().toUpperCase())
          .filter(Boolean)
          .join(',')
      : existing.primaryPrefixes;

  const cleanSecondaries =
    patch.secondaryPrefixes !== undefined
      ? patch.secondaryPrefixes
          .split(',')
          .map((p) => p.trim().toUpperCase())
          .filter(Boolean)
          .join(',')
      : existing.secondaryPrefixes;

  if (!cleanPrimaries) {
    throw new Error('Quầy phải có ít nhất 1 đầu số chính.');
  }

  const nextStatus =
    patch.status && ['OPEN', 'PAUSED', 'CLOSED'].includes(patch.status)
      ? patch.status
      : existing.status;

  const [updated] = await db
    .update(counters)
    .set({
      counterName: patch.counterName?.trim() || existing.counterName,
      primaryPrefixes: cleanPrimaries,
      secondaryPrefixes: cleanSecondaries,
      staffName: patch.staffName?.trim() ? patch.staffName.trim().toUpperCase() : existing.staffName,
      staffCode: patch.staffCode?.trim() ? patch.staffCode.trim().toUpperCase() : existing.staffCode,
      staffTitle: patch.staffTitle?.trim() || existing.staffTitle,
      departmentName: patch.departmentName?.trim() || existing.departmentName,
      status: nextStatus,
    })
    .where(eq(counters.id, counterId))
    .returning();

  await recordAuditLog({
    actor,
    siteId: updated.siteId,
    action: 'UPDATE_COUNTER',
    targetType: 'COUNTER',
    targetLabel: `Quầy ${updated.counterNumber}`,
    summary: `Cập nhật Quầy ${updated.counterNumber}: CB ${updated.staffName}, chính [${updated.primaryPrefixes}], phụ [${updated.secondaryPrefixes || 'Không'}], trạng thái ${updated.status}`,
  });

  const all = await listCountersForAdmin(updated.siteId);
  return all.find((c) => c.id === updated.id)!;
}

export async function listConfigAuditLogs(
  siteId?: number,
  limit = 40,
): Promise<ConfigAuditLogDTO[]> {
  await ensureSeeded();
  const [rows, allSites] = await Promise.all([
    siteId
      ? db
          .select()
          .from(configAuditLogs)
          .where(eq(configAuditLogs.siteId, siteId))
          .orderBy(desc(configAuditLogs.createdAt))
          .limit(limit)
      : db
          .select()
          .from(configAuditLogs)
          .orderBy(desc(configAuditLogs.createdAt))
          .limit(limit),
    db.select().from(sites),
  ]);

  const siteMap = new Map(allSites.map((s) => [s.id, s]));
  return rows.map((r) => ({
    id: r.id,
    actorEmail: r.actorEmail,
    actorRole: r.actorRole,
    siteId: r.siteId,
    siteCode: r.siteId ? siteMap.get(r.siteId)?.siteCode ?? null : null,
    action: r.action,
    targetType: r.targetType,
    targetLabel: r.targetLabel,
    summary: r.summary,
    createdAt: r.createdAt.toISOString(),
  }));
}
