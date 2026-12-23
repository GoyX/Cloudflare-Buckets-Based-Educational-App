/**
 * Who may do what.
 *
 *   student      everything below is refused
 *   admin        `User.admin`: courses, files, enrolment, support, analytics
 *   super admin  e-mail listed in SUPER_ADMIN_EMAILS: also admins, student accounts,
 *                settings, course deletion, blocks and data exports
 *
 * Super admins are named only on the server, so nothing done inside the app (or with a
 * stolen login) can create one.
 */
const { getConfig } = require("../config");

const isSuper = (user) =>
  !!user && user.verified === true && !user.deactivatedAt && getConfig().superAdminEmails.includes(String(user.email).toLowerCase());

const isAdmin = (user) => !!user && !user.deactivatedAt && (user.admin === true || isSuper(user));

/** A plain student account (active or not): the only kind that can be deactivated or erased. */
const isStudent = (user) => !!user && user.admin !== true && !getConfig().superAdminEmails.includes(String(user.email).toLowerCase());

/**
 * Whether the signed-in admin (`actor`, as set by checkAdmin) may change `target`'s
 * account. Admins: students and themselves. Super admins: everyone but each other.
 */
const mayManage = (actor, target) => actor.data === target.email || !(actor.superAdmin ? isSuper(target) : isAdmin(target));

/** The fields the functions above read. */
const ROLE_FIELDS = "email admin verified deactivatedAt";

module.exports = { isSuper, isAdmin, isStudent, mayManage, ROLE_FIELDS };
