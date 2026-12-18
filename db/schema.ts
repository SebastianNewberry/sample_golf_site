import {
  pgTable,
  text,
  timestamp,
  boolean,
  integer,
  uuid,
  index,
  uniqueIndex,
  json,
} from "drizzle-orm/pg-core";
import { decimal } from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const regularUser = pgTable(
  "regular_user",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    email: text("email").notNull().unique(),
    phoneNumber: text("phone_number").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [index("user_email_idx").on(table.email)],
);

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").default(false).notNull(),
  image: text("image"),
  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at")
    .defaultNow()
    .$onUpdate(() => /* @__PURE__ */ new Date())
    .notNull(),
});

export const session = pgTable(
  "session",
  {
    id: text("id").primaryKey(),
    expiresAt: timestamp("expires_at").notNull(),
    token: text("token").notNull().unique(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
    ipAddress: text("ip_address"),
    userAgent: text("user_agent"),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
  },
  (table) => [index("session_userId_idx").on(table.userId)],
);

export const account = pgTable(
  "account",
  {
    id: text("id").primaryKey(),
    accountId: text("account_id").notNull(),
    providerId: text("provider_id").notNull(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token"),
    refreshToken: text("refresh_token"),
    idToken: text("id_token"),
    accessTokenExpiresAt: timestamp("access_token_expires_at"),
    refreshTokenExpiresAt: timestamp("refresh_token_expires_at"),
    scope: text("scope"),
    password: text("password"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [index("account_userId_idx").on(table.userId)],
);

export const verification = pgTable(
  "verification",
  {
    id: text("id").primaryKey(),
    identifier: text("identifier").notNull(),
    value: text("value").notNull(),
    expiresAt: timestamp("expires_at").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [index("verification_identifier_idx").on(table.identifier)],
);

export const regularUserRelations = relations(regularUser, ({ many }) => ({
  adultRegistrations: many(adultRegistration),
  juniorRegistrations: many(juniorRegistration),
}));

export const sessionRelations = relations(session, ({ one }) => ({
  user: one(user, {
    fields: [session.userId],
    references: [user.id],
  }),
}));

export const accountRelations = relations(account, ({ one }) => ({
  user: one(user, {
    fields: [account.userId],
    references: [user.id],
  }),
}));

export const userRelations = relations(user, ({ many }) => ({
  sessions: many(session),
  accounts: many(account),
  googleCalendarIntegration: many(googleCalendarIntegration),
}));

// Google Calendar Integration
export const googleCalendarIntegration = pgTable(
  "google_calendar_integration",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    accessToken: text("access_token").notNull(),
    refreshToken: text("refresh_token"),
    calendarId: text("calendar_id").notNull(), // Primary calendar ID to sync with
    isActive: boolean("is_active").default(true).notNull(),
    syncToken: text("sync_token"),
    watchChannelId: text("watch_channel_id"),
    watchResourceId: text("watch_resource_id"),
    watchChannelToken: text("watch_channel_token"),
    watchExpiration: timestamp("watch_expiration"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    index("google_calendar_integration_user_id_idx").on(table.userId),
  ],
);

export const googleCalendarIntegrationRelations = relations(
  googleCalendarIntegration,
  ({ one }) => ({
    user: one(user, {
      fields: [googleCalendarIntegration.userId],
      references: [user.id],
    }),
  }),
);

// Golf Programs
export const program = pgTable("program", {
  id: uuid("id").defaultRandom().primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull(),
  type: text("type").notNull(), // 'adult' or 'junior'
  price: decimal("price", { precision: 10, scale: 2 }).notNull(),
  duration: text("duration").notNull(), // e.g., 'Five 1-hour range sessions'
  imageUrl: text("image_url"),
  features: text("features").array(), // array of feature strings
  isActive: boolean("is_active").default(true).notNull(),
  // Boolean fields for equipment and fees
  equipmentIncluded: boolean("equipment_included").default(false).notNull(),
  practiceBallsIncluded: boolean("practice_balls_included")
    .default(false)
    .notNull(),
  greenFeesIncluded: boolean("green_fees_included").default(false).notNull(),
  /**
   * JSON string containing structured program details.
   * Format: Array of { type: string, descriptions: string[] }
   * Example: [{"type":"all-inclusive","descriptions":["Practice balls included","Equipment provided"]}]
   * See lib/program-details.ts for available detail types and their icons.
   */
  details: text("details"), // JSON string of structured details

  // Scheduling Type: 'session' (Group Classes), 'appointment' (Private Lessons), or 'series' (Series)
  schedulingType: text("scheduling_type").notNull().default("session"),

  // For series programs: max enrollment per individual time slot
  seriesCapacityPerSlot: integer("series_capacity_per_slot"),

  // Dynamic pricing packages with validation rules (for Private Instruction, Series, etc.)
  pricingOptions: json("pricing_options"),

  createdAt: timestamp("created_at").defaultNow().notNull(),
  updatedAt: timestamp("updated_at")
    .defaultNow()
    .$onUpdate(() => /* @__PURE__ */ new Date())
    .notNull(),
});

// Instructor Availability (JSON-based schedule like programSession)
// One row per type (adult/junior) with a schedule JSON
export const instructorAvailability = pgTable(
  "instructor_availability",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    type: text("type").notNull().default("adult"), // 'adult' or 'junior'

    // Schedule (JSON) - Array<{ date: string, startTime: string, endTime: string, googleEventId?: string }>
    schedule: json("schedule"),

    // Google Calendar integration
    googleCalendarId: text("google_calendar_id"),
    syncWithGoogleCalendar: boolean("sync_with_google_calendar")
      .default(true)
      .notNull(),

    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [index("instructor_availability_type_idx").on(table.type)],
);

export const programSession = pgTable(
  "program_session",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    programId: uuid("program_id")
      .notNull()
      .references(() => program.id, { onDelete: "cascade" }),
    name: text("name").notNull(), // e.g., "Session 1: April 2025"
    startDate: timestamp("start_date").notNull(),
    endDate: timestamp("end_date").notNull(),
    capacity: integer("capacity").notNull(),
    enrolledCount: integer("enrolled_count").default(0).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    uniqueIdentifier: text("unique_identifier").notNull().default("TEMP_ID"),

    // Google Calendar integration
    googleCalendarEventId: text("google_calendar_event_id"), // Google Calendar event ID
    googleCalendarId: text("google_calendar_id"), // Google Calendar ID
    syncWithGoogleCalendar: boolean("sync_with_google_calendar")
      .default(false)
      .notNull(),

    // Detailed Schedule (JSON)
    schedule: json("schedule"), // Stores Array<{ date: string, startTime: string, endTime: string }>

    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [index("program_session_program_id_idx").on(table.programId)],
);

// Adult Program Registration
export const adultRegistration = pgTable(
  "adult_registration",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => regularUser.id, { onDelete: "cascade" }),
    programId: uuid("program_id").references(() => program.id, {
      onDelete: "cascade",
    }),
    programSessionId: uuid("program_session_id").references(
      () => programSession.id,
      { onDelete: "set null" },
    ),
    bookingId: uuid("booking_id").references(() => booking.id, {
      onDelete: "cascade",
    }),

    // Form Data Snapshot
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    email: text("email").notNull(),
    phoneNumber: text("phone_number").notNull(),

    // Additional contact info (consistent with Junior)
    phoneType: text("phone_type"), // 'mobile', 'home', 'work'
    preferredContactMethod: text("preferred_contact_method"), // 'text', 'email'

    // Golf specific
    hasOwnClubs: boolean("has_own_clubs").default(false),

    additionalComments: text("additional_comments"), // Optional additional comments from user

    // Payment fields
    stripePaymentIntentId: text("stripe_payment_intent_id"), // Stripe payment intent ID
    stripeCustomerId: text("stripe_customer_id"), // Stripe customer ID
    paymentStatus: text("payment_status").notNull().default("pending"), // 'pending', 'paid', 'failed', 'cancelled'
    paymentAmount: decimal("payment_amount", { precision: 10, scale: 2 }), // Amount paid
    paidAt: timestamp("paid_at"), // When payment was completed
    refundedAt: timestamp("refunded_at"), // When refund was processed
    refundAmount: decimal("refund_amount", { precision: 10, scale: 2 }), // Amount refunded

    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    index("adult_registration_user_id_idx").on(table.userId),
    index("adult_registration_program_id_idx").on(table.programId),
    index("adult_registration_payment_intent_idx").on(
      table.stripePaymentIntentId,
    ),
    index("adult_registration_booking_id_idx").on(table.bookingId),
  ],
);

// Junior Program Registration Form Data
export const juniorRegistration = pgTable(
  "junior_registration",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    userId: uuid("user_id")
      .notNull()
      .references(() => regularUser.id, { onDelete: "cascade" }),

    bookingId: uuid("booking_id").references(() => booking.id, {
      onDelete: "cascade",
    }),

    // Parent/Guardian Contact Information (Snapshot)
    primaryContactFirstName: text("primary_contact_first_name").notNull(),
    primaryContactLastName: text("primary_contact_last_name").notNull(),
    primaryContactEmail: text("primary_contact_email").notNull(),
    primaryContactPhone: text("primary_contact_phone").notNull(),

    // Contact preferences
    phoneType: text("phone_type").notNull(), // 'mobile', 'home', 'work'
    preferredContactMethod: text("preferred_contact_method").notNull(), // 'text', 'email'

    // Child Information
    childFirstName: text("child_first_name").notNull(),
    childLastName: text("child_last_name").notNull(),
    childAge: integer("child_age").notNull(),
    childExperienceLevel: text("child_experience_level").notNull(), // e.g., "1 - No Experience"
    hasOwnClubs: boolean("has_own_clubs").notNull().default(false),
    friendsToGroupWith: text("friends_to_group_with"), // Optional - comma separated names
    additionalComments: text("additional_comments"), // Optional additional comments from parent

    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    index("junior_registration_user_id_idx").on(table.userId),
    index("junior_registration_booking_id_idx").on(table.bookingId),
  ],
);

// Link junior registrations to specific programs
export const juniorProgramRegistration = pgTable(
  "junior_program_registration",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    juniorRegistrationId: uuid("junior_registration_id")
      .notNull()
      .references(() => juniorRegistration.id, { onDelete: "cascade" }),
    programId: uuid("program_id")
      .notNull()
      .references(() => program.id, { onDelete: "cascade" }),
    programSessionId: uuid("program_session_id").references(
      () => programSession.id,
      { onDelete: "set null" },
    ),

    // Payment fields
    // Unique constraint prevents duplicate webhook processing
    stripePaymentIntentId: text("stripe_payment_intent_id"), // Stripe payment intent ID
    stripeCustomerId: text("stripe_customer_id"), // Stripe customer ID
    paymentStatus: text("payment_status").notNull().default("pending"), // 'pending', 'paid', 'failed', 'cancelled'
    paymentAmount: decimal("payment_amount", { precision: 10, scale: 2 }), // Amount paid
    paidAt: timestamp("paid_at"), // When payment was completed
    refundedAt: timestamp("refunded_at"), // When refund was processed
    refundAmount: decimal("refund_amount", { precision: 10, scale: 2 }), // Amount refunded

    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    index("junior_program_registration_junior_reg_id_idx").on(
      table.juniorRegistrationId,
    ),
    index("junior_program_registration_program_id_idx").on(table.programId),
    index("junior_program_registration_payment_intent_idx").on(
      table.stripePaymentIntentId,
    ),
  ],
);

// Relations
import { relations } from "drizzle-orm";

export const programRelations = relations(program, ({ many }) => ({
  sessions: many(programSession),
  adultRegistrations: many(adultRegistration),
}));

export const programSessionRelations = relations(
  programSession,
  ({ one, many }) => ({
    program: one(program, {
      fields: [programSession.programId],
      references: [program.id],
    }),
    adultRegistrations: many(adultRegistration),
    juniorProgramRegistrations: many(juniorProgramRegistration),
    seriesSlotEnrollments: many(seriesSlotEnrollment),
  }),
);

export const adultRegistrationRelations = relations(
  adultRegistration,
  ({ one }) => ({
    user: one(regularUser, {
      fields: [adultRegistration.userId],
      references: [regularUser.id],
    }),
    program: one(program, {
      fields: [adultRegistration.programId],
      references: [program.id],
    }),
    programSession: one(programSession, {
      fields: [adultRegistration.programSessionId],
      references: [programSession.id],
    }),
    booking: one(booking, {
      fields: [adultRegistration.bookingId],
      references: [booking.id],
    }),
  }),
);

export const juniorRegistrationRelations = relations(
  juniorRegistration,
  ({ one, many }) => ({
    user: one(regularUser, {
      fields: [juniorRegistration.userId],
      references: [regularUser.id],
    }),
    programRegistrations: many(juniorProgramRegistration),
    booking: one(booking, {
      fields: [juniorRegistration.bookingId],
      references: [booking.id],
    }),
  }),
);

export const juniorProgramRegistrationRelations = relations(
  juniorProgramRegistration,
  ({ one, many }) => ({
    juniorRegistration: one(juniorRegistration, {
      fields: [juniorProgramRegistration.juniorRegistrationId],
      references: [juniorRegistration.id],
    }),
    program: one(program, {
      fields: [juniorProgramRegistration.programId],
      references: [program.id],
    }),
    programSession: one(programSession, {
      fields: [juniorProgramRegistration.programSessionId],
      references: [programSession.id],
    }),
    seriesSlotEnrollments: many(seriesSlotEnrollment),
  }),
);

// ============================================
// SERIES SLOT ENROLLMENT
// ============================================

/**
 * Tracks per-slot enrollment for Series programs.
 * Each row represents one customer's booking for one specific slot
 * within a Series session's schedule.
 */
export const seriesSlotEnrollment = pgTable(
  "series_slot_enrollment",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    programSessionId: uuid("program_session_id")
      .notNull()
      .references(() => programSession.id, { onDelete: "cascade" }),
    // Slot identity from the session's schedule JSON
    slotDate: text("slot_date").notNull(), // "YYYY-MM-DD"
    slotStartTime: text("slot_start_time").notNull(), // "HH:MM"
    slotEndTime: text("slot_end_time").notNull(), // "HH:MM"
    // Link to the registration (one of these will be set)
    adultRegistrationId: uuid("adult_registration_id").references(
      () => adultRegistration.id,
      { onDelete: "cascade" },
    ),
    juniorProgramRegistrationId: uuid(
      "junior_program_registration_id",
    ).references(() => juniorProgramRegistration.id, { onDelete: "cascade" }),
    status: text("status").notNull().default("confirmed"), // 'confirmed', 'cancelled'
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("series_slot_enrollment_session_idx").on(table.programSessionId),
    index("series_slot_enrollment_slot_idx").on(
      table.programSessionId,
      table.slotDate,
      table.slotStartTime,
    ),
  ],
);

