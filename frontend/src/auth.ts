import {
  AuthenticationDetails,
  CognitoUser,
  CognitoUserPool,
  type CognitoUserSession,
} from "amazon-cognito-identity-js";

const userPoolId = import.meta.env.VITE_COGNITO_USER_POOL_ID as string | undefined;
const clientId = import.meta.env.VITE_COGNITO_CLIENT_ID as string | undefined;

export const authConfigured = Boolean(userPoolId && clientId);

export interface Owner {
  email: string;
}

let pool: CognitoUserPool | undefined;
function getPool(): CognitoUserPool {
  if (!userPoolId || !clientId) throw new Error("Sign-in isn’t set up in this build.");
  pool ??= new CognitoUserPool({ UserPoolId: userPoolId, ClientId: clientId });
  return pool;
}

function ownerFrom(session: CognitoUserSession): Owner | null {
  const p = session.getIdToken().decodePayload();
  const groups = Array.isArray(p["cognito:groups"]) ? (p["cognito:groups"] as string[]) : [];
  // The server checks this again on every request. This only decides what the page shows.
  return groups.includes("owner") ? { email: String(p.email ?? "") } : null;
}

function getSession(): Promise<CognitoUserSession | null> {
  return new Promise((resolve) => {
    if (!authConfigured) return resolve(null);
    const current = getPool().getCurrentUser();
    if (!current) return resolve(null);
    current.getSession((err: Error | null, session: CognitoUserSession | null) => {
      resolve(err || !session || !session.isValid() ? null : session);
    });
  });
}

export async function getOwner(): Promise<Owner | null> {
  const session = await getSession();
  return session ? ownerFrom(session) : null;
}

export async function getIdToken(): Promise<string | null> {
  const session = await getSession();
  return session ? session.getIdToken().getJwtToken() : null;
}

export type SignInResult = { status: "signed-in"; owner: Owner | null } | { status: "new-password-needed" };

// Held between the first sign-in and choosing a permanent password.
let challengeUser: CognitoUser | undefined;

export function signIn(email: string, password: string): Promise<SignInResult> {
  return new Promise((resolve, reject) => {
    const user = new CognitoUser({ Username: email, Pool: getPool() });
    user.authenticateUser(new AuthenticationDetails({ Username: email, Password: password }), {
      onSuccess: (session) => resolve({ status: "signed-in", owner: ownerFrom(session) }),
      onFailure: reject,
      newPasswordRequired: () => {
        challengeUser = user;
        resolve({ status: "new-password-needed" });
      },
    });
  });
}

/** The emailed temporary password must be replaced on first sign-in. */
export function setNewPassword(newPassword: string): Promise<Owner | null> {
  return new Promise((resolve, reject) => {
    if (!challengeUser) return reject(new Error("Start again from the sign-in step."));
    challengeUser.completeNewPasswordChallenge(
      newPassword,
      {},
      {
        onSuccess: (session) => {
          challengeUser = undefined;
          resolve(ownerFrom(session));
        },
        onFailure: reject,
      },
    );
  });
}

export function signOut(): void {
  challengeUser = undefined;
  if (authConfigured) getPool().getCurrentUser()?.signOut();
}
