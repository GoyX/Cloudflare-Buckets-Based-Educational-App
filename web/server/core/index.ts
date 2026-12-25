/**
 * Everything the pages and endpoints may ask for, by name. On Node these functions run in the same process;
 * on Workers they run in one Durable Object next to the database. So: plain values in, plain values out.
 */
import * as account from "./account";
import * as adminCourses from "./admin/courses";
import * as desk from "./admin/desk";
import { adminDoor } from "./admin/door";
import { adminFiles } from "./admin/files";
import { health } from "./admin/health";
import * as mails from "./admin/mails";
import * as reports from "./admin/reports";
import * as students from "./admin/students";
import * as team from "./admin/team";
import { adminVideos } from "./admin/videos";
import * as tickets from "./admin/tickets";
import * as campaigns from "./campaigns";
import * as chat from "./chat";
import * as courses from "./courses";
import { fileAccess } from "./files";
import { log } from "./log";
import { searchMeaning } from "./meaning";
import { mailHook } from "./mail-watch";
import * as greetings from "./greetings";
import * as news from "./news";
import * as notify from "./notify";
import * as preferences from "./preferences";
import { Refusal, must } from "./session";
import { searchIndex, searchMiss } from "./search";
import { pulse } from "./shell";
import { privacyPage } from "./site";
import * as slides from "./slides";
import * as splash from "./splash";
import * as support from "./support";
import { playable, videoKey, videoList } from "./video";

export const core = {
  home: courses.home, courses: courses.courses, course: courses.course, payment: courses.payment, requestActivation: courses.requestActivation, watchList: courses.watchList, lecture: courses.lecture, watchReport: courses.watchReport, setFinished: courses.setFinished, importProgress: courses.importProgress, profile: courses.profile,
  signup: account.signup, signupState: account.signupState, verify: account.verify, verifyAgain: account.verifyAgain, login: account.login, loginCode: account.loginCode, logout: account.logout, signedIn: account.signedIn, forgot: account.forgot, reset: account.reset, resetCheck: account.resetCheck, changePassword: account.changePassword, setLanguage: account.setLanguage,
  notifications: notify.list, openNotification: notify.open, readAll: notify.readAll, subscribe: notify.subscribe, unsubscribe: notify.unsubscribe, preferences: preferences.preferences, savePreferences: preferences.savePreferences,
  mustBeSignedIn: async (ctx: Parameters<typeof must>[0]) => { await must(ctx); return true; },
  supportPage: support.supportPage, report: support.report, playable, videoList, videoKey, fileAccess, pulse, appearance: splash.appearance, privacyPage, news: news.news, newsSeen: news.newsSeen, newsPage: news.newsPage, newsOne: news.newsOne, greetingsPage: greetings.greetingsPage, saveGreetings: greetings.saveGreetings, newsUpload: news.newsUpload, saveNews: news.saveNews, searchIndex, searchMiss, searchMeaning,
  adminDoor, desk: desk.desk, findStudents: desk.findStudents, setStatus: desk.setStatus, payments: desk.payments, answerPayment: desk.answerPayment,
  student: students.student, setCourse: students.setCourse, setExempt: students.setExempt, endSession: students.endSession, stopStudent: students.stopStudent, reviveStudent: students.reviveStudent, verifyStudent: students.verifyStudent, makeResetLink: students.makeResetLink, eraseStudent: students.eraseStudent,
  adminCourses: adminCourses.adminCourses, fileRules: adminCourses.fileRules, adding: adminCourses.adding, manageCourse: adminCourses.manageCourse, createCourse: adminCourses.createCourse, editCourse: adminCourses.editCourse, deleteCourse: adminCourses.deleteCourse, coverUpload: adminCourses.coverUpload, setCover: adminCourses.setCover, addChapter: adminCourses.addChapter, addLecture: adminCourses.addLecture, renamePart: adminCourses.renamePart, deleteLecture: adminCourses.deleteLecture, videoUploadUrls: adminCourses.videoUploadUrls, adminVideos, adminFiles,
  team: team.team, addAdmin: team.addAdmin, removeAdmin: team.removeAdmin, blocks: team.blocks, block: team.block, unblock: team.unblock, settingsPage: team.settingsPage, changeSettings: team.changeSettings, changeFeatures: team.changeFeatures, iconUpload: team.iconUpload, setIcon: team.setIcon, slidesPage: slides.slidesPage, slideUpload: slides.slideUpload, saveSlides: slides.saveSlides, splashPage: splash.splashPage, splashUpload: splash.splashUpload, saveSplash: splash.saveSplash, adminChat: chat.adminChat, chatPage: chat.chatPage, changePrivacy: team.changePrivacy, changeMark: team.changeMark, changeVideo: team.changeVideo, videoRules: team.newVideoRules, twoStep: team.twoStep, twoStepOn: team.twoStepOn, twoStepOff: team.twoStepOff,
  mailHook, mailsPage: mails.mailsPage, mailAgain: mails.mailAgain, importMails: mails.importMails, mailChoice: campaigns.mailChoice, setMailChoice: campaigns.setMailChoice,
  campaigns: campaigns.campaigns, campaign: campaigns.campaign, saveCampaign: campaigns.saveCampaign, copyCampaign: campaigns.copyCampaign, deleteCampaign: campaigns.deleteCampaign, testCampaign: campaigns.testCampaign, startCampaign: campaigns.startCampaign, steerCampaign: campaigns.steerCampaign, countAudience: campaigns.countAudience, mailUpload: campaigns.mailUpload, setMailPace: campaigns.setMailPace,
  tickets: tickets.tickets, ticket: tickets.ticket, setTicket: tickets.setTicket, deleteTicket: tickets.deleteTicket, searchWords: tickets.searchWords, saveWords: tickets.saveWords, addMedicalWords: tickets.addMedicalWords, deleteWords: tickets.deleteWords, deleteMiss: tickets.deleteMiss,
  overview: reports.overview, courseReport: reports.courseReport, lectureReport: reports.lectureReport, studentList: reports.studentList, studentRecord: reports.studentRecord, exportStudent: reports.exportStudent, history: reports.history, health,
};
export type Core = typeof core;
export type Name = keyof Core;
export type Answer<T> = { value: T } | { refused: Refusal["reason"] } | { failed: true };

export const run = async (name: string, args: unknown[]): Promise<Answer<unknown>> => {
  const fn = Object.hasOwn(core, name) ? (core[name as Name] as (...a: unknown[]) => Promise<unknown>) : null;
  if (!fn) return { failed: true };
  try {
    return { value: await fn(...args) };
  } catch (error) {
    if (error instanceof Refusal) return { refused: error.reason };
    // Never "signed out" or "not found" when the truth is that the question could not be answered.
    log.error("core.failed", { call: name, err: error });
    return { failed: true };
  }
};
