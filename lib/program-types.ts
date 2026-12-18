/**
 * Client-safe domain types for programs and sessions.
 * Keeps client components free of server-only `@/db/schema` imports.
 */

export interface ProgramSession {
  id: string;
  programId: string;
  name: string;
  startDate: Date;
  endDate: Date;
  capacity: number;
  enrolledCount: number;
  isActive: boolean;
  schedule: unknown;
  createdAt: Date;
  updatedAt: Date;
  spotsRemaining?: number;
  isBooked?: boolean;
}