export const seriesSlotEnrollmentRelations = relations(
  seriesSlotEnrollment,
  ({ one }) => ({
    programSession: one(programSession, {
      fields: [seriesSlotEnrollment.programSessionId],
      references: [programSession.id],
    }),
    adultRegistration: one(adultRegistration, {
      fields: [seriesSlotEnrollment.adultRegistrationId],
      references: [adultRegistration.id],
    }),
    juniorProgramRegistration: one(juniorProgramRegistration, {
      fields: [seriesSlotEnrollment.juniorProgramRegistrationId],
      references: [juniorProgramRegistration.id],
    }),
  }),
);

// ============================================
// CART SYSTEM
// ============================================

/**
 * Cart - stores cart metadata
 * Uses a session-based approach with a unique cart ID stored in cookies
 * No authentication required - guests can have carts
 */
export const cart = pgTable(
  "cart",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    // Optional user ID if they're logged in (for future use)
    userId: uuid("user_id").references(() => regularUser.id, {
      onDelete: "set null",
    }),
    // Session identifier for guest carts
    sessionId: text("session_id").notNull(),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("cart_session_id_idx").on(table.sessionId),
    index("cart_user_id_idx").on(table.userId),
  ],
);

/**
 * Cart Item - individual programs added to cart
 * Stores minimal info - form data is collected at checkout
 */
