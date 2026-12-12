# EduCore Worklog

## 2026-11-12

### Auth hardening and review
- Email verification, TOTP 2FA, forgot/reset password, SAML SSO scaffolding.
- Full API suite: 6 suites / 61 tests passing; API + web typecheck clean; lint 0 errors.
- E2E smoke test passed end-to-end.
- Fixed demo seed passwords (`instructor`/`user` = `12345678`, admins = `password`) and updated live DB rows.

### Student My Learning
- `GET /learn` now returns modules, lessons, progress, next lesson, last activity.
- Added `/dashboard/my-learning` page with filters/search and resume.
- Player resumes first incomplete lesson and supports `?lesson=` deep links.

### Course builder tags
- Tenant-scoped `Tag` / `CourseTag` schema + migration.
- API: `GET/POST /tags`, `DELETE /tags/:id`, course `tagIds` create/update, catalog tag filter, tags in course payloads.
- Web: builder + edit page tag selection/creation, public course + preview tag display, catalog tag filter.

### Remember me
- Login sends `rememberMe`; unchecked = 1-day session token in sessionStorage, checked = 30-day token in localStorage.
- Refresh rotation preserves the choice.

### Superadmin page builder (complete)
- `CustomPage` gains `blocks` (JSONB), `seoTitle`, `seoDescription`; migration `page_builder.sql`.
- API: superadmin-only CRUD, duplicate, unique slug handling, block validation, published/unpublished.
- Web: block palette (11 block types), drag/reorder/hide/duplicate, live preview, SEO settings, published page list.
- Public `/page/[slug]` renders blocks with metadata/SEO; legacy HTML fallback retained.
- Verified: create/publish/duplicate/delete + public render; build and typecheck pass.

## 2026-11-13

### README status and setup refresh
- Updated the project overview to reflect the current full-stack LMS features and production roadmap.
- Clarified local setup, PostgreSQL initialization, demo seed configuration, and admin-tier permissions.
- Expanded documentation for coupon and offer behavior, including pricing and redemption rules.

### Authentication and payments review
- Auth currently includes JWT access/refresh tokens, role-based login, remember-me sessions, email verification, password reset/change, email change, TOTP 2FA, OAuth, SAML, tenant status checks, and audit logging.
- Course checkout supports Stripe, PayPal, Razorpay, and non-production mock payments; checkout prices are recalculated server-side with coupons/offers. Payment confirmation fulfills orders, enrolls buyers, credits instructor wallets, and records promotion redemptions.
- Fixed refresh authorization to reload current account roles/tenant and revoke refresh tokens after password, role, or tenant changes.
- Bound PayPal and Razorpay confirmations to the stored provider order, local order amount/currency, and completed/captured provider payment details.
- Made order fulfillment claim the pending order atomically before enrollment or wallet credits, preventing duplicate credits from concurrent confirmations.
- Production startup now requires explicit JWT secrets. Mock checkout requires `ENABLE_MOCK_PAYMENTS=true` and an explicitly set development/test environment; it remains disabled in production.
- Updated `.env.example` with the local mock-payment opt-in and blank JWT secret values plus production setup guidance.
- Added SQL migration `apps/api/prisma/migrations/auth_token_version_and_provider_order.sql`; apply it before deploying these changes.
- Full API test suite passed: 8 suites, 75 tests; API typecheck passed. Lint passed with 10 existing warnings and no errors.

### Database schema mismatch
- Investigated the website's generic "Database error": API and PostgreSQL were reachable, but the live database lacked `admins.token_version`, `users.token_version`, and `orders.provider_order_id`.
- Applied the existing idempotent SQL migration to the configured database and verified all three columns.
- Added `db:push` scripts and corrected setup guidance to use schema synchronization, configure seed passwords from `.env`, and avoid treating the flat SQL migration directory as Prisma migration history.
- Updated `educore-setup.bat` to stop with a clear message if demo seed passwords are missing and removed the obsolete hard-coded demo-password display.

