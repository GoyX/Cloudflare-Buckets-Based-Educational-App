import { Name } from "@/ui/name";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { clock, count, fill } from "@/text/fill";
import { Act, Ask, Fold, Press } from "@/ui/admin/act";
import { Head, Panel } from "@/ui/admin/bits";
import { AddChapter, AddLecture, Basics } from "@/ui/admin/course-parts";
import { CoverForm } from "@/ui/admin/cover-form";
import { AddVideos } from "@/ui/admin/video-add";
import { ButtonWords, FileDesk, FilePlace, LectureFiles } from "@/ui/admin/files";
import { Input } from "@/ui/form";
import { PartMenu } from "@/ui/admin/part-menu";
import { Go } from "@/ui/go";
import { Icon } from "@/ui/icon";
import { addChapter, addLecture, deleteCourse, deleteLecture, editCourse, renamePart } from "../../actions";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).courses.manage });
export default async function Page({ params }: { params: Promise<{ courseId: string }> }) {
  const [{ lang }, { courseId }] = await Promise.all([words(), params]);
  const [course, open, rules, videoRules] = await Promise.all([get("manageCourse", courseId), get("adding"), get("fileRules"), get("videoRules")]);
  if (!course) notFound();
  const all = adminText(lang);
  const t = all.manage;
  const { id, chapters } = course;
  const Actions = ({ title, chapterId, lectureId = "", children }: { title: string; chapterId: string; lectureId?: string; children?: ReactNode }) => (
    <PartMenu key={title} label={fill(all.files.actions, { title })} rename={t.renameShort} close={all.close} form={
      <Ask action={renamePart} hidden={{ id, chapterId, lectureId }}><div className="field"><label htmlFor={`t${lectureId || chapterId}`}>{t.newTitle}</label><div className="cluster joined"><input id={`t${lectureId || chapterId}`} name="title" className="input grow" required maxLength={256} defaultValue={title} /><Press>{all.save}</Press></div></div></Ask>
    }>{children}</PartMenu>
  );
  return (
    <main id="main" className="wrap">
      <Head title={<Name>{course.title}</Name>} up={[{ href: "/admin/courses", label: all.courses.title }]}>
        <ul className="chips" style={{ marginTop: ".25rem" }}>
          <li className="chip"><span className="price">{fill(all.currency, { n: course.price })}</span></li>
          <li className="chip"><Icon name="users" size="sm" />{count(course.students, all.students)}</li>
          <li className="chip"><Icon name="globe" size="sm" /><Name>{course.lang}</Name></li>
          <li className="chip"><Icon name="clock" size="sm" />{count(course.hours, all.hours)}</li>
          <li className="chip"><Icon name="video" size="sm" />{count(chapters.reduce((n, ch) => n + ch.lectures.length, 0), all.lectures)}</li>
        </ul>
        <div className="cluster"><Go className="btn btn-sm btn-quiet" href={`/course/${id}`}><Icon name="eye" />{t.view}</Go><Go className="btn btn-sm btn-quiet" href={`/admin/analytics/courses/${id}`}><Icon name="chart" />{t.stats}</Go></div>
      </Head>
      <FileDesk courseId={id} t={all.files} errors={all.fileFaults}>
        <ButtonWords words={{ save: all.save, cancel: all.cancel }}>
          <div className="admin-cols">
            <div className="stack">
              <Panel id="ch" title={t.addChapter}><AddChapter courseId={id} action={addChapter} rules={rules} t={t} /></Panel>
              <Panel id="vid" title={all.newVideos.title}>{!open.uploads ? <p className="muted small">{all.newVideos.troubles.uploadsOff}</p> : chapters.length === 0 ? <p className="muted small">{t.chapterFirst}</p> : <>
                <AddVideos courseId={id} chapters={chapters.map((ch) => ({ id: ch.id, title: ch.title }))} chapterWord={t.chapter} rules={videoRules} t={all.newVideos} />
                <Fold label={all.video.byFolder} icon="upload"><AddLecture courseId={id} chapters={chapters.map((ch) => ({ id: ch.id, title: ch.title }))} action={addLecture} rules={rules} t={t} video={all.video} /></Fold>
              </>}</Panel>
              {course.cover !== undefined && <Panel id="cover" title={all.cover.title}><CoverForm id={id} cover={course.cover} t={all.cover} /></Panel>}
              <Panel id="details" title={t.details}><Fold label={t.editDetails} icon="edit"><Ask action={editCourse} hidden={{ id }}><Basics t={all.add} value={course} /><Press>{all.save}</Press></Ask></Fold></Panel>
              {course.superAdmin && <Panel id="danger" title={t.danger}><p className="muted small">{t.dangerAbout}</p><Ask action={deleteCourse} hidden={{ id }} sure={fill(t.deleteSure, { title: course.title })} yes={t.deleteCourse}><Input field={{ name: "password", label: all.yourPassword, type: "password", auto: "current-password", max: 128 }} words={all} /><Press className="btn btn-danger btn-sm" icon="trash">{t.deleteCourse}</Press></Ask></Panel>}
            </div>
            <Panel id="content" title={t.content}>
              <FilePlace courseId={id} />
              {chapters.length === 0 && <p className="muted small">{t.noChapters}</p>}
              {chapters.map((ch, i) => (
                <div className="sub" key={ch.id}>
                  <div className="between titled"><h3 style={{ fontSize: "1rem" }}><Name>{fill(t.chapterN, { n: i + 1, title: ch.title })}</Name></h3><Actions title={ch.title} chapterId={ch.id} /></div>
                  {ch.lectures.length === 0 ? <p className="faint small">{t.noLectures}</p> : (
                    <ul className="rows">{ch.lectures.map((l, n) => (
                      <li className="lecture-row" key={l.id}>
                        <span className="grow"><span className="faint num">{n + 1}</span>&nbsp; <Name>{l.title}</Name> <span className="faint small num">{clock(l.seconds)}</span></span>
                        <Actions title={l.title} chapterId={ch.id} lectureId={l.id}>
                          <Go className="menu-item" href={`/admin/analytics/courses/${id}/lectures/${l.id}`}><Icon name="chart" />{t.statsShort}</Go>
                          <Act action={deleteLecture} sure={fill(t.deleteLectureSure, { title: l.title })} hidden={{ id, chapterId: ch.id, lectureId: l.id }} className="menu-item is-danger" icon="trash">{all.files.menu.remove}</Act>
                        </Actions>
                        <LectureFiles courseId={id} chapterId={ch.id} lectureId={l.id} />
                      </li>
                    ))}</ul>
                  )}
                  <FilePlace courseId={id} chapterId={ch.id} />
                </div>
              ))}
            </Panel>
          </div>
        </ButtonWords>
      </FileDesk>
    </main>
  );
}
