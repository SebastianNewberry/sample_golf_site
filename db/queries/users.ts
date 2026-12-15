import 'server-only';

import { db, type DbTransaction } from '@/db/index';
import { regularUser } from '@/db/schema';
import { eq } from 'drizzle-orm';

/**
 * Get a regular user by email address
 */
export async function getRegularUserByEmail(email: string) {
  const users = await db
    .select()
    .from(regularUser)
    .where(eq(regularUser.email, email))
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
    .values(data)
    .returning();

  return result[0];
}

/**
 * Get or create a regular user by email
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
  const inserted = await client
    .insert(regularUser)
    .values(data)
    .onConflictDoNothing({ target: regularUser.email })
    .returning();

  if (inserted[0]) {
    return inserted[0];
  }

  const existing = await client
    .select()
    .from(regularUser)
    .where(eq(regularUser.email, data.email))
    .limit(1);

  if (!existing[0]) {
    throw new Error(`Failed to get or create user for ${data.email}`);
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