export const cartItem = pgTable(
  "cart_item",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    cartId: uuid("cart_id")
      .notNull()
      .references(() => cart.id, { onDelete: "cascade" }),
    programId: uuid("program_id")
      .notNull()
      .references(() => program.id, { onDelete: "cascade" }),
    programSessionId: uuid("program_session_id").references(
      () => programSession.id,
      { onDelete: "set null" },
    ),
    // Type of registration - determines which form to show at checkout
    registrationType: text("registration_type").notNull(), // 'adult' or 'junior'
    // Quantity (usually 1 for programs, but could support multiples)
    quantity: integer("quantity").notNull().default(1),
    // Price at time of adding to cart (in case price changes)
    priceAtAdd: decimal("price_at_add", { precision: 10, scale: 2 }).notNull(),
    // Optional metadata (e.g., for private instruction slot details)
    metadata: text("metadata"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    index("cart_item_cart_id_idx").on(table.cartId),
    index("cart_item_program_id_idx").on(table.programId),
  ],
);

// Checkout Session - stores form data temporarily until payment completes
export const checkoutSession = pgTable(
  "checkout_session",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    checkoutId: text("checkout_id").notNull().unique(), // UUID used to identify checkout
    cartId: uuid("cart_id").references(() => cart.id, { onDelete: "set null" }),
    stripePaymentIntentId: text("stripe_payment_intent_id"),
    // Store form data as JSON
    formData: text("form_data").notNull(), // JSON string of all form data
    subtotalAmount: decimal("subtotal_amount", { precision: 10, scale: 2 })
      .default("0")
      .notNull(),
    discountAmount: decimal("discount_amount", { precision: 10, scale: 2 })
      .default("0")
      .notNull(),
    totalAmount: decimal("total_amount", { precision: 10, scale: 2 }).notNull(),
    taxAmount: decimal("tax_amount", { precision: 10, scale: 2 })
      .default("0")
      .notNull(),
    taxInclusive: boolean("tax_inclusive").default(true).notNull(),
    promoCodeId: uuid("promo_code_id").references(() => promoCode.id, {
      onDelete: "set null",
    }),
    giftCardId: uuid("gift_card_id").references(() => giftCard.id, {
      onDelete: "set null",
    }),
    customerEmail: text("customer_email"),
    customerName: text("customer_name"),
    status: text("status").notNull().default("pending"), // 'pending', 'processing', 'completed', 'refunded_conflict', 'failed', 'expired'
    failureReason: text("failure_reason"),
    completedAt: timestamp("completed_at"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("checkout_session_checkout_id_idx").on(table.checkoutId),
    index("checkout_session_payment_intent_idx").on(
      table.stripePaymentIntentId,
    ),
    index("checkout_session_customer_email_idx").on(table.customerEmail),
    index("checkout_session_promo_code_id_idx").on(table.promoCodeId),
    index("checkout_session_gift_card_id_idx").on(table.giftCardId),
    index("checkout_session_status_completed_at_idx").on(
      table.status,
      table.completedAt,
    ),
  ],
);

