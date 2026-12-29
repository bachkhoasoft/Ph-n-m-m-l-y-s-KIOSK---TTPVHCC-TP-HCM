import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { adminAuth } from '../lib/firebase-admin.ts';
import {
  ForbiddenError,
  resolveAuthenticatedUser,
  type ActorContext,
} from '../db/admin-config-service.ts';
import { hasPermission, type ConfigPermission } from '../lib/rbac.ts';

export interface AuthRequest extends Request {
  user?: DecodedIdToken;
  actor?: ActorContext;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Vui lòng đăng nhập tài khoản cán bộ/quản trị.' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Phiên đăng nhập không hợp lệ.' });
    return;
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.user = decoded;
    req.actor = await resolveAuthenticatedUser(
      decoded.uid,
      decoded.email ?? '',
      decoded.name as string | undefined,
    );
    next();
    return;
  } catch (error) {
    if (error instanceof ForbiddenError) {
      res.status(403).json({ error: error.message });
      return;
    }
    console.error('Error verifying Firebase ID token:', error);
    res.status(401).json({ error: 'Mã xác thực hết hạn hoặc không hợp lệ.' });
    return;
  }
};

export const requirePermission = (permission: ConfigPermission) => {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.actor) {
      res.status(401).json({ error: 'Vui lòng đăng nhập để thực hiện thao tác này.' });
      return;
    }
    if (!hasPermission(req.actor.role, permission)) {
      res.status(403).json({
        error: `Vai trò "${req.actor.role}" không được phép thực hiện thao tác này (${permission}).`,
      });
      return;
    }
    next();
  };
};

export const optionalAuth = async (
  req: AuthRequest,
  _res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice('Bearer '.length).trim();
    if (token) {
      try {
        const decoded = await adminAuth.verifyIdToken(token);
        req.user = decoded;
        req.actor = await resolveAuthenticatedUser(
          decoded.uid,
          decoded.email ?? '',
          decoded.name as string | undefined,
        );
      } catch {
        // Ignore invalid optional token
      }
    }
  }
  next();
};
