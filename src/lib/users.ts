import type { AuthUser, Role } from "../env";

export interface UserRow {
  id: string;
  email: string;
  name: string | null;
  password_hash: string | null;
  role: Role;
  status: "active" | "disabled";
  last_login_at: string | null;
  created_at: string;
}

export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const MIN_PASSWORD_LENGTH = 10;

export const normalizeEmail = (email: string) => email.trim().toLowerCase();

export function getUserByEmail(db: D1Database, email: string) {
  return db.prepare("SELECT * FROM users WHERE email = ?").bind(normalizeEmail(email)).first<UserRow>();
}

export function getUserById(db: D1Database, id: string) {
  return db.prepare("SELECT * FROM users WHERE id = ?").bind(id).first<UserRow>();
}

export async function sysadminExists(db: D1Database): Promise<boolean> {
  return (await db.prepare("SELECT 1 FROM users WHERE role = 'sysadmin' LIMIT 1").first()) !== null;
}

export function toAuthUser(user: UserRow): AuthUser {
  return { id: user.id, email: user.email, name: user.name, role: user.role };
}

export function serializeUser(user: UserRow) {
  return {
    id: user.id,
    email: user.email,
    name: user.name,
    role: user.role,
    status: user.status,
    lastLoginAt: user.last_login_at,
    createdAt: user.created_at,
  };
}