// Cart Relations
export const cartRelations = relations(cart, ({ one, many }) => ({
  user: one(regularUser, {
    fields: [cart.userId],
    references: [regularUser.id],
  }),
  items: many(cartItem),
  checkoutSessions: many(checkoutSession),
}));

export const checkoutSessionRelations = relations(
  checkoutSession,
  ({ one, many }) => ({
    cart: one(cart, {
      fields: [checkoutSession.cartId],
      references: [cart.id],
    }),
    promoCode: one(promoCode, {
      fields: [checkoutSession.promoCodeId],
      references: [promoCode.id],
    }),
    giftCard: one(giftCard, {
      fields: [checkoutSession.giftCardId],
      references: [giftCard.id],
    }),
    promoRedemptions: many(promoCodeRedemption),
    giftCardTransactions: many(giftCardTransaction),
  }),
);

export const cartItemRelations = relations(cartItem, ({ one }) => ({
  cart: one(cart, {
    fields: [cartItem.cartId],
    references: [cart.id],
  }),
  program: one(program, {
    fields: [cartItem.programId],
    references: [program.id],
  }),
  programSession: one(programSession, {
    fields: [cartItem.programSessionId],
    references: [programSession.id],
  }),
}));

// ============================================
// GIFT CARD SYSTEM
// ============================================