### Superadmin tenant setup wizard
- Merged "Sell a new tenant" into the wizard so workspace name, plan, owner account, and password are created before auth/payment setup.
- Added a tenants-page entry point to create and configure a new tenant in one guided flow.
- Added superadmin-only tenant SAML configuration endpoints and linked the wizard in the platform navigation.
- Added SAML service tests for wizard tenant load/save and missing-tenant handling.
- Verified API/web typechecks, the web production build, all 9 SAML service tests, and `git diff --check`.

### Dashboard sidebar design
- Improved shared left navigation contrast on its dark background; updated active/hover states, focus rings, workspace/user cards, and environment badge.
- Updated the mobile navigation tabs with clearer active and hover states.
- Verified the web production build passed after the shared sidebar update.

### Existing tenant setup
- Updated the setup wizard to offer both new-tenant creation and configuration of an existing tenant.
- Existing tenant selection reuses that tenant's saved SAML configuration and does not create another workspace.
- Updated `educore-setup.bat` completion output with direct links to the tenant setup wizard and white-label logo/favicon settings.

### Team member invitations
- Fixed the admin invite flow: it now prepares an email with the sign-in link and generated temporary password, then inserts the account and mail queue job atomically.
- The invite form reports that the email is queued instead of exposing the temporary password; invite creation now clearly fails before account creation when SMTP is not configured.
- Added API regression tests for queued invitations and SMTP-missing behavior.

## 2026-12-01

### Reported bug fixes (student-facing)
- YouTube player: switched learn page embeds to `youtube-nocookie.com` with `rel=0&modestbranding=1&showinfo=0&iv_load_policy=3&disablekb=1&playsinline=1&fs=0&color=white`, iframe `sandbox` + `referrerPolicy="no-referrer"` to cut branding/link leakage (full logo removal is restricted by YouTube ToS).
- Lesson duration: computed from lesson data via `durationToSeconds`/`formatMinutes` helpers instead of hardcoded "45 min"; removed `truncate` on lesson titles.
- Responsive: global CSS safety net in `globals.css` (overflow-x guards, box-sizing, responsive media queries, `.container-page` max-width).
- Hidden approved courses: `submitByInstructor` now requires `categoryId`, and `setCourseApproval` rejects approval without a category; builder publish guard + "Category (required for publishing)" label.
- Navbar/footer hidden on `/learn` via shared chrome condition.
- Become-instructor CTA now links to `/register?role=instructor` with role preselect; add-to-cart navigates to `/cart`.

### Instructor course builder (issues 7-9)
- Settings tab is now content-type-aware: video (source + URL/ID), article/embed (text area), PDF/audio/SCORM (upload hint + URL), quiz (JSON), assignment (brief + URL), live class (meeting URL + time).
- AI outline generation now requires approval: new `POST /courses/:id/preview-outline` endpoint returns the outline without inserting; the builder shows a preview panel with Apply/Discard before inserting.
- Learn page renders article/doc lessons inline as text instead of a broken "Open resource" link.

### Login UI polish
- `AuthShell` centers the panel (`min-h-screen items-center justify-center`), card `max-h-[90vh]` with scrollable form column; login page adds icon header and refined dividers/OTP section.

### Testing setup
- Re-seeded database; verified logins: `superadmin@gmail.com`/`password`, `admin@gmail.com`/`password` (admin login endpoint), `instructor@gmail.com`/`12345678`, `user@gmail.com`/`12345678`.
- Documented seed credentials in `.env` testing block; seed deletes `sso_configs` rows before tenant wipe to avoid FK RESTRICT.

### Verification
- API and web `tsc --noEmit`, `nest build`, `next build`, and course/admin Jest suites (9 tests) all pass.

## 2026-12-09

### White label: homepage plans
- Super admin chooses which plan the homepage shows, on the White label page (replaces the "Manage plans" link). Stored as the platform setting `landing.planIds`; `GET/PUT /admin/landing/plan-selection` (super admin only).
- Homepage plan grid adapts to the number of plans; plan buttons lead to `/contact?plan=`.
- White label page reports a failed load with a Retry button instead of showing blank fields that would overwrite the saved brand on save.

