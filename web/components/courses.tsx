"use client";

import { Suspense } from "react";
import Link from "next/link";
import { BookOpen, FileText, Network } from "lucide-react";
import { featuredLesson, lessonPath, lessons } from "@/lib/lessons";
import { useStudy } from "@/lib/study";
import { MaterialCourseLinks } from "./material-map";
import { CoursePortfolio } from "./course-portfolio";
import { Hero } from "./shell";

export function Courses() {
  const { data } = useStudy();
  const recent = lessons.find((lesson) => lesson.id === data.lastLesson);

  return (
      <main id="main-content">
        <Hero trail="大学物理" title="功与能">
          <p className="hero-description">从力对物体做功，讲到能量如何改变。</p>
          <div className="course-entry-actions">
          <Link className="primary-button hero-button" href={lessonPath(recent?.id ?? featuredLesson.id)}>
            <BookOpen size={17} aria-hidden="true" />{recent ? "继续上次学习" : "进入动能定理"}
          </Link>
          <Link className="secondary-button" href="/map?course=work-energy"><Network size={17} aria-hidden="true" />查看课程知识地图</Link>
          </div>
        </Hero>
        <div className="course-content">
          <Suspense fallback={<h2>课程进度演示</h2>}><CoursePortfolio /></Suspense>
          <MaterialCourseLinks />
          <section aria-labelledby="chapters-title">
          <div className="course-heading">
            <h2 id="chapters-title">章节目录</h2>
            <span>4 节课</span>
          </div>
          <div className="course-grid grid gap-4 sm:grid-cols-2">
            {lessons.map((lesson) => (
              <Link className="course-card" key={lesson.id} href={lessonPath(lesson.id)}>
                <span className="course-card-icon"><FileText size={20} aria-hidden="true" /></span>
                <div>
                  <p className="course-number">{lesson.number}{recent?.id === lesson.id && <span> · 上次学习</span>}</p>
                  <h3>{lesson.title}</h3>
                  <p>{lesson.summary}</p>
                </div>
              </Link>
            ))}
          </div>
          </section>
        </div>
      </main>
  );
}