/**
 * Gift Card - stores purchased gift cards with balance tracking
 * Cards are created as 'pending' and activated via webhook after payment succeeds
 */
export const giftCard = pgTable(
  "gift_card",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: text("code").notNull().unique(), // 12-char alphanumeric (A-Z excl O/I, 2-9 excl 0/1)
    initialAmount: decimal("initial_amount", {
      precision: 10,
      scale: 2,
    }).notNull(),
    currentBalance: decimal("current_balance", {
      precision: 10,
      scale: 2,
    }).notNull(),
    purchaserEmail: text("purchaser_email").notNull(),
    purchaserName: text("purchaser_name").notNull(),
    recipientEmail: text("recipient_email"), // Optional: who the card is gifted to
    stripePaymentIntentId: text("stripe_payment_intent_id"),
    status: text("status").notNull().default("pending"), // 'pending', 'active', 'depleted', 'cancelled'
    isActive: boolean("is_active").default(false).notNull(), // Only true after payment confirmed
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    index("gift_card_code_idx").on(table.code),
    index("gift_card_purchaser_email_idx").on(table.purchaserEmail),
    index("gift_card_payment_intent_idx").on(table.stripePaymentIntentId),
  ],
);

// ============================================
// PROMO CODE SYSTEM
// ============================================