## 2026-12-12

### White label, uploads and tenant creation
- Homepage shows exactly one plan: the White label page uses a single choice, and the API accepts one active plan id only (400 for unknown or inactive plans).
- Uploads failed once the 15-minute access token expired. New `uploadFile()` in `lib/api.ts` refreshes the token and retries, with clear errors (e.g. "File is too large"); used by image upload, lesson files and course thumbnails.
- Tenant creation: names and emails are trimmed, emails lowercased and checked for duplicates case-insensitively, only active plans can be chosen, slugs are validated (an auto-made slug gets `-2`, `-3`... when taken), and a clash returns 409 instead of a server error.
- Admin login and forgot-password match the email case-insensitively; new admins are saved with a lowercased email. Auth test added.

### Setup and diagnostics scripts
- New `scripts/setup-check.cjs`: one-line status checks for dependencies, Prisma client, API build, Web build, database tables and `.env` settings.
- `educore-setup.bat`: re-running after a code update now reinstalls changed dependencies, regenerates a stale Prisma client, rebuilds only the outdated app, and stops servers still running on ports 4000/3004 so the new code is served.
- `educore-setup.bat` now copies settings that an update added to `.env.example` into an existing `.env` with their default values (existing values are kept; settings with no default, such as payment keys, are only listed).
- `educore-diag.bat`: read-only nine-part report (versions, settings without showing values, database, schema, dependencies, builds, ports, API health, website). Fixed the API health check that always reported OK.

### Sign-up page
- Fields in two columns (Full name across, then Email and Phone, then Password and Confirm), so the whole form fits on one laptop screen.
- The side picture starts folded into a narrow strip and slides open sideways on click; hidden on phones, where fields stack in one column.
- Learn/Teach toggle at the top with a clearly filled selected state; Teach changes the subtitle (admin review of new instructors) and the button to "Create instructor account".
- Login, forgot-password and reset-password keep the original two-panel layout.
- Verified in Chrome: sign-up as Teach saves a pending instructor and opens the instructor dashboard; sign-up as Learn saves a student and opens the student dashboard (test accounts removed).

### Homepage plans: "Show on website" switch per plan
- Replaces the single-plan choice above: each card on Superadmin › Plans has a "Show on website" switch and an "On website" badge, and the homepage lists every plan switched on (cheapest first). Any number is allowed; none hides the pricing section.
- Inactive plans can't be switched on; deactivating a plan hides it, reactivating shows it again. New plans start switched off once a choice has been saved.
- The White label page no longer has its own plan picker (it would overwrite the switches on save); it lists the plans on the website with a link to Plans.
- Deleting a plan removes it from the homepage list; the demo seed clears the list because it recreates plans with new ids (otherwise the homepage pricing section would vanish after a re-seed).
- Same setting and endpoint as before (`landing.planIds`, `PUT /admin/landing/plan-selection`), now accepting any number of active plan ids.
- Verified in Chrome as super admin: switching Starter and Pro on showed all three plans on the homepage, switching Pro off removed it, and the switches kept their state after reload.

## 2026-12-13

### Production build: Next.js lint rules
- `next build` failed on a fresh machine with "Definition for rule 'react-hooks/exhaustive-deps' was not found" (and `@next/next/no-img-element`) in the YouTube player: the web app's ESLint config never loaded the Next.js rule set, so rule names in `eslint-disable` comments were unknown ("The Next.js plugin was not detected" warning).
- `apps/web/.eslintrc.json` now extends `next/core-web-vitals` (Next.js + React Hooks rules; packages were already installed). The player's comments are kept and now mean something.
- The newly checked rules found 26 straight `'`/`"` characters in page text (`react/no-unescaped-entities`, a build error); escaped as `&apos;`/`&quot;` in 11 pages, so the text looks the same.
- 62 warnings remain (missing hook dependencies, `<img>` instead of `next/image`); they don't stop the build.
- Verified: lint 0 errors, `tsc` clean, `npm run build` succeeds.
