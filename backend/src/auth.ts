import type { NextFunction, Request, RequestHandler, Response } from "express";
import { CognitoJwtVerifier } from "aws-jwt-verify";

function makeVerifier(userPoolId: string, clientId: string) {
  return CognitoJwtVerifier.create({ userPoolId, clientId, tokenUse: "id" });
}

let verifier: ReturnType<typeof makeVerifier> | undefined;

export function getVerifier() {
  const userPoolId = process.env.COGNITO_USER_POOL_ID;
  const clientId = process.env.COGNITO_CLIENT_ID;
  if (!userPoolId || !clientId) return null;
  verifier ??= makeVerifier(userPoolId, clientId);
  return verifier;
}

/**
 * Only the gallery owner may call these routes. Being signed in isn't enough: the ID token
 * must also carry the Cognito "owner" group. (The user pool has self sign-up turned off as
 * well, so this is a second lock on the same door.)
 */
export const requireOwner: RequestHandler = async (req: Request, res: Response, next: NextFunction) => {
  const v = getVerifier();
  if (!v) {
    res.status(503).json({ error: "Authentication is not configured on the server" });
    return;
  }
  const header = req.headers.authorization ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7) : "";
  if (!token) {
    res.status(401).json({ error: "Sign in to do this" });
    return;
  }
  try {
    const payload = (await v.verify(token)) as unknown as Record<string, unknown>;
    const groups = Array.isArray(payload["cognito:groups"]) ? (payload["cognito:groups"] as string[]) : [];
    if (!groups.includes("owner")) {
      res.status(403).json({ error: "Only the gallery owner can do this" });
      return;
    }
    next();
  } catch {
    res.status(401).json({ error: "Your session has expired. Sign in again." });
  }
};