/**
 * Promo Code - admin-created discount codes
 * Supports percentage-based (e.g., 20% off) and fixed-dollar (e.g., $25 off) discounts
 */
export const promoCode = pgTable(
  "promo_code",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    code: text("code").notNull().unique(), // Admin-created code like "SUMMER20"
    discountType: text("discount_type").notNull(), // 'percentage' | 'fixed'
    discountValue: decimal("discount_value", {
      precision: 10,
      scale: 2,
    }).notNull(), // e.g., 20 (for 20%) or 25.00 (for $25)
    maxUses: integer("max_uses"), // null = unlimited
    currentUses: integer("current_uses").default(0).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    validFrom: timestamp("valid_from"),
    validUntil: timestamp("valid_until"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [index("promo_code_code_idx").on(table.code)],
);

export const giftCardTransaction = pgTable(
  "gift_card_transaction",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    giftCardId: uuid("gift_card_id")
      .notNull()
      .references(() => giftCard.id, { onDelete: "cascade" }),
    type: text("type").notNull(), // 'purchase' | 'redemption'
    amount: decimal("amount", { precision: 10, scale: 2 }).notNull(),
    balanceAfter: decimal("balance_after", { precision: 10, scale: 2 }).notNull(),
    checkoutSessionId: uuid("checkout_session_id").references(
      () => checkoutSession.id,
      { onDelete: "set null" },
    ),
    stripePaymentIntentId: text("stripe_payment_intent_id"),
    customerEmail: text("customer_email"),
    customerName: text("customer_name"),
    createdAt: timestamp("created_at").defaultNow().notNull(),
  },
  (table) => [
    index("gift_card_txn_gift_card_id_idx").on(table.giftCardId),
    index("gift_card_txn_checkout_session_id_idx").on(table.checkoutSessionId),
    index("gift_card_txn_customer_email_idx").on(table.customerEmail),
    uniqueIndex("gift_card_txn_purchase_unique_idx")
      .on(table.giftCardId)
      .where(sql`${table.type} = 'purchase'`),
    uniqueIndex("gift_card_txn_checkout_unique_idx")
      .on(table.giftCardId, table.checkoutSessionId)
      .where(sql`${table.checkoutSessionId} IS NOT NULL`),
  ],
);

