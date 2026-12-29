import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { db } from './index.ts';
import {
  bookings,
  counters,
  feedbacks,
  priorityPendings,
  services,
  sites,
  systemConfig,
  ticketLogs,
  tickets,
  users,
} from './schema.ts';
import {
  computeProtectedInsertion,
  computeRoundedEtaMinutes,
  isTicketEffectivelyLocked,
  type QueueNode,
  type QueuePolicy,
} from './queue-engine.ts';
import type {
  BookingDTO,
  CallAnnouncementEvent,
  CounterDTO,
  DashboardAnalyticsDTO,
  FeedbackDTO,
  ManualCallPreviewDTO,
  PriorityPendingDTO,
  ServiceDTO,
  SiteDTO,
  SiteSnapshotDTO,
  SystemConfigDTO,
  TicketDTO,
  TimeSlotDTO,
  TransferGuideDTO,
} from '../types/qms.ts';

const AVATAR_F1 = '/src/assets/images/officer_avatar_female_1_1798529626763.jpg';
const AVATAR_M1 = '/src/assets/images/officer_avatar_male_1_1798529625885.jpg';
const AVATAR_F2 = '/src/assets/images/officer_avatar_female_2_1798529626627.jpg';

export class CheckInValidationError extends Error {
  failedStep: 1 | 2 | 3;
  errorCode: string;
  details: Record<string, string | number | null>;

  constructor(
    message: string,
    failedStep: 1 | 2 | 3,
    errorCode: string,
    details: Record<string, string | number | null> = {},
  ) {
    super(message);
    this.name = 'CheckInValidationError';
    this.failedStep = failedStep;
    this.errorCode = errorCode;
    this.details = details;
  }
}

export const BOOKING_SLOTS: Array<{
  slot: string;
  period: 'Sáng' | 'Chiều';
  startHHMM: string;
  endHHMM: string;
  isImmediate?: boolean;
}> = [
  { slot: 'Check-in ngay (Khung hiện tại)', period: 'Sáng', startHHMM: '00:00', endHHMM: '23:59', isImmediate: true },
  { slot: '07:30 - 08:30', period: 'Sáng', startHHMM: '07:30', endHHMM: '08:30' },
  { slot: '08:30 - 09:30', period: 'Sáng', startHHMM: '08:30', endHHMM: '09:30' },
  { slot: '09:30 - 10:30', period: 'Sáng', startHHMM: '09:30', endHHMM: '10:30' },
  { slot: '10:30 - 11:30', period: 'Sáng', startHHMM: '10:30', endHHMM: '11:30' },
  { slot: '13:30 - 14:30', period: 'Chiều', startHHMM: '13:30', endHHMM: '14:30' },
  { slot: '14:30 - 15:30', period: 'Chiều', startHHMM: '14:30', endHHMM: '15:30' },
  { slot: '15:30 - 16:30', period: 'Chiều', startHHMM: '15:30', endHHMM: '16:30' },
];

export function getVietnamDateString(date = new Date()): string {
  const vn = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  return vn.toISOString().slice(0, 10);
}

export function getVietnamMinutesOfDay(date = new Date()): number {
  const vn = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  return vn.getUTCHours() * 60 + vn.getUTCMinutes();
}

function parseHHMMToMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map((n) => Number(n) || 0);
  return h * 60 + m;
}

