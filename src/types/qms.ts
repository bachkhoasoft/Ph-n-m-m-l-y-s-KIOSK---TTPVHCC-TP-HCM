export type SiteCode = 'HCM' | 'BD' | 'VT';

export type TouchpointView =
  | 'kiosk'
  | 'mobile'
  | 'staff'
  | 'lobby-tv'
  | 'counter-display'
  | 'feedback-tablet'
  | 'admin';

export interface SiteDTO {
  id: number;
  siteCode: string;
  siteName: string;
  address: string;
  lat: number;
  lng: number;
  isOfflineMode: boolean;
  marqueeText: string;
  urgentMarquee: string | null;
  emergencyAlertVi: string | null;
  emergencyAlertEn: string | null;
}

export interface ServiceDTO {
  id: number;
  siteId: number;
  categoryName: string;
  categoryEn: string;
  categoryIcon: string;
  serviceName: string;
  serviceEn: string;
  prefix: string;
  counterMapping: string;
  estimatedMinutes: number;
  maxQuotaPerDay: number | null;
  isPriorityService: boolean;
  isActive: boolean;
  note: string | null;
  todayCount?: number;
  waitingCount?: number;
  openCountersCount?: number;
  estimatedWaitMinutes?: number;
  currentCallingNumber?: string | null;
  loadLevel?: 'low' | 'medium' | 'high';
  isQuotaLow?: boolean;
}

export interface TransferGuideDTO {
  ticketNumber: string;
  toCounterNumber: string;
  toDepartment: string;
  originCounterNumber: string;
  expiresAt: string;
}

export interface CounterDTO {
  id: number;
  siteId: number;
  counterNumber: string;
  counterName: string;
  primaryPrefixes: string;
  secondaryPrefixes: string;
  status: 'OPEN' | 'PAUSED' | 'CLOSED';
  pauseReason: string | null;
  pauseUntil: string | null;
  staffName: string;
  staffCode: string;
  staffTitle: string;
  staffAvatar: string;
  departmentName: string;
  shiftStartTime: string | null;
  currentTicketId: number | null;
  feedbackTicketId: number | null;
  lastFeedbackStatus: string | null;
  transferGuide: TransferGuideDTO | null;
  currentTicket?: TicketDTO | null;
  feedbackTicket?: TicketDTO | null;
  upcomingTickets?: TicketDTO[];
  sharedCounterNumbers?: string[];
  waitingCount?: number;
  estimatedWaitMinutes?: number;
  todayCompletedCount?: number;
  todayAvgHandleMinutes?: number;
  todayManualCallCount?: number;
  todayManualCallPercent?: number;
}

export interface PriorityPendingDTO {
  id: number;
  siteId: number;
  siteCode?: string;
  siteName?: string;
  pendingDate: string;
  sequenceNumber: number;
  pendingCode: string; // XN-0001
  citizenName: string | null;
  birthYear: string | null;
  idSource: string | null;
  status: 'PENDING' | 'APPROVED_VIP' | 'DOWNGRADED_NORMAL' | 'EXPIRED';
  issuedTicketId: number | null;
  issuedTicketNumber: string | null;
  createdAt: string;
  expiresAt: string;
}

export interface TicketDTO {
  id: number;
  siteId: number;
  siteCode?: string;
  siteName?: string;
  serviceId: number;
  serviceName?: string;
  categoryName?: string;
  estimatedMinutes?: number;
  counterMapping?: string;
  bookingId: number | null;
  bookingCode?: string | null;
  bookingTimeSlot?: string | null;
  ticketDate: string;
  sequenceNumber: number;
  ticketNumber: string;
  fullTicketCode: string;
  prefix: string;
  targetPrefix: string | null;
  citizenName: string | null;
  citizenIdNumber: string | null;
  idSource: string | null;
  status: 'WAITING' | 'CALLING' | 'SERVING' | 'COMPLETED' | 'PENDING_SKIP' | 'CANCELLED';
  priorityLevel: number; // 0=Transfer/Return, 1=Confirmed V, 2=Booking, 3=Restored, 4=Normal
  queueOrder: number;
  shownInUpcoming: boolean;
  overtakeCount: number;
  isLocked: boolean;
  targetCounterId: number | null;
  originCounterId: number | null;
  originCounterNumber?: string | null;
  isReturned: boolean;
  lastTransferAt: string | null;
  lastTransferFromCounterId: number | null;
  currentCounterId: number | null;
  currentCounterNumber?: string | null;
  recallCount: number;
  isManualCall: boolean;
  manualCallReason: string | null;
  overtakenCount: number;
  cancelReason: string | null;
  issueTime: string;
  callTime: string | null;
  startTime: string | null;
  finishTime: string | null;
  skippedAt: string | null;
  waitSeconds: number | null;
  serviceSeconds: number | null;
  waitingAhead?: number;
  estimatedWaitMinutes?: number;
}

