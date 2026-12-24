import type { Metadata } from "next";
import { get, words } from "@/server/page";
import { adminText } from "@/text/admin";
import { Head } from "@/ui/admin/bits";
import { CourseForm } from "@/ui/admin/course-form";
import { Notice } from "@/ui/parts";
import { createCourse } from "../../actions";

export const generateMetadata = async (): Promise<Metadata> => ({ title: adminText((await words()).lang).add.title });
export default async function Page() {
  const [open, rules, videoRules, { lang }] = await Promise.all([get("adding"), get("fileRules"), get("videoRules"), words()]);
  const t = adminText(lang);
  return (
    <main id="main" className="wrap-narrow">
      <Head title={t.add.title} up={[{ href: "/admin/courses", label: t.courses.title }]} />
      {!open.courses ? <Notice>{t.say.coursesOff}</Notice> : <CourseForm uploads={open.uploads} action={createCourse} rules={rules} t={t.add} manage={{ lectureTitle: t.manage.lectureTitle, folder: t.manage.folder, folderHint: t.manage.folderHint, lectureFiles: t.manage.lectureFiles }} video={t.video} newVideos={t.newVideos} videoRules={videoRules} />}
    </main>
  );
}