export const promoCodeRedemption = pgTable(
  "promo_code_redemption",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    promoCodeId: uuid("promo_code_id").references(() => promoCode.id, {
      onDelete: "set null",
    }),
    promoCode: text("promo_code").notNull(),
    checkoutSessionId: uuid("checkout_session_id").references(
      () => checkoutSession.id,
      { onDelete: "set null" },
    ),
    stripePaymentIntentId: text("stripe_payment_intent_id"),
    customerEmail: text("customer_email"),
    customerName: text("customer_name"),
    discountAmount: decimal("discount_amount", {
      precision: 10,
      scale: 2,
    }).notNull(),
    usedAt: timestamp("used_at").defaultNow().notNull(),
  },
  (table) => [
    index("promo_redemption_promo_code_id_idx").on(table.promoCodeId),
    index("promo_redemption_customer_email_idx").on(table.customerEmail),
    uniqueIndex("promo_redemption_checkout_unique_idx")
      .on(table.checkoutSessionId)
      .where(sql`${table.checkoutSessionId} IS NOT NULL`),
  ],
);

export const giftCardRelations = relations(giftCard, ({ many }) => ({
  transactions: many(giftCardTransaction),
  checkoutSessions: many(checkoutSession),
}));

export const promoCodeRelations = relations(promoCode, ({ many }) => ({
  redemptions: many(promoCodeRedemption),
  checkoutSessions: many(checkoutSession),
}));

export const giftCardTransactionRelations = relations(
  giftCardTransaction,
  ({ one }) => ({
    giftCard: one(giftCard, {
      fields: [giftCardTransaction.giftCardId],
      references: [giftCard.id],
    }),
    checkoutSession: one(checkoutSession, {
      fields: [giftCardTransaction.checkoutSessionId],
      references: [checkoutSession.id],
    }),
  }),
);

export const promoCodeRedemptionRelations = relations(
  promoCodeRedemption,
  ({ one }) => ({
    promoCodeRecord: one(promoCode, {
      fields: [promoCodeRedemption.promoCodeId],
      references: [promoCode.id],
    }),
    checkoutSession: one(checkoutSession, {
      fields: [promoCodeRedemption.checkoutSessionId],
      references: [checkoutSession.id],
    }),
  }),
);

export const contactSubmission = pgTable(
  "contact_submission",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    firstName: text("first_name").notNull(),
    lastName: text("last_name").notNull(),
    phoneNumber: text("phone_number").notNull(),
    email: text("email").notNull(),
    subject: text("subject").notNull(),
    message: text("message").notNull(),
    status: text("status").default("pending").notNull(), // 'pending', 'resolved'
    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [index("contact_submission_email_idx").on(table.email)],
);

export const booking = pgTable(
  "booking",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    title: text("title").notNull(), // e.g., "Private Lesson - John Doe"
    // Participant info moved to booking_participant table

    userId: uuid("user_id").references(() => regularUser.id, {
      onDelete: "set null",
    }),
    startTime: timestamp("start_time").notNull(),
    endTime: timestamp("end_time").notNull(),
    type: text("type").notNull(), // 'adult' | 'junior'
    status: text("status").notNull().default("confirmed"), // 'confirmed', 'cancelled', 'pending_payment'
    notes: text("notes"),

    // Google Calendar integration
    googleCalendarEventId: text("google_calendar_event_id"),
    googleCalendarId: text("google_calendar_id"),

    createdAt: timestamp("created_at").defaultNow().notNull(),
    updatedAt: timestamp("updated_at")
      .defaultNow()
      .$onUpdate(() => /* @__PURE__ */ new Date())
      .notNull(),
  },
  (table) => [
    index("booking_user_id_idx").on(table.userId),
    index("booking_start_time_idx").on(table.startTime),
  ],
);