export interface ManualCallPreviewDTO {
  query: string;
  normalizedNumber: string;
  canCall: boolean;
  actionType:
    | 'CALL_NORMAL'
    | 'CALL_OVERTAKE'
    | 'CALL_PRIVATE'
    | 'RESTORE_OR_CALL_PENDING'
    | 'BLOCKED';
  requiresReason: boolean;
  overtakePeopleCount: number;
  statusLabel: string;
  reasonHint: string;
  ticket: TicketDTO | null;
  highestIssuedForPrefix?: string | null;
}

export interface BookingDTO {
  id: number;
  bookingCode: string;
  siteId: number;
  siteCode?: string;
  siteName?: string;
  serviceId: number;
  serviceName?: string;
  prefix?: string;
  serviceDate: string;
  timeSlot: string;
  citizenName: string;
  citizenPhone: string;
  citizenIdNumber: string | null;
  status: 'BOOKED' | 'CHECKED_IN' | 'CANCELLED' | 'EXPIRED';
  qrPayload: string;
  checkedInTicketId: number | null;
  checkedInAt?: string | null;
  createdAt: string;
}

export interface FeedbackDTO {
  id: number;
  ticketId: number;
  ticketNumber?: string;
  siteId: number;
  siteCode?: string;
  siteName?: string;
  counterId: number;
  counterNumber?: string;
  staffName: string;
  rating: number; // 1..5, 0 = Không đánh giá
  reasons: string[];
  comment: string | null;
  isSuspectedProxy: boolean;
  responseMs: number | null;
  createdAt: string;
}

export interface SystemConfigDTO {
  id: number;
  startTime: string;
  endTime: string;
  lunchStart: string;
  lunchEnd: string;
  enforceWorkingHours: boolean;
  maxSkippedTimes: number; // Max_Calls (default 3)
  ticketPadding: number;
  autoCancelTime: string;
  vipDelaySteps: number;
  delayPriority: number;
  delayBooking: number;
  delayRestore: number;
  showWindow: number;
  maxOvertake: number;
  waitLockMinutes: number;
  recallGapSeconds: number;
  pendingTimeMinutes: number;
  transferUndoSeconds: number;
  allowManualCall: boolean;
  manualReasonRequired: boolean;
  manualCallAlertPercent: number;
  priorityPendingValidMin: number;
  quotaLowPercent: number;
  callMergeMode: 'sequential' | 'batch';
  proxyThresholdMs: number;
  etaRoundingMinutes: number;
  waitingAlertThreshold: number;
  bookingWindowMinutes: number;
  slotMaxQuota: number;
  dailyReportEmails: string;
}

export interface CallAnnouncementEvent {
  ticketId: number;
  siteId: number;
  siteCode: string;
  ticketNumber: string;
  fullTicketCode: string;
  counterId: number;
  counterNumber: string;
  counterName: string;
  serviceName: string;
  priorityLevel: number;
  isBooking: boolean;
  isRecall: boolean;
  recallCount: number;
  isReturn: boolean;
  originCounterNumber: string | null;
  nextTicketNumber: string | null;
  timestamp: string;
}

