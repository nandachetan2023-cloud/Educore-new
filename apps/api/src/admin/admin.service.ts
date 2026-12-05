import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import * as argon2 from 'argon2';
import { randomBytes } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';
import { MailService } from '../mail/mail.module';

/**
 * Back-office operations available only to admins: moderating the publish
 * pipeline (instructors, courses, reviews) and managing users.
 */
@Injectable()
export class AdminService {
  constructor(
    private prisma: PrismaService,
    private mail: MailService,
  ) {}

  /** Prefer the tenant's own name so tenant notifications never show the platform brand. */
  private async tenantBrand(tenantId: number | null | undefined): Promise<string> {
    if (tenantId != null) {
      const tenant = await this.prisma.tenant.findUnique({
        where: { id: tenantId },
        select: { name: true },
      });
      if (tenant?.name?.trim()) return tenant.name.trim();
    }
    return process.env.BRAND_NAME ?? 'EduCore';
  }

  // ── Instructors ──
  instructors(status?: string) {
    return this.prisma.user.findMany({
      where: { role: 'instructor', ...(status ? { approveStatus: status as any } : {}) },
      select: {
        id: true, name: true, email: true, headline: true, image: true, bio: true,
        approveStatus: true, wallet: true, createdAt: true,
        _count: { select: { courses: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async setInstructorStatus(id: number, status: 'approved' | 'rejected') {
    const user = await this.prisma.user.findFirst({ where: { id, role: 'instructor' } });
    if (!user) throw new NotFoundException('Instructor not found');
    const updated = await this.prisma.user.update({ where: { id }, data: { approveStatus: status } });

    const brand = await this.tenantBrand(user.tenantId);
    if (status === 'approved') void this.mail.instructorApproved(user.email, user.name, brand);
    else void this.mail.instructorRejected(user.email, user.name, brand);

    return updated;
  }

  // ── Courses ──
  courses(status?: string) {
    return this.prisma.course.findMany({
      where: status ? { isApproved: status as any } : {},
      select: {
        id: true, title: true, slug: true, thumbnail: true, price: true,
        isApproved: true, status: true, createdAt: true,
        instructor: { select: { name: true } },
        _count: { select: { enrollments: true, chapters: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async setCourseApproval(id: number, decision: 'approved' | 'rejected') {
    const course = await this.prisma.course.findUnique({ where: { id }, select: { id: true, categoryId: true } });
    if (!course) throw new NotFoundException('Course not found');
    if (decision === 'approved' && !course.categoryId) {
      throw new BadRequestException('Assign a category to this course before approving it');
    }
    // Approving a course also flips it live; rejecting sends it back to draft.
    return this.prisma.course.update({
      where: { id },
      data: {
        isApproved: decision,
        status: decision === 'approved' ? 'active' : 'draft',
      },
    });
  }

  // ── Reviews ──
  pendingReviews() {
    return this.prisma.review.findMany({
      where: { status: false },
      include: {
        user: { select: { name: true } },
        course: { select: { title: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  async setReviewStatus(id: number, approved: boolean) {
    const review = await this.prisma.review.findUnique({ where: { id } });
    if (!review) throw new NotFoundException('Review not found');
    if (!approved) {
      await this.prisma.review.delete({ where: { id } });
      return { removed: true };
    }
    return this.prisma.review.update({ where: { id }, data: { status: true } });
  }

  // ── Data management ──
  /**
   * Wipes transactional/demo data (orders, cart, enrollments, reviews, watch
   * history, notifications, withdraws) so an install can go live cleanly.
   * Deliberately leaves accounts, courses, and catalog structure intact —
   * a full user/course wipe would lock the acting admin out.
   */
  async clearTransactionalData() {
    const result = await this.prisma.$transaction([
      this.prisma.watchHistory.deleteMany(),
      this.prisma.review.deleteMany(),
      this.prisma.orderItem.deleteMany(),
      this.prisma.order.deleteMany(),
      this.prisma.cart.deleteMany(),
      this.prisma.enrollment.deleteMany(),
      this.prisma.withdraw.deleteMany(),
    ]);
    const [watchHistory, reviews, orderItems, orders, cart, enrollments, withdraws] = result;
    return {
      cleared: {
        watchHistory: watchHistory.count,
        reviews: reviews.count,
        orderItems: orderItems.count,
        orders: orders.count,
        cart: cart.count,
        enrollments: enrollments.count,
        withdraws: withdraws.count,
      },
    };
  }

  // ── Users ──
  students() {
    return this.prisma.user.findMany({
      where: { role: 'student' },
      select: {
        id: true, name: true, email: true, image: true, headline: true, bio: true,
        approveStatus: true, wallet: true, createdAt: true,
        _count: { select: { enrollments: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * Full user directory (Create/Read half of user CRUD). Tenant admins only
   * see their own tenant's users (the Prisma tenant-scoping extension injects
   * tenantId automatically); the superadmin has no tenant in CLS, so their
   * query runs unscoped and spans every workspace.
   */
  listUsers(role?: string) {
    return this.prisma.user.findMany({
      where: role ? { role: role as any } : {},
      select: {
        id: true, name: true, email: true, role: true, image: true, headline: true,
        bio: true, approveStatus: true, wallet: true, tenantId: true, createdAt: true,
        _count: { select: { courses: true, enrollments: true, orders: true } },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Update a user's profile/role/status (the "U" of user CRUD). */
  /**
   * Sets a new password for a workspace account. Scoped to the caller's tenant
   * by the Prisma extension, so a tenant admin can only reset their own users.
   */
  async resetUserPassword(id: number, password: string) {
    const user = await this.prisma.user.findFirst({ where: { id } });
    if (!user) throw new NotFoundException('User not found');
    await this.prisma.user.update({
      where: { id },
      data: {
        password: await argon2.hash(password),
        passwordResetToken: null,
        passwordResetExpires: null,
        tokenVersion: { increment: 1 },
      },
    });
    return { ok: true, userId: id, email: user.email };
  }

  async updateUser(
    id: number,
    dto: {
      name?: string; email?: string; role?: 'student' | 'instructor';
      approveStatus?: 'pending' | 'approved' | 'rejected';
      headline?: string; bio?: string; password?: string;
    },
  ) {
    const user = await this.prisma.user.findFirst({ where: { id } });
    if (!user) throw new NotFoundException('User not found');
    if (dto.email) {
      const email = dto.email.toLowerCase();
      // The email is a login identifier in both tables — a learner must not be
      // able to take an address that an admin (or another learner) uses.
      const [dupeUser, dupeAdmin] = await Promise.all([
        this.prisma.user.findFirst({ where: { email, id: { not: id } } }),
        this.prisma.admin.findFirst({ where: { email } }),
      ]);
      if (dupeUser) throw new ConflictException('A user with this email already exists');
      if (dupeAdmin) throw new ConflictException('An admin with this email already exists');
    }
    return this.prisma.user.update({
      where: { id },
      data: {
        ...(dto.name ? { name: dto.name.trim() } : {}),
        ...(dto.email ? { email: dto.email.toLowerCase() } : {}),
        ...(dto.role ? { role: dto.role } : {}),
        ...(dto.approveStatus ? { approveStatus: dto.approveStatus } : {}),
        ...(dto.headline !== undefined ? { headline: dto.headline } : {}),
        ...(dto.bio !== undefined ? { bio: dto.bio } : {}),
        ...(dto.password ? { password: await argon2.hash(dto.password) } : {}),
        ...(dto.password || dto.role ? { tokenVersion: { increment: 1 } } : {}),
      },
      select: {
        id: true, name: true, email: true, role: true, approveStatus: true,
        headline: true, bio: true, updatedAt: true,
      },
    });
  }

  /**
   * Delete a user with every dependent row, FK-safe, in one transaction:
   * the instructor's courses (chapters, lessons, and everything pointing at
   * those courses), then the user's own orders/items/redemptions, then their
   * enrollments, reviews, watch history, carts, payout records, and finally
   * the user row itself. Admins are deliberately NOT deletable here — they
   * belong to /admin/admins.
   */
  async deleteUser(id: number) {
    const user = await this.prisma.user.findFirst({ where: { id } });
    if (!user) throw new NotFoundException('User not found');

    return this.prisma.$transaction(async (tx) => {
      // 1. Everything hanging off this instructor's courses.
      const courses = await tx.course.findMany({ where: { instructorId: id }, select: { id: true } });
      const courseIds = courses.map((c) => c.id);
      if (courseIds.length) {
        await tx.courseChapterLession.deleteMany({ where: { courseId: { in: courseIds } } });
        await tx.courseChapter.deleteMany({ where: { courseId: { in: courseIds } } });
        await tx.watchHistory.deleteMany({ where: { courseId: { in: courseIds } } });
        await tx.review.deleteMany({ where: { courseId: { in: courseIds } } });
        await tx.enrollment.deleteMany({ where: { courseId: { in: courseIds } } });
        await tx.cart.deleteMany({ where: { courseId: { in: courseIds } } });
        await tx.orderItem.deleteMany({ where: { courseId: { in: courseIds } } });
        await tx.course.deleteMany({ where: { id: { in: courseIds } } });
      }

      // 2. Orders this user placed (items + coupon redemptions point at them).
      const orders = await tx.order.findMany({ where: { buyerId: id }, select: { id: true } });
      const orderIds = orders.map((o) => o.id);
      if (orderIds.length) {
        await tx.couponRedemption.deleteMany({ where: { orderId: { in: orderIds } } });
        await tx.orderItem.deleteMany({ where: { orderId: { in: orderIds } } });
        await tx.order.deleteMany({ where: { buyerId: id } });
      }
      await tx.couponRedemption.deleteMany({ where: { userId: id } });

      // 3. The user's own learning/payment records.
      await tx.watchHistory.deleteMany({ where: { userId: id } });
      await tx.review.deleteMany({ where: { userId: id } });
      await tx.enrollment.deleteMany({ where: { userId: id } });
      await tx.cart.deleteMany({ where: { userId: id } });
      await tx.withdraw.deleteMany({ where: { instructorId: id } });
      await tx.instructorPayoutInformation.deleteMany({ where: { instructorId: id } });

      // 4. Finally the user.
      await tx.user.delete({ where: { id } });
      return { removed: true, coursesRemoved: courseIds.length, ordersRemoved: orderIds.length };
    });
  }

  /**
   * Admin-invited account (directory "Invite" button). Admin-created users
   * are trusted on creation: approved + email-verified immediately.
   * Returns the record plus a one-time temp password for the admin to pass
   * on — it is never stored or returned again.
   */
  async inviteUser(dto: { name: string; email: string; role: 'student' | 'instructor'; password?: string }) {
    const email = dto.email.toLowerCase();
    const [existingUser, existingAdmin] = await Promise.all([
      this.prisma.user.findFirst({ where: { email } }),
      this.prisma.admin.findFirst({ where: { email } }),
    ]);
    if (existingUser) throw new ConflictException('A user with this email already exists');
    if (existingAdmin) throw new ConflictException('An admin with this email already exists');
    const tempPassword = dto.password?.trim() || randomBytes(6).toString('hex');
    const passwordHash = await argon2.hash(tempPassword);
    // Email is best-effort: without SMTP the account is still created and the
    // temp password is returned to the admin so they can share it manually.
    const emailConfigured = await this.mail.isConfigured();

    const { user, invitationEmailQueued } = await this.prisma.$transaction(async (tx) => {
      const created = await tx.user.create({
        data: {
          name: dto.name.trim(),
          email,
          password: passwordHash,
          role: dto.role,
          approveStatus: 'approved',
          emailVerifiedAt: new Date(),
          wallet: 0,
        },
        select: {
          id: true, name: true, email: true, image: true, role: true,
          approveStatus: true, createdAt: true, tenantId: true,
        },
      });
      if (!emailConfigured) return { user: created, invitationEmailQueued: false };

      const tenant = created.tenantId != null
        ? await tx.tenant.findUnique({ where: { id: created.tenantId }, select: { name: true } })
        : null;
      const brand = tenant?.name?.trim() || process.env.BRAND_NAME || 'EduCore';
      const invitationEmail = await this.mail.prepareInvitation({
        to: email,
        name: dto.name.trim(),
        role: dto.role,
        password: tempPassword,
        brand,
      });
      await this.mail.queueInvitation(tx, invitationEmail);
      return { user: created, invitationEmailQueued: true };
    });
    return { ...user, invitationEmailQueued, tempPassword };
  }
}
