/**
 * Removes a student account and everything held about it. Dependents go first and the
 * account last, so a run that fails half way can simply be repeated.
 */
const User = require("../models/user.js");
const Course = require("../models/course.js");
const Otp = require("../models/otp.js");
const SessionGroup = require("../models/session.js");
const SupportTicket = require("../models/supportTicket.js");
const Notification = require("../models/notification.js");
const PushSubscription = require("../models/pushSubscription.js");
const SignIn = require("../models/signIn.js");
const ActivityDay = require("../models/activityDay.js");
const LectureProgress = require("../models/lectureProgress.js");
const FileDownload = require("../models/fileDownload.js");
const AdminAction = require("../models/adminAction.js");
const analytics = require("./analytics.js");

// History lines about a student that predate `targetId` carry only the name.
const NAMED_ACTIONS = ["enrolled", "unenrolled", "device_limit_on", "device_limit_off", "session_ended"];

/** The history stays, the name goes. */
const anonymiseHistory = async (user) => {
  const label = `طالب محذوف #${user.userId}`;
  await AdminAction.updateMany({ targetId: user._id }, { $set: { target: label } });
  // Only when nobody else has that name, or a namesake's lines would be rewritten.
  if ((await User.countDocuments({ userName: user.userName })) === 1) {
    await AdminAction.updateMany({ targetId: null, action: { $in: NAMED_ACTIONS }, target: user.userName }, { $set: { target: label } });
  }
};

/** `user` needs _id, userId, userName, email and courses. */
const eraseStudent = async (user) => {
  const userId = user._id;
  for (const courseId of user.courses || []) {
    const pulled = await User.updateOne({ _id: userId, courses: courseId }, { $pull: { courses: courseId } });
    if (pulled.modifiedCount === 1) await Course.updateOne({ _id: courseId, students: { $gt: 0 } }, { $inc: { students: -1 } });
  }
  await Promise.all([
    ...[SessionGroup, Notification, PushSubscription, SignIn, ActivityDay, LectureProgress, FileDownload].map((Model) => Model.deleteMany({ userId })),
    Otp.deleteMany({ otpUser: userId }),
    SupportTicket.deleteMany({ $or: [{ sender: userId }, { email: user.email }, { guestContact: user.email }] }),
  ]);
  await anonymiseHistory(user);
  await User.deleteOne({ _id: userId });
  analytics.forget(user.email);
};

module.exports = { eraseStudent };
