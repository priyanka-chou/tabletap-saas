import { prisma } from "../config/prisma.js";
import type {
  OtpType,
  OtpVerification,
  PendingUser,
  Prisma,
  User,
} from "../generated/prisma/client.js";
import type { OtpVerificationCreateInput } from "../generated/prisma/models.js";

/**
 * Authentication repository — database operations only.
 *
 * This module is the single place that reads and writes User, PendingUser
 * and OtpVerification rows. It does not hash passwords, generate OTPs, or
 * send emails; those concerns belong to the service layer above it.
 */

// ─── User types ───────────────────────────────────────────────────────────

/** A user together with their restaurant and its current subscription + plan. */
export type UserWithRestaurant = Prisma.UserGetPayload<{
  include: {
    restaurant: {
      include: { subscription: { include: { plan: true } } };
    };
  };
}>;


export type CreateUserInput = Omit<
  {
    name: string;
    email: string;
    password: string;
    role?: "OWNER" | "STAFF";
  },
  "id" | "createdAt" | "updatedAt"
>;

// ─── Otp types ────────────────────────────────────────────────────────────

export type CreateOtpInput = Omit<OtpVerificationCreateInput, "id" | "createdAt" | "attempts"> & {
  attempts?: number;
};

export interface AuthRepository {
  // User operations
  findUserByEmail(email: string): Promise<User | null>;
  findUserById(id: string): Promise<User | null>;
  findUserWithRestaurant(id: string): Promise<UserWithRestaurant | null>;
  createUser(data: CreateUserInput): Promise<User>;
  updateUserPassword(id: string, passwordHash: string): Promise<void>;

  // PendingUser operations
  findPendingUserByEmail(email: string): Promise<PendingUser | null>;
  upsertPendingUser(
    email: string,
    data: {
      name: string;
      password: string;
      restaurantName: string;
    },
  ): Promise<PendingUser>;
  deletePendingUserById(id: string): Promise<void>;

  // Otp operations
  createOtp(data: CreateOtpInput): Promise<OtpVerification>;
  findOtpByEmailAndType(email: string, type: OtpType): Promise<OtpVerification | null>;
  deleteOtp(id: string): Promise<void>;
  deleteOtpsByEmailAndType(email: string, type: OtpType): Promise<void>;
  incrementOtpAttempts(id: string): Promise<void>;
}

export class AuthRepositoryImpl implements AuthRepository {
  // ─── User operations ───────────────────────────────────────────────────

  /** Look up a user by their (unique) email address. */
  async findUserByEmail(email: string): Promise<User | null> {
    return prisma.user.findUnique({
      where: { email },
    });
  }

  /** Look up a user by their (unique) id. */
  async findUserById(id: string): Promise<User | null> {
    return prisma.user.findUnique({
      where: { id },
    });
  }

  /** Look up a user by id, including restaurant -> subscription -> plan. */
  async findUserWithRestaurant(id: string): Promise<UserWithRestaurant | null> {
    return prisma.user.findUnique({
      where: { id },
      include: {
        restaurant: {
          include: { subscription: { include: { plan: true } } },
        },
      },
    });
  }

  /** Persist a new user row. Returns the created record. */
  async createUser(data: CreateUserInput): Promise<User> {
    return prisma.user.create({
      data,
    });
  }

  /** Replace the stored password hash for the user with the given id. */
  async updateUserPassword(id: string, passwordHash: string): Promise<void> {
    await prisma.user.update({
      where: { id },
      data: { password: passwordHash },
    });
  }

  // ─── PendingUser operations ────────────────────────────────────────────

  /** Look up the pending signup row for an email. */
  async findPendingUserByEmail(email: string): Promise<PendingUser | null> {
    return prisma.pendingUser.findUnique({
      where: { email },
    });
  }

  /**
   * Create or refresh the pending signup row for an email. On conflict the
   * name/password/restaurantName are overwritten so a second signup attempt
   * (before OTP verification) always uses the latest credentials.
   */
  async upsertPendingUser(
    email: string,
    data: { name: string; password: string; restaurantName: string },
  ): Promise<PendingUser> {
    return prisma.pendingUser.upsert({
      where: { email },
      update: data,
      create: { email, ...data },
    });
  }

  /** Remove a pending signup row by its unique id. */
  async deletePendingUserById(id: string): Promise<void> {
    await prisma.pendingUser.delete({
      where: { id },
    });
  }

  // ─── Otp operations ────────────────────────────────────────────────────

  /** Persist a new OtpVerification row. Returns the created record. */
  async createOtp(data: CreateOtpInput): Promise<OtpVerification> {
    return prisma.otpVerification.create({
      data,
    });
  }

  /**
   * Look up the most recent OTP for a given email + type.
   *
   * The schema indexes [email, type]; ordering by createdAt descending
   * returns the newest row, which is the one that is valid.
   */
  async findOtpByEmailAndType(
    email: string,
    type: OtpType,
  ): Promise<OtpVerification | null> {
    return prisma.otpVerification.findFirst({
      where: { email, type },
      orderBy: { createdAt: "desc" },
    });
  }

  /** Remove a single OtpVerification row by its unique id. */
  async deleteOtp(id: string): Promise<void> {
    await prisma.otpVerification.delete({
      where: { id },
    });
  }

  /** Delete all OTP rows for a given email + type. */
  async deleteOtpsByEmailAndType(email: string, type: OtpType): Promise<void> {
    await prisma.otpVerification.deleteMany({
      where: { email, type },
    });
  }

  /** Record a failed verification attempt on the given OTP row. */
  async incrementOtpAttempts(id: string): Promise<void> {
    await prisma.otpVerification.update({
      where: { id },
      data: { attempts: { increment: 1 } },
    });
  }
}

export const authRepository: AuthRepository = new AuthRepositoryImpl();