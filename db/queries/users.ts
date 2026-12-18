import 'server-only';

import { db, type DbTransaction } from '@/db/index';
import { regularUser } from '@/db/schema';
import { eq, sql } from 'drizzle-orm';

/**
 * Get a regular user by email address (case-insensitive)
 */
export async function getRegularUserByEmail(email: string) {
  const normalized = email.trim().toLowerCase();
  const users = await db
    .select()
    .from(regularUser)
    .where(sql`lower(${regularUser.email}) = ${normalized}`)
    .limit(1);

  return users[0] || null;
}

/**
 * Create a new regular user
 */
export async function createRegularUser(data: {
  firstName: string;
  lastName: string;
  email: string;
  phoneNumber: string;
}) {
  const result = await db
    .insert(regularUser)
    .values({ ...data, email: data.email.trim().toLowerCase() })
    .returning();

  return result[0];
}

/**
 * Get or create a regular user by email (case-insensitive)
 * Returns existing user if found, creates new one if not
 */
export async function getOrCreateRegularUser(
  data: {
    firstName: string;
    lastName: string;
    email: string;
    phoneNumber: string;
  },
  tx?: DbTransaction,
) {
  const client = tx ?? db;
  const normalizedEmail = data.email.trim().toLowerCase();

  const existingBefore = await client
    .select()
    .from(regularUser)
    .where(sql`lower(${regularUser.email}) = ${normalizedEmail}`)
    .limit(1);

  if (existingBefore[0]) {
    return existingBefore[0];
  }

  const inserted = await client
    .insert(regularUser)
    .values({ ...data, email: normalizedEmail })
    .onConflictDoNothing({ target: regularUser.email })
    .returning();

  if (inserted[0]) {
    return inserted[0];
  }

  const existing = await client
    .select()
    .from(regularUser)
    .where(sql`lower(${regularUser.email}) = ${normalizedEmail}`)
    .limit(1);

  if (!existing[0]) {
    throw new Error(`Failed to get or create user for ${normalizedEmail}`);
  }
  return existing[0];
}

/**
 * Get regular user by ID
 */
export async function getRegularUserById(id: string) {
  const users = await db
    .select()
    .from(regularUser)
    .where(eq(regularUser.id, id))
    .limit(1);

  return users[0] || null;
}

/**
 * Update regular user's Stripe customer ID
 */
export async function updateRegularUserStripeCustomerId(
  userId: string,
  stripeCustomerId: string
) {
  const result = await db
    .update(regularUser)
    .set({ updatedAt: new Date() })
    .where(eq(regularUser.id, userId))
    .returning();

  return result[0];
}