export interface SiteSnapshotDTO {
  site: SiteDTO;
  services: ServiceDTO[];
  counters: CounterDTO[];
  waitingTickets: TicketDTO[];
  pendingTickets: TicketDTO[];
  handledTickets: TicketDTO[]; // Completed / Cancelled / Skipped today for Staff "Đã phục vụ" tab
  priorityPendings: PriorityPendingDTO[]; // XN-xxxx waiting for Receptionist verification
  recentCalled: Array<{
    ticketId: number;
    ticketNumber: string;
    fullTicketCode: string;
    counterNumber: string;
    serviceName: string;
    status: string;
    priorityLevel: number;
    isBooking: boolean;
    callTime: string;
  }>;
  recentTransfersByCounter: Record<
    number,
    {
      ticketId: number;
      ticketNumber: string;
      toCounterNumber: string;
      transferredAt: string;
    }
  >;
  config: SystemConfigDTO;
}

export interface DashboardAnalyticsDTO {
  summary: {
    totalIssued: number;
    waiting: number;
    serving: number;
    completed: number;
    missedOrCancelled: number;
    avgWaitMinutes: number;
    avgHandleMinutes: number;
    avgRating: number;
    satisfiedPercent: number; // Levels 4-5
    totalFeedbacks: number;
    noRatingCount: number;
    noRatingPercent: number;
    negativeFeedbacks: number; // Levels 1-2
    suspectedProxyCount: number;
    manualCallCount: number;
    manualCallPercent: number;
    waitingAlertThreshold: number;
  };
  cancelReasonStats: Array<{
    reason: string;
    count: number;
  }>;
  siteComparison: Array<{
    siteId: number;
    siteCode: string;
    siteName: string;
    isOfflineMode: boolean;
    totalIssued: number;
    waiting: number;
    serving: number;
    completed: number;
    avgWaitMinutes: number;
    avgHandleMinutes: number;
    avgRating: number;
  }>;
  counterHeatmap: Array<{
    counterId: number;
    siteId: number;
    siteCode: string;
    counterNumber: string;
    counterName: string;
    staffName: string;
    staffCode: string;
    departmentName: string;
    status: 'OPEN' | 'PAUSED' | 'CLOSED';
    currentTicketNumber: string | null;
    waitingCount: number;
    avgWaitMinutes: number;
    isCongested: boolean;
  }>;
  staffPerformance: Array<{
    counterId: number;
    siteCode: string;
    counterNumber: string;
    staffName: string;
    staffCode: string;
    departmentName: string;
    totalCalled: number;
    totalCompleted: number;
    avgHandleMinutes: number;
    workingHours: number;
    efficiencyPercent: number;
    manualCallCount: number;
    manualCallPercent: number;
    isManualCallAlert: boolean;
    poorRatingsCount: number;
    avgRating: number;
  }>;
  serviceWaitStats: Array<{
    serviceName: string;
    prefix: string;
    totalIssued: number;
    avgWaitMinutes: number;
    slaMinutes: number;
  }>;
  waitDistribution: Array<{
    bucket: string;
    count: number;
    percent: number;
  }>;
  hourlyTraffic: Array<{
    hour: string;
    walkIn: number;
    booking: number;
    total: number;
  }>;
  weekdayTraffic: Array<{
    day: string;
    currentMonth: number;
    previousMonth: number;
  }>;
  recentNegativeFeedbacks: FeedbackDTO[];
  config: SystemConfigDTO;
}

export interface TimeSlotDTO {
  slot: string;
  period: 'Sáng' | 'Chiều';
  bookedCount: number;
  maxQuota: number;
  isFull: boolean;
  isImmediate?: boolean;
}

export interface AdminUserDTO {
  id: number;
  uid: string;
  email: string;
  displayName: string;
  role: 'SUPER_ADMIN' | 'SITE_ADMIN' | 'RECEPTIONIST' | 'STAFF' | 'AUDITOR';
  siteId: number | null;
  siteCode: string | null;
  siteName: string | null;
  assignedCounterId: number | null;
  assignedCounterNumber: string | null;
  departmentNote: string | null;
  isActive: boolean;
  isPendingLogin: boolean;
  createdAt: string;
}

export interface ConfigAuditLogDTO {
  id: number;
  actorEmail: string;
  actorRole: string;
  siteId: number | null;
  siteCode: string | null;
  action: string;
  targetType: string;
  targetLabel: string;
  summary: string;
  createdAt: string;
}