export const bookingRelations = relations(booking, ({ one, many }) => ({
  user: one(regularUser, {
    fields: [booking.userId],
    references: [regularUser.id],
  }),
  adultRegistrations: many(adultRegistration),
  juniorRegistrations: many(juniorRegistration),
}));

// Site-wide configurable settings (singleton row id = "default")
export const siteSettings = pgTable("site_settings", {
  id: text("id").primaryKey().default("default"),
  calendarResetMonth: integer("calendar_reset_month").notNull().default(11), // 1-12 (November = 11)
  calendarResetDay: integer("calendar_reset_day").notNull().default(1), // 1-31
  updatedAt: timestamp("updated_at")
    .defaultNow()
    .$onUpdate(() => /* @__PURE__ */ new Date())
    .notNull(),
});

// Type exports
export type User = typeof user.$inferSelect;
export type NewUser = typeof user.$inferInsert;
export type RegularUser = typeof regularUser.$inferSelect;
export type NewRegularUser = typeof regularUser.$inferInsert;
export type Program = typeof program.$inferSelect;
export type NewProgram = typeof program.$inferInsert;
export type ProgramSession = typeof programSession.$inferSelect;
export type NewProgramSession = typeof programSession.$inferInsert;
export type AdultRegistration = typeof adultRegistration.$inferSelect;
export type NewAdultRegistration = typeof adultRegistration.$inferInsert;
export type JuniorRegistration = typeof juniorRegistration.$inferSelect;
export type NewJuniorRegistration = typeof juniorRegistration.$inferInsert;
export type JuniorProgramRegistration =
  typeof juniorProgramRegistration.$inferSelect;
export type NewJuniorProgramRegistration =
  typeof juniorProgramRegistration.$inferInsert;
export type Cart = typeof cart.$inferSelect;
export type NewCart = typeof cart.$inferInsert;
export type CartItem = typeof cartItem.$inferSelect;
export type NewCartItem = typeof cartItem.$inferInsert;
export type CheckoutSession = typeof checkoutSession.$inferSelect;
export type NewCheckoutSession = typeof checkoutSession.$inferInsert;
export type GoogleCalendarIntegration =
  typeof googleCalendarIntegration.$inferSelect;
export type NewGoogleCalendarIntegration =
  typeof googleCalendarIntegration.$inferInsert;
export type ContactSubmission = typeof contactSubmission.$inferSelect;
export type NewContactSubmission = typeof contactSubmission.$inferInsert;
export type InstructorAvailability = typeof instructorAvailability.$inferSelect;
export type NewInstructorAvailability =
  typeof instructorAvailability.$inferInsert;
export type Booking = typeof booking.$inferSelect;
export type NewBooking = typeof booking.$inferInsert;
export type GiftCard = typeof giftCard.$inferSelect;
export type NewGiftCard = typeof giftCard.$inferInsert;
export type PromoCode = typeof promoCode.$inferSelect;
export type NewPromoCode = typeof promoCode.$inferInsert;
export type GiftCardTransaction = typeof giftCardTransaction.$inferSelect;
export type NewGiftCardTransaction = typeof giftCardTransaction.$inferInsert;
export type PromoCodeRedemption = typeof promoCodeRedemption.$inferSelect;
export type NewPromoCodeRedemption = typeof promoCodeRedemption.$inferInsert;
export type SeriesSlotEnrollment = typeof seriesSlotEnrollment.$inferSelect;
export type NewSeriesSlotEnrollment = typeof seriesSlotEnrollment.$inferInsert;
export type SiteSettings = typeof siteSettings.$inferSelect;
export type NewSiteSettings = typeof siteSettings.$inferInsert;
