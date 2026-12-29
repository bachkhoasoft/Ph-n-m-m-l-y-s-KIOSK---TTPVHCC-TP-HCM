/**
 * Appendix v2.1.1 Section 3.3: 5-Tier Queue Insertion Engine & 3 Protection Rules
 *
 * Classes:
 *   0 = Transfer / Return (private counter queue, delay 0, exempt from protection rules)
 *   1 = Confirmed Priority V-xxxx (minAhead = delayPriority, default 1)
 *   2 = Checked-in Online Booking (minAhead = delayBooking, default 2)
 *   3 = Restored from Pending Skip (minAhead = delayRestore, default 3, or tail)
 *   4 = Standard Walk-in (tail FIFO)
 *
 * 3 Protection Rules:
 *   1. Never insert ahead of position #1 (index 0).
 *   2. Higher class (smaller number) stands ahead of lower class; same class is FIFO.
 *   3. Tickets previously shown in "Sắp gọi" (top `showWindow`) can be overtaken at most
 *      `maxOvertake` (3) times; tickets waiting >= `waitLockMinutes` (45m) are also locked.
 *      Nobody may be inserted ahead of any locked ticket.
 */

export interface QueueNode {
  id: number;
  priorityLevel: number;
  queueOrder: number;
  shownInUpcoming: boolean;
  overtakeCount: number;
  isLocked: boolean;
  issueTime: Date;
}

export interface QueuePolicy {
  delayPriority: number;
  delayBooking: number;
  delayRestore: number;
  showWindow: number;
  maxOvertake: number;
  waitLockMinutes: number;
}

export function isTicketEffectivelyLocked(
  ticket: Pick<QueueNode, 'isLocked' | 'overtakeCount' | 'shownInUpcoming' | 'issueTime'>,
  policy: Pick<QueuePolicy, 'maxOvertake' | 'waitLockMinutes'>,
  nowMs = Date.now(),
): boolean {
  if (ticket.isLocked) return true;
  if (ticket.shownInUpcoming && ticket.overtakeCount >= policy.maxOvertake) return true;
  const waitedMin = (nowMs - ticket.issueTime.getTime()) / 60000;
  return waitedMin >= policy.waitLockMinutes;
}

export interface InsertionResult {
  newQueueOrder: number;
  /** Re-indexed queueOrder for every existing item so ordering stays clean and gap-free */
  reindexedExisting: Array<{
    id: number;
    queueOrder: number;
    overtakeCount: number;
    isLocked: boolean;
    shownInUpcoming: boolean;
  }>;
  insertIndex: number;
  overtakenIds: number[];
}

export function computeProtectedInsertion(
  existingOrdered: QueueNode[],
  incomingClass: number,
  policy: QueuePolicy,
  forceTail = false,
  nowMs = Date.now(),
): InsertionResult {
  const n = existingOrdered.length;

  // Ensure top `showWindow` items are marked shownInUpcoming before computing overtakes
  const working = existingOrdered.map((item, idx) => {
    const shown = item.shownInUpcoming || idx < policy.showWindow;
    const locked = isTicketEffectivelyLocked({ ...item, shownInUpcoming: shown }, policy, nowMs);
    return {
      ...item,
      shownInUpcoming: shown,
      isLocked: locked,
    };
  });

  if (n === 0 || forceTail || incomingClass >= 4) {
    return {
      newQueueOrder: (n + 1) * 100,
      reindexedExisting: working.map((w, idx) => ({
        id: w.id,
        queueOrder: (idx + 1) * 100,
        overtakeCount: w.overtakeCount,
        isLocked: w.isLocked,
        shownInUpcoming: w.shownInUpcoming,
      })),
      insertIndex: n,
      overtakenIds: [],
    };
  }

  const minAhead =
    incomingClass === 1
      ? policy.delayPriority
      : incomingClass === 2
      ? policy.delayBooking
      : policy.delayRestore;

  // Rule 1: Never ahead of position #1 (index 0)
  let pos = Math.min(n, Math.max(1, minAhead));

  // Rule 3: Never ahead of any locked ticket
  let lastLockedIdx = -1;
  for (let i = 0; i < n; i++) {
    if (working[i].isLocked) {
      lastLockedIdx = i;
    }
  }
  if (lastLockedIdx >= 0) {
    pos = Math.max(pos, lastLockedIdx + 1);
  }

  // Rule 2: Higher class (<= incomingClass) stays ahead; same class is FIFO
  while (pos < n && working[pos].priorityLevel <= incomingClass) {
    pos++;
  }
  // Also ensure we are strictly after any higher-or-equal class item that appeared before pos
  // (already guaranteed if existing list obeys rule 2, but scan safely)
  for (let i = pos; i < n; i++) {
    if (working[i].priorityLevel <= incomingClass) {
      pos = i + 1;
    }
  }

  const overtakenIds: number[] = [];
  const updatedExisting = working.map((w, idx) => {
    const newIdx = idx < pos ? idx : idx + 1;
    let nextOvertake = w.overtakeCount;
    let nextLocked = w.isLocked;
    // Only count overtakes for tickets that have already been shown in "Sắp gọi" (Appendix 3.3 refinement)
    if (idx >= pos && w.shownInUpcoming) {
      nextOvertake += 1;
      overtakenIds.push(w.id);
      if (nextOvertake >= policy.maxOvertake) {
        nextLocked = true;
      }
    }
    return {
      id: w.id,
      queueOrder: (newIdx + 1) * 100,
      overtakeCount: nextOvertake,
      isLocked: nextLocked,
      shownInUpcoming: w.shownInUpcoming || newIdx < policy.showWindow,
    };
  });

  return {
    newQueueOrder: (pos + 1) * 100,
    reindexedExisting: updatedExisting,
    insertIndex: pos,
    overtakenIds,
  };
}

/**
 * Shared ETA formula across Kiosk, Lobby TV, and Counter Display (Appendix Section 4.3):
 * ETA = waitingCount * SLA / openCountersCount, rounded up to multiples of `rounding` (default 5 min)
 */
export function computeRoundedEtaMinutes(
  waitingCount: number,
  slaMinutes: number,
  openCountersCount: number,
  rounding = 5,
): number {
  if (waitingCount <= 0) return 0;
  const divisor = Math.max(1, openCountersCount);
  const raw = (waitingCount * slaMinutes) / divisor;
  const step = Math.max(1, rounding);
  return Math.max(step, Math.ceil(raw / step) * step);
}
