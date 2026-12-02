import type { NextFunction, Request, Response } from 'express';
import crypto from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { verifySessionToken } from '../config.ts';

export interface AuthenticatedRequest extends Request {
  authUser?: {
    id: number;
    email: string;
    name: string;
    role: string;
    sessionId: string;
  };
}

export function createAuthMiddleware(db: DatabaseSync) {
  return (req: AuthenticatedRequest, res: Response, next: NextFunction) => {
    const authHeader = req.headers.authorization;
    const cookieToken = req.cookies?.studio_session as string | undefined;
    let token: string | undefined;

    if (authHeader && authHeader.startsWith('Bearer ')) {
      token = authHeader.slice(7).trim();
    } else if (cookieToken) {
      token = cookieToken;
      // CSRF protection for cookie-authenticated state-changing requests
      if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
        const origin = req.headers.origin;
        const host = req.headers['x-forwarded-host'] || req.headers.host;
        const hasCsrfHeader = req.headers['x-requested-with'] === 'CreatorGrowthStudio';
        const originMatchesHost = origin && host && origin.includes(String(host));
        if (!hasCsrfHeader && !originMatchesHost) {
          res.status(403).json({ error: 'CSRF validation failed for cookie session.' });
          return;
        }
      }
    }

    if (!token) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }

    const payload = verifySessionToken(token);
    if (!payload) {
      res.status(401).json({ error: 'Invalid or expired session token.' });
      return;
    }

    const tokenHash = crypto.createHash('sha256').update(token).digest('hex');
    const session = db.prepare(`
      SELECT s.id, u.id AS user_id, u.email, u.name, u.role
      FROM user_sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.id = ? AND s.token_hash = ? AND s.revoked_at IS NULL AND datetime(s.expires_at) > datetime('now')
    `).get(payload.sessionId, tokenHash) as any;

    if (!session) {
      res.status(401).json({ error: 'Session revoked or expired.' });
      return;
    }

    req.authUser = {
      id: session.user_id,
      email: session.email,
      name: session.name,
      role: session.role,
      sessionId: session.id,
    };
    next();
  };
}