function formatMinutesToHHMM(totalMin: number): string {
  const clamped = Math.max(0, Math.min(23 * 60 + 59, totalMin));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/**
 * CALC-01: Wait time = Time_Call - Time_Issue MINUS lunch break overlap (11:30 - 13:30)
 */
export function computeWaitSecondsExcludingLunch(
  fromDate: Date,
  toDate: Date,
  lunchStartHHMM: string,
  lunchEndHHMM: string,
): number {
  const rawSeconds = Math.max(0, Math.floor((toDate.getTime() - fromDate.getTime()) / 1000));
  if (rawSeconds === 0) return 0;

  const startMin = getVietnamMinutesOfDay(fromDate);
  const endMin = getVietnamMinutesOfDay(toDate);
  if (endMin <= startMin) return rawSeconds;

  const lunchStart = parseHHMMToMinutes(lunchStartHHMM);
  const lunchEnd = parseHHMMToMinutes(lunchEndHHMM);

  const overlapStart = Math.max(startMin, lunchStart);
  const overlapEnd = Math.min(endMin, lunchEnd);
  const overlapSeconds = overlapEnd > overlapStart ? (overlapEnd - overlapStart) * 60 : 0;

  return Math.max(0, rawSeconds - overlapSeconds);
}

function getEffectiveDepartmentPrefix(t: { prefix: string; targetPrefix?: string | null }): string {
  return t.targetPrefix || t.prefix;
}

function parsePrefixes(csv: string): string[] {
  return csv
    .split(',')
    .map((p) => p.trim().toUpperCase())
    .filter(Boolean);
}

function toQueuePolicy(cfg: SystemConfigDTO): QueuePolicy {
  return {
    delayPriority: cfg.delayPriority,
    delayBooking: cfg.delayBooking,
    delayRestore: cfg.delayRestore,
    showWindow: cfg.showWindow,
    maxOvertake: cfg.maxOvertake,
    waitLockMinutes: cfg.waitLockMinutes,
  };
}

let seedPromise: Promise<void> | null = null;

export async function ensureSeeded(): Promise<void> {
  if (!seedPromise) {
    seedPromise = runSeedIfEmpty().catch((err) => {
      seedPromise = null;
      throw err;
    });
  }
  return seedPromise;
}

async function runSeedIfEmpty(): Promise<void> {
  const existingSites = await db.select().from(sites).limit(1);
  if (existingSites.length > 0) {
    const existingCfg = await db.select().from(systemConfig).limit(1);
    if (existingCfg.length === 0) {
      await db.insert(systemConfig).values({});
    }
    return;
  }

  // 1. Insert System Config with Appendix v2.1.1 Section 9 defaults
  await db.insert(systemConfig).values({
    startTime: '07:30',
    endTime: '16:30',
    lunchStart: '11:30',
    lunchEnd: '13:30',
    enforceWorkingHours: false,
    maxSkippedTimes: 3,
    ticketPadding: 4,
    autoCancelTime: '17:00:00',
    vipDelaySteps: 1,
    delayPriority: 1,
    delayBooking: 2,
    delayRestore: 3,
    showWindow: 3,
    maxOvertake: 3,
    waitLockMinutes: 45,
    recallGapSeconds: 10,
    pendingTimeMinutes: 30,
    transferUndoSeconds: 10,
    allowManualCall: true,
    manualReasonRequired: true,
    manualCallAlertPercent: 10,
    priorityPendingValidMin: 30,
    quotaLowPercent: 10,
    callMergeMode: 'sequential',
    proxyThresholdMs: 1000,
    etaRoundingMinutes: 5,
    waitingAlertThreshold: 15,
    bookingWindowMinutes: 15,
    slotMaxQuota: 10,
    dailyReportEmails: 'lanhdao@tphcm.gov.vn,giamdoc@hcc.tphcm.gov.vn',
  });

  // 2. Insert 3 Sites
  const insertedSites = await db
    .insert(sites)
    .values([
      {
        siteCode: 'HCM',
        siteName: 'Trung tâm Phục vụ Hành chính công TP. Hồ Chí Minh',
        address: '86 Lê Thánh Tôn, Phường Bến Nghé, Quận 1, TP. Hồ Chí Minh',
        lat: 10.7769,
        lng: 106.7009,
        isOfflineMode: false,
        marqueeText:
          'CHÀO MỪNG QUÝ CÔNG DÂN ĐẾN TRUNG TÂM PHỤC VỤ HÀNH CHÍNH CÔNG TP. HỒ CHÍ MINH  •  GIỜ LÀM VIỆC: SÁNG 07:30 - 11:30 | CHIỀU 13:30 - 16:30  •  QUÝ KHÁCH ĐÃ ĐẶT LỊCH QUA APP VUI LÒNG QUÉT MÃ QR TẠI KIOSK ĐỂ NHẬN PHIẾU ƯU TIÊN.',
      },
      {
        siteCode: 'BD',
        siteName: 'Trung tâm Phục vụ Hành chính công Bình Dương',
        address: 'Tầng 1 Tháp B, Trung tâm Hành chính tỉnh Bình Dương, TP. Thủ Dầu Một',
        lat: 11.0528,
        lng: 106.682,
        isOfflineMode: false,
        marqueeText:
          'TRUNG TÂM PHỤC VỤ HÀNH CHÍNH CÔNG BÌNH DƯƠNG  •  HÀNH CHÍNH PHỤC VỤ — MINH BẠCH — HIỆN ĐẠI  •  ĐẶT LỊCH TRỰC TUYẾN TRƯỚC ĐỂ TIẾT KIỆM THỜI GIAN CHỜ ĐỢI.',
      },
      {
        siteCode: 'VT',
        siteName: 'Trung tâm Phục vụ Hành chính công Bà Rịa - Vũng Tàu',
        address: 'Số 04 Nguyễn Tất Thành, Phường Phước Trung, TP. Bà Rịa',
        lat: 10.4991,
        lng: 107.1691,
        isOfflineMode: false,
        marqueeText:
          'TRUNG TÂM PHỤC VỤ HÀNH CHÍNH CÔNG BÀ RỊA - VŨNG TÀU  •  CHUYỂN ĐỔI SỐ QUỐC GIA — LIÊN THÔNG THỦ TỤC MỘT CỬA  •  HỖ TRỢ ƯU TIÊN NGƯỜI CAO TUỔI, PHỤ NỮ MANG THAI.',
      },
    ])
    .returning();

  // Appendix 3.1: Prefix V replaces VIP
  const serviceTemplates = [
    {
      categoryName: 'Sở Nông nghiệp & Môi trường',
      categoryEn: 'Agriculture & Environment',
      categoryIcon: 'land',
      serviceName: 'Đất đai - Cấp mới/Cấp đổi',
      serviceEn: 'Land Rights - New / Renewal',
      prefix: 'A',
      counterMapping: '01,02,03',
      estimatedMinutes: 20,
      maxQuotaPerDay: 100,
      isPriorityService: false,
      note: 'Đông nhất',
    },
    {
      categoryName: 'Sở Nông nghiệp & Môi trường',
      categoryEn: 'Agriculture & Environment',
      categoryIcon: 'land',
      serviceName: 'Đất đai - Giao dịch bảo đảm',
      serviceEn: 'Land - Secured Transactions',
      prefix: 'B',
      counterMapping: '04,05',
      estimatedMinutes: 10,
      maxQuotaPerDay: null,
      isPriorityService: false,
      note: 'Xử lý nhanh',
    },
    {
      categoryName: 'Sở Tư pháp',
      categoryEn: 'Department of Justice',
      categoryIcon: 'justice',
      serviceName: 'Quốc tịch, hộ tịch',
      serviceEn: 'Nationality & Civil Status',
      prefix: 'C',
      counterMapping: '06,07',
      estimatedMinutes: 15,
      maxQuotaPerDay: 80,
      isPriorityService: false,
      note: 'Hộ tịch & Lý lịch tư pháp',
    },
    {
      categoryName: 'Sở Tư pháp',
      categoryEn: 'Department of Justice',
      categoryIcon: 'justice',
      serviceName: 'Công chứng',
      serviceEn: 'Notarization & Certification',
      prefix: 'D',
      counterMapping: '08',
      estimatedMinutes: 10,
      maxQuotaPerDay: null,
      isPriorityService: false,
      note: 'Chứng thực bản sao & hợp đồng',
    },
    {
      categoryName: 'Sở Xây dựng',
      categoryEn: 'Department of Construction',
      categoryIcon: 'construction',
      serviceName: 'Vận tải & Phù hiệu xe',
      serviceEn: 'Transport & Vehicle Badges',
      prefix: 'F',
      counterMapping: '11',
      estimatedMinutes: 15,
      maxQuotaPerDay: null,
      isPriorityService: false,
      note: 'Cấp phù hiệu vận tải',
    },
    {
      categoryName: 'Bảo hiểm xã hội',
      categoryEn: 'Social Insurance',
      categoryIcon: 'insurance',
      serviceName: 'BHXH & BHYT',
      serviceEn: 'Social & Health Insurance',
      prefix: 'G',
      counterMapping: '12,13',
      estimatedMinutes: 15,
      maxQuotaPerDay: null,
      isPriorityService: false,
      note: 'Sổ BHXH và thẻ BHYT',
    },
    {
      categoryName: 'Tổng hợp',
      categoryEn: 'General Services',
      categoryIcon: 'general',
      serviceName: 'Trả kết quả chung',
      serviceEn: 'General Result Pickup',
      prefix: 'K',
      counterMapping: '18,19,20',
      estimatedMinutes: 2,
      maxQuotaPerDay: null,
      isPriorityService: false,
      note: 'Chỉ trả hồ sơ, rất nhanh',
    },
    {
      categoryName: 'Ưu tiên',
      categoryEn: 'Priority Support',
      categoryIcon: 'vip',
      serviceName: 'Đối tượng ưu tiên (Người cao tuổi, Mẹ bầu, Khuyết tật)',
      serviceEn: 'Priority Citizens (Seniors, Expectant Mothers, Disabled)',
      prefix: 'V',
      counterMapping: 'ALL',
      estimatedMinutes: 10,
      maxQuotaPerDay: null,
      isPriorityService: true,
      note: 'Xác nhận tại Quầy Lễ tân trước khi cấp số V',
    },
  ];

  const today = getVietnamDateString();
  const now = new Date();
  const shiftStart = new Date(now.getTime() - 3 * 60 * 60 * 1000);

  for (const site of insertedSites) {
    const insertedServices = await db
      .insert(services)
      .values(
        serviceTemplates.map((tpl) => ({
          ...tpl,
          siteId: site.id,
        })),
      )
      .returning();

    const counterSeeds = [
      {
        counterNumber: '01',
        counterName: 'Quầy 01 - Đất đai',
        primaryPrefixes: 'A',
        secondaryPrefixes: 'B',
        status: 'OPEN',
        staffName: site.siteCode === 'HCM' ? 'NGUYỄN THỊ MINH ANH' : site.siteCode === 'BD' ? 'TRẦN THỊ THU HÀ' : 'PHẠM NGỌC LAN',
        staffCode: `CB-${site.siteCode}-01`,
        staffTitle: 'Chuyên viên chính',
        staffAvatar: AVATAR_F1,
        departmentName: 'Sở Nông nghiệp & Môi trường',
      },
      {
        counterNumber: '02',
        counterName: 'Quầy 02 - Đất đai',
        primaryPrefixes: 'A',
        secondaryPrefixes: 'B',
        status: 'OPEN',
        staffName: site.siteCode === 'HCM' ? 'LÊ QUỐC BẢO' : site.siteCode === 'BD' ? 'NGUYỄN VĂN HÙNG' : 'ĐỖ MINH TUẤN',
        staffCode: `CB-${site.siteCode}-02`,
        staffTitle: 'Chuyên viên tiếp nhận',
        staffAvatar: AVATAR_M1,
        departmentName: 'Sở Nông nghiệp & Môi trường',
      },
      {
        counterNumber: '04',
        counterName: 'Quầy 04 - Giao dịch bảo đảm',
        primaryPrefixes: 'B',
        secondaryPrefixes: 'A',
        status: 'OPEN',
        staffName: site.siteCode === 'HCM' ? 'VÕ THỊ THANH TÂM' : site.siteCode === 'BD' ? 'LÝ HOÀNG YẾN' : 'NGUYỄN THỊ MAI',
        staffCode: `CB-${site.siteCode}-04`,
        staffTitle: 'Chuyên viên pháp lý đất đai',
        staffAvatar: AVATAR_F2,
        departmentName: 'Sở Nông nghiệp & Môi trường',
      },
      {
        counterNumber: '06',
        counterName: 'Quầy 06 - Hộ tịch, Quốc tịch',
        primaryPrefixes: 'C',
        secondaryPrefixes: 'D',
        status: 'OPEN',
        staffName: site.siteCode === 'HCM' ? 'TRẦN ĐỨC THỊNH' : site.siteCode === 'BD' ? 'PHAN QUANG VINH' : 'HUỲNH TẤN PHÁT',
        staffCode: `CB-${site.siteCode}-06`,
        staffTitle: 'Cán bộ Tư pháp',
        staffAvatar: AVATAR_M1,
        departmentName: 'Sở Tư pháp',
      },
      {
        counterNumber: '08',
        counterName: 'Quầy 08 - Công chứng & Thuế',
        primaryPrefixes: 'D',
        secondaryPrefixes: 'C',
        status: 'OPEN',
        staffName: site.siteCode === 'HCM' ? 'HOÀNG THỊ KIM OANH' : site.siteCode === 'BD' ? 'BÙI THỊ NGỌC' : 'VŨ THU TRANG',
        staffCode: `CB-${site.siteCode}-08`,
        staffTitle: 'Công chứng viên / Liên thông phí',
        staffAvatar: AVATAR_F1,
        departmentName: 'Sở Tư pháp',
      },
      {
        counterNumber: '11',
        counterName: 'Quầy 11 - Vận tải & Xây dựng',
        primaryPrefixes: 'F',
        secondaryPrefixes: 'K',
        status: site.siteCode === 'VT' ? 'PAUSED' : 'OPEN',
        staffName: site.siteCode === 'HCM' ? 'PHẠM HOÀNG NAM' : site.siteCode === 'BD' ? 'ĐINH CÔNG DANH' : 'LÊ VĂN TÀI',
        staffCode: `CB-${site.siteCode}-11`,
        staffTitle: 'Chuyên viên Sở Xây dựng',
        staffAvatar: AVATAR_M1,
        departmentName: 'Sở Xây dựng',
      },
      {
        counterNumber: '12',
        counterName: 'Quầy 12 - BHXH & BHYT',
        primaryPrefixes: 'G',
        secondaryPrefixes: 'K',
        status: 'OPEN',
        staffName: site.siteCode === 'HCM' ? 'ĐẶNG THỊ HỒNG NHUNG' : site.siteCode === 'BD' ? 'NGÔ THỊ BÍCH' : 'TRỊNH PHƯƠNG THẢO',
        staffCode: `CB-${site.siteCode}-12`,
        staffTitle: 'Cán bộ Bảo hiểm Xã hội',
        staffAvatar: AVATAR_F2,
        departmentName: 'Bảo hiểm xã hội',
      },
      {
        counterNumber: '18',
        counterName: 'Quầy 18 - Trả kết quả chung',
        primaryPrefixes: 'K',
        secondaryPrefixes: 'B,D',
        status: 'OPEN',
        staffName: site.siteCode === 'HCM' ? 'NGUYỄN NGỌC DIỆP' : site.siteCode === 'BD' ? 'TÔ THỊ HẠNH' : 'CAO THỊ XUÂN',
        staffCode: `CB-${site.siteCode}-18`,
        staffTitle: 'Chuyên viên Trả kết quả',
        staffAvatar: AVATAR_F1,
        departmentName: 'Bộ phận Tổng hợp',
      },
    ];

    const insertedCounters = await db
      .insert(counters)
      .values(
        counterSeeds.map((c) => ({
          ...c,
          siteId: site.id,
          shiftStartTime: shiftStart,
        })),
      )
      .returning();

    const svcA = insertedServices.find((s) => s.prefix === 'A')!;
    const svcB = insertedServices.find((s) => s.prefix === 'B')!;
    const svcC = insertedServices.find((s) => s.prefix === 'C')!;
    const svcG = insertedServices.find((s) => s.prefix === 'G')!;
    const svcK = insertedServices.find((s) => s.prefix === 'K')!;
    const c01 = insertedCounters.find((c) => c.counterNumber === '01')!;
    const c02 = insertedCounters.find((c) => c.counterNumber === '02')!;
    const c06 = insertedCounters.find((c) => c.counterNumber === '06')!;
    const c12 = insertedCounters.find((c) => c.counterNumber === '12')!;
    const c18 = insertedCounters.find((c) => c.counterNumber === '18')!;

    const completedSeeds = [
      { svc: svcA, ctr: c01, seq: 1, num: 'A-0001', citizen: 'Trần Văn Bình', waitSec: 420, svcSec: 840, rating: 5, reasons: [], comment: 'Cán bộ hướng dẫn tận tình, thủ tục nhanh.' },
      { svc: svcA, ctr: c02, seq: 2, num: 'A-0002', citizen: 'Nguyễn Thị Hoa', waitSec: 660, svcSec: 960, rating: 4, reasons: [], comment: null },
      { svc: svcB, ctr: c01, seq: 1, num: 'B-0001', citizen: 'Lê Minh Khôi', waitSec: 300, svcSec: 540, rating: 5, reasons: [], comment: 'Rất chuyên nghiệp.' },
      { svc: svcC, ctr: c06, seq: 1, num: 'C-0001', citizen: 'Phạm Hoàng Yến', waitSec: 1080, svcSec: 720, rating: 2, reasons: ['Chờ đợi quá lâu'], comment: null },
      { svc: svcG, ctr: c12, seq: 1, num: 'G-0001', citizen: 'Võ Thành Công', waitSec: 480, svcSec: 660, rating: 5, reasons: [], comment: null },
      { svc: svcK, ctr: c18, seq: 1, num: 'K-0001', citizen: 'Đỗ Thị Thu Thủy', waitSec: 120, svcSec: 150, rating: 5, reasons: [], comment: 'Trả hồ sơ chưa tới 3 phút.' },
    ];

    for (let i = 0; i < completedSeeds.length; i++) {
      const item = completedSeeds[i];
      const issueTime = new Date(now.getTime() - (110 - i * 14) * 60 * 1000);
      const callTime = new Date(issueTime.getTime() + item.waitSec * 1000);
      const finishTime = new Date(callTime.getTime() + item.svcSec * 1000);

      const [t] = await db
        .insert(tickets)
        .values({
          siteId: site.id,
          serviceId: item.svc.id,
          ticketDate: today,
          sequenceNumber: item.seq,
          ticketNumber: item.num,
          fullTicketCode: `${site.siteCode}-${item.num}`,
          prefix: item.svc.prefix,
          citizenName: item.citizen,
          status: 'COMPLETED',
          priorityLevel: 4,
          queueOrder: 100 + i * 10,
          currentCounterId: item.ctr.id,
          recallCount: 1,
          issueTime,
          callTime,
          startTime: callTime,
          finishTime,
          waitSeconds: item.waitSec,
          serviceSeconds: item.svcSec,
        })
        .returning();

      await db.insert(ticketLogs).values([
        { ticketId: t.id, siteId: site.id, actionType: 'ISSUE', actionTime: issueTime, note: 'Phát phiếu tại Kiosk' },
        { ticketId: t.id, siteId: site.id, actionType: 'CALL', toCounterId: item.ctr.id, actionTime: callTime },
        { ticketId: t.id, siteId: site.id, actionType: 'COMPLETE', fromCounterId: item.ctr.id, actionTime: finishTime },
      ]);

      await db.insert(feedbacks).values({
        ticketId: t.id,
        siteId: site.id,
        counterId: item.ctr.id,
        staffName: item.ctr.staffName,
        rating: item.rating,
        reasons: JSON.stringify(item.reasons),
        comment: item.comment,
        responseMs: 6500,
        isSuspectedProxy: false,
        createdAt: finishTime,
      });
    }

    // Seed currently SERVING tickets on Quầy 01 and Quầy 06
    const [servingA] = await db
      .insert(tickets)
      .values({
        siteId: site.id,
        serviceId: svcA.id,
        ticketDate: today,
        sequenceNumber: 3,
        ticketNumber: 'A-0003',
        fullTicketCode: `${site.siteCode}-A-0003`,
        prefix: 'A',
        citizenName: 'Nguyễn Văn Hùng',
        idSource: 'CCCD',
        status: 'SERVING',
        priorityLevel: 4,
        queueOrder: 200,
        currentCounterId: c01.id,
        recallCount: 1,
        issueTime: new Date(now.getTime() - 18 * 60 * 1000),
        callTime: new Date(now.getTime() - 5 * 60 * 1000),
        startTime: new Date(now.getTime() - 5 * 60 * 1000),
        waitSeconds: 780,
      })
      .returning();

    const [servingC] = await db
      .insert(tickets)
      .values({
        siteId: site.id,
        serviceId: svcC.id,
        ticketDate: today,
        sequenceNumber: 2,
        ticketNumber: 'C-0002',
        fullTicketCode: `${site.siteCode}-C-0002`,
        prefix: 'C',
        citizenName: 'Trần Mỹ Linh',
        idSource: 'Booking',
        status: 'SERVING',
        priorityLevel: 2,
        queueOrder: 210,
        currentCounterId: c06.id,
        recallCount: 1,
        issueTime: new Date(now.getTime() - 12 * 60 * 1000),
        callTime: new Date(now.getTime() - 3 * 60 * 1000),
        startTime: new Date(now.getTime() - 3 * 60 * 1000),
        waitSeconds: 540,
      })
      .returning();

    await db.update(counters).set({ currentTicketId: servingA.id }).where(eq(counters.id, c01.id));
    await db.update(counters).set({ currentTicketId: servingC.id }).where(eq(counters.id, c06.id));

    // Seed WAITING tickets using Appendix v2.1.1 5-tier classes (2=Booking, 4=Normal)
    const waitingSeeds = [
      { svc: svcA, seq: 4, num: 'A-0004', citizen: 'Lê Thanh Sơn', priority: 4, order: 100, minsAgo: 14, shown: true },
      { svc: svcA, seq: 5, num: 'A-0005', citizen: 'Phạm Thị Ngọc Mai', priority: 4, order: 200, minsAgo: 11, shown: true },
      { svc: svcA, seq: 6, num: 'A-0006', citizen: 'Đoàn Văn Khải', priority: 2, order: 300, minsAgo: 8, shown: true },
      { svc: svcB, seq: 2, num: 'B-0002', citizen: 'Huỳnh Quốc Dũng', priority: 4, order: 100, minsAgo: 9, shown: true },
      { svc: svcC, seq: 3, num: 'C-0003', citizen: 'Ngô Minh Châu', priority: 4, order: 100, minsAgo: 7, shown: true },
      { svc: svcG, seq: 2, num: 'G-0002', citizen: 'Bùi Thị Tuyết', priority: 4, order: 100, minsAgo: 5, shown: true },
      { svc: svcK, seq: 2, num: 'K-0002', citizen: 'Vũ Anh Tuấn', priority: 4, order: 100, minsAgo: 3, shown: true },
    ];

    for (const w of waitingSeeds) {
      const issueTime = new Date(now.getTime() - w.minsAgo * 60 * 1000);
      const [wt] = await db
        .insert(tickets)
        .values({
          siteId: site.id,
          serviceId: w.svc.id,
          ticketDate: today,
          sequenceNumber: w.seq,
          ticketNumber: w.num,
          fullTicketCode: `${site.siteCode}-${w.num}`,
          prefix: w.svc.prefix,
          citizenName: w.citizen,
          status: 'WAITING',
          priorityLevel: w.priority,
          queueOrder: w.order,
          shownInUpcoming: w.shown,
          issueTime,
        })
        .returning();

      await db.insert(ticketLogs).values({
        ticketId: wt.id,
        siteId: site.id,
        actionType: 'ISSUE',
        actionTime: issueTime,
        note: w.priority === 2 ? 'Check-in từ đặt lịch' : 'Phát phiếu vãng lai tại Kiosk',
      });
    }

    // Seed 1 ready-to-scan sample Booking per site
    const sampleBookingCode = `BK-${site.siteCode}-${today.replace(/-/g, '')}-001`;
    const qrPayload = JSON.stringify({
      bookingCode: sampleBookingCode,
      siteCode: site.siteCode,
      serviceDate: today,
      timeSlot: 'Check-in ngay (Khung hiện tại)',
    });
    await db.insert(bookings).values({
      bookingCode: sampleBookingCode,
      siteId: site.id,
      serviceId: svcA.id,
      serviceDate: today,
      timeSlot: 'Check-in ngay (Khung hiện tại)',
      citizenName: site.siteCode === 'HCM' ? 'Nguyễn Hoàng Phúc' : site.siteCode === 'BD' ? 'Trần Thị Bích Ngọc' : 'Lê Quốc Khánh',
      citizenPhone: '0909123456',
      citizenIdNumber: '079092004518',
      status: 'BOOKED',
      qrPayload,
    });

    // Seed 1 sample Priority Pending (XN-0001) per site for Receptionist workflow demo
    await db.insert(priorityPendings).values({
      siteId: site.id,
      pendingDate: today,
      sequenceNumber: 1,
      pendingCode: 'XN-0001',
      citizenName: site.siteCode === 'HCM' ? 'Nguyễn Văn Tám (78 tuổi)' : 'Trần Thị Tư (74 tuổi)',
      birthYear: '1948',
      idSource: 'CCCD',
      status: 'PENDING',
      expiresAt: new Date(now.getTime() + 30 * 60 * 1000),
    });
  }
}

export async function getSystemConfig(): Promise<SystemConfigDTO> {
  await ensureSeeded();
  const rows = await db.select().from(systemConfig).limit(1);
  if (rows.length === 0) {
    const [created] = await db.insert(systemConfig).values({}).returning();
    return {
      ...created,
      callMergeMode: (created.callMergeMode === 'batch' ? 'batch' : 'sequential'),
    };
  }
  const r = rows[0];
  return {
    ...r,
    callMergeMode: r.callMergeMode === 'batch' ? 'batch' : 'sequential',
  };
}

export async function updateSystemConfig(patch: Partial<SystemConfigDTO>): Promise<SystemConfigDTO> {
  const current = await getSystemConfig();
  const [updated] = await db
    .update(systemConfig)
    .set({
      startTime: patch.startTime ?? current.startTime,
      endTime: patch.endTime ?? current.endTime,
      lunchStart: patch.lunchStart ?? current.lunchStart,
      lunchEnd: patch.lunchEnd ?? current.lunchEnd,
      enforceWorkingHours: patch.enforceWorkingHours ?? current.enforceWorkingHours,
      maxSkippedTimes: patch.maxSkippedTimes ?? current.maxSkippedTimes,
      ticketPadding: patch.ticketPadding ?? current.ticketPadding,
      autoCancelTime: patch.autoCancelTime ?? current.autoCancelTime,
      vipDelaySteps: patch.delayPriority ?? patch.vipDelaySteps ?? current.vipDelaySteps,
      delayPriority: patch.delayPriority ?? current.delayPriority,
      delayBooking: patch.delayBooking ?? current.delayBooking,
      delayRestore: patch.delayRestore ?? current.delayRestore,
      showWindow: patch.showWindow ?? current.showWindow,
      maxOvertake: patch.maxOvertake ?? current.maxOvertake,
      waitLockMinutes: patch.waitLockMinutes ?? current.waitLockMinutes,
      recallGapSeconds: patch.recallGapSeconds ?? current.recallGapSeconds,
      pendingTimeMinutes: patch.pendingTimeMinutes ?? current.pendingTimeMinutes,
      transferUndoSeconds: patch.transferUndoSeconds ?? current.transferUndoSeconds,
      allowManualCall: patch.allowManualCall ?? current.allowManualCall,
      manualReasonRequired: patch.manualReasonRequired ?? current.manualReasonRequired,
      manualCallAlertPercent: patch.manualCallAlertPercent ?? current.manualCallAlertPercent,
      priorityPendingValidMin: patch.priorityPendingValidMin ?? current.priorityPendingValidMin,
      quotaLowPercent: patch.quotaLowPercent ?? current.quotaLowPercent,
      callMergeMode: patch.callMergeMode ?? current.callMergeMode,
      proxyThresholdMs: patch.proxyThresholdMs ?? current.proxyThresholdMs,
      etaRoundingMinutes: patch.etaRoundingMinutes ?? current.etaRoundingMinutes,
      waitingAlertThreshold: patch.waitingAlertThreshold ?? current.waitingAlertThreshold,
      bookingWindowMinutes: patch.bookingWindowMinutes ?? current.bookingWindowMinutes,
      slotMaxQuota: patch.slotMaxQuota ?? current.slotMaxQuota,
      dailyReportEmails: patch.dailyReportEmails ?? current.dailyReportEmails,
      updatedAt: new Date(),
    })
    .where(eq(systemConfig.id, current.id))
    .returning();
  return {
    ...updated,
    callMergeMode: updated.callMergeMode === 'batch' ? 'batch' : 'sequential',
  };
}

export async function getAllSites(): Promise<SiteDTO[]> {
  await ensureSeeded();
  return db.select().from(sites).orderBy(asc(sites.id));
}

export async function toggleSiteOfflineMode(siteId: number, isOfflineMode: boolean): Promise<SiteDTO> {
  await ensureSeeded();
  const [updated] = await db
    .update(sites)
    .set({ isOfflineMode })
    .where(eq(sites.id, siteId))
    .returning();
  if (!updated) throw new Error('Không tìm thấy Trung tâm.');
  return updated;
}

export async function updateSiteMarquee(siteId: number, marqueeText: string): Promise<SiteDTO> {
  await ensureSeeded();
  const [updated] = await db
    .update(sites)
    .set({ marqueeText })
    .where(eq(sites.id, siteId))
    .returning();
  if (!updated) throw new Error('Không tìm thấy Trung tâm.');
  return updated;
}

export async function updateSiteAlerts(
  siteId: number,
  payload: {
    urgentMarquee?: string | null;
    emergencyAlertVi?: string | null;
    emergencyAlertEn?: string | null;
  },
): Promise<SiteDTO> {
  await ensureSeeded();
  const [existing] = await db.select().from(sites).where(eq(sites.id, siteId));
  if (!existing) throw new Error('Không tìm thấy Trung tâm.');
  const [updated] = await db
    .update(sites)
    .set({
      urgentMarquee: payload.urgentMarquee !== undefined ? (payload.urgentMarquee?.trim() || null) : existing.urgentMarquee,
      emergencyAlertVi:
        payload.emergencyAlertVi !== undefined ? (payload.emergencyAlertVi?.trim() || null) : existing.emergencyAlertVi,
      emergencyAlertEn:
        payload.emergencyAlertEn !== undefined ? (payload.emergencyAlertEn?.trim() || null) : existing.emergencyAlertEn,
    })
    .where(eq(sites.id, siteId))
    .returning();
  return updated;
}

export async function getOrCreateUser(uid: string, email: string, displayName?: string) {
  await ensureSeeded();
  try {
    const result = await db
      .insert(users)
      .values({ uid, email, displayName: displayName || email.split('@')[0], role: 'SUPER_ADMIN' })
      .onConflictDoUpdate({
        target: users.uid,
        set: { email, displayName: displayName || email.split('@')[0] },
      })
      .returning();
    return result[0];
  } catch (error) {
    console.error('Database user upsert failed:', error);
    throw new Error('Không thể đồng bộ tài khoản người dùng.', { cause: error });
  }
}

export async function getServicesForSite(siteId: number): Promise<ServiceDTO[]> {
  await ensureSeeded();
  const today = getVietnamDateString();
  const [siteServices, siteCounters, todayTickets, cfg] = await Promise.all([
    db
      .select()
      .from(services)
      .where(and(eq(services.siteId, siteId), eq(services.isActive, true)))
      .orderBy(asc(services.id)),
    db.select().from(counters).where(eq(counters.siteId, siteId)),
    db.select().from(tickets).where(and(eq(tickets.siteId, siteId), eq(tickets.ticketDate, today))),
    getSystemConfig(),
  ]);

  return enrichServices(siteServices, siteCounters, todayTickets, cfg);
}

function enrichServices(
  siteServices: Array<typeof services.$inferSelect>,
  siteCounters: Array<typeof counters.$inferSelect>,
  todayTickets: Array<typeof tickets.$inferSelect>,
  cfg: SystemConfigDTO,
): ServiceDTO[] {
  const waitingTickets = todayTickets.filter((t) => t.status === 'WAITING');
  return siteServices
    .filter((s) => s.isActive)
    .map((s) => {
      const svcTickets = todayTickets.filter((t) =>
        s.isPriorityService ? t.prefix === 'V' : t.serviceId === s.id,
      );
      const waitingCount = waitingTickets.filter((t) =>
        s.isPriorityService
          ? t.prefix === 'V'
          : getEffectiveDepartmentPrefix(t) === s.prefix && t.targetCounterId === null,
      ).length;
      const openCountersCount = siteCounters.filter((c) => {
        if (c.status !== 'OPEN') return false;
        if (s.isPriorityService) return true;
        return parsePrefixes(c.primaryPrefixes).includes(s.prefix);
      }).length;

      const lastCalled = todayTickets
        .filter(
          (t) =>
            (s.isPriorityService ? t.prefix === 'V' : getEffectiveDepartmentPrefix(t) === s.prefix) &&
            t.callTime &&
            ['CALLING', 'SERVING', 'COMPLETED'].includes(t.status),
        )
        .sort((a, b) => (b.callTime?.getTime() ?? 0) - (a.callTime?.getTime() ?? 0))[0];

      const estimatedWaitMinutes = computeRoundedEtaMinutes(
        waitingCount,
        s.estimatedMinutes,
        openCountersCount,
        cfg.etaRoundingMinutes,
      );

      const loadLevel: 'low' | 'medium' | 'high' =
        waitingCount <= 3 ? 'low' : waitingCount <= 8 ? 'medium' : 'high';

      const isQuotaLow =
        s.maxQuotaPerDay !== null &&
        s.maxQuotaPerDay > 0 &&
        svcTickets.length < s.maxQuotaPerDay &&
        (s.maxQuotaPerDay - svcTickets.length) / s.maxQuotaPerDay <= cfg.quotaLowPercent / 100;

      return {
        ...s,
        todayCount: svcTickets.length,
        waitingCount,
        openCountersCount,
        estimatedWaitMinutes,
        currentCallingNumber: lastCalled?.ticketNumber ?? null,
        loadLevel,
        isQuotaLow,
      };
    });
}

function serializeTicket(
  t: typeof tickets.$inferSelect,
  serviceMap: Map<number, typeof services.$inferSelect>,
  counterMap: Map<number, typeof counters.$inferSelect>,
  site?: typeof sites.$inferSelect,
  policy?: QueuePolicy,
  bookingMap?: Map<number, typeof bookings.$inferSelect>,
): TicketDTO {
  const svc = serviceMap.get(t.serviceId);
  const curCtr = t.currentCounterId ? counterMap.get(t.currentCounterId) : undefined;
  const origCtr = t.originCounterId ? counterMap.get(t.originCounterId) : undefined;
  const bk = t.bookingId && bookingMap ? bookingMap.get(t.bookingId) : undefined;
  const effectiveLocked = policy
    ? isTicketEffectivelyLocked(
        {
          isLocked: t.isLocked,
          overtakeCount: t.overtakeCount,
          shownInUpcoming: t.shownInUpcoming,
          issueTime: t.issueTime,
        },
        policy,
      )
    : t.isLocked;

  return {
    id: t.id,
    siteId: t.siteId,
    siteCode: site?.siteCode,
    siteName: site?.siteName,
    serviceId: t.serviceId,
    serviceName: svc?.serviceName,
    categoryName: svc?.categoryName,
    estimatedMinutes: svc?.estimatedMinutes,
    counterMapping: svc?.counterMapping,
    bookingId: t.bookingId,
    bookingCode: bk?.bookingCode ?? null,
    bookingTimeSlot: bk?.timeSlot ?? null,
    ticketDate: t.ticketDate,
    sequenceNumber: t.sequenceNumber,
    ticketNumber: t.ticketNumber,
    fullTicketCode: t.fullTicketCode,
    prefix: t.prefix,
    targetPrefix: t.targetPrefix,
    citizenName: t.citizenName,
    citizenIdNumber: t.citizenIdNumber,
    idSource: t.idSource,
    status: t.status as TicketDTO['status'],
    priorityLevel: t.priorityLevel,
    queueOrder: t.queueOrder,
    shownInUpcoming: t.shownInUpcoming,
    overtakeCount: t.overtakeCount,
    isLocked: effectiveLocked,
    targetCounterId: t.targetCounterId,
    originCounterId: t.originCounterId,
    originCounterNumber: origCtr?.counterNumber ?? null,
    isReturned: t.isReturned,
    lastTransferAt: t.lastTransferAt ? t.lastTransferAt.toISOString() : null,
    lastTransferFromCounterId: t.lastTransferFromCounterId,
    currentCounterId: t.currentCounterId,
    currentCounterNumber: curCtr?.counterNumber ?? null,
    recallCount: t.recallCount,
    isManualCall: t.isManualCall,
    manualCallReason: t.manualCallReason,
    overtakenCount: t.overtakenCount,
    cancelReason: t.cancelReason,
    issueTime: t.issueTime.toISOString(),
    callTime: t.callTime ? t.callTime.toISOString() : null,
    startTime: t.startTime ? t.startTime.toISOString() : null,
    finishTime: t.finishTime ? t.finishTime.toISOString() : null,
    skippedAt: t.skippedAt ? t.skippedAt.toISOString() : null,
    waitSeconds: t.waitSeconds,
    serviceSeconds: t.serviceSeconds,
  };
}

function getEligibleWaitingForCounter(
  counter: typeof counters.$inferSelect,
  allWaiting: Array<typeof tickets.$inferSelect>,
): Array<typeof tickets.$inferSelect> {
  const primaries = parsePrefixes(counter.primaryPrefixes);
  const secondaries = parsePrefixes(counter.secondaryPrefixes);

  // Class 0: Private queue targeted specifically to this counter (Transfer / Return)
  const targeted = allWaiting
    .filter((t) => t.targetCounterId === counter.id)
    .sort((a, b) => a.queueOrder - b.queueOrder || a.issueTime.getTime() - b.issueTime.getTime());

  // Primary department shared queue (includes V-xxxx tickets assigned to this department via targetPrefix)
  const primaryMatches = allWaiting
    .filter((t) => {
      if (t.targetCounterId !== null) return false;
      const deptPrefix = getEffectiveDepartmentPrefix(t);
      return primaries.includes(deptPrefix) || (t.prefix === 'V' && !t.targetPrefix);
    })
    .sort((a, b) => a.queueOrder - b.queueOrder || a.issueTime.getTime() - b.issueTime.getTime());

  // Secondary department shared queue (QUE-03 multiskill)
  const secondaryMatches = allWaiting
    .filter((t) => {
      if (t.targetCounterId !== null) return false;
      const deptPrefix = getEffectiveDepartmentPrefix(t);
      return (
        !primaries.includes(deptPrefix) &&
        !(t.prefix === 'V' && !t.targetPrefix) &&
        secondaries.includes(deptPrefix)
      );
    })
    .sort((a, b) => a.queueOrder - b.queueOrder || a.issueTime.getTime() - b.issueTime.getTime());

  return [...targeted, ...primaryMatches, ...secondaryMatches];
}

function parseTransferGuide(json: string | null): TransferGuideDTO | null {
  if (!json) return null;
  try {
    const parsed = JSON.parse(json) as TransferGuideDTO;
    if (parsed.expiresAt && new Date(parsed.expiresAt).getTime() <= Date.now()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export async function getSiteSnapshot(siteId: number): Promise<SiteSnapshotDTO> {
  await ensureSeeded();
  const today = getVietnamDateString();
  const [siteRow] = await db.select().from(sites).where(eq(sites.id, siteId));
  if (!siteRow) throw new Error('Không tìm thấy Trung tâm hành chính.');

  const [siteServices, siteCounters, todayTickets, todayBookings, sitePendings, cfg] = await Promise.all([
    db.select().from(services).where(eq(services.siteId, siteId)).orderBy(asc(services.id)),
    db.select().from(counters).where(eq(counters.siteId, siteId)).orderBy(asc(counters.counterNumber)),
    db
      .select()
      .from(tickets)
      .where(and(eq(tickets.siteId, siteId), eq(tickets.ticketDate, today)))
      .orderBy(asc(tickets.queueOrder), asc(tickets.issueTime)),
    db
      .select()
      .from(bookings)
      .where(and(eq(bookings.siteId, siteId), eq(bookings.serviceDate, today))),
    db
      .select()
      .from(priorityPendings)
      .where(and(eq(priorityPendings.siteId, siteId), eq(priorityPendings.pendingDate, today)))
      .orderBy(desc(priorityPendings.createdAt)),
    getSystemConfig(),
  ]);

  const serviceMap = new Map(siteServices.map((s) => [s.id, s]));
  const counterMap = new Map(siteCounters.map((c) => [c.id, c]));
  const ticketMap = new Map(todayTickets.map((t) => [t.id, t]));
  const bookingMap = new Map(todayBookings.map((b) => [b.id, b]));
  const policy = toQueuePolicy(cfg);

  const waitingRaw = todayTickets.filter((t) => t.status === 'WAITING');
  const pendingRaw = todayTickets.filter((t) => t.status === 'PENDING_SKIP');
  const handledRaw = todayTickets
    .filter((t) => ['COMPLETED', 'CANCELLED', 'PENDING_SKIP'].includes(t.status))
    .sort((a, b) => {
      const ta = a.finishTime?.getTime() ?? a.skippedAt?.getTime() ?? a.issueTime.getTime();
      const tb = b.finishTime?.getTime() ?? b.skippedAt?.getTime() ?? b.issueTime.getTime();
      return tb - ta;
    });

  const nowMs = Date.now();
  const pendingCutoffMs = cfg.pendingTimeMinutes * 60 * 1000;
  const activePendingRaw = pendingRaw.filter((t) => {
    if (!t.skippedAt) return true;
    return nowMs - t.skippedAt.getTime() <= pendingCutoffMs;
  });

  const enrichedServices = enrichServices(siteServices, siteCounters, todayTickets, cfg);

  const enrichedCounters: CounterDTO[] = siteCounters.map((c) => {
    const eligible = getEligibleWaitingForCounter(c, waitingRaw);
    const curT = c.currentTicketId ? ticketMap.get(c.currentTicketId) : undefined;
    const fbT = c.feedbackTicketId ? ticketMap.get(c.feedbackTicketId) : undefined;

    const myPrimaries = parsePrefixes(c.primaryPrefixes);
    const sharedCounters = siteCounters.filter((other) => {
      const otherP = parsePrefixes(other.primaryPrefixes);
      return myPrimaries.some((p) => otherP.includes(p));
    });
    const openSharedCount = sharedCounters.filter((sc) => sc.status === 'OPEN').length;
    const primarySvc = siteServices.find((s) => myPrimaries.includes(s.prefix));
    const slaMinutes = primarySvc?.estimatedMinutes ?? 12;

    const estimatedWaitMinutes = computeRoundedEtaMinutes(
      eligible.length,
      slaMinutes,
      openSharedCount,
      cfg.etaRoundingMinutes,
    );

    const counterCompleted = todayTickets.filter(
      (t) => t.currentCounterId === c.id && t.status === 'COMPLETED',
    );
    const counterCalled = todayTickets.filter(
      (t) => t.currentCounterId === c.id && t.callTime !== null,
    );
    const counterManual = counterCalled.filter((t) => t.isManualCall);
    const svcSecs = counterCompleted
      .map((t) => t.serviceSeconds)
      .filter((v): v is number => v !== null && v > 0);
    const avgHandleMinutes =
      svcSecs.length > 0
        ? Math.round((svcSecs.reduce((a, b) => a + b, 0) / svcSecs.length / 60) * 10) / 10
        : 0;

    return {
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
      transferGuide: parseTransferGuide(c.transferGuideJson),
      currentTicket: curT ? serializeTicket(curT, serviceMap, counterMap, siteRow, policy, bookingMap) : null,
      feedbackTicket: fbT ? serializeTicket(fbT, serviceMap, counterMap, siteRow, policy, bookingMap) : null,
      upcomingTickets: eligible
        .slice(0, cfg.showWindow)
        .map((t) => serializeTicket(t, serviceMap, counterMap, siteRow, policy, bookingMap)),
      sharedCounterNumbers: sharedCounters.map((sc) => sc.counterNumber),
      waitingCount: eligible.length,
      estimatedWaitMinutes,
      todayCompletedCount: counterCompleted.length,
      todayAvgHandleMinutes: avgHandleMinutes,
      todayManualCallCount: counterManual.length,
      todayManualCallPercent:
        counterCalled.length > 0 ? Math.round((counterManual.length / counterCalled.length) * 100) : 0,
    };
  });

  // Appendix Section 5.1: 6 recent called rows (top 1 active red + 5 previous)
  const recentCalled = todayTickets
    .filter((t) => t.callTime && t.currentCounterId && ['CALLING', 'SERVING', 'COMPLETED'].includes(t.status))
    .sort((a, b) => (b.callTime?.getTime() ?? 0) - (a.callTime?.getTime() ?? 0))
    .slice(0, 6)
    .map((t) => ({
      ticketId: t.id,
      ticketNumber: t.ticketNumber,
      fullTicketCode: t.fullTicketCode,
      counterNumber: counterMap.get(t.currentCounterId!)?.counterNumber ?? '--',
      serviceName: serviceMap.get(t.serviceId)?.serviceName ?? '',
      status: t.status,
      priorityLevel: t.priorityLevel,
      isBooking: t.bookingId !== null || t.priorityLevel === 2,
      callTime: t.callTime!.toISOString(),
    }));

  const undoWindowMs = (cfg.transferUndoSeconds + 2) * 1000;
  const recentTransfersByCounter: SiteSnapshotDTO['recentTransfersByCounter'] = {};
  for (const t of waitingRaw) {
    if (
      t.lastTransferFromCounterId &&
      t.lastTransferAt &&
      t.targetCounterId &&
      nowMs - t.lastTransferAt.getTime() <= undoWindowMs
    ) {
      recentTransfersByCounter[t.lastTransferFromCounterId] = {
        ticketId: t.id,
        ticketNumber: t.ticketNumber,
        toCounterNumber: counterMap.get(t.targetCounterId)?.counterNumber ?? '--',
        transferredAt: t.lastTransferAt.toISOString(),
      };
    }
  }

  const serializedPendings: PriorityPendingDTO[] = sitePendings.map((p) => {
    const expired = p.status === 'PENDING' && p.expiresAt.getTime() <= nowMs;
    return {
      id: p.id,
      siteId: p.siteId,
      siteCode: siteRow.siteCode,
      siteName: siteRow.siteName,
      pendingDate: p.pendingDate,
      sequenceNumber: p.sequenceNumber,
      pendingCode: p.pendingCode,
      citizenName: p.citizenName,
      birthYear: p.birthYear,
      idSource: p.idSource,
      status: expired ? 'EXPIRED' : (p.status as PriorityPendingDTO['status']),
      issuedTicketId: p.issuedTicketId,
      issuedTicketNumber: p.issuedTicketNumber,
      createdAt: p.createdAt.toISOString(),
      expiresAt: p.expiresAt.toISOString(),
    };
  });

  return {
    site: siteRow,
    services: enrichedServices,
    counters: enrichedCounters,
    waitingTickets: waitingRaw.map((t) => serializeTicket(t, serviceMap, counterMap, siteRow, policy, bookingMap)),
    pendingTickets: activePendingRaw.map((t) => serializeTicket(t, serviceMap, counterMap, siteRow, policy, bookingMap)),
    handledTickets: handledRaw.map((t) => serializeTicket(t, serviceMap, counterMap, siteRow, policy, bookingMap)),
    priorityPendings: serializedPendings,
    recentCalled,
    recentTransfersByCounter,
    config: cfg,
  };
}

/**
 * Helper: Insert a ticket into a department's shared waiting queue using Appendix 3.3 5-tier engine
 * and apply reindexed queueOrder + overtakeCount + isLocked to existing rows.
 */
async function prepareDepartmentInsertion(
  siteId: number,
  departmentPrefix: string,
  ticketDate: string,
  incomingClass: number,
  cfg: SystemConfigDTO,
  forceTail = false,
): Promise<{ queueOrder: number; waitingAhead: number }> {
  const allWaiting = await db
    .select()
    .from(tickets)
    .where(
      and(
        eq(tickets.siteId, siteId),
        eq(tickets.ticketDate, ticketDate),
        eq(tickets.status, 'WAITING'),
      ),
    )
    .orderBy(asc(tickets.queueOrder), asc(tickets.issueTime));

  const deptWaiting = allWaiting.filter(
    (t) => t.targetCounterId === null && getEffectiveDepartmentPrefix(t) === departmentPrefix,
  );

  const nodes: QueueNode[] = deptWaiting.map((t) => ({
    id: t.id,
    priorityLevel: t.priorityLevel,
    queueOrder: t.queueOrder,
    shownInUpcoming: t.shownInUpcoming,
    overtakeCount: t.overtakeCount,
    isLocked: t.isLocked,
    issueTime: t.issueTime,
  }));

  const result = computeProtectedInsertion(nodes, incomingClass, toQueuePolicy(cfg), forceTail);

  for (const row of result.reindexedExisting) {
    await db
      .update(tickets)
      .set({
        queueOrder: row.queueOrder,
        overtakeCount: row.overtakeCount,
        isLocked: row.isLocked,
        shownInUpcoming: row.shownInUpcoming,
      })
      .where(eq(tickets.id, row.id));
  }

  return {
    queueOrder: result.newQueueOrder,
    waitingAhead: result.insertIndex,
  };
}

async function computeTicketEta(
  siteId: number,
  departmentPrefix: string,
  slaMinutes: number,
  waitingAhead: number,
  cfg: SystemConfigDTO,
): Promise<number> {
  const siteCounters = await db.select().from(counters).where(eq(counters.siteId, siteId));
  const openCount = siteCounters.filter(
    (c) => c.status === 'OPEN' && parsePrefixes(c.primaryPrefixes).includes(departmentPrefix),
  ).length;
  return computeRoundedEtaMinutes(waitingAhead + 1, slaMinutes, openCount, cfg.etaRoundingMinutes);
}

/**
 * Appendix Section 3.2: Issue self-declared Priority Pending Slip (XN-0001) at Kiosk.
 * Does NOT enter any queue until verified by Receptionist.
 */
export async function issuePriorityPending(params: {
  siteId: number;
  citizenName?: string;
  birthYear?: string;
  idSource?: string;
}): Promise<PriorityPendingDTO> {
  await ensureSeeded();
  const cfg = await getSystemConfig();
  const [siteRow] = await db.select().from(sites).where(eq(sites.id, params.siteId));
  if (!siteRow) throw new Error('Không tìm thấy Trung tâm.');

  const today = getVietnamDateString();
  const maxRes = await db
    .select({ maxSeq: sql<number>`coalesce(max(${priorityPendings.sequenceNumber}), 0)` })
    .from(priorityPendings)
    .where(and(eq(priorityPendings.siteId, params.siteId), eq(priorityPendings.pendingDate, today)));

  const nextSeq = Number(maxRes[0]?.maxSeq ?? 0) + 1;
  const pendingCode = `XN-${String(nextSeq).padStart(cfg.ticketPadding, '0')}`;
  const now = new Date();
  const expiresAt = new Date(now.getTime() + cfg.priorityPendingValidMin * 60 * 1000);

  const [created] = await db
    .insert(priorityPendings)
    .values({
      siteId: params.siteId,
      pendingDate: today,
      sequenceNumber: nextSeq,
      pendingCode,
      citizenName: params.citizenName?.trim() || null,
      birthYear: params.birthYear?.trim() || null,
      idSource: params.idSource || null,
      status: 'PENDING',
      createdAt: now,
      expiresAt,
    })
    .returning();

  return {
    id: created.id,
    siteId: created.siteId,
    siteCode: siteRow.siteCode,
    siteName: siteRow.siteName,
    pendingDate: created.pendingDate,
    sequenceNumber: created.sequenceNumber,
    pendingCode: created.pendingCode,
    citizenName: created.citizenName,
    birthYear: created.birthYear,
    idSource: created.idSource,
    status: 'PENDING',
    issuedTicketId: null,
    issuedTicketNumber: null,
    createdAt: created.createdAt.toISOString(),
    expiresAt: created.expiresAt.toISOString(),
  };
}

/**
 * Appendix Section 3.2: Receptionist verifies XN-xxxx slip -> issues V-xxxx (Class 1) or Normal ticket (Class 4)
 */
export async function verifyPriorityPending(params: {
  pendingId: number;
  serviceId: number;
  approved: boolean;
}): Promise<{ pending: PriorityPendingDTO; ticket: TicketDTO }> {
  await ensureSeeded();
  const cfg = await getSystemConfig();
  const [pending] = await db
    .select()
    .from(priorityPendings)
    .where(eq(priorityPendings.id, params.pendingId));
  if (!pending) throw new Error('Không tìm thấy phiếu chờ xác nhận ưu tiên.');
  if (pending.status !== 'PENDING') {
    throw new Error(`Phiếu ${pending.pendingCode} đã được xử lý trước đó.`);
  }
  if (pending.expiresAt.getTime() <= Date.now()) {
    await db
      .update(priorityPendings)
      .set({ status: 'EXPIRED' })
      .where(eq(priorityPendings.id, pending.id));
    throw new Error(`Phiếu ${pending.pendingCode} đã quá hiệu lực (${cfg.priorityPendingValidMin} phút).`);
  }

  const [siteRow] = await db.select().from(sites).where(eq(sites.id, pending.siteId));
  const [svc] = await db
    .select()
    .from(services)
    .where(and(eq(services.id, params.serviceId), eq(services.siteId, pending.siteId)));
  if (!siteRow || !svc || svc.isPriorityService) {
    throw new Error('Vui lòng chọn lĩnh vực thủ tục cụ thể cho công dân.');
  }

  const today = getVietnamDateString();
  const ticketPrefix = params.approved ? 'V' : svc.prefix;
  const targetPrefix = params.approved ? svc.prefix : null;
  const priorityLevel = params.approved ? 1 : 4;

  const samePrefixTickets = await db
    .select({ maxSeq: sql<number>`coalesce(max(${tickets.sequenceNumber}), 0)` })
    .from(tickets)
    .where(
      and(
        eq(tickets.siteId, pending.siteId),
        eq(tickets.prefix, ticketPrefix),
        eq(tickets.ticketDate, today),
      ),
    );
  const nextSeq = Number(samePrefixTickets[0]?.maxSeq ?? 0) + 1;
  const ticketNumber = `${ticketPrefix}-${String(nextSeq).padStart(cfg.ticketPadding, '0')}`;
  const fullTicketCode = `${siteRow.siteCode}-${ticketNumber}`;

  const { queueOrder, waitingAhead } = await prepareDepartmentInsertion(
    pending.siteId,
    svc.prefix,
    today,
    priorityLevel,
    cfg,
    !params.approved,
  );

  const [created] = await db
    .insert(tickets)
    .values({
      siteId: pending.siteId,
      serviceId: svc.id,
      ticketDate: today,
      sequenceNumber: nextSeq,
      ticketNumber,
      fullTicketCode,
      prefix: ticketPrefix,
      targetPrefix,
      citizenName: pending.citizenName,
      idSource: pending.idSource,
      status: 'WAITING',
      priorityLevel,
      queueOrder,
      shownInUpcoming: waitingAhead < cfg.showWindow,
      issueTime: new Date(),
    })
    .returning();

  await db.insert(ticketLogs).values({
    ticketId: created.id,
    siteId: pending.siteId,
    actionType: 'ISSUE',
    note: params.approved
      ? `Lễ tân xác nhận ưu tiên từ ${pending.pendingCode} -> ${ticketNumber} (${svc.serviceName})`
      : `Lễ tân chuyển số thường từ ${pending.pendingCode} -> ${ticketNumber}`,
  });

  const [updatedPending] = await db
    .update(priorityPendings)
    .set({
      status: params.approved ? 'APPROVED_VIP' : 'DOWNGRADED_NORMAL',
      issuedTicketId: created.id,
      issuedTicketNumber: created.ticketNumber,
      verifiedAt: new Date(),
    })
    .where(eq(priorityPendings.id, pending.id))
    .returning();

  const eta = await computeTicketEta(pending.siteId, svc.prefix, svc.estimatedMinutes, waitingAhead, cfg);
  const serviceMap = new Map([[svc.id, svc]]);
  const dto = serializeTicket(created, serviceMap, new Map(), siteRow, toQueuePolicy(cfg));
  dto.waitingAhead = waitingAhead;
  dto.estimatedWaitMinutes = eta;

  return {
    pending: {
      id: updatedPending.id,
      siteId: updatedPending.siteId,
      siteCode: siteRow.siteCode,
      siteName: siteRow.siteName,
      pendingDate: updatedPending.pendingDate,
      sequenceNumber: updatedPending.sequenceNumber,
      pendingCode: updatedPending.pendingCode,
      citizenName: updatedPending.citizenName,
      birthYear: updatedPending.birthYear,
      idSource: updatedPending.idSource,
      status: updatedPending.status as PriorityPendingDTO['status'],
      issuedTicketId: updatedPending.issuedTicketId,
      issuedTicketNumber: updatedPending.issuedTicketNumber,
      createdAt: updatedPending.createdAt.toISOString(),
      expiresAt: updatedPending.expiresAt.toISOString(),
    },
    ticket: dto,
  };
}

export async function issueWalkInTicket(params: {
  siteId: number;
  serviceId: number;
  citizenName?: string;
  citizenIdNumber?: string;
  idSource?: string;
}): Promise<TicketDTO> {
  await ensureSeeded();
  const cfg = await getSystemConfig();

  if (cfg.enforceWorkingHours) {
    const nowMin = getVietnamMinutesOfDay();
    const startMin = parseHHMMToMinutes(cfg.startTime);
    const endMin = parseHHMMToMinutes(cfg.endTime);
    if (nowMin < startMin || nowMin > endMin) {
      throw new Error(
        `Ngoài giờ làm việc (${cfg.startTime} - ${cfg.endTime}). Kiosk tạm ngưng phát số thứ tự.`,
      );
    }
  }

  const [siteRow] = await db.select().from(sites).where(eq(sites.id, params.siteId));
  if (!siteRow) throw new Error('Không tìm thấy Trung tâm.');

  const [svc] = await db
    .select()
    .from(services)
    .where(and(eq(services.id, params.serviceId), eq(services.siteId, params.siteId)));
  if (!svc) throw new Error('Dịch vụ không khả dụng tại Trung tâm này.');
  if (svc.isPriorityService) {
    throw new Error('Đối tượng ưu tiên cần lấy phiếu chờ xác nhận (XN) tại Quầy Lễ tân.');
  }

  const today = getVietnamDateString();
  const todayServiceTickets = await db
    .select()
    .from(tickets)
    .where(
      and(
        eq(tickets.siteId, params.siteId),
        eq(tickets.serviceId, params.serviceId),
        eq(tickets.ticketDate, today),
      ),
    );

  // GEN-03: Quota check
  if (svc.maxQuotaPerDay && todayServiceTickets.length >= svc.maxQuotaPerDay) {
    throw new Error(`Đã hết số hôm nay cho thủ tục "${svc.serviceName}" (Giới hạn ${svc.maxQuotaPerDay} phiếu).`);
  }

  const samePrefixTickets = await db
    .select({ maxSeq: sql<number>`coalesce(max(${tickets.sequenceNumber}), 0)` })
    .from(tickets)
    .where(
      and(
        eq(tickets.siteId, params.siteId),
        eq(tickets.prefix, svc.prefix),
        eq(tickets.ticketDate, today),
      ),
    );

  const nextSeq = Number(samePrefixTickets[0]?.maxSeq ?? 0) + 1;
  const padded = String(nextSeq).padStart(cfg.ticketPadding, '0');
  const ticketNumber = `${svc.prefix}-${padded}`;
  const fullTicketCode = `${siteRow.siteCode}-${ticketNumber}`;

  const { queueOrder, waitingAhead } = await prepareDepartmentInsertion(
    params.siteId,
    svc.prefix,
    today,
    4,
    cfg,
    true,
  );

  const [created] = await db
    .insert(tickets)
    .values({
      siteId: params.siteId,
      serviceId: svc.id,
      ticketDate: today,
      sequenceNumber: nextSeq,
      ticketNumber,
      fullTicketCode,
      prefix: svc.prefix,
      citizenName: params.citizenName?.trim() || null,
      citizenIdNumber: params.citizenIdNumber?.trim() || null,
      idSource: params.idSource || null,
      status: 'WAITING',
      priorityLevel: 4,
      queueOrder,
      shownInUpcoming: waitingAhead < cfg.showWindow,
      issueTime: new Date(),
    })
    .returning();

  await db.insert(ticketLogs).values({
    ticketId: created.id,
    siteId: params.siteId,
    actionType: 'ISSUE',
    note: `Cấp phiếu vãng lai tại Kiosk${params.idSource ? ` (${params.idSource})` : ''}`,
  });

  const eta = await computeTicketEta(params.siteId, svc.prefix, svc.estimatedMinutes, waitingAhead, cfg);
  const serviceMap = new Map([[svc.id, svc]]);
  const dto = serializeTicket(created, serviceMap, new Map(), siteRow, toQueuePolicy(cfg));
  dto.waitingAhead = waitingAhead;
  dto.estimatedWaitMinutes = eta;
  return dto;
}

export async function getTimeSlotsAvailability(
  siteId: number,
  serviceId: number,
  serviceDate: string,
): Promise<TimeSlotDTO[]> {
  await ensureSeeded();
  const cfg = await getSystemConfig();
  const existing = await db
    .select()
    .from(bookings)
    .where(
      and(
        eq(bookings.siteId, siteId),
        eq(bookings.serviceId, serviceId),
        eq(bookings.serviceDate, serviceDate),
        inArray(bookings.status, ['BOOKED', 'CHECKED_IN']),
      ),
    );

  return BOOKING_SLOTS.map((s) => {
    const bookedCount = existing.filter((b) => b.timeSlot === s.slot).length;
    return {
      slot: s.slot,
      period: s.period,
      bookedCount,
      maxQuota: cfg.slotMaxQuota,
      isFull: bookedCount >= cfg.slotMaxQuota,
      isImmediate: s.isImmediate,
    };
  });
}

export async function createBooking(params: {
  siteId: number;
  serviceId: number;
  serviceDate: string;
  timeSlot: string;
  citizenName: string;
  citizenPhone: string;
  citizenIdNumber?: string;
}): Promise<BookingDTO> {
  await ensureSeeded();
  const cfg = await getSystemConfig();

  const [siteRow] = await db.select().from(sites).where(eq(sites.id, params.siteId));
  if (!siteRow) throw new Error('Không tìm thấy Trung tâm.');

  const [svc] = await db
    .select()
    .from(services)
    .where(and(eq(services.id, params.serviceId), eq(services.siteId, params.siteId)));
  if (!svc) throw new Error('Thủ tục không tồn tại tại Trung tâm đã chọn.');

  const existingSlotBookings = await db
    .select()
    .from(bookings)
    .where(
      and(
        eq(bookings.siteId, params.siteId),
        eq(bookings.serviceId, params.serviceId),
        eq(bookings.serviceDate, params.serviceDate),
        eq(bookings.timeSlot, params.timeSlot),
        inArray(bookings.status, ['BOOKED', 'CHECKED_IN']),
      ),
    );

  if (existingSlotBookings.length >= cfg.slotMaxQuota) {
    throw new Error(`Khung giờ ${params.timeSlot} đã hết chỗ. Vui lòng chọn khung giờ khác.`);
  }

  const randSuffix = String(Math.floor(100 + Math.random() * 900));
  const bookingCode = `BK-${siteRow.siteCode}-${params.serviceDate.replace(/-/g, '')}-${randSuffix}`;
  const qrPayload = JSON.stringify({
    bookingCode,
    siteCode: siteRow.siteCode,
    serviceDate: params.serviceDate,
    timeSlot: params.timeSlot,
  });

  const [created] = await db
    .insert(bookings)
    .values({
      bookingCode,
      siteId: params.siteId,
      serviceId: params.serviceId,
      serviceDate: params.serviceDate,
      timeSlot: params.timeSlot,
      citizenName: params.citizenName.trim(),
      citizenPhone: params.citizenPhone.trim(),
      citizenIdNumber: params.citizenIdNumber?.trim() || null,
      status: 'BOOKED',
      qrPayload,
    })
    .returning();

  return {
    ...created,
    status: created.status as BookingDTO['status'],
    siteCode: siteRow.siteCode,
    siteName: siteRow.siteName,
    serviceName: svc.serviceName,
    prefix: svc.prefix,
    checkedInAt: created.checkedInAt ? created.checkedInAt.toISOString() : null,
    createdAt: created.createdAt ? created.createdAt.toISOString() : new Date().toISOString(),
  };
}

export async function getRecentBookings(siteId?: number): Promise<BookingDTO[]> {
  await ensureSeeded();
  const [allSites, allServices] = await Promise.all([
    db.select().from(sites),
    db.select().from(services),
  ]);
  const siteMap = new Map(allSites.map((s) => [s.id, s]));
  const svcMap = new Map(allServices.map((s) => [s.id, s]));

  const rows = siteId
    ? await db
        .select()
        .from(bookings)
        .where(eq(bookings.siteId, siteId))
        .orderBy(desc(bookings.createdAt))
        .limit(20)
    : await db.select().from(bookings).orderBy(desc(bookings.createdAt)).limit(25);

  return rows.map((b) => ({
    ...b,
    status: b.status as BookingDTO['status'],
    siteCode: siteMap.get(b.siteId)?.siteCode,
    siteName: siteMap.get(b.siteId)?.siteName,
    serviceName: svcMap.get(b.serviceId)?.serviceName,
    prefix: svcMap.get(b.serviceId)?.prefix,
    checkedInAt: b.checkedInAt ? b.checkedInAt.toISOString() : null,
    createdAt: b.createdAt ? b.createdAt.toISOString() : new Date().toISOString(),
  }));
}

/**
 * Appendix Section 4.4 & SRS GEN-05/06:
 * Strict 3-Step QR Check-in Cross-Validation with detailed failure metadata:
 * 1) Site Validation
 * 2) Date & Time-Window Validation (±bookingWindowMinutes)
 * 3) Status Validation (unused)
 */
export async function checkInBookingAtKiosk(params: {
  kioskSiteId: number;
  qrInput: string;
}): Promise<{
  ticket: TicketDTO;
  booking: BookingDTO;
}> {
  await ensureSeeded();
  const cfg = await getSystemConfig();

  const [kioskSite] = await db.select().from(sites).where(eq(sites.id, params.kioskSiteId));
  if (!kioskSite) throw new Error('Kiosk chưa được định danh Khu vực (SiteID).');

  if (kioskSite.isOfflineMode) {
    throw new CheckInValidationError(
      'Trung tâm đang ở Chế độ Dự phòng Offline (mất kết nối Cloud). Không thể xác thực mã QR Đặt lịch — Quý khách vui lòng lấy số vãng lai.',
      1,
      'OFFLINE_MODE',
      { kioskSiteName: kioskSite.siteName },
    );
  }

  let bookingCode = params.qrInput.trim();
  try {
    const parsed = JSON.parse(bookingCode);
    if (parsed && typeof parsed.bookingCode === 'string') {
      bookingCode = parsed.bookingCode.trim();
    }
  } catch {
    // Plain code
  }

  const [booking] = await db.select().from(bookings).where(eq(bookings.bookingCode, bookingCode));
  if (!booking) {
    throw new CheckInValidationError(
      `Không tìm thấy mã đặt lịch "${bookingCode}". Vui lòng kiểm tra lại hoặc lấy số vãng lai.`,
      1,
      'NOT_FOUND',
      { bookingCode },
    );
  }

  const [bookingSite] = await db.select().from(sites).where(eq(sites.id, booking.siteId));
  const [svc] = await db.select().from(services).where(eq(services.id, booking.serviceId));

  // Step 1: Site Validation (GEN-06)
  if (booking.siteId !== params.kioskSiteId) {
    throw new CheckInValidationError(
      `Mã đặt lịch thuộc ${bookingSite?.siteName ?? booking.siteId}, không phải Trung tâm này.`,
      1,
      'WRONG_SITE',
      {
        bookingCode: booking.bookingCode,
        bookedSiteName: bookingSite?.siteName ?? '',
        bookedSiteAddress: bookingSite?.address ?? '',
        kioskSiteName: kioskSite.siteName,
      },
    );
  }

  // Step 2: Date & Time Window Validation (GEN-05)
  const today = getVietnamDateString();
  if (booking.serviceDate !== today) {
    throw new CheckInValidationError(
      `Lịch hẹn dành cho ngày ${booking.serviceDate}, không phải hôm nay (${today}).`,
      2,
      'WRONG_DATE',
      {
        bookingCode: booking.bookingCode,
        serviceDate: booking.serviceDate,
        today,
      },
    );
  }

  const slotMeta = BOOKING_SLOTS.find((s) => s.slot === booking.timeSlot);
  if (slotMeta && !slotMeta.isImmediate) {
    const nowMin = getVietnamMinutesOfDay();
    const startMin = parseHHMMToMinutes(slotMeta.startHHMM);
    const endMin = parseHHMMToMinutes(slotMeta.endHHMM);
    const earliestCheckin = startMin - cfg.bookingWindowMinutes;
    const latestCheckin = endMin + cfg.bookingWindowMinutes;

    if (nowMin < earliestCheckin) {
      throw new CheckInValidationError(
        `Chưa đến khung giờ hẹn (${booking.timeSlot}). Quý khách vui lòng quét lại từ ${formatMinutesToHHMM(earliestCheckin)}.`,
        2,
        'TOO_EARLY',
        {
          timeSlot: booking.timeSlot,
          earliestTime: formatMinutesToHHMM(earliestCheckin),
        },
      );
    }
    if (nowMin > latestCheckin) {
      throw new CheckInValidationError(
        `Đã quá thời gian check-in của khung giờ ${booking.timeSlot}. Quý khách vui lòng lấy số vãng lai.`,
        2,
        'TOO_LATE',
        {
          timeSlot: booking.timeSlot,
          latestTime: formatMinutesToHHMM(latestCheckin),
        },
      );
    }
  }

  // Step 3: Status Validation
  if (booking.status === 'CHECKED_IN') {
    let existingNum = '';
    if (booking.checkedInTicketId) {
      const [existingT] = await db.select().from(tickets).where(eq(tickets.id, booking.checkedInTicketId));
      if (existingT) existingNum = existingT.ticketNumber;
    }
    const checkedTime = booking.checkedInAt
      ? new Date(booking.checkedInAt.getTime() + 7 * 60 * 60 * 1000).toISOString().slice(11, 16)
      : '--:--';
    throw new CheckInValidationError(
      `Mã đặt lịch này đã check-in lúc ${checkedTime}${existingNum ? ` · Số phiếu ${existingNum}` : ''}.`,
      3,
      'ALREADY_USED',
      {
        checkedInTicketNumber: existingNum,
        checkedInTime: checkedTime,
      },
    );
  }
  if (booking.status === 'CANCELLED' || booking.status === 'EXPIRED') {
    throw new CheckInValidationError(
      `Mã đặt lịch ${booking.bookingCode} đã bị hủy hoặc hết hiệu lực.`,
      3,
      'CANCELLED',
      { bookingCode: booking.bookingCode },
    );
  }

  if (!svc) throw new Error('Thủ tục trong mã đặt lịch không còn hoạt động.');

  // Generate Booking Check-in Ticket (Class 2 = Booking per Appendix 3.3)
  const samePrefixTickets = await db
    .select({ maxSeq: sql<number>`coalesce(max(${tickets.sequenceNumber}), 0)` })
    .from(tickets)
    .where(
      and(
        eq(tickets.siteId, booking.siteId),
        eq(tickets.prefix, svc.prefix),
        eq(tickets.ticketDate, today),
      ),
    );
  const nextSeq = Number(samePrefixTickets[0]?.maxSeq ?? 0) + 1;
  const padded = String(nextSeq).padStart(cfg.ticketPadding, '0');
  const ticketNumber = `${svc.prefix}-${padded}`;
  const fullTicketCode = `${kioskSite.siteCode}-${ticketNumber}`;

  const { queueOrder, waitingAhead } = await prepareDepartmentInsertion(
    booking.siteId,
    svc.prefix,
    today,
    2,
    cfg,
    false,
  );

  const now = new Date();
  const [created] = await db
    .insert(tickets)
    .values({
      siteId: booking.siteId,
      serviceId: svc.id,
      bookingId: booking.id,
      ticketDate: today,
      sequenceNumber: nextSeq,
      ticketNumber,
      fullTicketCode,
      prefix: svc.prefix,
      citizenName: booking.citizenName,
      citizenIdNumber: booking.citizenIdNumber,
      idSource: 'Booking',
      status: 'WAITING',
      priorityLevel: 2,
      queueOrder,
      shownInUpcoming: waitingAhead < cfg.showWindow,
      issueTime: now,
    })
    .returning();

  await db
    .update(bookings)
    .set({ status: 'CHECKED_IN', checkedInTicketId: created.id, checkedInAt: now })
    .where(eq(bookings.id, booking.id));

  await db.insert(ticketLogs).values({
    ticketId: created.id,
    siteId: booking.siteId,
    actionType: 'ISSUE',
    note: `Check-in QR đặt lịch ${booking.bookingCode} (Hạng 2 - Chèn sau ${cfg.delayBooking} người)`,
  });

  const eta = await computeTicketEta(booking.siteId, svc.prefix, svc.estimatedMinutes, waitingAhead, cfg);
  const serviceMap = new Map([[svc.id, svc]]);
  const bookingMap = new Map([[booking.id, booking]]);
  const dto = serializeTicket(created, serviceMap, new Map(), kioskSite, toQueuePolicy(cfg), bookingMap);
  dto.waitingAhead = waitingAhead;
  dto.estimatedWaitMinutes = eta;

  return {
    ticket: dto,
    booking: {
      ...booking,
      status: 'CHECKED_IN',
      checkedInTicketId: created.id,
      checkedInAt: now.toISOString(),
      siteCode: kioskSite.siteCode,
      siteName: kioskSite.siteName,
      serviceName: svc.serviceName,
      prefix: svc.prefix,
      createdAt: booking.createdAt ? booking.createdAt.toISOString() : now.toISOString(),
    },
  };
}

export async function lookupTicketByCode(codeInput: string): Promise<TicketDTO | null> {
  await ensureSeeded();
  const today = getVietnamDateString();
  const normalized = codeInput.trim().toUpperCase();
  const allToday = await db
    .select()
    .from(tickets)
    .where(eq(tickets.ticketDate, today));

  const found = allToday.find(
    (t) =>
      t.fullTicketCode.toUpperCase() === normalized ||
      t.ticketNumber.toUpperCase() === normalized,
  );
  if (!found) return null;

  const [[siteRow], siteServices, siteCounters, cfg] = await Promise.all([
    db.select().from(sites).where(eq(sites.id, found.siteId)),
    db.select().from(services).where(eq(services.siteId, found.siteId)),
    db.select().from(counters).where(eq(counters.siteId, found.siteId)),
    getSystemConfig(),
  ]);

  const serviceMap = new Map(siteServices.map((s) => [s.id, s]));
  const counterMap = new Map(siteCounters.map((c) => [c.id, c]));
  const dto = serializeTicket(found, serviceMap, counterMap, siteRow, toQueuePolicy(cfg));

  if (found.status === 'WAITING') {
    const deptPrefix = getEffectiveDepartmentPrefix(found);
    const waitingAhead = allToday.filter(
      (t) =>
        t.siteId === found.siteId &&
        t.status === 'WAITING' &&
        getEffectiveDepartmentPrefix(t) === deptPrefix &&
        t.queueOrder < found.queueOrder,
    ).length;
    dto.waitingAhead = waitingAhead;
    dto.estimatedWaitMinutes = await computeTicketEta(
      found.siteId,
      deptPrefix,
      serviceMap.get(found.serviceId)?.estimatedMinutes ?? 15,
      waitingAhead,
      cfg,
    );
  }
  return dto;
}

/**
 * Helper to mark the top `showWindow` waiting tickets of a department as `shownInUpcoming = true`
 */
async function markTopUpcomingShown(siteId: number, departmentPrefix: string, ticketDate: string, showWindow: number) {
  const waiting = await db
    .select()
    .from(tickets)
    .where(
      and(
        eq(tickets.siteId, siteId),
        eq(tickets.ticketDate, ticketDate),
        eq(tickets.status, 'WAITING'),
      ),
    )
    .orderBy(asc(tickets.queueOrder), asc(tickets.issueTime));

  const deptWaiting = waiting.filter(
    (t) => t.targetCounterId === null && getEffectiveDepartmentPrefix(t) === departmentPrefix,
  );
  const topIds = deptWaiting.slice(0, showWindow).filter((t) => !t.shownInUpcoming).map((t) => t.id);
  if (topIds.length > 0) {
    await db.update(tickets).set({ shownInUpcoming: true }).where(inArray(tickets.id, topIds));
  }
}

/**
 * Appendix Section 3.6 & CALL-01:
 * Call Next Ticket -> sets status = 'CALLING' (startTime stays NULL until "Khách đã đến"!)
 */
export async function callNextTicket(counterId: number): Promise<{
  announcement: CallAnnouncementEvent;
  siteId: number;
}> {
  await ensureSeeded();
  const cfg = await getSystemConfig();
  const today = getVietnamDateString();

  const [counter] = await db.select().from(counters).where(eq(counters.id, counterId));
  if (!counter) throw new Error('Không tìm thấy Quầy phục vụ.');
  if (counter.status !== 'OPEN') {
    throw new Error('Quầy đang tạm nghỉ hoặc đã đóng. Vui lòng chuyển trạng thái sang Sẵn sàng.');
  }
  if (counter.currentTicketId) {
    throw new Error('Quầy đang có phiếu chưa xử lý xong. Vui lòng hoàn thành, hủy hoặc bỏ qua trước khi gọi số mới.');
  }

  const [siteRow] = await db.select().from(sites).where(eq(sites.id, counter.siteId));
  const waitingRows = await db
    .select()
    .from(tickets)
    .where(
      and(
        eq(tickets.siteId, counter.siteId),
        eq(tickets.ticketDate, today),
        eq(tickets.status, 'WAITING'),
      ),
    )
    .orderBy(asc(tickets.queueOrder), asc(tickets.issueTime));

  const eligible = getEligibleWaitingForCounter(counter, waitingRows);
  if (eligible.length === 0) {
    throw new Error('Hiện không còn công dân nào đang chờ cho quầy này.');
  }

  const nextTicket = eligible[0];
  const followingTicket = eligible[1] ?? null;
  const now = new Date();
  const waitSeconds = computeWaitSecondsExcludingLunch(
    nextTicket.issueTime,
    now,
    cfg.lunchStart,
    cfg.lunchEnd,
  );

  // Optimistic lock: only claim if still WAITING
  const updatedRows = await db
    .update(tickets)
    .set({
      status: 'CALLING',
      currentCounterId: counter.id,
      targetCounterId: null,
      callTime: now,
      startTime: null,
      waitSeconds,
      recallCount: 1,
    })
    .where(and(eq(tickets.id, nextTicket.id), eq(tickets.status, 'WAITING')))
    .returning();

  if (updatedRows.length === 0) {
    throw new Error('Số phiếu vừa được quầy khác gọi. Vui lòng nhấn Gọi số tiếp theo lại.');
  }

  // Clear transferGuideJson when calling next; keep feedbackTicketId untouched until rated/timed out (Section 3.8 Session Hold!)
  await db
    .update(counters)
    .set({ currentTicketId: nextTicket.id, transferGuideJson: null })
    .where(eq(counters.id, counter.id));

  await db.insert(ticketLogs).values({
    ticketId: nextTicket.id,
    siteId: counter.siteId,
    actionType: 'CALL',
    toCounterId: counter.id,
    note: `Gọi lần 1 vào Quầy ${counter.counterNumber}`,
  });

  await markTopUpcomingShown(
    counter.siteId,
    getEffectiveDepartmentPrefix(nextTicket),
    today,
    cfg.showWindow,
  );

  const [svc] = await db.select().from(services).where(eq(services.id, nextTicket.serviceId));
  const originCtr = nextTicket.originCounterId
    ? (await db.select().from(counters).where(eq(counters.id, nextTicket.originCounterId)))[0]
    : undefined;

  return {
    siteId: counter.siteId,
    announcement: {
      ticketId: nextTicket.id,
      siteId: counter.siteId,
      siteCode: siteRow.siteCode,
      ticketNumber: nextTicket.ticketNumber,
      fullTicketCode: nextTicket.fullTicketCode,
      counterId: counter.id,
      counterNumber: counter.counterNumber,
      counterName: counter.counterName,
      serviceName: svc?.serviceName ?? '',
      priorityLevel: nextTicket.priorityLevel,
      isBooking: nextTicket.bookingId !== null || nextTicket.priorityLevel === 2,
      isRecall: false,
      recallCount: 1,
      isReturn: nextTicket.isReturned,
      originCounterNumber: originCtr?.counterNumber ?? null,
      nextTicketNumber: followingTicket?.ticketNumber ?? null,
      timestamp: now.toISOString(),
    },
  };
}

/**
 * Appendix Section 3.6: Transition CALLING -> SERVING ("Khách đã đến" or E-Gov "Bắt đầu tiếp nhận")
 * Only sets startTime (Time_Start) here!
 */
export async function markCustomerArrived(
  counterId: number,
  source: 'staff' | 'egov' = 'staff',
): Promise<{ siteId: number; ticketId: number; startTime: string }> {
  await ensureSeeded();
  const [counter] = await db.select().from(counters).where(eq(counters.id, counterId));
  if (!counter || !counter.currentTicketId) {
    throw new Error('Không có số phiếu đang mời tại quầy.');
  }
  const [ticket] = await db.select().from(tickets).where(eq(tickets.id, counter.currentTicketId));
  if (!ticket) throw new Error('Không tìm thấy số phiếu.');
  if (ticket.status === 'SERVING') {
    return {
      siteId: counter.siteId,
      ticketId: ticket.id,
      startTime: (ticket.startTime ?? new Date()).toISOString(),
    };
  }
  if (ticket.status !== 'CALLING') {
    throw new Error('Chỉ có thể xác nhận khách đến khi số đang ở trạng thái Đang mời.');
  }

  const now = new Date();
  await db
    .update(tickets)
    .set({ status: 'SERVING', startTime: now })
    .where(eq(tickets.id, ticket.id));

  await db.insert(ticketLogs).values({
    ticketId: ticket.id,
    siteId: counter.siteId,
    actionType: 'START',
    toCounterId: counter.id,
    note:
      source === 'egov'
        ? `Tự động chuyển Đang phục vụ từ Phần mềm Một cửa điện tử tại Quầy ${counter.counterNumber}`
        : `Cán bộ xác nhận Khách đã đến tại Quầy ${counter.counterNumber}`,
  });

  return {
    siteId: counter.siteId,
    ticketId: ticket.id,
    startTime: now.toISOString(),
  };
}

/**
 * Appendix Section 3.5: Recall (Gọi lại)
 * - Allowed ONLY in CALLING
 * - Enforces Max_Calls (default 3 total = 1 initial + 2 recalls)
 * - Enforces Recall_Gap (default 10s between calls)
 */
export async function recallCurrentTicket(counterId: number): Promise<{
  announcement: CallAnnouncementEvent;
  siteId: number;
  recallCount: number;
}> {
  await ensureSeeded();
  const cfg = await getSystemConfig();
  const [counter] = await db.select().from(counters).where(eq(counters.id, counterId));
  if (!counter || !counter.currentTicketId) {
    throw new Error('Quầy hiện không có phiếu nào để gọi lại.');
  }

  const [ticket] = await db.select().from(tickets).where(eq(tickets.id, counter.currentTicketId));
  if (!ticket) throw new Error('Không tìm thấy số phiếu.');
  if (ticket.status !== 'CALLING') {
    throw new Error('Chỉ được Gọi lại khi đang mời công dân vào quầy (chưa bấm Khách đã đến).');
  }

  if (ticket.recallCount >= cfg.maxSkippedTimes) {
    throw new Error(
      `Đã gọi đủ ${cfg.maxSkippedTimes}/${cfg.maxSkippedTimes} lần. Vui lòng bấm "Bỏ qua" để chuyển sang hàng chờ nhỡ.`,
    );
  }

  const now = new Date();
  if (ticket.callTime) {
    const elapsedSec = Math.floor((now.getTime() - ticket.callTime.getTime()) / 1000);
    if (elapsedSec < cfg.recallGapSeconds) {
      throw new Error(
        `Vui lòng chờ thêm ${cfg.recallGapSeconds - elapsedSec} giây trước khi gọi lại (quy định giãn cách ${cfg.recallGapSeconds}s).`,
      );
    }
  }

  const newRecall = ticket.recallCount + 1;
  await db
    .update(tickets)
    .set({ recallCount: newRecall, callTime: now })
    .where(eq(tickets.id, ticket.id));

  await db.insert(ticketLogs).values({
    ticketId: ticket.id,
    siteId: counter.siteId,
    actionType: 'RECALL',
    toCounterId: counter.id,
    note: `Gọi lại lần ${newRecall}/${cfg.maxSkippedTimes} tại Quầy ${counter.counterNumber}`,
  });

  const [[siteRow], [svc], waitingRows] = await Promise.all([
    db.select().from(sites).where(eq(sites.id, counter.siteId)),
    db.select().from(services).where(eq(services.id, ticket.serviceId)),
    db
      .select()
      .from(tickets)
      .where(
        and(
          eq(tickets.siteId, counter.siteId),
          eq(tickets.ticketDate, ticket.ticketDate),
          eq(tickets.status, 'WAITING'),
        ),
      )
      .orderBy(asc(tickets.queueOrder), asc(tickets.issueTime)),
  ]);
  const eligible = getEligibleWaitingForCounter(counter, waitingRows);

  return {
    siteId: counter.siteId,
    recallCount: newRecall,
    announcement: {
      ticketId: ticket.id,
      siteId: counter.siteId,
      siteCode: siteRow.siteCode,
      ticketNumber: ticket.ticketNumber,
      fullTicketCode: ticket.fullTicketCode,
      counterId: counter.id,
      counterNumber: counter.counterNumber,
      counterName: counter.counterName,
      serviceName: svc?.serviceName ?? '',
      priorityLevel: ticket.priorityLevel,
      isBooking: ticket.bookingId !== null || ticket.priorityLevel === 2,
      isRecall: true,
      recallCount: newRecall,
      isReturn: ticket.isReturned,
      originCounterNumber: null,
      nextTicketNumber: eligible[0]?.ticketNumber ?? null,
      timestamp: now.toISOString(),
    },
  };
}

/**
 * Appendix Section 3.5 & CALL-04: Skip ticket (only in CALLING) -> PENDING_SKIP (30 min hold)
 */
export async function skipCurrentTicket(counterId: number): Promise<{ siteId: number }> {
  await ensureSeeded();
  const [counter] = await db.select().from(counters).where(eq(counters.id, counterId));
  if (!counter || !counter.currentTicketId) {
    throw new Error('Không có số phiếu đang mời để bỏ qua.');
  }

  const [ticket] = await db.select().from(tickets).where(eq(tickets.id, counter.currentTicketId));
  if (!ticket) throw new Error('Không tìm thấy số phiếu.');
  if (ticket.status !== 'CALLING') {
    throw new Error('Không thể Bỏ qua khi đã tiếp nhận công dân. Nếu cần dừng hồ sơ, hãy dùng mục "Hủy số".');
  }

  const now = new Date();
  await db
    .update(tickets)
    .set({
      status: 'PENDING_SKIP',
      skippedAt: now,
      currentCounterId: null,
    })
    .where(eq(tickets.id, ticket.id));

  await db
    .update(counters)
    .set({ currentTicketId: null })
    .where(eq(counters.id, counter.id));

  await db.insert(ticketLogs).values({
    ticketId: ticket.id,
    siteId: counter.siteId,
    actionType: 'SKIP',
    fromCounterId: counter.id,
    note: `Bỏ qua sau ${ticket.recallCount} lần gọi -> Chuyển hàng chờ nhỡ`,
  });

  return { siteId: counter.siteId };
}

/**
 * Appendix Section 3.7: Cancel ticket (Hủy số) with mandatory reason.
 * Allowed in CALLING or SERVING. Excluded from CALC-02. Does NOT prompt feedback.
 */
export async function cancelCurrentTicket(params: {
  counterId: number;
  reason: string;
}): Promise<{ siteId: number }> {
  await ensureSeeded();
  const reason = params.reason.trim();
  if (!reason) {
    throw new Error('Vui lòng chọn lý do hủy số trước khi xác nhận.');
  }

  const [counter] = await db.select().from(counters).where(eq(counters.id, params.counterId));
  if (!counter || !counter.currentTicketId) {
    throw new Error('Không có số phiếu nào đang mở tại quầy để hủy.');
  }

  const [ticket] = await db.select().from(tickets).where(eq(tickets.id, counter.currentTicketId));
  if (!ticket) throw new Error('Không tìm thấy số phiếu.');
  if (ticket.status !== 'CALLING' && ticket.status !== 'SERVING') {
    throw new Error('Trạng thái số phiếu không cho phép hủy.');
  }

  const now = new Date();
  await db
    .update(tickets)
    .set({
      status: 'CANCELLED',
      cancelReason: reason,
      finishTime: now,
      serviceSeconds: null,
      currentCounterId: null,
    })
    .where(eq(tickets.id, ticket.id));

  await db
    .update(counters)
    .set({ currentTicketId: null })
    .where(eq(counters.id, counter.id));

  await db.insert(ticketLogs).values({
    ticketId: ticket.id,
    siteId: counter.siteId,
    actionType: 'CANCEL',
    fromCounterId: counter.id,
    note: `Hủy số tại Quầy ${counter.counterNumber} · Lý do: ${reason}`,
  });

  return { siteId: counter.siteId };
}

/**
 * Restore skipped ticket from PENDING_SKIP back into WAITING using Class 3 (Restored) or Tail
 */
export async function restorePendingTicket(
  ticketId: number,
  position: 'after3' | 'tail' = 'after3',
): Promise<{ siteId: number }> {
  await ensureSeeded();
  const cfg = await getSystemConfig();
  const [ticket] = await db.select().from(tickets).where(eq(tickets.id, ticketId));
  if (!ticket) throw new Error('Không tìm thấy phiếu chờ nhỡ.');
  if (ticket.status !== 'PENDING_SKIP') {
    throw new Error('Phiếu này không còn ở trạng thái Chờ nhỡ.');
  }

  const deptPrefix = getEffectiveDepartmentPrefix(ticket);
  const { queueOrder } = await prepareDepartmentInsertion(
    ticket.siteId,
    deptPrefix,
    ticket.ticketDate,
    3, // Class 3 = Restored
    cfg,
    position === 'tail',
  );

  await db
    .update(tickets)
    .set({
      status: 'WAITING',
      priorityLevel: position === 'after3' ? 3 : 4,
      queueOrder,
      recallCount: 0,
      skippedAt: null,
    })
    .where(eq(tickets.id, ticket.id));

  await db.insert(ticketLogs).values({
    ticketId: ticket.id,
    siteId: ticket.siteId,
    actionType: 'RESTORE',
    note:
      position === 'after3'
        ? `Khôi phục số nhỡ vào hàng đợi (Hạng 3 · chèn sau ${cfg.delayRestore} người)`
        : 'Khôi phục số nhỡ vào cuối hàng đợi',
  });

  return { siteId: ticket.siteId };
}

function normalizeTicketQuery(rawQuery: string, counter: typeof counters.$inferSelect, padding: number): string {
  const cleaned = rawQuery.trim().toUpperCase().replace(/\s+/g, '');
  if (!cleaned) return '';
  // e.g. "A-0042" or "V-0001"
  const hyphenMatch = cleaned.match(/^([A-Z]+)-?(\d+)$/);
  if (hyphenMatch) {
    const pref = hyphenMatch[1];
    const num = String(Number(hyphenMatch[2])).padStart(padding, '0');
    return `${pref}-${num}`;
  }
  // Digits only -> prepend counter's first primary prefix
  if (/^\d+$/.test(cleaned)) {
    const firstPrimary = parsePrefixes(counter.primaryPrefixes)[0] || 'A';
    const num = String(Number(cleaned)).padStart(padding, '0');
    return `${firstPrimary}-${num}`;
  }
  return cleaned;
}

/**
 * Appendix Section 3.4: Live Preview for Controlled Manual Call (handles all 8 cases)
 */
export async function previewManualCall(
  counterId: number,
  rawQuery: string,
): Promise<ManualCallPreviewDTO> {
  await ensureSeeded();
  const cfg = await getSystemConfig();
  const today = getVietnamDateString();
  const [counter] = await db.select().from(counters).where(eq(counters.id, counterId));
  if (!counter) throw new Error('Không tìm thấy quầy phục vụ.');

  const normalized = normalizeTicketQuery(rawQuery, counter, cfg.ticketPadding);
  if (!normalized) {
    return {
      query: rawQuery,
      normalizedNumber: '',
      canCall: false,
      actionType: 'BLOCKED',
      requiresReason: false,
      overtakePeopleCount: 0,
      statusLabel: 'Nhập số phiếu cần gọi',
      reasonHint: 'Nhập ví dụ A-0004 hoặc chỉ gõ 4.',
      ticket: null,
    };
  }

  const [siteRow, siteServices, siteCounters, todayTickets] = await Promise.all([
    db.select().from(sites).where(eq(sites.id, counter.siteId)).then((r) => r[0]),
    db.select().from(services).where(eq(services.siteId, counter.siteId)),
    db.select().from(counters).where(eq(counters.siteId, counter.siteId)),
    db
      .select()
      .from(tickets)
      .where(and(eq(tickets.siteId, counter.siteId), eq(tickets.ticketDate, today)))
      .orderBy(asc(tickets.queueOrder), asc(tickets.issueTime)),
  ]);

  const serviceMap = new Map(siteServices.map((s) => [s.id, s]));
  const counterMap = new Map(siteCounters.map((c) => [c.id, c]));
  const policy = toQueuePolicy(cfg);

  const found = todayTickets.find(
    (t) =>
      t.ticketNumber.toUpperCase() === normalized ||
      t.fullTicketCode.toUpperCase() === normalized,
  );

  // Case 8: Does not exist
  if (!found) {
    const queryPrefix = normalized.split('-')[0];
    const samePref = todayTickets
      .filter((t) => t.prefix === queryPrefix)
      .sort((a, b) => b.sequenceNumber - a.sequenceNumber)[0];
    return {
      query: rawQuery,
      normalizedNumber: normalized,
      canCall: false,
      actionType: 'BLOCKED',
      requiresReason: false,
      overtakePeopleCount: 0,
      statusLabel: `Số ${normalized} chưa được phát hôm nay`,
      reasonHint: samePref
        ? `Số lớn nhất hiện tại của nhóm ${queryPrefix} là ${samePref.ticketNumber}.`
        : `Chưa có số nào thuộc nhóm ${queryPrefix} được phát hôm nay.`,
      ticket: null,
      highestIssuedForPrefix: samePref?.ticketNumber ?? null,
    };
  }

  const dto = serializeTicket(found, serviceMap, counterMap, siteRow, policy);
  const allowedPrefixes = [
    ...parsePrefixes(counter.primaryPrefixes),
    ...parsePrefixes(counter.secondaryPrefixes),
  ];
  const deptPrefix = getEffectiveDepartmentPrefix(found);

  // Case 5: Currently CALLING or SERVING at another counter (or this counter)
  if (found.status === 'CALLING' || found.status === 'SERVING') {
    const holder = found.currentCounterId ? counterMap.get(found.currentCounterId) : undefined;
    return {
      query: rawQuery,
      normalizedNumber: normalized,
      canCall: false,
      actionType: 'BLOCKED',
      requiresReason: false,
      overtakePeopleCount: 0,
      statusLabel: `Đang ${found.status === 'CALLING' ? 'mời' : 'phục vụ'} tại Quầy ${holder?.counterNumber ?? '--'}`,
      reasonHint: 'Số này đang được quầy khác xử lý — không thể gọi chồng.',
      ticket: dto,
    };
  }

  // Case 6: Completed / Cancelled
  if (found.status === 'COMPLETED' || found.status === 'CANCELLED') {
    const timeStr = found.finishTime
      ? new Date(found.finishTime.getTime() + 7 * 60 * 60 * 1000).toISOString().slice(11, 16)
      : '--:--';
    return {
      query: rawQuery,
      normalizedNumber: normalized,
      canCall: false,
      actionType: 'BLOCKED',
      requiresReason: false,
      overtakePeopleCount: 0,
      statusLabel:
        found.status === 'COMPLETED'
          ? `Đã hoàn thành lúc ${timeStr}`
          : `Đã hủy lúc ${timeStr} (${found.cancelReason ?? ''})`,
      reasonHint: 'Phiếu đã kết thúc — không thể gọi lại.',
      ticket: dto,
    };
  }

  // Case 7: Not in this counter's allowed prefixes (and not in its private queue)
  if (found.targetCounterId !== counter.id && !allowedPrefixes.includes(deptPrefix)) {
    const svc = serviceMap.get(found.serviceId);
    return {
      query: rawQuery,
      normalizedNumber: normalized,
      canCall: false,
      actionType: 'BLOCKED',
      requiresReason: false,
      overtakePeopleCount: 0,
      statusLabel: `Thuộc nhóm ${svc?.serviceName ?? deptPrefix} (Quầy ${svc?.counterMapping ?? '--'})`,
      reasonHint: `Quầy ${counter.counterNumber} không phục vụ nhóm thủ tục này.`,
      ticket: dto,
    };
  }

  // Case 4: PENDING_SKIP
  if (found.status === 'PENDING_SKIP') {
    const elapsedMin = found.skippedAt
      ? Math.floor((Date.now() - found.skippedAt.getTime()) / 60000)
      : 0;
    if (elapsedMin > cfg.pendingTimeMinutes) {
      return {
        query: rawQuery,
        normalizedNumber: normalized,
        canCall: false,
        actionType: 'BLOCKED',
        requiresReason: false,
        overtakePeopleCount: 0,
        statusLabel: `Số nhỡ đã quá hạn ${cfg.pendingTimeMinutes} phút`,
        reasonHint: 'Công dân vui lòng lấy số thứ tự mới tại Kiosk.',
        ticket: dto,
      };
    }
    return {
      query: rawQuery,
      normalizedNumber: normalized,
      canCall: cfg.allowManualCall && !counter.currentTicketId,
      actionType: 'RESTORE_OR_CALL_PENDING',
      requiresReason: false,
      overtakePeopleCount: 0,
      statusLabel: `Đang ở Chờ nhỡ (còn ${Math.max(1, cfg.pendingTimeMinutes - elapsedMin)} phút)`,
      reasonHint: counter.currentTicketId
        ? 'Hãy hoàn thành số hiện tại trước khi gọi.'
        : 'Có thể gọi ngay vào quầy hoặc khôi phục lại hàng đợi.',
      ticket: dto,
    };
  }

  // Case 3: In this counter's Private Queue
  if (found.targetCounterId === counter.id) {
    return {
      query: rawQuery,
      normalizedNumber: normalized,
      canCall: cfg.allowManualCall && !counter.currentTicketId,
      actionType: 'CALL_PRIVATE',
      requiresReason: false,
      overtakePeopleCount: 0,
      statusLabel: found.isReturned
        ? `Quay lại từ Quầy ${dto.originCounterNumber ?? '--'} · Hàng riêng Quầy ${counter.counterNumber}`
        : `Chuyển đến · Hàng riêng Quầy ${counter.counterNumber}`,
      reasonHint: 'Thuộc hàng riêng ưu tiên của quầy — gọi ngay không cần lý do.',
      ticket: dto,
    };
  }

  // Waiting in shared queue -> Case 1 (#1) or Case 2 (further back = overtake)
  const waitingRows = todayTickets.filter((t) => t.status === 'WAITING');
  const eligible = getEligibleWaitingForCounter(counter, waitingRows);
  const idx = eligible.findIndex((t) => t.id === found.id);

  if (idx <= 0) {
    return {
      query: rawQuery,
      normalizedNumber: normalized,
      canCall: cfg.allowManualCall && !counter.currentTicketId,
      actionType: 'CALL_NORMAL',
      requiresReason: false,
      overtakePeopleCount: 0,
      statusLabel: 'Đang chờ · Vị trí thứ 1 (số kế tiếp)',
      reasonHint: 'Đúng lượt gọi — không vượt số ai.',
      ticket: dto,
    };
  }

  return {
    query: rawQuery,
    normalizedNumber: normalized,
    canCall: cfg.allowManualCall && !counter.currentTicketId,
    actionType: 'CALL_OVERTAKE',
    requiresReason: cfg.manualReasonRequired,
    overtakePeopleCount: idx,
    statusLabel: `Đang chờ · Vị trí thứ ${idx + 1} (sẽ vượt ${idx} người đang chờ trước)`,
    reasonHint: cfg.manualReasonRequired
      ? 'Gọi vượt lượt yêu cầu chọn lý do và sẽ ghi nhật ký giám sát.'
      : 'Sẽ ghi nhật ký giám sát gọi số chỉ định.',
    ticket: dto,
  };
}

/**
 * Appendix Section 3.4: Execute Controlled Manual Call
 */
export async function executeManualCall(params: {
  counterId: number;
  rawQuery: string;
  reason?: string;
}): Promise<{
  announcement: CallAnnouncementEvent;
  siteId: number;
}> {
  await ensureSeeded();
  const cfg = await getSystemConfig();
  if (!cfg.allowManualCall) {
    throw new Error('Chức năng Gọi số chỉ định hiện đang bị tắt bởi Quản trị viên.');
  }

  const [counter] = await db.select().from(counters).where(eq(counters.id, params.counterId));
  if (!counter) throw new Error('Không tìm thấy quầy phục vụ.');
  if (counter.status !== 'OPEN') throw new Error('Quầy đang tạm nghỉ hoặc đóng.');
  if (counter.currentTicketId) {
    throw new Error('Quầy đang có số phiếu chưa kết thúc. Vui lòng hoàn thành hoặc bỏ qua trước.');
  }

  const preview = await previewManualCall(params.counterId, params.rawQuery);
  if (!preview.canCall || !preview.ticket) {
    throw new Error(preview.reasonHint || preview.statusLabel);
  }

  if (preview.requiresReason && (!params.reason || !params.reason.trim())) {
    throw new Error('Vui lòng chọn lý do khi gọi số vượt lượt.');
  }

  const today = getVietnamDateString();
  const now = new Date();
  const targetId = preview.ticket.id;

  const [target] = await db.select().from(tickets).where(eq(tickets.id, targetId));
  if (!target) throw new Error('Không tìm thấy phiếu.');

  // If overtaking in shared queue, increment overtakeCount for overtaken tickets that were shown in "Sắp gọi"
  if (preview.actionType === 'CALL_OVERTAKE' && preview.overtakePeopleCount > 0) {
    const waitingRows = await db
      .select()
      .from(tickets)
      .where(
        and(
          eq(tickets.siteId, counter.siteId),
          eq(tickets.ticketDate, today),
          eq(tickets.status, 'WAITING'),
        ),
      )
      .orderBy(asc(tickets.queueOrder), asc(tickets.issueTime));
    const eligible = getEligibleWaitingForCounter(counter, waitingRows);
    const idx = eligible.findIndex((t) => t.id === target.id);
    if (idx > 0) {
      const overtakenTickets = eligible.slice(0, idx);
      for (const ot of overtakenTickets) {
        if (ot.shownInUpcoming) {
          const nextCount = ot.overtakeCount + 1;
          await db
            .update(tickets)
            .set({
              overtakeCount: nextCount,
              isLocked: ot.isLocked || nextCount >= cfg.maxOvertake,
            })
            .where(eq(tickets.id, ot.id));
        }
      }
    }
  }

  const waitSeconds = computeWaitSecondsExcludingLunch(
    target.issueTime,
    now,
    cfg.lunchStart,
    cfg.lunchEnd,
  );

  const isCountedAsManual = preview.actionType === 'CALL_OVERTAKE';

  await db
    .update(tickets)
    .set({
      status: 'CALLING',
      currentCounterId: counter.id,
      targetCounterId: null,
      callTime: now,
      startTime: null,
      waitSeconds,
      recallCount: 1,
      skippedAt: null,
      isManualCall: isCountedAsManual,
      manualCallReason: isCountedAsManual ? (params.reason?.trim() || 'Gọi chỉ định') : null,
      overtakenCount: isCountedAsManual ? preview.overtakePeopleCount : 0,
    })
    .where(eq(tickets.id, target.id));

  await db
    .update(counters)
    .set({ currentTicketId: target.id, transferGuideJson: null })
    .where(eq(counters.id, counter.id));

  await db.insert(ticketLogs).values({
    ticketId: target.id,
    siteId: counter.siteId,
    actionType: isCountedAsManual ? 'MANUAL_CALL' : 'CALL',
    toCounterId: counter.id,
    note: isCountedAsManual
      ? `Gọi số chỉ định vượt ${preview.overtakePeopleCount} người · Lý do: ${params.reason?.trim() || 'Không ghi'}`
      : `Gọi trực tiếp ${target.ticketNumber} tại Quầy ${counter.counterNumber}`,
  });

  await markTopUpcomingShown(
    counter.siteId,
    getEffectiveDepartmentPrefix(target),
    today,
    cfg.showWindow,
  );

  const [[siteRow], [svc], remainingWaiting] = await Promise.all([
    db.select().from(sites).where(eq(sites.id, counter.siteId)),
    db.select().from(services).where(eq(services.id, target.serviceId)),
    db
      .select()
      .from(tickets)
      .where(
        and(
          eq(tickets.siteId, counter.siteId),
          eq(tickets.ticketDate, today),
          eq(tickets.status, 'WAITING'),
        ),
      )
      .orderBy(asc(tickets.queueOrder), asc(tickets.issueTime)),
  ]);
  const nextEligible = getEligibleWaitingForCounter(counter, remainingWaiting)[0] ?? null;

  return {
    siteId: counter.siteId,
    announcement: {
      ticketId: target.id,
      siteId: counter.siteId,
      siteCode: siteRow.siteCode,
      ticketNumber: target.ticketNumber,
      fullTicketCode: target.fullTicketCode,
      counterId: counter.id,
      counterNumber: counter.counterNumber,
      counterName: counter.counterName,
      serviceName: svc?.serviceName ?? '',
      priorityLevel: target.priorityLevel,
      isBooking: target.bookingId !== null || target.priorityLevel === 2,
      isRecall: false,
      recallCount: 1,
      isReturn: target.isReturned,
      originCounterNumber: preview.ticket.originCounterNumber ?? null,
      nextTicketNumber: nextEligible?.ticketNumber ?? null,
      timestamp: now.toISOString(),
    },
  };
}

/**
 * Appendix Section 3.6 & 3.8: Complete ticket (ONLY in SERVING)
 * Sets serviceSeconds from startTime (CALC-02), prompts Feedback Tablet.
 */
export async function completeCurrentTicket(counterId: number): Promise<{
  siteId: number;
  counterId: number;
  ticketId: number;
}> {
  await ensureSeeded();
  const [counter] = await db.select().from(counters).where(eq(counters.id, counterId));
  if (!counter || !counter.currentTicketId) {
    throw new Error('Không có số phiếu đang phục vụ để hoàn thành.');
  }

  const [ticket] = await db.select().from(tickets).where(eq(tickets.id, counter.currentTicketId));
  if (!ticket) throw new Error('Không tìm thấy số phiếu.');
  if (ticket.status !== 'SERVING') {
    throw new Error('Vui lòng bấm "Khách đã đến" trước khi bấm Hoàn thành.');
  }

  const now = new Date();
  const startRef = ticket.startTime ?? ticket.callTime ?? now;
  const serviceSeconds = Math.max(1, Math.floor((now.getTime() - startRef.getTime()) / 1000));

  await db
    .update(tickets)
    .set({
      status: 'COMPLETED',
      finishTime: now,
      serviceSeconds,
    })
    .where(eq(tickets.id, ticket.id));

  await db
    .update(counters)
    .set({
      currentTicketId: null,
      feedbackTicketId: ticket.id,
      lastFeedbackStatus: 'PENDING',
      transferGuideJson: null,
    })
    .where(eq(counters.id, counter.id));

  await db.insert(ticketLogs).values({
    ticketId: ticket.id,
    siteId: counter.siteId,
    actionType: 'COMPLETE',
    fromCounterId: counter.id,
    note: `Hoàn tất xử lý tại Quầy ${counter.counterNumber} (${Math.ceil(serviceSeconds / 60)} phút)`,
  });

  return {
    siteId: counter.siteId,
    counterId: counter.id,
    ticketId: ticket.id,
  };
}

/**
 * Appendix Section 3.9 & TRF-01..04: Transfer ticket (ONLY in SERVING)
 * Sets 20s Transfer Guidance on departing counter's Tablet (NO feedback prompt).
 */
export async function transferCurrentTicket(params: {
  fromCounterId: number;
  toCounterId: number;
  isReturnToOrigin?: boolean;
  note?: string;
}): Promise<{ siteId: number; ticketNumber: string; toCounterNumber: string }> {
  await ensureSeeded();
  if (params.fromCounterId === params.toCounterId) {
    throw new Error('Không thể chuyển hồ sơ sang chính quầy hiện tại.');
  }

  const [fromCounter] = await db.select().from(counters).where(eq(counters.id, params.fromCounterId));
  const [toCounter] = await db.select().from(counters).where(eq(counters.id, params.toCounterId));
  if (!fromCounter || !toCounter) throw new Error('Thông tin quầy chuyển/nhận không hợp lệ.');
  if (fromCounter.siteId !== toCounter.siteId) {
    throw new Error('Chỉ được chuyển quầy liên thông trong cùng một Trung tâm.');
  }
  if (!fromCounter.currentTicketId) {
    throw new Error('Quầy hiện không có phiếu đang phục vụ để chuyển.');
  }

  const [ticket] = await db.select().from(tickets).where(eq(tickets.id, fromCounter.currentTicketId));
  if (!ticket) throw new Error('Không tìm thấy số phiếu.');
  if (ticket.status !== 'SERVING') {
    throw new Error('Chỉ có thể Chuyển quầy khi công dân đang được phục vụ tại quầy.');
  }

  const targetWaiting = await db
    .select()
    .from(tickets)
    .where(
      and(
        eq(tickets.siteId, fromCounter.siteId),
        eq(tickets.ticketDate, ticket.ticketDate),
        eq(tickets.status, 'WAITING'),
        eq(tickets.targetCounterId, toCounter.id),
      ),
    )
    .orderBy(asc(tickets.queueOrder));

  const newQueueOrder =
    targetWaiting.length > 0 ? targetWaiting[targetWaiting.length - 1].queueOrder + 10 : 50;

  const now = new Date();
  const originCounterId = ticket.originCounterId ?? fromCounter.id;

  await db
    .update(tickets)
    .set({
      status: 'WAITING',
      priorityLevel: 0, // Class 0 = Transfer / Return private queue
      queueOrder: newQueueOrder,
      targetCounterId: toCounter.id,
      originCounterId,
      isReturned: Boolean(params.isReturnToOrigin),
      lastTransferAt: now,
      lastTransferFromCounterId: fromCounter.id,
      currentCounterId: null,
      recallCount: 0,
    })
    .where(eq(tickets.id, ticket.id));

  // Section 3.9: 20s Transfer Guidance screen on departing Tablet
  const guide: TransferGuideDTO = {
    ticketNumber: ticket.ticketNumber,
    toCounterNumber: toCounter.counterNumber,
    toDepartment: toCounter.departmentName,
    originCounterNumber: fromCounter.counterNumber,
    expiresAt: new Date(now.getTime() + 20_000).toISOString(),
  };

  await db
    .update(counters)
    .set({
      currentTicketId: null,
      feedbackTicketId: null,
      transferGuideJson: JSON.stringify(guide),
    })
    .where(eq(counters.id, fromCounter.id));

  await db.insert(ticketLogs).values({
    ticketId: ticket.id,
    siteId: fromCounter.siteId,
    actionType: params.isReturnToOrigin ? 'RETURN' : 'TRANSFER',
    fromCounterId: fromCounter.id,
    toCounterId: toCounter.id,
    note:
      params.note?.trim() ||
      (params.isReturnToOrigin
        ? `Quay lại Quầy gốc ${toCounter.counterNumber} sau khi hoàn thành nghĩa vụ liên thông`
        : `Chuyển liên thông từ Quầy ${fromCounter.counterNumber} sang Quầy ${toCounter.counterNumber}`),
  });

  return {
    siteId: fromCounter.siteId,
    ticketNumber: ticket.ticketNumber,
    toCounterNumber: toCounter.counterNumber,
  };
}

export async function undoTransferTicket(params: {
  counterId: number;
  ticketId: number;
}): Promise<{ siteId: number }> {
  await ensureSeeded();
  const cfg = await getSystemConfig();
  const [counter] = await db.select().from(counters).where(eq(counters.id, params.counterId));
  if (!counter) throw new Error('Không tìm thấy quầy.');
  if (counter.currentTicketId) {
    throw new Error('Quầy đang phục vụ số khác, không thể thu hồi.');
  }

  const [ticket] = await db.select().from(tickets).where(eq(tickets.id, params.ticketId));
  if (!ticket) throw new Error('Không tìm thấy phiếu.');
  if (ticket.status !== 'WAITING' || ticket.lastTransferFromCounterId !== counter.id) {
    throw new Error('Số phiếu đã được quầy đích gọi hoặc không thể thu hồi.');
  }
  if (!ticket.lastTransferAt || Date.now() - ticket.lastTransferAt.getTime() > (cfg.transferUndoSeconds + 2) * 1000) {
    throw new Error(`Đã quá thời gian ${cfg.transferUndoSeconds} giây cho phép thu hồi chuyển nhầm.`);
  }

  await db
    .update(tickets)
    .set({
      status: 'SERVING',
      currentCounterId: counter.id,
      targetCounterId: null,
      lastTransferAt: null,
      lastTransferFromCounterId: null,
    })
    .where(eq(tickets.id, ticket.id));

  await db
    .update(counters)
    .set({ currentTicketId: ticket.id, transferGuideJson: null })
    .where(eq(counters.id, counter.id));

  await db.insert(ticketLogs).values({
    ticketId: ticket.id,
    siteId: counter.siteId,
    actionType: 'UNDO_TRANSFER',
    toCounterId: counter.id,
    note: `Thu hồi chuyển nhầm về lại Quầy ${counter.counterNumber}`,
  });

  return { siteId: counter.siteId };
}

export async function updateCounterStatus(
  counterId: number,
  status: 'OPEN' | 'PAUSED' | 'CLOSED',
  pauseReason?: string | null,
  pauseMinutes?: number | null,
): Promise<{ siteId: number }> {
  await ensureSeeded();
  const [counter] = await db.select().from(counters).where(eq(counters.id, counterId));
  if (!counter) throw new Error('Không tìm thấy quầy.');

  const pauseUntil =
    status === 'PAUSED' && pauseMinutes && pauseMinutes > 0
      ? new Date(Date.now() + pauseMinutes * 60 * 1000)
      : null;

  await db
    .update(counters)
    .set({
      status,
      pauseReason: status === 'PAUSED' ? (pauseReason?.trim() || 'Tạm nghỉ') : null,
      pauseUntil,
    })
    .where(eq(counters.id, counterId));
  return { siteId: counter.siteId };
}

/**
 * Appendix Section 3.8: 5-level Satisfaction Feedback (rating 1..5 or 0 for 15s timeout "Không đánh giá")
 * Anti-proxy detection: responseMs < cfg.proxyThresholdMs (1000ms) -> isSuspectedProxy = true
 */
export async function submitFeedback(params: {
  counterId: number;
  ticketId: number;
  rating: number;
  reasons: string[];
  comment?: string;
}): Promise<{ siteId: number; feedback: FeedbackDTO }> {
  await ensureSeeded();
  const cfg = await getSystemConfig();
  if (params.rating < 0 || params.rating > 5) {
    throw new Error('Mức độ hài lòng phải từ 1 đến 5 (hoặc 0 khi hết thời gian).');
  }

  const [counter] = await db.select().from(counters).where(eq(counters.id, params.counterId));
  if (!counter) throw new Error('Không tìm thấy quầy đánh giá.');

  const [ticket] = await db.select().from(tickets).where(eq(tickets.id, params.ticketId));
  if (!ticket) throw new Error('Không tìm thấy phiếu phục vụ để đánh giá.');

  const now = new Date();
  const responseMs = ticket.finishTime
    ? Math.max(0, now.getTime() - ticket.finishTime.getTime())
    : null;
  const isSuspectedProxy =
    params.rating > 0 && responseMs !== null && responseMs < cfg.proxyThresholdMs;

  const [created] = await db
    .insert(feedbacks)
    .values({
      ticketId: ticket.id,
      siteId: counter.siteId,
      counterId: counter.id,
      staffName: counter.staffName,
      rating: params.rating,
      reasons: JSON.stringify(params.reasons ?? []),
      comment: params.comment?.trim() || null,
      isSuspectedProxy,
      responseMs,
      createdAt: now,
    })
    .returning();

  // Only clear feedbackTicketId if it still matches this ticket
  if (counter.feedbackTicketId === ticket.id) {
    await db
      .update(counters)
      .set({
        feedbackTicketId: null,
        lastFeedbackStatus: params.rating === 0 ? 'NO_RATING' : 'RECEIVED',
      })
      .where(eq(counters.id, counter.id));
  }

  return {
    siteId: counter.siteId,
    feedback: {
      id: created.id,
      ticketId: created.ticketId,
      ticketNumber: ticket.ticketNumber,
      siteId: created.siteId,
      counterId: created.counterId,
      counterNumber: counter.counterNumber,
      staffName: created.staffName,
      rating: created.rating,
      reasons: params.reasons ?? [],
      comment: created.comment,
      isSuspectedProxy: created.isSuspectedProxy,
      responseMs: created.responseMs,
      createdAt: created.createdAt.toISOString(),
    },
  };
}

export async function dismissCounterFeedback(counterId: number): Promise<{ siteId: number }> {
  await ensureSeeded();
  const [counter] = await db.select().from(counters).where(eq(counters.id, counterId));
  if (!counter) throw new Error('Không tìm thấy quầy.');
  await db
    .update(counters)
    .set({ feedbackTicketId: null, lastFeedbackStatus: 'NO_RATING' })
    .where(eq(counters.id, counterId));
  return { siteId: counter.siteId };
}

/**
 * Admin Dashboard Analytics (Appendix Section 9 + SRS CALC-01..03)
 */
export async function getDashboardAnalytics(filterSiteId?: number): Promise<DashboardAnalyticsDTO> {
  await ensureSeeded();
  const today = getVietnamDateString();
  const [allSites, allServices, allCounters, todayTickets, todayFeedbacks, cfg] = await Promise.all([
    db.select().from(sites).orderBy(asc(sites.id)),
    db.select().from(services),
    db.select().from(counters).orderBy(asc(counters.siteId), asc(counters.counterNumber)),
    db.select().from(tickets).where(eq(tickets.ticketDate, today)),
    db.select().from(feedbacks).orderBy(desc(feedbacks.createdAt)),
    getSystemConfig(),
  ]);

  const scopedTickets = filterSiteId
    ? todayTickets.filter((t) => t.siteId === filterSiteId)
    : todayTickets;
  const scopedCounters = filterSiteId
    ? allCounters.filter((c) => c.siteId === filterSiteId)
    : allCounters;
  const scopedServices = filterSiteId
    ? allServices.filter((s) => s.siteId === filterSiteId)
    : allServices;
  const scopedFeedbacks = filterSiteId
    ? todayFeedbacks.filter((f) => f.siteId === filterSiteId)
    : todayFeedbacks;

  const siteMap = new Map(allSites.map((s) => [s.id, s]));
  const counterMap = new Map(allCounters.map((c) => [c.id, c]));
  const ticketMap = new Map(todayTickets.map((t) => [t.id, t]));

  const waiting = scopedTickets.filter((t) => t.status === 'WAITING').length;
  const serving = scopedTickets.filter((t) => t.status === 'CALLING' || t.status === 'SERVING').length;
  const completed = scopedTickets.filter((t) => t.status === 'COMPLETED').length;
  const missedOrCancelled = scopedTickets.filter(
    (t) => t.status === 'PENDING_SKIP' || t.status === 'CANCELLED',
  ).length;

  const waitValues = scopedTickets
    .map((t) => t.waitSeconds)
    .filter((v): v is number => v !== null && v >= 0);
  // CALC-02: Only COMPLETED tickets count toward average handle time (cancelled excluded)
  const handleValues = scopedTickets
    .filter((t) => t.status === 'COMPLETED')
    .map((t) => t.serviceSeconds)
    .filter((v): v is number => v !== null && v > 0);

  const avgWaitMinutes =
    waitValues.length > 0
      ? Math.round((waitValues.reduce((a, b) => a + b, 0) / waitValues.length / 60) * 10) / 10
      : 0;
  const avgHandleMinutes =
    handleValues.length > 0
      ? Math.round((handleValues.reduce((a, b) => a + b, 0) / handleValues.length / 60) * 10) / 10
      : 0;

  // Appendix Section 3.8 Feedback Metrics
  const ratedFeedbacks = scopedFeedbacks.filter((f) => f.rating >= 1 && f.rating <= 5);
  const noRatingCount = scopedFeedbacks.filter((f) => f.rating === 0).length;
  const satisfiedCount = ratedFeedbacks.filter((f) => f.rating >= 4).length;
  const negativeFeedbacks = ratedFeedbacks.filter((f) => f.rating <= 2).length;
  const suspectedProxyCount = scopedFeedbacks.filter((f) => f.isSuspectedProxy).length;

  const avgRating =
    ratedFeedbacks.length > 0
      ? Math.round((ratedFeedbacks.reduce((a, f) => a + f.rating, 0) / ratedFeedbacks.length) * 100) / 100
      : 5;
  const satisfiedPercent =
    ratedFeedbacks.length > 0 ? Math.round((satisfiedCount / ratedFeedbacks.length) * 100) : 100;
  const noRatingPercent =
    scopedFeedbacks.length > 0 ? Math.round((noRatingCount / scopedFeedbacks.length) * 100) : 0;

  // Appendix Section 3.4 Manual call ratio
  const calledTickets = scopedTickets.filter((t) => t.callTime !== null);
  const manualCallCount = calledTickets.filter((t) => t.isManualCall).length;
  const manualCallPercent =
    calledTickets.length > 0 ? Math.round((manualCallCount / calledTickets.length) * 100) : 0;

  // Appendix Section 3.7 Cancel reason breakdown
  const cancelMap = new Map<string, number>();
  for (const t of scopedTickets) {
    if (t.status === 'CANCELLED') {
      const r = t.cancelReason || 'Khác';
      cancelMap.set(r, (cancelMap.get(r) ?? 0) + 1);
    }
  }
  const cancelReasonStats = Array.from(cancelMap.entries())
    .map(([reason, count]) => ({ reason, count }))
    .sort((a, b) => b.count - a.count);

  const siteComparison = allSites.map((s) => {
    const st = todayTickets.filter((t) => t.siteId === s.id);
    const sf = todayFeedbacks.filter((f) => f.siteId === s.id && f.rating >= 1);
    const sw = st.map((t) => t.waitSeconds).filter((v): v is number => v !== null);
    const sh = st
      .filter((t) => t.status === 'COMPLETED')
      .map((t) => t.serviceSeconds)
      .filter((v): v is number => v !== null && v > 0);
    return {
      siteId: s.id,
      siteCode: s.siteCode,
      siteName: s.siteName,
      isOfflineMode: s.isOfflineMode,
      totalIssued: st.length,
      waiting: st.filter((t) => t.status === 'WAITING').length,
      serving: st.filter((t) => t.status === 'CALLING' || t.status === 'SERVING').length,
      completed: st.filter((t) => t.status === 'COMPLETED').length,
      avgWaitMinutes: sw.length ? Math.round((sw.reduce((a, b) => a + b, 0) / sw.length / 60) * 10) / 10 : 0,
      avgHandleMinutes: sh.length ? Math.round((sh.reduce((a, b) => a + b, 0) / sh.length / 60) * 10) / 10 : 0,
      avgRating: sf.length ? Math.round((sf.reduce((a, f) => a + f.rating, 0) / sf.length) * 100) / 100 : 5,
    };
  });

  const counterHeatmap = scopedCounters.map((c) => {
    const siteWaiting = todayTickets.filter((t) => t.siteId === c.siteId && t.status === 'WAITING');
    const eligible = getEligibleWaitingForCounter(c, siteWaiting);
    const nowMs = Date.now();
    const avgCurrentWait =
      eligible.length > 0
        ? Math.round(
            eligible.reduce((acc, t) => acc + Math.max(0, (nowMs - t.issueTime.getTime()) / 60000), 0) /
              eligible.length,
          )
        : 0;
    const curT = c.currentTicketId ? ticketMap.get(c.currentTicketId) : undefined;
    return {
      counterId: c.id,
      siteId: c.siteId,
      siteCode: siteMap.get(c.siteId)?.siteCode ?? '',
      counterNumber: c.counterNumber,
      counterName: c.counterName,
      staffName: c.staffName,
      staffCode: c.staffCode,
      departmentName: c.departmentName,
      status: c.status as 'OPEN' | 'PAUSED' | 'CLOSED',
      currentTicketNumber: curT?.ticketNumber ?? null,
      waitingCount: eligible.length,
      avgWaitMinutes: avgCurrentWait,
      isCongested: avgCurrentWait >= cfg.waitingAlertThreshold || eligible.length >= 6,
    };
  });

  const nowMs = Date.now();
  const staffPerformance = scopedCounters.map((c) => {
    const ctrTickets = todayTickets.filter((t) => t.currentCounterId === c.id);
    const ctrCompleted = ctrTickets.filter((t) => t.status === 'COMPLETED');
    const ctrManual = ctrTickets.filter((t) => t.isManualCall);
    const totalServiceSec = ctrCompleted.reduce((acc, t) => acc + (t.serviceSeconds ?? 0), 0);
    const avgHandle = ctrCompleted.length > 0 ? Math.round((totalServiceSec / ctrCompleted.length / 60) * 10) / 10 : 0;
    const shiftHours = c.shiftStartTime
      ? Math.max(1, Math.round(((nowMs - c.shiftStartTime.getTime()) / 3600000) * 10) / 10)
      : 4;
    const efficiencyPercent = Math.min(100, Math.round((totalServiceSec / (shiftHours * 3600)) * 100));
    const ctrFeedbacks = todayFeedbacks.filter((f) => f.counterId === c.id && f.rating >= 1);
    const poorRatingsCount = ctrFeedbacks.filter((f) => f.rating <= 2).length;
    const staffAvgRating = ctrFeedbacks.length
      ? Math.round((ctrFeedbacks.reduce((a, f) => a + f.rating, 0) / ctrFeedbacks.length) * 100) / 100
      : 5;
    const ctrManualPercent =
      ctrTickets.length > 0 ? Math.round((ctrManual.length / ctrTickets.length) * 100) : 0;

    return {
      counterId: c.id,
      siteCode: siteMap.get(c.siteId)?.siteCode ?? '',
      counterNumber: c.counterNumber,
      staffName: c.staffName,
      staffCode: c.staffCode,
      departmentName: c.departmentName,
      totalCalled: ctrTickets.length,
      totalCompleted: ctrCompleted.length,
      avgHandleMinutes: avgHandle,
      workingHours: shiftHours,
      efficiencyPercent,
      manualCallCount: ctrManual.length,
      manualCallPercent: ctrManualPercent,
      isManualCallAlert: ctrManualPercent > cfg.manualCallAlertPercent && ctrManual.length > 0,
      poorRatingsCount,
      avgRating: staffAvgRating,
    };
  });

  const svcGroupMap = new Map<string, { serviceName: string; prefix: string; waits: number[]; count: number; sla: number }>();
  for (const svc of scopedServices) {
    if (svc.isPriorityService) continue;
    const key = svc.prefix;
    const existing = svcGroupMap.get(key) ?? {
      serviceName: svc.serviceName,
      prefix: svc.prefix,
      waits: [],
      count: 0,
      sla: svc.estimatedMinutes,
    };
    const matched = scopedTickets.filter((t) => getEffectiveDepartmentPrefix(t) === svc.prefix);
    existing.count += matched.length;
    for (const t of matched) {
      if (t.waitSeconds !== null) existing.waits.push(t.waitSeconds);
    }
    svcGroupMap.set(key, existing);
  }
  const serviceWaitStats = Array.from(svcGroupMap.values()).map((g) => ({
    serviceName: g.serviceName,
    prefix: g.prefix,
    totalIssued: g.count,
    avgWaitMinutes: g.waits.length ? Math.round((g.waits.reduce((a, b) => a + b, 0) / g.waits.length / 60) * 10) / 10 : 0,
    slaMinutes: g.sla,
  }));

  const buckets = [
    { bucket: '< 5 phút', min: 0, max: 300, count: 0 },
    { bucket: '5 - 15 phút', min: 300, max: 900, count: 0 },
    { bucket: '15 - 30 phút', min: 900, max: 1800, count: 0 },
    { bucket: '> 30 phút', min: 1800, max: Infinity, count: 0 },
  ];
  for (const w of waitValues) {
    const b = buckets.find((x) => w >= x.min && w < x.max);
    if (b) b.count++;
  }
  const totalWaitSample = Math.max(1, waitValues.length);
  const waitDistribution = buckets.map((b) => ({
    bucket: b.bucket,
    count: b.count,
    percent: Math.round((b.count / totalWaitSample) * 100),
  }));

  const hourLabels = ['07:30', '08:30', '09:30', '10:30', '13:30', '14:30', '15:30'];
  const baselineTraffic = [
    { walkIn: 14, booking: 6 },
    { walkIn: 24, booking: 11 },
    { walkIn: 28, booking: 14 },
    { walkIn: 19, booking: 8 },
    { walkIn: 16, booking: 9 },
    { walkIn: 22, booking: 10 },
    { walkIn: 12, booking: 5 },
  ];
  const hourlyTraffic = hourLabels.map((hour, idx) => {
    const targetH = Number(hour.slice(0, 2));
    const realInHour = scopedTickets.filter((t) => {
      const vnH = Math.floor(getVietnamMinutesOfDay(t.issueTime) / 60);
      return vnH === targetH;
    });
    const realBooking = realInHour.filter((t) => t.bookingId !== null || t.priorityLevel === 2).length;
    const realWalkIn = realInHour.length - realBooking;
    const scale = filterSiteId ? 0.45 : 1;
    const walkIn = Math.round(baselineTraffic[idx].walkIn * scale) + realWalkIn;
    const booking = Math.round(baselineTraffic[idx].booking * scale) + realBooking;
    return { hour, walkIn, booking, total: walkIn + booking };
  });

  const scale = filterSiteId ? 0.4 : 1;
  const weekdayTraffic = [
    { day: 'Thứ 2', currentMonth: Math.round(310 * scale) + scopedTickets.length, previousMonth: Math.round(285 * scale) },
    { day: 'Thứ 3', currentMonth: Math.round(275 * scale), previousMonth: Math.round(260 * scale) },
    { day: 'Thứ 4', currentMonth: Math.round(290 * scale), previousMonth: Math.round(270 * scale) },
    { day: 'Thứ 5', currentMonth: Math.round(265 * scale), previousMonth: Math.round(250 * scale) },
    { day: 'Thứ 6', currentMonth: Math.round(325 * scale), previousMonth: Math.round(295 * scale) },
    { day: 'Thứ 7 (Sáng)', currentMonth: Math.round(145 * scale), previousMonth: Math.round(130 * scale) },
  ];

  const recentNegativeFeedbacks: FeedbackDTO[] = scopedFeedbacks
    .filter((f) => f.rating >= 1 && f.rating <= 2)
    .slice(0, 12)
    .map((f) => {
      let parsedReasons: string[] = [];
      try {
        parsedReasons = JSON.parse(f.reasons);
      } catch {
        parsedReasons = [];
      }
      return {
        id: f.id,
        ticketId: f.ticketId,
        ticketNumber: ticketMap.get(f.ticketId)?.ticketNumber,
        siteId: f.siteId,
        siteCode: siteMap.get(f.siteId)?.siteCode,
        siteName: siteMap.get(f.siteId)?.siteName,
        counterId: f.counterId,
        counterNumber: counterMap.get(f.counterId)?.counterNumber,
        staffName: f.staffName,
        rating: f.rating,
        reasons: parsedReasons,
        comment: f.comment,
        isSuspectedProxy: f.isSuspectedProxy,
        responseMs: f.responseMs,
        createdAt: f.createdAt.toISOString(),
      };
    });

  return {
    summary: {
      totalIssued: scopedTickets.length,
      waiting,
      serving,
      completed,
      missedOrCancelled,
      avgWaitMinutes,
      avgHandleMinutes,
      avgRating,
      satisfiedPercent,
      totalFeedbacks: ratedFeedbacks.length,
      noRatingCount,
      noRatingPercent,
      negativeFeedbacks,
      suspectedProxyCount,
      manualCallCount,
      manualCallPercent,
      waitingAlertThreshold: cfg.waitingAlertThreshold,
    },
    cancelReasonStats,
    siteComparison,
    counterHeatmap,
    staffPerformance,
    serviceWaitStats,
    waitDistribution,
    hourlyTraffic,
    weekdayTraffic,
    recentNegativeFeedbacks,
    config: cfg,
  };
}
